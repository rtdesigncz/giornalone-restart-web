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
      margin: 1,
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

  // Clean, zero-clipping horizontal card for column slots (ideal for S & M slots)
  if (variant === "slot-horizontal") {
    return (
      <div
        className={`w-full h-full min-h-0 flex items-center ${
          label ? "justify-start" : "justify-center"
        } ${compact ? "gap-2 px-0.5" : "gap-3.5 px-1"} overflow-hidden`}
      >
        <div
          className={`h-full aspect-square shrink-0 bg-white shadow-md flex items-center justify-center ${
            compact
              ? "max-h-[44px] rounded-md p-0.5"
              : "max-h-[124px] rounded-xl p-1.5"
          }`}
        >
          <img
            src={dataUrl}
            alt={label || "QR Code"}
            className="w-full h-full object-contain block rounded-sm"
            draggable={false}
          />
        </div>

        {label && (
          <div className="flex-1 min-w-0 text-left flex flex-col justify-center overflow-hidden">
            <span
              className={`font-extrabold leading-snug break-words ${
                compact
                  ? "text-[8px] line-clamp-3"
                  : "text-sm xl:text-base line-clamp-3"
              }`}
            >
              {label}
            </span>
            {!compact && (
              <span className="mt-1 text-[11px] font-semibold opacity-70 truncate">
                Inquadra con la fotocamera
              </span>
            )}
          </div>
        )}
      </div>
    );
  }

  // Clean, zero-clipping vertical card for column slots (ideal for M & L slots)
  if (variant === "slot-vertical") {
    return (
      <div
        className={`w-full h-full min-h-0 flex flex-col items-center justify-center ${
          compact ? "gap-1" : "gap-2.5"
        } overflow-hidden`}
      >
        <div
          className={`flex-1 min-h-0 aspect-square bg-white shadow-md flex items-center justify-center ${
            compact
              ? "max-h-[46px] rounded-md p-0.5"
              : "max-h-[168px] rounded-xl p-2"
          }`}
        >
          <img
            src={dataUrl}
            alt={label || "QR Code"}
            className="w-full h-full object-contain block rounded-sm"
            draggable={false}
          />
        </div>

        {label && (
          <span
            className={`shrink-0 w-full text-center font-extrabold leading-snug break-words ${
              compact
                ? "text-[8px] line-clamp-2"
                : "text-sm xl:text-base line-clamp-2"
            }`}
          >
            {label}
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
        alt={label || "QR Code"}
        style={{ width: size, height: size }}
        className="rounded-lg block"
        draggable={false}
      />
      {label && (
        <span
          className={
            compact
              ? "mt-1.5 text-[10px] font-extrabold text-slate-800 text-center max-w-[110px] leading-tight"
              : "mt-2 text-xs font-extrabold text-slate-900 text-center max-w-[148px] leading-snug"
          }
        >
          {label}
        </span>
      )}
    </div>
  );
}
