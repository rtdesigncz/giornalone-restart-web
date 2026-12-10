// src/app/api/tv-display/route.ts
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import {
  DEFAULT_TV_TICKER,
  TvFitMode,
  TvSlide,
  extractYouTubeId,
} from "@/lib/tvDisplay";
import {
  BUCKET_NAME,
  ensureBucket,
  getAdminClient,
  getTvOnlineStatus,
  readTvConfig,
  recordTvHeartbeat,
  sanitizeFilename,
  writeTvConfig,
} from "@/lib/tvDisplayServer";

function isAuthed(req: NextRequest): boolean {
  return req.cookies.get("gl_auth")?.value === "ok";
}

// GET /api/tv-display (public for Smart TVs & Settings)
// Optional query params:
//  - tvId=<id>&mode=tv|lite : records heartbeat for "TV online" indicator
//  - includeStatus=1 : appends onlineStatus object (used by Settings UI)
export async function GET(req: NextRequest) {
  const supabase = getAdminClient();
  try {
    const tvId = req.nextUrl.searchParams.get("tvId");
    const mode = req.nextUrl.searchParams.get("mode") === "lite" ? "lite" : "tv";
    const includeStatus = req.nextUrl.searchParams.get("includeStatus") === "1";

    const [config, onlineStatus] = await Promise.all([
      readTvConfig(supabase),
      includeStatus ? getTvOnlineStatus(supabase) : Promise.resolve(undefined),
      tvId ? recordTvHeartbeat(supabase, tvId, mode) : Promise.resolve(),
    ]);

    const buildId = process.env.VERCEL_GIT_COMMIT_SHA || "local";

    return NextResponse.json(
      includeStatus ? { ...config, buildId, onlineStatus } : { ...config, buildId },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
          Pragma: "no-cache",
        },
      }
    );
  } catch (err: any) {
    console.error("GET /api/tv-display error:", err);
    return NextResponse.json(
      { error: String(err?.message || err || "Errore caricamento configurazione TV") },
      { status: 500 }
    );
  }
}

// POST /api/tv-display (auth required)
// Actions:
//  - sign-upload: returns signed URL for direct image/MP4 upload to Supabase Storage
//  - register-slide: saves uploaded image/video slide into config
//  - add-youtube: adds a YouTube video slide into config (zero storage used)
export async function POST(req: NextRequest) {
  if (!isAuthed(req)) {
    return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  }

  const supabase = getAdminClient();
  try {
    await ensureBucket(supabase);
    const body = await req.json();
    const action = String(body?.action || "");

    if (action === "sign-upload") {
      const filename = String(body?.filename || "slide.jpg");
      const { safeBase, ext, mediaType } = sanitizeFilename(filename);
      const id = crypto.randomUUID();
      const path = `slides/${Date.now()}_${id.slice(0, 8)}_${safeBase}.${ext}`;

      const { data: signed, error: signErr } = await supabase.storage
        .from(BUCKET_NAME)
        .createSignedUploadUrl(path);
      if (signErr || !signed) throw signErr || new Error("Impossibile generare URL di upload");

      const { data: pub } = supabase.storage.from(BUCKET_NAME).getPublicUrl(path);

      return NextResponse.json({
        id,
        path,
        mediaType,
        token: signed.token,
        signedUrl: signed.signedUrl,
        publicUrl: pub.publicUrl,
      });
    }

    if (action === "register-slide") {
      const id = String(body?.id || crypto.randomUUID());
      const path = String(body?.path || "").trim();
      const name = String(body?.name || "Slide").trim();
      const type = body?.type === "video" ? "video" : "image";
      const width = Number.isFinite(Number(body?.width)) ? Number(body.width) : null;
      const height = Number.isFinite(Number(body?.height)) ? Number(body.height) : null;

      if (!path || !path.startsWith("slides/")) {
        return NextResponse.json({ error: "Percorso file non valido" }, { status: 400 });
      }

      const { data: pub } = supabase.storage.from(BUCKET_NAME).getPublicUrl(path);
      const config = await readTvConfig(supabase);

      const newSlide: TvSlide = {
        id,
        type,
        path,
        url: pub.publicUrl,
        youtubeId: null,
        name,
        width,
        height,
        createdAt: new Date().toISOString(),
        enabled: true,
        durationSeconds: null,
        startDate: null,
        endDate: null,
        startTime: null,
        endTime: null,
        qrUrl: null,
        qrLabel: null,
        qrPosition: "bottom-right",
      };

      const saved = await writeTvConfig(supabase, {
        ...config,
        slides: [...config.slides, newSlide],
      });

      return NextResponse.json({ ok: true, slide: newSlide, config: saved });
    }

    if (action === "add-youtube") {
      const rawUrl = String(body?.url || "").trim();
      const youtubeId = extractYouTubeId(rawUrl);
      if (!youtubeId) {
        return NextResponse.json(
          { error: "Link YouTube non valido. Incolla un link youtube.com o youtu.be valido." },
          { status: 400 }
        );
      }

      const name = String(body?.name || "").trim() || `Video YouTube (${youtubeId})`;
      const durationSeconds =
        body?.durationSeconds !== undefined &&
        body?.durationSeconds !== null &&
        body?.durationSeconds !== "" &&
        Number.isFinite(Number(body.durationSeconds))
          ? Math.max(5, Math.min(3600, Math.round(Number(body.durationSeconds))))
          : null;

      const config = await readTvConfig(supabase);
      const newSlide: TvSlide = {
        id: crypto.randomUUID(),
        type: "youtube",
        path: null,
        url: `https://www.youtube.com/watch?v=${youtubeId}`,
        youtubeId,
        name,
        width: 1920,
        height: 1080,
        createdAt: new Date().toISOString(),
        enabled: true,
        durationSeconds,
        startDate: null,
        endDate: null,
        startTime: null,
        endTime: null,
        qrUrl: null,
        qrLabel: null,
        qrPosition: "bottom-right",
      };

      const saved = await writeTvConfig(supabase, {
        ...config,
        slides: [...config.slides, newSlide],
      });

      return NextResponse.json({ ok: true, slide: newSlide, config: saved });
    }

    return NextResponse.json({ error: "Azione non valida" }, { status: 400 });
  } catch (err: any) {
    console.error("POST /api/tv-display error:", err);
    return NextResponse.json(
      { error: String(err?.message || err || "Errore upload contenuto TV") },
      { status: 500 }
    );
  }
}

// PATCH /api/tv-display (auth required)
// Supports updating: intervalSeconds, fitMode, showClock, ticker, slideOrder, and updateSlide
export async function PATCH(req: NextRequest) {
  if (!isAuthed(req)) {
    return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  }

  const supabase = getAdminClient();
  try {
    const body = await req.json();
    const config = await readTvConfig(supabase);

    let nextSlides = [...config.slides];

    if (Array.isArray(body?.slideOrder)) {
      const byId = new Map(nextSlides.map((s) => [s.id, s]));
      const ordered: TvSlide[] = [];
      for (const sid of body.slideOrder) {
        const found = byId.get(String(sid));
        if (found) {
          ordered.push(found);
          byId.delete(String(sid));
        }
      }
      for (const leftover of byId.values()) ordered.push(leftover);
      nextSlides = ordered;
    }

    if (body?.updateSlide && typeof body.updateSlide === "object") {
      const sid = String(body.updateSlide.id || "");
      const patch = body.updateSlide.patch || {};
      nextSlides = nextSlides.map((s) => {
        if (s.id !== sid) return s;
        return {
          ...s,
          name: patch.name !== undefined ? String(patch.name || s.name).trim() || s.name : s.name,
          enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : s.enabled,
          durationSeconds:
            patch.durationSeconds !== undefined
              ? patch.durationSeconds === null || patch.durationSeconds === ""
                ? null
                : Math.max(2, Math.min(3600, Math.round(Number(patch.durationSeconds) || 10)))
              : s.durationSeconds,
          startDate:
            patch.startDate !== undefined
              ? patch.startDate && /^\d{4}-\d{2}-\d{2}$/.test(String(patch.startDate))
                ? String(patch.startDate)
                : null
              : s.startDate,
          endDate:
            patch.endDate !== undefined
              ? patch.endDate && /^\d{4}-\d{2}-\d{2}$/.test(String(patch.endDate))
                ? String(patch.endDate)
                : null
              : s.endDate,
          startTime:
            patch.startTime !== undefined
              ? patch.startTime && /^\d{2}:\d{2}$/.test(String(patch.startTime))
                ? String(patch.startTime)
                : null
              : s.startTime,
          endTime:
            patch.endTime !== undefined
              ? patch.endTime && /^\d{2}:\d{2}$/.test(String(patch.endTime))
                ? String(patch.endTime)
                : null
              : s.endTime,
          qrUrl:
            patch.qrUrl !== undefined
              ? String(patch.qrUrl || "").trim() || null
              : s.qrUrl,
          qrLabel:
            patch.qrLabel !== undefined
              ? String(patch.qrLabel || "").trim() || null
              : s.qrLabel,
          qrPosition:
            patch.qrPosition === "bottom-left" ||
            patch.qrPosition === "top-right" ||
            patch.qrPosition === "top-left" ||
            patch.qrPosition === "bottom-right"
              ? patch.qrPosition
              : s.qrPosition,
        };
      });
    }

    const nextInterval =
      body?.intervalSeconds !== undefined
        ? Math.max(2, Math.min(600, Math.round(Number(body.intervalSeconds) || 10)))
        : config.intervalSeconds;

    const nextFitMode: TvFitMode =
      body?.fitMode === "cover" || body?.fitMode === "contain"
        ? body.fitMode
        : config.fitMode;

    const nextShowClock =
      body?.showClock !== undefined ? Boolean(body.showClock) : config.showClock;

    const nextTicker =
      body?.ticker && typeof body.ticker === "object"
        ? {
            enabled:
              body.ticker.enabled !== undefined
                ? Boolean(body.ticker.enabled)
                : config.ticker.enabled,
            text:
              body.ticker.text !== undefined
                ? String(body.ticker.text || "").trim()
                : config.ticker.text,
            speedSeconds:
              body.ticker.speedSeconds !== undefined
                ? Math.max(10, Math.min(90, Math.round(Number(body.ticker.speedSeconds) || DEFAULT_TV_TICKER.speedSeconds)))
                : config.ticker.speedSeconds,
          }
        : config.ticker;

    const saved = await writeTvConfig(supabase, {
      ...config,
      intervalSeconds: nextInterval,
      fitMode: nextFitMode,
      showClock: nextShowClock,
      ticker: nextTicker,
      slides: nextSlides,
    });

    return NextResponse.json({ ok: true, config: saved });
  } catch (err: any) {
    console.error("PATCH /api/tv-display error:", err);
    return NextResponse.json(
      { error: String(err?.message || err || "Errore aggiornamento impostazioni TV") },
      { status: 500 }
    );
  }
}

// DELETE /api/tv-display?id=... (auth required)
export async function DELETE(req: NextRequest) {
  if (!isAuthed(req)) {
    return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  }

  const supabase = getAdminClient();
  try {
    const id = req.nextUrl.searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "ID slide mancante" }, { status: 400 });
    }

    const config = await readTvConfig(supabase);
    const target = config.slides.find((s) => s.id === id);
    if (!target) {
      return NextResponse.json({ error: "Contenuto non trovato" }, { status: 404 });
    }

    if (target.path) {
      await supabase.storage.from(BUCKET_NAME).remove([target.path]);
    }

    const saved = await writeTvConfig(supabase, {
      ...config,
      slides: config.slides.filter((s) => s.id !== id),
    });

    return NextResponse.json({ ok: true, config: saved });
  } catch (err: any) {
    console.error("DELETE /api/tv-display error:", err);
    return NextResponse.json(
      { error: String(err?.message || err || "Errore eliminazione contenuto TV") },
      { status: 500 }
    );
  }
}
