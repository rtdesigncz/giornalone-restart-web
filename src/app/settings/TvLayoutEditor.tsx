// src/app/settings/TvLayoutEditor.tsx
"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bookmark,
  BookmarkPlus,
  Check,
  Clock,
  Columns2,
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
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Unlink2,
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
  TvLayoutTemplate,
  TvTickerConfig,
  getSlotHeightWeight,
  isSlideActiveNow,
} from "@/lib/tvDisplay";
import TvInteractiveCanvas, { TvEditorSelection } from "./TvInteractiveCanvas";
import { optimizeTvImageFile } from "@/lib/tvImageOptimize";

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
    heightWeight: type === "image" ? 40 : type === "clock" ? 18 : 28,
    rowGroup: null,
    bgColor: null,
    textColor: null,
    borderRadiusPx: 16,
    title: "",
    subtitle: "",
    titleSizePx: 24,
    subtitleSizePx: 15,
    align: "center",
    imageUrl: null,
    imagePath: null,
    imagePaddingPx: 6,
    imageFit: "contain",
    qrUrl: "",
    qrLabel: "",
    qrLabelSizePx: 16,
    qrLayout: "horizontal",
    qrFollowActiveSlide: false,
  };
}

function slotShortTitle(slot: TvColumnSlot, idx: number): string {
  if (slot.type === "text") {
    return slot.title?.trim() ? `Testo: ${slot.title.trim().slice(0, 12)}` : `Testo #${idx + 1}`;
  }
  if (slot.type === "image") return `Immagine #${idx + 1}`;
  if (slot.type === "qr") return `QR #${idx + 1}`;
  return `Orologio`;
}

export default function TvLayoutEditor({
  config,
  savingSettings,
  onConfigUpdated,
  onSaveSettings,
  onToast,
}: Props) {
  const logoInputRef = useRef<HTMLInputElement>(null);
  const slotFileInputRef = useRef<HTMLInputElement>(null);

  // Persistent Brand Logo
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
  const [slotUploadError, setSlotUploadError] = useState<string>("");

  // Active selected element in the Visual Canvas
  const [selection, setSelection] = useState<TvEditorSelection>({ type: "general" });

  // Custom User Templates (zero built-in presets — 100% user-created!)
  const [templates, setTemplates] = useState<TvLayoutTemplate[]>([]);
  const [loadingTemplates, setLoadingTemplates] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState("");
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [busyTemplateId, setBusyTemplateId] = useState<string | null>(null);

  // Sync local state when server config updates
  const lastUpdatedRef = useRef<string>(config.updatedAt);
  useEffect(() => {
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

  // Load user-created custom templates once on mount
  const loadTemplates = async () => {
    setLoadingTemplates(true);
    try {
      const res = await fetch(`/api/tv-display?includeTemplates=1&t=${Date.now()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.templates)) {
        setTemplates(data.templates);
      }
    } finally {
      setLoadingTemplates(false);
    }
  };

  useEffect(() => {
    loadTemplates();
  }, []);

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

  const isDirty = useMemo(() => {
    return (
      JSON.stringify(brandLogo) !== JSON.stringify(config.brandLogo) ||
      Number(intervalInput) !== config.intervalSeconds ||
      fitMode !== config.fitMode ||
      showClock !== config.showClock ||
      clockPosition !== config.clockPosition ||
      JSON.stringify(ticker) !== JSON.stringify(config.ticker) ||
      JSON.stringify(frame) !== JSON.stringify(config.frame)
    );
  }, [brandLogo, intervalInput, fitMode, showClock, clockPosition, ticker, frame, config]);

  // Selected slot helper
  const selectedSlotIndex = useMemo(() => {
    if (selection.type !== "slot") return -1;
    return frame.slots.findIndex((s) => s.id === selection.slotId);
  }, [selection, frame.slots]);

  const selectedSlot = selectedSlotIndex >= 0 ? frame.slots[selectedSlotIndex] : null;

  // --- Brand Logo Upload / Save / Remove ---
  const handleUploadBrandLogo = async (file: File) => {
    const mime = resolveImageMime(file);
    if (!mime) {
      onToast("error", "Formato logo non supportato. Usa PNG, JPG, WebP o SVG.");
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      onToast("error", "Logo troppo grande (max 10 MB).");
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
      if (!signRes.ok) throw new Error(signJson?.error || "Errore firma upload logo");

      const putRes = await fetch(signJson.signedUrl, {
        method: "PUT",
        headers: { "Content-Type": mime, "x-upsert": "true" },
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

      if (setJson.config) {
        lastUpdatedRef.current = setJson.config.updatedAt;
        onConfigUpdated(setJson.config);
        setBrandLogo(setJson.config.brandLogo);
        setFrame((prev) => ({
          ...prev,
          logoUrl: setJson.config.brandLogo.url,
          logoPath: setJson.config.brandLogo.path,
        }));
      }
      onToast("success", "Logo salvato! Rimarrà memorizzato anche se cambi layout.");
    } catch (e: any) {
      onToast("error", e?.message || "Errore upload logo");
    } finally {
      setUploadingLogo(false);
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
      if (json.config) {
        lastUpdatedRef.current = json.config.updatedAt;
        onConfigUpdated(json.config);
        setBrandLogo(json.config.brandLogo);
        setFrame((prev) => ({ ...prev, logoUrl: null, logoPath: null }));
      }
      onToast("success", "Logo rimosso.");
    } catch (e: any) {
      onToast("error", e?.message || "Errore rimozione logo");
    } finally {
      setRemovingLogo(false);
    }
  };

  const handleSaveLogoSettings = async () => {
    setSavingLogo(true);
    try {
      await onSaveSettings({ brandLogo, frame });
    } finally {
      setSavingLogo(false);
    }
  };

  // --- Slot Management ---
  const addSlot = (type: TvColumnSlotType) => {
    if (frame.slots.length >= 8) {
      onToast("error", "Puoi inserire fino a 8 slot nella colonna.");
      return;
    }
    const created = makeNewSlot(type);
    setFrame((prev) => ({
      ...prev,
      mode: "l-frame",
      slots: [...prev.slots, created],
    }));
    if (type === "clock") {
      setShowClock(true);
      setClockPosition("slot");
    }
    setSelection({ type: "slot", slotId: created.id });
  };

  const updateSlot = (id: string, patch: Partial<TvColumnSlot>) => {
    setFrame((prev) => ({
      ...prev,
      slots: prev.slots.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    }));
  };

  const removeSlot = async (slot: TvColumnSlot) => {
    if (slot.imagePath) {
      fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "remove-asset",
          assetType: "slotImage",
          path: slot.imagePath,
        }),
      }).catch(() => {});
    }
    setFrame((prev) => {
      // If this slot was paired with another, clear the partner's rowGroup too
      const group = slot.rowGroup;
      const remaining = prev.slots
        .filter((s) => s.id !== slot.id)
        .map((s) => (group && s.rowGroup === group ? { ...s, rowGroup: null } : s));
      return { ...prev, slots: remaining };
    });
    setSelection({ type: "general" });
  };

  // Pair / Unpair a slot side-by-side with the next slot
  const togglePairWithNext = (idx: number) => {
    setFrame((prev) => {
      const list = [...prev.slots];
      const curr = list[idx];
      if (!curr) return prev;

      // Already paired -> unpair both
      if (curr.rowGroup) {
        const g = curr.rowGroup;
        return {
          ...prev,
          slots: list.map((s) => (s.rowGroup === g ? { ...s, rowGroup: null } : s)),
        };
      }

      // Pair with next slot (if next exists and is not already paired)
      const next = list[idx + 1];
      if (!next || next.rowGroup) return prev;
      const newGroup = `grp_${Date.now().toString(36)}`;
      const sharedWeight = Math.round(
        (getSlotHeightWeight(curr) + getSlotHeightWeight(next)) / 2
      );
      list[idx] = { ...curr, rowGroup: newGroup, heightWeight: sharedWeight };
      list[idx + 1] = { ...next, rowGroup: newGroup, heightWeight: sharedWeight };
      return { ...prev, slots: list };
    });
  };

  const handleUploadSlotImage = async (slotId: string, file: File) => {
    const mime = resolveImageMime(file);
    if (!mime) {
      const msg = "Formato non supportato. Usa PNG, JPG, WebP o GIF.";
      setSlotUploadError(msg);
      onToast("error", msg);
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      const msg = "Immagine troppo grande (max 15 MB).";
      setSlotUploadError(msg);
      onToast("error", msg);
      return;
    }

    setSlotUploadError("");
    setUploadingSlotId(slotId);
    try {
      const opt = await optimizeTvImageFile(file, {
        maxDim: 900,
        preserveTransparency: true,
        jpegQuality: 0.9,
      });
      const uploadFile = opt.file;
      const uploadMime = opt.mime || mime;

      const signRes = await fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sign-asset",
          assetType: "slotImage",
          filename: uploadFile.name,
        }),
      });
      const signJson = await signRes.json();
      if (!signRes.ok) throw new Error(signJson?.error || "Errore firma upload immagine");

      const putRes = await fetch(signJson.signedUrl, {
        method: "PUT",
        headers: { "Content-Type": uploadMime, "x-upsert": "true" },
        body: uploadFile,
      });
      if (!putRes.ok) throw new Error(`Upload immagine fallito (HTTP ${putRes.status})`);

      const nextFrame: TvFrameConfig = {
        ...frame,
        slots: frame.slots.map((s) =>
          s.id === slotId ? { ...s, imageUrl: signJson.publicUrl, imagePath: signJson.path } : s
        ),
      };
      setFrame(nextFrame);
      await onSaveSettings({ frame: nextFrame });
    } catch (e: any) {
      const msg = e?.message || "Errore upload immagine slot";
      setSlotUploadError(msg);
      onToast("error", msg);
    } finally {
      setUploadingSlotId(null);
    }
  };

  const applyColorPreset = (preset: (typeof TV_COLOR_PRESETS)[number]) => {
    setFrame((prev) => ({
      ...prev,
      bgColor: preset.frameBg,
      textColor: preset.frameText,
      accentColor: preset.badgeBg,
    }));
    setTicker((prev) => ({
      ...prev,
      bgColor: preset.barBg,
      textColor: preset.barText,
      badgeBgColor: preset.badgeBg,
      badgeTextColor: preset.badgeText,
    }));
  };

  const handleSaveAll = async () => {
    const cleanInterval = Math.max(2, Math.min(600, Math.round(Number(intervalInput) || 10)));
    setIntervalInput(String(cleanInterval));
    await onSaveSettings({
      intervalSeconds: cleanInterval,
      fitMode,
      showClock,
      clockPosition,
      brandLogo,
      ticker: {
        ...ticker,
        enabled: frame.mode === "bar" || frame.mode === "l-frame",
      },
      frame,
    });
  };

  // --- Custom User Templates Actions ---
  const handleSaveNewTemplate = async (overwriteId?: string, overwriteName?: string) => {
    const name = (overwriteName ?? newTemplateName).trim();
    if (!name) {
      onToast("error", "Scrivi un nome per il tuo template.");
      return;
    }
    setSavingTemplate(true);
    try {
      const res = await fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save-template",
          id: overwriteId || null,
          name,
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
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore salvataggio template");
      if (Array.isArray(json.templates)) setTemplates(json.templates);
      if (!overwriteId) setNewTemplateName("");
      onToast(
        "success",
        overwriteId
          ? `Template "${name}" aggiornato con il layout attuale!`
          : `Template "${name}" salvato nella tua libreria!`
      );
    } catch (e: any) {
      onToast("error", e?.message || "Errore salvataggio template");
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleApplyTemplate = async (tpl: TvLayoutTemplate) => {
    if (
      !confirm(
        `Applicare il template "${tpl.name}"? Le tue slide e i video YouTube resteranno intatti (e verrà salvato un backup automatico).`
      )
    ) {
      return;
    }
    setBusyTemplateId(tpl.id);
    try {
      const res = await fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "apply-template", id: tpl.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore applicazione template");
      if (json.config) {
        lastUpdatedRef.current = json.config.updatedAt;
        onConfigUpdated(json.config);
        setBrandLogo(json.config.brandLogo);
        setFitMode(json.config.fitMode);
        setShowClock(json.config.showClock);
        setClockPosition(json.config.clockPosition);
        setTicker(json.config.ticker);
        setFrame(json.config.frame);
      }
      onToast("success", `Template "${tpl.name}" applicato alla TV!`);
    } catch (e: any) {
      onToast("error", e?.message || "Errore applicazione template");
    } finally {
      setBusyTemplateId(null);
    }
  };

  const handleDeleteTemplate = async (tpl: TvLayoutTemplate) => {
    if (!confirm(`Eliminare il template "${tpl.name}"?`)) return;
    setBusyTemplateId(tpl.id);
    try {
      const res = await fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete-template", id: tpl.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore eliminazione template");
      if (Array.isArray(json.templates)) setTemplates(json.templates);
      onToast("success", `Template "${tpl.name}" eliminato.`);
    } catch (e: any) {
      onToast("error", e?.message || "Errore eliminazione template");
    } finally {
      setBusyTemplateId(null);
    }
  };

  const hasBrandLogo = Boolean(brandLogo.url || frame.logoUrl);

  return (
    <div className="space-y-6">
      {/* Hidden file inputs */}
      <input
        ref={logoInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleUploadBrandLogo(f);
          e.target.value = "";
        }}
      />
      <input
        ref={slotFileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f && selectedSlot) handleUploadSlotImage(selectedSlot.id, f);
          e.target.value = "";
        }}
      />

      {/* ============================================================
          1. VISUAL L-FRAME BUILDER HEADER (Mode Switch + Save)
         ============================================================ */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
        <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-extrabold uppercase tracking-wider text-slate-500 mr-1">
              Modalità TV:
            </span>
            {(
              [
                { id: "fullscreen" as TvLayoutMode, label: "Schermo intero", icon: Maximize2 },
                { id: "bar" as TvLayoutMode, label: "Barra avvisi", icon: PanelBottom },
                { id: "l-frame" as TvLayoutMode, label: "Cornice ad L", icon: PanelLeft },
              ]
            ).map((opt) => {
              const Icon = opt.icon;
              const active = frame.mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setFrame((prev) => ({ ...prev, mode: opt.id }));
                    if (opt.id === "fullscreen") setSelection({ type: "general" });
                  }}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold border transition-all cursor-pointer",
                    active
                      ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                      : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                  )}
                >
                  <Icon size={13} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isDirty && (
              <span className="text-[11px] font-bold text-amber-700 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-full">
                Modifiche non salvate
              </span>
            )}
            <button
              type="button"
              disabled={savingSettings}
              onClick={handleSaveAll}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand hover:bg-brand-ink text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-60"
            >
              {savingSettings ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              <span>Salva Layout TV</span>
            </button>
          </div>
        </div>

        {/* ============================================================
            2. TWO-COLUMN INTERACTIVE WORKSPACE: CANVAS (LEFT) + INSPECTOR (RIGHT)
           ============================================================ */}
        <div className="p-5 grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* LEFT: INTERACTIVE 16:9 CANVAS + QUICK ADD SLOT BAR */}
          <div className="xl:col-span-7 space-y-3">
            <TvInteractiveCanvas
              previewConfig={previewConfig}
              previewSlides={previewSlides}
              selection={selection}
              onSelect={setSelection}
              onUpdateFrame={setFrame}
              onUpdateBrandLogo={setBrandLogo}
            />

            {/* Quick element selector pills + Add Slot buttons */}
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
              {/* Element pills */}
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mr-1">
                  Modifica:
                </span>
                <button
                  type="button"
                  onClick={() => setSelection({ type: "general" })}
                  className={cn(
                    "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer",
                    selection.type === "general"
                      ? "bg-[#21b5ba] text-white border-[#21b5ba]"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                  )}
                >
                  <SlidersHorizontal size={11} /> Generali & Colori
                </button>
                <button
                  type="button"
                  onClick={() => setSelection({ type: "logo" })}
                  className={cn(
                    "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer",
                    selection.type === "logo"
                      ? "bg-[#21b5ba] text-white border-[#21b5ba]"
                      : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                  )}
                >
                  <Sparkles size={11} /> Logo {hasBrandLogo ? "✓" : ""}
                </button>
                {frame.mode !== "fullscreen" && (
                  <button
                    type="button"
                    onClick={() => setSelection({ type: "bar" })}
                    className={cn(
                      "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer",
                      selection.type === "bar"
                        ? "bg-[#21b5ba] text-white border-[#21b5ba]"
                        : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                    )}
                  >
                    <Megaphone size={11} /> Barra Avvisi
                  </button>
                )}
                {frame.mode === "l-frame" &&
                  frame.slots.map((sl, idx) => {
                    const active = selection.type === "slot" && selection.slotId === sl.id;
                    return (
                      <button
                        key={sl.id}
                        type="button"
                        onClick={() => setSelection({ type: "slot", slotId: sl.id })}
                        className={cn(
                          "inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer",
                          active
                            ? "bg-[#21b5ba] text-white border-[#21b5ba]"
                            : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                        )}
                      >
                        {sl.type === "text" && <Type size={11} />}
                        {sl.type === "image" && <ImageIcon size={11} />}
                        {sl.type === "qr" && <QrCode size={11} />}
                        {sl.type === "clock" && <Clock size={11} />}
                        <span>{slotShortTitle(sl, idx)}</span>
                      </button>
                    );
                  })}
              </div>

              {/* Add Slot toolbar (L-frame mode) */}
              {frame.mode === "l-frame" && (
                <div className="pt-2 border-t border-slate-200/80 flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 mr-1">
                    Aggiungi blocco:
                  </span>
                  {(
                    [
                      { type: "text" as TvColumnSlotType, label: "Testo", icon: Type },
                      { type: "image" as TvColumnSlotType, label: "Immagine", icon: ImageIcon },
                      { type: "qr" as TvColumnSlotType, label: "QR Code", icon: QrCode },
                      { type: "clock" as TvColumnSlotType, label: "Orologio", icon: Clock },
                    ]
                  ).map((btn) => {
                    const Icon = btn.icon;
                    return (
                      <button
                        key={btn.type}
                        type="button"
                        onClick={() => addSlot(btn.type)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-cyan-50 text-slate-700 hover:text-cyan-800 border border-slate-200 hover:border-cyan-300 text-[11px] font-extrabold transition-colors cursor-pointer"
                      >
                        <Plus size={11} />
                        <Icon size={12} />
                        <span>{btn.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* RIGHT: CONTEXTUAL INSPECTOR PANEL (ONLY FOR THE SELECTED ELEMENT!) */}
          <div className="xl:col-span-5 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-4">
            {/* --- INSPECTOR A: GENERAL SETTINGS & COLORS --- */}
            {selection.type === "general" && (
              <>
                <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
                  <SlidersHorizontal size={15} className="text-[#21b5ba]" />
                  <h4 className="text-xs font-black uppercase tracking-wide text-slate-800">
                    Impostazioni Generali & Colori
                  </h4>
                </div>

                {frame.mode === "l-frame" && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Posizione colonna
                        </label>
                        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-white border border-slate-200">
                          {(["left", "right"] as const).map((pos) => (
                            <button
                              key={pos}
                              type="button"
                              onClick={() => setFrame((p) => ({ ...p, sidePosition: pos }))}
                              className={cn(
                                "py-1.5 rounded-lg text-[11px] font-bold cursor-pointer",
                                frame.sidePosition === pos
                                  ? "bg-slate-900 text-white"
                                  : "text-slate-600 hover:bg-slate-50"
                              )}
                            >
                              {pos === "left" ? "Sinistra" : "Destra"}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Posizione barra
                        </label>
                        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-white border border-slate-200">
                          {(["bottom", "top"] as const).map((pos) => (
                            <button
                              key={pos}
                              type="button"
                              onClick={() => setFrame((p) => ({ ...p, barPosition: pos }))}
                              className={cn(
                                "py-1.5 rounded-lg text-[11px] font-bold cursor-pointer",
                                frame.barPosition === pos
                                  ? "bg-slate-900 text-white"
                                  : "text-slate-600 hover:bg-slate-50"
                              )}
                            >
                              {pos === "bottom" ? "In basso" : "In alto"}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Fine sliders for Column Width, Bar Height, Padding, Gap */}
                    <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-slate-700">
                          Larghezza colonna: {frame.sizePercent}%
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setFrame((p) => ({ ...p, barHeightPercent: p.sizePercent }))
                          }
                          className="text-[10px] font-extrabold text-[#147d81] hover:underline cursor-pointer"
                          title="Imposta barra uguale alla colonna per area video 16:9 esatta"
                        >
                          Blocca 16:9 esatto
                        </button>
                      </div>
                      <input
                        type="range"
                        min={15}
                        max={36}
                        value={frame.sizePercent}
                        onChange={(e) =>
                          setFrame((p) => ({ ...p, sizePercent: Number(e.target.value) }))
                        }
                        className="w-full accent-[#21b5ba]"
                      />

                      <div className="flex items-center justify-between pt-1">
                        <span className="text-[11px] font-bold text-slate-700">
                          Altezza barra avvisi: {frame.barHeightPercent ?? frame.sizePercent}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={8}
                        max={28}
                        value={frame.barHeightPercent ?? frame.sizePercent}
                        onChange={(e) =>
                          setFrame((p) => ({ ...p, barHeightPercent: Number(e.target.value) }))
                        }
                        className="w-full accent-[#21b5ba]"
                      />

                      <div className="grid grid-cols-2 gap-3 pt-1">
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 mb-1">
                            Margine colonna: {frame.columnPaddingPx ?? 14}px
                          </label>
                          <input
                            type="range"
                            min={0}
                            max={32}
                            value={frame.columnPaddingPx ?? 14}
                            onChange={(e) =>
                              setFrame((p) => ({
                                ...p,
                                columnPaddingPx: Number(e.target.value),
                              }))
                            }
                            className="w-full accent-[#21b5ba]"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold text-slate-500 mb-1">
                            Spazio tra slot: {frame.slotGapPx ?? 12}px
                          </label>
                          <input
                            type="range"
                            min={0}
                            max={28}
                            value={frame.slotGapPx ?? 12}
                            onChange={(e) =>
                              setFrame((p) => ({ ...p, slotGapPx: Number(e.target.value) }))
                            }
                            className="w-full accent-[#21b5ba]"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Colors + Quick Palettes */}
                    <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
                        <Palette size={13} className="text-[#21b5ba]" />
                        <span>Colori Cornice & Palette rapide</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold">
                          <span>Sfondo colonna</span>
                          <input
                            type="color"
                            value={frame.bgColor}
                            onChange={(e) => setFrame((p) => ({ ...p, bgColor: e.target.value }))}
                            className="w-7 h-6 rounded cursor-pointer border-0 bg-transparent"
                          />
                        </label>
                        <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold">
                          <span>Testo colonna</span>
                          <input
                            type="color"
                            value={frame.textColor}
                            onChange={(e) =>
                              setFrame((p) => ({ ...p, textColor: e.target.value }))
                            }
                            className="w-7 h-6 rounded cursor-pointer border-0 bg-transparent"
                          />
                        </label>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {TV_COLOR_PRESETS.map((pr) => (
                          <button
                            key={pr.name}
                            type="button"
                            onClick={() => applyColorPreset(pr)}
                            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-slate-200 hover:border-slate-400 bg-slate-50 text-[10px] font-bold text-slate-700 cursor-pointer"
                          >
                            <span
                              className="w-3 h-3 rounded-full border border-black/15"
                              style={{ backgroundColor: pr.frameBg }}
                            />
                            {pr.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Playback + Clock settings */}
                <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1.5">
                      Durata standard slide immagini (secondi)
                    </label>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {TV_INTERVAL_PRESETS.map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setIntervalInput(String(sec))}
                          className={cn(
                            "px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer",
                            Number(intervalInput) === sec
                              ? "bg-slate-900 text-white border-slate-900"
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
                        className="w-16 px-2 py-1 rounded-lg border border-slate-200 text-xs font-bold text-center outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Adattamento media
                      </label>
                      <select
                        value={fitMode}
                        onChange={(e) => setFitMode(e.target.value as TvFitMode)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold bg-white outline-none"
                      >
                        <option value="contain">Intera (nessun taglio)</option>
                        <option value="cover">Riempi schermo</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Orologio live
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowClock((v) => !v)}
                        className={cn(
                          "w-full px-2.5 py-1.5 rounded-lg border text-xs font-bold cursor-pointer",
                          showClock
                            ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                            : "bg-slate-50 text-slate-500 border-slate-200"
                        )}
                      >
                        {showClock ? "Orologio Attivo ✓" : "Orologio Spento"}
                      </button>
                    </div>
                  </div>

                  {showClock && (
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Posizione orologio
                      </label>
                      <select
                        value={clockPosition}
                        onChange={(e) => setClockPosition(e.target.value as TvClockPosition)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold bg-white outline-none"
                      >
                        {TV_CLOCK_POSITIONS.map((p) => (
                          <option key={p.value} value={p.value}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* --- INSPECTOR B: PERSISTENT BRAND LOGO --- */}
            {selection.type === "logo" && (
              <>
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
                  <div className="flex items-center gap-2">
                    <Sparkles size={15} className="text-[#21b5ba]" />
                    <h4 className="text-xs font-black uppercase tracking-wide text-slate-800">
                      Logo Club (Persistente)
                    </h4>
                  </div>
                  <button
                    type="button"
                    disabled={savingLogo}
                    onClick={handleSaveLogoSettings}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    {savingLogo ? <Loader2 size={11} className="animate-spin" /> : <Save size={11} />}
                    Salva Logo
                  </button>
                </div>

                <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-3">
                  <div className="flex items-center gap-3">
                    <div
                      className="w-20 h-16 rounded-xl border border-slate-200 flex items-center justify-center p-2 shrink-0"
                      style={{ backgroundColor: frame.bgColor }}
                    >
                      {hasBrandLogo ? (
                        <img
                          src={brandLogo.url || frame.logoUrl || ""}
                          alt="Logo"
                          className="max-w-full max-h-full object-contain"
                        />
                      ) : (
                        <span className="text-[10px] font-bold text-white/50">Nessun logo</span>
                      )}
                    </div>
                    <div className="flex flex-col gap-1.5 flex-1">
                      <button
                        type="button"
                        disabled={uploadingLogo}
                        onClick={() => logoInputRef.current?.click()}
                        className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#21b5ba] hover:bg-[#19989c] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                      >
                        {uploadingLogo ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Upload size={13} />
                        )}
                        {hasBrandLogo ? "Cambia PNG/Logo" : "Carica Logo (PNG)"}
                      </button>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setBrandLogo((p) => ({ ...p, enabled: !p.enabled }))
                          }
                          className={cn(
                            "flex-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer",
                            brandLogo.enabled
                              ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                              : "bg-slate-100 text-slate-500 border-slate-200"
                          )}
                        >
                          {brandLogo.enabled ? "Visibile ✓" : "Nascosto"}
                        </button>
                        {hasBrandLogo && (
                          <button
                            type="button"
                            disabled={removingLogo}
                            onClick={handleRemoveBrandLogo}
                            className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer"
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Altezza Logo: {brandLogo.heightPercent}% (o trascina la maniglia sull&apos;anteprima)
                    </label>
                    <input
                      type="range"
                      min={8}
                      max={28}
                      value={brandLogo.heightPercent}
                      onChange={(e) =>
                        setBrandLogo((p) => ({ ...p, heightPercent: Number(e.target.value) }))
                      }
                      className="w-full accent-[#21b5ba]"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Margine intorno al Logo: {brandLogo.marginPx}px
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={48}
                      value={brandLogo.marginPx}
                      onChange={(e) =>
                        setBrandLogo((p) => ({ ...p, marginPx: Number(e.target.value) }))
                      }
                      className="w-full accent-[#21b5ba]"
                    />
                  </div>

                  {frame.mode === "l-frame" && (
                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                      <span className="text-[11px] font-bold text-slate-600">
                        Posizione nella colonna:
                      </span>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setFrame((p) => ({ ...p, logoIndex: 0 }))}
                          className={cn(
                            "px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer",
                            (frame.logoIndex ?? 0) === 0
                              ? "bg-slate-900 text-white border-slate-900"
                              : "bg-slate-50 text-slate-600 border-slate-200"
                          )}
                        >
                          In alto
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setFrame((p) => ({ ...p, logoIndex: Math.max(1, p.slots.length) }))
                          }
                          className={cn(
                            "px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer",
                            (frame.logoIndex ?? 0) >= Math.max(1, frame.slots.length) &&
                              frame.slots.length > 0
                              ? "bg-slate-900 text-white border-slate-900"
                              : "bg-slate-50 text-slate-600 border-slate-200"
                          )}
                        >
                          In basso
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}

            {/* --- INSPECTOR C: HORIZONTAL NOTICE BAR --- */}
            {selection.type === "bar" && (
              <>
                <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
                  <Megaphone size={15} className="text-[#21b5ba]" />
                  <h4 className="text-xs font-black uppercase tracking-wide text-slate-800">
                    Barra Avvisi Orizzontale
                  </h4>
                </div>

                <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Testo principale
                    </label>
                    <textarea
                      rows={2}
                      value={ticker.text}
                      onChange={(e) => setTicker((p) => ({ ...p, text: e.target.value }))}
                      placeholder="Es. Benvenuti in Restart Fitness Club! Chiedi in reception le promo del mese..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Stile testo
                      </label>
                      <select
                        value={ticker.mode}
                        onChange={(e) =>
                          setTicker((p) => ({
                            ...p,
                            mode: e.target.value === "static" ? "static" : "marquee",
                          }))
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold bg-white outline-none"
                      >
                        <option value="marquee">Scorrevole</option>
                        <option value="static">Fisso (con sottotitolo)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Dimensione testo: {ticker.fontSizePx}px
                      </label>
                      <input
                        type="range"
                        min={18}
                        max={72}
                        value={ticker.fontSizePx}
                        onChange={(e) =>
                          setTicker((p) => ({ ...p, fontSizePx: Number(e.target.value) }))
                        }
                        className="w-full accent-[#21b5ba] mt-1.5"
                      />
                    </div>
                  </div>

                  {ticker.mode === "static" ? (
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Sottotitolo (opzionale)
                      </label>
                      <input
                        value={ticker.subtitle}
                        onChange={(e) => setTicker((p) => ({ ...p, subtitle: e.target.value }))}
                        placeholder="Es. Orari apertura: Lun–Sab 07:00 – 22:00"
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[11px] font-bold text-slate-700 mb-1">
                        Velocità scorrimento: {ticker.speedSeconds}s (più basso = più veloce)
                      </label>
                      <input
                        type="range"
                        min={10}
                        max={90}
                        value={ticker.speedSeconds}
                        onChange={(e) =>
                          setTicker((p) => ({ ...p, speedSeconds: Number(e.target.value) }))
                        }
                        className="w-full accent-[#21b5ba]"
                      />
                    </div>
                  )}

                  {/* Badge controls */}
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-700">Badge laterale</span>
                      <button
                        type="button"
                        onClick={() => setTicker((p) => ({ ...p, showBadge: !p.showBadge }))}
                        className={cn(
                          "px-2.5 py-0.5 rounded-full text-[10px] font-extrabold border cursor-pointer",
                          ticker.showBadge
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-slate-100 text-slate-500 border-slate-200"
                        )}
                      >
                        {ticker.showBadge ? "Attivo" : "Nascosto"}
                      </button>
                    </div>
                    {ticker.showBadge && (
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          value={ticker.badgeText}
                          onChange={(e) => setTicker((p) => ({ ...p, badgeText: e.target.value }))}
                          placeholder="Testo badge (es. AVVISI)"
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold outline-none"
                        />
                        <select
                          value={ticker.badgeIcon}
                          onChange={(e) =>
                            setTicker((p) => ({ ...p, badgeIcon: e.target.value as any }))
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold bg-white outline-none"
                        >
                          {TV_BADGE_ICONS.map((ic) => (
                            <option key={ic.value} value={ic.value}>
                              {ic.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  {/* Bar colors */}
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                    <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-semibold">
                      <span>Sfondo barra</span>
                      <input
                        type="color"
                        value={ticker.bgColor}
                        onChange={(e) => setTicker((p) => ({ ...p, bgColor: e.target.value }))}
                        className="w-6 h-5 cursor-pointer border-0 bg-transparent"
                      />
                    </label>
                    <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-semibold">
                      <span>Testo barra</span>
                      <input
                        type="color"
                        value={ticker.textColor}
                        onChange={(e) => setTicker((p) => ({ ...p, textColor: e.target.value }))}
                        className="w-6 h-5 cursor-pointer border-0 bg-transparent"
                      />
                    </label>
                    <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-semibold">
                      <span>Sfondo badge</span>
                      <input
                        type="color"
                        value={ticker.badgeBgColor}
                        onChange={(e) =>
                          setTicker((p) => ({ ...p, badgeBgColor: e.target.value }))
                        }
                        className="w-6 h-5 cursor-pointer border-0 bg-transparent"
                      />
                    </label>
                    <label className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-semibold">
                      <span>Testo badge</span>
                      <input
                        type="color"
                        value={ticker.badgeTextColor}
                        onChange={(e) =>
                          setTicker((p) => ({ ...p, badgeTextColor: e.target.value }))
                        }
                        className="w-6 h-5 cursor-pointer border-0 bg-transparent"
                      />
                    </label>
                  </div>
                </div>
              </>
            )}

            {/* --- INSPECTOR D: SELECTED COLUMN SLOT --- */}
            {selection.type === "slot" && selectedSlot && (
              <>
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
                  <div className="flex items-center gap-2 min-w-0">
                    {selectedSlot.type === "text" && <Type size={15} className="text-[#21b5ba]" />}
                    {selectedSlot.type === "image" && (
                      <ImageIcon size={15} className="text-[#21b5ba]" />
                    )}
                    {selectedSlot.type === "qr" && <QrCode size={15} className="text-[#21b5ba]" />}
                    {selectedSlot.type === "clock" && <Clock size={15} className="text-[#21b5ba]" />}
                    <h4 className="text-xs font-black uppercase tracking-wide text-slate-800 truncate">
                      {slotShortTitle(selectedSlot, selectedSlotIndex)}
                    </h4>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {/* Pair / Unpair side-by-side button */}
                    {(selectedSlot.rowGroup ||
                      (frame.slots[selectedSlotIndex + 1] &&
                        !frame.slots[selectedSlotIndex + 1].rowGroup)) && (
                      <button
                        type="button"
                        onClick={() => togglePairWithNext(selectedSlotIndex)}
                        className={cn(
                          "inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-extrabold border cursor-pointer",
                          selectedSlot.rowGroup
                            ? "bg-amber-50 text-amber-800 border-amber-300"
                            : "bg-white text-slate-700 border-slate-200 hover:bg-cyan-50 hover:text-cyan-800"
                        )}
                        title={
                          selectedSlot.rowGroup
                            ? "Separa i due slot su righe diverse"
                            : "Affianca questo slot al successivo sulla stessa riga"
                        }
                      >
                        {selectedSlot.rowGroup ? (
                          <>
                            <Unlink2 size={11} /> Separa riga
                          </>
                        ) : (
                          <>
                            <Columns2 size={11} /> Affianca al successivo
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => removeSlot(selectedSlot)}
                      className="p-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 cursor-pointer"
                      title="Elimina questo slot"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {/* Slot-specific controls */}
                <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-3">
                  {/* TEXT SLOT */}
                  {selectedSlot.type === "text" && (
                    <>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-bold text-slate-700">Titolo</label>
                          <span className="text-[10px] font-mono text-slate-500">
                            {selectedSlot.titleSizePx ?? 24}px
                          </span>
                        </div>
                        <input
                          value={selectedSlot.title || ""}
                          onChange={(e) => updateSlot(selectedSlot.id, { title: e.target.value })}
                          placeholder="Es. PROMO DEL MESE"
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold outline-none focus:border-[#21b5ba]"
                        />
                        <input
                          type="range"
                          min={14}
                          max={56}
                          value={selectedSlot.titleSizePx ?? 24}
                          onChange={(e) =>
                            updateSlot(selectedSlot.id, { titleSizePx: Number(e.target.value) })
                          }
                          className="w-full accent-[#21b5ba] mt-1"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-bold text-slate-700">Sottotitolo</label>
                          <span className="text-[10px] font-mono text-slate-500">
                            {selectedSlot.subtitleSizePx ?? 15}px
                          </span>
                        </div>
                        <textarea
                          rows={2}
                          value={selectedSlot.subtitle || ""}
                          onChange={(e) =>
                            updateSlot(selectedSlot.id, { subtitle: e.target.value })
                          }
                          placeholder="Descrizione o dettaglio..."
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                        />
                        <input
                          type="range"
                          min={10}
                          max={34}
                          value={selectedSlot.subtitleSizePx ?? 15}
                          onChange={(e) =>
                            updateSlot(selectedSlot.id, {
                              subtitleSizePx: Number(e.target.value),
                            })
                          }
                          className="w-full accent-[#21b5ba] mt-1"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-700">Allineamento</span>
                        <div className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200">
                          {(
                            [
                              { id: "left", icon: AlignLeft },
                              { id: "center", icon: AlignCenter },
                              { id: "right", icon: AlignRight },
                            ] as const
                          ).map((al) => {
                            const Icon = al.icon;
                            return (
                              <button
                                key={al.id}
                                type="button"
                                onClick={() => updateSlot(selectedSlot.id, { align: al.id })}
                                className={cn(
                                  "p-1.5 rounded-md cursor-pointer",
                                  (selectedSlot.align || "center") === al.id
                                    ? "bg-white text-slate-900 shadow-2xs"
                                    : "text-slate-500"
                                )}
                              >
                                <Icon size={13} />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  )}

                  {/* IMAGE SLOT */}
                  {selectedSlot.type === "image" && (
                    <>
                      <div className="flex items-center gap-3">
                        <div
                          className="w-20 h-16 rounded-xl border border-slate-200 flex items-center justify-center overflow-hidden shrink-0"
                          style={{ backgroundColor: selectedSlot.bgColor || frame.bgColor }}
                        >
                          {selectedSlot.imageUrl ? (
                            <img
                              src={selectedSlot.imageUrl}
                              alt="Slot"
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <ImageIcon size={18} className="text-white/40" />
                          )}
                        </div>
                        <div className="flex-1 space-y-1.5">
                          <button
                            type="button"
                            disabled={uploadingSlotId === selectedSlot.id}
                            onClick={() => slotFileInputRef.current?.click()}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#21b5ba] hover:bg-[#19989c] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                          >
                            {uploadingSlotId === selectedSlot.id ? (
                              <Loader2 size={13} className="animate-spin" />
                            ) : (
                              <Upload size={13} />
                            )}
                            {selectedSlot.imageUrl ? "Cambia immagine" : "Carica immagine"}
                          </button>
                          {slotUploadError && (
                            <p className="text-[11px] font-bold text-rose-600">{slotUploadError}</p>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Adattamento
                          </label>
                          <select
                            value={selectedSlot.imageFit || "contain"}
                            onChange={(e) =>
                              updateSlot(selectedSlot.id, {
                                imageFit: e.target.value === "cover" ? "cover" : "contain",
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold bg-white outline-none"
                          >
                            <option value="contain">Adatta (senza tagli)</option>
                            <option value="cover">Riempi lo slot</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Margine: {selectedSlot.imagePaddingPx ?? 6}px
                          </label>
                          <input
                            type="range"
                            min={0}
                            max={48}
                            value={selectedSlot.imagePaddingPx ?? 6}
                            onChange={(e) =>
                              updateSlot(selectedSlot.id, {
                                imagePaddingPx: Number(e.target.value),
                              })
                            }
                            className="w-full accent-[#21b5ba] mt-1.5"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  {/* QR SLOT */}
                  {selectedSlot.type === "qr" && (
                    <>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Link / URL del QR Code
                        </label>
                        <input
                          value={selectedSlot.qrUrl || ""}
                          onChange={(e) => updateSlot(selectedSlot.id, { qrUrl: e.target.value })}
                          placeholder="https://..."
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-mono outline-none focus:border-[#21b5ba]"
                        />
                      </div>
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-bold text-slate-700">
                            Scritta accanto / sotto il QR
                          </label>
                          <span className="text-[10px] font-mono text-slate-500">
                            {selectedSlot.qrLabelSizePx ?? 16}px
                          </span>
                        </div>
                        <input
                          value={selectedSlot.qrLabel || ""}
                          onChange={(e) => updateSlot(selectedSlot.id, { qrLabel: e.target.value })}
                          placeholder="Es. Scansiona per prenotare"
                          className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                        />
                        <input
                          type="range"
                          min={10}
                          max={36}
                          value={selectedSlot.qrLabelSizePx ?? 16}
                          onChange={(e) =>
                            updateSlot(selectedSlot.id, {
                              qrLabelSizePx: Number(e.target.value),
                            })
                          }
                          className="w-full accent-[#21b5ba] mt-1.5"
                          title="Dimensione testo del QR Code"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-700 mb-1">
                            Disposizione QR
                          </label>
                          <select
                            value={selectedSlot.qrLayout || "horizontal"}
                            onChange={(e) =>
                              updateSlot(selectedSlot.id, {
                                qrLayout:
                                  e.target.value === "vertical" ? "vertical" : "horizontal",
                              })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold bg-white outline-none"
                          >
                            <option value="horizontal">Affiancato (QR + testo)</option>
                            <option value="vertical">Verticale (testo sotto)</option>
                          </select>
                        </div>
                        <div className="flex items-end">
                          <label className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700 cursor-pointer pb-1.5">
                            <input
                              type="checkbox"
                              checked={Boolean(selectedSlot.qrFollowActiveSlide)}
                              onChange={(e) =>
                                updateSlot(selectedSlot.id, {
                                  qrFollowActiveSlide: e.target.checked,
                                })
                              }
                              className="rounded accent-[#21b5ba]"
                            />
                            Segui QR slide attiva
                          </label>
                        </div>
                      </div>
                    </>
                  )}

                  {/* CLOCK SLOT */}
                  {selectedSlot.type === "clock" && (
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Mostra l&apos;orologio e la data live (fuso Europe/Rome) direttamente dentro questo blocco. Trascina la maniglia orizzontale sull&apos;anteprima per ingrandirlo o affiancarlo a un QR Code!
                    </p>
                  )}

                  {/* SHARED SLOT APPEARANCE (Height weight + Radius + Card Colors) */}
                  <div className="pt-2.5 border-t border-slate-100 space-y-2.5">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1">
                          Peso altezza: {getSlotHeightWeight(selectedSlot)}
                        </label>
                        <input
                          type="range"
                          min={8}
                          max={80}
                          value={getSlotHeightWeight(selectedSlot)}
                          onChange={(e) =>
                            updateSlot(selectedSlot.id, { heightWeight: Number(e.target.value) })
                          }
                          className="w-full accent-[#21b5ba]"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1">
                          Angoli card: {selectedSlot.borderRadiusPx ?? 16}px
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={32}
                          value={selectedSlot.borderRadiusPx ?? 16}
                          onChange={(e) =>
                            updateSlot(selectedSlot.id, {
                              borderRadiusPx: Number(e.target.value),
                            })
                          }
                          className="w-full accent-[#21b5ba]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-semibold">
                        <span>Sfondo card</span>
                        <div className="flex items-center gap-1">
                          <input
                            type="color"
                            value={selectedSlot.bgColor || "#1e293b"}
                            onChange={(e) =>
                              updateSlot(selectedSlot.id, { bgColor: e.target.value })
                            }
                            className="w-6 h-5 cursor-pointer border-0 bg-transparent"
                          />
                          {selectedSlot.bgColor && (
                            <button
                              type="button"
                              onClick={() => updateSlot(selectedSlot.id, { bgColor: null })}
                              className="text-[10px] text-rose-600 font-bold hover:underline cursor-pointer"
                              title="Rendi trasparente"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between px-2.5 py-1.5 rounded-lg border border-slate-200 text-[11px] font-semibold">
                        <span>Testo card</span>
                        <div className="flex items-center gap-1">
                          <input
                            type="color"
                            value={selectedSlot.textColor || frame.textColor}
                            onChange={(e) =>
                              updateSlot(selectedSlot.id, { textColor: e.target.value })
                            }
                            className="w-6 h-5 cursor-pointer border-0 bg-transparent"
                          />
                          {selectedSlot.textColor && (
                            <button
                              type="button"
                              onClick={() => updateSlot(selectedSlot.id, { textColor: null })}
                              className="text-[10px] text-rose-600 font-bold hover:underline cursor-pointer"
                              title="Usa colore testo colonna"
                            >
                              ×
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* ============================================================
          3. USER-CREATED CUSTOM TEMPLATES ("I miei Template" — ZERO built-in presets!)
         ============================================================ */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs">
        <div className="px-5 py-3.5 bg-slate-50/80 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Bookmark size={16} className="text-[#21b5ba]" />
            <div>
              <h4 className="text-xs font-black uppercase tracking-wide text-slate-800">
                I miei Template di Layout
              </h4>
              <p className="text-[11px] text-slate-500">
                Salva le tue cornici ad L personalizzate (colori, slot, proporzioni, avvisi) e richiamale in 1 clic senza perdere le slide.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input
              value={newTemplateName}
              onChange={(e) => setNewTemplateName(e.target.value)}
              placeholder="Nome nuovo template (es. Promo Estate)..."
              className="w-56 sm:w-64 px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold outline-none focus:border-[#21b5ba]"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleSaveNewTemplate();
                }
              }}
            />
            <button
              type="button"
              disabled={savingTemplate || !newTemplateName.trim()}
              onClick={() => handleSaveNewTemplate()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50 shrink-0"
            >
              {savingTemplate ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <BookmarkPlus size={13} />
              )}
              <span>Salva Template</span>
            </button>
          </div>
        </div>

        <div className="p-4">
          {loadingTemplates ? (
            <div className="flex items-center gap-2 text-xs text-slate-500 py-3">
              <Loader2 size={14} className="animate-spin" /> Caricamento dei tuoi template...
            </div>
          ) : templates.length === 0 ? (
            <div className="py-5 px-4 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-500">
              Non hai ancora salvato nessun template. Configura la tua cornice qui sopra, scrivi un nome e clicca{" "}
              <strong className="text-slate-700">Salva Template</strong> per riutilizzarla quando vuoi.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {templates.map((tpl) => {
                const isBusy = busyTemplateId === tpl.id;
                return (
                  <div
                    key={tpl.id}
                    className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/60 hover:bg-white transition-colors flex flex-col justify-between gap-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-4 h-4 rounded-md border border-black/15 shrink-0"
                            style={{ backgroundColor: tpl.frame.bgColor }}
                            title="Colore sfondo cornice"
                          />
                          <h5 className="text-xs font-black text-slate-900 truncate">
                            {tpl.name}
                          </h5>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-1">
                          {tpl.frame.mode === "l-frame"
                            ? `Cornice ad L (${tpl.frame.sizePercent}%) · ${tpl.frame.slots.length} slot`
                            : tpl.frame.mode === "bar"
                              ? "Barra avvisi"
                              : "Schermo intero"}
                          {tpl.ticker.text?.trim() ? " · avvisi" : ""}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDeleteTemplate(tpl)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Elimina template"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5 pt-2 border-t border-slate-200/80">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleApplyTemplate(tpl)}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-brand hover:bg-brand-ink text-white text-[11px] font-extrabold cursor-pointer disabled:opacity-60"
                      >
                        {isBusy ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                        Applica
                      </button>
                      <button
                        type="button"
                        disabled={savingTemplate || isBusy}
                        onClick={() => handleSaveNewTemplate(tpl.id, tpl.name)}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                        title="Sovrascrivi questo template con il layout che stai modificando ora"
                      >
                        <RefreshCw size={11} /> Aggiorna
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
