// src/app/api/tv-display/route.ts
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { TvClockPosition, TvFitMode, TvSlide, extractYouTubeId } from "@/lib/tvDisplay";
import {
  ASSETS_DIR,
  BUCKET_NAME,
  deleteTvTemplate,
  ensureBucket,
  getAdminClient,
  getTvOnlineStatus,
  listTvConfigBackups,
  normalizeBrandLogo,
  normalizeFrame,
  normalizeTicker,
  readTvConfig,
  readTvTemplates,
  recordTvHeartbeat,
  restoreTvConfigBackup,
  sanitizeFilename,
  saveTvTemplate,
  writeTvConfig,
} from "@/lib/tvDisplayServer";

function isAuthed(req: NextRequest): boolean {
  return req.cookies.get("gl_auth")?.value === "ok";
}

// GET /api/tv-display (public for Smart TVs & Settings)
export async function GET(req: NextRequest) {
  const supabase = getAdminClient();
  try {
    const tvId = req.nextUrl.searchParams.get("tvId");
    const mode = req.nextUrl.searchParams.get("mode") === "lite" ? "lite" : "tv";
    const includeStatus = req.nextUrl.searchParams.get("includeStatus") === "1";
    const includeBackups = req.nextUrl.searchParams.get("includeBackups") === "1" && isAuthed(req);
    const includeTemplates =
      req.nextUrl.searchParams.get("includeTemplates") === "1" && isAuthed(req);

    const [config, onlineStatus, backups, templates] = await Promise.all([
      readTvConfig(supabase),
      includeStatus ? getTvOnlineStatus(supabase) : Promise.resolve(undefined),
      includeBackups ? listTvConfigBackups(supabase, 15) : Promise.resolve(undefined),
      includeTemplates ? readTvTemplates(supabase) : Promise.resolve(undefined),
      tvId ? recordTvHeartbeat(supabase, tvId, mode) : Promise.resolve(),
    ]);

    const buildId = process.env.VERCEL_GIT_COMMIT_SHA || "local";

    return NextResponse.json(
      {
        ...config,
        buildId,
        ...(includeStatus ? { onlineStatus } : {}),
        ...(includeBackups ? { backups } : {}),
        ...(includeTemplates ? { templates } : {}),
      },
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

    // Signed upload for brandLogo or any column slot image (supports transparent PNGs!)
    if (action === "sign-asset") {
      const assetType =
        body?.assetType === "slotImage"
          ? "slotImage"
          : body?.assetType === "sideImage"
            ? "sideImage"
            : "logo";
      const filename = String(body?.filename || `${assetType}.png`);
      const { safeBase, ext } = sanitizeFilename(filename);
      const safeExt = ["png", "jpg", "jpeg", "webp", "gif", "svg", "avif"].includes(ext) ? ext : "png";
      const path = `${ASSETS_DIR}/${assetType}_${Date.now()}_${crypto.randomBytes(3).toString("hex")}_${safeBase}.${safeExt}`;

      const { data: signed, error: signErr } = await supabase.storage
        .from(BUCKET_NAME)
        .createSignedUploadUrl(path);
      if (signErr || !signed) throw signErr || new Error("Impossibile generare URL di upload");

      const { data: pub } = supabase.storage.from(BUCKET_NAME).getPublicUrl(path);
      return NextResponse.json({
        path,
        token: signed.token,
        signedUrl: signed.signedUrl,
        publicUrl: pub.publicUrl,
      });
    }

    // Save uploaded brand logo permanently (separate from layout/slots)
    if (action === "set-asset") {
      const assetType = body?.assetType === "sideImage" ? "sideImage" : "logo";
      const path = String(body?.path || "").trim();
      if (!path || !path.startsWith(`${ASSETS_DIR}/`)) {
        return NextResponse.json({ error: "Percorso immagine non valido" }, { status: 400 });
      }

      const { data: pub } = supabase.storage.from(BUCKET_NAME).getPublicUrl(path);
      const config = await readTvConfig(supabase);

      if (assetType === "logo") {
        const prevPath = config.brandLogo.path || config.frame.logoPath;
        if (prevPath && prevPath !== path) {
          await supabase.storage.from(BUCKET_NAME).remove([prevPath]).catch(() => {});
        }
        const saved = await writeTvConfig(supabase, {
          ...config,
          brandLogo: {
            ...config.brandLogo,
            url: pub.publicUrl,
            path,
            enabled: true,
          },
          frame: {
            ...config.frame,
            logoUrl: pub.publicUrl,
            logoPath: path,
          },
        });
        return NextResponse.json({ ok: true, config: saved });
      }

      const prevPath = config.frame.sideImagePath;
      if (prevPath && prevPath !== path) {
        await supabase.storage.from(BUCKET_NAME).remove([prevPath]).catch(() => {});
      }
      const saved = await writeTvConfig(supabase, {
        ...config,
        frame: { ...config.frame, sideImageUrl: pub.publicUrl, sideImagePath: path },
      });
      return NextResponse.json({ ok: true, config: saved });
    }

    if (action === "remove-asset") {
      const assetType =
        body?.assetType === "slotImage"
          ? "slotImage"
          : body?.assetType === "sideImage"
            ? "sideImage"
            : "logo";
      const config = await readTvConfig(supabase);

      if (assetType === "slotImage") {
        const pathToRemove = String(body?.path || "").trim();
        if (pathToRemove && pathToRemove.startsWith(`${ASSETS_DIR}/`)) {
          await supabase.storage.from(BUCKET_NAME).remove([pathToRemove]).catch(() => {});
        }
        return NextResponse.json({ ok: true });
      }

      if (assetType === "logo") {
        const prevPath = config.brandLogo.path || config.frame.logoPath;
        if (prevPath) {
          await supabase.storage.from(BUCKET_NAME).remove([prevPath]).catch(() => {});
        }
        const saved = await writeTvConfig(supabase, {
          ...config,
          brandLogo: { ...config.brandLogo, url: null, path: null },
          frame: { ...config.frame, logoUrl: null, logoPath: null },
        });
        return NextResponse.json({ ok: true, config: saved });
      }

      const prevPath = config.frame.sideImagePath;
      if (prevPath) {
        await supabase.storage.from(BUCKET_NAME).remove([prevPath]).catch(() => {});
      }
      const saved = await writeTvConfig(supabase, {
        ...config,
        frame: { ...config.frame, sideImageUrl: null, sideImagePath: null },
      });
      return NextResponse.json({ ok: true, config: saved });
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
        youtubeHideIntro: Boolean(body?.youtubeHideIntro),
        youtubeHideSeconds:
          body?.youtubeHideSeconds !== undefined && Number.isFinite(Number(body.youtubeHideSeconds))
            ? Math.max(2, Math.min(8, Math.round(Number(body.youtubeHideSeconds) * 10) / 10))
            : 3.5,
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
        youtubeHideIntro: Boolean(body?.youtubeHideIntro),
        youtubeHideSeconds:
          body?.youtubeHideSeconds !== undefined && Number.isFinite(Number(body.youtubeHideSeconds))
            ? Math.max(2, Math.min(8, Math.round(Number(body.youtubeHideSeconds) * 10) / 10))
            : 3.5,
      };

      const saved = await writeTvConfig(supabase, {
        ...config,
        slides: [...config.slides, newSlide],
      });

      return NextResponse.json({ ok: true, slide: newSlide, config: saved });
    }

    if (action === "restore-backup") {
      const fileName = String(body?.fileName || "").trim();
      const restored = await restoreTvConfigBackup(supabase, fileName);
      return NextResponse.json({ ok: true, config: restored });
    }

    if (action === "save-template") {
      const name = String(body?.name || "").trim();
      if (!name) {
        return NextResponse.json({ error: "Inserisci un nome per il template" }, { status: 400 });
      }
      const config = await readTvConfig(supabase);
      const res = await saveTvTemplate(supabase, {
        id: body?.id ? String(body.id) : null,
        name,
        fitMode: body?.fitMode === "cover" || body?.fitMode === "contain" ? body.fitMode : config.fitMode,
        showClock: body?.showClock !== undefined ? Boolean(body.showClock) : config.showClock,
        clockPosition: (body?.clockPosition || config.clockPosition) as TvClockPosition,
        brandLogo: body?.brandLogo ? normalizeBrandLogo(body.brandLogo) : config.brandLogo,
        ticker: body?.ticker ? normalizeTicker(body.ticker) : config.ticker,
        frame: body?.frame
          ? normalizeFrame(body.frame, Boolean(body?.ticker?.enabled ?? config.ticker.enabled))
          : config.frame,
      });
      return NextResponse.json({ ok: true, ...res });
    }

    if (action === "delete-template") {
      const id = String(body?.id || "").trim();
      if (!id) {
        return NextResponse.json({ error: "ID template mancante" }, { status: 400 });
      }
      const templates = await deleteTvTemplate(supabase, id);
      return NextResponse.json({ ok: true, templates });
    }

    if (action === "apply-template") {
      const id = String(body?.id || "").trim();
      if (!id) {
        return NextResponse.json({ error: "ID template mancante" }, { status: 400 });
      }
      const [config, templates] = await Promise.all([
        readTvConfig(supabase),
        readTvTemplates(supabase),
      ]);
      const tpl = templates.find((t) => t.id === id);
      if (!tpl) {
        return NextResponse.json({ error: "Template non trovato" }, { status: 404 });
      }
      const saved = await writeTvConfig(supabase, {
        ...config,
        fitMode: tpl.fitMode,
        showClock: tpl.showClock,
        clockPosition: tpl.clockPosition,
        brandLogo: tpl.brandLogo,
        ticker: tpl.ticker,
        frame: tpl.frame,
      });
      return NextResponse.json({ ok: true, config: saved });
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
          youtubeHideIntro:
            patch.youtubeHideIntro !== undefined
              ? Boolean(patch.youtubeHideIntro)
              : s.youtubeHideIntro,
          youtubeHideSeconds:
            patch.youtubeHideSeconds !== undefined && Number.isFinite(Number(patch.youtubeHideSeconds))
              ? Math.max(2, Math.min(8, Math.round(Number(patch.youtubeHideSeconds) * 10) / 10))
              : s.youtubeHideSeconds,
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

    const nextClockPosition: TvClockPosition =
      body?.clockPosition !== undefined
        ? (String(body.clockPosition) as TvClockPosition)
        : config.clockPosition;

    const nextBrandLogo =
      body?.brandLogo && typeof body.brandLogo === "object"
        ? normalizeBrandLogo({ ...config.brandLogo, ...body.brandLogo })
        : config.brandLogo;

    const nextTicker =
      body?.ticker && typeof body.ticker === "object"
        ? normalizeTicker({ ...config.ticker, ...body.ticker })
        : config.ticker;

    const nextFrame =
      body?.frame && typeof body.frame === "object"
        ? normalizeFrame({ ...config.frame, ...body.frame }, nextTicker.enabled)
        : config.frame;

    // Clean up any removed slot image files from Storage ONLY if not referenced by any saved Template
    const prevSlotPaths = new Set(
      (config.frame.slots || []).map((s) => s.imagePath).filter(Boolean) as string[]
    );
    const nextSlotPaths = new Set(
      (nextFrame.slots || []).map((s) => s.imagePath).filter(Boolean) as string[]
    );
    const candidateOrphans = Array.from(prevSlotPaths).filter(
      (p) => !nextSlotPaths.has(p) && p.startsWith(`${ASSETS_DIR}/`)
    );
    if (candidateOrphans.length > 0) {
      try {
        const templates = await readTvTemplates(supabase);
        const templateProtectedPaths = new Set<string>();
        for (const tpl of templates) {
          for (const sl of tpl.frame.slots || []) {
            if (sl.imagePath) templateProtectedPaths.add(sl.imagePath);
          }
        }
        const safeOrphans = candidateOrphans.filter((p) => !templateProtectedPaths.has(p));
        if (safeOrphans.length > 0) {
          supabase.storage.from(BUCKET_NAME).remove(safeOrphans).catch(() => {});
        }
      } catch {
        // If templates can't be read, never delete assets blindly
      }
    }

    const saved = await writeTvConfig(supabase, {
      ...config,
      intervalSeconds: nextInterval,
      fitMode: nextFitMode,
      showClock: nextShowClock,
      clockPosition: nextClockPosition,
      brandLogo: nextBrandLogo,
      ticker: nextTicker,
      frame: nextFrame,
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
