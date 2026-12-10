// src/app/tv-lite/img/route.ts
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { BUCKET_NAME, getAdminClient } from "@/lib/tvDisplayServer";

// Same-origin image proxy for legacy Smart TV browsers (e.g. Opera TV / VEWD)
// so the TV never has to negotiate a separate HTTPS connection to Supabase Storage.
export async function GET(req: NextRequest) {
  const path = String(req.nextUrl.searchParams.get("p") || "").trim();
  if (!path || (!path.startsWith("slides/") && !path.startsWith("assets/")) || path.includes("..")) {
    return new NextResponse("Not found", { status: 404 });
  }

  try {
    const supabase = getAdminClient();
    const { data, error } = await supabase.storage.from(BUCKET_NAME).download(path);
    if (error || !data) {
      return new NextResponse("Not found", { status: 404 });
    }

    const ext = path.split(".").pop()?.toLowerCase() || "jpg";
    const contentType =
      ext === "png"
        ? "image/png"
        : ext === "webp"
          ? "image/webp"
          : "image/jpeg";

    const buf = Buffer.from(await data.arrayBuffer());
    return new NextResponse(buf, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
      },
    });
  } catch {
    return new NextResponse("Error loading image", { status: 500 });
  }
}
