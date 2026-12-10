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
// Compatible with old Opera TV / VEWD / Telefunken / Vestel browsers.
export async function GET() {
  try {
    const supabase = getAdminClient();
    const [config] = await Promise.all([
      readTvConfig(supabase),
      recordTvHeartbeat(supabase, "legacy", "lite"),
    ]);

    const now = new Date();
    // Legacy TV browsers only support static images reliably; respect ON/OFF & schedule
    const slides = (config.slides || []).filter(
      (s) => getSlideType(s) === "image" && isSlideActiveNow(s, now) && s.path
    );

    const defaultMs = Math.max(2, config.intervalSeconds || 10) * 1000;
    const durationsMs = slides.map(
      (s) => Math.max(2, s.durationSeconds || config.intervalSeconds || 10) * 1000
    );
    const isCover = config.fitMode === "cover";
    const hasTicker = Boolean(config.ticker?.enabled && config.ticker?.text?.trim());

    const imgStyle = isCover
      ? "position:fixed;top:0;left:0;width:100%;height:100%;object-fit:cover;border:0;"
      : "position:fixed;top:0;right:0;bottom:0;left:0;max-width:100%;max-height:100%;width:auto;height:auto;margin:auto;border:0;";

    const slidesHtml =
      slides.length > 0
        ? slides
            .map((s, idx) => {
              const src = `/tv-lite/img?p=${encodeURIComponent(s.path || "")}`;
              const display = idx === 0 ? "block" : "none";
              return `<img class="tv-slide" src="${escapeHtml(src)}" alt="${escapeHtml(
                s.name
              )}" style="${imgStyle}display:${display};" />`;
            })
            .join("\n    ")
        : `<div style="position:fixed;top:50%;left:0;right:0;margin-top:-40px;text-align:center;color:#cccccc;font-family:Arial,Helvetica,sans-serif;padding:0 24px;">
      <div style="font-size:24px;font-weight:bold;color:#ffffff;margin-bottom:8px;">Restart Fitness Club &mdash; TV</div>
      <div style="font-size:15px;">Nessuna immagine attiva in questo momento.</div>
    </div>`;

    const clockHtml = config.showClock
      ? `<div id="tv-clock" style="position:fixed;top:16px;right:16px;z-index:20;background:#000000;background:rgba(0,0,0,0.7);color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:22px;font-weight:bold;padding:8px 14px;border-radius:10px;border:1px solid #334155;"></div>`
      : "";

    const tickerHtml = hasTicker
      ? `<div style="position:fixed;bottom:0;left:0;right:0;height:42px;line-height:42px;z-index:20;background:#090d16;border-top:2px solid #06b6d4;color:#ffffff;font-family:Arial,Helvetica,sans-serif;font-size:16px;font-weight:bold;overflow:hidden;">
      <marquee behavior="scroll" direction="left" scrollamount="5">${escapeHtml(
        config.ticker.text
      )}</marquee>
    </div>`
      : "";

    // Pure ES3/ES5 script (no const/let/arrow functions/fetch/promises)
    const scriptHtml = `<script type="text/javascript">
(function() {
  var imgs = document.getElementsByTagName("img");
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
    ${slidesHtml}
    ${clockHtml}
    ${tickerHtml}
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
