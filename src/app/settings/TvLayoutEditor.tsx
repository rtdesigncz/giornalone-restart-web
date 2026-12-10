"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Clock,
  Image as ImageIcon,
  Layout,
  Loader2,
  Maximize2,
  Megaphone,
  Palette,
  PanelBottom,
  PanelLeft,
  Plus,
  QrCode,
  Save,
  Sparkles,
  Trash2,
  Type,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  TV_BADGE_ICONS,
  TV_CLOCK_POSITIONS,
  TV_COLOR_PRESETS,
  TV_INTERVAL_PRESETS,
  TvBrandLogoConfig,
  TvClockPosition,
  TvColumnSlot,
  TvColumnSlotType,
  TvDisplayConfig,
  TvFitMode,
  TvFrameConfig,
  TvLayoutMode,
  TvSlotSize,
  TvTickerConfig,
  isSlideActiveNow,
} from "@/lib/tvDisplay";
import TvStageRenderer, { renderTickerIcon } from "@/components/tv/TvStageRenderer";

interface Props {
  config: TvDisplayConfig;
  savingSettings: boolean;
  onConfigUpdated: (next: TvDisplayConfig) => void;
  onSaveSettings: (payload: {
    intervalSeconds?: number;
    fitMode?: TvFitMode;
    showClock?: boolean;
    clockPosition?: TvClockPosition;
    brandLogo?: TvBrandLogoConfig;
    ticker?: TvTickerConfig;
    frame?: TvFrameConfig;
  }) => Promise<void>;
  onToast: (type: "success" | "error", text: string) => void;
}

function resolveImageMime(file: File): string | null {
  const t = (file.type || "").toLowerCase().trim();
  if (t === "image/jpg") return "image/jpeg";
  if (
    [
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/gif",
      "image/svg+xml",
      "image/avif",
    ].includes(t)
  ) {
    return t;
  }
  const ext = (file.name.split(".").pop() || "").toLowerCase();
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  if (ext === "svg") return "image/svg+xml";
  if (ext === "avif") return "image/avif";
  return null;
}

function makeNewSlot(type: TvColumnSlotType): TvColumnSlot {
  return {
    id: `slot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type,
    size: type === "image" ? "lg" : type === "clock" ? "sm" : "md",
    bgColor: null,
    textColor: null,
    title: type === "text" ? "" : "",
    subtitle: "",
    align: "center",
    imageUrl: null,
    imagePath: null,
    imagePaddingPx: 6,
    qrUrl: "",
    qrLabel: "",
    qrLayout: "horizontal",
    qrFollowActiveSlide: false,
  };
}

export default function TvLayoutEditor({
  config,
  savingSettings,
  onConfigUpdated,
  onSaveSettings,
  onToast,
}: Props) {
  const logoInputRef = useRef<HTMLInputElement>(null);
  const slotFileInputsRef = useRef<Record<string, HTMLInputElement | null>>({});

  // Persistent Brand Logo (independent section!)
  const [brandLogo, setBrandLogo] = useState<TvBrandLogoConfig>(config.brandLogo);
  const [savingLogo, setSavingLogo] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [removingLogo, setRemovingLogo] = useState(false);

  // Layout, Clock, Bar & Column Slots
  const [intervalInput, setIntervalInput] = useState<string>(String(config.intervalSeconds || 10));
  const [fitMode, setFitMode] = useState<TvFitMode>(config.fitMode || "contain");
  const [showClock, setShowClock] = useState<boolean>(Boolean(config.showClock));
  const [clockPosition, setClockPosition] = useState<TvClockPosition>(
    config.clockPosition || "top-right"
  );
  const [ticker, setTicker] = useState<TvTickerConfig>(config.ticker);
  const [frame, setFrame] = useState<TvFrameConfig>(config.frame);
  const [uploadingSlotId, setUploadingSlotId] = useState<string | null>(null);
  const [slotUploadError, setSlotUploadError] = useState<Record<string, string>>({});

  // Sync local state when server config updates
  const lastUpdatedRef = useRef<string>(config.updatedAt);
  React.useEffect(() => {
    if (config.updatedAt !== lastUpdatedRef.current) {
      lastUpdatedRef.current = config.updatedAt;
      setBrandLogo(config.brandLogo);
      setIntervalInput(String(config.intervalSeconds || 10));
      setFitMode(config.fitMode || "contain");
      setShowClock(Boolean(config.showClock));
      setClockPosition(config.clockPosition || "top-right");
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
      clockPosition,
      brandLogo,
      ticker: {
        ...ticker,
        enabled: frame.mode === "bar" || frame.mode === "l-frame",
      },
      frame,
    }),
    [config, intervalInput, fitMode, showClock, clockPosition, brandLogo, ticker, frame]
  );

  const previewSlides = useMemo(() => {
    const active = (config.slides || []).filter((s) => isSlideActiveNow(s));
    return active.length > 0 ? active : config.slides || [];
  }, [config.slides]);

  const isLogoDirty = useMemo(
    () => JSON.stringify(brandLogo) !== JSON.stringify(config.brandLogo),
    [brandLogo, config.brandLogo]
  );

  const isLayoutDirty = useMemo(() => {
    return (
      Number(intervalInput) !== config.intervalSeconds ||
      fitMode !== config.fitMode ||
      showClock !== config.showClock ||
      clockPosition !== config.clockPosition ||
      JSON.stringify(ticker) !== JSON.stringify(config.ticker) ||
      JSON.stringify(frame) !== JSON.stringify(config.frame)
    );
  }, [intervalInput, fitMode, showClock, clockPosition, ticker, frame, config]);

  // --- PERSISTENT BRAND LOGO ACTIONS ---
  const handleUploadBrandLogo = async (file: File) => {
    const isImage =
      ["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
      /\.(png|jpe?g|webp)$/i.test(file.name);
    if (!isImage) {
      onToast("error", "Usa un'immagine PNG (anche trasparente), JPG o WebP.");
      return;
    }

    setUploadingLogo(true);
    try {
      const signRes = await fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sign-asset",
          assetType: "logo",
          filename: file.name,
        }),
      });
      const signJson = await signRes.json();
      if (!signRes.ok) throw new Error(signJson?.error || "Errore preparazione upload logo");

      const putRes = await fetch(signJson.signedUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type || "image/png", "x-upsert": "true" },
        body: file,
      });
      if (!putRes.ok) throw new Error("Upload logo fallito");

      const setRes = await fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "set-asset",
          assetType: "logo",
          path: signJson.path,
        }),
      });
      const setJson = await setRes.json();
      if (!setRes.ok) throw new Error(setJson?.error || "Errore salvataggio logo");

      onConfigUpdated(setJson.config);
      setBrandLogo(setJson.config.brandLogo);
      onToast("success", "Logo salvato in modo permanente!");
    } catch (e: any) {
      onToast("error", e?.message || "Errore upload logo");
    } finally {
      setUploadingLogo(false);
      if (logoInputRef.current) logoInputRef.current.value = "";
    }
  };

  const handleRemoveBrandLogo = async () => {
    setRemovingLogo(true);
    try {
      const res = await fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "remove-asset", assetType: "logo" }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore rimozione logo");
      onConfigUpdated(json.config);
      setBrandLogo(json.config.brandLogo);
      onToast("success", "Logo rimosso.");
    } catch (e: any) {
      onToast("error", e?.message || "Errore rimozione logo");
    } finally {
      setRemovingLogo(false);
    }
  };

  const handleSaveBrandLogoSettings = async () => {
    setSavingLogo(true);
    try {
      await onSaveSettings({ brandLogo });
    } finally {
      setSavingLogo(false);
    }
  };

  // --- COLUMN SLOTS ACTIONS ---
  const addSlot = (type: TvColumnSlotType) => {
    setFrame((f) => ({
      ...f,
      slots: [...(f.slots || []), makeNewSlot(type)],
    }));
  };

  const updateSlot = (slotId: string, patch: Partial<TvColumnSlot>) => {
    setFrame((f) => ({
      ...f,
      slots: (f.slots || []).map((sl) => (sl.id === slotId ? { ...sl, ...patch } : sl)),
    }));
  };

  const moveSlot = (index: number, dir: -1 | 1) => {
    setFrame((f) => {
      const arr = [...(f.slots || [])];
      const target = index + dir;
      if (target < 0 || target >= arr.length) return f;
      const [moved] = arr.splice(index, 1);
      arr.splice(target, 0, moved);
      return { ...f, slots: arr };
    });
  };

  const removeSlot = (slotId: string) => {
    setFrame((f) => ({
      ...f,
      slots: (f.slots || []).filter((sl) => sl.id !== slotId),
    }));
  };

  const handleUploadSlotImage = async (slotId: string, file: File) => {
    const contentType = resolveImageMime(file);
    if (!contentType) {
      const msg = "Formato non supportato: usa PNG, JPG, WebP, GIF o SVG.";
      setSlotUploadError((prev) => ({ ...prev, [slotId]: msg }));
      onToast("error", msg);
      return;
    }

    setSlotUploadError((prev) => ({ ...prev, [slotId]: "" }));
    setUploadingSlotId(slotId);
    try {
      const signRes = await fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sign-asset",
          assetType: "slotImage",
          filename: file.name,
        }),
      });
      const signJson = await signRes.json();
      if (!signRes.ok) throw new Error(signJson?.error || "Errore preparazione upload");

      const putRes = await fetch(signJson.signedUrl, {
        method: "PUT",
        headers: { "Content-Type": contentType, "x-upsert": "true" },
        body: file,
      });
      if (!putRes.ok) {
        const errTxt = await putRes.text().catch(() => "");
        throw new Error(`Upload immagine fallito (${putRes.status})${errTxt ? `: ${errTxt}` : ""}`);
      }

      const nextFrame: TvFrameConfig = {
        ...frame,
        slots: (frame.slots || []).map((sl) =>
          sl.id === slotId
            ? {
                ...sl,
                type: "image",
                imageUrl: signJson.publicUrl,
                imagePath: signJson.path,
              }
            : sl
        ),
      };

      setFrame(nextFrame);

      // Persist immediately so the uploaded slot image is live right away
      await onSaveSettings({
        intervalSeconds: Math.max(2, Math.min(600, Math.round(Number(intervalInput) || 10))),
        fitMode,
        showClock,
        clockPosition,
        brandLogo,
        ticker: {
          ...ticker,
          enabled: nextFrame.mode === "bar" || nextFrame.mode === "l-frame",
        },
        frame: nextFrame,
      });
    } catch (e: any) {
      const msg = e?.message || "Errore upload immagine slot";
      setSlotUploadError((prev) => ({ ...prev, [slotId]: msg }));
      onToast("error", msg);
    } finally {
      setUploadingSlotId(null);
      const inp = slotFileInputsRef.current[slotId];
      if (inp) inp.value = "";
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
      clockPosition,
      brandLogo,
      ticker: nextTicker,
      frame,
    });
  };

  const setMode = (mode: TvLayoutMode) => {
    setFrame((p) => ({ ...p, mode }));
    setTicker((p) => ({ ...p, enabled: mode === "bar" || mode === "l-frame" }));
  };

  const slots = frame.slots || [];

  return (
    <div className="space-y-5">
      {/* SEPARATE PERSISTENT BRAND LOGO PANEL */}
      <div className="rounded-2xl border border-cyan-200/90 bg-gradient-to-r from-white to-cyan-50/40 p-5 shadow-2xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-500/10 text-cyan-700 border border-cyan-500/20">
              <Sparkles size={18} />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Logo del Club (salvato separatamente in modo permanente)
              </h3>
              <p className="text-xs text-slate-500">
                Lo imposti una volta sola (anche PNG trasparente) con il suo margine: appare <b>in alto</b> nella colonna della Cornice a &quot;L&quot; o a sinistra della striscia avvisi.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setBrandLogo((b) => ({ ...b, enabled: !b.enabled }))}
              className={cn(
                "px-3 py-1.5 rounded-xl border text-xs font-bold inline-flex items-center gap-2 cursor-pointer",
                brandLogo.enabled
                  ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                  : "bg-slate-100 border-slate-200 text-slate-500"
              )}
            >
              <span>{brandLogo.enabled ? "Logo VISIBILE" : "Logo nascosto"}</span>
              <span
                className={cn(
                  "w-7 h-4 rounded-full relative transition-colors inline-block",
                  brandLogo.enabled ? "bg-emerald-500" : "bg-slate-300"
                )}
              >
                <span
                  className={cn(
                    "w-3 h-3 rounded-full bg-white absolute top-0.5 transition-all",
                    brandLogo.enabled ? "left-[14px]" : "left-0.5"
                  )}
                />
              </span>
            </button>

            {isLogoDirty && (
              <button
                type="button"
                disabled={savingLogo}
                onClick={handleSaveBrandLogoSettings}
                className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                {savingLogo ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
                Salva Logo
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
          {/* Logo Preview & Upload */}
          <div className="lg:col-span-5 flex items-center gap-3">
            <div
              className="w-28 h-20 rounded-xl border border-slate-200 flex items-center justify-center shrink-0 overflow-hidden shadow-inner"
              style={{
                backgroundColor: frame.bgColor,
                padding: `${Math.round((brandLogo.marginPx ?? 14) * 0.45)}px`,
              }}
            >
              {brandLogo.url ? (
                <img
                  src={brandLogo.url}
                  alt="Logo salvato"
                  className="max-w-full max-h-full object-contain block"
                />
              ) : (
                <span
                  className="text-[10px] font-bold opacity-65 text-center"
                  style={{ color: frame.textColor }}
                >
                  Nessun logo
                </span>
              )}
            </div>

            <div className="space-y-1.5">
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleUploadBrandLogo(f);
                }}
              />
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={uploadingLogo}
                  onClick={() => logoInputRef.current?.click()}
                  className="px-3 py-1.5 rounded-lg bg-brand hover:bg-brand-ink text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                >
                  {uploadingLogo ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Upload size={13} />
                  )}
                  {brandLogo.url ? "Sostituisci Logo" : "Carica Logo PNG/JPG"}
                </button>
                {brandLogo.url && (
                  <button
                    type="button"
                    disabled={removingLogo}
                    onClick={handleRemoveBrandLogo}
                    className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-600 cursor-pointer"
                    title="Elimina logo"
                  >
                    {removingLogo ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Trash2 size={13} />
                    )}
                  </button>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Resta salvato anche se cambi layout o slot.
              </p>
            </div>
          </div>

          {/* Logo Margin & Height Sliders */}
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4 bg-white/80 rounded-xl border border-slate-200/80 p-3.5">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-bold text-slate-700">Margine intorno al logo</label>
                <span className="font-mono font-bold text-brand bg-cyan-50 px-1.5 py-0.5 rounded">
                  {brandLogo.marginPx} px
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={48}
                step={2}
                value={brandLogo.marginPx}
                onChange={(e) =>
                  setBrandLogo((b) => ({ ...b, marginPx: Number(e.target.value) }))
                }
                className="w-full accent-[#21b5ba] cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>0 px (pieno)</span>
                <span>24 px</span>
                <span>48 px (ampio)</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <label className="font-bold text-slate-700">Altezza area logo in colonna</label>
                <span className="font-mono font-bold text-brand bg-cyan-50 px-1.5 py-0.5 rounded">
                  {brandLogo.heightPercent}%
                </span>
              </div>
              <input
                type="range"
                min={8}
                max={28}
                step={1}
                value={brandLogo.heightPercent}
                onChange={(e) =>
                  setBrandLogo((b) => ({ ...b, heightPercent: Number(e.target.value) }))
                }
                className="w-full accent-[#21b5ba] cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>Compatto (8%)</span>
                <span>Medio (16%)</span>
                <span>Grande (28%)</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* MAIN LAYOUT + SLOTS + PREVIEW STUDIO */}
      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5 space-y-5">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-white border border-slate-200 text-brand shadow-2xs">
              <Layout size={18} />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900">
                Layout Schermo TV, Striscia Avvisi &amp; Colonna a Slot Variabili
              </h3>
              <p className="text-xs text-slate-500">
                Personalizza dove mettere l&apos;orologio, lo stile della striscia e gli slot modulari della colonna.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={savingSettings || (!isLayoutDirty && !isLogoDirty)}
            onClick={handleSaveAll}
            className={cn(
              "px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition-all shrink-0",
              isLayoutDirty || isLogoDirty
                ? "bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer shadow-emerald-600/20"
                : "bg-slate-200 text-slate-400 cursor-not-allowed"
            )}
          >
            {savingSettings ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            {isLayoutDirty || isLogoDirty ? "Salva modifiche TV" : "Tutto salvato"}
          </button>
        </div>

        {/* 2-Column Editor + Live Preview */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* LEFT: CONTROLS (7 cols) */}
          <div className="xl:col-span-7 space-y-4">
            {/* 1. Layout Mode + Playback + Flexible Clock */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
              <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider block">
                1. Layout, Orologio &amp; Riproduzione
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
                      desc: "Barra alto/basso (non copre)",
                      icon: PanelBottom,
                    },
                    {
                      id: "l-frame" as TvLayoutMode,
                      title: 'Cornice a "L"',
                      desc: "Logo in alto + Slot + Barra",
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
                        <Icon size={15} className={active ? "text-brand" : "text-slate-400"} />
                        <span
                          className={cn(
                            "text-xs font-extrabold",
                            active ? "text-slate-900" : "text-slate-700"
                          )}
                        >
                          {opt.title}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500 leading-tight">{opt.desc}</span>
                    </button>
                  );
                })}
              </div>

              {/* Interval + Fit + Clock Position */}
              <div className="pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div className="space-y-1.5">
                  <span className="text-[11px] font-bold text-slate-500 uppercase flex items-center gap-1">
                    <Clock size={12} className="text-brand" /> Intervallo slide &amp; Proporzioni
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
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
                    <div className="inline-flex rounded-lg bg-slate-100 p-0.5 border border-slate-200 ml-1">
                      <button
                        type="button"
                        onClick={() => setFitMode("contain")}
                        className={cn(
                          "px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer",
                          fitMode === "contain" ? "bg-slate-800 text-white" : "text-slate-600"
                        )}
                      >
                        Intera
                      </button>
                      <button
                        type="button"
                        onClick={() => setFitMode("cover")}
                        className={cn(
                          "px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer",
                          fitMode === "cover" ? "bg-slate-800 text-white" : "text-slate-600"
                        )}
                      >
                        Riempi
                      </button>
                    </div>
                  </div>
                </div>

                {/* Flexible Clock Toggle + Position */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-slate-500 uppercase flex items-center gap-1">
                      <Clock size={12} className="text-brand" /> Orologio &amp; Posizione
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowClock((v) => !v)}
                      className={cn(
                        "px-2.5 py-0.5 rounded-full border text-[10px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer",
                        showClock
                          ? "bg-emerald-100 border-emerald-300 text-emerald-800"
                          : "bg-slate-100 border-slate-200 text-slate-500"
                      )}
                    >
                      <span>{showClock ? "ATTIVO" : "SPENTO"}</span>
                    </button>
                  </div>

                  {showClock ? (
                    <select
                      value={clockPosition}
                      onChange={(e) => setClockPosition(e.target.value as TvClockPosition)}
                      className="w-full px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-200 bg-slate-50 focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                    >
                      {TV_CLOCK_POSITIONS.map((pos) => (
                        <option key={pos.value} value={pos.value}>
                          Mostra: {pos.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="text-[11px] text-slate-400">
                      Attiva l&apos;orologio per scegliere dove posizionarlo (angoli, barra o slot colonna).
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* 2. Bar / Ticker Customization */}
            {(frame.mode === "bar" || frame.mode === "l-frame") && (
              <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Megaphone size={14} className="text-brand" />
                    2. Personalizza Striscia / Fascia Testo
                  </label>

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
                    <span className="text-[10px] font-bold text-slate-500 uppercase">
                      Posizione fascia
                    </span>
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

                {/* Text & Subtitle */}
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

                  {/* Font Size Slider + Quick Presets */}
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2">
                      <span className="text-[10px] font-extrabold text-slate-600 uppercase">
                        Dimensione testo:
                      </span>
                      <span className="font-mono font-bold text-xs text-brand bg-cyan-50 px-1.5 py-0.5 rounded border border-cyan-200">
                        {ticker.fontSizePx || 32} px
                      </span>
                    </div>

                    <div className="flex items-center gap-2 flex-1 min-w-[160px] max-w-[260px]">
                      <input
                        type="range"
                        min={18}
                        max={72}
                        step={2}
                        value={ticker.fontSizePx || 32}
                        onChange={(e) =>
                          setTicker((t) => ({ ...t, fontSizePx: Number(e.target.value) }))
                        }
                        className="w-full accent-[#21b5ba] cursor-pointer"
                      />
                    </div>

                    <div className="inline-flex rounded-lg bg-white p-0.5 border border-slate-200 text-[10px] font-bold gap-0.5">
                      {[
                        { label: "S", px: 22 },
                        { label: "M", px: 32 },
                        { label: "L", px: 44 },
                        { label: "XL", px: 58 },
                      ].map((sz) => (
                        <button
                          key={sz.px}
                          type="button"
                          onClick={() => setTicker((t) => ({ ...t, fontSizePx: sz.px }))}
                          className={cn(
                            "px-2 py-0.5 rounded cursor-pointer",
                            (ticker.fontSizePx || 32) === sz.px
                              ? "bg-slate-800 text-white"
                              : "text-slate-500 hover:text-slate-900"
                          )}
                        >
                          {sz.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Badge (Custom Text + Icon) */}
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-extrabold text-slate-700 uppercase">
                      Etichetta / Icona iniziale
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
                            Testo etichetta (vuoto = solo icona)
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
                      <span className="text-[11px] font-mono text-slate-600">
                        {ticker.textColor}
                      </span>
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
                        <span className="text-[11px] font-mono text-slate-600">
                          {frame.bgColor}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 3. L-FRAME COLUMN BUILDER WITH VARIABLE SLOTS */}
            {frame.mode === "l-frame" && (
              <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <PanelLeft size={14} className="text-brand" />
                    3. Colonna Laterale &amp; Slot Personalizzabili ({slots.length})
                  </label>
                </div>

                {/* Column geometry & base colors */}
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
                    <span className="text-[10px] font-bold text-slate-500 uppercase">
                      Sfondo colonna
                    </span>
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
                    <span className="text-[10px] font-bold text-slate-500 uppercase">
                      Testo colonna
                    </span>
                    <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
                      <input
                        type="color"
                        value={frame.textColor}
                        onChange={(e) => setFrame((f) => ({ ...f, textColor: e.target.value }))}
                        className="w-6 h-5 rounded cursor-pointer border-0 bg-transparent"
                      />
                      <span className="text-[10px] font-mono text-slate-600">
                        {frame.textColor}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Add Slot Buttons */}
                <div className="p-3 rounded-xl bg-cyan-50/50 border border-cyan-200/80 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-cyan-950">
                    Aggiungi uno slot sotto al logo:
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => addSlot("text")}
                      className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-cyan-50 border border-cyan-200 text-xs font-bold text-slate-800 inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                    >
                      <Plus size={12} className="text-brand" />
                      <Type size={12} /> Testo
                    </button>
                    <button
                      type="button"
                      onClick={() => addSlot("image")}
                      className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-cyan-50 border border-cyan-200 text-xs font-bold text-slate-800 inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                    >
                      <Plus size={12} className="text-brand" />
                      <ImageIcon size={12} /> Immagine
                    </button>
                    <button
                      type="button"
                      onClick={() => addSlot("qr")}
                      className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-cyan-50 border border-cyan-200 text-xs font-bold text-slate-800 inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                    >
                      <Plus size={12} className="text-brand" />
                      <QrCode size={12} /> QR Code
                    </button>
                    <button
                      type="button"
                      onClick={() => addSlot("clock")}
                      className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-cyan-50 border border-cyan-200 text-xs font-bold text-slate-800 inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                    >
                      <Plus size={12} className="text-brand" />
                      <Clock size={12} /> Orologio
                    </button>
                  </div>
                </div>

                {/* Slots List */}
                {slots.length === 0 ? (
                  <div className="py-6 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-400">
                    Nessuno slot aggiunto. Clicca uno dei pulsanti qui sopra per dividere la colonna in slot personalizzabili!
                  </div>
                ) : (
                  <div className="space-y-3">
                    {slots.map((slot, idx) => (
                      <div
                        key={slot.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2.5"
                      >
                        {/* Slot Toolbar */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 rounded-md bg-slate-800 text-white text-[10px] font-extrabold">
                              Slot #{idx + 1}
                            </span>

                            {/* Switch Slot Type on the fly */}
                            <div className="inline-flex rounded-lg bg-white p-0.5 border border-slate-200 text-[11px] font-bold">
                              {(
                                [
                                  { id: "text", label: "Testo" },
                                  { id: "image", label: "Immagine" },
                                  { id: "qr", label: "QR" },
                                  { id: "clock", label: "Orologio" },
                                ] as const
                              ).map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  onClick={() => updateSlot(slot.id, { type: t.id })}
                                  className={cn(
                                    "px-2 py-0.5 rounded-md cursor-pointer",
                                    slot.type === t.id
                                      ? "bg-brand text-white"
                                      : "text-slate-500 hover:text-slate-800"
                                  )}
                                >
                                  {t.label}
                                </button>
                              ))}
                            </div>

                            {/* Slot Vertical Weight S / M / L */}
                            <div className="inline-flex items-center rounded-lg bg-white p-0.5 border border-slate-200 text-[10px] font-bold">
                              <span className="px-1.5 text-slate-400">Altezza:</span>
                              {(["sm", "md", "lg"] as TvSlotSize[]).map((sz) => (
                                <button
                                  key={sz}
                                  type="button"
                                  onClick={() => updateSlot(slot.id, { size: sz })}
                                  className={cn(
                                    "px-1.5 py-0.5 rounded uppercase cursor-pointer",
                                    slot.size === sz
                                      ? "bg-slate-800 text-white"
                                      : "text-slate-500 hover:text-slate-800"
                                  )}
                                >
                                  {sz === "sm" ? "S" : sz === "md" ? "M" : "L"}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => moveSlot(idx, -1)}
                              className="p-1 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                              title="Sposta su"
                            >
                              <ArrowUp size={12} />
                            </button>
                            <button
                              type="button"
                              disabled={idx === slots.length - 1}
                              onClick={() => moveSlot(idx, 1)}
                              className="p-1 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                              title="Sposta giù"
                            >
                              <ArrowDown size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeSlot(slot.id)}
                              className="p-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-600 hover:bg-rose-100 cursor-pointer"
                              title="Rimuovi slot"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>

                        {/* Slot Specific Fields */}
                        {slot.type === "text" && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={slot.title || ""}
                              onChange={(e) => updateSlot(slot.id, { title: e.target.value })}
                              placeholder="Titolo slot (es. WI-FI GRATIS)"
                              className="px-3 py-1.5 text-xs font-bold rounded-lg border border-slate-200 bg-white"
                            />
                            <input
                              type="text"
                              value={slot.subtitle || ""}
                              onChange={(e) => updateSlot(slot.id, { subtitle: e.target.value })}
                              placeholder="Testo / Sottotitolo (es. Rete: RestartClub)"
                              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                            />
                          </div>
                        )}

                        {slot.type === "image" && (
                          <div className="space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-2.5">
                                <div
                                  className="w-16 h-12 rounded-lg border border-slate-200 flex items-center justify-center p-1 overflow-hidden shrink-0"
                                  style={{ backgroundColor: slot.bgColor || frame.bgColor }}
                                >
                                  {slot.imageUrl ? (
                                    <img
                                      src={slot.imageUrl}
                                      alt="Anteprima slot"
                                      className="max-w-full max-h-full object-contain"
                                    />
                                  ) : (
                                    <ImageIcon size={16} className="opacity-40" />
                                  )}
                                </div>

                                <label
                                  className={cn(
                                    "px-3 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 inline-flex items-center gap-1.5 cursor-pointer select-none",
                                    uploadingSlotId === slot.id && "opacity-60 pointer-events-none"
                                  )}
                                >
                                  <input
                                    ref={(el) => {
                                      slotFileInputsRef.current[slot.id] = el;
                                    }}
                                    type="file"
                                    accept="image/*"
                                    className="hidden"
                                    disabled={uploadingSlotId === slot.id}
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f) handleUploadSlotImage(slot.id, f);
                                    }}
                                  />
                                  {uploadingSlotId === slot.id ? (
                                    <Loader2 size={12} className="animate-spin" />
                                  ) : (
                                    <Upload size={12} />
                                  )}
                                  <span>
                                    {uploadingSlotId === slot.id
                                      ? "Caricamento..."
                                      : slot.imageUrl
                                        ? "Cambia immagine"
                                        : "Carica PNG/JPG"}
                                  </span>
                                </label>
                              </div>

                              <div className="flex items-center gap-2 text-[11px]">
                                <span className="text-slate-500 font-semibold">Margine:</span>
                                <input
                                  type="range"
                                  min={0}
                                  max={32}
                                  step={2}
                                  value={slot.imagePaddingPx ?? 6}
                                  onChange={(e) =>
                                    updateSlot(slot.id, { imagePaddingPx: Number(e.target.value) })
                                  }
                                  className="w-20 accent-[#21b5ba] cursor-pointer"
                                />
                                <span className="font-mono text-slate-600 w-7">
                                  {slot.imagePaddingPx ?? 6}px
                                </span>
                              </div>
                            </div>

                            {slotUploadError[slot.id] && (
                              <p className="text-[11px] font-bold text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                                {slotUploadError[slot.id]}
                              </p>
                            )}
                          </div>
                        )}

                        {slot.type === "qr" && (
                          <div className="space-y-2">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="url"
                                value={slot.qrUrl || ""}
                                onChange={(e) => updateSlot(slot.id, { qrUrl: e.target.value })}
                                placeholder="Link QR Code (es. https://wa.me/39...)"
                                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                              />
                              <input
                                type="text"
                                maxLength={60}
                                value={slot.qrLabel || ""}
                                onChange={(e) => updateSlot(slot.id, { qrLabel: e.target.value })}
                                placeholder="Testo a fianco o sotto al QR"
                                className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                              />
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="inline-flex items-center rounded-lg bg-white p-0.5 border border-slate-200 text-[10px] font-bold">
                                <span className="px-1.5 text-slate-400">Stile QR:</span>
                                <button
                                  type="button"
                                  onClick={() => updateSlot(slot.id, { qrLayout: "horizontal" })}
                                  className={cn(
                                    "px-2 py-0.5 rounded cursor-pointer",
                                    slot.qrLayout !== "vertical"
                                      ? "bg-slate-800 text-white"
                                      : "text-slate-500 hover:text-slate-800"
                                  )}
                                >
                                  Affiancato
                                </button>
                                <button
                                  type="button"
                                  onClick={() => updateSlot(slot.id, { qrLayout: "vertical" })}
                                  className={cn(
                                    "px-2 py-0.5 rounded cursor-pointer",
                                    slot.qrLayout === "vertical"
                                      ? "bg-slate-800 text-white"
                                      : "text-slate-500 hover:text-slate-800"
                                  )}
                                >
                                  Centrato
                                </button>
                              </div>

                              <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(slot.qrFollowActiveSlide)}
                                  onChange={(e) =>
                                    updateSlot(slot.id, { qrFollowActiveSlide: e.target.checked })
                                  }
                                  className="rounded text-brand"
                                />
                                <span>Usa QR della slide attiva</span>
                              </label>
                            </div>
                          </div>
                        )}

                        {slot.type === "clock" && (
                          <p className="text-[11px] text-slate-500">
                            Questo slot mostra in tempo reale l&apos;<b>orologio e la data</b> della palestra.
                          </p>
                        )}

                        {/* Optional per-slot card background color */}
                        <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-200/70 text-[10px]">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-slate-500 uppercase">Sfondo box:</span>
                            <button
                              type="button"
                              onClick={() =>
                                updateSlot(slot.id, {
                                  bgColor: slot.bgColor ? null : "#ffffff20",
                                })
                              }
                              className={cn(
                                "px-2 py-0.5 rounded border font-bold cursor-pointer",
                                !slot.bgColor
                                  ? "bg-slate-800 text-white border-slate-800"
                                  : "bg-white text-slate-600 border-slate-200"
                              )}
                            >
                              Trasparente
                            </button>
                            <input
                              type="color"
                              value={
                                slot.bgColor && /^#[0-9a-fA-F]{6}$/.test(slot.bgColor)
                                  ? slot.bgColor
                                  : "#1e293b"
                              }
                              onChange={(e) => updateSlot(slot.id, { bgColor: e.target.value })}
                              title="Scegli colore sfondo per questo slot"
                              className="w-6 h-5 rounded cursor-pointer border border-slate-200 bg-white"
                            />
                          </div>

                          {(slot.type === "text" || slot.type === "clock" || slot.type === "qr") && (
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-slate-500 uppercase">Colore testo:</span>
                              <input
                                type="color"
                                value={slot.textColor || frame.textColor}
                                onChange={(e) => updateSlot(slot.id, { textColor: e.target.value })}
                                className="w-6 h-5 rounded cursor-pointer border border-slate-200 bg-white"
                              />
                              {slot.textColor && (
                                <button
                                  type="button"
                                  onClick={() => updateSlot(slot.id, { textColor: null })}
                                  className="text-rose-600 font-bold hover:underline cursor-pointer"
                                >
                                  Reset
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* RIGHT: LIVE 16:9 TV PREVIEW (5 cols) */}
          <div className="xl:col-span-5 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold text-slate-700 uppercase tracking-wider">
                Anteprima Live TV (16:9)
              </span>
              <span className="text-[11px] font-semibold text-slate-400">
                {frame.mode === "l-frame"
                  ? `Media ${100 - frame.sizePercent}% × ${100 - frame.sizePercent}% (16:9 esatto)`
                  : frame.mode === "bar"
                    ? "Immagine 100% visibile"
                    : "Schermo intero 100%"}
              </span>
            </div>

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

            <div className="flex items-center justify-between gap-2 pt-1">
              <p className="text-[11px] text-slate-500">
                {isLayoutDirty || isLogoDirty
                  ? "Modifiche non ancora salvate"
                  : "TV sincronizzate automaticamente ogni 20s"}
              </p>
              {(isLayoutDirty || isLogoDirty) && (
                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={handleSaveAll}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer shrink-0"
                >
                  {savingSettings ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <Save size={13} />
                  )}
                  Salva modifiche TV
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
