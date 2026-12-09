// src/app/api/tv-display/route.ts
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";
import { DEFAULT_TV_CONFIG, TvDisplayConfig, TvFitMode, TvSlide } from "@/lib/tvDisplay";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SB_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const BUCKET_NAME = "tv-display";
const CONFIGS_DIR = "configs";
const LEGACY_CONFIG_PATH = "config.json";
const ALLOWED_EXTS = new Set(["jpg", "jpeg", "png", "webp"]);

function getAdminClient() {
  return createClient(SB_URL, SB_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
    },
  });
}

function isAuthed(req: NextRequest): boolean {
  return req.cookies.get("gl_auth")?.value === "ok";
}

async function ensureBucket(supabase: ReturnType<typeof getAdminClient>) {
  const { data: buckets, error: listErr } = await supabase.storage.listBuckets();
  if (listErr) throw listErr;
  const existing = (buckets || []).find((b) => b.name === BUCKET_NAME);
  if (!existing) {
    const { error: createErr } = await supabase.storage.createBucket(BUCKET_NAME, {
      public: true,
      fileSizeLimit: 25 * 1024 * 1024, // 25 MB (supports 4K PNG/JPG)
      allowedMimeTypes: ["image/jpeg", "image/png", "image/webp", "application/json"],
    });
    if (createErr && !String(createErr.message || "").toLowerCase().includes("already exists")) {
      throw createErr;
    }
  } else if (!existing.public) {
    await supabase.storage.updateBucket(BUCKET_NAME, { public: true });
  }
}

function parseConfigJson(text: string): TvDisplayConfig {
  const parsed = JSON.parse(text);
  const slides: TvSlide[] = Array.isArray(parsed?.slides) ? parsed.slides : [];
  const intervalSeconds = Math.max(2, Math.min(600, Number(parsed?.intervalSeconds) || 10));
  const fitMode: TvFitMode = parsed?.fitMode === "cover" ? "cover" : "contain";
  return {
    intervalSeconds,
    fitMode,
    updatedAt: typeof parsed?.updatedAt === "string" ? parsed.updatedAt : "",
    slides,
  };
}

async function readConfig(supabase: ReturnType<typeof getAdminClient>): Promise<TvDisplayConfig> {
  await ensureBucket(supabase);

  // List immutable versioned config files directly from Postgres (never CDN-cached)
  const { data: cfgFiles } = await supabase.storage
    .from(BUCKET_NAME)
    .list(CONFIGS_DIR, { limit: 100, sortBy: { column: "name", order: "desc" } });

  const latestJson = (cfgFiles || [])
    .filter((f) => f.name && f.name.endsWith(".json"))
    .sort((a, b) => b.name.localeCompare(a.name))[0];

  const targetPath = latestJson ? `${CONFIGS_DIR}/${latestJson.name}` : LEGACY_CONFIG_PATH;
  const { data, error } = await supabase.storage.from(BUCKET_NAME).download(targetPath);
  if (error || !data) {
    return { ...DEFAULT_TV_CONFIG, slides: [] };
  }
  try {
    return parseConfigJson(await data.text());
  } catch {
    return { ...DEFAULT_TV_CONFIG, slides: [] };
  }
}

async function writeConfig(supabase: ReturnType<typeof getAdminClient>, config: TvDisplayConfig) {
  await ensureBucket(supabase);
  const next: TvDisplayConfig = {
    ...config,
    intervalSeconds: Math.max(2, Math.min(600, Number(config.intervalSeconds) || 10)),
    fitMode: config.fitMode === "cover" ? "cover" : "contain",
    updatedAt: new Date().toISOString(),
  };

  // Write to a brand-new immutable filename so Cloudflare CDN can never return stale config
  const stamp = String(Date.now()).padStart(15, "0");
  const rand = crypto.randomBytes(4).toString("hex");
  const newPath = `${CONFIGS_DIR}/${stamp}_${rand}.json`;

  const payload = Buffer.from(JSON.stringify(next, null, 2), "utf-8");
  const { error } = await supabase.storage.from(BUCKET_NAME).upload(newPath, payload, {
    contentType: "application/json",
    upsert: false,
    cacheControl: "0",
  });
  if (error) throw error;

  // Clean up older versioned config files so storage stays tidy
  const { data: oldFiles } = await supabase.storage.from(BUCKET_NAME).list(CONFIGS_DIR, { limit: 100 });
  const toRemove = (oldFiles || [])
    .filter((f) => f.name && `${CONFIGS_DIR}/${f.name}` !== newPath)
    .map((f) => `${CONFIGS_DIR}/${f.name}`);
  if (toRemove.length > 0) {
    await supabase.storage.from(BUCKET_NAME).remove(toRemove);
  }

  return next;
}

function sanitizeFilename(name: string): { safeBase: string; ext: string } {
  const clean = (name || "image.jpg").trim();
  const parts = clean.split(".");
  const rawExt = parts.length > 1 ? parts.pop()!.toLowerCase() : "jpg";
  const ext = ALLOWED_EXTS.has(rawExt) ? rawExt : "jpg";
  const base = parts
    .join(".")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50) || "slide";
  return { safeBase: base, ext };
}

// GET /api/tv-display (public for Smart TVs & Settings)
export async function GET() {
  const supabase = getAdminClient();
  try {
    const config = await readConfig(supabase);
    return NextResponse.json(config, {
      status: 200,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
        Pragma: "no-cache",
      },
    });
  } catch (err: any) {
    console.error("GET /api/tv-display error:", err);
    return NextResponse.json(
      { error: String(err?.message || err || "Errore caricamento configurazione TV") },
      { status: 500 }
    );
  }
}

// POST /api/tv-display (auth required)
// Supports:
//  - { action: "sign-upload", filename, contentType } -> returns signed upload URL + path + publicUrl
//  - { action: "register-slide", path, name, width, height } -> appends slide to config.json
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
      const { safeBase, ext } = sanitizeFilename(filename);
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
        token: signed.token,
        signedUrl: signed.signedUrl,
        publicUrl: pub.publicUrl,
      });
    }

    if (action === "register-slide") {
      const id = String(body?.id || crypto.randomUUID());
      const path = String(body?.path || "").trim();
      const name = String(body?.name || "Immagine").trim();
      const width = Number.isFinite(Number(body?.width)) ? Number(body.width) : null;
      const height = Number.isFinite(Number(body?.height)) ? Number(body.height) : null;

      if (!path || !path.startsWith("slides/")) {
        return NextResponse.json({ error: "Percorso file non valido" }, { status: 400 });
      }

      const { data: pub } = supabase.storage.from(BUCKET_NAME).getPublicUrl(path);
      const config = await readConfig(supabase);

      const newSlide: TvSlide = {
        id,
        path,
        url: pub.publicUrl,
        name,
        width,
        height,
        createdAt: new Date().toISOString(),
      };

      const saved = await writeConfig(supabase, {
        ...config,
        slides: [...config.slides, newSlide],
      });

      return NextResponse.json({ ok: true, slide: newSlide, config: saved });
    }

    return NextResponse.json({ error: "Azione non valida" }, { status: 400 });
  } catch (err: any) {
    console.error("POST /api/tv-display error:", err);
    return NextResponse.json(
      { error: String(err?.message || err || "Errore upload immagine TV") },
      { status: 500 }
    );
  }
}

// PATCH /api/tv-display (auth required) - update intervalSeconds, fitMode, or slide order
export async function PATCH(req: NextRequest) {
  if (!isAuthed(req)) {
    return NextResponse.json({ error: "Non autorizzato" }, { status: 401 });
  }

  const supabase = getAdminClient();
  try {
    const body = await req.json();
    const config = await readConfig(supabase);

    let nextSlides = config.slides;
    if (Array.isArray(body?.slideOrder)) {
      const byId = new Map(config.slides.map((s) => [s.id, s]));
      const ordered: TvSlide[] = [];
      for (const sid of body.slideOrder) {
        const found = byId.get(String(sid));
        if (found) {
          ordered.push(found);
          byId.delete(String(sid));
        }
      }
      // Keep any slide that wasn't listed just in case
      for (const leftover of byId.values()) ordered.push(leftover);
      nextSlides = ordered;
    }

    const nextInterval =
      body?.intervalSeconds !== undefined
        ? Math.max(2, Math.min(600, Math.round(Number(body.intervalSeconds) || 10)))
        : config.intervalSeconds;

    const nextFitMode: TvFitMode =
      body?.fitMode === "cover" || body?.fitMode === "contain"
        ? body.fitMode
        : config.fitMode;

    const saved = await writeConfig(supabase, {
      ...config,
      intervalSeconds: nextInterval,
      fitMode: nextFitMode,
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
      return NextResponse.json({ error: "ID immagine mancante" }, { status: 400 });
    }

    const config = await readConfig(supabase);
    const target = config.slides.find((s) => s.id === id);
    if (!target) {
      return NextResponse.json({ error: "Immagine non trovata" }, { status: 404 });
    }

    if (target.path) {
      await supabase.storage.from(BUCKET_NAME).remove([target.path]);
    }

    const saved = await writeConfig(supabase, {
      ...config,
      slides: config.slides.filter((s) => s.id !== id),
    });

    return NextResponse.json({ ok: true, config: saved });
  } catch (err: any) {
    console.error("DELETE /api/tv-display error:", err);
    return NextResponse.json(
      { error: String(err?.message || err || "Errore eliminazione immagine TV") },
      { status: 500 }
    );
  }
}
