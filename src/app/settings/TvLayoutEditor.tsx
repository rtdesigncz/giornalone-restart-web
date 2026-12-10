"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  Clock,
  Image as ImageIcon,
  Layout,
  Loader2,
  Maximize2,
  Megaphone,
  Palette,
  PanelBottom,
  PanelLeft,
  QrCode,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  TV_BADGE_ICONS,
  TV_COLOR_PRESETS,
  TV_INTERVAL_PRESETS,
  TvDisplayConfig,
  TvFitMode,
  TvFrameConfig,
  TvLayoutMode,
  TvTickerConfig,
  isSlideActiveNow,
} from "@/lib/tvDisplay";
import TvStageRenderer, { renderTickerIcon } from "@/components/tv/TvStageRenderer";

interface Props {
  config: TvDisplayConfig;
  savingSettings: boolean;
  onConfigUpdated: (next: TvDisplayConfig) => void;
  onSaveSettings: (payload: {
    intervalSeconds: number;
    fitMode: TvFitMode;
    showClock: boolean;
    ticker: TvTickerConfig;
    frame: TvFrameConfig;
  }) => Promise<void>;
  onToast: (type: "success" | "error", text: string) => void;
}

export default function TvLayoutEditor({
  config,
  savingSettings,
  onConfigUpdated,
  onSaveSettings,
  onToast,
}: Props) {
  const logoInputRef = useRef<HTMLInputElement>(null);
  const sideImgInputRef = useRef<HTMLInputElement>(null);

  const [intervalInput, setIntervalInput] = useState<string>(String(config.intervalSeconds || 10));
  const [fitMode, setFitMode] = useState<TvFitMode>(config.fitMode || "contain");
  const [showClock, setShowClock] = useState<boolean>(Boolean(config.showClock));
  const [ticker, setTicker] = useState<TvTickerConfig>(config.ticker);
  const [frame, setFrame] = useState<TvFrameConfig>(config.frame);

  const [uploadingAsset, setUploadingAsset] = useState<"logo" | "sideImage" | null>(null);
  const [removingAsset, setRemovingAsset] = useState<"logo" | "sideImage" | null>(null);

  // Sync local draft when server config changes (e.g. initial load or after asset upload)
  const lastUpdatedRef = useRef<string>(config.updatedAt);
  React.useEffect(() => {
    if (config.updatedAt !== lastUpdatedRef.current) {
      lastUpdatedRef.current = config.updatedAt;
      setIntervalInput(String(config.intervalSeconds || 10));
      setFitMode(config.fitMode || "contain");
      setShowClock(Boolean(config.showClock));
      setTicker(config.ticker);
      setFrame(config.frame);
    }
  }, [config]);

  const previewConfig: TvDisplayConfig = useMemo(
    () => ({
      ...config,
      intervalSeconds: Math.max(2, Math.min(600, Math.round(Number(intervalInput) || 10))),
      fitMode,
      showClock,
      ticker: {
        ...ticker,
        enabled: frame.mode === "bar" || frame.mode === "l-frame",
      },
      frame,
    }),
    [config, intervalInput, fitMode, showClock, ticker, frame]
  );

  const previewSlides = useMemo(() => {
    const active = (config.slides || []).filter((s) => isSlideActiveNow(s));
    return active.length > 0 ? active : config.slides || [];
  }, [config.slides]);

  const isDirty = useMemo(() => {
    return (
      Number(intervalInput) !== config.intervalSeconds ||
      fitMode !== config.fitMode ||
      showClock !== config.showClock ||
      JSON.stringify(ticker) !== JSON.stringify(config.ticker) ||
      JSON.stringify(frame) !== JSON.stringify(config.frame)
    );
  }, [intervalInput, fitMode, showClock, ticker, frame, config]);

  const handleUploadAsset = async (assetType: "logo" | "sideImage", file: File) => {
    const isImage =
      ["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      /\.(png|jpe?g|webp)$/i.test(file.name);
    if (!isImage) {
      onToast("error", "Usa un'immagine PNG (anche trasparente), JPG o WebP.");
      return;
    }

    setUploadingAsset(assetType);
    try {
      const signRes = await fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sign-asset",
          assetType,
          filename: file.name,
        }),
      });
      const signJson = await signRes.json();
      if (!signRes.ok) throw new Error(signJson?.error || "Errore preparazione upload");

      const putRes = await fetch(signJson.signedUrl, {
        method: "PUT",
        headers: {
          "Content-Type": file.type || "image/png",
          "x-upsert": "true",
        },
        body: file,
      });
      if (!putRes.ok) throw new Error("Upload immagine cornice fallito");

      const setRes = await fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set-asset",
          assetType,
          path: signJson.path,
        }),
      });
      const setJson = await setRes.json();
      if (!setRes.ok) throw new Error(setJson?.error || "Errore salvataggio immagine cornice");

      onConfigUpdated(setJson.config);
      setFrame((prev) => ({
        ...prev,
        logoUrl: setJson.config.frame.logoUrl,
        logoPath: setJson.config.frame.logoPath,
        sideImageUrl: setJson.config.frame.sideImageUrl,
        sideImagePath: setJson.config.frame.sideImagePath,
      }));
      onToast(
        "success",
        assetType === "logo" ? "Logo caricato!" : "Immagine laterale caricata!"
      );
    } catch (e: any) {
      onToast("error", e?.message || "Errore upload immagine");
    } finally {
      setUploadingAsset(null);
      if (logoInputRef.current) logoInputRef.current.value = "";
      if (sideImgInputRef.current) sideImgInputRef.current.value = "";
    }
  };

  const handleRemoveAsset = async (assetType: "logo" | "sideImage") => {
    setRemovingAsset(assetType);
    try {
      const res = await fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remove-asset", assetType }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore rimozione");
      onConfigUpdated(json.config);
      setFrame((prev) => ({
        ...prev,
        logoUrl: json.config.frame.logoUrl,
        logoPath: json.config.frame.logoPath,
        sideImageUrl: json.config.frame.sideImageUrl,
        sideImagePath: json.config.frame.sideImagePath,
      }));
      onToast("success", assetType === "logo" ? "Logo rimosso." : "Immagine laterale rimossa.");
    } catch (e: any) {
      onToast("error", e?.message || "Errore rimozione immagine");
    } finally {
      setRemovingAsset(null);
    }
  };

  const applyColorPreset = (preset: (typeof TV_COLOR_PRESETS)[number]) => {
    setFrame((p) => ({ ...p, bgColor: preset.frameBg, textColor: preset.frameText }));
    setTicker((p) => ({
      ...p,
      bgColor: preset.barBg,
      textColor: preset.barText,
      badgeBgColor: preset.badgeBg,
      badgeTextColor: preset.badgeText,
    }));
  };

  const handleSaveAll = async () => {
    const nextTicker: TvTickerConfig = {
      ...ticker,
      enabled: frame.mode === "bar" || frame.mode === "l-frame",
    };
    await onSaveSettings({
      intervalSeconds: Math.max(2, Math.min(600, Math.round(Number(intervalInput) || 10))),
      fitMode,
      showClock,
      ticker: nextTicker,
      frame,
    });
  };

  const setMode = (mode: TvLayoutMode) => {
    setFrame((p) => ({ ...p, mode }));
    setTicker((p) => ({ ...p, enabled: mode === "bar" || mode === "l-frame" }));
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 space-y-5">
      {/* Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-white border border-slate-200 text-brand shadow-2xs">
            <Layout size={18} />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">
              Layout Schermo TV, Striscia Avvisi &amp; Cornice a &quot;L&quot;
            </h3>
            <p className="text-xs text-slate-500">
              L&apos;immagine o il video principale mantiene sempre le proporzioni 16:9 e non viene mai coperto.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={savingSettings || !isDirty}
          onClick={handleSaveAll}
          className={cn(
            "px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition-all shrink-0",
            isDirty
              ? "bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer shadow-emerald-600/20"
              : "bg-slate-200 text-slate-400 cursor-not-allowed"
          )}
        >
          {savingSettings ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          {isDirty ? "Salva modifiche TV" : "Tutto salvato"}
        </button>
      </div>

      {/* Main 2-column Editor + Live 16:9 Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* LEFT: CONTROLS (7 cols) */}
        <div className="xl:col-span-7 space-y-4">
          {/* 1. Layout Mode Selector */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider block">
              1. Scegli il Layout dello Schermo
            </label>
            <div className="grid grid-cols-3 gap-2.5">
              {(
                [
                  {
                    id: "fullscreen" as TvLayoutMode,
                    title: "Schermo Intero",
                    desc: "Solo immagini / video 100%",
                    icon: Maximize2,
                  },
                  {
                    id: "bar" as TvLayoutMode,
                    title: "Striscia Avvisi",
                    desc: "Barra in alto o basso (non copre)",
                    icon: PanelBottom,
                  },
                  {
                    id: "l-frame" as TvLayoutMode,
                    title: 'Cornice a "L"',
                    desc: "Colonna + Logo + Barra (16:9 esatto)",
                    icon: PanelLeft,
                  },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = frame.mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setMode(opt.id)}
                    className={cn(
                      "p-3 rounded-xl border-2 text-left transition-all cursor-pointer flex flex-col gap-1",
                      active
                        ? "border-brand bg-cyan-50/60 ring-2 ring-brand/15"
                        : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                    )}
                  >
                    <div className="flex items-center gap-1.5">
                      <Icon
                        size={15}
                        className={active ? "text-brand" : "text-slate-400"}
                      />
                      <span
                        className={cn(
                          "text-xs font-extrabold",
                          active ? "text-slate-900" : "text-slate-700"
                        )}
                      >
                        {opt.title}
                      </span>
                    </div>
                    <span className="text-[11px] text-slate-500 leading-tight">
                      {opt.desc}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Playback Basics: Interval + Fit + Clock */}
            <div className="pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-slate-500 uppercase flex items-center gap-1">
                  <Clock size={12} className="text-brand" /> Intervallo slide
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {TV_INTERVAL_PRESETS.map((sec) => (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => setIntervalInput(String(sec))}
                      className={cn(
                        "px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer",
                        Number(intervalInput) === sec
                          ? "bg-brand text-white border-brand"
                          : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                      )}
                    >
                      {sec}s
                    </button>
                  ))}
                  <input
                    type="number"
                    min={2}
                    max={600}
                    value={intervalInput}
                    onChange={(e) => setIntervalInput(e.target.value)}
                    className="w-14 px-1.5 py-1 text-[11px] font-bold text-center rounded-lg border border-slate-200 bg-white"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-slate-500 uppercase flex items-center gap-1">
                  <Maximize2 size={12} className="text-brand" /> Proporzioni media
                </span>
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200 gap-0.5">
                  <button
                    type="button"
                    onClick={() => setFitMode("contain")}
                    className={cn(
                      "px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer",
                      fitMode === "contain"
                        ? "bg-slate-800 text-white"
                        : "text-slate-600 hover:text-slate-900"
                    )}
                  >
                    Intera
                  </button>
                  <button
                    type="button"
                    onClick={() => setFitMode("cover")}
                    className={cn(
                      "px-2 py-1 rounded-md text-[11px] font-bold cursor-pointer",
                      fitMode === "cover"
                        ? "bg-slate-800 text-white"
                        : "text-slate-600 hover:text-slate-900"
                    )}
                  >
                    Riempi
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px] font-bold text-slate-500 uppercase flex items-center gap-1">
                  <Clock size={12} className="text-brand" /> Orologio e data
                </span>
                <button
                  type="button"
                  onClick={() => setShowClock((v) => !v)}
                  className={cn(
                    "px-3 py-1 rounded-lg border text-[11px] font-bold inline-flex items-center gap-2 cursor-pointer",
                    showClock
                      ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                      : "bg-slate-50 border-slate-200 text-slate-600"
                  )}
                >
                  <span>{showClock ? "ATTIVO" : "SPENTO"}</span>
                  <span
                    className={cn(
                      "w-7 h-4 rounded-full relative transition-colors inline-block",
                      showClock ? "bg-emerald-500" : "bg-slate-300"
                    )}
                  >
                    <span
                      className={cn(
                        "w-3 h-3 rounded-full bg-white absolute top-0.5 transition-all",
                        showClock ? "left-[14px]" : "left-0.5"
                      )}
                    />
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* 2. Bar / Ticker Customization (visible when mode is "bar" or "l-frame") */}
          {(frame.mode === "bar" || frame.mode === "l-frame") && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                  <Megaphone size={14} className="text-brand" />
                  2. Personalizza Striscia / Fascia Testo
                </label>

                {/* Color Presets */}
                <div className="flex flex-wrap items-center gap-1">
                  <Palette size={12} className="text-slate-400 mr-0.5" />
                  {TV_COLOR_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => applyColorPreset(p)}
                      title={`Preset colori: ${p.name}`}
                      className="px-2 py-0.5 rounded-full border border-slate-200 text-[10px] font-bold hover:scale-105 transition-transform cursor-pointer flex items-center gap-1 bg-white"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-black/15"
                        style={{ backgroundColor: p.frameBg }}
                      />
                      <span className="text-slate-700">{p.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Position + Mode + Speed */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <span className="text-[10px] font-bold text-slate-500 uppercase">Posizione fascia</span>
                  <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                    {(["bottom", "top"] as const).map((pos) => (
                      <button
                        key={pos}
                        type="button"
                        onClick={() => {
                          setFrame((f) => ({ ...f, barPosition: pos }));
                          setTicker((t) => ({ ...t, position: pos }));
                        }}
                        className={cn(
                          "py-1.5 rounded-md text-[11px] font-bold cursor-pointer",
                          frame.barPosition === pos
                            ? "bg-slate-800 text-white"
                            : "text-slate-600 hover:text-slate-900"
                        )}
                      >
                        {pos === "bottom" ? "In basso" : "In alto"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-[10px] font-bold text-slate-500 uppercase">Stile testo</span>
                  <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                    <button
                      type="button"
                      onClick={() => setTicker((t) => ({ ...t, mode: "marquee" }))}
                      className={cn(
                        "py-1.5 rounded-md text-[11px] font-bold cursor-pointer",
                        ticker.mode !== "static"
                          ? "bg-slate-800 text-white"
                          : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      Scorrevole
                    </button>
                    <button
                      type="button"
                      onClick={() => setTicker((t) => ({ ...t, mode: "static" }))}
                      className={cn(
                        "py-1.5 rounded-md text-[11px] font-bold cursor-pointer",
                        ticker.mode === "static"
                          ? "bg-slate-800 text-white"
                          : "text-slate-600 hover:text-slate-900"
                      )}
                    >
                      Fisso
                    </button>
                  </div>
                </div>

                {ticker.mode !== "static" && (
                  <div className="space-y-1">
                    <span className="text-[10px] font-bold text-slate-500 uppercase">Velocità</span>
                    <div className="grid grid-cols-3 rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                      {[
                        { label: "Lento", sec: 42 },
                        { label: "Medio", sec: 28 },
                        { label: "Veloce", sec: 18 },
                      ].map((sp) => (
                        <button
                          key={sp.sec}
                          type="button"
                          onClick={() => setTicker((t) => ({ ...t, speedSeconds: sp.sec }))}
                          className={cn(
                            "py-1.5 rounded-md text-[11px] font-bold cursor-pointer",
                            ticker.speedSeconds === sp.sec
                              ? "bg-slate-800 text-white"
                              : "text-slate-600 hover:text-slate-900"
                          )}
                        >
                          {sp.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Text & optional Subtitle */}
              <div className="space-y-2">
                <input
                  type="text"
                  value={ticker.text}
                  onChange={(e) => setTicker((t) => ({ ...t, text: e.target.value }))}
                  placeholder={
                    ticker.mode === "static"
                      ? "Titolo grande (es. RESTART FITNESS CLUB — PROMO NATALE)"
                      : "Testo scorrevole (es. INFO AL DESK  •  Prossime visite mediche il 18/12)"
                  }
                  className="w-full px-3.5 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                />
                {ticker.mode === "static" && (
                  <input
                    type="text"
                    value={ticker.subtitle}
                    onChange={(e) => setTicker((t) => ({ ...t, subtitle: e.target.value }))}
                    placeholder="Sottotitolo opzionale (es. Chiedi informazioni in reception)"
                    className="w-full px-3.5 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                  />
                )}
              </div>

              {/* Badge (Custom Text + Icon + Hide toggle) */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-extrabold text-slate-700 uppercase">
                    Etichetta / Icona iniziale (al posto di &quot;AVVISI&quot;)
                  </span>
                  <button
                    type="button"
                    onClick={() => setTicker((t) => ({ ...t, showBadge: !t.showBadge }))}
                    className={cn(
                      "px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border cursor-pointer",
                      ticker.showBadge
                        ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                        : "bg-white text-slate-500 border-slate-200"
                    )}
                  >
                    {ticker.showBadge ? "Visibile" : "Nascosta"}
                  </button>
                </div>

                {ticker.showBadge && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">
                          Testo etichetta (lascia vuoto per solo icona)
                        </label>
                        <input
                          type="text"
                          maxLength={24}
                          value={ticker.badgeText}
                          onChange={(e) =>
                            setTicker((t) => ({ ...t, badgeText: e.target.value }))
                          }
                          placeholder="Es. INFO, PROMO, RESTART..."
                          className="w-full px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-200 bg-white"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">
                            Sfondo badge
                          </label>
                          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1">
                            <input
                              type="color"
                              value={ticker.badgeBgColor}
                              onChange={(e) =>
                                setTicker((t) => ({ ...t, badgeBgColor: e.target.value }))
                              }
                              className="w-6 h-5 rounded cursor-pointer border-0 bg-transparent"
                            />
                            <span className="text-[10px] font-mono text-slate-600">
                              {ticker.badgeBgColor}
                            </span>
                          </div>
                        </div>
                        <div>
                          <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">
                            Testo badge
                          </label>
                          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg px-2 py-1">
                            <input
                              type="color"
                              value={ticker.badgeTextColor}
                              onChange={(e) =>
                                setTicker((t) => ({ ...t, badgeTextColor: e.target.value }))
                              }
                              className="w-6 h-5 rounded cursor-pointer border-0 bg-transparent"
                            />
                            <span className="text-[10px] font-mono text-slate-600">
                              {ticker.badgeTextColor}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Icon Picker */}
                    <div>
                      <span className="text-[10px] font-bold text-slate-500 uppercase block mb-1">
                        Icona
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {TV_BADGE_ICONS.map((ic) => {
                          const active = ticker.badgeIcon === ic.value;
                          return (
                            <button
                              key={ic.value}
                              type="button"
                              onClick={() =>
                                setTicker((t) => ({ ...t, badgeIcon: ic.value }))
                              }
                              title={ic.label}
                              className={cn(
                                "px-2.5 py-1.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-all",
                                active
                                  ? "bg-brand text-white border-brand shadow-xs"
                                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-100"
                              )}
                            >
                              {renderTickerIcon(ic.value, 13)}
                              {ic.value === "none" && <span>Nessuna</span>}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Bar Colors */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">
                    Sfondo striscia
                  </label>
                  <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                    <input
                      type="color"
                      value={ticker.bgColor}
                      onChange={(e) => setTicker((t) => ({ ...t, bgColor: e.target.value }))}
                      className="w-6 h-5 rounded cursor-pointer border-0 bg-transparent"
                    />
                    <span className="text-[11px] font-mono text-slate-600">{ticker.bgColor}</span>
                  </div>
                </div>
                <div>
                  <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">
                    Colore testo striscia
                  </label>
                  <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                    <input
                      type="color"
                      value={ticker.textColor}
                      onChange={(e) => setTicker((t) => ({ ...t, textColor: e.target.value }))}
                      className="w-6 h-5 rounded cursor-pointer border-0 bg-transparent"
                    />
                    <span className="text-[11px] font-mono text-slate-600">{ticker.textColor}</span>
                  </div>
                </div>
                {frame.mode === "bar" && (
                  <div>
                    <label className="text-[10px] font-bold text-slate-500 uppercase block mb-1">
                      Sfondo cornice lati
                    </label>
                    <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                      <input
                        type="color"
                        value={frame.bgColor}
                        onChange={(e) => setFrame((f) => ({ ...f, bgColor: e.target.value }))}
                        className="w-6 h-5 rounded cursor-pointer border-0 bg-transparent"
                      />
                      <span className="text-[11px] font-mono text-slate-600">{frame.bgColor}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 3. Logo PNG + L-Frame Side Column Editor */}
          {(frame.mode === "bar" || frame.mode === "l-frame") && (
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
              <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <ImageIcon size={14} className="text-brand" />
                {frame.mode === "l-frame"
                  ? '3. Cornice a "L": Logo, Colonna Laterale & Contenuti'
                  : "3. Logo personalizzato sulla barra (opzionale, anche PNG)"}
              </label>

              {/* Editable Logo Uploader (PNG supported!) */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div
                    className="w-20 h-14 rounded-xl border border-slate-200 flex items-center justify-center p-1.5 shrink-0 overflow-hidden"
                    style={{
                      backgroundColor: frame.bgColor,
                    }}
                  >
                    {frame.logoUrl ? (
                      <img
                        src={frame.logoUrl}
                        alt="Logo"
                        className="max-w-full max-h-full object-contain"
                      />
                    ) : (
                      <span className="text-[10px] font-bold opacity-60 text-center" style={{ color: frame.textColor }}>
                        Nessun logo
                      </span>
                    )}
                  </div>
                  <div>
                    <p className="text-xs font-bold text-slate-800">
                      Spazio Logo (anche PNG trasparente)
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {frame.mode === "l-frame"
                        ? 'Appare nell\'angolo della "L" — sostituibile quando vuoi.'
                        : "Appare a sinistra della striscia avvisi."}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleUploadAsset("logo", f);
                    }}
                  />
                  <button
                    type="button"
                    disabled={uploadingAsset === "logo"}
                    onClick={() => logoInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {uploadingAsset === "logo" ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Upload size={13} />
                    )}
                    {frame.logoUrl ? "Cambia" : "Carica PNG/JPG"}
                  </button>
                  {frame.logoUrl && (
                    <button
                      type="button"
                      disabled={removingAsset === "logo"}
                      onClick={() => handleRemoveAsset("logo")}
                      className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 cursor-pointer"
                      title="Rimuovi logo"
                    >
                      {removingAsset === "logo" ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Trash2 size={13} />
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* L-Frame Extra Options */}
              {frame.mode === "l-frame" && (
                <>
                  {/* Side position, thickness, frame colors */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div className="space-y-1">
                      <span className="text-[10px] font-bold text-slate-500 uppercase">Colonna</span>
                      <div className="grid grid-cols-2 rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                        {(["left", "right"] as const).map((side) => (
                          <button
                            key={side}
                            type="button"
                            onClick={() => setFrame((f) => ({ ...f, sidePosition: side }))}
                            className={cn(
                              "py-1 rounded-md text-[11px] font-bold cursor-pointer",
                              frame.sidePosition === side
                                ? "bg-slate-800 text-white"
                                : "text-slate-600"
                            )}
                          >
                            {side === "left" ? "Sinistra" : "Destra"}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[10px] font-bold text-slate-500 uppercase">Spessore</span>
                      <div className="grid grid-cols-3 rounded-lg bg-slate-100 p-0.5 border border-slate-200">
                        {[
                          { label: "S", val: 18 },
                          { label: "M", val: 22 },
                          { label: "L", val: 26 },
                        ].map((sz) => (
                          <button
                            key={sz.val}
                            type="button"
                            onClick={() => setFrame((f) => ({ ...f, sizePercent: sz.val }))}
                            className={cn(
                              "py-1 rounded-md text-[11px] font-bold cursor-pointer",
                              frame.sizePercent === sz.val
                                ? "bg-slate-800 text-white"
                                : "text-slate-600"
                            )}
                          >
                            {sz.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[10px] font-bold text-slate-500 uppercase">Sfondo cornice</span>
                      <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
                        <input
                          type="color"
                          value={frame.bgColor}
                          onChange={(e) => setFrame((f) => ({ ...f, bgColor: e.target.value }))}
                          className="w-6 h-5 rounded cursor-pointer border-0 bg-transparent"
                        />
                        <span className="text-[10px] font-mono text-slate-600">{frame.bgColor}</span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <span className="text-[10px] font-bold text-slate-500 uppercase">Testo colonna</span>
                      <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
                        <input
                          type="color"
                          value={frame.textColor}
                          onChange={(e) => setFrame((f) => ({ ...f, textColor: e.target.value }))}
                          className="w-6 h-5 rounded cursor-pointer border-0 bg-transparent"
                        />
                        <span className="text-[10px] font-mono text-slate-600">{frame.textColor}</span>
                      </div>
                    </div>
                  </div>

                  {/* Optional Vertical Side Image (PNG/JPG) */}
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div
                        className="w-14 h-16 rounded-xl border border-slate-200 flex items-center justify-center p-1 shrink-0 overflow-hidden"
                        style={{ backgroundColor: frame.bgColor }}
                      >
                        {frame.sideImageUrl ? (
                          <img
                            src={frame.sideImageUrl}
                            alt="Immagine laterale"
                            className="max-w-full max-h-full object-contain"
                          />
                        ) : (
                          <span className="text-[9px] font-bold opacity-60 text-center" style={{ color: frame.textColor }}>
                            Vuoto
                          </span>
                        )}
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-800">
                          Immagine Colonna Laterale (opzionale, anche PNG)
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Grafica verticale, sponsor, promo o testimonial fisso nella colonna laterale.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        ref={sideImgInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadAsset("sideImage", f);
                        }}
                      />
                      <button
                        type="button"
                        disabled={uploadingAsset === "sideImage"}
                        onClick={() => sideImgInputRef.current?.click()}
                        className="px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        {uploadingAsset === "sideImage" ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Upload size={13} />
                        )}
                        {frame.sideImageUrl ? "Cambia" : "Carica PNG/JPG"}
                      </button>
                      {frame.sideImageUrl && (
                        <button
                          type="button"
                          disabled={removingAsset === "sideImage"}
                          onClick={() => handleRemoveAsset("sideImage")}
                          className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 cursor-pointer"
                          title="Rimuovi immagine laterale"
                        >
                          {removingAsset === "sideImage" ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Trash2 size={13} />
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Optional Side Text & Side QR Code */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={frame.sideTitle}
                      onChange={(e) => setFrame((f) => ({ ...f, sideTitle: e.target.value }))}
                      placeholder="Titolo colonna laterale (opzionale)"
                      className="px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-white"
                    />
                    <input
                      type="text"
                      value={frame.sideSubtitle}
                      onChange={(e) => setFrame((f) => ({ ...f, sideSubtitle: e.target.value }))}
                      placeholder="Sottotitolo colonna (es. Wi-Fi, orari...)"
                      className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="relative">
                      <QrCode
                        size={13}
                        className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                      />
                      <input
                        type="url"
                        value={frame.sideQrUrl}
                        onChange={(e) => setFrame((f) => ({ ...f, sideQrUrl: e.target.value }))}
                        placeholder="QR Code fisso in cornice: incolla link..."
                        className="w-full pl-8 pr-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                      />
                    </div>
                    <input
                      type="text"
                      maxLength={40}
                      value={frame.sideQrLabel}
                      onChange={(e) => setFrame((f) => ({ ...f, sideQrLabel: e.target.value }))}
                      placeholder="Scritta sotto il QR (es. Scansiona per info)"
                      className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                    />
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* RIGHT: LIVE 16:9 TV PREVIEW (5 cols) */}
        <div className="xl:col-span-5 space-y-2.5 xl:sticky xl:top-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-slate-700 uppercase tracking-wider">
              Anteprima Live TV (16:9)
            </span>
            <span className="text-[11px] font-semibold text-slate-400">
              {frame.mode === "l-frame"
                ? `Media ${100 - frame.sizePercent}% × ${100 - frame.sizePercent}% (16:9 esatto)`
                : frame.mode === "bar"
                  ? "Immagine 100% visibile (non coperta)"
                  : "Schermo intero 100%"}
            </span>
          </div>

          {/* TV Bezel */}
          <div className="rounded-2xl bg-slate-900 p-2.5 shadow-xl border border-slate-800">
            <div className="relative w-full aspect-video rounded-lg overflow-hidden bg-black">
              <TvStageRenderer
                config={previewConfig}
                activeSlides={previewSlides}
                safeIndex={0}
                now={new Date()}
                loaded={true}
                isPreview={true}
              />
            </div>
            <div className="mt-2 flex items-center justify-center">
              <div className="w-8 h-1 rounded-full bg-slate-700" />
            </div>
          </div>

          <p className="text-[11px] text-slate-500 text-center">
            {isDirty
              ? 'Hai modifiche non ancora pubblicate: clicca "Salva modifiche TV" per inviarle alle Smart TV.'
              : "Le Smart TV si aggiornano automaticamente entro 20 secondi dal salvataggio."}
          </p>
        </div>
      </div>
    </div>
  );
}
