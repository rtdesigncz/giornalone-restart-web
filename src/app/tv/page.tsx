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
  const [incomingIndex, setIncomingIndex] = useState<number | null>(null);
  const [showControls, setShowControls] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [now, setNow] = useState<Date>(() => new Date());
  const [scheduleTick, setScheduleTick] = useState(0);
  const [coldStartCurtain, setColdStartCurtain] = useState(false);
  const [viewportScale, setViewportScale] = useState<{ scale: number; left: number; top: number }>({
    scale: 1,
    left: 0,
    top: 0,
  });

  useEffect(() => {
    const updateScale = () => {
      const vw = window.innerWidth || 1920;
      const vh = window.innerHeight || 1080;
      const s = Math.min(vw / 1920, vh / 1080);
      const renderedW = 1920 * s;
      const renderedH = 1080 * s;
      setViewportScale({
        scale: s,
        left: Math.max(0, Math.round((vw - renderedW) / 2)),
        top: Math.max(0, Math.round((vh - renderedH) / 2)),
      });
    };
    updateScale();
    window.addEventListener("resize", updateScale);
    return () => window.removeEventListener("resize", updateScale);
  }, []);

  const lastSigRef = useRef<string>("");
  const buildIdRef = useRef<string>("");
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const incomingPromoteTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const coldStartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasBootedFirstSlideRef = useRef<boolean>(false);
  const nearEndTriggeredRef = useRef<boolean>(false);
  const tvIdRef = useRef<string>("");
  const ytIframeMapRef = useRef<Record<string, HTMLIFrameElement | null>>({});

  const activeSlides = useMemo(() => {
    void scheduleTick;
    const refNow = new Date();
    return (config.slides || []).filter((s) => isSlideActiveNow(s, refNow));
  }, [config.slides, scheduleTick]);

  const safeIndex = activeSlides.length > 0 ? currentIndex % activeSlides.length : 0;
  const activeSlide = activeSlides[safeIndex] || null;
  const activeSlideType = activeSlide ? getSlideType(activeSlide) : null;

  const incomingSlide =
    incomingIndex !== null && incomingIndex < activeSlides.length
      ? activeSlides[incomingIndex]
      : null;

  const fallbackCoverImageUrl = useMemo(() => {
    const firstImg = activeSlides.find((s) => getSlideType(s) === "image" && s.url);
    return firstImg?.url || null;
  }, [activeSlides]);

  // Promote the preloaded incoming deck cleanly (no iframe remount!)
  const promoteIncoming = useCallback((targetIdx: number) => {
    if (incomingPromoteTimerRef.current) {
      clearTimeout(incomingPromoteTimerRef.current);
      incomingPromoteTimerRef.current = null;
    }
    setCurrentIndex(targetIdx);
    setIncomingIndex(null);
  }, []);

  // Request advancing to the next slide (uses Dual-Deck A/B preload if next is YouTube with hideIntro)
  const requestAdvance = useCallback(() => {
    if (activeSlides.length <= 1) return;
    const nextIdx = (safeIndex + 1) % activeSlides.length;
    const nextSlide = activeSlides[nextIdx];

    if (nextSlide && getSlideType(nextSlide) === "youtube" && nextSlide.youtubeHideIntro) {
      setIncomingIndex((prev) => (prev === nextIdx ? prev : nextIdx));
    } else {
      setIncomingIndex(null);
      setCurrentIndex(nextIdx);
    }
  }, [activeSlides, safeIndex]);

  // Preload next YouTube slide ~5s BEFORE the current video ends so there is ZERO black screen between consecutive videos!
  const handleVideoNearEnd = useCallback(() => {
    if (nearEndTriggeredRef.current || activeSlides.length <= 1) return;
    const nextIdx = (safeIndex + 1) % activeSlides.length;
    const nextSlide = activeSlides[nextIdx];
    if (nextSlide && getSlideType(nextSlide) === "youtube" && nextSlide.youtubeHideIntro) {
      nearEndTriggeredRef.current = true;
      setIncomingIndex((prev) => (prev === nextIdx ? prev : nextIdx));
    }
  }, [activeSlides, safeIndex]);

  // When current video ends naturally: if incoming deck is already preloading, keep waiting briefly or promote if ready
  const handleVideoEnded = useCallback(() => {
    if (activeSlides.length <= 1) return;
    const nextIdx = (safeIndex + 1) % activeSlides.length;
    const nextSlide = activeSlides[nextIdx];
    if (nextSlide && getSlideType(nextSlide) === "youtube" && nextSlide.youtubeHideIntro) {
      if (incomingIndex !== nextIdx) {
        setIncomingIndex(nextIdx);
      }
      // Show clean cover instead of black screen only if video #1 ended before video #2 finished its 3.5s intro
      setColdStartCurtain(true);
    } else {
      setIncomingIndex(null);
      setCurrentIndex(nextIdx);
    }
  }, [activeSlides, safeIndex, incomingIndex]);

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

      if (data.buildId) {
        if (!buildIdRef.current) {
          buildIdRef.current = data.buildId;
        } else if (buildIdRef.current !== data.buildId) {
          // Guard against accidental reload loops during rolling deploys (max 1 reload per 60s)
          const nowMs = Date.now();
          let lastReload = 0;
          try {
            lastReload = Number(window.sessionStorage.getItem("gl_tv_last_build_reload") || "0");
          } catch {
            // ignore
          }
          if (nowMs - lastReload > 60_000) {
            try {
              window.sessionStorage.setItem("gl_tv_last_build_reload", String(nowMs));
            } catch {
              // ignore
            }
            window.location.reload();
            return;
          }
          buildIdRef.current = data.buildId;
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
          youtubeHideSeconds: s.youtubeHideSeconds,
        })),
      });

      if (sig !== lastSigRef.current) {
        lastSigRef.current = sig;
        setConfig(data);
        setIncomingIndex(null);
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

  // Reset per-slide near-end flag & hide any cover curtain whenever currentIndex changes cleanly
  useEffect(() => {
    nearEndTriggeredRef.current = false;

    // Cold-start curtain ONLY on the very first slide after page open if slide #0 is YouTube with hideIntro
    if (!hasBootedFirstSlideRef.current && activeSlide) {
      hasBootedFirstSlideRef.current = true;
      if (activeSlideType === "youtube" && activeSlide.youtubeHideIntro) {
        setColdStartCurtain(true);
        const hideMs = Math.round((activeSlide.youtubeHideSeconds ?? 3.5) * 1000);
        // Safety fallback if postMessage doesn't arrive on cold start
        const fb = setTimeout(() => setColdStartCurtain(false), hideMs + 2800);
        return () => clearTimeout(fb);
      }
    } else if (activeSlide) {
      // Newly promoted slide is already past its intro! Drop any cover immediately
      setColdStartCurtain(false);
    }

    return undefined;
  }, [safeIndex, activeSlide?.id, activeSlideType]);

  // Duration timer for active slide (supports early Dual-Deck preload when next slide is YouTube hideIntro!)
  useEffect(() => {
    if (activeSlides.length <= 1 || !activeSlide) return;

    const sType = getSlideType(activeSlide);
    const customSec =
      activeSlide.durationSeconds && activeSlide.durationSeconds > 0
        ? activeSlide.durationSeconds
        : null;

    const nextIdx = (safeIndex + 1) % activeSlides.length;
    const nextSlide = activeSlides[nextIdx];
    const nextNeedsPreload = Boolean(
      nextSlide && getSlideType(nextSlide) === "youtube" && nextSlide.youtubeHideIntro
    );
    const preloadLeadSec = nextNeedsPreload ? (nextSlide?.youtubeHideSeconds ?? 3.5) + 1.0 : 0;

    if (sType === "image") {
      const totalSec = Math.max(2, customSec ?? config.intervalSeconds ?? 10);
      // For images, keep showing the image while the next YouTube preloads behind it
      const waitSec = nextNeedsPreload
        ? Math.max(2, totalSec - preloadLeadSec)
        : totalSec;
      const timer = setTimeout(requestAdvance, waitSec * 1000);
      return () => clearTimeout(timer);
    }

    // Videos / YouTube with explicit custom duration
    if (customSec) {
      const waitSec = nextNeedsPreload
        ? Math.max(1.5, customSec - preloadLeadSec)
        : Math.max(2, customSec);
      const timer = setTimeout(requestAdvance, waitSec * 1000);
      return () => clearTimeout(timer);
    }

    return undefined;
  }, [activeSlide, activeSlides, config.intervalSeconds, safeIndex, requestAdvance]);

  // Safety fallback timer for incoming YouTube deck (guarantees promotion even if postMessage is blocked)
  useEffect(() => {
    if (incomingIndex === null || !incomingSlide) return;

    const hideMs = Math.round((incomingSlide.youtubeHideSeconds ?? 3.5) * 1000);
    const fallbackTimer = setTimeout(() => {
      promoteIncoming(incomingIndex);
    }, hideMs + 3200);

    return () => {
      clearTimeout(fallbackTimer);
      if (incomingPromoteTimerRef.current) {
        clearTimeout(incomingPromoteTimerRef.current);
        incomingPromoteTimerRef.current = null;
      }
    };
  }, [incomingIndex, incomingSlide?.id, incomingSlide?.youtubeHideSeconds, promoteIncoming]);

  // Unified YouTube postMessage listener distinguishing ACTIVE deck vs INCOMING deck via event.source!
  useEffect(() => {
    const activeIsYt = activeSlideType === "youtube" && Boolean(activeSlide);
    const incomingIsYt =
      incomingSlide !== null && getSlideType(incomingSlide) === "youtube";

    if (!activeIsYt && !incomingIsYt) return;

    let activeDuration = 0;

    const onMessage = (event: MessageEvent) => {
      if (
        typeof event.origin === "string" &&
        !event.origin.includes("youtube.com") &&
        !event.origin.includes("youtube-nocookie.com")
      ) {
        return;
      }

      let data: any;
      try {
        data = typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }

      const state =
        data?.event === "onStateChange"
          ? data?.info
          : data?.event === "infoDelivery"
            ? data?.info?.playerState
            : undefined;

      const activeWin = activeSlide
        ? ytIframeMapRef.current[activeSlide.id]?.contentWindow
        : null;
      const incomingWin = incomingSlide
        ? ytIframeMapRef.current[incomingSlide.id]?.contentWindow
        : null;

      // 1. Messages from INCOMING YouTube deck (preloading behind current slide)
      if (incomingSlide && incomingIndex !== null && incomingWin && event.source === incomingWin) {
        if (state === 1 && !incomingPromoteTimerRef.current) {
          const hideMs = Math.round((incomingSlide.youtubeHideSeconds ?? 3.5) * 1000);
          incomingPromoteTimerRef.current = setTimeout(() => {
            promoteIncoming(incomingIndex);
          }, hideMs);
        }
        return;
      }

      // 2. Messages from ACTIVE YouTube deck
      if (activeSlide && activeWin && event.source === activeWin) {
        // Cold-start curtain reveal for slide #0
        if (coldStartCurtain && state === 1 && !coldStartTimerRef.current) {
          const hideMs = Math.round((activeSlide.youtubeHideSeconds ?? 3.5) * 1000);
          coldStartTimerRef.current = setTimeout(() => {
            setColdStartCurtain(false);
            coldStartTimerRef.current = null;
          }, hideMs);
        }

        // Track duration & currentTime for smooth Dual-Deck preload & clean early cut before YouTube end-screen
        if (data?.event === "infoDelivery" && data?.info) {
          if (typeof data.info.duration === "number" && data.info.duration > 0) {
            activeDuration = data.info.duration;
          }
          if (
            activeSlides.length > 1 &&
            activeDuration > 7 &&
            typeof data.info.currentTime === "number" &&
            data.info.currentTime > 2
          ) {
            const remaining = activeDuration - data.info.currentTime;
            // Start preloading next YouTube ~5.5s before current video ends!
            if (remaining <= 5.5 && incomingIndex === null) {
              handleVideoNearEnd();
            }
            // Cut 1.2s before YouTube's end-screen recommendations appear
            if (activeSlide.youtubeHideIntro && remaining <= 1.2) {
              handleVideoEnded();
              return;
            }
          }
        }

        if (activeSlides.length > 1 && state === 0) {
          handleVideoEnded();
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      if (coldStartTimerRef.current) {
        clearTimeout(coldStartTimerRef.current);
        coldStartTimerRef.current = null;
      }
    };
  }, [
    activeSlide,
    activeSlideType,
    incomingSlide,
    incomingIndex,
    activeSlides.length,
    coldStartCurtain,
    promoteIncoming,
    handleVideoNearEnd,
    handleVideoEnded,
  ]);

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
        setIncomingIndex(null);
        setCurrentIndex((prev) => (prev + 1) % activeSlides.length);
        bumpControls();
      } else if (e.key === "ArrowLeft" && activeSlides.length > 1) {
        setIncomingIndex(null);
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
      {/* True 1920x1080 Virtual Stage scaled to fit any TV (720p / 1080p / 4K) -> 100% WYSIWYG with Editor Preview! */}
      <div
        style={{
          width: 1920,
          height: 1080,
          position: "absolute",
          left: viewportScale.left,
          top: viewportScale.top,
          transform:
            Math.abs(viewportScale.scale - 1) < 0.002
              ? undefined
              : `scale(${viewportScale.scale})`,
          transformOrigin: "top left",
        }}
      >
        <TvStageRenderer
          config={config}
          activeSlides={activeSlides}
          safeIndex={safeIndex}
          incomingIndex={incomingIndex}
          now={now}
          loaded={loaded}
          onAdvanceSlide={handleVideoEnded}
          onVideoNearEnd={handleVideoNearEnd}
          ytIframeMapRef={ytIframeMapRef}
          coldStartCurtain={coldStartCurtain}
          fallbackCoverImageUrl={fallbackCoverImageUrl}
        />
      </div>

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
