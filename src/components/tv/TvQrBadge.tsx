"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";

interface Props {
  url: string;
  label?: string | null;
  size?: number;
  compact?: boolean;
  variant?: "overlay" | "slot-horizontal" | "slot-vertical";
}

export default function TvQrBadge({
  url,
  label,
  size = 128,
  compact = false,
  variant = "overlay",
}: Props) {
  const [dataUrl, setDataUrl] = useState<string>("");

  useEffect(() => {
    let active = true;
    if (!url?.trim()) {
      setDataUrl("");
      return;
    }
    QRCode.toDataURL(url.trim(), {
      width: Math.max(240, size * 2),
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#0f172a",
        light: "#ffffff",
      },
    })
      .then((res) => {
        if (active) setDataUrl(res);
      })
      .catch(() => {
        if (active) setDataUrl("");
      });
    return () => {
      active = false;
    };
  }, [url, size]);

  if (!dataUrl) return null;

  const cleanLabel = (label || "").trim();
  const labelLen = cleanLabel.length;

  // Clean, zero-clipping horizontal card for column slots (never truncates label with "...")
  if (variant === "slot-horizontal") {
    const labelFontClass = compact
      ? labelLen > 55
        ? "text-[5.5px] leading-tight"
        : labelLen > 30
          ? "text-[6.5px] leading-tight"
          : "text-[7.5px] leading-snug"
      : labelLen > 80
        ? "text-[10px] xl:text-[11px] leading-tight"
        : labelLen > 45
          ? "text-[11px] xl:text-xs leading-tight"
          : labelLen > 22
            ? "text-xs xl:text-sm leading-snug"
            : "text-sm xl:text-base leading-snug";

    const qrBoxWidthClass = !cleanLabel
      ? "w-full"
      : compact
        ? "w-[36%] max-w-[40px]"
        : labelLen > 45
          ? "w-[34%] max-w-[104px]"
          : "w-[38%] max-w-[116px]";

    return (
      <div
        className={`w-full h-full min-h-0 flex items-center ${
          cleanLabel ? "justify-start" : "justify-center"
        } ${compact ? "gap-1.5 px-0.5" : "gap-3 px-0.5"}`}
      >
        <div
          className={`${qrBoxWidthClass} h-full shrink-0 flex items-center justify-center`}
        >
          <img
            src={dataUrl}
            alt={cleanLabel || "QR Code"}
            className={`max-w-full max-h-full w-auto h-auto block bg-white shadow-md ${
              compact ? "rounded-md" : "rounded-xl"
            }`}
            draggable={false}
          />
        </div>

        {cleanLabel && (
          <div className="flex-1 min-w-0 text-left flex flex-col justify-center">
            <span
              className={`font-extrabold whitespace-pre-line break-words ${labelFontClass}`}
            >
              {cleanLabel}
            </span>
            {!compact && labelLen <= 32 && (
              <span className="mt-1 text-[11px] font-semibold opacity-75 leading-tight break-words">
                Inquadra con la fotocamera
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  // Clean, zero-clipping vertical card for column slots (label always fully visible, QR adapts)
  if (variant === "slot-vertical") {
    const labelFontClass = compact
      ? labelLen > 45
        ? "text-[6px] leading-tight"
        : "text-[7.5px] leading-tight"
      : labelLen > 60
        ? "text-[11px] xl:text-xs leading-tight"
        : labelLen > 28
          ? "text-xs xl:text-sm leading-snug"
          : "text-sm xl:text-base leading-snug";

    return (
      <div
        className={`w-full h-full min-h-0 flex flex-col items-center justify-center ${
          compact ? "gap-1" : "gap-2"
        }`}
      >
        <div className="flex-1 min-h-0 w-full flex items-center justify-center">
          <img
            src={dataUrl}
            alt={cleanLabel || "QR Code"}
            className={`max-w-full max-h-full w-auto h-auto block bg-white shadow-md ${
              compact ? "max-h-[44px] rounded-md" : "max-h-[168px] rounded-xl"
            }`}
            draggable={false}
          />
        </div>

        {cleanLabel && (
          <span
            className={`shrink-0 w-full text-center font-extrabold whitespace-pre-line break-words ${labelFontClass}`}
          >
            {cleanLabel}
          </span>
        )}
      </div>
    );
  }

  // Classic floating overlay badge (used when QR floats over a full-screen slide)
  return (
    <div
      className={
        compact
          ? "inline-flex flex-col items-center bg-white rounded-xl p-2 shadow-md border border-slate-200"
          : "inline-flex flex-col items-center bg-white/95 backdrop-blur-md rounded-2xl p-3 shadow-2xl border border-white/80"
      }
    >
      <img
        src={dataUrl}
        alt={cleanLabel || "QR Code"}
        style={{ width: size, height: size }}
        className="rounded-lg block"
        draggable={false}
      />
      {cleanLabel && (
        <span
          className={
            compact
              ? "mt-1.5 text-[10px] font-extrabold text-slate-800 text-center max-w-[120px] leading-tight whitespace-pre-line break-words"
              : "mt-2 text-xs font-extrabold text-slate-900 text-center max-w-[180px] leading-snug whitespace-pre-line break-words"
          }
        >
          {cleanLabel}
        </span>
      )}
    </div>
  );
}
