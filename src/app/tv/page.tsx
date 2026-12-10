"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import {
  DEFAULT_TV_CONFIG,
  TvDisplayConfig,
  getSlideType,
  isSlideActiveNow,
} from "@/lib/tvDisplay";
import TvStageRenderer from "@/components/tv/TvStageRenderer";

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

export default function TvDisplayPage() {
  const [config, setConfig] = useState<TvDisplayConfig>(DEFAULT_TV_CONFIG);
  const [loaded, setLoaded] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [showControls, setShowControls] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [now, setNow] = useState<Date>(() => new Date());
  const [scheduleTick, setScheduleTick] = useState(0);
  const [ytRevealed, setYtRevealed] = useState(true);
  const [prevImageUrl, setPrevImageUrl] = useState<string | null>(null);

  const lastSigRef = useRef<string>("");
  const buildIdRef = useRef<string>("");
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ytRevealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ytAdvancedEarlyRef = useRef<boolean>(false);
  const tvIdRef = useRef<string>("");
  const ytIframeRef = useRef<HTMLIFrameElement | null>(null);

  const activeSlides = useMemo(() => {
    void scheduleTick;
    const refNow = new Date();
    return (config.slides || []).filter((s) => isSlideActiveNow(s, refNow));
  }, [config.slides, scheduleTick]);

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
        clockPosition: data.clockPosition,
        brandLogo: data.brandLogo,
        ticker: data.ticker,
        frame: data.frame,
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
          youtubeHideIntro: s.youtubeHideIntro,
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

  useEffect(() => {
    fetchConfig();
    const timer = setInterval(fetchConfig, POLL_MS);
    return () => clearInterval(timer);
  }, [fetchConfig]);

  useEffect(() => {
    const t = setInterval(() => setScheduleTick((x) => x + 1), SCHEDULE_CHECK_MS);
    return () => clearInterval(t);
  }, []);

  const hasAnyClock =
    Boolean(config.showClock) ||
    (config.frame?.slots || []).some((sl) => sl.type === "clock");

  useEffect(() => {
    if (!hasAnyClock) return;
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, [hasAnyClock]);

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

  // Remember the last displayed image slide to keep it smoothly visible during YouTube intro curtain
  useEffect(() => {
    if (activeSlide && activeSlideType === "image" && activeSlide.url) {
      setPrevImageUrl(activeSlide.url);
    }
  }, [activeSlide, activeSlideType]);

  // Manage per-slide YouTube intro curtain (optional: hides YouTube's initial ~3.4s controls/title)
  useEffect(() => {
    ytAdvancedEarlyRef.current = false;
    if (ytRevealTimerRef.current) {
      clearTimeout(ytRevealTimerRef.current);
      ytRevealTimerRef.current = null;
    }

    const shouldHide = Boolean(
      activeSlide && activeSlideType === "youtube" && activeSlide.youtubeHideIntro
    );

    if (!shouldHide) {
      setYtRevealed(true);
      return;
    }

    setYtRevealed(false);
    // Safety fallback if a TV browser doesn't emit YouTube postMessage events
    const fallbackTimer = setTimeout(() => {
      setYtRevealed(true);
    }, 5500);

    return () => {
      clearTimeout(fallbackTimer);
      if (ytRevealTimerRef.current) {
        clearTimeout(ytRevealTimerRef.current);
        ytRevealTimerRef.current = null;
      }
    };
  }, [activeSlide?.id, activeSlide?.youtubeHideIntro, activeSlideType, safeIndex]);

  useEffect(() => {
    if (activeSlideType !== "youtube") return;

    const shouldHideIntro = Boolean(activeSlide?.youtubeHideIntro);
    let lastDuration = 0;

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
        const state =
          data?.event === "onStateChange"
            ? data?.info
            : data?.event === "infoDelivery"
              ? data?.info?.playerState
              : undefined;

        // Reveal video ~3.4s after it actually starts PLAYING (when YouTube's title/controls fade out)
        if (shouldHideIntro && state === 1 && !ytRevealTimerRef.current) {
          ytRevealTimerRef.current = setTimeout(() => {
            setYtRevealed(true);
          }, 3400);
        }

        // Track duration/currentTime to advance 1.2s before end (avoids YouTube end-screen recommendations)
        if (data?.event === "infoDelivery" && data?.info) {
          if (typeof data.info.duration === "number" && data.info.duration > 0) {
            lastDuration = data.info.duration;
          }
          if (
            shouldHideIntro &&
            activeSlides.length > 1 &&
            !ytAdvancedEarlyRef.current &&
            lastDuration > 6 &&
            typeof data.info.currentTime === "number" &&
            data.info.currentTime > 2 &&
            lastDuration - data.info.currentTime <= 1.2
          ) {
            ytAdvancedEarlyRef.current = true;
            advanceSlide();
            return;
          }
        }

        if (activeSlides.length > 1 && state === 0 && !ytAdvancedEarlyRef.current) {
          ytAdvancedEarlyRef.current = true;
          advanceSlide();
        }
      } catch {
        // Ignore unrelated postMessage frames
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [activeSlide?.id, activeSlide?.youtubeHideIntro, activeSlideType, activeSlides.length, advanceSlide]);

  useEffect(() => {
    activeSlides.forEach((s) => {
      if (getSlideType(s) === "image") {
        const img = new Image();
        img.src = s.url;
      }
    });
  }, [activeSlides]);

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

  return (
    <div
      onMouseMove={bumpControls}
      onClick={bumpControls}
      onDoubleClick={toggleFullscreen}
      className={`fixed inset-0 w-screen h-screen bg-black overflow-hidden select-none ${
        showControls ? "cursor-default" : "cursor-none"
      }`}
    >
      <TvStageRenderer
        config={config}
        activeSlides={activeSlides}
        safeIndex={safeIndex}
        now={now}
        loaded={loaded}
        onAdvanceSlide={advanceSlide}
        ytIframeRef={ytIframeRef}
        ytRevealed={ytRevealed}
        prevImageUrl={prevImageUrl}
      />

      {/* Discreet auto-hiding Fullscreen & Slide Indicator Overlay */}
      <div
        className={`fixed bottom-5 right-5 z-40 flex items-center gap-2 transition-opacity duration-300 ${
          showControls ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      >
        {activeSlides.length > 1 && (
          <div className="px-3 py-2 rounded-full bg-black/70 border border-white/15 text-white/90 text-xs font-bold backdrop-blur-md">
            {safeIndex + 1} / {activeSlides.length}
          </div>
        )}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleFullscreen();
          }}
          className="px-3.5 py-2 rounded-full bg-black/75 hover:bg-black/95 border border-white/20 text-white text-xs font-bold inline-flex items-center gap-2 backdrop-blur-md shadow-lg transition-all cursor-pointer"
          title={isFullscreen ? "Esci da schermo intero" : "Schermo intero"}
        >
          {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          <span>{isFullscreen ? "Esci" : "Schermo intero"}</span>
        </button>
      </div>
    </div>
  );
}
