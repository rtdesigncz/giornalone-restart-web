// src/lib/tvDisplayServer.ts
import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";
import { DEFAULT_TV_CONFIG, TvDisplayConfig, TvFitMode, TvSlide } from "./tvDisplay";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SB_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

export const BUCKET_NAME = "tv-display";
export const CONFIGS_DIR = "configs";
export const LEGACY_CONFIG_PATH = "config.json";
export const ALLOWED_EXTS = new Set(["jpg", "jpeg", "png", "webp"]);

export function getAdminClient() {
  return createClient(SB_URL, SB_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
    },
  });
}

export async function ensureBucket(supabase: ReturnType<typeof getAdminClient>) {
  const { data: buckets, error: listErr } = await supabase.storage.listBuckets();
  if (listErr) throw listErr;
  const existing = (buckets || []).find((b) => b.name === BUCKET_NAME);
  if (!existing) {
    const { error: createErr } = await supabase.storage.createBucket(BUCKET_NAME, {
      public: true,
      fileSizeLimit: 25 * 1024 * 1024,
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

export async function readTvConfig(
  supabase: ReturnType<typeof getAdminClient>
): Promise<TvDisplayConfig> {
  await ensureBucket(supabase);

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

export async function writeTvConfig(
  supabase: ReturnType<typeof getAdminClient>,
  config: TvDisplayConfig
): Promise<TvDisplayConfig> {
  await ensureBucket(supabase);
  const next: TvDisplayConfig = {
    ...config,
    intervalSeconds: Math.max(2, Math.min(600, Number(config.intervalSeconds) || 10)),
    fitMode: config.fitMode === "cover" ? "cover" : "contain",
    updatedAt: new Date().toISOString(),
  };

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

  const { data: oldFiles } = await supabase.storage
    .from(BUCKET_NAME)
    .list(CONFIGS_DIR, { limit: 100 });
  const toRemove = (oldFiles || [])
    .filter((f) => f.name && `${CONFIGS_DIR}/${f.name}` !== newPath)
    .map((f) => `${CONFIGS_DIR}/${f.name}`);
  if (toRemove.length > 0) {
    await supabase.storage.from(BUCKET_NAME).remove(toRemove);
  }

  return next;
}

export function sanitizeFilename(name: string): { safeBase: string; ext: string } {
  const clean = (name || "image.jpg").trim();
  const parts = clean.split(".");
  const rawExt = parts.length > 1 ? parts.pop()!.toLowerCase() : "jpg";
  const ext = ALLOWED_EXTS.has(rawExt) ? rawExt : "jpg";
  const base =
    parts
      .join(".")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "slide";
  return { safeBase: base, ext };
}
