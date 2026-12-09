"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, Tv } from "lucide-react";
import { DEFAULT_TV_CONFIG, TvDisplayConfig } from "@/lib/tvDisplay";

const POLL_MS = 20_000; // Check every 20s for new slides / settings
const CONTROLS_HIDE_MS = 3_000;

export default function TvDisplayPage() {
  const [config, setConfig] = useState<TvDisplayConfig>(DEFAULT_TV_CONFIG);
  const [loaded, setLoaded] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [showControls, setShowControls] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const lastSigRef = useRef<string>("");
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchConfig = useCallback(async () => {
    try {
      const res = await fetch(`/api/tv-display?t=${Date.now()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data: TvDisplayConfig = await res.json();

      const sig = JSON.stringify({
        updatedAt: data.updatedAt || "",
        intervalSeconds: data.intervalSeconds,
        fitMode: data.fitMode,
        slides: (data.slides || []).map((s) => s.id),
      });

      if (sig !== lastSigRef.current) {
        lastSigRef.current = sig;
        setConfig(data);
        setCurrentIndex((prev) => {
          if (!data.slides || data.slides.length === 0) return 0;
          return prev >= data.slides.length ? 0 : prev;
        });
      }
    } catch {
      // Ignore transient network hiccups on Smart TVs; keep showing current slides
    } finally {
      setLoaded(true);
    }
  }, []);

  // Initial load + periodic auto-sync
  useEffect(() => {
    fetchConfig();
    const timer = setInterval(fetchConfig, POLL_MS);
    return () => clearInterval(timer);
  }, [fetchConfig]);

  // Slideshow rotation (only when 2+ images are present)
  useEffect(() => {
    const count = config.slides.length;
    if (count <= 1) {
      setCurrentIndex(0);
      return;
    }

    const ms = Math.max(2, config.intervalSeconds || 10) * 1000;
    const timer = setInterval(() => {
      setCurrentIndex((prev) => (prev + 1) % count);
    }, ms);

    return () => clearInterval(timer);
  }, [config.slides.length, config.intervalSeconds]);

  // Preload slide images to avoid flicker on Smart TVs
  useEffect(() => {
    config.slides.forEach((s) => {
      const img = new Image();
      img.src = s.url;
    });
  }, [config.slides]);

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

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "f" || e.key === "F") {
        toggleFullscreen();
      } else if (e.key === "ArrowRight" && config.slides.length > 1) {
        setCurrentIndex((prev) => (prev + 1) % config.slides.length);
        bumpControls();
      } else if (e.key === "ArrowLeft" && config.slides.length > 1) {
        setCurrentIndex((prev) => (prev - 1 + config.slides.length) % config.slides.length);
        bumpControls();
      }
    };

    document.addEventListener("fullscreenchange", onFsChange);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("fullscreenchange", onFsChange);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [config.slides.length, bumpControls]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Some TV browsers ignore requestFullscreen API; harmless fallback
    }
  };

  const slides = config.slides;
  const fitClass = config.fitMode === "cover" ? "object-cover" : "object-contain";

  return (
    <div
      onMouseMove={bumpControls}
      onClick={bumpControls}
      onDoubleClick={toggleFullscreen}
      className={`fixed inset-0 w-screen h-screen bg-black overflow-hidden select-none flex items-center justify-center ${
        showControls ? "cursor-default" : "cursor-none"
      }`}
    >
      {/* Slides Layer */}
      {slides.length > 0 ? (
        <div className="relative w-full h-full">
          {slides.map((slide, idx) => {
            const isActive = idx === currentIndex;
            return (
              <img
                key={slide.id}
                src={slide.url}
                alt={slide.name}
                draggable={false}
                className={`absolute inset-0 w-full h-full ${fitClass} ${
                  slides.length > 1
                    ? "transition-opacity duration-700 ease-in-out"
                    : ""
                } ${isActive ? "opacity-100 z-10" : "opacity-0 z-0 pointer-events-none"}`}
              />
            );
          })}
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
            Nessuna immagine caricata al momento. Vai su <b>Impostazioni → Schermo Smart TV (16:9)</b> nel Giornalone per pubblicare una o più immagini: questa schermata si aggiornerà in automatico.
          </p>
        </div>
      ) : null}

      {/* Discreet auto-hiding Fullscreen & Slide Indicator Overlay */}
      <div
        className={`fixed bottom-5 right-5 z-30 flex items-center gap-2 transition-opacity duration-300 ${
          showControls ? "opacity-100" : "opacity-0 pointer-events-none"
        }`}
      >
        {slides.length > 1 && (
          <div className="px-3 py-2 rounded-full bg-black/65 border border-white/15 text-white/90 text-xs font-bold backdrop-blur-md">
            {currentIndex + 1} / {slides.length}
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
