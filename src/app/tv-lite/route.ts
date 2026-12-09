// src/app/tv-lite/route.ts
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminClient, readTvConfig } from "@/lib/tvDisplayServer";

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
    const config = await readTvConfig(supabase);
    const slides = config.slides || [];
    const intervalMs = Math.max(2, config.intervalSeconds || 10) * 1000;
    const isCover = config.fitMode === "cover";

    const imgStyle = isCover
      ? "position:fixed;top:0;left:0;width:100%;height:100%;object-fit:cover;border:0;"
      : "position:fixed;top:0;right:0;bottom:0;left:0;max-width:100%;max-height:100%;width:auto;height:auto;margin:auto;border:0;";

    const slidesHtml =
      slides.length > 0
        ? slides
            .map((s, idx) => {
              const src = `/tv-lite/img?p=${encodeURIComponent(s.path)}`;
              const display = idx === 0 ? "block" : "none";
              return `<img class="tv-slide" src="${escapeHtml(src)}" alt="${escapeHtml(
                s.name
              )}" style="${imgStyle}display:${display};" />`;
            })
            .join("\n    ")
        : `<div style="position:fixed;top:50%;left:0;right:0;margin-top:-40px;text-align:center;color:#cccccc;font-family:Arial,Helvetica,sans-serif;padding:0 24px;">
      <div style="font-size:24px;font-weight:bold;color:#ffffff;margin-bottom:8px;">Restart Fitness Club &mdash; TV</div>
      <div style="font-size:15px;">Nessuna immagine caricata. Caricala da Impostazioni &rarr; Schermo Smart TV.</div>
    </div>`;

    // Pure ES3/ES5 script (no const/let/arrow functions/fetch/promises)
    const scriptHtml =
      slides.length > 1
        ? `<script type="text/javascript">
(function() {
  var imgs = document.getElementsByTagName("img");
  var idx = 0;
  var total = imgs.length;
  if (total > 1) {
    setInterval(function() {
      imgs[idx].style.display = "none";
      idx = (idx + 1) % total;
      imgs[idx].style.display = "block";
    }, ${intervalMs});
  }
})();
</script>`
        : "";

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
