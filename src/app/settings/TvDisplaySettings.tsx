"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Tv,
  Upload,
  ExternalLink,
  Copy,
  Check,
  Trash2,
  ArrowUp,
  ArrowDown,
  Clock,
  Info,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Maximize2,
  Image as ImageIcon,
  Save,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DEFAULT_TV_CONFIG,
  TV_INTERVAL_PRESETS,
  TvDisplayConfig,
  TvFitMode,
  analyzeAspectRatio,
} from "@/lib/tvDisplay";

function readImageDimensions(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const dims = { width: img.naturalWidth, height: img.naturalHeight };
      URL.revokeObjectURL(objectUrl);
      resolve(dims);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    img.src = objectUrl;
  });
}

export default function TvDisplaySettings() {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [config, setConfig] = useState<TvDisplayConfig>(DEFAULT_TV_CONFIG);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  const [intervalInput, setIntervalInput] = useState<string>("10");
  const [fitMode, setFitMode] = useState<TvFitMode>("contain");
  const [isDragging, setIsDragging] = useState(false);

  const [copied, setCopied] = useState(false);
  const [copiedLite, setCopiedLite] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [origin, setOrigin] = useState<string>("");

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin);
    }
    loadConfig();
  }, []);

  const showToast = (type: "success" | "error", text: string) => {
    setFeedback({ type, text });
    setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  async function loadConfig() {
    setLoading(true);
    try {
      const res = await fetch(`/api/tv-display?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Impossibile caricare la configurazione TV");
      const data: TvDisplayConfig = await res.json();
      setConfig(data);
      setIntervalInput(String(data.intervalSeconds || 10));
      setFitMode(data.fitMode === "cover" ? "cover" : "contain");
    } catch (e: any) {
      showToast("error", e?.message || "Errore nel caricamento impostazioni TV");
    } finally {
      setLoading(false);
    }
  }

  const tvUrl = origin ? `${origin}/tv` : "/tv";
  const tvLiteUrl = origin ? `${origin}/tv-lite` : "/tv-lite";

  const handleCopyUrl = () => {
    navigator.clipboard.writeText(tvUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const handleCopyLiteUrl = () => {
    navigator.clipboard.writeText(tvLiteUrl).then(() => {
      setCopiedLite(true);
      setTimeout(() => setCopiedLite(false), 2000);
    });
  };

  const handleFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList).filter((f) =>
      ["image/jpeg", "image/png", "image/webp"].includes(f.type) ||
      /\.(jpe?g|png|webp)$/i.test(f.name)
    );

    if (files.length === 0) {
      showToast("error", "Seleziona solo file immagine in formato JPG, PNG o WebP.");
      return;
    }

    setUploading(true);
    let latestConfig: TvDisplayConfig | null = null;
    let uploadedCount = 0;

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setUploadProgress(`Caricamento ${i + 1} di ${files.length}: ${file.name}...`);

        const dims = await readImageDimensions(file);

        // 1. Request signed upload URL
        const signRes = await fetch("/api/tv-display", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "sign-upload",
            filename: file.name,
            contentType: file.type || "image/jpeg",
          }),
        });
        const signJson = await signRes.json();
        if (!signRes.ok) {
          throw new Error(signJson?.error || "Errore preparazione upload");
        }

        // 2. Direct upload to Supabase Storage (supports high-res 4K files up to 25MB)
        const putRes = await fetch(signJson.signedUrl, {
          method: "PUT",
          headers: {
            "Content-Type": file.type || "image/jpeg",
            "x-upsert": "true",
          },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error(`Upload su storage fallito per ${file.name}`);
        }

        // 3. Register slide in config.json
        const regRes = await fetch("/api/tv-display", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "register-slide",
            id: signJson.id,
            path: signJson.path,
            name: file.name,
            width: dims?.width ?? null,
            height: dims?.height ?? null,
          }),
        });
        const regJson = await regRes.json();
        if (!regRes.ok) {
          throw new Error(regJson?.error || "Errore registrazione immagine");
        }

        latestConfig = regJson.config;
        uploadedCount++;
      }

      if (latestConfig) {
        setConfig(latestConfig);
      }
      showToast(
        "success",
        uploadedCount === 1
          ? "Immagine caricata e pubblicata su /tv!"
          : `${uploadedCount} immagini caricate e pubblicate su /tv!`
      );
    } catch (e: any) {
      showToast("error", e?.message || "Errore durante il caricamento");
      await loadConfig();
    } finally {
      setUploading(false);
      setUploadProgress("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleSavePlaybackSettings = async (
    nextInterval?: number,
    nextFit?: TvFitMode
  ) => {
    const parsedInterval = Math.max(
      2,
      Math.min(600, Math.round(Number(nextInterval ?? intervalInput) || 10))
    );
    const chosenFit = nextFit ?? fitMode;

    setIntervalInput(String(parsedInterval));
    setFitMode(chosenFit);
    setSavingSettings(true);

    try {
      const res = await fetch("/api/tv-display", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intervalSeconds: parsedInterval,
          fitMode: chosenFit,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore salvataggio");
      setConfig(json.config);
      showToast("success", "Impostazioni Smart TV salvate! Le TV si aggiorneranno in automatico.");
    } catch (e: any) {
      showToast("error", e?.message || "Errore salvataggio impostazioni TV");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleMoveSlide = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= config.slides.length) return;

    const nextSlides = [...config.slides];
    const [moved] = nextSlides.splice(index, 1);
    nextSlides.splice(targetIndex, 0, moved);

    // Optimistic update
    setConfig((prev) => ({ ...prev, slides: nextSlides }));
    setReordering(true);

    try {
      const res = await fetch("/api/tv-display", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slideOrder: nextSlides.map((s) => s.id),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore riordino");
      setConfig(json.config);
    } catch (e: any) {
      showToast("error", e?.message || "Errore nel salvataggio ordine");
      await loadConfig();
    } finally {
      setReordering(false);
    }
  };

  const handleDeleteSlide = async (id: string, name: string) => {
    if (!confirm(`Rimuovere l'immagine "${name}" dallo schermo TV?`)) return;
    setDeletingId(id);
    try {
      const res = await fetch(`/api/tv-display?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore eliminazione");
      setConfig(json.config);
      showToast("success", "Immagine rimossa dallo schermo TV.");
    } catch (e: any) {
      showToast("error", e?.message || "Errore durante l'eliminazione");
    } finally {
      setDeletingId(null);
    }
  };

  const settingsDirty =
    Number(intervalInput) !== config.intervalSeconds || fitMode !== config.fitMode;

  return (
    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="p-6 border-b border-slate-100 bg-gradient-to-r from-slate-50/80 to-cyan-50/40 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-xl bg-cyan-500/10 text-cyan-700 border border-cyan-500/20 shrink-0">
            <Tv size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-bold text-slate-800">Schermo Smart TV (16:9)</h2>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                {config.slides.length === 0
                  ? "Nessuna immagine"
                  : config.slides.length === 1
                    ? "1 immagine fissa"
                    : `${config.slides.length} immagini · ogni ${config.intervalSeconds}s`}
              </span>
            </div>
            <p className="text-sm text-slate-500 mt-0.5">
              Carica una o più immagini da mostrare a schermo intero sulle Smart TV del club tramite link diretto senza login.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono text-slate-600 shadow-2xs max-w-full">
            <span className="truncate max-w-[200px] sm:max-w-[260px]" title={tvUrl}>
              {tvUrl}
            </span>
            <button
              type="button"
              onClick={handleCopyUrl}
              className="ml-1 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-sans font-bold text-[11px] transition-colors cursor-pointer"
              title="Copia link per Smart TV"
            >
              {copied ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
              {copied ? "Copiato" : "Copia"}
            </button>
          </div>

          <a
            href="/tv"
            target="_blank"
            rel="noreferrer"
            className="px-4 py-2.5 bg-brand text-white font-semibold text-xs rounded-xl hover:bg-brand-ink shadow-md shadow-brand/20 transition-all inline-flex items-center gap-2 cursor-pointer"
          >
            <Maximize2 size={15} />
            <span>Apri Schermo TV</span>
            <ExternalLink size={13} className="opacity-80" />
          </a>
        </div>
      </div>

      <div className="p-6 space-y-6">
        {/* Feedback Banner */}
        {feedback && (
          <div
            className={cn(
              "px-4 py-3 rounded-xl border text-xs font-bold flex items-center gap-2 animate-in fade-in duration-200",
              feedback.type === "success"
                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                : "bg-rose-50 border-rose-200 text-rose-800"
            )}
          >
            {feedback.type === "success" ? (
              <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
            ) : (
              <AlertTriangle size={16} className="text-rose-600 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Guide 16:9 */}
        <div className="rounded-xl border border-cyan-200/80 bg-cyan-50/50 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Info size={18} className="text-cyan-700 shrink-0 mt-0.5" />
            <div className="text-xs text-cyan-950 space-y-1">
              <p className="font-bold text-sm text-cyan-950">
                Indicazioni ideali per la visualizzazione su Smart TV (16:9)
              </p>
              <ul className="space-y-0.5 text-cyan-900/90 list-disc pl-4">
                <li>
                  <b>Risoluzione consigliata:</b> <span className="font-mono font-bold">1920 × 1080 px</span> (Full HD) oppure <span className="font-mono font-bold">3840 × 2160 px</span> (4K Ultra HD).
                </li>
                <li>
                  <b>Proporzione e orientamento:</b> <b>16:9 orizzontale</b> (su Canva scegli <i>Presentazione 16:9</i> o dimensioni personalizzate 1920×1080).
                </li>
                <li>
                  <b>Formati accettati:</b> JPG, PNG o WebP (fino a 25 MB). Tieni testi e loghi a circa <b>5% dai bordi</b> per evitare ritagli sui televisori.
                </li>
              </ul>
            </div>
          </div>
          <div className="shrink-0 flex items-center justify-center">
            <div className="w-32 aspect-video rounded-lg border-2 border-dashed border-cyan-500/60 bg-white/90 flex flex-col items-center justify-center text-cyan-800 shadow-2xs">
              <span className="text-xs font-black tracking-tight">16 : 9</span>
              <span className="text-[10px] font-mono text-cyan-600">1920 × 1080</span>
            </div>
          </div>
        </div>

        {/* Link alternativo per TV vecchie / Opera TV */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="text-slate-600">
            <span className="font-bold text-slate-800">Versione Lite per Smart TV datate (Opera / VEWD):</span>{" "}
            usa <code className="font-mono font-bold text-slate-800 bg-white px-1.5 py-0.5 rounded border border-slate-200">/tv-lite</code> (puro HTML senza JavaScript moderno)
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleCopyLiteUrl}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-bold text-[11px] transition-colors cursor-pointer"
            >
              {copiedLite ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
              {copiedLite ? "Copiato" : "Copia /tv-lite"}
            </button>
            <a
              href="/tv-lite"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 text-cyan-700 font-bold text-[11px] transition-colors cursor-pointer"
            >
              <span>Apri Lite</span>
              <ExternalLink size={12} />
            </a>
          </div>
        </div>

        {/* Upload Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (!uploading && e.dataTransfer.files?.length) {
              handleFiles(e.dataTransfer.files);
            }
          }}
          onClick={() => !uploading && fileInputRef.current?.click()}
          className={cn(
            "border-2 border-dashed rounded-2xl p-6 text-center transition-all cursor-pointer",
            uploading
              ? "border-cyan-300 bg-cyan-50/40 cursor-wait"
              : isDragging
                ? "border-brand bg-cyan-50/70 scale-[1.005]"
                : "border-slate-200 bg-slate-50/60 hover:border-brand/60 hover:bg-slate-50"
          )}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) handleFiles(e.target.files);
            }}
          />

          {uploading ? (
            <div className="flex flex-col items-center gap-2 py-2">
              <Loader2 size={28} className="text-brand animate-spin" />
              <p className="text-sm font-bold text-slate-700">{uploadProgress || "Caricamento immagine..."}</p>
              <p className="text-xs text-slate-500">Attendere qualche secondo...</p>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-1">
              <div className="w-11 h-11 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-center text-brand">
                <Upload size={20} />
              </div>
              <p className="text-sm font-bold text-slate-800">
                Trascina qui una o più immagini, oppure <span className="text-brand underline">scegli dal computer</span>
              </p>
              <p className="text-xs text-slate-500">
                Puoi caricare 1 sola immagine (fissa) oppure più immagini per la rotazione automatica su <code>/tv</code>
              </p>
            </div>
          )}
        </div>

        {/* Playback Controls */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 bg-slate-50/80 border border-slate-200/80 rounded-2xl p-4">
          {/* Interval */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <Clock size={14} className="text-brand" />
                Intervallo scorrimento immagini
              </label>
              {config.slides.length <= 1 && (
                <span className="text-[11px] font-semibold text-slate-400">
                  Attivo con 2+ immagini
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {TV_INTERVAL_PRESETS.map((sec) => {
                const active = Number(intervalInput) === sec;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => handleSavePlaybackSettings(sec, fitMode)}
                    disabled={savingSettings}
                    className={cn(
                      "px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer",
                      active
                        ? "bg-brand text-white border-brand shadow-xs"
                        : "bg-white text-slate-600 border-slate-200 hover:border-brand/50 hover:text-slate-900"
                    )}
                  >
                    {sec}s
                  </button>
                );
              })}

              <div className="flex items-center gap-1.5 ml-auto sm:ml-1">
                <input
                  type="number"
                  min={2}
                  max={600}
                  value={intervalInput}
                  onChange={(e) => setIntervalInput(e.target.value)}
                  className="w-20 px-2.5 py-1.5 text-xs font-bold text-center rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                />
                <span className="text-xs font-semibold text-slate-500">sec</span>
              </div>
            </div>
          </div>

          {/* Fit Mode & Save */}
          <div className="space-y-2.5 flex flex-col justify-between">
            <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
              <Maximize2 size={14} className="text-brand" />
              Adattamento schermo 16:9
            </label>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-xl bg-white p-1 border border-slate-200 gap-1">
                <button
                  type="button"
                  onClick={() => handleSavePlaybackSettings(Number(intervalInput), "contain")}
                  disabled={savingSettings}
                  className={cn(
                    "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
                    fitMode === "contain"
                      ? "bg-slate-800 text-white shadow-xs"
                      : "text-slate-600 hover:bg-slate-100"
                  )}
                >
                  Adatta senza tagliare
                </button>
                <button
                  type="button"
                  onClick={() => handleSavePlaybackSettings(Number(intervalInput), "cover")}
                  disabled={savingSettings}
                  className={cn(
                    "px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer",
                    fitMode === "cover"
                      ? "bg-slate-800 text-white shadow-xs"
                      : "text-slate-600 hover:bg-slate-100"
                  )}
                >
                  Riempi tutto
                </button>
              </div>

              {settingsDirty && (
                <button
                  type="button"
                  onClick={() => handleSavePlaybackSettings()}
                  disabled={savingSettings}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                >
                  {savingSettings ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                  Salva
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Uploaded Slides Grid */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <ImageIcon size={14} />
              Immagini attive su /tv ({config.slides.length})
            </h3>
            {config.slides.length > 1 && (
              <span className="text-[11px] text-slate-400">
                Usa le frecce per cambiare l&apos;ordine di scorrimento
              </span>
            )}
          </div>

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-slate-400 text-sm">
              <Loader2 size={18} className="animate-spin" />
              Caricamento immagini TV...
            </div>
          ) : config.slides.length === 0 ? (
            <div className="py-10 rounded-xl border border-slate-200 bg-slate-50/50 text-center text-sm text-slate-400">
              Nessuna immagine caricata. Carica la prima immagine 16:9 qui sopra per mostrarla subito su <code>/tv</code>.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {config.slides.map((slide, idx) => {
                const ratioInfo = analyzeAspectRatio(slide.width, slide.height);
                const isDeleting = deletingId === slide.id;
                return (
                  <div
                    key={slide.id}
                    className="rounded-2xl border border-slate-200 bg-white overflow-hidden shadow-2xs flex flex-col group"
                  >
                    {/* 16:9 Live Preview Frame */}
                    <div className="relative aspect-video bg-black overflow-hidden">
                      <img
                        src={slide.url}
                        alt={slide.name}
                        className={cn(
                          "w-full h-full",
                          fitMode === "cover" ? "object-cover" : "object-contain"
                        )}
                      />
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-black/75 text-white text-[11px] font-extrabold backdrop-blur-xs">
                        #{idx + 1}
                      </span>
                      {ratioInfo.status === "perfect" && (
                        <span className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-emerald-600/90 text-white text-[10px] font-bold flex items-center gap-1 backdrop-blur-xs">
                          <CheckCircle2 size={11} /> 16:9 OK
                        </span>
                      )}
                      {ratioInfo.status === "warning" && (
                        <span
                          className="absolute top-2 right-2 px-2 py-0.5 rounded-md bg-amber-500/95 text-white text-[10px] font-bold flex items-center gap-1 backdrop-blur-xs"
                          title={ratioInfo.message}
                        >
                          <AlertTriangle size={11} /> {ratioInfo.ratioLabel || "Controlla formato"}
                        </span>
                      )}
                    </div>

                    {/* Slide Footer */}
                    <div className="p-3 flex flex-col gap-2 flex-1 justify-between">
                      <div>
                        <p className="text-xs font-bold text-slate-800 truncate" title={slide.name}>
                          {slide.name}
                        </p>
                        <p
                          className={cn(
                            "text-[11px] mt-0.5",
                            ratioInfo.status === "warning" ? "text-amber-700 font-medium" : "text-slate-400"
                          )}
                        >
                          {ratioInfo.message}
                        </p>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                        <div className="flex items-center gap-1">
                          {config.slides.length > 1 && (
                            <>
                              <button
                                type="button"
                                disabled={idx === 0 || reordering}
                                onClick={() => handleMoveSlide(idx, -1)}
                                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                                title="Sposta prima"
                              >
                                <ArrowUp size={13} />
                              </button>
                              <button
                                type="button"
                                disabled={idx === config.slides.length - 1 || reordering}
                                onClick={() => handleMoveSlide(idx, 1)}
                                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                                title="Sposta dopo"
                              >
                                <ArrowDown size={13} />
                              </button>
                            </>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => handleDeleteSlide(slide.id, slide.name)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors cursor-pointer disabled:opacity-50"
                        >
                          {isDeleting ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                          Elimina
                        </button>
                      </div>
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
