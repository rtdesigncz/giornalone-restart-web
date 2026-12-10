// src/app/tv-lite/route.ts
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getSlideType, isSlideActiveNow } from "@/lib/tvDisplay";
import { getAdminClient, readTvConfig, recordTvHeartbeat } from "@/lib/tvDisplayServer";

function escapeHtml(s: string): string {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// Pure HTML5 + legacy ES5 Smart TV page (zero React, zero modern JS)
// Supports Fullscreen, Non-overlapping Bar, and L-Frame layouts on old TV browsers.
export async function GET() {
  try {
    const supabase = getAdminClient();
    const [config] = await Promise.all([
      readTvConfig(supabase),
      recordTvHeartbeat(supabase, "legacy", "lite"),
    ]);

    const now = new Date();
    const slides = (config.slides || []).filter(
      (s) => getSlideType(s) === "image" && isSlideActiveNow(s, now) && s.path
    );

    const defaultMs = Math.max(2, config.intervalSeconds || 10) * 1000;
    const durationsMs = slides.map(
      (s) => Math.max(2, s.durationSeconds || config.intervalSeconds || 10) * 1000
    );

    const frame = config.frame;
    const ticker = config.ticker;
    const mode = frame?.mode || "fullscreen";
    const s = Math.max(16, Math.min(30, frame?.sizePercent || 22));
    const m = 100 - s;
    const sideLeft = frame?.sidePosition !== "right";
    const barBottom = frame?.barPosition !== "top";

    // Calculate non-overlapping media box coordinates
    let mediaBoxStyle = "position:fixed;top:0;left:0;width:100%;height:100%;background:#000;overflow:hidden;";
    if (mode === "bar") {
      mediaBoxStyle = barBottom
        ? `position:fixed;top:0;left:0;width:100%;height:88%;background:${escapeHtml(frame.bgColor)};overflow:hidden;`
        : `position:fixed;bottom:0;left:0;width:100%;height:88%;background:${escapeHtml(frame.bgColor)};overflow:hidden;`;
    } else if (mode === "l-frame") {
      const topProp = barBottom ? "top:0;" : `top:${s}%;`;
      const leftProp = sideLeft ? `left:${s}%;` : "left:0;";
      mediaBoxStyle = `position:fixed;${topProp}${leftProp}width:${m}%;height:${m}%;background:#000;overflow:hidden;`;
    }

    const imgStyle =
      config.fitMode === "cover"
        ? "position:absolute;top:0;left:0;width:100%;height:100%;border:0;"
        : "position:absolute;top:0;right:0;bottom:0;left:0;max-width:100%;max-height:100%;width:auto;height:auto;margin:auto;border:0;";

    const slidesHtml =
      slides.length > 0
        ? slides
            .map((sl, idx) => {
              const src = `/tv-lite/img?p=${encodeURIComponent(sl.path || "")}`;
              const display = idx === 0 ? "block" : "none";
              return `<img class="tv-slide" src="${escapeHtml(src)}" alt="${escapeHtml(
                sl.name
              )}" style="${imgStyle}display:${display};" />`;
            })
            .join("\n    ")
        : `<div style="position:absolute;top:50%;left:0;right:0;margin-top:-32px;text-align:center;color:#cccccc;font-family:Arial,Helvetica,sans-serif;padding:0 24px;">
      <div style="font-size:22px;font-weight:bold;color:#ffffff;">Restart Fitness Club &mdash; TV</div>
      <div style="font-size:14px;margin-top:6px;">Nessuna immagine attiva in questo momento.</div>
    </div>`;

    const badgeText = ticker.showBadge && ticker.badgeText?.trim() ? ticker.badgeText.trim() : "";
    const barContentHtml =
      ticker.mode === "static"
        ? `<div style="padding:0 18px;font-family:Arial,Helvetica,sans-serif;color:${escapeHtml(
            ticker.textColor
          )};">
            <div style="font-size:24px;font-weight:bold;">${escapeHtml(ticker.text)}</div>
            ${
              ticker.subtitle
                ? `<div style="font-size:14px;opacity:0.85;">${escapeHtml(ticker.subtitle)}</div>`
                : ""
            }
          </div>`
        : `<marquee behavior="scroll" direction="left" scrollamount="5" style="font-family:Arial,Helvetica,sans-serif;font-size:20px;font-weight:bold;color:${escapeHtml(
            ticker.textColor
          )};">${escapeHtml(ticker.text)}</marquee>`;

    let extraLayoutHtml = "";

    if (mode === "bar") {
      const barTopOrBottom = barBottom ? "bottom:0;" : "top:0;";
      extraLayoutHtml = `<div style="position:fixed;${barTopOrBottom}left:0;width:100%;height:12%;background:${escapeHtml(
        ticker.bgColor
      )};overflow:hidden;">
        <table width="100%" height="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          ${
            frame.logoPath
              ? `<td style="width:1%;white-space:nowrap;padding:6px 12px;"><img src="/tv-lite/img?p=${encodeURIComponent(
                  frame.logoPath
                )}" style="max-height:48px;width:auto;border:0;" /></td>`
              : ""
          }
          ${
            badgeText
              ? `<td style="width:1%;white-space:nowrap;background:${escapeHtml(
                  ticker.badgeBgColor
                )};color:${escapeHtml(
                  ticker.badgeTextColor
                )};font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:bold;padding:0 18px;text-transform:uppercase;">${escapeHtml(
                  badgeText
                )}</td>`
              : ""
          }
          <td style="vertical-align:middle;">${barContentHtml}</td>
          ${
            config.showClock
              ? `<td id="tv-clock" style="width:1%;white-space:nowrap;padding:0 18px;font-family:Arial,Helvetica,sans-serif;font-size:22px;font-weight:bold;color:${escapeHtml(
                  ticker.textColor
                )};"></td>`
              : ""
          }
        </tr></table>
      </div>`;
    } else if (mode === "l-frame") {
      const sideLeftProp = sideLeft ? "left:0;" : `left:${m}%;`;
      const barLeftProp = sideLeft ? `left:${s}%;` : "left:0;";
      const sideTopProp = barBottom ? "top:0;" : `top:${s}%;`;
      const barTopProp = barBottom ? `top:${m}%;` : "top:0;";

      extraLayoutHtml = `
      <div style="position:fixed;${sideTopProp}${sideLeftProp}width:${s}%;height:${m}%;background:${escapeHtml(
        frame.bgColor
      )};color:${escapeHtml(frame.textColor)};font-family:Arial,Helvetica,sans-serif;text-align:center;overflow:hidden;">
        ${
          frame.sideImagePath
            ? `<img src="/tv-lite/img?p=${encodeURIComponent(
                frame.sideImagePath
              )}" style="max-width:90%;max-height:70%;margin:12px auto;display:block;border:0;" />`
            : ""
        }
        ${
          frame.sideTitle
            ? `<div style="font-size:20px;font-weight:bold;padding:8px 12px 2px;">${escapeHtml(
                frame.sideTitle
              )}</div>`
            : ""
        }
        ${
          frame.sideSubtitle
            ? `<div style="font-size:13px;padding:0 12px;opacity:0.85;">${escapeHtml(
                frame.sideSubtitle
              )}</div>`
            : ""
        }
      </div>
      <div style="position:fixed;${barTopProp}${sideLeftProp}width:${s}%;height:${s}%;background:${escapeHtml(
        frame.bgColor
      )};text-align:center;overflow:hidden;">
        <table width="100%" height="100%" cellpadding="8" cellspacing="0" border="0"><tr><td align="center" valign="middle">
          ${
            frame.logoPath
              ? `<img src="/tv-lite/img?p=${encodeURIComponent(
                  frame.logoPath
                )}" style="max-width:90%;max-height:90%;border:0;" />`
              : config.showClock
                ? `<div id="tv-clock" style="font-family:Arial,Helvetica,sans-serif;font-size:26px;font-weight:bold;color:${escapeHtml(
                    frame.textColor
                  )};"></div>`
                : ""
          }
        </td></tr></table>
      </div>
      <div style="position:fixed;${barTopProp}${barLeftProp}width:${m}%;height:${s}%;background:${escapeHtml(
        ticker.bgColor
      )};overflow:hidden;">
        <table width="100%" height="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          ${
            badgeText
              ? `<td style="width:1%;white-space:nowrap;background:${escapeHtml(
                  ticker.badgeBgColor
                )};color:${escapeHtml(
                  ticker.badgeTextColor
                )};font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;padding:0 20px;text-transform:uppercase;">${escapeHtml(
                  badgeText
                )}</td>`
              : ""
          }
          <td style="vertical-align:middle;">${barContentHtml}</td>
        </tr></table>
      </div>`;
    } else if (config.showClock) {
      extraLayoutHtml = `<div id="tv-clock" style="position:fixed;top:16px;right:16px;z-index:20;background:#000000;background:rgba(0,0,0,0.7);color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:22px;font-weight:bold;padding:8px 14px;border-radius:10px;border:1px solid #334155;"></div>`;
    }

    const scriptHtml = `<script type="text/javascript">
(function() {
  var box = document.getElementById("tv-media-box");
  var imgs = box ? box.getElementsByTagName("img") : [];
  var durations = [${durationsMs.join(",")}];
  var fallbackMs = ${defaultMs};
  var idx = 0;
  var total = imgs.length;
  function nextSlide() {
    if (total <= 1) return;
    imgs[idx].style.display = "none";
    idx = (idx + 1) % total;
    imgs[idx].style.display = "block";
    var wait = durations[idx] || fallbackMs;
    setTimeout(nextSlide, wait);
  }
  if (total > 1) {
    setTimeout(nextSlide, durations[0] || fallbackMs);
  }
  var clk = document.getElementById("tv-clock");
  if (clk) {
    function pad(n) { return n < 10 ? "0" + n : "" + n; }
    function tick() {
      var d = new Date();
      clk.innerHTML = pad(d.getHours()) + ":" + pad(d.getMinutes());
    }
    tick();
    setInterval(tick, 10000);
  }
})();
</script>`;

    const html = `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="utf-8" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="refresh" content="60" />
  <title>Restart TV</title>
  <style type="text/css">
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background-color: #000000;
      overflow: hidden;
    }
  </style>
</head>
<body>
  <div id="tv-media-box" style="${mediaBoxStyle}">
    ${slidesHtml}
  </div>
  ${extraLayoutHtml}
  ${scriptHtml}
</body>
</html>`;

    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
        Pragma: "no-cache",
      },
    });
  } catch (err: any) {
    const errHtml = `<!DOCTYPE html><html><body style="background:#000;color:#fff;font-family:Arial;text-align:center;padding-top:40px;">Errore caricamento TV: ${escapeHtml(
      String(err?.message || err)
    )}</body></html>`;
    return new NextResponse(errHtml, {
      status: 500,
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }
}
