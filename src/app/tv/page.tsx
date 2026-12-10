"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2, Tv } from "lucide-react";
import {
  DEFAULT_TV_CONFIG,
  TvDisplayConfig,
  TvQrPosition,
  getSlideType,
  isSlideActiveNow,
} from "@/lib/tvDisplay";
import TvQrBadge from "@/components/tv/TvQrBadge";

const POLL_MS = 20_000;
const SCHEDULE_CHECK_MS = 15_000;
const CONTROLS_HIDE_MS = 3_000;

function getOrCreateTvDeviceId(): string {
  try {
    const key = "gl_tv_device_id";
    let existing = window.localStorage.getItem(key);
    if (!existing) {
      existing = `tv_${Math.random().toString(36).slice(2, 10)}`;
      window.localStorage.setItem(key, existing);
    }
    return existing;
  } catch {
    return "tv_default";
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

export default function TvDisplayPage() {
  const [config, setConfig] = useState<TvDisplayConfig>(DEFAULT_TV_CONFIG);
  const [loaded, setLoaded] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [showControls, setShowControls] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [now, setNow] = useState<Date>(() => new Date());
  const [scheduleTick, setScheduleTick] = useState(0);

  const lastSigRef = useRef<string>("");
  const buildIdRef = useRef<string>("");
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tvIdRef = useRef<string>("");
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);

  // Active slides filtered by ON/OFF + date/time schedule
  const activeSlides = useMemo(() => {
    void scheduleTick; // trigger recompute on schedule tick
    const refNow = new Date();
    return (config.slides || []).filter((s) => isSlideActiveNow(s, refNow));
  }, [config.slides, scheduleTick]);

  // Keep index within bounds when active slides change
  const safeIndex = activeSlides.length > 0 ? currentIndex % activeSlides.length : 0;
  const activeSlide = activeSlides[safeIndex] || null;
  const activeSlideType = activeSlide ? getSlideType(activeSlide) : null;

  const advanceSlide = useCallback(() => {
    setCurrentIndex((prev) => {
      if (activeSlides.length <= 1) return 0;
      return (prev + 1) % activeSlides.length;
    });
  }, [activeSlides.length]);

  const fetchConfig = useCallback(async () => {
    try {
      if (!tvIdRef.current && typeof window !== "undefined") {
        tvIdRef.current = getOrCreateTvDeviceId();
      }
      const tvIdParam = tvIdRef.current
        ? `&tvId=${encodeURIComponent(tvIdRef.current)}&mode=tv`
        : "";
      const res = await fetch(`/api/tv-display?t=${Date.now()}${tvIdParam}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data: TvDisplayConfig & { buildId?: string } = await res.json();

      // Auto-reload page when a new app version is deployed to Vercel
      if (data.buildId) {
        if (!buildIdRef.current) {
          buildIdRef.current = data.buildId;
        } else if (buildIdRef.current !== data.buildId) {
          window.location.reload();
          return;
        }
      }

      const sig = JSON.stringify({
        updatedAt: data.updatedAt || "",
        intervalSeconds: data.intervalSeconds,
        fitMode: data.fitMode,
        showClock: data.showClock,
        ticker: data.ticker,
        slides: (data.slides || []).map((s) => ({
          id: s.id,
          enabled: s.enabled,
          durationSeconds: s.durationSeconds,
          startDate: s.startDate,
          endDate: s.endDate,
          startTime: s.startTime,
          endTime: s.endTime,
          qrUrl: s.qrUrl,
          qrLabel: s.qrLabel,
          qrPosition: s.qrPosition,
        })),
      });

      if (sig !== lastSigRef.current) {
        lastSigRef.current = sig;
        setConfig(data);
        setCurrentIndex((prev) => {
          const nextActiveCount = (data.slides || []).filter((s) => isSlideActiveNow(s)).length;
          if (nextActiveCount === 0) return 0;
          return prev >= nextActiveCount ? 0 : prev;
        });
      }
    } catch {
      // Ignore transient network hiccups on Smart TVs
    } finally {
      setLoaded(true);
    }
  }, []);

  // Initial load + periodic auto-sync & heartbeat
  useEffect(() => {
    fetchConfig();
    const timer = setInterval(fetchConfig, POLL_MS);
    return () => clearInterval(timer);
  }, [fetchConfig]);

  // Periodic schedule re-check (so time-window slides start/stop automatically)
  useEffect(() => {
    const t = setInterval(() => setScheduleTick((x) => x + 1), SCHEDULE_CHECK_MS);
    return () => clearInterval(t);
  }, []);

  // Clock tick (only when showClock is active)
  useEffect(() => {
    if (!config.showClock) return;
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, [config.showClock]);

  // Per-slide duration timer
  // - Images: always use slide.durationSeconds || config.intervalSeconds (if 2+ slides)
  // - Videos / YouTube: use timer ONLY if slide.durationSeconds is explicitly set;
  //   otherwise advance when video finishes (onEnded / YouTube state 0)
  useEffect(() => {
    if (activeSlides.length <= 1 || !activeSlide) return;

    const sType = getSlideType(activeSlide);
    const customSec =
      activeSlide.durationSeconds && activeSlide.durationSeconds > 0
        ? activeSlide.durationSeconds
        : null;

    if (sType === "image") {
      const ms = Math.max(2, customSec ?? config.intervalSeconds ?? 10) * 1000;
      const timer = setTimeout(advanceSlide, ms);
      return () => clearTimeout(timer);
    }

    if (customSec) {
      const timer = setTimeout(advanceSlide, Math.max(2, customSec) * 1000);
      return () => clearTimeout(timer);
    }

    return undefined;
  }, [activeSlide, activeSlides.length, config.intervalSeconds, safeIndex, advanceSlide]);

  // Listen for YouTube iframe postMessage "ended" event (playerState === 0)
  useEffect(() => {
    if (activeSlideType !== "youtube" || activeSlides.length <= 1) return;

    const onMessage = (event: MessageEvent) => {
      if (
        typeof event.origin === "string" &&
        !event.origin.includes("youtube.com") &&
        !event.origin.includes("youtube-nocookie.com")
      ) {
        return;
      }
      try {
        const data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
        if (
          (data?.event === "onStateChange" && data?.info === 0) ||
          (data?.event === "infoDelivery" && data?.info?.playerState === 0)
        ) {
          advanceSlide();
        }
      } catch {
        // Ignore unrelated postMessage frames
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [activeSlideType, activeSlides.length, advanceSlide]);

  // Preload image slides to avoid flicker
  useEffect(() => {
    activeSlides.forEach((s) => {
      if (getSlideType(s) === "image") {
        const img = new Image();
        img.src = s.url;
      }
    });
  }, [activeSlides]);

  // Wake-up & auto-hide cursor + fullscreen button
  const bumpControls = useCallback(() => {
    setShowControls(true);
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    hideTimerRef.current = setTimeout(() => {
      setShowControls(false);
    }, CONTROLS_HIDE_MS);
  }, []);

  useEffect(() => {
    bumpControls();
    return () => {
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    };
  }, [bumpControls]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore unsupported fullscreen APIs
    }
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "f" || e.key === "F") {
        toggleFullscreen();
      } else if (e.key === "ArrowRight" && activeSlides.length > 1) {
        setCurrentIndex((prev) => (prev + 1) % activeSlides.length);
        bumpControls();
      } else if (e.key === "ArrowLeft" && activeSlides.length > 1) {
        setCurrentIndex((prev) => (prev - 1 + activeSlides.length) % activeSlides.length);
        bumpControls();
      }
    };

    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [activeSlides.length, bumpControls, toggleFullscreen]);

  const fitClass = config.fitMode === "cover" ? "object-cover" : "object-contain";
  const hasTicker = Boolean(config.ticker?.enabled && config.ticker?.text?.trim());
  const tickerSpeed = Math.max(10, Math.min(90, config.ticker?.speedSeconds || 28));
  const clockData = formatClockIT(now);

  const qrPos: TvQrPosition = activeSlide?.qrPosition || "bottom-right";
  const hasQr = Boolean(activeSlide?.qrUrl?.trim());

  // Avoid overlap between Clock (default top-right) and QR Code
  const clockPositionClass =
    hasQr && qrPos === "top-right" ? "top-5 left-5" : "top-5 right-5";

  const qrPositionClass = (() => {
    const bottomOffset = hasTicker ? "bottom-16" : "bottom-6";
    switch (qrPos) {
      case "bottom-left":
        return `${bottomOffset} left-6`;
      case "top-right":
        return "top-6 right-6";
      case "top-left":
        return "top-6 left-6";
      case "bottom-right":
      default:
        return `${bottomOffset} right-6`;
    }
  })();

  const isSingle = activeSlides.length === 1;

  return (
    <div
      onMouseMove={bumpControls}
      onClick={bumpControls}
      onDoubleClick={toggleFullscreen}
      className={`fixed inset-0 w-screen h-screen bg-black overflow-hidden select-none flex items-center justify-center ${
        showControls ? "cursor-default" : "cursor-none"
      }`}
    >
      <style>{`
        @keyframes tvMarquee {
          0% { transform: translate3d(0, 0, 0); }
          100% { transform: translate3d(-50%, 0, 0); }
        }
      `}</style>

      {/* Active Content Layer */}
      {activeSlides.length > 0 ? (
        <div className="relative w-full h-full">
          {/* Keep images mounted for smooth crossfade */}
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
                  activeSlides.length > 1
                    ? "transition-opacity duration-700 ease-in-out"
                    : ""
                } ${isActive ? "opacity-100 z-10" : "opacity-0 z-0 pointer-events-none"}`}
              />
            );
          })}

          {/* Mount active MP4/WebM video */}
          {activeSlide && activeSlideType === "video" && (
            <video
              key={`${activeSlide.id}_${safeIndex}`}
              src={activeSlide.url}
              autoPlay
              muted
              playsInline
              loop={isSingle}
              onEnded={() => {
                if (!isSingle) advanceSlide();
              }}
              onError={() => {
                if (!isSingle) setTimeout(advanceSlide, 2000);
              }}
              className={`absolute inset-0 w-full h-full z-10 ${fitClass}`}
            />
          )}

          {/* Mount active YouTube video */}
          {activeSlide && activeSlideType === "youtube" && activeSlide.youtubeId && (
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
                  ytIframeRef.current?.contentWindow?.postMessage(
                    JSON.stringify({ event: "listening" }),
                    "*"
                  );
                } catch {
                  // Ignore cross-origin postMessage restrictions
                }
              }}
              className="absolute inset-0 w-full h-full z-10 border-0 pointer-events-none"
            />
          )}
        </div>
      ) : loaded ? (
        <div className="flex flex-col items-center justify-center text-center px-8 text-white/80 max-w-lg">
          <div className="w-16 h-16 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center mb-5">
            <Tv className="w-8 h-8 text-cyan-400" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Restart Fitness Club — Schermo TV
          </h1>
          <p className="text-sm text-white/60 mt-2 leading-relaxed">
            {config.slides.length > 0
              ? "Nessun contenuto attivo in questa fascia oraria o data. La schermata si aggiornerà automaticamente."
              : "Nessun contenuto caricato al momento. Vai su Impostazioni → Schermo Smart TV (16:9) nel Giornalone per pubblicare immagini o video."}
          </p>
        </div>
      ) : null}

      {/* Optional Clock Overlay */}
      {config.showClock && (
        <div
          className={`fixed ${clockPositionClass} z-20 px-4 py-2 rounded-2xl bg-black/60 border border-white/15 backdrop-blur-md text-white shadow-xl pointer-events-none flex items-baseline gap-2.5`}
        >
          <span className="text-2xl font-black tracking-tight tabular-nums leading-none">
            {clockData.time}
          </span>
          <span className="text-xs font-bold uppercase tracking-wider text-cyan-300">
            {clockData.day}
          </span>
        </div>
      )}

      {/* Optional QR Code Overlay for current slide */}
      {hasQr && activeSlide?.qrUrl && (
        <div className={`fixed ${qrPositionClass} z-20 pointer-events-none animate-in fade-in duration-300`}>
          <TvQrBadge url={activeSlide.qrUrl} label={activeSlide.qrLabel} size={120} />
        </div>
      )}

      {/* Optional Scrolling Ticker Bar */}
      {hasTicker && (() => {
        const cleanText = config.ticker.text.trim();
        // Repeat short notices so the ticker always fills the full 16:9 TV width seamlessly
        const repeats = Math.max(2, Math.min(8, Math.ceil(90 / Math.max(10, cleanText.length))));
        const items = Array.from({ length: repeats });
        return (
          <div className="fixed bottom-0 left-0 right-0 z-20 h-[52px] bg-slate-950/90 border-t border-cyan-500/50 backdrop-blur-md flex items-center overflow-hidden shadow-2xl pointer-events-none">
            <div className="shrink-0 h-full px-5 bg-gradient-to-r from-cyan-600 to-teal-500 text-white font-black text-xs uppercase tracking-widest flex items-center z-10 shadow-md">
              AVVISI
            </div>
            <div className="flex-1 overflow-hidden relative h-full flex items-center">
              <div
                className="flex w-max will-change-transform"
                style={{
                  animation: `tvMarquee ${tickerSpeed}s linear infinite`,
                }}
              >
                {[0, 1].map((half) => (
                  <div key={half} className="flex items-center shrink-0 min-w-[100vw] justify-around">
                    {items.map((_, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center text-white font-bold text-lg tracking-wide whitespace-nowrap px-8"
                      >
                        <span>{cleanText}</span>
                        <span className="text-cyan-400 font-black ml-14">•</span>
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Discreet auto-hiding Fullscreen & Slide Indicator Overlay */}
      <div
        className={`fixed ${hasTicker ? "bottom-16" : "bottom-5"} right-5 z-30 flex items-center gap-2 transition-opacity duration-300 ${
          showControls ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      >
        {activeSlides.length > 1 && (
          <div className="px-3 py-2 rounded-full bg-black/65 border border-white/15 text-white/90 text-xs font-bold backdrop-blur-md">
            {safeIndex + 1} / {activeSlides.length}
          </div>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleFullscreen();
          }}
          className="px-3.5 py-2 rounded-full bg-black/70 hover:bg-black/90 border border-white/20 text-white text-xs font-bold inline-flex items-center gap-2 backdrop-blur-md shadow-lg transition-all cursor-pointer"
          title={isFullscreen ? "Esci da schermo intero" : "Schermo intero"}
        >
          {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          <span>{isFullscreen ? "Esci" : "Schermo intero"}</span>
        </button>
      </div>
    </div>
  );
}
