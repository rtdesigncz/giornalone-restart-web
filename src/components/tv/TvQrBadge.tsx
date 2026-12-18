"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";

interface Props {
  url: string;
  label?: string | null;
  labelSizePx?: number;
  size?: number;
  compact?: boolean;
  variant?: "overlay" | "slot-horizontal" | "slot-vertical";
}

export default function TvQrBadge({
  url,
  label,
  labelSizePx,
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

  // Clean, zero-clipping horizontal card for column slots (true 1920x1080 sizing — identical on preview & TV!)
  if (variant === "slot-horizontal") {
    const labelFontClass =
      labelLen > 80
        ? "text-[11px] leading-tight"
        : labelLen > 45
          ? "text-xs leading-tight"
          : labelLen > 22
            ? "text-sm leading-snug"
            : "text-base leading-snug";

    const qrBoxWidthClass = !cleanLabel
      ? "w-full"
      : labelLen > 45
        ? "w-[34%] max-w-[110px]"
        : "w-[38%] max-w-[124px]";

    return (
      <div
        className={`w-full h-full min-h-0 flex items-center ${
          cleanLabel ? "justify-start" : "justify-center"
        } gap-3 px-1`}
      >
        <div
          className={`${qrBoxWidthClass} h-full shrink-0 flex items-center justify-center`}
        >
          <img
            src={dataUrl}
            alt={cleanLabel || "QR Code"}
            className="max-w-full max-h-full w-auto h-auto block bg-white shadow-md rounded-xl"
            draggable={false}
          />
        </div>

        {cleanLabel && (
          <div className="flex-1 min-w-0 text-left flex flex-col justify-center">
            <span
              className={`font-extrabold whitespace-pre-line break-words leading-snug ${
                labelSizePx ? "" : labelFontClass
              }`}
              style={labelSizePx ? { fontSize: `${labelSizePx}px` } : undefined}
            >
              {cleanLabel}
            </span>
            {labelLen <= 32 && (
              <span className="mt-1 text-[12px] font-semibold opacity-75 leading-tight break-words">
                Inquadra con la fotocamera
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  // Clean, zero-clipping vertical card for column slots (true 1920x1080 sizing — identical on preview & TV!)
  if (variant === "slot-vertical") {
    const labelFontClass =
      labelLen > 60
        ? "text-xs leading-tight"
        : labelLen > 28
          ? "text-sm leading-snug"
          : "text-base leading-snug";

    return (
      <div className="w-full h-full min-h-0 flex flex-col items-center justify-center gap-2.5">
        <div className="flex-1 min-h-0 w-full flex items-center justify-center">
          <img
            src={dataUrl}
            alt={cleanLabel || "QR Code"}
            className="max-w-full max-h-full w-auto h-auto block bg-white shadow-md max-h-[180px] rounded-xl"
            draggable={false}
          />
        </div>

        {cleanLabel && (
          <span
            className={`shrink-0 w-full text-center font-extrabold whitespace-pre-line break-words leading-snug ${
              labelSizePx ? "" : labelFontClass
            }`}
            style={labelSizePx ? { fontSize: `${labelSizePx}px` } : undefined}
          >
            {cleanLabel}
          </span>
        )}
      </div>
    );
  }

  // Classic floating overlay badge (used when QR floats over a full-screen slide — true 1920x1080 sizing)
  return (
    <div className="inline-flex flex-col items-center bg-white/95 backdrop-blur-md rounded-2xl p-3 shadow-2xl border border-white/80">
      <img
        src={dataUrl}
        alt={cleanLabel || "QR Code"}
        style={{ width: size, height: size }}
        className="rounded-lg block"
        draggable={false}
      />
      {cleanLabel && (
        <span className="mt-2 text-xs font-extrabold text-slate-900 text-center max-w-[180px] leading-snug whitespace-pre-line break-words">
          {cleanLabel}
        </span>
      )}
    </div>
  );
}
