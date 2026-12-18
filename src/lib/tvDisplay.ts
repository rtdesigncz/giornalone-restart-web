// src/lib/tvDisplay.ts

export type TvFitMode = "contain" | "cover";
export type TvSlideType = "image" | "video" | "youtube";
export type TvQrPosition = "bottom-right" | "bottom-left" | "top-right" | "top-left";
export type TvLayoutMode = "fullscreen" | "bar" | "l-frame";
export type TvBarPosition = "bottom" | "top";
export type TvSidePosition = "left" | "right";
export type TvTickerMode = "marquee" | "static";
export type TvClockPosition =
  | "top-right"
  | "top-left"
  | "bottom-right"
  | "bottom-left"
  | "bar"
  | "slot";

export type TvColumnSlotType = "text" | "image" | "qr" | "clock";
export type TvSlotSize = "sm" | "md" | "lg";

export type TvTickerBadgeIcon =
  | "none"
  | "megaphone"
  | "info"
  | "star"
  | "bell"
  | "calendar"
  | "zap"
  | "flame"
  | "sparkles";

export interface TvSlide {
  id: string;
  type?: TvSlideType;
  path?: string | null;
  url: string;
  youtubeId?: string | null;
  name: string;
  width?: number | null;
  height?: number | null;
  createdAt: string;

  // Palinsesto
  enabled?: boolean;
  durationSeconds?: number | null;
  startDate?: string | null;
  endDate?: string | null;
  startTime?: string | null;
  endTime?: string | null;

  // QR Code opzionale per singola slide
  qrUrl?: string | null;
  qrLabel?: string | null;
  qrPosition?: TvQrPosition;

  // Opzione YouTube: nasconde controlli/titolo iniziali (default 3.5s) e consigliati finali
  youtubeHideIntro?: boolean;
  youtubeHideSeconds?: number; // default 3.5 (3.5 | 4 | 4.5)
}

export interface TvBrandLogoConfig {
  url?: string | null;
  path?: string | null;
  enabled: boolean;
  marginPx: number; // 0..48 (scaled proportionally in preview)
  heightPercent: number; // 8..28 (% of column height)
}

export interface TvColumnSlot {
  id: string;
  type: TvColumnSlotType;
  size: TvSlotSize; // legacy fallback: sm=15, md=30, lg=45
  heightWeight?: number; // precise proportional height weight (5..100) dragged via handle
  rowGroup?: string | null; // pair two adjacent slots side-by-side when sharing same rowGroup
  bgColor?: string | null; // optional card background inside column
  textColor?: string | null;
  borderRadiusPx?: number; // 0..32 (default 16)

  // Text slot fields
  title?: string;
  subtitle?: string;
  titleSizePx?: number; // 14..56 (default 24)
  subtitleSizePx?: number; // 10..34 (default 15)
  align?: "center" | "left" | "right";

  // Image slot fields
  imageUrl?: string | null;
  imagePath?: string | null;
  imagePaddingPx?: number;
  imageFit?: "contain" | "cover";

  // QR slot fields
  qrUrl?: string;
  qrLabel?: string;
  qrLabelSizePx?: number; // 10..36 (default 16)
  qrLayout?: "horizontal" | "vertical";
  qrFollowActiveSlide?: boolean; // if true, shows active slide's QR when available
}

export interface TvLayoutTemplate {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  fitMode: TvFitMode;
  showClock: boolean;
  clockPosition: TvClockPosition;
  brandLogo: TvBrandLogoConfig;
  ticker: TvTickerConfig;
  frame: TvFrameConfig;
}

export interface TvTickerConfig {
  enabled: boolean;
  text: string;
  subtitle: string;
  mode: TvTickerMode;
  speedSeconds: number;
  fontSizePx: number; // 18..72 (default 32)
  position: TvBarPosition;
  bgColor: string;
  textColor: string;
  badgeBgColor: string;
  badgeTextColor: string;
  badgeText: string;
  badgeIcon: TvTickerBadgeIcon;
  showBadge: boolean;
}

export interface TvFrameConfig {
  mode: TvLayoutMode;
  sidePosition: TvSidePosition;
  barPosition: TvBarPosition;
  sizePercent: number; // 15..36 (side column width %)
  barHeightPercent?: number; // 8..28 (notice bar height %, defaults to sizePercent)
  columnPaddingPx?: number; // 0..32 (outer column padding)
  slotGapPx?: number; // 0..28 (gap between column slots)
  logoIndex?: number; // 0 = top of column, or any position among slot rows
  bgColor: string;
  textColor: string;
  accentColor: string;

  // Legacy fields (kept for backward compatibility / automatic migration)
  logoUrl?: string | null;
  logoPath?: string | null;
  sideImageUrl?: string | null;
  sideImagePath?: string | null;
  sideTitle: string;
  sideSubtitle: string;
  sideQrUrl: string;
  sideQrLabel: string;

  // Variable modular column slots (displayed in L-frame column alongside the Logo)
  slots: TvColumnSlot[];
}

export interface TvDeviceHeartbeat {
  id: string;
  mode: "tv" | "lite";
  lastSeenAt: string;
}

export interface TvOnlineStatus {
  onlineCount: number;
  lastSeenAt: string | null;
  devices: TvDeviceHeartbeat[];
}

export interface TvDisplayConfig {
  intervalSeconds: number;
  fitMode: TvFitMode;
  showClock: boolean;
  clockPosition: TvClockPosition;
  brandLogo: TvBrandLogoConfig;
  ticker: TvTickerConfig;
  frame: TvFrameConfig;
  updatedAt: string;
  slides: TvSlide[];
}

export const DEFAULT_TV_BRAND_LOGO: TvBrandLogoConfig = {
  url: null,
  path: null,
  enabled: true,
  marginPx: 14,
  heightPercent: 16,
};

export const DEFAULT_TV_TICKER: TvTickerConfig = {
  enabled: false,
  text: "",
  subtitle: "",
  mode: "marquee",
  speedSeconds: 28,
  fontSizePx: 32,
  position: "bottom",
  bgColor: "#0f172a",
  textColor: "#ffffff",
  badgeBgColor: "#0891b2",
  badgeTextColor: "#ffffff",
  badgeText: "AVVISI",
  badgeIcon: "megaphone",
  showBadge: true,
};

export const DEFAULT_TV_FRAME: TvFrameConfig = {
  mode: "fullscreen",
  sidePosition: "left",
  barPosition: "bottom",
  sizePercent: 22,
  barHeightPercent: 18,
  columnPaddingPx: 14,
  slotGapPx: 12,
  logoIndex: 0,
  bgColor: "#0f172a",
  textColor: "#ffffff",
  accentColor: "#21b5ba",
  logoUrl: null,
  logoPath: null,
  sideImageUrl: null,
  sideImagePath: null,
  sideTitle: "",
  sideSubtitle: "",
  sideQrUrl: "",
  sideQrLabel: "",
  slots: [],
};

export function getSlotHeightWeight(slot: Pick<TvColumnSlot, "size" | "heightWeight">): number {
  if (typeof slot.heightWeight === "number" && Number.isFinite(slot.heightWeight) && slot.heightWeight > 0) {
    return Math.max(5, Math.min(100, Math.round(slot.heightWeight)));
  }
  if (slot.size === "sm") return 15;
  if (slot.size === "lg") return 45;
  return 30;
}

export interface TvColumnSlotRow {
  key: string;
  slots: TvColumnSlot[];
  weight: number;
}

/**
 * Groups consecutive slots that share the same non-empty `rowGroup` into 2-up horizontal rows.
 * All other slots occupy a single full-width row.
 */
export function groupSlotsIntoRows(slots: TvColumnSlot[]): TvColumnSlotRow[] {
  const rows: TvColumnSlotRow[] = [];
  let i = 0;
  while (i < slots.length) {
    const curr = slots[i];
    const next = slots[i + 1];
    if (curr.rowGroup && next && next.rowGroup === curr.rowGroup) {
      const w = Math.max(getSlotHeightWeight(curr), getSlotHeightWeight(next));
      rows.push({
        key: `pair_${curr.id}_${next.id}`,
        slots: [curr, next],
        weight: w,
      });
      i += 2;
    } else {
      rows.push({
        key: curr.id,
        slots: [curr],
        weight: getSlotHeightWeight(curr),
      });
      i += 1;
    }
  }
  return rows;
}

export const DEFAULT_TV_CONFIG: TvDisplayConfig = {
  intervalSeconds: 10,
  fitMode: "contain",
  showClock: false,
  clockPosition: "top-right",
  brandLogo: DEFAULT_TV_BRAND_LOGO,
  ticker: DEFAULT_TV_TICKER,
  frame: DEFAULT_TV_FRAME,
  updatedAt: "",
  slides: [],
};

export const TV_INTERVAL_PRESETS = [5, 10, 15, 30, 60] as const;

export const TV_CLOCK_POSITIONS: ReadonlyArray<{ value: TvClockPosition; label: string }> = [
  { value: "top-right", label: "In alto a destra" },
  { value: "top-left", label: "In alto a sinistra" },
  { value: "bottom-right", label: "In basso a destra" },
  { value: "bottom-left", label: "In basso a sinistra" },
  { value: "bar", label: "Nella striscia avvisi" },
  { value: "slot", label: "In uno slot della colonna" },
];

export const TV_BADGE_ICONS: ReadonlyArray<{ value: TvTickerBadgeIcon; label: string }> = [
  { value: "none", label: "Nessuna icona" },
  { value: "megaphone", label: "Megafono" },
  { value: "info", label: "Info" },
  { value: "star", label: "Stella" },
  { value: "bell", label: "Campanella" },
  { value: "calendar", label: "Calendario" },
  { value: "zap", label: "Fulmine" },
  { value: "flame", label: "Fiamma" },
  { value: "sparkles", label: "Scintille" },
];

export const TV_COLOR_PRESETS: ReadonlyArray<{
  name: string;
  frameBg: string;
  frameText: string;
  barBg: string;
  barText: string;
  badgeBg: string;
  badgeText: string;
}> = [
  {
    name: "Restart Dark",
    frameBg: "#0f172a",
    frameText: "#ffffff",
    barBg: "#0f172a",
    barText: "#ffffff",
    badgeBg: "#21b5ba",
    badgeText: "#ffffff",
  },
  {
    name: "Restart Cyan",
    frameBg: "#21b5ba",
    frameText: "#ffffff",
    barBg: "#0e7490",
    barText: "#ffffff",
    badgeBg: "#0f172a",
    badgeText: "#ffffff",
  },
  {
    name: "Giallo Sport",
    frameBg: "#d9e800",
    frameText: "#111827",
    barBg: "#d9e800",
    barText: "#111827",
    badgeBg: "#111827",
    badgeText: "#d9e800",
  },
  {
    name: "Bianco Clean",
    frameBg: "#ffffff",
    frameText: "#0f172a",
    barBg: "#f8fafc",
    barText: "#0f172a",
    badgeBg: "#21b5ba",
    badgeText: "#ffffff",
  },
  {
    name: "Nero & Oro",
    frameBg: "#111111",
    frameText: "#f8fafc",
    barBg: "#18181b",
    barText: "#fde047",
    badgeBg: "#eab308",
    badgeText: "#111111",
  },
  {
    name: "Rosso Promo",
    frameBg: "#b91c1c",
    frameText: "#ffffff",
    barBg: "#991b1b",
    barText: "#ffffff",
    badgeBg: "#ffffff",
    badgeText: "#991b1b",
  },
];

export const TV_QR_POSITIONS: ReadonlyArray<{ value: TvQrPosition; label: string }> = [
  { value: "bottom-right", label: "In basso a destra" },
  { value: "bottom-left", label: "In basso a sinistra" },
  { value: "top-right", label: "In alto a destra" },
  { value: "top-left", label: "In alto a sinistra" },
];

export const IDEAL_16_9_RATIO = 16 / 9;

export function getSlideType(slide: Pick<TvSlide, "type" | "youtubeId" | "path" | "url">): TvSlideType {
  if (slide.type === "youtube" || slide.youtubeId) return "youtube";
  if (slide.type === "video") return "video";
  const target = (slide.path || slide.url || "").toLowerCase();
  if (/\.(mp4|webm)(\?|$)/.test(target)) return "video";
  return "image";
}

export function extractYouTubeId(input: string): string | null {
  const raw = (input || "").trim();
  if (!raw) return null;

  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) {
    return raw;
  }

  try {
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const u = new URL(normalized);
    const host = u.hostname.replace(/^www\./i, "").toLowerCase();

    if (host === "youtu.be") {
      const id = u.pathname.split("/").filter(Boolean)[0] || "";
      return /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
    }

    if (
      host === "youtube.com" ||
      host === "m.youtube.com" ||
      host === "music.youtube.com" ||
      host === "youtube-nocookie.com"
    ) {
      const v = u.searchParams.get("v");
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;

      const parts = u.pathname.split("/").filter(Boolean);
      if (
        parts.length >= 2 &&
        ["embed", "shorts", "live", "v"].includes(parts[0]) &&
        /^[a-zA-Z0-9_-]{11}$/.test(parts[1])
      ) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function getYouTubeThumbnail(youtubeId: string): string {
  return `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`;
}

export function getItalyDateTimeParts(now: Date = new Date()): {
  dateStr: string;
  timeStr: string;
} {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Rome",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);

    const get = (type: string) => parts.find((p) => p.type === type)?.value || "00";
    const year = get("year");
    const month = get("month");
    const day = get("day");
    const rawHour = get("hour");
    const hour = rawHour === "24" ? "00" : rawHour;
    const minute = get("minute");

    return {
      dateStr: `${year}-${month}-${day}`,
      timeStr: `${hour}:${minute}`,
    };
  } catch {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    return { dateStr: `${y}-${m}-${d}`, timeStr: `${hh}:${mm}` };
  }
}

export function getSlideScheduleStatus(
  slide: TvSlide,
  now: Date = new Date()
): {
  active: boolean;
  reason: "active" | "disabled" | "scheduled_future" | "expired" | "outside_hours";
  badge: string;
} {
  if (slide.enabled === false) {
    return { active: false, reason: "disabled", badge: "Nascosta" };
  }

  const { dateStr, timeStr } = getItalyDateTimeParts(now);

  if (slide.startDate && /^\d{4}-\d{2}-\d{2}$/.test(slide.startDate)) {
    if (dateStr < slide.startDate) {
      return { active: false, reason: "scheduled_future", badge: "Programmata" };
    }
  }

  if (slide.endDate && /^\d{4}-\d{2}-\d{2}$/.test(slide.endDate)) {
    if (dateStr > slide.endDate) {
      return { active: false, reason: "expired", badge: "Scaduta" };
    }
  }

  const startT = slide.startTime && /^\d{2}:\d{2}$/.test(slide.startTime) ? slide.startTime : null;
  const endT = slide.endTime && /^\d{2}:\d{2}$/.test(slide.endTime) ? slide.endTime : null;

  if (startT && endT) {
    const inside =
      startT <= endT
        ? timeStr >= startT && timeStr <= endT
        : timeStr >= startT || timeStr <= endT;
    if (!inside) {
      return { active: false, reason: "outside_hours", badge: "Fuori fascia" };
    }
  } else if (startT && timeStr < startT) {
    return { active: false, reason: "outside_hours", badge: "Fuori fascia" };
  } else if (endT && timeStr > endT) {
    return { active: false, reason: "outside_hours", badge: "Fuori fascia" };
  }

  return { active: true, reason: "active", badge: "Attiva" };
}

export function isSlideActiveNow(slide: TvSlide, now: Date = new Date()): boolean {
  return getSlideScheduleStatus(slide, now).active;
}

export function formatShortDateIT(iso?: string | null): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
}

export function getSlideScheduleSummary(slide: TvSlide): string | null {
  const parts: string[] = [];
  if (slide.startDate && slide.endDate) {
    parts.push(`${formatShortDateIT(slide.startDate)}–${formatShortDateIT(slide.endDate)}`);
  } else if (slide.startDate) {
    parts.push(`dal ${formatShortDateIT(slide.startDate)}`);
  } else if (slide.endDate) {
    parts.push(`fino al ${formatShortDateIT(slide.endDate)}`);
  }

  if (slide.startTime && slide.endTime) {
    parts.push(`${slide.startTime}–${slide.endTime}`);
  } else if (slide.startTime) {
    parts.push(`dalle ${slide.startTime}`);
  } else if (slide.endTime) {
    parts.push(`fino alle ${slide.endTime}`);
  }

  return parts.length > 0 ? parts.join(" · ") : null;
}

export function analyzeAspectRatio(width?: number | null, height?: number | null): {
  status: "perfect" | "warning" | "unknown";
  ratioLabel: string;
  message: string;
} {
  if (!width || !height || width <= 0 || height <= 0) {
    return {
      status: "unknown",
      ratioLabel: "",
      message: "Dimensioni non rilevate",
    };
  }

  const ratio = width / height;
  const diff = Math.abs(ratio - IDEAL_16_9_RATIO) / IDEAL_16_9_RATIO;

  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const d = gcd(Math.round(width), Math.round(height));
  const rw = Math.round(width / d);
  const rh = Math.round(height / d);
  const ratioLabel = rw <= 32 && rh <= 32 ? `${rw}:${rh}` : `${ratio.toFixed(2)}:1`;

  if (diff <= 0.03) {
    if (width < 1280) {
      return {
        status: "warning",
        ratioLabel: "16:9",
        message: `16:9 ma risoluzione bassa (${width}×${height}). Ideale: 1920×1080`,
      };
    }
    return {
      status: "perfect",
      ratioLabel: "16:9",
      message: `Formato 16:9 ideale (${width}×${height})`,
    };
  }

  if (height > width) {
    return {
      status: "warning",
      ratioLabel,
      message: `Formato verticale (${width}×${height}). Per la TV usa 16:9 orizzontale (1920×1080)`,
    };
  }

  return {
    status: "warning",
    ratioLabel,
    message: `Proporzione ${ratioLabel} (${width}×${height}), diversa dal 16:9 ideale (1920×1080)`,
  };
}
