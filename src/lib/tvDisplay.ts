// src/lib/tvDisplay.ts

export type TvFitMode = "contain" | "cover";
export type TvSlideType = "image" | "video" | "youtube";
export type TvQrPosition = "bottom-right" | "bottom-left" | "top-right" | "top-left";

export interface TvSlide {
  id: string;
  type?: TvSlideType; // default "image"
  path?: string | null; // Storage path for image/video; null for youtube
  url: string;
  youtubeId?: string | null;
  name: string;
  width?: number | null;
  height?: number | null;
  createdAt: string;

  // Palinsesto
  enabled?: boolean; // default true
  durationSeconds?: number | null; // custom duration (null = default interval / full video)
  startDate?: string | null; // YYYY-MM-DD (inclusive)
  endDate?: string | null; // YYYY-MM-DD (inclusive)
  startTime?: string | null; // HH:MM
  endTime?: string | null; // HH:MM

  // QR Code opzionale per singola slide
  qrUrl?: string | null;
  qrLabel?: string | null;
  qrPosition?: TvQrPosition;
}

export interface TvTickerConfig {
  enabled: boolean;
  text: string;
  speedSeconds: number; // lower = faster (e.g. 18 fast, 28 normal, 42 slow)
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
  ticker: TvTickerConfig;
  updatedAt: string;
  slides: TvSlide[];
}

export const DEFAULT_TV_TICKER: TvTickerConfig = {
  enabled: false,
  text: "",
  speedSeconds: 28,
};

export const DEFAULT_TV_CONFIG: TvDisplayConfig = {
  intervalSeconds: 10,
  fitMode: "contain",
  showClock: false,
  ticker: DEFAULT_TV_TICKER,
  updatedAt: "",
  slides: [],
};

export const TV_INTERVAL_PRESETS = [5, 10, 15, 30, 60] as const;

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

  // Bare 11-character YouTube ID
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

/** Returns current date (YYYY-MM-DD) and time (HH:MM) in Italy timezone */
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
