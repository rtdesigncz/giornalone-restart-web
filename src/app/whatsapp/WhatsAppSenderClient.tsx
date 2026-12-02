"use client";

import React, { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import {
  Upload,
  FileSpreadsheet,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  History,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Play,
  Square,
  Download,
  RefreshCw,
  Clock,
  CheckCheck,
  MessageSquare,
  Send,
  QrCode,
  ShieldAlert,
  Search,
  FlaskConical,
  Wifi,
  WifiOff,
  Check,
  X,
  CalendarCheck,
  Stethoscope,
  Ticket,
  Save,
  RotateCcw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  WhatsAppSourceType,
  WhatsAppContactItem,
  loadSavedTemplate,
  saveTemplate,
  resetTemplate,
  renderWhatsAppTemplate,
  markSourceRecordSent,
} from "@/lib/whatsappTemplates";
import {
  SAMPLE_CSV_CONTENT,
  SAMPLE_CSV_FILENAME,
  evaluateCsvContactsLocally,
  parseCsvLocally,
} from "@/lib/whatsappCsv";
import {
  WhatsAppEngineMode,
  clearWhatsAppSentLog,
  detectWhatsAppEngine,
  downloadWhatsAppReport,
  getWhatsAppSentPhones,
  getWhatsAppStatus,
  startWhatsAppSend,
  stopWhatsAppSend,
} from "@/lib/whatsappTransport";

type ContactStatus = "valid" | "duplicate" | "invalid" | "already_sent";

interface ParsedCounts {
  total: number;
  valid: number;
  duplicate: number;
  invalid: number;
  already_sent: number;
}

interface SendResultItem {
  timestamp: string;
  phone: string;
  raw_phone: string;
  name: string;
  status: "SENT" | "INVALID_NUMBER" | "ERROR" | string;
  message: string;
  error: string;
  source_id?: string;
}

interface JobStatus {
  state:
    | "idle"
    | "starting"
    | "waiting_chrome_approval"
    | "waiting_qr"
    | "running"
    | "pausing"
    | "stopping"
    | "completed"
    | "stopped"
    | "error";
  is_running: boolean;
  status_message: string;
  browser_mode?: string;
  chrome_cdp_connected?: boolean;
  job_type?: WhatsAppSourceType;
  current_index: number;
  total: number;
  sent: number;
  invalid_number: number;
  errors: number;
  countdown_seconds: number;
  current_contact: { name: string; phone: string; raw_phone: string; source_id?: string } | null;
  results: SendResultItem[];
  has_report: boolean;
  sent_log_count: number;
  limit?: number | null;
}

const DELAY_PRESETS = [
  { id: "fast", label: "Veloce", range: "5–10s", min: 5, max: 10 },
  { id: "recommended", label: "Consigliato", range: "8–18s", min: 8, max: 18 },
  { id: "cautious", label: "Prudente", range: "15–30s", min: 15, max: 30 },
] as const;

const SOURCE_TABS: Array<{
  id: WhatsAppSourceType;
  label: string;
  icon: any;
  accent: string;
}> = [
  { id: "csv", label: "File CSV", icon: FileSpreadsheet, accent: "text-[#21b5ba]" },
  { id: "appointments", label: "Conferme Appuntamenti", icon: CalendarCheck, accent: "text-emerald-600" },
  { id: "medical", label: "Reminder Visite Mediche", icon: Stethoscope, accent: "text-sky-600" },
  { id: "pass", label: "Solleciti Consegna Pass", icon: Ticket, accent: "text-purple-600" },
];

function getLocalIsoOffset(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function formatDelimiterLabel(d: string): string {
  if (d === ";") return "Punto e virgola ( ; )";
  if (d === ",") return "Virgola ( , )";
  if (d === "\t") return "Tabulazione ( TAB )";
  return d;
}

function formatDurationEstimate(totalSeconds: number): string {
  if (totalSeconds <= 0) return "0 sec";
  const rounded = Math.round(totalSeconds);
  const hours = Math.floor(rounded / 3600);
  const mins = Math.floor((rounded % 3600) / 60);
  const secs = rounded % 60;
  if (hours > 0) return `~${hours} h ${mins} min`;
  if (mins > 0) return `~${mins} min ${secs} sec`;
  return `~${secs} sec`;
}

export default function WhatsAppSenderClient() {
  const searchParams = useSearchParams();

  // Active source mode
  const [sourceType, setSourceType] = useState<WhatsAppSourceType>("csv");
  const [loadingSource, setLoadingSource] = useState(false);

  // Source-specific filters
  const [appointmentDate, setAppointmentDate] = useState<string>(() => getLocalIsoOffset(0));
  const [appointmentCutoff, setAppointmentCutoff] = useState<boolean>(true);
  const [medicalSessions, setMedicalSessions] = useState<any[]>([]);
  const [selectedMedicalSessionId, setSelectedMedicalSessionId] = useState<string>("");
  const [passGestioni, setPassGestioni] = useState<any[]>([]);
  const [selectedPassGestioneId, setSelectedPassGestioneId] = useState<string>("");
  const [passOnlyOverdue, setPassOnlyOverdue] = useState<boolean>(true);

  // Engine connectivity (Chrome Extension priority #1, Python fallback #2)
  const [engineMode, setEngineMode] = useState<WhatsAppEngineMode>("offline");
  const [engineLabel, setEngineLabel] = useState<string>("");
  const [serviceOnline, setServiceOnline] = useState<boolean | null>(null);
  const [chromeSameWindow, setChromeSameWindow] = useState<boolean>(false);
  const [chromeCdpConnected, setChromeCdpConnected] = useState<boolean>(false);
  const [checkingService, setCheckingService] = useState(false);

  // Step 1: CSV state
  const [isDragging, setIsDragging] = useState(false);
  const [loadingCsv, setLoadingCsv] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);
  const [filename, setFilename] = useState<string>("");
  const [delimiter, setDelimiter] = useState<string>(";");
  const [encoding, setEncoding] = useState<string>("utf-8");
  const [rowCount, setRowCount] = useState<number>(0);
  const [columns, setColumns] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);

  // Step 2: Mapping & contacts
  const [phoneCol, setPhoneCol] = useState<string>("");
  const [nameCol, setNameCol] = useState<string>("");
  const [defaultPrefix, setDefaultPrefix] = useState<string>("39");
  const [skipSent, setSkipSent] = useState<boolean>(true);
  const [sentLogCount, setSentLogCount] = useState<number>(0);
  const [contacts, setContacts] = useState<WhatsAppContactItem[]>([]);
  const [counts, setCounts] = useState<ParsedCounts>({
    total: 0,
    valid: 0,
    duplicate: 0,
    invalid: 0,
    already_sent: 0,
  });
  const [tableFilter, setTableFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<"all" | ContactStatus>("all");

  // Step 3: Composer & preview
  const [messageTemplate, setMessageTemplate] = useState<string>(
    "Ciao {nome}, ti scriviamo da Restart Fitness Club! Come procede il tuo allenamento?"
  );
  const [templateSavedBadge, setTemplateSavedBadge] = useState(false);
  const [replacePlaceholders, setReplacePlaceholders] = useState<boolean>(true);
  const [previewIndex, setPreviewIndex] = useState<number>(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Step 4: Delay & start
  const [minDelay, setMinDelay] = useState<number>(8);
  const [maxDelay, setMaxDelay] = useState<number>(18);
  const [longPauseEvery, setLongPauseEvery] = useState<number>(20);
  const [confirmModal, setConfirmModal] = useState<{ limit: number | null } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // Step 5: Real-time control panel + Supabase live sync tracking
  const syncedIdsRef = useRef<Set<string>>(new Set());
  const [syncedDbCount, setSyncedDbCount] = useState<number>(0);
  const [jobStatus, setJobStatus] = useState<JobStatus>({
    state: "idle",
    is_running: false,
    status_message: "Pronto per l'invio.",
    current_index: 0,
    total: 0,
    sent: 0,
    invalid_number: 0,
    errors: 0,
    countdown_seconds: 0,
    current_contact: null,
    results: [],
    has_report: false,
    sent_log_count: 0,
  });

  const checkServiceHealth = useCallback(async () => {
    setCheckingService(true);
    try {
      const info = await detectWhatsAppEngine();
      setEngineMode(info.mode);
      setEngineLabel(info.label);
      setServiceOnline(info.online);
      setChromeSameWindow(info.chromeSameWindow);
      setChromeCdpConnected(info.chromeCdpConnected);
      setSentLogCount(info.sentLogCount);
      return info;
    } finally {
      setCheckingService(false);
    }
  }, []);

  const syncResultsToSupabase = useCallback(
    async (results: SendResultItem[], activeJobType?: WhatsAppSourceType) => {
      const targetType = activeJobType || sourceType;
      if (!targetType || targetType === "csv") return;

      let newlySynced = 0;
      for (const r of results) {
        if (r.status === "SENT" && r.source_id && !syncedIdsRef.current.has(r.source_id)) {
          syncedIdsRef.current.add(r.source_id);
          const ok = await markSourceRecordSent(targetType, r.source_id);
          if (ok) {
            newlySynced++;
            setContacts((prev) =>
              prev.map((c) =>
                c.source_id === r.source_id
                  ? { ...c, status: "already_sent", reason: "Inviato ora", selected: false }
                  : c
              )
            );
          }
        }
      }
      if (newlySynced > 0) {
        setSyncedDbCount((n) => n + newlySynced);
      }
    },
    [sourceType]
  );

  const fetchJobStatus = useCallback(
    async (explicitMode?: WhatsAppEngineMode) => {
      const activeMode = explicitMode || engineMode;
      if (activeMode === "offline") return;
      try {
        const data: JobStatus | null = await getWhatsAppStatus(activeMode);
        if (!data) return;
        setJobStatus(data);
        setServiceOnline(true);
        if (typeof data.chrome_cdp_connected === "boolean") {
          setChromeCdpConnected(data.chrome_cdp_connected);
        }
        if (typeof data.sent_log_count === "number") {
          setSentLogCount(data.sent_log_count);
        }
        if (data.results && data.results.length > 0) {
          await syncResultsToSupabase(data.results, data.job_type);
        }
      } catch {
        // Ignore transient poll error
      }
    },
    [engineMode, syncResultsToSupabase]
  );

  const loadSupabaseSource = useCallback(
    async (
      type: Exclude<WhatsAppSourceType, "csv">,
      opts?: {
        date?: string;
        cutoff?: boolean;
        sessionId?: string;
        gestioneId?: string;
        onlyOverdue?: boolean;
      }
    ) => {
      setLoadingSource(true);
      setCsvError(null);
      try {
        const params = new URLSearchParams({ type });
        if (type === "appointments") {
          params.set("date", opts?.date ?? appointmentDate);
          params.set("cutoff", String(opts?.cutoff ?? appointmentCutoff));
        } else if (type === "medical") {
          const sid = opts?.sessionId ?? selectedMedicalSessionId;
          if (sid) params.set("session_id", sid);
        } else if (type === "pass") {
          const gid = opts?.gestioneId ?? selectedPassGestioneId;
          if (gid) params.set("gestione_id", gid);
          params.set("only_overdue", String(opts?.onlyOverdue ?? passOnlyOverdue));
        }

        const res = await fetch(`/api/whatsapp-sources?${params.toString()}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) {
          setCsvError(data.error || "Errore caricamento contatti dal Giornalone.");
          return;
        }

        if (type === "medical") {
          setMedicalSessions(data.sessions || []);
          if (data.selected_session_id) {
            setSelectedMedicalSessionId(data.selected_session_id);
          }
        } else if (type === "pass") {
          setPassGestioni(data.gestioni || []);
          if (data.selected_gestione_id) {
            setSelectedPassGestioneId(data.selected_gestione_id);
          }
        }

        setColumns(data.columns || []);
        setPhoneCol("telefono");
        setNameCol("nome");
        const loaded: WhatsAppContactItem[] = data.contacts || [];
        setContacts(loaded);
        setRawRows(loaded.map((c) => c.row));
        setRowCount(loaded.length);
        setCounts(
          data.counts || { total: 0, valid: 0, duplicate: 0, invalid: 0, already_sent: 0 }
        );
        setPreviewIndex(0);
      } catch {
        setCsvError("Impossibile caricare i contatti dal database.");
      } finally {
        setLoadingSource(false);
      }
    },
    [
      appointmentDate,
      appointmentCutoff,
      selectedMedicalSessionId,
      selectedPassGestioneId,
      passOnlyOverdue,
    ]
  );

  const switchSourceTab = useCallback(
    (
      next: WhatsAppSourceType,
      initOpts?: { sessionId?: string; gestioneId?: string }
    ) => {
      setSourceType(next);
      setCsvError(null);
      setStatusFilter("all");
      setTableFilter("");
      setPreviewIndex(0);

      if (next === "csv") {
        setContacts([]);
        setRawRows([]);
        setColumns([]);
        setFilename("");
        setRowCount(0);
        setCounts({ total: 0, valid: 0, duplicate: 0, invalid: 0, already_sent: 0 });
        setMessageTemplate(
          "Ciao {nome}, ti scriviamo da Restart Fitness Club! Come procede il tuo allenamento?"
        );
      } else {
        setMessageTemplate(loadSavedTemplate(next));
        setReplacePlaceholders(true);
        // Slightly faster default preset for daily operational batches
        setMinDelay(5);
        setMaxDelay(10);
        loadSupabaseSource(next, initOpts);
      }
    },
    [loadSupabaseSource]
  );

  // Initial mount: check health + read query params (?source=appointments|medical|pass)
  const initializedRef = useRef(false);
  useEffect(() => {
    checkServiceHealth().then((info) => {
      if (info.online) fetchJobStatus(info.mode);
    });

    const onExtReady = (event: MessageEvent) => {
      if (event.source !== window) return;
      if (event.data?.source === "GIORNALONE_WA_EXT" && event.data?.type === "READY") {
        checkServiceHealth();
      }
    };
    window.addEventListener("message", onExtReady);

    if (!initializedRef.current) {
      initializedRef.current = true;
      const urlSource = searchParams?.get("source") as WhatsAppSourceType | null;
      if (
        urlSource === "appointments" ||
        urlSource === "medical" ||
        urlSource === "pass"
      ) {
        const sessionId = searchParams?.get("session") || undefined;
        const gestioneId = searchParams?.get("gestione") || undefined;
        switchSourceTab(urlSource, { sessionId, gestioneId });
      }
    }

    return () => window.removeEventListener("message", onExtReady);
  }, [checkServiceHealth, fetchJobStatus, searchParams, switchSourceTab]);

  // Poll every 1s while running
  useEffect(() => {
    if (!jobStatus.is_running) return;
    const id = setInterval(() => {
      fetchJobStatus();
    }, 1000);
    return () => clearInterval(id);
  }, [jobStatus.is_running, fetchJobStatus]);

  // Apply parsed CSV response into state
  const applyParsePayload = (data: any) => {
    setFilename(data.filename || "");
    setDelimiter(data.delimiter || ",");
    setEncoding(data.encoding || "utf-8");
    setRowCount(data.row_count || 0);
    setColumns(data.columns || []);
    setPhoneCol(data.phone_col || "");
    setNameCol(data.name_col || "");
    setSentLogCount(data.sent_log_count || 0);
    const parsedContacts: WhatsAppContactItem[] = data.contacts || [];
    setContacts(parsedContacts);
    setRawRows(parsedContacts.map((c) => c.row));
    setCounts(
      data.counts || { total: 0, valid: 0, duplicate: 0, invalid: 0, already_sent: 0 }
    );
    setPreviewIndex(0);
    setCsvError(null);
  };

  const handleUploadFile = async (file: File) => {
    setLoadingCsv(true);
    setCsvError(null);
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseCsvLocally(buffer, file.name);
      if (parsed.columns.length === 0) {
        setCsvError("Il file CSV è vuoto o non contiene intestazioni valide.");
        return;
      }
      const sentPhones = await getWhatsAppSentPhones(engineMode);
      const evaluated = evaluateCsvContactsLocally(
        parsed.rows,
        parsed.phoneCol,
        parsed.nameCol,
        defaultPrefix,
        sentPhones,
        skipSent
      );
      applyParsePayload({
        filename: parsed.filename,
        delimiter: parsed.delimiter,
        encoding: parsed.encoding,
        row_count: parsed.rowCount,
        columns: parsed.columns,
        phone_col: parsed.phoneCol,
        name_col: parsed.nameCol,
        sent_log_count: sentPhones.size,
        contacts: evaluated.contacts,
        counts: evaluated.counts,
      });
    } catch {
      setCsvError("Errore durante la lettura del file CSV.");
    } finally {
      setLoadingCsv(false);
    }
  };

  const handleUseSampleCsv = async () => {
    setLoadingCsv(true);
    setCsvError(null);
    try {
      const encoded = new TextEncoder().encode(SAMPLE_CSV_CONTENT);
      const parsed = parseCsvLocally(encoded.buffer, SAMPLE_CSV_FILENAME);
      const sentPhones = await getWhatsAppSentPhones(engineMode);
      const evaluated = evaluateCsvContactsLocally(
        parsed.rows,
        parsed.phoneCol,
        parsed.nameCol,
        defaultPrefix,
        sentPhones,
        skipSent
      );
      applyParsePayload({
        filename: parsed.filename,
        delimiter: parsed.delimiter,
        encoding: parsed.encoding,
        row_count: parsed.rowCount,
        columns: parsed.columns,
        phone_col: parsed.phoneCol,
        name_col: parsed.nameCol,
        sent_log_count: sentPhones.size,
        contacts: evaluated.contacts,
        counts: evaluated.counts,
      });
    } catch {
      setCsvError("Errore durante il caricamento del CSV di esempio.");
    } finally {
      setLoadingCsv(false);
    }
  };

  const remapContacts = useCallback(
    async (
      nextPhoneCol: string,
      nextNameCol: string,
      nextPrefix: string,
      nextSkipSent: boolean,
      rowsToUse: Record<string, string>[]
    ) => {
      if (rowsToUse.length === 0) return;
      const sentPhones = await getWhatsAppSentPhones(engineMode);
      const evaluated = evaluateCsvContactsLocally(
        rowsToUse,
        nextPhoneCol,
        nextNameCol,
        nextPrefix,
        sentPhones,
        nextSkipSent
      );
      setContacts(evaluated.contacts);
      setCounts(evaluated.counts);
      setSentLogCount(sentPhones.size);
      setPreviewIndex(0);
    },
    [engineMode]
  );

  const handlePhoneColChange = (val: string) => {
    setPhoneCol(val);
    remapContacts(val, nameCol, defaultPrefix, skipSent, rawRows);
  };

  const handleNameColChange = (val: string) => {
    setNameCol(val);
    remapContacts(phoneCol, val, defaultPrefix, skipSent, rawRows);
  };

  const handlePrefixChange = (val: string) => {
    const digitsOnly = val.replace(/[^\d]/g, "").slice(0, 4);
    setDefaultPrefix(digitsOnly);
    remapContacts(phoneCol, nameCol, digitsOnly, skipSent, rawRows);
  };

  const handleSkipSentChange = (checked: boolean) => {
    setSkipSent(checked);
    if (sourceType === "csv") {
      remapContacts(phoneCol, nameCol, defaultPrefix, checked, rawRows);
    } else {
      setContacts((prev) =>
        prev.map((c) =>
          c.status === "already_sent" && c.phone
            ? { ...c, selected: !checked }
            : c
        )
      );
    }
  };

  const handleClearLog = async () => {
    if (
      !window.confirm(
        "Vuoi azzerare completamente lo storico invii CSV? I numeri già inviati da CSV torneranno selezionabili."
      )
    ) {
      return;
    }
    const ok = await clearWhatsAppSentLog(engineMode);
    if (ok) {
      setSentLogCount(0);
      if (sourceType === "csv" && rawRows.length > 0) {
        remapContacts(phoneCol, nameCol, defaultPrefix, skipSent, rawRows);
      }
    }
  };

  const toggleContactSelected = (rowIndex: number) => {
    setContacts((prev) =>
      prev.map((c) => {
        if (c.row_index !== rowIndex) return c;
        if (!c.phone) return c;
        return { ...c, selected: !c.selected };
      })
    );
  };

  const handleSelectValid = () => {
    setContacts((prev) =>
      prev.map((c) => ({
        ...c,
        selected: c.status === "valid" || (!skipSent && c.status === "already_sent"),
      }))
    );
  };

  const handleDeselectAll = () => {
    setContacts((prev) => prev.map((c) => ({ ...c, selected: false })));
  };

  const selectedContacts = useMemo(
    () => contacts.filter((c) => c.selected && c.phone),
    [contacts]
  );

  const filteredContacts = useMemo(() => {
    const q = tableFilter.trim().toLowerCase();
    return contacts.filter((c) => {
      if (statusFilter !== "all" && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.raw_phone.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.subtitle || "").toLowerCase().includes(q)
      );
    });
  }, [contacts, tableFilter, statusFilter]);

  // Clamp preview index
  const safePreviewIndex =
    selectedContacts.length === 0
      ? 0
      : Math.min(previewIndex, selectedContacts.length - 1);
  const currentPreviewContact = selectedContacts[safePreviewIndex] || null;

  const livePreviewMessage = useMemo(() => {
    return renderWhatsAppTemplate(
      messageTemplate,
      currentPreviewContact?.row,
      nameCol || "nome",
      replacePlaceholders
    );
  }, [messageTemplate, currentPreviewContact, nameCol, replacePlaceholders]);

  const insertPlaceholderAtCursor = (token: string) => {
    const el = textareaRef.current;
    if (!el) {
      setMessageTemplate((prev) => prev + token);
      return;
    }
    const start = el.selectionStart ?? messageTemplate.length;
    const end = el.selectionEnd ?? messageTemplate.length;
    const next =
      messageTemplate.slice(0, start) + token + messageTemplate.slice(end);
    setMessageTemplate(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleSaveCurrentTemplate = () => {
    if (sourceType === "csv") return;
    saveTemplate(sourceType, messageTemplate);
    setTemplateSavedBadge(true);
    setTimeout(() => setTemplateSavedBadge(false), 2000);
  };

  const handleResetCurrentTemplate = () => {
    if (sourceType === "csv") return;
    setMessageTemplate(resetTemplate(sourceType));
  };

  // Time estimate
  const estimatedSeconds = useMemo(() => {
    const n = selectedContacts.length;
    if (n <= 0) return 0;
    const avgDelay = (Math.max(1, minDelay) + Math.max(minDelay, maxDelay)) / 2;
    const perMessageWork = 6.5;
    const normalPauses = Math.max(0, n - 1);
    const longPauses =
      longPauseEvery > 0 ? Math.floor(Math.max(0, n - 1) / longPauseEvery) : 0;
    const regularPauses = Math.max(0, normalPauses - longPauses);
    return n * perMessageWork + regularPauses * avgDelay + longPauses * 60;
  }, [selectedContacts.length, minDelay, maxDelay, longPauseEvery]);

  const handleStartSend = async (limit: number | null) => {
    setConfirmModal(null);
    setActionError(null);

    if (selectedContacts.length === 0) {
      setActionError("Seleziona almeno un contatto valido prima di avviare l'invio.");
      return;
    }
    if (!messageTemplate.trim()) {
      setActionError("Scrivi il testo del messaggio prima di avviare l'invio.");
      return;
    }
    if (minDelay < 1 || maxDelay < minDelay) {
      setActionError("Intervallo non valido: Min deve essere >= 1 e Max >= Min.");
      return;
    }

    syncedIdsRef.current = new Set();
    setSyncedDbCount(0);

    const result = await startWhatsAppSend(engineMode, {
      contacts: selectedContacts,
      template: messageTemplate,
      name_col: nameCol || "nome",
      replace_placeholders: replacePlaceholders,
      min_delay: minDelay,
      max_delay: maxDelay,
      long_pause_every: longPauseEvery,
      limit,
      job_type: sourceType,
    });

    if (!result.ok) {
      setActionError(result.error || "Errore durante l'avvio dell'invio.");
      if (result.serviceOffline) setServiceOnline(false);
      return;
    }
    if (result.status) {
      setJobStatus((prev) => ({ ...prev, ...result.status, is_running: true }));
    }
    fetchJobStatus();
  };

  const handleStopSend = async () => {
    const status = await stopWhatsAppSend(engineMode);
    if (status) {
      setJobStatus((prev) => ({ ...prev, ...status }));
    }
  };

  const handleDownloadReport = () => {
    downloadWhatsAppReport(engineMode, jobStatus.results);
  };

  const processedCount =
    jobStatus.sent + jobStatus.invalid_number + jobStatus.errors;
  const progressPct =
    jobStatus.total > 0
      ? Math.min(100, Math.round((processedCount / jobStatus.total) * 100))
      : 0;

  const currentTimeStr = useMemo(() => {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, "0")}:${String(
      now.getMinutes()
    ).padStart(2, "0")}`;
  }, []);

  return (
    <div className="p-4 md:p-8 max-w-7xl mx-auto space-y-6 pb-20">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="h-10 w-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600">
              <MessageSquare size={22} />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
                Centro Invii WhatsApp
              </h1>
              <p className="text-sm text-slate-500">
                Invia automaticamente da CSV oppure da Conferme Appuntamenti, Visite Mediche e Pass Consegnati
              </p>
            </div>
          </div>
        </div>

        {/* Engine Status Pill */}
        <div className="flex items-center gap-2">
          <div
            className={cn(
              "inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold",
              serviceOnline === true
                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                : serviceOnline === false
                ? "bg-amber-50 text-amber-800 border-amber-200"
                : "bg-slate-50 text-slate-500 border-slate-200"
            )}
          >
            {serviceOnline === true ? (
              <>
                <Wifi size={14} className="text-emerald-600" />
                <span>{engineLabel || "Motore WhatsApp attivo"}</span>
              </>
            ) : serviceOnline === false ? (
              <>
                <WifiOff size={14} className="text-amber-600" />
                <span>Estensione Chrome non installata</span>
              </>
            ) : (
              <>
                <RefreshCw size={14} className="animate-spin" />
                <span>Verifica estensione...</span>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={checkServiceHealth}
            disabled={checkingService}
            className="btn btn-outline py-2 px-3 text-xs"
            title="Ricontrolla estensione Chrome"
          >
            <RefreshCw size={14} className={cn(checkingService && "animate-spin")} />
          </button>
        </div>
      </div>

      {/* Extension install helper banner (shown when neither extension nor python fallback is active) */}
      {serviceOnline === false && (
        <div className="p-4 md:p-5 rounded-xl border border-amber-300 bg-amber-50 text-amber-950 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle size={20} className="text-amber-600 flex-shrink-0 mt-0.5" />
            <div className="text-xs md:text-sm space-y-1">
              <p className="font-bold">
                Installa l&apos;Estensione Chrome del Giornalone (1 sola volta su questo computer — zero terminale!)
              </p>
              <ol className="list-decimal list-inside text-amber-900 space-y-0.5 text-xs">
                <li>
                  Clicca su <b>Scarica Estensione (.zip)</b> qui a destra ed estrai la cartella.
                </li>
                <li>
                  Apri{" "}
                  <code className="px-1.5 py-0.5 rounded bg-white border border-amber-200 font-mono text-[11px] normal-case select-all">
                    chrome://extensions
                  </code>{" "}
                  su Google Chrome e attiva <b>Modalità sviluppatore</b> in alto a destra.
                </li>
                <li>
                  Clicca <b>Carica estensione non pacchettizzata</b>, seleziona la cartella estratta e ricarica questa pagina.
                </li>
              </ol>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
            <a
              href="/giornalone-whatsapp-extension.zip"
              download
              className="btn bg-emerald-600 hover:bg-emerald-700 text-white text-xs gap-1.5 whitespace-nowrap shadow-sm"
            >
              <Download size={14} />
              Scarica Estensione (.zip)
            </a>
            <button
              type="button"
              onClick={checkServiceHealth}
              className="btn btn-outline text-xs whitespace-nowrap"
            >
              Ricontrolla
            </button>
          </div>
        </div>
      )}

      {/* Chrome same-window connection helper (only shown when using Python fallback) */}
      {serviceOnline === true && engineMode === "python" && (
        <div
          className={cn(
            "p-3.5 rounded-xl border flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs",
            chromeSameWindow
              ? "bg-emerald-50/70 border-emerald-200 text-emerald-900"
              : "bg-slate-50 border-slate-200 text-slate-700"
          )}
        >
          {chromeSameWindow ? (
            <div className="flex items-center gap-2.5">
              <CheckCircle2 size={16} className="text-emerald-600 flex-shrink-0" />
              <span>
                {chromeCdpConnected ? (
                  <>
                    <b>Stessa finestra Chrome già collegata:</b> la connessione è attiva e riutilizzabile —{" "}
                    <b>nessun altro avviso di Chrome verrà richiesto</b> per i prossimi invii di questa sessione.
                  </>
                ) : (
                  <>
                    <b>Stessa finestra Chrome pronta:</b> WhatsApp Web si aprirà come{" "}
                    <b>nuova scheda in questa stessa finestra di Chrome</b>. Al primo invio clicca{" "}
                    <b>Consenti</b> sull&apos;avviso di Chrome (poi resterà collegato per tutta la sessione).
                  </>
                )}
              </span>
            </div>
          ) : (
            <div className="flex items-start gap-2.5">
              <AlertTriangle size={16} className="text-amber-500 flex-shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-slate-800">
                  Vuoi aprire WhatsApp come nuova scheda in questa stessa finestra di Chrome?
                </span>{" "}
                Apri una nuova scheda su{" "}
                <code className="px-1.5 py-0.5 rounded bg-white border border-slate-200 font-mono text-[11px] normal-case select-all">
                  chrome://inspect/#remote-debugging
                </code>{" "}
                e spunta <b>&quot;Allow remote debugging for this browser instance&quot;</b>, poi clicca sul pulsante aggiorna qui a destra.
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={checkServiceHealth}
            disabled={checkingService}
            className="btn btn-outline py-1.5 px-3 text-xs whitespace-nowrap"
          >
            <RefreshCw size={12} className={cn("mr-1.5", checkingService && "animate-spin")} />
            Ricontrolla Chrome
          </button>
        </div>
      )}

      {/* ============================================================ */}
      {/* STEP 1: SORGENTE CONTATTI (CSV / APPUNTAMENTI / VISITE / PASS)*/}
      {/* ============================================================ */}
      <section className="saas-panel p-5 md:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="h-7 w-7 rounded-full bg-[#21b5ba] text-white text-xs font-extrabold flex items-center justify-center">
              1
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">Scegli sorgente contatti</h2>
              <p className="text-xs text-slate-500">
                Carica un file CSV oppure pesca direttamente le liste dal Giornalone (con aggiornamento automatico dello stato inviato)
              </p>
            </div>
          </div>

          {sourceType === "csv" && (
            <button
              type="button"
              onClick={handleUseSampleCsv}
              disabled={loadingCsv}
              className="btn btn-outline text-xs gap-1.5"
            >
              <Sparkles size={14} className="text-[#21b5ba]" />
              Usa CSV di esempio
            </button>
          )}
        </div>

        {/* 4 Source Tabs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          {SOURCE_TABS.map((tab) => {
            const active = sourceType === tab.id;
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => switchSourceTab(tab.id)}
                className={cn(
                  "p-3 rounded-xl border text-left transition-all flex items-center gap-2.5",
                  active
                    ? "bg-slate-900 text-white border-slate-900 shadow-sm"
                    : "bg-white text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-50"
                )}
              >
                <Icon size={18} className={active ? "text-emerald-400" : tab.accent} />
                <span className="text-xs font-bold leading-tight">{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* SOURCE PANEL: CSV */}
        {sourceType === "csv" && (
          <>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const dropped = e.dataTransfer.files?.[0];
                if (dropped) handleUploadFile(dropped);
              }}
              className={cn(
                "border-2 border-dashed rounded-2xl p-6 md:p-8 text-center transition-all cursor-pointer",
                isDragging
                  ? "border-[#21b5ba] bg-cyan-50/50 scale-[1.005]"
                  : "border-slate-200 hover:border-slate-300 bg-slate-50/50"
              )}
              onClick={() => fileInputRef.current?.click()}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,text/csv"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) handleUploadFile(file);
                  e.target.value = "";
                }}
              />
              <div className="mx-auto h-12 w-12 rounded-2xl bg-white border border-slate-200 shadow-sm flex items-center justify-center text-[#21b5ba] mb-3">
                {loadingCsv ? (
                  <RefreshCw size={22} className="animate-spin" />
                ) : (
                  <Upload size={22} />
                )}
              </div>
              <p className="text-sm font-bold text-slate-800">
                Trascina qui il file <span className="text-[#21b5ba]">.csv</span> oppure clicca per selezionarlo
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Supporta esportazioni Excel italiane (<code className="font-mono">;</code>), CSV standard (<code className="font-mono">,</code>) e file TSV
              </p>
              <div className="mt-4">
                <span className="btn btn-brand text-xs">
                  <FileSpreadsheet size={15} className="mr-1.5" />
                  Seleziona file .csv
                </span>
              </div>
            </div>

            {filename && (
              <div className="rounded-xl border border-cyan-100 bg-cyan-50/40 p-4 space-y-3">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                  <div className="bg-white rounded-lg p-2.5 border border-slate-100">
                    <div className="text-[10px] font-bold uppercase text-slate-400">File</div>
                    <div className="font-bold text-slate-800 truncate mt-0.5" title={filename}>
                      {filename}
                    </div>
                  </div>
                  <div className="bg-white rounded-lg p-2.5 border border-slate-100">
                    <div className="text-[10px] font-bold uppercase text-slate-400">Righe</div>
                    <div className="font-bold text-slate-800 mt-0.5">{rowCount} contatti</div>
                  </div>
                  <div className="bg-white rounded-lg p-2.5 border border-slate-100">
                    <div className="text-[10px] font-bold uppercase text-slate-400">Separatore</div>
                    <div className="font-bold text-slate-800 mt-0.5">
                      {formatDelimiterLabel(delimiter)}
                    </div>
                  </div>
                  <div className="bg-white rounded-lg p-2.5 border border-slate-100">
                    <div className="text-[10px] font-bold uppercase text-slate-400">Codifica</div>
                    <div className="font-bold text-slate-800 font-mono mt-0.5">{encoding}</div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-bold text-slate-500 mr-1">
                    Colonne rilevate ({columns.length}):
                  </span>
                  {columns.map((col) => (
                    <span
                      key={col}
                      className={cn(
                        "px-2 py-0.5 rounded-md text-[11px] font-semibold border",
                        col === phoneCol
                          ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                          : col === nameCol
                          ? "bg-cyan-50 text-cyan-700 border-cyan-200"
                          : "bg-white text-slate-600 border-slate-200"
                      )}
                    >
                      {col}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {/* SOURCE PANEL: CONFERME APPUNTAMENTI */}
        {sourceType === "appointments" && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const d = getLocalIsoOffset(0);
                  setAppointmentDate(d);
                  loadSupabaseSource("appointments", { date: d, cutoff: appointmentCutoff });
                }}
                className={cn(
                  "px-3 py-1.5 rounded-xl text-xs font-bold border",
                  appointmentDate === getLocalIsoOffset(0)
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-white text-slate-700 border-slate-200"
                )}
              >
                Oggi
              </button>
              <button
                type="button"
                onClick={() => {
                  const d = getLocalIsoOffset(1);
                  setAppointmentDate(d);
                  loadSupabaseSource("appointments", { date: d, cutoff: false });
                  setAppointmentCutoff(false);
                }}
                className={cn(
                  "px-3 py-1.5 rounded-xl text-xs font-bold border",
                  appointmentDate === getLocalIsoOffset(1)
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-white text-slate-700 border-slate-200"
                )}
              >
                Domani
              </button>
              <input
                type="date"
                value={appointmentDate}
                onChange={(e) => {
                  const d = e.target.value;
                  setAppointmentDate(d);
                  loadSupabaseSource("appointments", { date: d, cutoff: appointmentCutoff });
                }}
                className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700"
              />
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 ml-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={appointmentCutoff}
                  onChange={(e) => {
                    setAppointmentCutoff(e.target.checked);
                    loadSupabaseSource("appointments", {
                      date: appointmentDate,
                      cutoff: e.target.checked,
                    });
                  }}
                  className="rounded border-slate-300 text-emerald-600"
                />
                <span>Regola 06:30 (solo appuntamenti fissati prima di stamattina)</span>
              </label>
            </div>
            <button
              type="button"
              onClick={() =>
                loadSupabaseSource("appointments", {
                  date: appointmentDate,
                  cutoff: appointmentCutoff,
                })
              }
              disabled={loadingSource}
              className="btn btn-outline py-1.5 px-3 text-xs gap-1.5"
            >
              <RefreshCw size={13} className={cn(loadingSource && "animate-spin")} />
              Ricarica lista
            </button>
          </div>
        )}

        {/* SOURCE PANEL: REMINDER VISITE MEDICHE */}
        {sourceType === "medical" && (
          <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[240px]">
              <label className="text-xs font-bold text-sky-900">Sessione Visita Medica:</label>
              <select
                value={selectedMedicalSessionId}
                onChange={(e) => {
                  setSelectedMedicalSessionId(e.target.value);
                  loadSupabaseSource("medical", { sessionId: e.target.value });
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 min-w-[220px]"
              >
                {medicalSessions.length === 0 && <option value="">Nessuna sessione trovata</option>}
                {medicalSessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {new Date(s.date).toLocaleDateString("it-IT", {
                      weekday: "short",
                      day: "2-digit",
                      month: "long",
                      year: "numeric",
                    })}{" "}
                    ({String(s.start_time || "").slice(0, 5)}–{String(s.end_time || "").slice(0, 5)})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() =>
                loadSupabaseSource("medical", { sessionId: selectedMedicalSessionId })
              }
              disabled={loadingSource}
              className="btn btn-outline py-1.5 px-3 text-xs gap-1.5"
            >
              <RefreshCw size={13} className={cn(loadingSource && "animate-spin")} />
              Ricarica prenotati
            </button>
          </div>
        )}

        {/* SOURCE PANEL: SOLLECITI CONSEGNA PASS */}
        {sourceType === "pass" && (
          <div className="rounded-xl border border-purple-200 bg-purple-50/40 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-bold text-purple-900">Gestione Pass:</label>
              <select
                value={selectedPassGestioneId}
                onChange={(e) => {
                  setSelectedPassGestioneId(e.target.value);
                  loadSupabaseSource("pass", {
                    gestioneId: e.target.value,
                    onlyOverdue: passOnlyOverdue,
                  });
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-800 min-w-[200px]"
              >
                {passGestioni.length === 0 && <option value="">Nessuna gestione trovata</option>}
                {passGestioni.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.nome}
                  </option>
                ))}
              </select>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-purple-900 cursor-pointer">
                <input
                  type="checkbox"
                  checked={passOnlyOverdue}
                  onChange={(e) => {
                    setPassOnlyOverdue(e.target.checked);
                    loadSupabaseSource("pass", {
                      gestioneId: selectedPassGestioneId,
                      onlyOverdue: e.target.checked,
                    });
                  }}
                  className="rounded border-purple-300 text-purple-600"
                />
                <span>Solo da sollecitare (+3 giorni dalla consegna)</span>
              </label>
            </div>
            <button
              type="button"
              onClick={() =>
                loadSupabaseSource("pass", {
                  gestioneId: selectedPassGestioneId,
                  onlyOverdue: passOnlyOverdue,
                })
              }
              disabled={loadingSource}
              className="btn btn-outline py-1.5 px-3 text-xs gap-1.5"
            >
              <RefreshCw size={13} className={cn(loadingSource && "animate-spin")} />
              Ricarica pass
            </button>
          </div>
        )}

        {csvError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
            <XCircle size={16} className="flex-shrink-0" />
            <span>{csvError}</span>
          </div>
        )}
      </section>

      {/* ============================================================ */}
      {/* STEP 2: MAPPATURA CAMPI E SELEZIONE CONTATTI                 */}
      {/* ============================================================ */}
      <section className="saas-panel p-5 md:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="h-7 w-7 rounded-full bg-[#21b5ba] text-white text-xs font-extrabold flex items-center justify-center">
              2
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                {sourceType === "csv"
                  ? "Mappatura campi e selezione contatti"
                  : "Verifica e selezione destinatari"}
              </h2>
              <p className="text-xs text-slate-500">
                {sourceType === "csv"
                  ? "Normalizzazione automatica formato WhatsApp (solo cifre con prefisso, cellulari italiani 390–393 e fissi inclusi)"
                  : "I contatti vengono aggiornati automaticamente sul Giornalone solo dopo l'invio effettivo su WhatsApp"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={skipSent}
                onChange={(e) => handleSkipSentChange(e.target.checked)}
                className="rounded border-slate-300 text-[#21b5ba] focus:ring-[#21b5ba]"
              />
              <span>Salta già inviati</span>
              {sourceType === "csv" && (
                <span className="px-1.5 py-0.5 rounded-full bg-slate-200/80 text-slate-700 text-[10px] font-bold">
                  {sentLogCount}
                </span>
              )}
            </label>
            {sourceType === "csv" && (
              <button
                type="button"
                onClick={handleClearLog}
                disabled={sentLogCount === 0}
                className="btn btn-outline py-1.5 px-3 text-xs gap-1.5 text-rose-600 hover:text-rose-700 hover:bg-rose-50 hover:border-rose-200"
                title="Azzera storico invii_log.csv"
              >
                <Trash2 size={13} />
                Azzera storico
              </button>
            )}
          </div>
        </div>

        {/* Mapping controls (only needed for CSV source) */}
        {sourceType === "csv" && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">
                Colonna Numero di Telefono *
              </label>
              <select
                value={phoneCol}
                onChange={(e) => handlePhoneColChange(e.target.value)}
                disabled={columns.length === 0}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#21b5ba]/30 focus:border-[#21b5ba]"
              >
                <option value="">-- Seleziona colonna --</option>
                {columns.map((col) => (
                  <option key={col} value={col}>
                    {col}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">
                Colonna Nome (opzionale)
              </label>
              <select
                value={nameCol}
                onChange={(e) => handleNameColChange(e.target.value)}
                disabled={columns.length === 0}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#21b5ba]/30 focus:border-[#21b5ba]"
              >
                <option value="">Nessuna</option>
                {columns.map((col) => (
                  <option key={col} value={col}>
                    {col}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-700">
                Prefisso predefinito (default 39)
              </label>
              <input
                type="text"
                value={defaultPrefix}
                onChange={(e) => handlePrefixChange(e.target.value)}
                placeholder="39"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono font-bold text-slate-800 normal-case focus:outline-none focus:ring-2 focus:ring-[#21b5ba]/30 focus:border-[#21b5ba]"
              />
            </div>
          </div>
        )}

        {/* Summary pills + bulk actions */}
        {contacts.length > 0 ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setStatusFilter("all")}
                  className={cn(
                    "px-2.5 py-1 rounded-full font-bold border transition-all",
                    statusFilter === "all"
                      ? "bg-slate-800 text-white border-slate-800"
                      : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                  )}
                >
                  Tutti ({counts.total})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter("valid")}
                  className={cn(
                    "px-2.5 py-1 rounded-full font-bold border transition-all",
                    statusFilter === "valid"
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : "bg-emerald-50 text-emerald-700 border-emerald-200"
                  )}
                >
                  Validi ({counts.valid})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter("duplicate")}
                  className={cn(
                    "px-2.5 py-1 rounded-full font-bold border transition-all",
                    statusFilter === "duplicate"
                      ? "bg-amber-600 text-white border-amber-600"
                      : "bg-amber-50 text-amber-700 border-amber-200"
                  )}
                >
                  Duplicati ({counts.duplicate})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter("invalid")}
                  className={cn(
                    "px-2.5 py-1 rounded-full font-bold border transition-all",
                    statusFilter === "invalid"
                      ? "bg-rose-600 text-white border-rose-600"
                      : "bg-rose-50 text-rose-700 border-rose-200"
                  )}
                >
                  Non validi ({counts.invalid})
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter("already_sent")}
                  className={cn(
                    "px-2.5 py-1 rounded-full font-bold border transition-all",
                    statusFilter === "already_sent"
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-blue-50 text-blue-700 border-blue-200"
                  )}
                >
                  Già inviati ({counts.already_sent})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search
                    size={14}
                    className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="text"
                    value={tableFilter}
                    onChange={(e) => setTableFilter(e.target.value)}
                    placeholder="Filtra nome o numero..."
                    className="pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 text-xs normal-case bg-white focus:outline-none focus:border-[#21b5ba]"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSelectValid}
                  className="btn btn-outline py-1.5 px-3 text-xs"
                >
                  Seleziona validi
                </button>
                <button
                  type="button"
                  onClick={handleDeselectAll}
                  className="btn btn-outline py-1.5 px-3 text-xs"
                >
                  Deseleziona tutti
                </button>
              </div>
            </div>

            {/* Interactive contacts table */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="max-h-80 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      <th className="py-2.5 px-3 w-10 text-center font-bold text-slate-500">
                        Invio
                      </th>
                      <th className="py-2.5 px-3 w-12 font-bold text-slate-500">#</th>
                      <th className="py-2.5 px-3 font-bold text-slate-500">Contatto</th>
                      <th className="py-2.5 px-3 font-bold text-slate-500">
                        Numero Originale
                      </th>
                      <th className="py-2.5 px-3 font-bold text-slate-500">
                        Normalizzato WhatsApp
                      </th>
                      <th className="py-2.5 px-3 font-bold text-slate-500">Stato</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredContacts.map((c) => {
                      const canToggle = Boolean(c.phone);
                      return (
                        <tr
                          key={c.source_id || c.row_index}
                          className={cn(
                            "transition-colors",
                            c.selected
                              ? "bg-emerald-50/30 hover:bg-emerald-50/60"
                              : "bg-white hover:bg-slate-50/70"
                          )}
                        >
                          <td className="py-2 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={c.selected}
                              disabled={!canToggle}
                              onChange={() => toggleContactSelected(c.row_index)}
                              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:opacity-40 cursor-pointer"
                            />
                          </td>
                          <td className="py-2 px-3 text-slate-400 font-mono">
                            {c.row_index + 1}
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-semibold text-slate-800">
                              {c.name || (
                                <span className="text-slate-400 italic font-normal">
                                  (vuoto)
                                </span>
                              )}
                            </div>
                            {c.subtitle && (
                              <div className="text-[11px] text-slate-500">{c.subtitle}</div>
                            )}
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600">
                            {c.raw_phone || "-"}
                          </td>
                          <td className="py-2 px-3 font-mono font-bold text-slate-800">
                            {c.phone || "-"}
                          </td>
                          <td className="py-2 px-3">
                            <div className="flex items-center gap-2">
                              {c.status === "valid" && (
                                <span className="badge-status bg-emerald-50 text-emerald-700 border-emerald-200">
                                  <CheckCircle2 size={11} />
                                  Valido
                                </span>
                              )}
                              {c.status === "duplicate" && (
                                <span className="badge-status bg-amber-50 text-amber-700 border-amber-200">
                                  <AlertTriangle size={11} />
                                  Duplicato
                                </span>
                              )}
                              {c.status === "invalid" && (
                                <span className="badge-status bg-rose-50 text-rose-700 border-rose-200">
                                  <XCircle size={11} />
                                  Non valido
                                </span>
                              )}
                              {c.status === "already_sent" && (
                                <span className="badge-status bg-blue-50 text-blue-700 border-blue-200">
                                  <History size={11} />
                                  Già inviato
                                </span>
                              )}
                              {c.reason && (
                                <span className="text-[11px] text-slate-400">
                                  {c.reason}
                                </span>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs">
                <span className="text-slate-500">
                  Mostrati <b>{filteredContacts.length}</b> di <b>{contacts.length}</b> contatti
                </span>
                <span className="font-bold text-emerald-700">
                  Selezionati per l&apos;invio: {selectedContacts.length}
                </span>
              </div>
            </div>
          </>
        ) : (
          <div className="text-center py-8 text-xs text-slate-400 bg-slate-50/60 rounded-xl border border-dashed border-slate-200">
            {loadingSource
              ? "Caricamento contatti dal Giornalone..."
              : sourceType === "csv"
              ? "Carica un file CSV (o usa il CSV di esempio) allo Step 1 per visualizzare e selezionare i contatti."
              : "Nessun contatto trovato per i filtri selezionati."}
          </div>
        )}
      </section>

      {/* ============================================================ */}
      {/* STEP 3: COMPOSIZIONE MESSAGGIO E ANTEPRIMA LIVE              */}
      {/* ============================================================ */}
      <section className="saas-panel p-5 md:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="h-7 w-7 rounded-full bg-[#21b5ba] text-white text-xs font-extrabold flex items-center justify-center">
              3
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Composizione messaggio e anteprima live
              </h2>
              <p className="text-xs text-slate-500">
                Scrivi o personalizza il testo, inserisci i segnaposto e verifica l&apos;anteprima per ogni contatto
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {sourceType !== "csv" && (
              <>
                <button
                  type="button"
                  onClick={handleSaveCurrentTemplate}
                  className="btn btn-outline py-1.5 px-3 text-xs gap-1.5"
                >
                  <Save size={13} className="text-[#21b5ba]" />
                  {templateSavedBadge ? "Template salvato!" : "Salva come predefinito"}
                </button>
                <button
                  type="button"
                  onClick={handleResetCurrentTemplate}
                  className="btn btn-outline py-1.5 px-2.5 text-xs"
                  title="Ripristina testo predefinito"
                >
                  <RotateCcw size={13} />
                </button>
              </>
            )}

            {/* Toggle ON/OFF for {nome} replacement */}
            <label className="inline-flex items-center gap-3 cursor-pointer select-none bg-slate-50 border border-slate-200 px-3.5 py-2 rounded-xl">
              <span className="text-xs font-bold text-slate-700">
                Sostituisci <code className="font-mono text-[#21b5ba]">{"{nome}"}</code>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={replacePlaceholders}
                onClick={() => setReplacePlaceholders((v) => !v)}
                className={cn(
                  "relative inline-flex h-6 w-11 items-center rounded-full transition-colors",
                  replacePlaceholders ? "bg-emerald-500" : "bg-slate-300"
                )}
              >
                <span
                  className={cn(
                    "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
                    replacePlaceholders ? "translate-x-6" : "translate-x-1"
                  )}
                />
              </button>
              <span
                className={cn(
                  "text-[11px] font-extrabold uppercase w-7",
                  replacePlaceholders ? "text-emerald-600" : "text-slate-400"
                )}
              >
                {replacePlaceholders ? "ON" : "OFF"}
              </span>
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Composer column */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => insertPlaceholderAtCursor("{nome}")}
                className="px-2.5 py-1 rounded-lg bg-[#21b5ba]/10 hover:bg-[#21b5ba]/20 text-[#0f766e] border border-[#21b5ba]/30 text-xs font-bold transition-colors"
              >
                + {"{nome}"}
              </button>
              {columns
                .filter((col) => col.toLowerCase() !== "nome")
                .map((col) => (
                  <button
                    key={col}
                    type="button"
                    onClick={() => insertPlaceholderAtCursor(`{${col}}`)}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-700 border border-slate-200 text-xs font-semibold transition-colors"
                    title={`Inserisci segnaposto {${col}}`}
                  >
                    + {"{"}
                    {col}
                    {"}"}
                  </button>
                ))}
            </div>

            <textarea
              ref={textareaRef}
              rows={7}
              value={messageTemplate}
              onChange={(e) => setMessageTemplate(e.target.value)}
              placeholder="Scrivi qui il messaggio WhatsApp..."
              style={{ textTransform: "none" }}
              className="w-full p-3.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 normal-case leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#21b5ba]/30 focus:border-[#21b5ba] resize-y"
            />

            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>
                {replacePlaceholders
                  ? "I segnaposto {nome} e {colonna} verranno sostituiti (con pulizia automatica se vuoti)."
                  : "Sostituzione disattivata: il testo verrà inviato identico per tutti i contatti."}
              </span>
              <span className="font-mono font-semibold">
                {messageTemplate.length} caratteri
              </span>
            </div>
          </div>

          {/* WhatsApp Live Bubble Preview */}
          <div className="flex flex-col rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
            <div className="bg-[#075E54] text-white px-4 py-2.5 flex items-center justify-between">
              <div className="min-w-0">
                <div className="text-xs font-bold truncate">
                  {currentPreviewContact
                    ? currentPreviewContact.name || currentPreviewContact.phone
                    : "Anteprima WhatsApp"}
                </div>
                <div className="text-[10px] text-emerald-100 font-mono">
                  {currentPreviewContact
                    ? `+${currentPreviewContact.phone}`
                    : "Seleziona almeno un contatto"}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={selectedContacts.length <= 1}
                  onClick={() =>
                    setPreviewIndex((i) =>
                      i <= 0 ? Math.max(0, selectedContacts.length - 1) : i - 1
                    )
                  }
                  className="p-1 rounded-lg bg-white/15 hover:bg-white/25 disabled:opacity-40 transition-colors"
                  title="Contatto precedente"
                  aria-label="Contatto precedente"
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="text-[11px] font-bold px-1.5 tabular-nums">
                  {selectedContacts.length > 0
                    ? `${safePreviewIndex + 1} / ${selectedContacts.length}`
                    : "0 / 0"}
                </span>
                <button
                  type="button"
                  disabled={selectedContacts.length <= 1}
                  onClick={() =>
                    setPreviewIndex((i) =>
                      i >= selectedContacts.length - 1 ? 0 : i + 1
                    )
                  }
                  className="p-1 rounded-lg bg-white/15 hover:bg-white/25 disabled:opacity-40 transition-colors"
                  title="Contatto successivo"
                  aria-label="Contatto successivo"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>

            <div
              className="flex-1 p-5 min-h-[190px] flex flex-col justify-end items-end"
              style={{
                backgroundColor: "#efeae2",
                backgroundImage:
                  "radial-gradient(rgba(0,0,0,0.04) 1px, transparent 1px)",
                backgroundSize: "16px 16px",
              }}
            >
              <div className="relative max-w-[90%] rounded-xl rounded-tr-sm bg-[#dcf8c6] text-slate-900 px-3.5 py-2.5 shadow-sm border border-[#cdebb7]">
                <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
                  {livePreviewMessage || (
                    <span className="text-slate-400 italic">
                      Il messaggio apparirà qui...
                    </span>
                  )}
                </p>
                <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-slate-500">
                  <span>{currentTimeStr}</span>
                  <CheckCheck size={13} className="text-sky-500" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ============================================================ */}
      {/* STEP 4: INTERVALLO E AVVIO                                   */}
      {/* ============================================================ */}
      <section className="saas-panel p-5 md:p-6 space-y-5">
        <div className="flex items-center gap-3">
          <span className="h-7 w-7 rounded-full bg-[#21b5ba] text-white text-xs font-extrabold flex items-center justify-center">
            4
          </span>
          <div>
            <h2 className="text-base font-bold text-slate-900">Intervallo e avvio</h2>
            <p className="text-xs text-slate-500">
              Pause casuali tra i messaggi per un invio naturale e sicuro
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {DELAY_PRESETS.map((preset) => {
            const isSelected = minDelay === preset.min && maxDelay === preset.max;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setMinDelay(preset.min);
                  setMaxDelay(preset.max);
                }}
                className={cn(
                  "px-4 py-2 rounded-xl border text-xs font-bold transition-all flex items-center gap-2",
                  isSelected
                    ? "bg-[#21b5ba] text-white border-[#1c9c9f] shadow-sm"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                )}
              >
                <span>{preset.label}</span>
                <span
                  className={cn(
                    "px-1.5 py-0.5 rounded text-[10px]",
                    isSelected ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"
                  )}
                >
                  {preset.range}
                </span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700">
              Min secondi tra messaggi
            </label>
            <input
              type="number"
              min={1}
              max={300}
              value={minDelay}
              onChange={(e) => {
                const v = Math.max(1, Number(e.target.value) || 1);
                setMinDelay(v);
                if (maxDelay < v) setMaxDelay(v);
              }}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#21b5ba]/30 focus:border-[#21b5ba]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700">
              Max secondi tra messaggi
            </label>
            <input
              type="number"
              min={minDelay}
              max={600}
              value={maxDelay}
              onChange={(e) =>
                setMaxDelay(Math.max(minDelay, Number(e.target.value) || minDelay))
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#21b5ba]/30 focus:border-[#21b5ba]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold text-slate-700">
              Pausa lunga (~60s) ogni N invii (0 = disattiva)
            </label>
            <input
              type="number"
              min={0}
              max={500}
              value={longPauseEvery}
              onChange={(e) =>
                setLongPauseEvery(Math.max(0, Number(e.target.value) || 0))
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm font-mono font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#21b5ba]/30 focus:border-[#21b5ba]"
            />
          </div>
        </div>

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pt-3 border-t border-slate-100">
          <div className="flex items-center gap-2.5 text-sm">
            <div className="p-2 rounded-xl bg-slate-100 text-slate-600">
              <Clock size={18} />
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase text-slate-400">
                Tempo totale stimato
              </div>
              <div className="font-extrabold text-slate-900">
                {selectedContacts.length > 0
                  ? `${formatDurationEstimate(estimatedSeconds)} per ${selectedContacts.length} contatti`
                  : "Nessun contatto selezionato"}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={
                jobStatus.is_running ||
                selectedContacts.length === 0 ||
                !messageTemplate.trim() ||
                serviceOnline === false
              }
              onClick={() => setConfirmModal({ limit: 1 })}
              className="btn btn-outline gap-2 py-2.5 px-4"
            >
              <FlaskConical size={16} className="text-amber-600" />
              Prova solo sul 1° contatto
            </button>

            <button
              type="button"
              disabled={
                jobStatus.is_running ||
                selectedContacts.length === 0 ||
                !messageTemplate.trim() ||
                serviceOnline === false
              }
              onClick={() => setConfirmModal({ limit: null })}
              className="btn bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-700 shadow-sm gap-2 py-2.5 px-5"
            >
              <Send size={16} />
              Avvia invio ({selectedContacts.length} contatti)
            </button>
          </div>
        </div>

        {actionError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
            <ShieldAlert size={16} className="flex-shrink-0" />
            <span>{actionError}</span>
          </div>
        )}
      </section>

      {/* ============================================================ */}
      {/* STEP 5: PANNELLO DI CONTROLLO IN TEMPO REALE                 */}
      {/* ============================================================ */}
      <section className="saas-panel p-5 md:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="h-7 w-7 rounded-full bg-[#21b5ba] text-white text-xs font-extrabold flex items-center justify-center">
              5
            </span>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Pannello di controllo in tempo reale
              </h2>
              <p className="text-xs text-slate-500">
                {jobStatus.browser_mode
                  ? `Modalità browser: ${jobStatus.browser_mode}`
                  : "Avanzamento, esiti live e download report CSV"}
                {syncedDbCount > 0 ? ` • ${syncedDbCount} aggiornati su Giornalone` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {jobStatus.is_running && (
              <button
                type="button"
                onClick={handleStopSend}
                disabled={jobStatus.state === "stopping"}
                className="btn bg-rose-600 hover:bg-rose-700 text-white gap-1.5 text-xs"
              >
                <Square size={14} />
                {jobStatus.state === "stopping" ? "Arresto in corso..." : "Ferma invio"}
              </button>
            )}

            {(jobStatus.has_report || jobStatus.results.length > 0) && (
              <button
                type="button"
                onClick={handleDownloadReport}
                className="btn btn-brand gap-1.5 text-xs"
              >
                <Download size={14} />
                Scarica report CSV
              </button>
            )}
          </div>
        </div>

        {/* Live Status Banner */}
        <div
          className={cn(
            "p-4 rounded-xl border flex items-start gap-3 transition-all",
            jobStatus.state === "waiting_qr" || jobStatus.state === "waiting_chrome_approval"
              ? "bg-amber-50 border-amber-300 text-amber-900"
              : jobStatus.state === "running" || jobStatus.state === "starting"
              ? "bg-cyan-50 border-cyan-200 text-cyan-900"
              : jobStatus.state === "pausing"
              ? "bg-indigo-50 border-indigo-200 text-indigo-900"
              : jobStatus.state === "completed"
              ? "bg-emerald-50 border-emerald-200 text-emerald-900"
              : jobStatus.state === "error"
              ? "bg-rose-50 border-rose-200 text-rose-900"
              : "bg-slate-50 border-slate-200 text-slate-700"
          )}
        >
          <div className="mt-0.5 flex-shrink-0">
            {jobStatus.state === "waiting_qr" ? (
              <QrCode size={22} className="text-amber-600 animate-pulse" />
            ) : jobStatus.state === "waiting_chrome_approval" ? (
              <ShieldAlert size={22} className="text-amber-600 animate-pulse" />
            ) : jobStatus.state === "running" || jobStatus.state === "starting" ? (
              <RefreshCw size={20} className="text-cyan-600 animate-spin" />
            ) : jobStatus.state === "pausing" ? (
              <Clock size={20} className="text-indigo-600" />
            ) : jobStatus.state === "completed" ? (
              <CheckCircle2 size={20} className="text-emerald-600" />
            ) : jobStatus.state === "error" ? (
              <XCircle size={20} className="text-rose-600" />
            ) : (
              <Play size={18} className="text-slate-400" />
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="text-sm font-bold">{jobStatus.status_message}</div>
            {jobStatus.state === "waiting_qr" && (
              <p className="text-xs mt-1 opacity-90">
                La sessione viene salvata in <code className="font-mono">.whatsapp_session/</code>: dopo il primo accesso non dovrai più scansionare il QR code.
              </p>
            )}
          </div>

          {jobStatus.state === "pausing" && jobStatus.countdown_seconds > 0 && (
            <span className="px-3 py-1 rounded-full bg-indigo-600 text-white text-xs font-extrabold font-mono tabular-nums">
              {jobStatus.countdown_seconds}s
            </span>
          )}
        </div>

        {/* Progress bar */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-bold text-slate-600">
            <span>
              Avanzamento: {processedCount} / {jobStatus.total}
            </span>
            <span className="font-mono">{progressPct}%</span>
          </div>
          <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200/80">
            <div
              className={cn(
                "h-full transition-all duration-500 rounded-full",
                jobStatus.state === "error"
                  ? "bg-rose-500"
                  : jobStatus.state === "stopped"
                  ? "bg-amber-500"
                  : "bg-emerald-500"
              )}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Counters */}
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 text-center">
            <div className="text-[11px] font-bold uppercase text-emerald-700">
              Inviati
            </div>
            <div className="text-2xl font-extrabold text-emerald-700 mt-1 tabular-nums">
              {jobStatus.sent}
            </div>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 text-center">
            <div className="text-[11px] font-bold uppercase text-amber-700">
              Non su WhatsApp
            </div>
            <div className="text-2xl font-extrabold text-amber-700 mt-1 tabular-nums">
              {jobStatus.invalid_number}
            </div>
          </div>

          <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3.5 text-center">
            <div className="text-[11px] font-bold uppercase text-rose-700">
              Errori
            </div>
            <div className="text-2xl font-extrabold text-rose-700 mt-1 tabular-nums">
              {jobStatus.errors}
            </div>
          </div>
        </div>

        {/* Live results table */}
        {jobStatus.results.length > 0 && (
          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="max-h-72 overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 px-3 font-bold text-slate-500">Ora</th>
                    <th className="py-2.5 px-3 font-bold text-slate-500">Contatto</th>
                    <th className="py-2.5 px-3 font-bold text-slate-500">Numero</th>
                    <th className="py-2.5 px-3 font-bold text-slate-500">Esito</th>
                    <th className="py-2.5 px-3 font-bold text-slate-500">Dettaglio</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {[...jobStatus.results].reverse().map((r, i) => (
                    <tr key={`${r.phone}-${r.timestamp}-${i}`} className="bg-white">
                      <td className="py-2 px-3 font-mono text-slate-500 whitespace-nowrap">
                        {r.timestamp ? r.timestamp.slice(11, 19) : "-"}
                      </td>
                      <td className="py-2 px-3 font-semibold text-slate-800">
                        {r.name || "-"}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-700">{r.phone}</td>
                      <td className="py-2 px-3">
                        {r.status === "SENT" && (
                          <span className="badge-status bg-emerald-50 text-emerald-700 border-emerald-200">
                            <Check size={11} />
                            Inviato
                          </span>
                        )}
                        {r.status === "INVALID_NUMBER" && (
                          <span className="badge-status bg-amber-50 text-amber-700 border-amber-200">
                            <AlertTriangle size={11} />
                            Non su WhatsApp
                          </span>
                        )}
                        {r.status !== "SENT" && r.status !== "INVALID_NUMBER" && (
                          <span className="badge-status bg-rose-50 text-rose-700 border-rose-200">
                            <XCircle size={11} />
                            Errore
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-slate-500 max-w-xs truncate" title={r.error || r.message}>
                        {r.error || r.message}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>

      {/* Confirmation Modal */}
      {confirmModal && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-emerald-100 text-emerald-700">
                  {confirmModal.limit === 1 ? (
                    <FlaskConical size={22} />
                  ) : (
                    <Send size={22} />
                  )}
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900">
                    {confirmModal.limit === 1
                      ? "Conferma invio di prova (1° contatto)"
                      : `Conferma invio a ${selectedContacts.length} contatti`}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Verifica i dettagli prima di avviare l&apos;invio su WhatsApp Web
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400"
              >
                <X size={18} />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1.5 text-slate-700">
              <div>
                <b>Destinatari:</b>{" "}
                {confirmModal.limit === 1
                  ? `Solo il 1° contatto (${
                      selectedContacts[0]?.name || selectedContacts[0]?.phone
                    } - ${selectedContacts[0]?.phone})`
                  : `${selectedContacts.length} contatti selezionati`}
              </div>
              <div>
                <b>Pausa tra invii:</b> {minDelay}–{maxDelay}s
                {longPauseEvery > 0
                  ? ` (pausa lunga ~60s ogni ${longPauseEvery} invii)`
                  : " (pausa lunga disattivata)"}
              </div>
              <div>
                <b>Sostituzione {"{nome}"}:</b>{" "}
                {replacePlaceholders ? "Attiva (ON)" : "Disattivata (OFF)"}
              </div>
              {sourceType !== "csv" && (
                <div className="text-emerald-700 font-semibold">
                  Lo stato sul Giornalone verrà segnato come inviato solo per i messaggi effettivamente consegnati.
                </div>
              )}
            </div>

            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="btn btn-outline flex-1 py-2.5"
              >
                Annulla
              </button>
              <button
                type="button"
                onClick={() => handleStartSend(confirmModal.limit)}
                className="btn bg-emerald-600 hover:bg-emerald-700 text-white flex-1 py-2.5 gap-1.5"
              >
                <Check size={16} />
                Conferma e avvia
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
