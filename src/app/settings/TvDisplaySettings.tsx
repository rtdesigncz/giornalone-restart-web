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
  Youtube,
  Film,
  QrCode,
  Calendar,
  Eye,
  EyeOff,
  SlidersHorizontal,
  Radio,
  Megaphone,
  X,
  Plus,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DEFAULT_TV_CONFIG,
  TV_INTERVAL_PRESETS,
  TV_QR_POSITIONS,
  TvDisplayConfig,
  TvFitMode,
  TvOnlineStatus,
  TvQrPosition,
  TvSlide,
  analyzeAspectRatio,
  extractYouTubeId,
  getSlideScheduleStatus,
  getSlideScheduleSummary,
  getSlideType,
  getYouTubeThumbnail,
} from "@/lib/tvDisplay";
import TvQrBadge from "@/components/tv/TvQrBadge";

const MAX_UPLOAD_BYTES = 45 * 1024 * 1024; // 45 MB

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

function readVideoDimensions(file: File): Promise<{ width: number; height: number } | null> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const vid = document.createElement("video");
    vid.preload = "metadata";
    vid.onloadedmetadata = () => {
      const dims = { width: vid.videoWidth, height: vid.videoHeight };
      URL.revokeObjectURL(objectUrl);
      resolve(dims);
    };
    vid.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(null);
    };
    vid.src = objectUrl;
  });
}

function formatTimeIT(iso: string | null): string {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export default function TvDisplaySettings() {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [config, setConfig] = useState<TvDisplayConfig>(DEFAULT_TV_CONFIG);
  const [onlineStatus, setOnlineStatus] = useState<TvOnlineStatus>({
    onlineCount: 0,
    lastSeenAt: null,
    devices: [],
  });
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState("");
  const [savingSettings, setSavingSettings] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // General playback settings
  const [intervalInput, setIntervalInput] = useState<string>("10");
  const [fitMode, setFitMode] = useState<TvFitMode>("contain");
  const [showClock, setShowClock] = useState<boolean>(false);
  const [tickerEnabled, setTickerEnabled] = useState<boolean>(false);
  const [tickerText, setTickerText] = useState<string>("");
  const [tickerSpeed, setTickerSpeed] = useState<number>(28);
  const [isDragging, setIsDragging] = useState(false);

  // Add YouTube state
  const [ytUrl, setYtUrl] = useState("");
  const [ytName, setYtName] = useState("");
  const [ytDuration, setYtDuration] = useState("");
  const [addingYt, setAddingYt] = useState(false);

  // Slide Config Modal state
  const [editingSlide, setEditingSlide] = useState<TvSlide | null>(null);
  const [slideForm, setSlideForm] = useState({
    name: "",
    durationSeconds: "",
    startDate: "",
    endDate: "",
    startTime: "",
    endTime: "",
    qrUrl: "",
    qrLabel: "",
    qrPosition: "bottom-right" as TvQrPosition,
  });
  const [savingSlide, setSavingSlide] = useState(false);

  const [copied, setCopied] = useState(false);
  const [copiedLite, setCopiedLite] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [origin, setOrigin] = useState<string>("");

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin);
    }
    loadConfig(false);

    // Refresh "TV online" indicator every 25s
    const statusTimer = setInterval(() => {
      loadOnlineStatusOnly();
    }, 25_000);
    return () => clearInterval(statusTimer);
  }, []);

  const showToast = (type: "success" | "error", text: string) => {
    setFeedback({ type, text });
    setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  async function loadOnlineStatusOnly() {
    try {
      const res = await fetch(`/api/tv-display?includeStatus=1&t=${Date.now()}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.onlineStatus) setOnlineStatus(data.onlineStatus);
    } catch {
      // Ignore background refresh error
    }
  }

  async function loadConfig(silent = false) {
    if (!silent) setLoading(true);
    try {
      const res = await fetch(`/api/tv-display?includeStatus=1&t=${Date.now()}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Impossibile caricare la configurazione TV");
      const data = await res.json();
      setConfig(data);
      setIntervalInput(String(data.intervalSeconds || 10));
      setFitMode(data.fitMode === "cover" ? "cover" : "contain");
      setShowClock(Boolean(data.showClock));
      setTickerEnabled(Boolean(data.ticker?.enabled));
      setTickerText(data.ticker?.text || "");
      setTickerSpeed(Number(data.ticker?.speedSeconds) || 28);
      if (data.onlineStatus) setOnlineStatus(data.onlineStatus);
    } catch (e: any) {
      if (!silent) showToast("error", e?.message || "Errore nel caricamento impostazioni TV");
    } finally {
      if (!silent) setLoading(false);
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
    const allFiles = Array.from(fileList);
    const validFiles = allFiles.filter((f) => {
      const isImg =
        ["image/jpeg", "image/png", "image/webp"].includes(f.type) ||
        /\.(jpe?g|png|webp)$/i.test(f.name);
      const isVid =
        ["video/mp4", "video/webm"].includes(f.type) || /\.(mp4|webm)$/i.test(f.name);
      return isImg || isVid;
    });

    if (validFiles.length === 0) {
      showToast("error", "Formati supportati: immagini JPG, PNG, WebP o video MP4 / WebM.");
      return;
    }

    const oversized = validFiles.find((f) => f.size > MAX_UPLOAD_BYTES);
    if (oversized) {
      showToast(
        "error",
        `"${oversized.name}" supera 45 MB. Per video lunghi usa la sezione YouTube qui sotto!`
      );
      return;
    }

    setUploading(true);
    let latestConfig: TvDisplayConfig | null = null;
    let uploadedCount = 0;

    try {
      for (let i = 0; i < validFiles.length; i++) {
        const file = validFiles[i];
        const isVideo =
          ["video/mp4", "video/webm"].includes(file.type) || /\.(mp4|webm)$/i.test(file.name);

        setUploadProgress(`Caricamento ${i + 1} di ${validFiles.length}: ${file.name}...`);

        const dims = isVideo
          ? await readVideoDimensions(file)
          : await readImageDimensions(file);

        // 1. Request signed upload URL
        const signRes = await fetch("/api/tv-display", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "sign-upload",
            filename: file.name,
            contentType: file.type || (isVideo ? "video/mp4" : "image/jpeg"),
          }),
        });
        const signJson = await signRes.json();
        if (!signRes.ok) {
          throw new Error(signJson?.error || "Errore preparazione upload");
        }

        // 2. Direct upload to Supabase Storage
        const putRes = await fetch(signJson.signedUrl, {
          method: "PUT",
          headers: {
            "Content-Type": file.type || (isVideo ? "video/mp4" : "image/jpeg"),
            "x-upsert": "true",
          },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error(`Upload su storage fallito per ${file.name}`);
        }

        // 3. Register slide in config
        const regRes = await fetch("/api/tv-display", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "register-slide",
            id: signJson.id,
            path: signJson.path,
            type: isVideo ? "video" : "image",
            name: file.name,
            width: dims?.width ?? null,
            height: dims?.height ?? null,
          }),
        });
        const regJson = await regRes.json();
        if (!regRes.ok) {
          throw new Error(regJson?.error || "Errore registrazione contenuto");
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
          ? "Contenuto caricato e pubblicato su /tv!"
          : `${uploadedCount} contenuti caricati e pubblicati su /tv!`
      );
    } catch (e: any) {
      showToast("error", e?.message || "Errore durante il caricamento");
      await loadConfig(true);
    } finally {
      setUploading(false);
      setUploadProgress("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleAddYouTube = async () => {
    const ytId = extractYouTubeId(ytUrl);
    if (!ytId) {
      showToast("error", "Incolla un link YouTube valido (es. https://www.youtube.com/watch?v=... o https://youtu.be/...).");
      return;
    }

    setAddingYt(true);
    try {
      const res = await fetch("/api/tv-display", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "add-youtube",
          url: ytUrl.trim(),
          name: ytName.trim() || undefined,
          durationSeconds: ytDuration.trim() ? Number(ytDuration) : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore aggiunta video YouTube");
      setConfig(json.config);
      setYtUrl("");
      setYtName("");
      setYtDuration("");
      showToast("success", "Video YouTube aggiunto alla playlist TV!");
    } catch (e: any) {
      showToast("error", e?.message || "Errore aggiunta YouTube");
    } finally {
      setAddingYt(false);
    }
  };

  const handleSaveGlobalSettings = async (overrides?: {
    intervalSeconds?: number;
    fitMode?: TvFitMode;
    showClock?: boolean;
    tickerEnabled?: boolean;
    tickerText?: string;
    tickerSpeed?: number;
  }) => {
    const parsedInterval = Math.max(
      2,
      Math.min(600, Math.round(Number(overrides?.intervalSeconds ?? intervalInput) || 10))
    );
    const nextFit = overrides?.fitMode ?? fitMode;
    const nextClock = overrides?.showClock ?? showClock;
    const nextTickerEnabled = overrides?.tickerEnabled ?? tickerEnabled;
    const nextTickerText = overrides?.tickerText ?? tickerText;
    const nextTickerSpeed = overrides?.tickerSpeed ?? tickerSpeed;

    setIntervalInput(String(parsedInterval));
    setFitMode(nextFit);
    setShowClock(nextClock);
    setTickerEnabled(nextTickerEnabled);
    setTickerText(nextTickerText);
    setTickerSpeed(nextTickerSpeed);
    setSavingSettings(true);

    try {
      const res = await fetch("/api/tv-display", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          intervalSeconds: parsedInterval,
          fitMode: nextFit,
          showClock: nextClock,
          ticker: {
            enabled: nextTickerEnabled,
            text: nextTickerText,
            speedSeconds: nextTickerSpeed,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore salvataggio");
      setConfig(json.config);
      showToast("success", "Impostazioni Smart TV salvate!");
    } catch (e: any) {
      showToast("error", e?.message || "Errore salvataggio impostazioni TV");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleToggleSlideEnabled = async (slide: TvSlide) => {
    const nextEnabled = slide.enabled === false ? true : false;
    setTogglingId(slide.id);
    // Optimistic
    setConfig((prev) => ({
      ...prev,
      slides: prev.slides.map((s) => (s.id === slide.id ? { ...s, enabled: nextEnabled } : s)),
    }));

    try {
      const res = await fetch("/api/tv-display", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          updateSlide: { id: slide.id, patch: { enabled: nextEnabled } },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore aggiornamento");
      setConfig(json.config);
    } catch (e: any) {
      showToast("error", e?.message || "Errore cambio stato");
      await loadConfig(true);
    } finally {
      setTogglingId(null);
    }
  };

  const openEditSlide = (slide: TvSlide) => {
    setEditingSlide(slide);
    setSlideForm({
      name: slide.name || "",
      durationSeconds: slide.durationSeconds ? String(slide.durationSeconds) : "",
      startDate: slide.startDate || "",
      endDate: slide.endDate || "",
      startTime: slide.startTime || "",
      endTime: slide.endTime || "",
      qrUrl: slide.qrUrl || "",
      qrLabel: slide.qrLabel || "",
      qrPosition: slide.qrPosition || "bottom-right",
    });
  };

  const handleSaveSlideConfig = async () => {
    if (!editingSlide) return;
    setSavingSlide(true);
    try {
      const res = await fetch("/api/tv-display", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          updateSlide: {
            id: editingSlide.id,
            patch: {
              name: slideForm.name.trim() || editingSlide.name,
              durationSeconds: slideForm.durationSeconds.trim()
                ? Number(slideForm.durationSeconds)
                : null,
              startDate: slideForm.startDate || null,
              endDate: slideForm.endDate || null,
              startTime: slideForm.startTime || null,
              endTime: slideForm.endTime || null,
              qrUrl: slideForm.qrUrl.trim() || null,
              qrLabel: slideForm.qrLabel.trim() || null,
              qrPosition: slideForm.qrPosition,
            },
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore salvataggio slide");
      setConfig(json.config);
      setEditingSlide(null);
      showToast("success", "Impostazioni slide salvate!");
    } catch (e: any) {
      showToast("error", e?.message || "Errore salvataggio impostazioni slide");
    } finally {
      setSavingSlide(false);
    }
  };

  const handleMoveSlide = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= config.slides.length) return;

    const nextSlides = [...config.slides];
    const [moved] = nextSlides.splice(index, 1);
    nextSlides.splice(targetIndex, 0, moved);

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
      await loadConfig(true);
    } finally {
      setReordering(false);
    }
  };

  const handleDeleteSlide = async (id: string, name: string) => {
    if (!confirm(`Eliminare definitivamente "${name}" dallo schermo TV?`)) return;
    setDeletingId(id);
    try {
      const res = await fetch(`/api/tv-display?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore eliminazione");
      setConfig(json.config);
      showToast("success", "Contenuto eliminato definitivamente.");
    } catch (e: any) {
      showToast("error", e?.message || "Errore durante l'eliminazione");
    } finally {
      setDeletingId(null);
    }
  };

  const activeNowCount = config.slides.filter((s) => getSlideScheduleStatus(s).active).length;
  const ytPreviewId = extractYouTubeId(ytUrl);

  const settingsDirty =
    Number(intervalInput) !== config.intervalSeconds ||
    fitMode !== config.fitMode ||
    showClock !== config.showClock ||
    tickerEnabled !== config.ticker.enabled ||
    tickerText.trim() !== (config.ticker.text || "").trim() ||
    tickerSpeed !== config.ticker.speedSeconds;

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
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-cyan-50 text-cyan-800 border border-cyan-200">
                {activeNowCount === 0
                  ? "Nessuna attiva ora"
                  : activeNowCount === 1
                    ? "1 attiva ora (fissa)"
                    : `${activeNowCount} attive ora`}
              </span>

              {/* Online TV Status Pill */}
              <span
                className={cn(
                  "inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full border",
                  onlineStatus.onlineCount > 0
                    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                    : "bg-slate-100 text-slate-500 border-slate-200"
                )}
                title={
                  onlineStatus.lastSeenAt
                    ? `Ultimo collegamento TV: ${formatTimeIT(onlineStatus.lastSeenAt)}`
                    : "Nessuna TV connessa negli ultimi 90 secondi"
                }
              >
                <span
                  className={cn(
                    "w-2 h-2 rounded-full",
                    onlineStatus.onlineCount > 0 ? "bg-emerald-500 animate-pulse" : "bg-slate-400"
                  )}
                />
                <Radio size={11} />
                {onlineStatus.onlineCount > 0
                  ? `${onlineStatus.onlineCount} TV online`
                  : "Nessuna TV online"}
                {onlineStatus.lastSeenAt && (
                  <span className="font-normal opacity-80">
                    · {formatTimeIT(onlineStatus.lastSeenAt)}
                  </span>
                )}
              </span>
            </div>
            <p className="text-sm text-slate-500 mt-0.5">
              Gestisci immagini, video MP4, YouTube, programmazione, orologio, QR Code e avvisi scorrevoli per le Smart TV.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-mono text-slate-600 shadow-2xs max-w-full">
            <span className="truncate max-w-[180px] sm:max-w-[240px]" title={tvUrl}>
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
                  <b>Immagini ideali:</b> <span className="font-mono font-bold">1920 × 1080 px</span> (Full HD) o <span className="font-mono font-bold">3840 × 2160 px</span> (4K), formato <b>16:9 orizzontale</b> (JPG, PNG, WebP).
                </li>
                <li>
                  <b>Video MP4 brevi:</b> fino a <b>45 MB</b> (spot/reel da 10–40 sec). Per <b>video lunghi</b> usa il box YouTube qui sotto (consumo zero, anche video &quot;Non in elenco&quot;).
                </li>
                <li>
                  <b>Margine sicuro:</b> tieni testi e loghi a ~5% dai bordi per evitare tagli sui televisori.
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
            usa <code className="font-mono font-bold text-slate-800 bg-white px-1.5 py-0.5 rounded border border-slate-200">/tv-lite</code> (solo immagini attive in puro HTML)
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

        {/* Upload Area + Add YouTube */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Upload Images / MP4 */}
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
              "xl:col-span-7 border-2 border-dashed rounded-2xl p-5 text-center transition-all cursor-pointer flex flex-col items-center justify-center",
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
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) handleFiles(e.target.files);
              }}
            />

            {uploading ? (
              <div className="flex flex-col items-center gap-2 py-2">
                <Loader2 size={28} className="text-brand animate-spin" />
                <p className="text-sm font-bold text-slate-700">
                  {uploadProgress || "Caricamento file..."}
                </p>
                <p className="text-xs text-slate-500">Attendere qualche secondo...</p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2 py-1">
                <div className="w-11 h-11 rounded-2xl bg-white border border-slate-200 shadow-xs flex items-center justify-center text-brand">
                  <Upload size={20} />
                </div>
                <p className="text-sm font-bold text-slate-800">
                  Trascina immagini o video MP4, oppure <span className="text-brand underline">scegli file</span>
                </p>
                <p className="text-xs text-slate-500">
                  JPG, PNG, WebP o MP4 brevi (max 45 MB) · Riproduzione automatica muta su TV
                </p>
              </div>
            )}
          </div>

          {/* Add YouTube Video */}
          <div className="xl:col-span-5 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 flex flex-col justify-between gap-3">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-red-50 text-red-600 border border-red-200">
                <Youtube size={16} />
              </div>
              <div>
                <h3 className="text-xs font-extrabold text-slate-800 uppercase tracking-wide">
                  Aggiungi Video YouTube (anche lunghi)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Zero consumo spazio · Supporta anche video &quot;Non in elenco&quot;
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <input
                type="text"
                placeholder="Incolla link YouTube (https://youtu.be/...)"
                value={ytUrl}
                onChange={(e) => setYtUrl(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
              />
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="text"
                  placeholder="Titolo (opzionale)"
                  value={ytName}
                  onChange={(e) => setYtName(e.target.value)}
                  className="col-span-2 px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                />
                <input
                  type="number"
                  min={5}
                  max={3600}
                  placeholder="Sec (tutto)"
                  title="Durata in secondi: lascia vuoto per riprodurre l'intero video"
                  value={ytDuration}
                  onChange={(e) => setYtDuration(e.target.value)}
                  className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              {ytPreviewId ? (
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={getYouTubeThumbnail(ytPreviewId)}
                    alt="Anteprima YouTube"
                    className="w-12 h-7 object-cover rounded border border-slate-200 shrink-0"
                  />
                  <span className="text-[11px] font-bold text-emerald-700 truncate">
                    Video riconosciuto
                  </span>
                </div>
              ) : (
                <span className="text-[11px] text-slate-400">
                  Lascia &quot;Sec&quot; vuoto per farlo finire
                </span>
              )}

              <button
                type="button"
                disabled={addingYt || !ytPreviewId}
                onClick={handleAddYouTube}
                className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
              >
                {addingYt ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                Aggiungi
              </button>
            </div>
          </div>
        </div>

        {/* Playback + Clock + Ticker Settings */}
        <div className="rounded-2xl bg-slate-50/80 border border-slate-200/80 p-4 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Default Interval */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <Clock size={14} className="text-brand" />
                Intervallo predefinito
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {TV_INTERVAL_PRESETS.map((sec) => {
                  const active = Number(intervalInput) === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => handleSaveGlobalSettings({ intervalSeconds: sec })}
                      disabled={savingSettings}
                      className={cn(
                        "px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer",
                        active
                          ? "bg-brand text-white border-brand shadow-xs"
                          : "bg-white text-slate-600 border-slate-200 hover:border-brand/50 hover:text-slate-900"
                      )}
                    >
                      {sec}s
                    </button>
                  );
                })}
                <div className="flex items-center gap-1 ml-1">
                  <input
                    type="number"
                    min={2}
                    max={600}
                    value={intervalInput}
                    onChange={(e) => setIntervalInput(e.target.value)}
                    className="w-16 px-2 py-1.5 text-xs font-bold text-center rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                  />
                  <span className="text-[11px] font-semibold text-slate-500">s</span>
                </div>
              </div>
            </div>

            {/* Fit Mode */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <Maximize2 size={14} className="text-brand" />
                Adattamento 16:9
              </label>
              <div className="inline-flex rounded-xl bg-white p-1 border border-slate-200 gap-1">
                <button
                  type="button"
                  onClick={() => handleSaveGlobalSettings({ fitMode: "contain" })}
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
                  onClick={() => handleSaveGlobalSettings({ fitMode: "cover" })}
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
            </div>

            {/* Clock Toggle */}
            <div className="space-y-2">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <Clock size={14} className="text-brand" />
                Orologio in sovrimpressione
              </label>
              <button
                type="button"
                disabled={savingSettings}
                onClick={() => handleSaveGlobalSettings({ showClock: !showClock })}
                className={cn(
                  "w-full sm:w-auto px-3.5 py-2 rounded-xl border text-xs font-bold inline-flex items-center justify-between gap-3 transition-all cursor-pointer",
                  showClock
                    ? "bg-emerald-50 border-emerald-300 text-emerald-800"
                    : "bg-white border-slate-200 text-slate-600 hover:bg-slate-100"
                )}
              >
                <span>{showClock ? "Orologio e data ATTIVI" : "Orologio nascosto"}</span>
                <span
                  className={cn(
                    "w-9 h-5 rounded-full relative transition-colors inline-block",
                    showClock ? "bg-emerald-500" : "bg-slate-300"
                  )}
                >
                  <span
                    className={cn(
                      "w-4 h-4 rounded-full bg-white shadow-xs absolute top-0.5 transition-all",
                      showClock ? "left-[18px]" : "left-0.5"
                    )}
                  />
                </span>
              </button>
            </div>
          </div>

          {/* Scrolling Ticker Bar Config */}
          <div className="pt-4 border-t border-slate-200/80 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <Megaphone size={14} className="text-brand" />
                Striscia di avvisi scorrevoli in basso (Ticker)
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={() => handleSaveGlobalSettings({ tickerEnabled: !tickerEnabled })}
                  className={cn(
                    "px-3 py-1 rounded-full text-[11px] font-extrabold border transition-all cursor-pointer inline-flex items-center gap-2",
                    tickerEnabled
                      ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                      : "bg-white text-slate-500 border-slate-200 hover:bg-slate-100"
                  )}
                >
                  <span>{tickerEnabled ? "ATTIVO" : "DISATTIVO"}</span>
                  <span
                    className={cn(
                      "w-7 h-4 rounded-full relative transition-colors inline-block",
                      tickerEnabled ? "bg-emerald-500" : "bg-slate-300"
                    )}
                  >
                    <span
                      className={cn(
                        "w-3 h-3 rounded-full bg-white shadow-xs absolute top-0.5 transition-all",
                        tickerEnabled ? "left-[14px]" : "left-0.5"
                      )}
                    />
                  </span>
                </button>

                <div className="inline-flex rounded-lg bg-white p-0.5 border border-slate-200 text-[11px] font-bold">
                  {[
                    { label: "Lento", sec: 42 },
                    { label: "Normale", sec: 28 },
                    { label: "Veloce", sec: 18 },
                  ].map((opt) => (
                    <button
                      key={opt.sec}
                      type="button"
                      disabled={savingSettings}
                      onClick={() => handleSaveGlobalSettings({ tickerSpeed: opt.sec })}
                      className={cn(
                        "px-2 py-1 rounded-md transition-colors cursor-pointer",
                        tickerSpeed === opt.sec
                          ? "bg-slate-800 text-white"
                          : "text-slate-500 hover:text-slate-800"
                      )}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={tickerText}
                onChange={(e) => setTickerText(e.target.value)}
                placeholder="Es. Prossima sessione visite mediche il 18/12 — prenotazioni in reception  •  Chiusura festiva 25-26 dicembre"
                className="flex-1 px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
              />
              <button
                type="button"
                disabled={savingSettings || (!settingsDirty && !(tickerText.trim() && !tickerEnabled))}
                onClick={() => {
                  const autoEnable = !tickerEnabled && Boolean(tickerText.trim());
                  handleSaveGlobalSettings(autoEnable ? { tickerEnabled: true } : undefined);
                }}
                className={cn(
                  "px-4 py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition-all shrink-0",
                  settingsDirty || (tickerText.trim() && !tickerEnabled)
                    ? "bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                    : "bg-slate-200 text-slate-400 cursor-not-allowed"
                )}
              >
                {savingSettings ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                {tickerText.trim() && !tickerEnabled ? "Attiva e Salva" : "Salva impostazioni"}
              </button>
            </div>
          </div>
        </div>

        {/* Uploaded Slides Grid */}
        <div className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
              <ImageIcon size={14} />
              Palinsesto TV ({config.slides.length} totali · {activeNowCount} attive adesso)
            </h3>
            {config.slides.length > 0 && (
              <span className="text-[11px] text-slate-400">
                Usa l&apos;interruttore per accendere/spegnere, oppure &quot;Configura&quot; per date, orari, durata e QR Code
              </span>
            )}
          </div>

          {loading ? (
            <div className="py-10 flex items-center justify-center gap-2 text-slate-400 text-sm">
              <Loader2 size={18} className="animate-spin" />
              Caricamento palinsesto TV...
            </div>
          ) : config.slides.length === 0 ? (
            <div className="py-10 rounded-xl border border-slate-200 bg-slate-50/50 text-center text-sm text-slate-400">
              Nessun contenuto caricato. Carica un&apos;immagine, un MP4 o aggiungi un video YouTube qui sopra.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {config.slides.map((slide, idx) => {
                const sType = getSlideType(slide);
                const status = getSlideScheduleStatus(slide);
                const scheduleSummary = getSlideScheduleSummary(slide);
                const ratioInfo =
                  sType === "image" ? analyzeAspectRatio(slide.width, slide.height) : null;
                const isDeleting = deletingId === slide.id;
                const isEnabled = slide.enabled !== false;

                return (
                  <div
                    key={slide.id}
                    className={cn(
                      "rounded-2xl border bg-white overflow-hidden shadow-2xs flex flex-col transition-all",
                      status.active
                        ? "border-slate-200"
                        : "border-slate-200/80 opacity-75 bg-slate-50/40"
                    )}
                  >
                    {/* 16:9 Live Preview Frame */}
                    <div className="relative aspect-video bg-black overflow-hidden">
                      {sType === "image" && (
                        <img
                          src={slide.url}
                          alt={slide.name}
                          className={cn(
                            "w-full h-full",
                            fitMode === "cover" ? "object-cover" : "object-contain",
                            !isEnabled && "grayscale opacity-60"
                          )}
                        />
                      )}
                      {sType === "video" && (
                        <video
                          src={slide.url}
                          muted
                          playsInline
                          preload="metadata"
                          className={cn(
                            "w-full h-full",
                            fitMode === "cover" ? "object-cover" : "object-contain",
                            !isEnabled && "grayscale opacity-60"
                          )}
                        />
                      )}
                      {sType === "youtube" && slide.youtubeId && (
                        <img
                          src={getYouTubeThumbnail(slide.youtubeId)}
                          alt={slide.name}
                          className={cn(
                            "w-full h-full object-cover",
                            !isEnabled && "grayscale opacity-60"
                          )}
                        />
                      )}

                      {/* Top-left Order + Type Badge */}
                      <div className="absolute top-2 left-2 flex items-center gap-1">
                        <span className="px-2 py-0.5 rounded-md bg-black/75 text-white text-[11px] font-extrabold backdrop-blur-xs">
                          #{idx + 1}
                        </span>
                        {sType === "video" && (
                          <span className="px-2 py-0.5 rounded-md bg-indigo-600/90 text-white text-[10px] font-extrabold flex items-center gap-1">
                            <Film size={10} /> MP4
                          </span>
                        )}
                        {sType === "youtube" && (
                          <span className="px-2 py-0.5 rounded-md bg-red-600/95 text-white text-[10px] font-extrabold flex items-center gap-1">
                            <Youtube size={10} /> YOUTUBE
                          </span>
                        )}
                      </div>

                      {/* Top-right Status Badge */}
                      <div className="absolute top-2 right-2 flex items-center gap-1">
                        <span
                          className={cn(
                            "px-2 py-0.5 rounded-md text-[10px] font-extrabold backdrop-blur-xs",
                            status.reason === "active"
                              ? "bg-emerald-600/90 text-white"
                              : status.reason === "disabled"
                                ? "bg-slate-700/90 text-white"
                                : status.reason === "scheduled_future"
                                  ? "bg-blue-600/90 text-white"
                                  : status.reason === "outside_hours"
                                    ? "bg-amber-500/95 text-white"
                                    : "bg-rose-600/90 text-white"
                          )}
                        >
                          {status.badge}
                        </span>
                      </div>

                      {/* Bottom-right QR indicator on preview */}
                      {slide.qrUrl && (
                        <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md bg-white/95 text-slate-900 text-[10px] font-extrabold flex items-center gap-1 shadow-sm">
                          <QrCode size={11} className="text-cyan-700" /> QR attivo
                        </span>
                      )}
                    </div>

                    {/* Slide Footer */}
                    <div className="p-3 flex flex-col gap-2.5 flex-1 justify-between">
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-xs font-bold text-slate-800 truncate" title={slide.name}>
                            {slide.name}
                          </p>
                          {/* Quick ON/OFF toggle */}
                          <button
                            type="button"
                            disabled={togglingId === slide.id}
                            onClick={() => handleToggleSlideEnabled(slide)}
                            className={cn(
                              "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold border transition-all cursor-pointer shrink-0",
                              isEnabled
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                                : "bg-slate-100 text-slate-500 border-slate-200 hover:bg-slate-200"
                            )}
                            title={isEnabled ? "Nascondi temporaneamente dalla TV" : "Attiva sulla TV"}
                          >
                            {isEnabled ? <Eye size={11} /> : <EyeOff size={11} />}
                            {isEnabled ? "ON" : "OFF"}
                          </button>
                        </div>

                        {/* Format info (for images) */}
                        {ratioInfo && (
                          <p
                            className={cn(
                              "text-[11px]",
                              ratioInfo.status === "warning"
                                ? "text-amber-700 font-medium"
                                : "text-slate-400"
                            )}
                          >
                            {ratioInfo.message}
                          </p>
                        )}

                        {/* Active metadata chips (duration, schedule, QR) */}
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10px] font-bold">
                            <Clock size={10} />
                            {slide.durationSeconds
                              ? `${slide.durationSeconds}s`
                              : sType === "image"
                                ? `Default (${config.intervalSeconds}s)`
                                : "Durata video"}
                          </span>

                          {scheduleSummary && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-bold">
                              <Calendar size={10} />
                              {scheduleSummary}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Actions Row */}
                      <div className="flex items-center justify-between pt-2 border-t border-slate-100 gap-1.5">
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

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditSlide(slide)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold text-cyan-800 bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 transition-colors cursor-pointer"
                            title="Imposta durata, programmazione date/orari e QR Code"
                          >
                            <SlidersHorizontal size={13} />
                            Configura
                          </button>

                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => handleDeleteSlide(slide.id, slide.name)}
                            className="p-1.5 rounded-lg text-rose-600 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-colors cursor-pointer disabled:opacity-50"
                            title="Elimina definitivamente"
                          >
                            {isDeleting ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Trash2 size={14} />
                            )}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* SLIDE CONFIGURATION MODAL */}
      {editingSlide && (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-in fade-in duration-150"
          onClick={() => setEditingSlide(null)}
        >
          <div
            className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="p-2 rounded-xl bg-cyan-50 text-cyan-700 border border-cyan-200">
                  <SlidersHorizontal size={17} />
                </div>
                <div className="min-w-0">
                  <h3 className="font-bold text-slate-900 text-base truncate">
                    Configura Slide TV
                  </h3>
                  <p className="text-xs text-slate-500 truncate">{editingSlide.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingSlide(null)}
                className="p-1.5 rounded-xl text-slate-400 hover:bg-slate-200/60 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 overflow-y-auto">
              {/* Name & Custom Duration */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    Nome / Etichetta
                  </label>
                  <input
                    type="text"
                    value={slideForm.name}
                    onChange={(e) => setSlideForm((p) => ({ ...p, name: e.target.value }))}
                    className="w-full px-3.5 py-2 text-xs font-semibold rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                    Durata (secondi)
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={3600}
                    placeholder={
                      getSlideType(editingSlide) === "image"
                        ? `Default (${config.intervalSeconds}s)`
                        : "Fine video"
                    }
                    value={slideForm.durationSeconds}
                    onChange={(e) =>
                      setSlideForm((p) => ({ ...p, durationSeconds: e.target.value }))
                    }
                    className="w-full px-3.5 py-2 text-xs font-bold rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                  />
                </div>
              </div>

              {/* Scheduling */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <Calendar size={14} className="text-brand" />
                    Programmazione Date e Fascia Oraria (opzionale)
                  </h4>
                  {(slideForm.startDate ||
                    slideForm.endDate ||
                    slideForm.startTime ||
                    slideForm.endTime) && (
                    <button
                      type="button"
                      onClick={() =>
                        setSlideForm((p) => ({
                          ...p,
                          startDate: "",
                          endDate: "",
                          startTime: "",
                          endTime: "",
                        }))
                      }
                      className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                    >
                      Pulisci
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-slate-500 uppercase">
                      Mostra dal
                    </label>
                    <input
                      type="date"
                      value={slideForm.startDate}
                      onChange={(e) =>
                        setSlideForm((p) => ({ ...p, startDate: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-slate-500 uppercase">
                      Fino al
                    </label>
                    <input
                      type="date"
                      value={slideForm.endDate}
                      onChange={(e) =>
                        setSlideForm((p) => ({ ...p, endDate: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-slate-500 uppercase">
                      Dalle ore
                    </label>
                    <input
                      type="time"
                      value={slideForm.startTime}
                      onChange={(e) =>
                        setSlideForm((p) => ({ ...p, startTime: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-slate-500 uppercase">
                      Alle ore
                    </label>
                    <input
                      type="time"
                      value={slideForm.endTime}
                      onChange={(e) =>
                        setSlideForm((p) => ({ ...p, endTime: e.target.value }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-slate-500">
                  Se lasci vuoto, la slide sarà sempre visibile (finché è su ON).
                </p>
              </div>

              {/* Optional QR Code Overlay */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-extrabold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                    <QrCode size={14} className="text-brand" />
                    QR Code in sovrimpressione (opzionale)
                  </h4>
                  {slideForm.qrUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        setSlideForm((p) => ({ ...p, qrUrl: "", qrLabel: "" }))
                      }
                      className="text-[11px] font-bold text-rose-600 hover:underline cursor-pointer"
                    >
                      Rimuovi QR
                    </button>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row gap-4 items-start">
                  <div className="flex-1 w-full space-y-2.5">
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold text-slate-500 uppercase">
                        Link da aprire con lo smartphone
                      </label>
                      <input
                        type="url"
                        placeholder="Es. https://wa.me/39... oppure link recensioni Google"
                        value={slideForm.qrUrl}
                        onChange={(e) =>
                          setSlideForm((p) => ({ ...p, qrUrl: e.target.value }))
                        }
                        className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 uppercase">
                          Scritta sotto il QR (opzionale)
                        </label>
                        <input
                          type="text"
                          maxLength={45}
                          placeholder="Es. Scansiona per prenotare"
                          value={slideForm.qrLabel}
                          onChange={(e) =>
                            setSlideForm((p) => ({ ...p, qrLabel: e.target.value }))
                          }
                          className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="text-[10px] font-bold text-slate-500 uppercase">
                          Posizione sullo schermo
                        </label>
                        <select
                          value={slideForm.qrPosition}
                          onChange={(e) =>
                            setSlideForm((p) => ({
                              ...p,
                              qrPosition: e.target.value as TvQrPosition,
                            }))
                          }
                          className="w-full px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-brand/20 focus:border-brand"
                        >
                          {TV_QR_POSITIONS.map((pos) => (
                            <option key={pos.value} value={pos.value}>
                              {pos.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Live QR Preview */}
                  {slideForm.qrUrl.trim() && (
                    <div className="shrink-0 self-center sm:self-start">
                      <TvQrBadge
                        url={slideForm.qrUrl}
                        label={slideForm.qrLabel}
                        size={96}
                        compact
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setEditingSlide(null)}
                className="px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-200/70 rounded-xl transition-colors cursor-pointer"
              >
                Annulla
              </button>
              <button
                type="button"
                disabled={savingSlide}
                onClick={handleSaveSlideConfig}
                className="px-5 py-2 text-xs font-bold text-white bg-brand hover:bg-brand-ink rounded-xl shadow-md transition-all inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {savingSlide ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
                Salva Slide
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
