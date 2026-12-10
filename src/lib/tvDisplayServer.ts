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
  TvOnlineStatus,
  TvSlide,
  TvSlotSize,
  TvTickerBadgeIcon,
  TvTickerConfig,
} from "./tvDisplay";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SB_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

export const BUCKET_NAME = "tv-display";
export const CONFIGS_DIR = "configs";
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
  return {
    id: String(raw?.id || crypto.randomUUID()),
    type: VALID_SLOT_TYPES.has(rawType) ? rawType : "text",
    size: VALID_SLOT_SIZES.has(rawSize) ? rawSize : "md",
    bgColor: safeOptionalHex(raw?.bgColor),
    textColor: safeOptionalHex(raw?.textColor),
    title: typeof raw?.title === "string" ? raw.title : "",
    subtitle: typeof raw?.subtitle === "string" ? raw.subtitle : "",
    align: raw?.align === "left" ? "left" : "center",
    imageUrl: typeof raw?.imageUrl === "string" && raw.imageUrl.trim() ? raw.imageUrl.trim() : null,
    imagePath:
      typeof raw?.imagePath === "string" && raw.imagePath.trim() ? raw.imagePath.trim() : null,
    imagePaddingPx: Math.max(
      0,
      Math.min(48, Math.round(Number(raw?.imagePaddingPx ?? 6) || 0))
    ),
    qrUrl: typeof raw?.qrUrl === "string" ? raw.qrUrl : "",
    qrLabel: typeof raw?.qrLabel === "string" ? raw.qrLabel : "",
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

  return {
    mode,
    sidePosition: raw?.sidePosition === "right" ? "right" : "left",
    barPosition: raw?.barPosition === "top" ? "top" : "bottom",
    sizePercent: Math.max(
      16,
      Math.min(30, Math.round(Number(raw?.sizePercent) || DEFAULT_TV_FRAME.sizePercent))
    ),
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
    return {
      ...DEFAULT_TV_CONFIG,
      brandLogo: { ...DEFAULT_TV_BRAND_LOGO },
      ticker: { ...DEFAULT_TV_TICKER },
      frame: { ...DEFAULT_TV_FRAME, slots: [] },
      slides: [],
    };
  }
  try {
    return parseConfigJson(await data.text());
  } catch {
    return {
      ...DEFAULT_TV_CONFIG,
      brandLogo: { ...DEFAULT_TV_BRAND_LOGO },
      ticker: { ...DEFAULT_TV_TICKER },
      frame: { ...DEFAULT_TV_FRAME, slots: [] },
      slides: [],
    };
  }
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
