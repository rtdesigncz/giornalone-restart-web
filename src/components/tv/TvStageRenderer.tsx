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
  TvDisplayConfig,
  TvQrPosition,
  TvSlide,
  TvTickerBadgeIcon,
  getSlideType,
  getYouTubeThumbnail,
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

interface TvStageRendererProps {
  config: TvDisplayConfig;
  activeSlides: TvSlide[];
  safeIndex: number;
  now: Date;
  loaded?: boolean;
  isPreview?: boolean;
  onAdvanceSlide?: () => void;
  ytIframeRef?: React.MutableRefObject<HTMLIFrameElement | null>;
}

export default function TvStageRenderer({
  config,
  activeSlides,
  safeIndex,
  now,
  loaded = true,
  isPreview = false,
  onAdvanceSlide,
  ytIframeRef,
}: TvStageRendererProps) {
  const activeSlide = activeSlides[safeIndex] || null;
  const activeSlideType = activeSlide ? getSlideType(activeSlide) : null;
  const isSingle = activeSlides.length === 1;
  const fitClass = config.fitMode === "cover" ? "object-cover" : "object-contain";

  const frame = config.frame;
  const ticker = config.ticker;
  const layoutMode = frame?.mode || "fullscreen";
  const clockData = formatClockIT(now);

  const tickerText = (ticker?.text || "").trim();
  const tickerSubtitle = (ticker?.subtitle || "").trim();
  const tickerSpeed = Math.max(10, Math.min(90, ticker?.speedSeconds || 28));
  const showBadge =
    ticker?.showBadge !== false &&
    (ticker?.badgeIcon !== "none" || Boolean((ticker?.badgeText || "").trim()));

  // Media box (always preserves exact aspect ratio; never covered when bar or l-frame is active)
  const renderMediaCanvas = () => {
    if (activeSlides.length === 0) {
      if (!loaded) return null;
      return (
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
      );
    }

    return (
      <div className="relative w-full h-full bg-black overflow-hidden">
        {/* Images */}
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
              } ${isActive ? "opacity-100 z-10" : "opacity-0 z-0 pointer-events-none"}`}
            />
          );
        })}

        {/* Video MP4 */}
        {activeSlide && activeSlideType === "video" && (
          <video
            key={`${activeSlide.id}_${safeIndex}`}
            src={activeSlide.url}
            autoPlay={!isPreview}
            muted
            playsInline
            loop={isSingle}
            onEnded={() => {
              if (!isPreview && !isSingle && onAdvanceSlide) onAdvanceSlide();
            }}
            onError={() => {
              if (!isPreview && !isSingle && onAdvanceSlide) {
                setTimeout(onAdvanceSlide, 2000);
              }
            }}
            className={`absolute inset-0 w-full h-full z-10 ${fitClass}`}
          />
        )}

        {/* YouTube Video */}
        {activeSlide && activeSlideType === "youtube" && activeSlide.youtubeId && (
          isPreview ? (
            <img
              src={getYouTubeThumbnail(activeSlide.youtubeId)}
              alt={activeSlide.name}
              className="absolute inset-0 w-full h-full object-cover z-10"
            />
          ) : (
            <iframe
              ref={ytIframeRef}
              key={`${activeSlide.id}_${safeIndex}`}
              src={`https://www.youtube.com/embed/${encodeURIComponent(
                activeSlide.youtubeId
              )}?autoplay=1&mute=1&controls=0&rel=0&modestbranding=1&playsinline=1&enablejsapi=1&iv_load_policy=3&loop=${
                isSingle ? 1 : 0
              }&playlist=${encodeURIComponent(activeSlide.youtubeId)}`}
              title={activeSlide.name}
              allow="autoplay; encrypted-media; fullscreen"
              allowFullScreen
              onLoad={() => {
                try {
                  ytIframeRef?.current?.contentWindow?.postMessage(
                    JSON.stringify({ event: "listening" }),
                    "*"
                  );
                } catch {
                  // Ignore cross-origin
                }
              }}
              className="absolute inset-0 w-full h-full z-10 border-0 pointer-events-none"
            />
          )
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

    return (
      <div
        className="w-full h-full flex items-center overflow-hidden select-none"
        style={{
          backgroundColor: ticker?.bgColor || "#0f172a",
          color: ticker?.textColor || "#ffffff",
        }}
      >
        {/* Optional Logo on the left when in "bar" mode (in L-frame logo goes in the L corner!) */}
        {!inLFrame && frame?.logoUrl && (
          <div
            className={`shrink-0 h-full flex items-center justify-center ${
              isPreview ? "px-2 py-1" : "px-4 py-1.5"
            }`}
          >
            <img
              src={frame.logoUrl}
              alt="Logo"
              className="max-h-full w-auto object-contain block"
              draggable={false}
            />
          </div>
        )}

        {/* Customizable Badge (icon + optional custom label) */}
        {showBadge && (
          <div
            className={`shrink-0 h-full flex items-center justify-center gap-2 font-black uppercase tracking-wider ${
              isPreview ? "px-2.5 text-[9px]" : "px-6 text-sm"
            }`}
            style={{
              backgroundColor: ticker?.badgeBgColor || "#0891b2",
              color: ticker?.badgeTextColor || "#ffffff",
            }}
          >
            {renderTickerIcon(ticker?.badgeIcon || "none", isPreview ? 11 : 20)}
            {ticker?.badgeText?.trim() && <span>{ticker.badgeText.trim()}</span>}
          </div>
        )}

        {/* Main Bar Content: Static Headline+Subtitle OR Smooth Marquee */}
        <div className="flex-1 h-full overflow-hidden relative flex items-center min-w-0">
          {isStatic ? (
            <div
              className={`w-full flex flex-col justify-center ${
                inLFrame ? "px-5" : "px-4"
              } ${isPreview ? "px-2.5" : ""}`}
            >
              {cleanText && (
                <div
                  className={`font-black tracking-tight leading-tight truncate ${
                    isPreview
                      ? inLFrame
                        ? "text-[11px]"
                        : "text-[10px]"
                      : inLFrame
                        ? "text-3xl xl:text-4xl"
                        : "text-xl xl:text-2xl"
                  }`}
                >
                  {cleanText}
                </div>
              )}
              {tickerSubtitle && (
                <div
                  className={`font-bold opacity-85 truncate ${
                    isPreview
                      ? "text-[8px] mt-0.5"
                      : inLFrame
                        ? "text-base xl:text-lg mt-1"
                        : "text-xs xl:text-sm mt-0.5"
                  }`}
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
                      className={`inline-flex items-center font-extrabold tracking-wide whitespace-nowrap ${
                        isPreview
                          ? "text-[10px] px-4"
                          : inLFrame
                            ? "text-2xl xl:text-3xl px-10"
                            : "text-lg xl:text-xl px-8"
                      }`}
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

        {/* Clock embedded cleanly inside the bar (in "bar" mode, never covering image) */}
        {!inLFrame && config.showClock && (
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

  // --- MODE 3: L-FRAME (Exact 16:9 media canvas + side column + corner logo + horizontal bar) ---
  if (layoutMode === "l-frame") {
    const s = Math.max(16, Math.min(30, frame?.sizePercent || 22));
    const m = 100 - s;
    const sideLeft = frame?.sidePosition !== "right";
    const barBottom = frame?.barPosition !== "top";

    const gridCols = sideLeft ? `${s}% ${m}%` : `${m}% ${s}%`;
    const gridRows = barBottom ? `${m}% ${s}%` : `${s}% ${m}%`;

    const sideCol = sideLeft ? 1 : 2;
    const mediaCol = sideLeft ? 2 : 1;
    const mediaRow = barBottom ? 1 : 2;
    const barRow = barBottom ? 2 : 1;

    // QR Code shown inside the side column (slide's QR has priority, fallback to frame's global QR)
    const effectiveQrUrl = (activeSlide?.qrUrl || frame?.sideQrUrl || "").trim();
    const effectiveQrLabel = activeSlide?.qrUrl
      ? activeSlide.qrLabel
      : frame?.sideQrLabel || "";

    const hasSideImage = Boolean(frame?.sideImageUrl);
    const hasSideText = Boolean(frame?.sideTitle?.trim() || frame?.sideSubtitle?.trim());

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

        {/* 1. MEDIA CELL (exact M% x M% => exact 16:9 ratio on 16:9 TVs!) */}
        <div
          style={{ gridColumn: mediaCol, gridRow: mediaRow }}
          className="w-full h-full overflow-hidden relative bg-black"
        >
          {renderMediaCanvas()}
        </div>

        {/* 2. SIDE COLUMN CELL (S% x M%) */}
        <div
          style={{
            gridColumn: sideCol,
            gridRow: mediaRow,
            backgroundColor: frame?.bgColor || "#0f172a",
            color: frame?.textColor || "#ffffff",
          }}
          className={`w-full h-full overflow-hidden flex flex-col items-center justify-between ${
            isPreview ? "p-2 gap-1.5" : "p-5 gap-4"
          }`}
        >
          {/* Clock in side column (if logo is taking the corner) */}
          {config.showClock && frame?.logoUrl && (
            <div
              className={`w-full text-center shrink-0 rounded-xl bg-black/15 ${
                isPreview ? "py-1 px-1.5" : "py-2.5 px-3"
              }`}
            >
              <div
                className={`font-black tabular-nums leading-none ${
                  isPreview ? "text-xs" : "text-3xl xl:text-4xl"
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

          {/* Custom Side Vertical Image (PNG/JPG) */}
          {hasSideImage && frame?.sideImageUrl && (
            <div className="flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden">
              <img
                src={frame.sideImageUrl}
                alt="Grafica laterale"
                className="max-w-full max-h-full object-contain block"
                draggable={false}
              />
            </div>
          )}

          {/* Optional Side Text */}
          {hasSideText && (
            <div
              className={`w-full text-center shrink-0 ${
                !hasSideImage && !effectiveQrUrl ? "my-auto" : ""
              }`}
            >
              {frame?.sideTitle?.trim() && (
                <div
                  className={`font-black leading-tight tracking-tight ${
                    isPreview ? "text-[10px]" : "text-xl xl:text-2xl"
                  }`}
                >
                  {frame.sideTitle.trim()}
                </div>
              )}
              {frame?.sideSubtitle?.trim() && (
                <div
                  className={`font-semibold opacity-85 leading-snug ${
                    isPreview ? "text-[8px] mt-0.5" : "text-sm mt-1.5"
                  }`}
                >
                  {frame.sideSubtitle.trim()}
                </div>
              )}
            </div>
          )}

          {/* Optional QR Code inside the Side Column (zero overlap on media!) */}
          {effectiveQrUrl && (
            <div className={`shrink-0 ${!hasSideImage && !hasSideText ? "my-auto" : ""}`}>
              <TvQrBadge
                url={effectiveQrUrl}
                label={effectiveQrLabel}
                size={isPreview ? 46 : 112}
                compact={isPreview}
              />
            </div>
          )}

          {/* Empty state hint only in preview */}
          {isPreview && !hasSideImage && !hasSideText && !effectiveQrUrl && !(config.showClock && frame?.logoUrl) && (
            <div className="my-auto text-center opacity-50 text-[8px] font-bold uppercase tracking-wider px-1">
              Spazio laterale
            </div>
          )}
        </div>

        {/* 3. CORNER CELL OF THE L (S% x S%) — Editable Logo PNG (or Clock fallback) */}
        <div
          style={{
            gridColumn: sideCol,
            gridRow: barRow,
            backgroundColor: frame?.bgColor || "#0f172a",
            color: frame?.textColor || "#ffffff",
          }}
          className={`w-full h-full overflow-hidden flex items-center justify-center ${
            isPreview ? "p-1.5" : "p-4"
          }`}
        >
          {frame?.logoUrl ? (
            <img
              src={frame.logoUrl}
              alt="Logo"
              className="max-w-full max-h-full object-contain block"
              draggable={false}
            />
          ) : config.showClock ? (
            <div className="text-center">
              <div
                className={`font-black tabular-nums leading-none ${
                  isPreview ? "text-xs" : "text-3xl xl:text-4xl"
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
          ) : isPreview ? (
            <span className="opacity-45 text-[8px] font-bold uppercase tracking-wider text-center">
              Logo PNG
            </span>
          ) : null}
        </div>

        {/* 4. HORIZONTAL BAR CELL (M% x S%) */}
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
    const qrUrl = (activeSlide?.qrUrl || "").trim();
    const qrPos: TvQrPosition = activeSlide?.qrPosition || "bottom-right";

    const qrPosClass = (() => {
      switch (qrPos) {
        case "bottom-left":
          return isPreview ? "bottom-1.5 left-1.5" : "bottom-5 left-5";
        case "top-right":
          return isPreview ? "top-1.5 right-1.5" : "top-5 right-5";
        case "top-left":
          return isPreview ? "top-1.5 left-1.5" : "top-5 left-5";
        case "bottom-right":
        default:
          return isPreview ? "bottom-1.5 right-1.5" : "bottom-5 right-5";
      }
    })();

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

        {/* Media Canvas — never covered by bar, preserves 16:9 ratio */}
        <div className="flex-1 min-h-0 w-full relative overflow-hidden">
          {renderMediaCanvas()}
          {qrUrl && (
            <div className={`absolute ${qrPosClass} z-20 pointer-events-none`}>
              <TvQrBadge
                url={qrUrl}
                label={activeSlide?.qrLabel}
                size={isPreview ? 42 : 112}
                compact={isPreview}
              />
            </div>
          )}
        </div>

        {/* Dedicated Non-Overlapping Notice Bar */}
        <div className="shrink-0 w-full" style={{ height: "12%" }}>
          {renderHorizontalBar(false)}
        </div>
      </div>
    );
  }

  // --- MODE 1: FULLSCREEN (Classic 100% full screen) ---
  const qrPos: TvQrPosition = activeSlide?.qrPosition || "bottom-right";
  const hasQr = Boolean(activeSlide?.qrUrl?.trim());
  const clockPositionClass =
    hasQr && qrPos === "top-right"
      ? isPreview
        ? "top-2 left-2"
        : "top-5 left-5"
      : isPreview
        ? "top-2 right-2"
        : "top-5 right-5";

  const qrPositionClass = (() => {
    switch (qrPos) {
      case "bottom-left":
        return isPreview ? "bottom-2 left-2" : "bottom-6 left-6";
      case "top-right":
        return isPreview ? "top-2 right-2" : "top-6 right-6";
      case "top-left":
        return isPreview ? "top-2 left-2" : "top-6 left-6";
      case "bottom-right":
      default:
        return isPreview ? "bottom-2 right-2" : "bottom-6 right-6";
    }
  })();

  return (
    <div className="w-full h-full relative bg-black overflow-hidden select-none">
      {renderMediaCanvas()}

      {config.showClock && (
        <div
          className={`absolute ${clockPositionClass} z-20 rounded-2xl bg-black/60 border border-white/15 backdrop-blur-md text-white shadow-xl pointer-events-none flex items-baseline gap-2 ${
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

      {hasQr && activeSlide?.qrUrl && (
        <div className={`absolute ${qrPositionClass} z-20 pointer-events-none`}>
          <TvQrBadge
            url={activeSlide.qrUrl}
            label={activeSlide.qrLabel}
            size={isPreview ? 46 : 120}
            compact={isPreview}
          />
        </div>
      )}
    </div>
  );
}
