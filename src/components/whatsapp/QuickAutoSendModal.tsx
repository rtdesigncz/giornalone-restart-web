"use client";

import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import {
  X,
  Send,
  Square,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  QrCode,
  ShieldAlert,
  Clock,
  ExternalLink,
  RotateCcw,
  Save,
  FlaskConical,
  Wifi,
  WifiOff,
  Check,
  CheckCheck,
  Download,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  WhatsAppSourceType,
  WhatsAppContactItem,
  SOURCE_PLACEHOLDERS,
  loadSavedTemplate,
  saveTemplate,
  resetTemplate,
  renderWhatsAppTemplate,
  markSourceRecordSent,
} from "@/lib/whatsappTemplates";
import {
  WhatsAppEngineMode,
  detectWhatsAppEngine,
  getWhatsAppSentSourceIds,
  getWhatsAppStatus,
  startWhatsAppSend,
  stopWhatsAppSend,
} from "@/lib/whatsappTransport";

interface QuickAutoSendModalProps {
  isOpen: boolean;
  onClose: () => void;
  sourceType: Exclude<WhatsAppSourceType, "csv">;
  title: string;
  subtitle: string;
  contacts: WhatsAppContactItem[];
  centerHref: string;
  onRecordSynced?: (sourceId: string) => void;
  onCompleteRefresh?: () => void;
}

interface QuickJobStatus {
  state: string;
  is_running: boolean;
  status_message: string;
  current_index: number;
  total: number;
  sent: number;
  invalid_number: number;
  errors: number;
  countdown_seconds: number;
  results: Array<{
    timestamp: string;
    phone: string;
    name: string;
    status: string;
    error: string;
    message: string;
    source_id?: string;
  }>;
}

export default function QuickAutoSendModal({
  isOpen,
  onClose,
  sourceType,
  title,
  subtitle,
  contacts: initialContacts,
  centerHref,
  onRecordSynced,
  onCompleteRefresh,
}: QuickAutoSendModalProps) {
  const [mounted, setMounted] = useState(false);
  const [engineMode, setEngineMode] = useState<WhatsAppEngineMode>("offline");
  const [serviceOnline, setServiceOnline] = useState<boolean | null>(null);
  const [engineLabel, setEngineLabel] = useState<string>("");
  const [chromeSameWindow, setChromeSameWindow] = useState(false);
  const [chromeCdpConnected, setChromeCdpConnected] = useState(false);

  const [items, setItems] = useState<WhatsAppContactItem[]>([]);
  const [template, setTemplate] = useState("");
  const [templateSavedToast, setTemplateSavedToast] = useState(false);
  const [delayPreset, setDelayPreset] = useState<"fast" | "recommended">("fast");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [jobStartedHere, setJobStartedHere] = useState(false);
  const [jobStatus, setJobStatus] = useState<QuickJobStatus | null>(null);
  const syncedIdsRef = useRef<Set<string>>(new Set());
  const wasRunningRef = useRef(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const checkHealth = useCallback(async () => {
    const info = await detectWhatsAppEngine();
    setEngineMode(info.mode);
    setServiceOnline(info.online);
    setEngineLabel(info.label);
    setChromeSameWindow(info.chromeSameWindow);
    setChromeCdpConnected(info.chromeCdpConnected);
    return info;
  }, []);

  // CRITICAL: Initialize modal ONLY when transitioning from closed -> open!
  // Never reset when `initialContacts` updates mid-send after `onRecordSynced` updates parent state.
  useEffect(() => {
    if (!isOpen) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    setItems(initialContacts);
    setTemplate(loadSavedTemplate(sourceType));
    setErrorMsg(null);
    setJobStartedHere(false);
    setJobStatus(null);
    syncedIdsRef.current = new Set();
    wasRunningRef.current = false;

    checkHealth().then(async (info) => {
      if (!info.online) return;

      // Cross-check extension local sent log so any previously sent source_id is NEVER sent twice
      const extSentIds = await getWhatsAppSentSourceIds(info.mode);
      if (extSentIds.size > 0) {
        setItems((prev) =>
          prev.map((c) =>
            c.source_id && extSentIds.has(c.source_id) && c.status !== "already_sent"
              ? { ...c, status: "already_sent", reason: "Già inviato (log estensione)", selected: false }
              : c
          )
        );
      }

      // If a job is already running in the extension/service, attach to its live progress
      const existing = await getWhatsAppStatus(info.mode);
      if (existing && existing.is_running) {
        wasRunningRef.current = true;
        setJobStartedHere(true);
        setJobStatus(existing);
      }
    });
  }, [isOpen, initialContacts, sourceType, checkHealth]);

  // Listen to real-time sync confirmations pushed by bridge.js
  useEffect(() => {
    if (!isOpen) return;
    const onMsg = (event: MessageEvent) => {
      if (event.source !== window) return;
      if (event.data?.source === "GIORNALONE_WA_EXT" && event.data?.type === "RECORDS_SYNCED") {
        const syncedItems = Array.isArray(event.data.items) ? event.data.items : [];
        for (const it of syncedItems) {
          if (it?.source_id) {
            syncedIdsRef.current.add(String(it.source_id));
            if (onRecordSynced) onRecordSynced(String(it.source_id));
          }
        }
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [isOpen, onRecordSynced]);

  const syncNewSentResults = useCallback(
    async (results: QuickJobStatus["results"]) => {
      for (const r of results) {
        if (r.status === "SENT" && r.source_id && !syncedIdsRef.current.has(r.source_id)) {
          syncedIdsRef.current.add(r.source_id);
          const ok = await markSourceRecordSent(sourceType, r.source_id);
          if (ok && onRecordSynced) {
            onRecordSynced(r.source_id);
          }
        }
      }
    },
    [sourceType, onRecordSynced]
  );

  // Poll job status while running
  useEffect(() => {
    if (!isOpen || !jobStartedHere) return;
    let active = true;

    const poll = async () => {
      try {
        const data: QuickJobStatus | null = await getWhatsAppStatus(engineMode);
        if (!data || !active) return;
        setJobStatus(data);

        if (data.results && data.results.length > 0) {
          await syncNewSentResults(data.results);
        }

        if (wasRunningRef.current && !data.is_running) {
          wasRunningRef.current = false;
          if (onCompleteRefresh) onCompleteRefresh();
        } else if (data.is_running) {
          wasRunningRef.current = true;
        }
      } catch {
        // Ignore transient errors
      }
    };

    poll();
    const id = setInterval(poll, 1000);
    return () => {
      active = false;
      clearInterval(id);
    };
  }, [isOpen, jobStartedHere, engineMode, syncNewSentResults, onCompleteRefresh]);

  const selectedItems = useMemo(
    () => items.filter((c) => c.selected && c.phone),
    [items]
  );

  const previewSample = useMemo(() => {
    const first = selectedItems[0] || items[0];
    if (!first) return template;
    return renderWhatsAppTemplate(template, first.row, "nome", true);
  }, [template, selectedItems, items]);

  const toggleItem = (idx: number) => {
    setItems((prev) =>
      prev.map((c) =>
        c.row_index === idx && c.phone ? { ...c, selected: !c.selected } : c
      )
    );
  };

  const handleSaveTemplate = () => {
    saveTemplate(sourceType, template);
    setTemplateSavedToast(true);
    setTimeout(() => setTemplateSavedToast(false), 2000);
  };

  const handleResetTemplate = () => {
    setTemplate(resetTemplate(sourceType));
  };

  const handleStart = async (limit: number | null) => {
    setErrorMsg(null);
    if (selectedItems.length === 0) {
      setErrorMsg("Seleziona almeno un contatto con numero valido.");
      return;
    }
    if (!template.trim()) {
      setErrorMsg("Il testo del messaggio non può essere vuoto.");
      return;
    }

    const minDelay = delayPreset === "fast" ? 5 : 8;
    const maxDelay = delayPreset === "fast" ? 10 : 18;

    const result = await startWhatsAppSend(engineMode, {
      contacts: selectedItems,
      template,
      name_col: "nome",
      replace_placeholders: true,
      min_delay: minDelay,
      max_delay: maxDelay,
      long_pause_every: 20,
      limit,
      job_type: sourceType,
    });

    if (!result.ok) {
      setErrorMsg(result.error || "Errore avvio invio automatico.");
      if (result.serviceOffline) setServiceOnline(false);
      return;
    }
    wasRunningRef.current = true;
    setJobStartedHere(true);
    if (result.status) setJobStatus(result.status);
  };

  const handleStop = async () => {
    await stopWhatsAppSend(engineMode);
  };

  if (!mounted || !isOpen) return null;

  const isRunning = Boolean(jobStatus?.is_running);
  const processed =
    (jobStatus?.sent || 0) +
    (jobStatus?.invalid_number || 0) +
    (jobStatus?.errors || 0);
  const pct =
    jobStatus && jobStatus.total > 0
      ? Math.min(100, Math.round((processed / jobStatus.total) * 100))
      : 0;

  return createPortal(
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 md:p-6">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50/70">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-emerald-100 text-emerald-700">
                <Send size={18} />
              </span>
              <h2 className="text-base md:text-lg font-extrabold text-slate-900 truncate">
                {title}
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <Link
              href={centerHref}
              onClick={onClose}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-600 transition-colors"
              title="Apri nel Centro Invii WhatsApp completo"
            >
              <ExternalLink size={13} />
              Centro Invii
            </Link>
            <button
              type="button"
              onClick={onClose}
              disabled={isRunning}
              className="p-2 rounded-lg hover:bg-slate-200/70 text-slate-500 disabled:opacity-40"
              title={isRunning ? "Ferma l'invio prima di chiudere" : "Chiudi"}
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Service connectivity banner */}
          <div
            className={cn(
              "p-3 rounded-xl border text-xs flex flex-wrap items-center justify-between gap-2",
              serviceOnline === true
                ? "bg-emerald-50/60 border-emerald-200 text-emerald-900"
                : serviceOnline === false
                ? "bg-amber-50 border-amber-300 text-amber-900"
                : "bg-slate-50 border-slate-200 text-slate-600"
            )}
          >
            {serviceOnline === true ? (
              <div className="flex items-center gap-2">
                <Wifi size={14} className="text-emerald-600 flex-shrink-0" />
                <span>
                  <b>{engineLabel || "Motore WhatsApp attivo"}</b>
                  {engineMode === "extension"
                    ? " • Zero popup, apre nella stessa finestra di Chrome"
                    : chromeCdpConnected
                    ? " • Chrome già collegato"
                    : chromeSameWindow
                    ? " • Stessa finestra Chrome pronta"
                    : " • Finestra Chrome dedicata"}
                </span>
              </div>
            ) : serviceOnline === false ? (
              <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                <div className="flex items-start gap-2">
                  <WifiOff size={15} className="text-amber-600 flex-shrink-0 mt-0.5" />
                  <span>
                    <b>Estensione Chrome non rilevata su questo PC.</b> Scaricala e caricala 1 sola volta su{" "}
                    <code className="px-1 py-0.5 bg-amber-100 rounded font-mono normal-case">
                      chrome://extensions
                    </code>{" "}
                    (Modalità sviluppatore → Carica estensione non pacchettizzata).
                  </span>
                </div>
                <a
                  href="/giornalone-whatsapp-extension.zip"
                  download
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] whitespace-nowrap"
                >
                  <Download size={12} />
                  Scarica Estensione (.zip)
                </a>
              </div>
            ) : (
              <span className="flex items-center gap-2">
                <RefreshCw size={13} className="animate-spin" /> Verifica servizio locale...
              </span>
            )}
            <button
              type="button"
              onClick={checkHealth}
              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 font-bold text-[11px]"
            >
              Aggiorna
            </button>
          </div>

          {/* LIVE MONITOR (shown once started) */}
          {jobStartedHere && jobStatus ? (
            <div className="space-y-4">
              <div
                className={cn(
                  "p-4 rounded-xl border flex items-start gap-3",
                  jobStatus.state === "waiting_qr" ||
                    jobStatus.state === "waiting_chrome_approval"
                    ? "bg-amber-50 border-amber-300 text-amber-900"
                    : jobStatus.state === "completed"
                    ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                    : jobStatus.state === "error"
                    ? "bg-rose-50 border-rose-200 text-rose-900"
                    : "bg-cyan-50 border-cyan-200 text-cyan-900"
                )}
              >
                <div className="mt-0.5 flex-shrink-0">
                  {jobStatus.state === "waiting_qr" ? (
                    <QrCode size={20} className="text-amber-600 animate-pulse" />
                  ) : jobStatus.state === "waiting_chrome_approval" ? (
                    <ShieldAlert size={20} className="text-amber-600 animate-pulse" />
                  ) : jobStatus.state === "completed" ? (
                    <CheckCircle2 size={20} className="text-emerald-600" />
                  ) : jobStatus.state === "error" ? (
                    <XCircle size={20} className="text-rose-600" />
                  ) : (
                    <RefreshCw size={18} className="animate-spin text-cyan-600" />
                  )}
                </div>
                <div className="flex-1 text-sm font-bold">{jobStatus.status_message}</div>
                {jobStatus.state === "pausing" && jobStatus.countdown_seconds > 0 && (
                  <span className="px-2.5 py-1 rounded-full bg-indigo-600 text-white text-xs font-mono font-bold">
                    {jobStatus.countdown_seconds}s
                  </span>
                )}
              </div>

              {/* Progress bar */}
              <div className="space-y-1">
                <div className="flex justify-between text-xs font-bold text-slate-600">
                  <span>
                    Progresso: {processed} / {jobStatus.total}
                  </span>
                  <span className="font-mono">{pct}%</span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full bg-emerald-500 transition-all duration-300 rounded-full"
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>

              {/* Counters */}
              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="text-[10px] font-bold uppercase text-emerald-700">
                    Inviati &amp; Aggiornati
                  </div>
                  <div className="text-xl font-extrabold text-emerald-700">
                    {jobStatus.sent}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                  <div className="text-[10px] font-bold uppercase text-amber-700">
                    Non su WhatsApp
                  </div>
                  <div className="text-xl font-extrabold text-amber-700">
                    {jobStatus.invalid_number}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200">
                  <div className="text-[10px] font-bold uppercase text-rose-700">Errori</div>
                  <div className="text-xl font-extrabold text-rose-700">
                    {jobStatus.errors}
                  </div>
                </div>
              </div>

              {/* Results list */}
              {jobStatus.results.length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden max-h-56 overflow-y-auto divide-y divide-slate-100 text-xs">
                  {[...jobStatus.results].reverse().map((r, i) => (
                    <div
                      key={`${r.phone}-${i}`}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-white"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">
                          {r.name || r.phone}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {r.phone}
                          {r.error ? ` • ${r.error}` : ""}
                        </div>
                      </div>
                      {r.status === "SENT" ? (
                        <span className="badge-status bg-emerald-50 text-emerald-700 border-emerald-200">
                          <Check size={11} /> Inviato
                        </span>
                      ) : r.status === "INVALID_NUMBER" ? (
                        <span className="badge-status bg-amber-50 text-amber-800 border-amber-200">
                          <AlertTriangle size={11} /> Chiama a voce
                        </span>
                      ) : (
                        <span className="badge-status bg-rose-50 text-rose-700 border-rose-200">
                          <XCircle size={11} /> Errore
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            /* CONFIGURATION VIEW BEFORE START */
            <>
              {/* Contacts checklist */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Destinatari selezionati ({selectedItems.length} / {items.length})
                  </h3>
                  <div className="flex gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setItems((prev) =>
                          prev.map((c) => ({ ...c, selected: c.status === "valid" }))
                        )
                      }
                      className="text-[#21b5ba] font-bold hover:underline"
                    >
                      Solo da inviare
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setItems((prev) => prev.map((c) => ({ ...c, selected: false })))
                      }
                      className="text-slate-400 font-bold hover:underline"
                    >
                      Deseleziona
                    </button>
                  </div>
                </div>

                {items.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                    Nessun contatto da inviare trovato.
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl max-h-48 overflow-y-auto divide-y divide-slate-100 text-xs">
                    {items.map((c) => (
                      <label
                        key={c.row_index}
                        className={cn(
                          "px-3 py-2 flex items-center justify-between gap-2 cursor-pointer",
                          c.selected ? "bg-emerald-50/40" : "bg-white hover:bg-slate-50"
                        )}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <input
                            type="checkbox"
                            checked={c.selected}
                            disabled={!c.phone}
                            onChange={() => toggleItem(c.row_index)}
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-slate-800 truncate">
                              {c.name || "(Senza nome)"}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {c.phone || c.raw_phone || "Nessun numero"}
                              {c.subtitle ? ` • ${c.subtitle}` : ""}
                            </div>
                          </div>
                        </div>
                        {c.status === "valid" && (
                          <span className="badge-status bg-emerald-50 text-emerald-700 border-emerald-200">
                            Da inviare
                          </span>
                        )}
                        {c.status === "already_sent" && (
                          <span className="badge-status bg-blue-50 text-blue-700 border-blue-200">
                            Già inviato
                          </span>
                        )}
                        {c.status === "invalid" && (
                          <span className="badge-status bg-rose-50 text-rose-700 border-rose-200">
                            No telefono
                          </span>
                        )}
                        {c.status === "duplicate" && (
                          <span className="badge-status bg-amber-50 text-amber-700 border-amber-200">
                            Duplicato
                          </span>
                        )}
                      </label>
                    ))}
                  </div>
                )}
              </div>

              {/* Editable Template + Live Bubble Preview */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-slate-700">
                      Testo messaggio (personalizzabile)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleSaveTemplate}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700"
                        title="Salva come testo predefinito per i prossimi invii"
                      >
                        <Save size={11} />
                        {templateSavedToast ? "Salvato!" : "Salva default"}
                      </button>
                      <button
                        type="button"
                        onClick={handleResetTemplate}
                        className="p-1 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-slate-700"
                        title="Ripristina testo originale"
                      >
                        <RotateCcw size={12} />
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={5}
                    value={template}
                    onChange={(e) => setTemplate(e.target.value)}
                    style={{ textTransform: "none" }}
                    className="w-full p-2.5 rounded-xl border border-slate-200 text-xs normal-case leading-relaxed focus:outline-none focus:border-[#21b5ba]"
                  />
                  <div className="flex flex-wrap gap-1">
                    {SOURCE_PLACEHOLDERS[sourceType].map((ph) => (
                      <span
                        key={ph}
                        className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono text-[10px]"
                      >
                        {"{"}
                        {ph}
                        {"}"}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Mini WhatsApp Preview */}
                <div className="flex flex-col space-y-2">
                  <div className="text-xs font-bold text-slate-700">
                    Anteprima 1° destinatario
                  </div>
                  <div
                    className="flex-1 rounded-xl border border-slate-200 p-3 flex flex-col justify-end items-end min-h-[120px]"
                    style={{ backgroundColor: "#efeae2" }}
                  >
                    <div className="max-w-[95%] rounded-xl rounded-tr-sm bg-[#dcf8c6] border border-[#cdebb7] px-3 py-2 shadow-sm">
                      <p className="text-xs text-slate-900 whitespace-pre-wrap break-words leading-relaxed">
                        {previewSample}
                      </p>
                      <div className="flex justify-end mt-1">
                        <CheckCheck size={12} className="text-sky-500" />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Speed preset */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                  <Clock size={14} /> Pausa tra un messaggio e l&apos;altro:
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDelayPreset("fast")}
                    className={cn(
                      "px-3 py-1.5 rounded-xl text-xs font-bold border",
                      delayPreset === "fast"
                        ? "bg-[#21b5ba] text-white border-[#1c9c9f]"
                        : "bg-white text-slate-600 border-slate-200"
                    )}
                  >
                    Veloce (5–10s)
                  </button>
                  <button
                    type="button"
                    onClick={() => setDelayPreset("recommended")}
                    className={cn(
                      "px-3 py-1.5 rounded-xl text-xs font-bold border",
                      delayPreset === "recommended"
                        ? "bg-[#21b5ba] text-white border-[#1c9c9f]"
                        : "bg-white text-slate-600 border-slate-200"
                    )}
                  >
                    Consigliato (8–18s)
                  </button>
                </div>
              </div>
            </>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
              <XCircle size={15} className="flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          {jobStartedHere && isRunning ? (
            <>
              <span className="text-xs text-slate-500">
                Aggiornamento automatico su Supabase attivo a ogni invio riuscito.
              </span>
              <button
                type="button"
                onClick={handleStop}
                className="btn bg-rose-600 hover:bg-rose-700 text-white gap-1.5 text-xs"
              >
                <Square size={14} />
                Ferma invio
              </button>
            </>
          ) : jobStartedHere ? (
            <>
              <span className="text-xs font-semibold text-emerald-700">
                Stato aggiornato sul Giornalone per tutti i messaggi inviati.
              </span>
              <button type="button" onClick={onClose} className="btn btn-brand text-xs">
                Chiudi
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={onClose} className="btn btn-outline text-xs">
                Annulla
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={selectedItems.length === 0 || serviceOnline === false}
                  onClick={() => handleStart(1)}
                  className="btn btn-outline text-xs gap-1.5"
                >
                  <FlaskConical size={14} className="text-amber-600" />
                  Prova 1°
                </button>
                <button
                  type="button"
                  disabled={selectedItems.length === 0 || serviceOnline === false}
                  onClick={() => handleStart(null)}
                  className="btn bg-emerald-600 hover:bg-emerald-700 text-white text-xs gap-1.5"
                >
                  <Send size={14} />
                  Invia {selectedItems.length} in automatico
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
