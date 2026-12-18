"use client";

import React from "react";
import {
  Bell,
  Calendar,
  Flame,
  Info,
  Megaphone,
  Sparkles,
  Star,
  Tv,
  Zap,
} from "lucide-react";
import {
  TvClockPosition,
  TvColumnSlot,
  TvDisplayConfig,
  TvQrPosition,
  TvSlide,
  TvTickerBadgeIcon,
  getSlideType,
  getSlotHeightWeight,
  getYouTubeThumbnail,
  groupSlotsIntoRows,
} from "@/lib/tvDisplay";
import TvQrBadge from "./TvQrBadge";

export function renderTickerIcon(icon: TvTickerBadgeIcon, size = 18) {
  switch (icon) {
    case "megaphone":
      return <Megaphone size={size} />;
    case "info":
      return <Info size={size} />;
    case "star":
      return <Star size={size} />;
    case "bell":
      return <Bell size={size} />;
    case "calendar":
      return <Calendar size={size} />;
    case "zap":
      return <Zap size={size} />;
    case "flame":
      return <Flame size={size} />;
    case "sparkles":
      return <Sparkles size={size} />;
    case "none":
    default:
      return null;
  }
}

function formatClockIT(date: Date): { time: string; day: string } {
  try {
    const timeParts = new Intl.DateTimeFormat("it-IT", {
      timeZone: "Europe/Rome",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const rawH = timeParts.find((p) => p.type === "hour")?.value || "00";
    const hh = rawH === "24" ? "00" : rawH;
    const mm = timeParts.find((p) => p.type === "minute")?.value || "00";

    const dateParts = new Intl.DateTimeFormat("it-IT", {
      timeZone: "Europe/Rome",
      weekday: "short",
      day: "numeric",
      month: "short",
    }).formatToParts(date);
    const wd = (dateParts.find((p) => p.type === "weekday")?.value || "").replace(/\.$/, "");
    const d = dateParts.find((p) => p.type === "day")?.value || "";
    const mo = (dateParts.find((p) => p.type === "month")?.value || "").replace(/\.$/, "");
    const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

    return {
      time: `${hh}:${mm}`,
      day: `${cap(wd)} ${d} ${cap(mo)}`.trim(),
    };
  } catch {
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    const days = ["Dom", "Lun", "Mar", "Mer", "Gio", "Ven", "Sab"];
    const months = [
      "Gen", "Feb", "Mar", "Apr", "Mag", "Giu",
      "Lug", "Ago", "Set", "Ott", "Nov", "Dic",
    ];
    return {
      time: `${hh}:${mm}`,
      day: `${days[date.getDay()]} ${date.getDate()} ${months[date.getMonth()]}`,
    };
  }
}

function scalePreviewPx(px: number, isPreview: boolean, minPreview = 6): number {
  if (!isPreview) return px;
  return Math.max(minPreview, Math.round(px * 0.36));
}

function cornerPositionClass(pos: TvClockPosition | TvQrPosition, isPreview: boolean): string {
  const pad = isPreview ? "2" : "5";
  switch (pos) {
    case "top-left":
      return `top-${pad} left-${pad}`;
    case "bottom-right":
      return `bottom-${pad} right-${pad}`;
    case "bottom-left":
      return `bottom-${pad} left-${pad}`;
    case "top-right":
    default:
      return `top-${pad} right-${pad}`;
  }
}

interface TvStageRendererProps {
  config: TvDisplayConfig;
  activeSlides: TvSlide[];
  safeIndex: number;
  incomingIndex?: number | null;
  now: Date;
  loaded?: boolean;
  isPreview?: boolean;
  onAdvanceSlide?: () => void;
  onVideoNearEnd?: () => void;
  ytIframeMapRef?: React.MutableRefObject<Record<string, HTMLIFrameElement | null>>;
  coldStartCurtain?: boolean;
  fallbackCoverImageUrl?: string | null;
}

export default function TvStageRenderer({
  config,
  activeSlides,
  safeIndex,
  incomingIndex = null,
  now,
  loaded = true,
  isPreview = false,
  onAdvanceSlide,
  onVideoNearEnd,
  ytIframeMapRef,
  coldStartCurtain = false,
  fallbackCoverImageUrl = null,
}: TvStageRendererProps) {
  const activeSlide = activeSlides[safeIndex] || null;
  const activeSlideType = activeSlide ? getSlideType(activeSlide) : null;
  const isSingle = activeSlides.length === 1;
  const fitClass = config.fitMode === "cover" ? "object-cover" : "object-contain";

  const frame = config.frame;
  const ticker = config.ticker;
  const brandLogo = config.brandLogo;
  const layoutMode = frame?.mode || "fullscreen";
  const clockData = formatClockIT(now);
  const clockPos: TvClockPosition = config.clockPosition || "top-right";

  const logoUrl = brandLogo?.enabled !== false ? brandLogo?.url || frame?.logoUrl || null : null;
  const logoMarginPx = Math.max(0, Math.min(48, brandLogo?.marginPx ?? 14));
  const scaledLogoMargin = isPreview ? Math.round(logoMarginPx * 0.35) : logoMarginPx;
  const logoHeightPct = Math.max(8, Math.min(28, brandLogo?.heightPercent ?? 16));

  const tickerText = (ticker?.text || "").trim();
  const tickerSubtitle = (ticker?.subtitle || "").trim();
  const tickerSpeed = Math.max(10, Math.min(90, ticker?.speedSeconds || 28));
  const showBadge =
    ticker?.showBadge !== false &&
    (ticker?.badgeIcon !== "none" || Boolean((ticker?.badgeText || "").trim()));

  const isCornerClock =
    config.showClock &&
    (clockPos === "top-right" ||
      clockPos === "top-left" ||
      clockPos === "bottom-right" ||
      clockPos === "bottom-left");

  // Media box (always preserves exact aspect ratio; never distorted)
  const renderMediaCanvas = (allowCornerClock: boolean, allowSlideQrOverlay: boolean) => {
    const qrUrl = allowSlideQrOverlay ? (activeSlide?.qrUrl || "").trim() : "";
    const qrPos: TvQrPosition = activeSlide?.qrPosition || "bottom-right";

    const mediaContent =
      activeSlides.length === 0 ? (
        loaded ? (
          <div className="w-full h-full flex flex-col items-center justify-center text-center px-6 text-white/80 bg-black">
            <div
              className={`${
                isPreview ? "w-8 h-8 rounded-lg mb-2" : "w-16 h-16 rounded-2xl mb-4"
              } bg-white/10 border border-white/15 flex items-center justify-center`}
            >
              <Tv className={isPreview ? "w-4 h-4 text-cyan-400" : "w-8 h-8 text-cyan-400"} />
            </div>
            <p className={isPreview ? "text-[11px] font-bold text-white" : "text-2xl font-bold text-white"}>
              Restart Fitness Club — TV
            </p>
            {!isPreview && (
              <p className="text-sm text-white/60 mt-2 max-w-md leading-relaxed">
                {config.slides.length > 0
                  ? "Nessun contenuto attivo in questa fascia oraria o data."
                  : "Carica immagini o video da Impostazioni → Schermo Smart TV."}
              </p>
            )}
          </div>
        ) : null
      ) : (
        <>
          {/* Images (kept mounted for smooth crossfade; active sits at z-20 above any preloading YouTube deck at z-10) */}
          {activeSlides.map((slide, idx) => {
            if (getSlideType(slide) !== "image") return null;
            const isActive = idx === safeIndex;
            return (
              <img
                key={slide.id}
                src={slide.url}
                alt={slide.name}
                draggable={false}
                className={`absolute inset-0 w-full h-full ${fitClass} ${
                  activeSlides.length > 1 && !isPreview
                    ? "transition-opacity duration-700 ease-in-out"
                    : ""
                } ${isActive ? "opacity-100 z-20" : "opacity-0 z-0 pointer-events-none"}`}
              />
            );
          })}

          {/* MP4 / WebM Videos (mounted when active OR preloading as incoming; stable key prevents reload!) */}
          {activeSlides.map((slide, idx) => {
            if (getSlideType(slide) !== "video") return null;
            const isActive = idx === safeIndex;
            const isIncoming = incomingIndex !== null && idx === incomingIndex;
            if (!isActive && !isIncoming) return null;
            return (
              <video
                key={slide.id}
                src={slide.url}
                autoPlay={!isPreview}
                muted
                playsInline
                loop={isSingle}
                onTimeUpdate={(e) => {
                  if (isPreview || !isActive || isSingle || !onVideoNearEnd) return;
                  const v = e.currentTarget;
                  if (v.duration > 7 && v.duration - v.currentTime <= 5.0) {
                    onVideoNearEnd();
                  }
                }}
                onEnded={() => {
                  if (!isPreview && isActive && !isSingle && onAdvanceSlide) onAdvanceSlide();
                }}
                onError={() => {
                  if (!isPreview && isActive && !isSingle && onAdvanceSlide) {
                    setTimeout(onAdvanceSlide, 2000);
                  }
                }}
                className={`absolute inset-0 w-full h-full ${fitClass} ${
                  isActive ? "z-20 opacity-100" : "z-10 opacity-100 pointer-events-none"
                }`}
              />
            );
          })}

          {/* YouTube Videos (Dual-Deck A/B: incoming preloads at z-10 behind active deck at z-20, zero remount on promote!) */}
          {activeSlides.map((slide, idx) => {
            if (getSlideType(slide) !== "youtube" || !slide.youtubeId) return null;
            const isActive = idx === safeIndex;
            const isIncoming = incomingIndex !== null && idx === incomingIndex;
            if (!isActive && !isIncoming) return null;

            if (isPreview) {
              return (
                <img
                  key={slide.id}
                  src={getYouTubeThumbnail(slide.youtubeId)}
                  alt={slide.name}
                  className="absolute inset-0 w-full h-full object-cover z-20"
                />
              );
            }

            return (
              <iframe
                key={slide.id}
                ref={(el) => {
                  if (ytIframeMapRef) ytIframeMapRef.current[slide.id] = el;
                }}
                src={`https://www.youtube.com/embed/${encodeURIComponent(
                  slide.youtubeId
                )}?autoplay=1&mute=1&controls=0&rel=0&modestbranding=1&playsinline=1&enablejsapi=1&iv_load_policy=3&loop=${
                  isSingle ? 1 : 0
                }&playlist=${encodeURIComponent(slide.youtubeId)}`}
                title={slide.name}
                allow="autoplay; encrypted-media; fullscreen"
                allowFullScreen
                onLoad={(e) => {
                  try {
                    e.currentTarget.contentWindow?.postMessage(
                      JSON.stringify({ event: "listening" }),
                      "*"
                    );
                  } catch {
                    // Ignore cross-origin
                  }
                }}
                className={`absolute inset-0 w-full h-full border-0 pointer-events-none ${
                  isActive ? "z-20" : "z-10"
                }`}
              />
            );
          })}

          {/* Cold-start cover (only on initial TV load if slide #0 is a YouTube video with hideIntro): shows image or Club Logo instead of black screen */}
          {!isPreview && (
            <div
              className={`absolute inset-0 z-[25] flex items-center justify-center transition-opacity duration-700 ease-in-out pointer-events-none ${
                coldStartCurtain ? "opacity-100" : "opacity-0"
              }`}
              style={{ backgroundColor: frame?.bgColor || "#0f172a" }}
            >
              {fallbackCoverImageUrl ? (
                <img
                  src={fallbackCoverImageUrl}
                  alt=""
                  draggable={false}
                  className={`w-full h-full ${fitClass}`}
                />
              ) : logoUrl ? (
                <img
                  src={logoUrl}
                  alt="Logo"
                  draggable={false}
                  className="max-w-[38%] max-h-[38%] object-contain opacity-95"
                />
              ) : null}
            </div>
          )}
        </>
      );

    // Avoid overlap if corner clock & slide QR are in the exact same corner
    const resolvedClockPos: TvClockPosition =
      qrUrl && clockPos === qrPos
        ? clockPos === "top-right"
          ? "top-left"
          : "top-right"
        : clockPos;

    return (
      <div className="relative w-full h-full bg-black overflow-hidden">
        {mediaContent}

        {allowCornerClock && isCornerClock && (
          <div
            className={`absolute ${cornerPositionClass(
              resolvedClockPos,
              isPreview
            )} z-20 rounded-2xl bg-black/65 border border-white/15 backdrop-blur-md text-white shadow-xl pointer-events-none flex items-baseline gap-2 ${
              isPreview ? "px-2 py-1" : "px-4 py-2"
            }`}
          >
            <span
              className={`font-black tracking-tight tabular-nums leading-none ${
                isPreview ? "text-xs" : "text-2xl"
              }`}
            >
              {clockData.time}
            </span>
            <span
              className={`font-bold uppercase tracking-wider text-cyan-300 ${
                isPreview ? "text-[7px]" : "text-xs"
              }`}
            >
              {clockData.day}
            </span>
          </div>
        )}

        {qrUrl && (
          <div
            className={`absolute ${cornerPositionClass(qrPos, isPreview)} z-20 pointer-events-none`}
          >
            <TvQrBadge
              url={qrUrl}
              label={activeSlide?.qrLabel}
              size={isPreview ? 42 : 112}
              compact={isPreview}
            />
          </div>
        )}
      </div>
    );
  };

  // Horizontal Notice / Banner Bar (used in "bar" and "l-frame" modes — never overlaps media!)
  const renderHorizontalBar = (inLFrame: boolean) => {
    const cleanText = tickerText || (isPreview ? "Scrivi qui il tuo avviso o slogan..." : "");
    const isStatic = ticker?.mode === "static";
    const repeats = Math.max(2, Math.min(8, Math.ceil(90 / Math.max(10, cleanText.length || 15))));
    const items = Array.from({ length: repeats });
    const showClockInBar = config.showClock && clockPos === "bar";
    const baseFontPx = Math.max(18, Math.min(72, ticker?.fontSizePx || 32));
    const displayFontPx = isPreview ? Math.max(8, Math.round(baseFontPx * 0.34)) : baseFontPx;
    const subtitleFontPx = isPreview
      ? Math.max(7, Math.round(baseFontPx * 0.21))
      : Math.max(13, Math.round(baseFontPx * 0.5));

    return (
      <div
        className="w-full h-full flex items-center overflow-hidden select-none"
        style={{
          backgroundColor: ticker?.bgColor || "#0f172a",
          color: ticker?.textColor || "#ffffff",
        }}
      >
        {/* In "bar" mode only, show persistent brand logo on the left with its configured margin */}
        {!inLFrame && logoUrl && (
          <div
            className="shrink-0 h-full flex items-center justify-center"
            style={{ padding: `${Math.max(2, Math.round(scaledLogoMargin * 0.4))}px ${Math.max(6, scaledLogoMargin)}px` }}
          >
            <img
              src={logoUrl}
              alt="Logo"
              className="max-h-full w-auto object-contain block"
              draggable={false}
            />
          </div>
        )}

        {/* Customizable Badge */}
        {showBadge && (
          <div
            className={`shrink-0 h-full flex items-center justify-center gap-2 font-black uppercase tracking-wider ${
              isPreview ? "px-2.5 text-[9px]" : "px-6 text-base"
            }`}
            style={{
              backgroundColor: ticker?.badgeBgColor || "#0891b2",
              color: ticker?.badgeTextColor || "#ffffff",
            }}
          >
            {renderTickerIcon(ticker?.badgeIcon || "none", isPreview ? 11 : 22)}
            {ticker?.badgeText?.trim() && <span>{ticker.badgeText.trim()}</span>}
          </div>
        )}

        {/* Main Bar Content */}
        <div className="flex-1 h-full overflow-hidden relative flex items-center min-w-0">
          {isStatic ? (
            <div
              className={`w-full flex flex-col justify-center ${
                isPreview ? "px-2.5" : inLFrame ? "px-6" : "px-5"
              }`}
            >
              {cleanText && (
                <div
                  className="font-black tracking-tight leading-tight truncate"
                  style={{ fontSize: `${displayFontPx}px` }}
                >
                  {cleanText}
                </div>
              )}
              {tickerSubtitle && (
                <div
                  className={`font-bold opacity-85 truncate ${isPreview ? "mt-0.5" : "mt-1"}`}
                  style={{ fontSize: `${subtitleFontPx}px` }}
                >
                  {tickerSubtitle}
                </div>
              )}
            </div>
          ) : cleanText ? (
            <div
              className="flex w-max will-change-transform"
              style={{
                animation: `tvMarquee ${tickerSpeed}s linear infinite`,
              }}
            >
              {[0, 1].map((half) => (
                <div
                  key={half}
                  className={`flex items-center shrink-0 justify-around ${
                    isPreview ? "min-w-[360px]" : "min-w-[100vw]"
                  }`}
                >
                  {items.map((_, idx) => (
                    <span
                      key={idx}
                      className={`inline-flex items-center font-extrabold tracking-wide whitespace-nowrap leading-none ${
                        isPreview ? "px-4" : "px-10"
                      }`}
                      style={{ fontSize: `${displayFontPx}px` }}
                    >
                      <span>{cleanText}</span>
                      <span
                        className={isPreview ? "opacity-60 ml-6" : "opacity-60 ml-14"}
                        style={{ color: ticker?.badgeBgColor || "#21b5ba" }}
                      >
                        •
                      </span>
                    </span>
                  ))}
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {/* Clock inside horizontal bar (when clockPosition === "bar") */}
        {showClockInBar && (
          <div
            className={`shrink-0 h-full flex items-center gap-2 border-l border-white/15 ${
              isPreview ? "px-2" : "px-5"
            }`}
          >
            <span
              className={`font-black tabular-nums leading-none ${
                isPreview ? "text-[11px]" : "text-2xl"
              }`}
            >
              {clockData.time}
            </span>
            <span
              className={`font-bold uppercase tracking-wider opacity-80 ${
                isPreview ? "text-[8px]" : "text-xs"
              }`}
            >
              {clockData.day}
            </span>
          </div>
        )}
      </div>
    );
  };

  // Render a single modular column slot (Text / Image / QR / Clock)
  const renderColumnSlot = (slot: TvColumnSlot, inPairedRow = false, fillParent = false) => {
    const flexGrow = fillParent ? 1 : getSlotHeightWeight(slot);
    const hasCustomBg = Boolean(slot.bgColor);
    const slotTextColor = slot.textColor || frame?.textColor || "#ffffff";
    const isQrSlot = slot.type === "qr";
    const radiusPx = scalePreviewPx(slot.borderRadiusPx ?? 16, isPreview, 3);
    const titlePx = scalePreviewPx(slot.titleSizePx ?? (inPairedRow ? 19 : 24), isPreview, 7);
    const subtitlePx = scalePreviewPx(slot.subtitleSizePx ?? (inPairedRow ? 13 : 15), isPreview, 6);
    const alignClass =
      slot.align === "left" ? "text-left" : slot.align === "right" ? "text-right" : "text-center";
    const imgFitClass = slot.imageFit === "cover" ? "object-cover w-full h-full" : "max-w-full max-h-full object-contain";

    return (
      <div
        key={slot.id}
        style={{
          ...(fillParent ? { flex: "1 1 0%" } : { flexGrow, flexBasis: 0 }),
          backgroundColor: slot.bgColor || "transparent",
          color: slotTextColor,
          borderRadius: `${radiusPx}px`,
        }}
        className={`w-full ${fillParent ? "h-full" : ""} min-h-0 min-w-0 overflow-hidden flex flex-col items-center justify-center ${
          hasCustomBg
            ? isPreview
              ? "p-1.5"
              : isQrSlot || inPairedRow
                ? "p-2.5"
                : "p-4"
            : isPreview
              ? "px-1 py-0.5"
              : isQrSlot || inPairedRow
                ? "px-2 py-1"
                : "px-3 py-1.5"
        }`}
      >
        {slot.type === "text" && (
          <div className={`w-full ${alignClass} overflow-hidden`}>
            {slot.title?.trim() && (
              <div
                className="font-black leading-tight tracking-tight break-words"
                style={{ fontSize: `${titlePx}px` }}
              >
                {slot.title.trim()}
              </div>
            )}
            {slot.subtitle?.trim() && (
              <div
                className={`font-semibold opacity-85 leading-snug break-words ${
                  isPreview ? "mt-0.5" : "mt-1.5"
                }`}
                style={{ fontSize: `${subtitlePx}px` }}
              >
                {slot.subtitle.trim()}
              </div>
            )}
            {isPreview && !slot.title?.trim() && !slot.subtitle?.trim() && (
              <span className="opacity-45 text-[8px] font-bold uppercase">Slot Testo</span>
            )}
          </div>
        )}

        {slot.type === "image" && (
          slot.imageUrl ? (
            <div
              className="w-full h-full flex items-center justify-center overflow-hidden"
              style={{
                padding: isPreview
                  ? Math.round((slot.imagePaddingPx ?? 6) * 0.35)
                  : slot.imagePaddingPx ?? 6,
              }}
            >
              <img
                src={slot.imageUrl}
                alt="Immagine slot"
                className={`${imgFitClass} block`}
                style={{ borderRadius: slot.imageFit === "cover" ? `${Math.max(0, radiusPx - 2)}px` : undefined }}
                draggable={false}
              />
            </div>
          ) : isPreview ? (
            <span className="opacity-45 text-[8px] font-bold uppercase">Slot Immagine</span>
          ) : null
        )}

        {slot.type === "qr" && (() => {
          const effectiveUrl = slot.qrFollowActiveSlide
            ? (activeSlide?.qrUrl || slot.qrUrl || "").trim()
            : (slot.qrUrl || "").trim();
          const effectiveLabel = slot.qrFollowActiveSlide && activeSlide?.qrUrl
            ? activeSlide.qrLabel
            : slot.qrLabel;

          if (!effectiveUrl) {
            return isPreview ? (
              <span className="opacity-45 text-[8px] font-bold uppercase">Slot QR Code</span>
            ) : null;
          }

          const qrVariant =
            inPairedRow || slot.qrLayout === "vertical" ? "slot-vertical" : "slot-horizontal";

          return (
            <TvQrBadge
              url={effectiveUrl}
              label={effectiveLabel}
              size={inPairedRow ? 105 : 140}
              compact={isPreview}
              variant={qrVariant}
            />
          );
        })()}

        {slot.type === "clock" && (
          <div className="text-center">
            <div
              className={`font-black tabular-nums leading-none ${
                isPreview
                  ? inPairedRow
                    ? "text-[10px]"
                    : "text-xs"
                  : inPairedRow
                    ? "text-2xl xl:text-3xl"
                    : getSlotHeightWeight(slot) >= 35
                      ? "text-4xl xl:text-5xl"
                      : "text-3xl xl:text-4xl"
              }`}
            >
              {clockData.time}
            </div>
            <div
              className={`font-bold uppercase tracking-wider opacity-80 ${
                isPreview ? "text-[7px] mt-0.5" : inPairedRow ? "text-[10px] mt-1" : "text-xs xl:text-sm mt-1.5"
              }`}
            >
              {clockData.day}
            </div>
          </div>
        )}
      </div>
    );
  };

  // --- MODE 3: L-FRAME (Full-height column with Movable LOGO + Variable/Paired Slots | Media + Bar) ---
  if (layoutMode === "l-frame") {
    const sideW = Math.max(15, Math.min(36, frame?.sizePercent || 22));
    const mediaW = 100 - sideW;
    const barH = Math.max(
      8,
      Math.min(28, frame?.barHeightPercent ?? frame?.sizePercent ?? 18)
    );
    const mediaH = 100 - barH;
    const sideLeft = frame?.sidePosition !== "right";
    const barBottom = frame?.barPosition !== "top";

    const gridCols = sideLeft ? `${sideW}% ${mediaW}%` : `${mediaW}% ${sideW}%`;
    const gridRows = barBottom ? `${mediaH}% ${barH}%` : `${barH}% ${mediaH}%`;

    const sideCol = sideLeft ? 1 : 2;
    const mediaCol = sideLeft ? 2 : 1;
    const mediaRow = barBottom ? 1 : 2;
    const barRow = barBottom ? 2 : 1;

    const slots = frame?.slots || [];
    const slotRows = groupSlotsIntoRows(slots);
    const hasClockSlot = slots.some((sl) => sl.type === "clock");
    const hasFollowQrSlot = slots.some((sl) => sl.type === "qr" && sl.qrFollowActiveSlide);

    const colPadPx = scalePreviewPx(frame?.columnPaddingPx ?? 14, isPreview, 3);
    const slotGapPx = scalePreviewPx(frame?.slotGapPx ?? 12, isPreview, 3);
    const clampedLogoIdx = Math.max(0, Math.min(slotRows.length, frame?.logoIndex ?? 0));

    // Interleave Logo at logoIndex among slot rows so dragging Logo works identically on /tv!
    const columnNodes: React.ReactNode[] = [];
    const logoNode = logoUrl ? (
      <div
        key="__brand_logo__"
        className="w-full shrink-0 flex items-center justify-center overflow-hidden"
        style={{
          height: `${logoHeightPct}%`,
          padding: isPreview
            ? `${scaledLogoMargin}px`
            : `min(${scaledLogoMargin}px, 3vh) ${scaledLogoMargin}px`,
        }}
      >
        <img
          src={logoUrl}
          alt="Logo"
          className="max-w-full max-h-full object-contain block"
          draggable={false}
        />
      </div>
    ) : null;

    if (logoNode && clampedLogoIdx === 0) {
      columnNodes.push(logoNode);
    }

    slotRows.forEach((row, idx) => {
      if (row.slots.length === 2) {
        columnNodes.push(
          <div
            key={row.key}
            style={{ flexGrow: row.weight, flexBasis: 0, gap: `${slotGapPx}px` }}
            className="w-full min-h-0 flex flex-row overflow-hidden"
          >
            {row.slots.map((sl) => renderColumnSlot(sl, true, true))}
          </div>
        );
      } else {
        columnNodes.push(renderColumnSlot(row.slots[0], false, false));
      }

      if (logoNode && clampedLogoIdx === idx + 1) {
        columnNodes.push(logoNode);
      }
    });

    return (
      <div
        className="w-full h-full grid overflow-hidden select-none"
        style={{
          gridTemplateColumns: gridCols,
          gridTemplateRows: gridRows,
          backgroundColor: frame?.bgColor || "#0f172a",
        }}
      >
        <style>{`
          @keyframes tvMarquee {
            0% { transform: translate3d(0, 0, 0); }
            100% { transform: translate3d(-50%, 0, 0); }
          }
        `}</style>

        {/* 1. MEDIA CELL */}
        <div
          style={{ gridColumn: mediaCol, gridRow: mediaRow }}
          className="w-full h-full overflow-hidden relative bg-black"
        >
          {renderMediaCanvas(true, !hasFollowQrSlot)}
        </div>

        {/* 2. FULL-HEIGHT SIDE COLUMN: MOVABLE PERSISTENT LOGO + MODULAR/PAIRED SLOTS */}
        <div
          style={{
            gridColumn: sideCol,
            gridRow: "1 / 3",
            backgroundColor: frame?.bgColor || "#0f172a",
            color: frame?.textColor || "#ffffff",
            padding: `${colPadPx}px`,
            gap: `${slotGapPx}px`,
          }}
          className="w-full h-full overflow-hidden flex flex-col"
        >
          {columnNodes.length > 0 ? (
            columnNodes
          ) : isPreview ? (
            <div className="flex-1 flex items-center justify-center text-center opacity-45 text-[8px] font-bold uppercase tracking-wider px-2 border border-dashed border-current rounded-lg">
              Aggiungi slot alla colonna
            </div>
          ) : null}

          {/* Fallback clock at bottom of column if user picked clockPosition="slot" without adding a clock slot yet */}
          {config.showClock && clockPos === "slot" && !hasClockSlot && (
            <div
              className={`shrink-0 text-center rounded-xl bg-black/15 ${
                isPreview ? "py-1 px-1.5" : "py-3 px-3"
              }`}
            >
              <div
                className={`font-black tabular-nums leading-none ${
                  isPreview ? "text-xs" : "text-3xl"
                }`}
              >
                {clockData.time}
              </div>
              <div
                className={`font-bold uppercase tracking-wider opacity-80 ${
                  isPreview ? "text-[7px] mt-0.5" : "text-xs mt-1"
                }`}
              >
                {clockData.day}
              </div>
            </div>
          )}
        </div>

        {/* 3. HORIZONTAL BAR CELL */}
        <div
          style={{ gridColumn: mediaCol, gridRow: barRow }}
          className="w-full h-full overflow-hidden"
        >
          {renderHorizontalBar(true)}
        </div>
      </div>
    );
  }

  // --- MODE 2: HORIZONTAL BAR ONLY (Non-overlapping! Image shrinks cleanly without distortion) ---
  if (layoutMode === "bar") {
    const barTop = frame?.barPosition === "top";
    const barH = Math.max(8, Math.min(28, frame?.barHeightPercent ?? 12));
    return (
      <div
        className={`w-full h-full flex ${barTop ? "flex-col-reverse" : "flex-col"} overflow-hidden select-none`}
        style={{ backgroundColor: frame?.bgColor || "#000000" }}
      >
        <style>{`
          @keyframes tvMarquee {
            0% { transform: translate3d(0, 0, 0); }
            100% { transform: translate3d(-50%, 0, 0); }
          }
        `}</style>

        <div className="flex-1 min-h-0 w-full relative overflow-hidden">
          {renderMediaCanvas(true, true)}
        </div>

        <div className="shrink-0 w-full" style={{ height: `${barH}%` }}>
          {renderHorizontalBar(false)}
        </div>
      </div>
    );
  }

  // --- MODE 1: FULLSCREEN ---
  return (
    <div className="w-full h-full relative bg-black overflow-hidden select-none">
      {renderMediaCanvas(true, true)}
    </div>
  );
}
