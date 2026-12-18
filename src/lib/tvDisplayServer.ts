// src/lib/tvDisplayServer.ts
import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";
import {
  DEFAULT_TV_BRAND_LOGO,
  DEFAULT_TV_CONFIG,
  DEFAULT_TV_FRAME,
  DEFAULT_TV_TICKER,
  TvBrandLogoConfig,
  TvClockPosition,
  TvColumnSlot,
  TvColumnSlotType,
  TvDeviceHeartbeat,
  TvDisplayConfig,
  TvFitMode,
  TvFrameConfig,
  TvLayoutMode,
  TvLayoutTemplate,
  TvOnlineStatus,
  TvSlide,
  TvSlotSize,
  TvTickerBadgeIcon,
  TvTickerConfig,
  getSlotHeightWeight,
} from "./tvDisplay";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SB_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

export const BUCKET_NAME = "tv-display";
export const CONFIGS_DIR = "configs";
export const TEMPLATES_DIR = "templates";
export const ASSETS_DIR = "assets";
export const HEARTBEATS_DIR = "heartbeats";
export const LEGACY_CONFIG_PATH = "config.json";
export const ALLOWED_IMAGE_EXTS = new Set(["jpg", "jpeg", "png", "webp", "gif", "svg", "avif"]);
export const ALLOWED_VIDEO_EXTS = new Set(["mp4", "webm"]);
export const ALLOWED_EXTS = new Set([...ALLOWED_IMAGE_EXTS, ...ALLOWED_VIDEO_EXTS]);

const VALID_BADGE_ICONS = new Set<TvTickerBadgeIcon>([
  "none",
  "megaphone",
  "info",
  "star",
  "bell",
  "calendar",
  "zap",
  "flame",
  "sparkles",
]);

const VALID_CLOCK_POSITIONS = new Set<TvClockPosition>([
  "top-right",
  "top-left",
  "bottom-right",
  "bottom-left",
  "bar",
  "slot",
]);

const VALID_SLOT_TYPES = new Set<TvColumnSlotType>(["text", "image", "qr", "clock"]);
const VALID_SLOT_SIZES = new Set<TvSlotSize>(["sm", "md", "lg"]);

const ONLINE_WINDOW_MS = 90_000;
const STALE_HEARTBEAT_MS = 24 * 60 * 60 * 1000;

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
      fileSizeLimit: 45 * 1024 * 1024,
      allowedMimeTypes: [
        "image/jpeg",
        "image/png",
        "image/webp",
        "video/mp4",
        "video/webm",
        "application/json",
      ],
    });
    if (createErr && !String(createErr.message || "").toLowerCase().includes("already exists")) {
      throw createErr;
    }
  } else if (!existing.public) {
    await supabase.storage.updateBucket(BUCKET_NAME, {
      public: true,
      fileSizeLimit: 45 * 1024 * 1024,
      allowedMimeTypes: [
        "image/jpeg",
        "image/png",
        "image/webp",
        "video/mp4",
        "video/webm",
        "application/json",
      ],
    });
  }
}

function safeHex(val: unknown, fallback: string): string {
  if (typeof val === "string" && /^#[0-9a-fA-F]{3,8}$/.test(val.trim())) {
    return val.trim();
  }
  return fallback;
}

function safeOptionalHex(val: unknown): string | null {
  if (typeof val === "string" && /^#[0-9a-fA-F]{3,8}$/.test(val.trim())) {
    return val.trim();
  }
  return null;
}

function normalizeSlide(raw: any): TvSlide {
  return {
    id: String(raw?.id || crypto.randomUUID()),
    type:
      raw?.type === "video" || raw?.type === "youtube" || raw?.type === "image"
        ? raw.type
        : raw?.youtubeId
          ? "youtube"
          : "image",
    path: typeof raw?.path === "string" ? raw.path : null,
    url: String(raw?.url || ""),
    youtubeId: typeof raw?.youtubeId === "string" ? raw.youtubeId : null,
    name: String(raw?.name || "Slide"),
    width: Number.isFinite(Number(raw?.width)) ? Number(raw.width) : null,
    height: Number.isFinite(Number(raw?.height)) ? Number(raw.height) : null,
    createdAt: typeof raw?.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
    enabled: raw?.enabled === false ? false : true,
    durationSeconds:
      raw?.durationSeconds !== null &&
      raw?.durationSeconds !== undefined &&
      raw?.durationSeconds !== "" &&
      Number.isFinite(Number(raw.durationSeconds))
        ? Math.max(2, Math.min(3600, Math.round(Number(raw.durationSeconds))))
        : null,
    startDate:
      typeof raw?.startDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.startDate)
        ? raw.startDate
        : null,
    endDate:
      typeof raw?.endDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.endDate)
        ? raw.endDate
        : null,
    startTime:
      typeof raw?.startTime === "string" && /^\d{2}:\d{2}$/.test(raw.startTime)
        ? raw.startTime
        : null,
    endTime:
      typeof raw?.endTime === "string" && /^\d{2}:\d{2}$/.test(raw.endTime)
        ? raw.endTime
        : null,
    qrUrl: typeof raw?.qrUrl === "string" && raw.qrUrl.trim() ? raw.qrUrl.trim() : null,
    qrLabel: typeof raw?.qrLabel === "string" && raw.qrLabel.trim() ? raw.qrLabel.trim() : null,
    qrPosition:
      raw?.qrPosition === "bottom-left" ||
      raw?.qrPosition === "top-right" ||
      raw?.qrPosition === "top-left"
        ? raw.qrPosition
        : "bottom-right",
    youtubeHideIntro: Boolean(raw?.youtubeHideIntro),
    youtubeHideSeconds:
      raw?.youtubeHideSeconds !== undefined &&
      raw?.youtubeHideSeconds !== null &&
      Number.isFinite(Number(raw.youtubeHideSeconds))
        ? Math.max(2, Math.min(8, Math.round(Number(raw.youtubeHideSeconds) * 10) / 10))
        : 3.5,
  };
}

export function normalizeSlot(raw: any): TvColumnSlot {
  const rawType = String(raw?.type || "text") as TvColumnSlotType;
  const rawSize = String(raw?.size || "md") as TvSlotSize;
  const size: TvSlotSize = VALID_SLOT_SIZES.has(rawSize) ? rawSize : "md";
  const rawWeight = Number(raw?.heightWeight);
  const heightWeight =
    raw?.heightWeight !== undefined && raw?.heightWeight !== null && Number.isFinite(rawWeight) && rawWeight > 0
      ? Math.max(5, Math.min(100, Math.round(rawWeight)))
      : getSlotHeightWeight({ size });

  const rawTitleSize = Number(raw?.titleSizePx);
  const rawSubtitleSize = Number(raw?.subtitleSizePx);
  const rawRadius = Number(raw?.borderRadiusPx);
  const rawQrLabelSize = Number(raw?.qrLabelSizePx);

  return {
    id: String(raw?.id || crypto.randomUUID()),
    type: VALID_SLOT_TYPES.has(rawType) ? rawType : "text",
    size,
    heightWeight,
    rowGroup: typeof raw?.rowGroup === "string" && raw.rowGroup.trim() ? raw.rowGroup.trim() : null,
    bgColor: safeOptionalHex(raw?.bgColor),
    textColor: safeOptionalHex(raw?.textColor),
    borderRadiusPx:
      raw?.borderRadiusPx !== undefined && raw?.borderRadiusPx !== null && Number.isFinite(rawRadius)
        ? Math.max(0, Math.min(32, Math.round(rawRadius)))
        : 16,
    title: typeof raw?.title === "string" ? raw.title : "",
    subtitle: typeof raw?.subtitle === "string" ? raw.subtitle : "",
    titleSizePx:
      raw?.titleSizePx !== undefined && raw?.titleSizePx !== null && Number.isFinite(rawTitleSize)
        ? Math.max(14, Math.min(56, Math.round(rawTitleSize)))
        : 24,
    subtitleSizePx:
      raw?.subtitleSizePx !== undefined && raw?.subtitleSizePx !== null && Number.isFinite(rawSubtitleSize)
        ? Math.max(10, Math.min(34, Math.round(rawSubtitleSize)))
        : 15,
    align: raw?.align === "left" ? "left" : raw?.align === "right" ? "right" : "center",
    imageUrl: typeof raw?.imageUrl === "string" && raw.imageUrl.trim() ? raw.imageUrl.trim() : null,
    imagePath:
      typeof raw?.imagePath === "string" && raw.imagePath.trim() ? raw.imagePath.trim() : null,
    imagePaddingPx: Math.max(
      0,
      Math.min(48, Math.round(Number(raw?.imagePaddingPx ?? 6) || 0))
    ),
    imageFit: raw?.imageFit === "cover" ? "cover" : "contain",
    qrUrl: typeof raw?.qrUrl === "string" ? raw.qrUrl : "",
    qrLabel: typeof raw?.qrLabel === "string" ? raw.qrLabel : "",
    qrLabelSizePx:
      raw?.qrLabelSizePx !== undefined && raw?.qrLabelSizePx !== null && Number.isFinite(rawQrLabelSize)
        ? Math.max(10, Math.min(36, Math.round(rawQrLabelSize)))
        : 16,
    qrLayout: raw?.qrLayout === "vertical" ? "vertical" : "horizontal",
    qrFollowActiveSlide: Boolean(raw?.qrFollowActiveSlide),
  };
}

export function normalizeBrandLogo(raw: any, legacyFrame?: any): TvBrandLogoConfig {
  const url =
    typeof raw?.url === "string" && raw.url.trim()
      ? raw.url.trim()
      : typeof legacyFrame?.logoUrl === "string" && legacyFrame.logoUrl.trim()
        ? legacyFrame.logoUrl.trim()
        : null;
  const path =
    typeof raw?.path === "string" && raw.path.trim()
      ? raw.path.trim()
      : typeof legacyFrame?.logoPath === "string" && legacyFrame.logoPath.trim()
        ? legacyFrame.logoPath.trim()
        : null;

  return {
    url,
    path,
    enabled: raw?.enabled === false ? false : true,
    marginPx: Math.max(
      0,
      Math.min(48, Math.round(Number(raw?.marginPx ?? DEFAULT_TV_BRAND_LOGO.marginPx)))
    ),
    heightPercent: Math.max(
      8,
      Math.min(28, Math.round(Number(raw?.heightPercent ?? DEFAULT_TV_BRAND_LOGO.heightPercent)))
    ),
  };
}

export function normalizeTicker(raw: any): TvTickerConfig {
  const iconCandidate = String(raw?.badgeIcon || DEFAULT_TV_TICKER.badgeIcon) as TvTickerBadgeIcon;
  return {
    enabled: Boolean(raw?.enabled),
    text: typeof raw?.text === "string" ? raw.text : "",
    subtitle: typeof raw?.subtitle === "string" ? raw.subtitle : "",
    mode: raw?.mode === "static" ? "static" : "marquee",
    speedSeconds: Math.max(
      10,
      Math.min(90, Math.round(Number(raw?.speedSeconds) || DEFAULT_TV_TICKER.speedSeconds))
    ),
    fontSizePx: Math.max(
      18,
      Math.min(72, Math.round(Number(raw?.fontSizePx) || DEFAULT_TV_TICKER.fontSizePx))
    ),
    position: raw?.position === "top" ? "top" : "bottom",
    bgColor: safeHex(raw?.bgColor, DEFAULT_TV_TICKER.bgColor),
    textColor: safeHex(raw?.textColor, DEFAULT_TV_TICKER.textColor),
    badgeBgColor: safeHex(raw?.badgeBgColor, DEFAULT_TV_TICKER.badgeBgColor),
    badgeTextColor: safeHex(raw?.badgeTextColor, DEFAULT_TV_TICKER.badgeTextColor),
    badgeText:
      typeof raw?.badgeText === "string" ? raw.badgeText : DEFAULT_TV_TICKER.badgeText,
    badgeIcon: VALID_BADGE_ICONS.has(iconCandidate)
      ? iconCandidate
      : DEFAULT_TV_TICKER.badgeIcon,
    showBadge: raw?.showBadge === false ? false : true,
  };
}

export function normalizeFrame(raw: any, tickerEnabledFallback = false): TvFrameConfig {
  const rawMode = raw?.mode;
  const mode: TvLayoutMode =
    rawMode === "l-frame" || rawMode === "bar" || rawMode === "fullscreen"
      ? rawMode
      : tickerEnabledFallback
        ? "bar"
        : "fullscreen";

  // Backward-compatible slot migration from legacy sideImage/sideTitle/sideQrUrl if slots array is missing
  let slots: TvColumnSlot[] = [];
  if (Array.isArray(raw?.slots)) {
    slots = raw.slots.map(normalizeSlot);
  } else {
    if (raw?.sideImageUrl) {
      slots.push(
        normalizeSlot({
          id: "migrated-img",
          type: "image",
          size: "lg",
          imageUrl: raw.sideImageUrl,
          imagePath: raw.sideImagePath || null,
        })
      );
    }
    if (raw?.sideTitle || raw?.sideSubtitle) {
      slots.push(
        normalizeSlot({
          id: "migrated-txt",
          type: "text",
          size: "md",
          title: raw.sideTitle || "",
          subtitle: raw.sideSubtitle || "",
        })
      );
    }
    if (raw?.sideQrUrl) {
      slots.push(
        normalizeSlot({
          id: "migrated-qr",
          type: "qr",
          size: "md",
          qrUrl: raw.sideQrUrl,
          qrLabel: raw.sideQrLabel || "",
        })
      );
    }
  }

  const sizePercent = Math.max(
    15,
    Math.min(36, Math.round(Number(raw?.sizePercent) || DEFAULT_TV_FRAME.sizePercent))
  );
  const rawBarH = Number(raw?.barHeightPercent);
  const barHeightPercent =
    raw?.barHeightPercent !== undefined && raw?.barHeightPercent !== null && Number.isFinite(rawBarH)
      ? Math.max(8, Math.min(28, Math.round(rawBarH)))
      : sizePercent;
  const rawColPad = Number(raw?.columnPaddingPx);
  const columnPaddingPx =
    raw?.columnPaddingPx !== undefined && raw?.columnPaddingPx !== null && Number.isFinite(rawColPad)
      ? Math.max(0, Math.min(32, Math.round(rawColPad)))
      : 14;
  const rawSlotGap = Number(raw?.slotGapPx);
  const slotGapPx =
    raw?.slotGapPx !== undefined && raw?.slotGapPx !== null && Number.isFinite(rawSlotGap)
      ? Math.max(0, Math.min(28, Math.round(rawSlotGap)))
      : 12;
  const rawLogoIdx = Number(raw?.logoIndex);
  const logoIndex =
    raw?.logoIndex !== undefined && raw?.logoIndex !== null && Number.isFinite(rawLogoIdx)
      ? Math.max(0, Math.min(20, Math.round(rawLogoIdx)))
      : 0;

  return {
    mode,
    sidePosition: raw?.sidePosition === "right" ? "right" : "left",
    barPosition: raw?.barPosition === "top" ? "top" : "bottom",
    sizePercent,
    barHeightPercent,
    columnPaddingPx,
    slotGapPx,
    logoIndex,
    bgColor: safeHex(raw?.bgColor, DEFAULT_TV_FRAME.bgColor),
    textColor: safeHex(raw?.textColor, DEFAULT_TV_FRAME.textColor),
    accentColor: safeHex(raw?.accentColor, DEFAULT_TV_FRAME.accentColor),
    logoUrl: typeof raw?.logoUrl === "string" && raw.logoUrl.trim() ? raw.logoUrl.trim() : null,
    logoPath: typeof raw?.logoPath === "string" && raw.logoPath.trim() ? raw.logoPath.trim() : null,
    sideImageUrl:
      typeof raw?.sideImageUrl === "string" && raw.sideImageUrl.trim()
        ? raw.sideImageUrl.trim()
        : null,
    sideImagePath:
      typeof raw?.sideImagePath === "string" && raw.sideImagePath.trim()
        ? raw.sideImagePath.trim()
        : null,
    sideTitle: typeof raw?.sideTitle === "string" ? raw.sideTitle : "",
    sideSubtitle: typeof raw?.sideSubtitle === "string" ? raw.sideSubtitle : "",
    sideQrUrl: typeof raw?.sideQrUrl === "string" ? raw.sideQrUrl : "",
    sideQrLabel: typeof raw?.sideQrLabel === "string" ? raw.sideQrLabel : "",
    slots,
  };
}

function parseConfigJson(text: string): TvDisplayConfig {
  const parsed = JSON.parse(text);
  const slides: TvSlide[] = Array.isArray(parsed?.slides)
    ? parsed.slides.map(normalizeSlide)
    : [];
  const intervalSeconds = Math.max(2, Math.min(600, Number(parsed?.intervalSeconds) || 10));
  const fitMode: TvFitMode = parsed?.fitMode === "cover" ? "cover" : "contain";
  const showClock = Boolean(parsed?.showClock);
  const rawClockPos = String(parsed?.clockPosition || "top-right") as TvClockPosition;
  const clockPosition: TvClockPosition = VALID_CLOCK_POSITIONS.has(rawClockPos)
    ? rawClockPos
    : "top-right";
  const ticker = normalizeTicker(parsed?.ticker);
  const frame = normalizeFrame(parsed?.frame, ticker.enabled);
  const brandLogo = normalizeBrandLogo(parsed?.brandLogo, parsed?.frame);

  return {
    intervalSeconds,
    fitMode,
    showClock,
    clockPosition,
    brandLogo,
    ticker,
    frame,
    updatedAt: typeof parsed?.updatedAt === "string" ? parsed.updatedAt : "",
    slides,
  };
}

const TV_CONFIG_KEEP_VERSIONS = 25;

export interface TvConfigBackupMeta {
  name: string;
  updatedAt: string;
  slideCount: number;
  layoutMode: TvLayoutMode;
  hasTicker: boolean;
  hasLogo: boolean;
}

export async function readTvConfig(
  supabase: ReturnType<typeof getAdminClient>
): Promise<TvDisplayConfig> {
  await ensureBucket(supabase);

  const { data: cfgFiles, error: listErr } = await supabase.storage
    .from(BUCKET_NAME)
    .list(CONFIGS_DIR, { limit: 100, sortBy: { column: "name", order: "desc" } });

  // NEVER silently fall back to an empty/default/legacy config on a Storage list error!
  if (listErr) {
    throw new Error(`Impossibile leggere l'elenco configurazioni TV: ${listErr.message || listErr}`);
  }

  const sortedJson = (cfgFiles || [])
    .filter((f) => f.name && f.name.endsWith(".json"))
    .sort((a, b) => b.name.localeCompare(a.name));

  // Truly fresh installation (0 config files exist yet)
  if (sortedJson.length === 0) {
    return {
      ...DEFAULT_TV_CONFIG,
      brandLogo: { ...DEFAULT_TV_BRAND_LOGO },
      ticker: { ...DEFAULT_TV_TICKER },
      frame: { ...DEFAULT_TV_FRAME, slots: [] },
      slides: [],
    };
  }

  // Try newest version first; if a concurrent write or transient hiccup hits it, try previous backups!
  let lastErr: unknown = null;
  for (const file of sortedJson.slice(0, 10)) {
    const targetPath = `${CONFIGS_DIR}/${file.name}`;
    try {
      const { data, error } = await supabase.storage.from(BUCKET_NAME).download(targetPath);
      if (error || !data) {
        lastErr = error || new Error(`Download vuoto per ${targetPath}`);
        continue;
      }
      return parseConfigJson(await data.text());
    } catch (err) {
      lastErr = err;
    }
  }

  // NEVER silently return DEFAULT_TV_CONFIG when config files exist — throw so writes abort safely!
  throw new Error(
    `Errore lettura configurazione TV (salvataggio bloccato per sicurezza): ${
      (lastErr as any)?.message || String(lastErr || "errore sconosciuto")
    }`
  );
}

export async function listTvConfigBackups(
  supabase: ReturnType<typeof getAdminClient>,
  limit = 15
): Promise<TvConfigBackupMeta[]> {
  await ensureBucket(supabase);
  const { data: cfgFiles, error } = await supabase.storage
    .from(BUCKET_NAME)
    .list(CONFIGS_DIR, { limit: 100, sortBy: { column: "name", order: "desc" } });
  if (error || !cfgFiles) return [];

  const sorted = cfgFiles
    .filter((f) => f.name && f.name.endsWith(".json"))
    .sort((a, b) => b.name.localeCompare(a.name))
    .slice(0, limit);

  const results: TvConfigBackupMeta[] = [];
  await Promise.all(
    sorted.map(async (f, idx) => {
      try {
        const { data } = await supabase.storage
          .from(BUCKET_NAME)
          .download(`${CONFIGS_DIR}/${f.name}`);
        if (!data) return;
        const parsed = parseConfigJson(await data.text());
        results[idx] = {
          name: f.name,
          updatedAt: parsed.updatedAt || f.updated_at || f.created_at || "",
          slideCount: parsed.slides.length,
          layoutMode: parsed.frame.mode,
          hasTicker: Boolean(parsed.ticker.enabled && parsed.ticker.text.trim()),
          hasLogo: Boolean(parsed.brandLogo.url || parsed.frame.logoUrl),
        };
      } catch {
        // skip corrupted snapshot
      }
    })
  );

  return results.filter(Boolean);
}

export async function restoreTvConfigBackup(
  supabase: ReturnType<typeof getAdminClient>,
  fileName: string
): Promise<TvDisplayConfig> {
  if (!fileName || !/^[0-9]+_[a-f0-9]+\.json$/.test(fileName)) {
    throw new Error("Nome backup non valido");
  }
  await ensureBucket(supabase);
  const { data, error } = await supabase.storage
    .from(BUCKET_NAME)
    .download(`${CONFIGS_DIR}/${fileName}`);
  if (error || !data) {
    throw new Error("Backup selezionato non trovato");
  }
  const restored = parseConfigJson(await data.text());
  return writeTvConfig(supabase, restored);
}

export async function writeTvConfig(
  supabase: ReturnType<typeof getAdminClient>,
  config: TvDisplayConfig
): Promise<TvDisplayConfig> {
  await ensureBucket(supabase);
  const ticker = normalizeTicker(config.ticker);
  const frame = normalizeFrame(config.frame, ticker.enabled);
  const brandLogo = normalizeBrandLogo(config.brandLogo, config.frame);
  const rawClockPos = String(config.clockPosition || "top-right") as TvClockPosition;
  const clockPosition: TvClockPosition = VALID_CLOCK_POSITIONS.has(rawClockPos)
    ? rawClockPos
    : "top-right";

  const next: TvDisplayConfig = {
    intervalSeconds: Math.max(2, Math.min(600, Number(config.intervalSeconds) || 10)),
    fitMode: config.fitMode === "cover" ? "cover" : "contain",
    showClock: Boolean(config.showClock),
    clockPosition,
    brandLogo,
    ticker,
    frame,
    slides: (config.slides || []).map(normalizeSlide),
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

  // Keep the latest 25 versioned snapshots as automatic rollback backups (NEVER delete all previous configs!)
  try {
    const { data: oldFiles } = await supabase.storage
      .from(BUCKET_NAME)
      .list(CONFIGS_DIR, { limit: 100 });
    const sorted = (oldFiles || [])
      .filter((f) => f.name && f.name.endsWith(".json"))
      .sort((a, b) => b.name.localeCompare(a.name));
    const toRemove = sorted
      .slice(TV_CONFIG_KEEP_VERSIONS)
      .map((f) => `${CONFIGS_DIR}/${f.name}`)
      .filter((p) => p !== newPath);
    if (toRemove.length > 0) {
      await supabase.storage.from(BUCKET_NAME).remove(toRemove);
    }
  } catch {
    // Pruning old backups is best-effort and must never fail the save
  }

  return next;
}

// ============================================================
// User-Created Custom Layout Templates (stored versioned in templates/)
// ============================================================

function normalizeTemplate(raw: any): TvLayoutTemplate {
  const ticker = normalizeTicker(raw?.ticker);
  const frame = normalizeFrame(raw?.frame, ticker.enabled);
  const brandLogo = normalizeBrandLogo(raw?.brandLogo, raw?.frame);
  const rawClockPos = String(raw?.clockPosition || "top-right") as TvClockPosition;
  const clockPosition: TvClockPosition = VALID_CLOCK_POSITIONS.has(rawClockPos)
    ? rawClockPos
    : "top-right";

  return {
    id: String(raw?.id || crypto.randomUUID()),
    name: String(raw?.name || "Template").trim().slice(0, 60) || "Template",
    createdAt: typeof raw?.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
    updatedAt: typeof raw?.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
    fitMode: raw?.fitMode === "cover" ? "cover" : "contain",
    showClock: Boolean(raw?.showClock),
    clockPosition,
    brandLogo,
    ticker,
    frame,
  };
}

export async function readTvTemplates(
  supabase: ReturnType<typeof getAdminClient>
): Promise<TvLayoutTemplate[]> {
  await ensureBucket(supabase);
  const { data: files, error: listErr } = await supabase.storage
    .from(BUCKET_NAME)
    .list(TEMPLATES_DIR, { limit: 100, sortBy: { column: "name", order: "desc" } });

  if (listErr) {
    throw new Error(`Impossibile leggere i template TV: ${listErr.message || listErr}`);
  }

  const sorted = (files || [])
    .filter((f) => f.name && f.name.endsWith(".json"))
    .sort((a, b) => b.name.localeCompare(a.name));

  if (sorted.length === 0) return [];

  for (const f of sorted.slice(0, 10)) {
    try {
      const { data, error } = await supabase.storage
        .from(BUCKET_NAME)
        .download(`${TEMPLATES_DIR}/${f.name}`);
      if (error || !data) continue;
      const parsed = JSON.parse(await data.text());
      const arr = Array.isArray(parsed?.templates)
        ? parsed.templates
        : Array.isArray(parsed)
          ? parsed
          : [];
      return arr.map(normalizeTemplate);
    } catch {
      // try previous snapshot
    }
  }

  throw new Error("Errore lettura file template TV (operazione annullata per sicurezza)");
}

async function writeTvTemplatesList(
  supabase: ReturnType<typeof getAdminClient>,
  templates: TvLayoutTemplate[]
): Promise<TvLayoutTemplate[]> {
  await ensureBucket(supabase);
  const clean = templates.map(normalizeTemplate);
  const stamp = String(Date.now()).padStart(15, "0");
  const rand = crypto.randomBytes(4).toString("hex");
  const newPath = `${TEMPLATES_DIR}/${stamp}_${rand}.json`;

  const payload = Buffer.from(
    JSON.stringify({ updatedAt: new Date().toISOString(), templates: clean }, null, 2),
    "utf-8"
  );
  const { error } = await supabase.storage.from(BUCKET_NAME).upload(newPath, payload, {
    contentType: "application/json",
    upsert: false,
    cacheControl: "0",
  });
  if (error) throw error;

  try {
    const { data: oldFiles } = await supabase.storage
      .from(BUCKET_NAME)
      .list(TEMPLATES_DIR, { limit: 100 });
    const sorted = (oldFiles || [])
      .filter((f) => f.name && f.name.endsWith(".json"))
      .sort((a, b) => b.name.localeCompare(a.name));
    const toRemove = sorted
      .slice(15)
      .map((f) => `${TEMPLATES_DIR}/${f.name}`)
      .filter((p) => p !== newPath);
    if (toRemove.length > 0) {
      await supabase.storage.from(BUCKET_NAME).remove(toRemove);
    }
  } catch {
    // best-effort prune
  }

  return clean;
}

export async function saveTvTemplate(
  supabase: ReturnType<typeof getAdminClient>,
  input: {
    id?: string | null;
    name: string;
    fitMode: TvFitMode;
    showClock: boolean;
    clockPosition: TvClockPosition;
    brandLogo: TvBrandLogoConfig;
    ticker: TvTickerConfig;
    frame: TvFrameConfig;
  }
): Promise<{ template: TvLayoutTemplate; templates: TvLayoutTemplate[] }> {
  const existing = await readTvTemplates(supabase);
  const nowIso = new Date().toISOString();
  const targetId = input.id ? String(input.id).trim() : "";
  const prev = targetId ? existing.find((t) => t.id === targetId) : null;

  const tpl = normalizeTemplate({
    ...input,
    id: prev ? prev.id : crypto.randomUUID(),
    createdAt: prev ? prev.createdAt : nowIso,
    updatedAt: nowIso,
  });

  const nextList = prev
    ? existing.map((t) => (t.id === prev.id ? tpl : t))
    : [tpl, ...existing];

  const saved = await writeTvTemplatesList(supabase, nextList);
  return { template: tpl, templates: saved };
}

export async function deleteTvTemplate(
  supabase: ReturnType<typeof getAdminClient>,
  id: string
): Promise<TvLayoutTemplate[]> {
  const existing = await readTvTemplates(supabase);
  const nextList = existing.filter((t) => t.id !== id);
  return writeTvTemplatesList(supabase, nextList);
}

export async function recordTvHeartbeat(
  supabase: ReturnType<typeof getAdminClient>,
  rawTvId: string,
  mode: "tv" | "lite" = "tv"
): Promise<void> {
  try {
    const cleanId = rawTvId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 32);
    if (!cleanId) return;
    const fileName = `${mode}_${cleanId}.json`;
    const payload = Buffer.from(JSON.stringify({ t: Date.now(), m: mode }), "utf-8");
    await supabase.storage.from(BUCKET_NAME).upload(`${HEARTBEATS_DIR}/${fileName}`, payload, {
      contentType: "application/json",
      upsert: true,
      cacheControl: "0",
    });
  } catch {
    // Non-critical telemetry
  }
}

export async function getTvOnlineStatus(
  supabase: ReturnType<typeof getAdminClient>
): Promise<TvOnlineStatus> {
  try {
    const { data: files, error } = await supabase.storage
      .from(BUCKET_NAME)
      .list(HEARTBEATS_DIR, { limit: 100 });
    if (error || !files) {
      return { onlineCount: 0, lastSeenAt: null, devices: [] };
    }

    const nowMs = Date.now();
    const onlineDevices: TvDeviceHeartbeat[] = [];
    const stalePaths: string[] = [];
    let latestMs = 0;
    let latestIso: string | null = null;

    for (const f of files) {
      if (!f.name || !f.name.endsWith(".json")) continue;
      const tsStr = f.updated_at || f.created_at;
      const tsMs = tsStr ? Date.parse(tsStr) : 0;
      if (!tsMs) continue;

      if (tsMs > latestMs) {
        latestMs = tsMs;
        latestIso = new Date(tsMs).toISOString();
      }

      if (nowMs - tsMs <= ONLINE_WINDOW_MS) {
        const isLite = f.name.startsWith("lite_");
        onlineDevices.push({
          id: f.name.replace(/\.json$/, ""),
          mode: isLite ? "lite" : "tv",
          lastSeenAt: new Date(tsMs).toISOString(),
        });
      } else if (nowMs - tsMs > STALE_HEARTBEAT_MS) {
        stalePaths.push(`${HEARTBEATS_DIR}/${f.name}`);
      }
    }

    if (stalePaths.length > 0) {
      supabase.storage.from(BUCKET_NAME).remove(stalePaths).catch(() => {});
    }

    onlineDevices.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));

    return {
      onlineCount: onlineDevices.length,
      lastSeenAt: latestIso,
      devices: onlineDevices,
    };
  } catch {
    return { onlineCount: 0, lastSeenAt: null, devices: [] };
  }
}

export function sanitizeFilename(name: string): {
  safeBase: string;
  ext: string;
  mediaType: "image" | "video";
} {
  const clean = (name || "image.jpg").trim();
  const parts = clean.split(".");
  const rawExt = parts.length > 1 ? parts.pop()!.toLowerCase() : "jpg";
  const ext = ALLOWED_EXTS.has(rawExt) ? rawExt : "jpg";
  const mediaType = ALLOWED_VIDEO_EXTS.has(ext) ? "video" : "image";
  const base =
    parts
      .join(".")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 50) || "slide";
  return { safeBase: base, ext, mediaType };
}
