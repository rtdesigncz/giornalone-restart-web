"use client";

import React, { useEffect, useState } from "react";
import QRCode from "qrcode";

interface Props {
  url: string;
  label?: string | null;
  size?: number;
  compact?: boolean;
}

export default function TvQrBadge({ url, label, size = 128, compact = false }: Props) {
  const [dataUrl, setDataUrl] = useState<string>("");

  useEffect(() => {
    let active = true;
    if (!url?.trim()) {
      setDataUrl("");
      return;
    }
    QRCode.toDataURL(url.trim(), {
      width: Math.max(160, size * 2),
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
