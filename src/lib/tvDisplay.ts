// src/lib/tvDisplay.ts

export type TvFitMode = "contain" | "cover";

export interface TvSlide {
  id: string;
  path: string;
  url: string;
  name: string;
  width?: number | null;
  height?: number | null;
  createdAt: string;
}

export interface TvDisplayConfig {
  intervalSeconds: number;
  fitMode: TvFitMode;
  updatedAt: string;
  slides: TvSlide[];
}

export const DEFAULT_TV_CONFIG: TvDisplayConfig = {
  intervalSeconds: 10,
  fitMode: "contain",
  updatedAt: "",
  slides: [],
};

export const TV_INTERVAL_PRESETS = [5, 10, 15, 30, 60] as const;

export const IDEAL_16_9_RATIO = 16 / 9;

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

  // Approximate readable aspect ratio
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
      message: `Immagine verticale (${width}×${height}). Per la TV usa un'immagine orizzontale 16:9 (1920×1080)`,
    };
  }

  return {
    status: "warning",
    ratioLabel,
    message: `Proporzione ${ratioLabel} (${width}×${height}), diversa dal 16:9 ideale (1920×1080)`,
  };
}
