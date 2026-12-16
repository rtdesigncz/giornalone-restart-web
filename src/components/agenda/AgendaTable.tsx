import { SalePopup, ReschedulePopup, VerifyPopup, AbsentPopup } from "../outcomes/OutcomePopups";
import { useOutcomeManager } from "@/hooks/useOutcomeManager";
import OutcomeButtons from "../outcomes/OutcomeButtons";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import ClientTimelineDrawer from "@/components/ui/ClientTimelineDrawer";
import { Search, Plus, Filter, Phone, Check, MessageCircle, Copy, Users, ArrowRightLeft, Clock } from "lucide-react";
import { getWhatsAppLink, markWhatsAppSent, toHHMM } from "@/lib/whatsapp";
import { getLocalDateISO } from "@/lib/dateUtils";
import { supabase } from "@/lib/supabaseClient";
import { getSectionLabel } from "@/lib/sections";
import EntryDrawer from "./EntryDrawer";
import { deleteEntryWithRinnoviSync } from "@/lib/agendaDeleteUtils";
import { useProfile } from "@/contexts/ProfileContext";
import { PROFILE_ACCENT_STYLES } from "@/lib/workspaceTypes";

export default function AgendaTable({
    section,
    selectedConsulente = "ALL",
    onConsulenteChange,
    consulenti = [],
}: {
    section: string;
    selectedConsulente?: string;
    onConsulenteChange?: (c: string) => void;
    consulenti?: any[];
}) {
    const router = useRouter();
    const sp = useSearchParams();
    const dateParam = sp?.get("date") ?? getLocalDateISO();
    const { activeProfile, isMine } = useProfile();
    const profileAccent = activeProfile ? PROFILE_ACCENT_STYLES[activeProfile.accent] : null;
    const mineLabel = activeProfile?.role === "desk" ? "DESK" : "TUO";

    const [rows, setRows] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [search, setSearch] = useState("");
    const [timelineOpen, setTimelineOpen] = useState(false);
    const [timelinePhone, setTimelinePhone] = useState<string | null>(null);
    const [timelineName, setTimelineName] = useState<string | null>(null);

    // Drawer State
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [selectedEntry, setSelectedEntry] = useState<any | null>(null);
    const [isDuplicateMode, setIsDuplicateMode] = useState(false);
    const [isMoveMode, setIsMoveMode] = useState(false);

        const highlightId = sp?.get("highlight");
    const [flashId, setFlashId] = useState<string | null>(null);

    useEffect(() => {
        if (highlightId && rows.length > 0) {
            setTimeout(() => {
                const el = document.getElementById(`row-${highlightId}`);
                if (el) {
                    el.scrollIntoView({ behavior: "smooth", block: "center" });
                    setFlashId(highlightId);
                    setTimeout(() => setFlashId(null), 3000);
                }
            }, 600);
        }
    }, [highlightId, rows]);

    const isTelefonici = section === "APPUNTAMENTI TELEFONICI";

    const lastRequestRef = useRef(0);

    const fetchRows = async () => {
        const requestId = ++lastRequestRef.current;
        setLoading(true);
        let q = supabase
            .from("entries")
            .select(`*, consulente:consulenti(*), tipo_abbonamento:tipi_abbonamento(*), client:clients(id, pacchetto_originale, data_scadenza, stato, disciplina)`)
            .eq("section", section)
            .eq("entry_date", dateParam)
            .order("entry_time", { ascending: true });

        const { data, error } = await q;

        // Only update if this is the latest request
        if (requestId === lastRequestRef.current) {
            if (error) console.error(error);
            else setRows(data || []);
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchRows();
    }, [section, dateParam]);

    useEffect(() => {
        const onExternalUpdate = () => fetchRows();
        window.addEventListener("gl-workspace-updated", onExternalUpdate);
        return () => window.removeEventListener("gl-workspace-updated", onExternalUpdate);
    }, [section, dateParam]);

    // Outcome Manager
    const {
        salePopup, setSalePopup,
        reschedulePopup, setReschedulePopup,
        verifyPopup, setVerifyPopup,
        absentPopup, setAbsentPopup,
        rescheduleDrawerOpen, setRescheduleDrawerOpen,
        rescheduleEntryData,
        handleOutcomeClick,
        confirmVerify,
        confirmSale,
        confirmMiss,
        confirmAbsent,
        onRescheduleSaved
    } = useOutcomeManager(fetchRows); // Refresh rows on update

    // Load subscription types for SalePopup
    const [subscriptionTypes, setSubscriptionTypes] = useState<string[]>([]);
    useEffect(() => {
        fetch("/api/settings/tipo/list")
            .then(async res => {
                if (!res.ok) throw new Error(`Status: ${res.status}`);
                const text = await res.text();
                try {
                    return JSON.parse(text);
                } catch (e) {
                    console.error("JSON Parse Error:", e, "Response text:", text);
                    return { items: [] };
                }
            })
            .then(data => {
                if (data.items) setSubscriptionTypes(data.items.map((t: any) => t.name));
            })
            .catch(err => console.error("Fetch Error:", err));
    }, []);

    const unassignedCount = rows.filter(r => !r.consulente_id && !r.consulente).length;
    const selectedConsulenteObj = consulenti.find(c => c.id === selectedConsulente);
    const selectedConsulenteName = selectedConsulenteObj?.name || (selectedConsulente === "UNASSIGNED" ? "senza consulente" : "");

    const filteredRows = rows.filter(r => {
        // 1. Consultant filter
        if (selectedConsulente && selectedConsulente !== "ALL") {
            if (selectedConsulente === "UNASSIGNED") {
                if (r.consulente_id || r.consulente) return false;
            } else {
                const cId = r.consulente_id || r.consulente?.id;
                if (cId !== selectedConsulente) return false;
            }
        }

        // 2. Search filter
        if (!search) return true;
        const s = search.toLowerCase();
        return (
            r.nome?.toLowerCase().includes(s) ||
            r.cognome?.toLowerCase().includes(s) ||
            r.telefono?.includes(s) ||
            r.consulente?.name?.toLowerCase().includes(s)
        );
    });

    const handleRowClick = (row: any) => {
        setSelectedEntry(row);
        setIsDuplicateMode(false);
        setIsMoveMode(false);
        setDrawerOpen(true);
    };

    const handleNewClick = () => {
        setSelectedEntry(null);
        setIsDuplicateMode(false);
        setIsMoveMode(false);
        setDrawerOpen(true);
    };

    const handleDuplicate = (row: any) => {
        setSelectedEntry(row);
        setIsDuplicateMode(true);
        setIsMoveMode(false);
        setDrawerOpen(true);
    };

    const handleDelete = async (id: string) => {
        const row = rows.find(r => r.id === id) || (selectedEntry?.id === id ? selectedEntry : null);
        const success = await deleteEntryWithRinnoviSync(row || id, supabase, selectedEntry);
        if (success) {
            setDrawerOpen(false);
            fetchRows();
        }
    };

    const handlePhoneToggle = async (row: any) => {
        const newValue = !row.contattato;
        setRows(prev => prev.map(r => r.id === row.id ? { ...r, contattato: newValue } : r));
        await supabase.from("entries").update({ contattato: newValue }).eq("id", row.id);
    };

    const handleWhatsAppClick = async (row: any) => {
        const link = getWhatsAppLink(row, true); // Use empty message
        if (!link) return;

        window.open(link, "_blank");
        // Generic button does NOT mark as sent anymore
    };

    return (
        <div className="flex flex-col bg-white/50 backdrop-blur-sm">
            {/* Toolbar */}
            <div className="p-3.5 border-b border-slate-100 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3 bg-white/70">
                <div className="flex items-center gap-2.5 flex-1 max-w-full md:max-w-3xl flex-wrap">
                    <div className="relative w-full md:w-60 group shrink-0">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 group-focus-within:text-brand transition-colors" size={16} />
                        <input
                            className="input pl-9 w-full bg-white border-slate-200 focus:border-brand/50 focus:ring-brand/20 transition-all text-xs h-9 rounded-xl"
                            placeholder="Cerca cliente o telefono..."
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                        />
                    </div>

                    {/* Desktop Consultant Pills */}
                    <div className="hidden lg:flex items-center gap-1.5 flex-wrap">
                        <button
                            type="button"
                            onClick={() => onConsulenteChange?.("ALL")}
                            className={cn(
                                "px-3 py-1.5 rounded-full text-xs font-bold transition-all border flex items-center gap-1.5 shadow-2xs cursor-pointer",
                                selectedConsulente === "ALL"
                                    ? "bg-slate-900 text-white border-slate-900 shadow-sm"
                                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900"
                            )}
                        >
                            <span>Tutti</span>
                            <span className={cn(
                                "px-1.5 py-0.2 rounded-full text-[10px] font-black",
                                selectedConsulente === "ALL" ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
                            )}>
                                {rows.length}
                            </span>
                        </button>

                        {consulenti.map(c => {
                            const count = rows.filter(r => (r.consulente_id || r.consulente?.id) === c.id).length;
                            const isSelected = selectedConsulente === c.id;
                            return (
                                <button
                                    key={c.id}
                                    type="button"
                                    onClick={() => onConsulenteChange?.(isSelected ? "ALL" : c.id)}
                                    className={cn(
                                        "px-3 py-1.5 rounded-full text-xs font-bold transition-all border flex items-center gap-1.5 shadow-2xs cursor-pointer",
                                        isSelected
                                            ? "bg-[#21b5ba] text-white border-[#21b5ba] shadow-sm"
                                            : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900"
                                    )}
                                >
                                    <span>{c.name}</span>
                                    <span className={cn(
                                        "px-1.5 py-0.2 rounded-full text-[10px] font-black",
                                        isSelected ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
                                    )}>
                                        {count}
                                    </span>
                                </button>
                            );
                        })}

                        {unassignedCount > 0 && (
                            <button
                                type="button"
                                onClick={() => onConsulenteChange?.(selectedConsulente === "UNASSIGNED" ? "ALL" : "UNASSIGNED")}
                                className={cn(
                                    "px-2.5 py-1.5 rounded-full text-xs font-bold transition-all border flex items-center gap-1.5 shadow-2xs cursor-pointer",
                                    selectedConsulente === "UNASSIGNED"
                                        ? "bg-amber-600 text-white border-amber-600 shadow-sm"
                                        : "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100"
                                )}
                                title="Appuntamenti senza consulente assegnato"
                            >
                                <span>Non assegnati</span>
                                <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-amber-200/60 text-amber-900">
                                    {unassignedCount}
                                </span>
                            </button>
                        )}
                    </div>

                    {/* Responsive Dropdown for Smaller Screens */}
                    <div className="flex lg:hidden items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5 shadow-xs shrink-0">
                        <Users size={14} className="text-slate-400 shrink-0" />
                        <select
                            value={selectedConsulente}
                            onChange={(e) => onConsulenteChange?.(e.target.value)}
                            className="text-xs font-bold text-slate-700 bg-transparent focus:outline-none cursor-pointer pr-1"
                        >
                            <option value="ALL">Tutti ({rows.length})</option>
                            {consulenti.map((c) => {
                                const count = rows.filter((r) => (r.consulente_id || r.consulente?.id) === c.id).length;
                                return (
                                    <option key={c.id} value={c.id}>
                                        {c.name} ({count})
                                    </option>
                                );
                            })}
                            {unassignedCount > 0 && (
                                <option value="UNASSIGNED">Non assegnati ({unassignedCount})</option>
                            )}
                        </select>
                    </div>
                </div>

                <button
                    onClick={handleNewClick}
                    className="btn btn-brand h-9 px-3.5 rounded-xl text-xs font-bold shadow-xs shrink-0 flex items-center justify-center self-end md:self-auto"
                >
                    <Plus size={16} className="mr-1.5" />
                    Nuovo
                </button>
            </div>

            {/* Table */}
            <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden relative w-full">
                <table className="w-full text-left border-collapse">
                    <thead className="bg-white sticky top-0 z-10">
                        <tr>
                            <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest bg-white border-b border-slate-200 w-24">Ora</th>
                            <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest bg-white border-b border-slate-200">Cliente</th>
                            <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest bg-white border-b border-slate-200 hidden md:table-cell">Consulente</th>
                            {!isTelefonici && <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest bg-white border-b border-slate-200 hidden lg:table-cell">Abbonamento</th>}
                            <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest bg-white border-b border-slate-200 text-center">Stato</th>
                            <th className="px-6 py-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest bg-white border-b border-slate-200 text-right">Azioni</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {loading ? (
                            <tr><td colSpan={6} className="p-12 text-center text-slate-400">
                                <div className="flex flex-col items-center gap-3">
                                    <div className="spinner-dots"><div className="dot bg-slate-300"></div><div className="dot bg-slate-300"></div><div className="dot bg-slate-300"></div></div>
                                    <span className="text-xs uppercase tracking-widest font-medium opacity-70">Caricamento dati</span>
                                </div>
                            </td></tr>
                        ) : filteredRows.length === 0 ? (
                            <tr><td colSpan={6} className="p-12 text-center text-slate-400">
                                <div className="flex flex-col items-center gap-2">
                                    <div className="w-12 h-12 rounded-full bg-slate-50 flex items-center justify-center text-slate-300 mb-2">
                                        <Filter size={20} />
                                    </div>
                                    <p className="font-semibold text-slate-700">
                                        {selectedConsulente !== "ALL"
                                            ? `Nessun appuntamento per ${selectedConsulenteName || "questo consulente"} in ${getSectionLabel(section)}.`
                                            : "Nessun appuntamento trovato."}
                                    </p>
                                    {selectedConsulente !== "ALL" && (
                                        <button
                                            type="button"
                                            onClick={() => onConsulenteChange?.("ALL")}
                                            className="text-xs font-bold text-brand hover:underline mt-1"
                                        >
                                            Mostra tutti i consulenti ({rows.length})
                                        </button>
                                    )}
                                </div>
                            </td></tr>
                        ) : (
                            filteredRows.map((row, i) => {
                                const rowIsMine = isMine({
                                    consulenteId: row.consulente_id || row.consulente?.id,
                                    consulenteName: row.consulente?.name,
                                    section,
                                });
                                return (
                                    <tr key={row.id} id={`row-${row.id}`} onClick={() => handleRowClick(row)} className={cn("cursor-pointer transition-all duration-700 group animate-in-up", flashId === String(row.id) ? "bg-amber-100 ring-inset ring-2 ring-amber-400" : rowIsMine && profileAccent ? `${profileAccent.softBg} hover:bg-sky-50/80` : "hover:bg-sky-50/50")}
                                        style={{ animationDelay: `${i * 30}ms` }}
                                    >
                                        <td className={cn(
                                            "py-4 px-6 font-mono text-sm text-slate-600 group-hover:text-brand font-medium border-l-4 transition-all",
                                            rowIsMine && profileAccent
                                                ? profileAccent.borderLeft
                                                : "border-transparent group-hover:border-brand"
                                        )}>
                                            {toHHMM(row.entry_time)}
                                        </td>
                                        <td className="py-4 px-6">
                                            <div className="flex items-center gap-2 flex-wrap group/timeline">
                                                <div className="font-bold text-slate-800 text-sm group-hover/timeline:text-brand transition-colors cursor-pointer" onClick={(e) => { e.stopPropagation(); setTimelinePhone(row.telefono); setTimelineName(`${row.cognome || ""} ${row.nome || ""}`); setTimelineOpen(true); }}>
                                                    {row.nome} {row.cognome}
                                                </div>
                                                {rowIsMine && profileAccent && (
                                                    <span className={cn("inline-flex items-center text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-full border", profileAccent.badgeBg, profileAccent.badgeText, profileAccent.pillBorder)}>
                                                        {mineLabel}
                                                    </span>
                                                )}
                                                {String(row.fonte || "").trim().toUpperCase() === "PASS" && (
                                                    <span className="inline-flex items-center text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded-full bg-purple-100 text-purple-800 border border-purple-200">
                                                        PASS
                                                    </span>
                                                )}
                                                {row.client && (
                                                    <span
                                                        title={`Cliente Wellness: ${row.client.pacchetto_originale || ""} - Scadenza: ${row.client.data_scadenza ? new Date(row.client.data_scadenza).toLocaleDateString("it-IT") : ""}`}
                                                        className={cn(
                                                            "inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border shadow-2xs select-none",
                                                            row.client.stato === "ATTIVO"
                                                                ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                                                : row.client.stato === "IN_SCADENZA"
                                                                ? "bg-amber-50 text-amber-700 border-amber-200"
                                                                : "bg-rose-50 text-rose-700 border-rose-200"
                                                        )}
                                                    >
                                                        <span className={cn(
                                                            "w-1.5 h-1.5 rounded-full",
                                                            row.client.stato === "ATTIVO" ? "bg-emerald-500" : row.client.stato === "IN_SCADENZA" ? "bg-amber-500" : "bg-rose-500"
                                                        )}></span>
                                                        <span>{row.client.disciplina || "Cliente"}</span>
                                                        {row.client.data_scadenza && (
                                                            <span className="opacity-80">
                                                                • {new Date(row.client.data_scadenza).toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit" })}
                                                            </span>
                                                        )}
                                                    </span>
                                                )}
                                                <button onClick={(e) => { e.stopPropagation(); setTimelinePhone(row.telefono); setTimelineName(`${row.cognome || ""} ${row.nome || ""}`); setTimelineOpen(true); }} className="opacity-0 group-hover/timeline:opacity-100 transition-opacity p-1 bg-brand/10 text-brand rounded-full hover:bg-brand hover:text-white" title="Vedi Storico">
                                                    <Clock className="w-3 h-3" />
                                                </button>
                                            </div>
                                            {row.whatsapp_sent && (
                                                <div className="flex items-center gap-1 mt-1 text-[10px] font-bold text-emerald-600 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-100 w-fit">
                                                    <MessageCircle size={10} className="fill-emerald-600" />
                                                    CONFERMA INVIATA
                                                </div>
                                            )}
                                            <div className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
                                                <span className="flex items-center gap-1"><Users size={12} /> {row.consulente?.name || "N/D"}</span>
                                                {row.tipo_abbonamento?.name && <span className="text-brand-ink font-medium">• {row.tipo_abbonamento.name}</span>}
                                            </div>
                                        </td>
                                        <td className="py-4 px-6 text-sm text-slate-600 hidden md:table-cell">
                                            {row.consulente?.name ? (
                                                <span className="bg-slate-100 text-slate-600 px-2 py-1 rounded-md text-xs font-medium border border-slate-200">
                                                    {row.consulente.name}
                                                </span>
                                            ) : (
                                                <span className="text-slate-300">—</span>
                                            )}
                                        </td>
                                        {!isTelefonici && (
                                            <td className="py-4 px-6 text-sm text-slate-600 hidden lg:table-cell">
                                                {row.tipo_abbonamento?.name ? (
                                                    <span className="text-slate-700 font-medium">{row.tipo_abbonamento.name}</span>
                                                ) : (
                                                    <span className="text-slate-300">—</span>
                                                )}
                                            </td>
                                        )}
                                        <td className="py-4 px-6 text-center">
                                            <div className="flex items-center justify-center">
                                                {isTelefonici ? (
                                                    <button
                                                        onClick={(e) => { e.stopPropagation(); handlePhoneToggle(row); }}
                                                        className={cn(
                                                            "h-8 w-8 flex items-center justify-center rounded-lg transition-all border",
                                                            row.contattato
                                                                ? "bg-green-500 text-white border-green-600 shadow-md shadow-green-200"
                                                                : "bg-white text-slate-400 border-slate-200 hover:border-green-300 hover:text-green-500"
                                                        )}
                                                        title={row.contattato ? "Contattato" : "Da chiamare"}
                                                    >
                                                        <Phone size={14} />
                                                    </button>
                                                ) : (
                                                    <OutcomeButtons
                                                        entry={row}
                                                        onOutcomeClick={handleOutcomeClick}
                                                        size="sm"
                                                        showLabels={true}
                                                        section={section}
                                                    />
                                                )}
                                            </div>
                                        </td>
                                        <td className="py-4 px-6 text-right" onClick={e => e.stopPropagation()}>
                                            <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); if (row.telefono) handleWhatsAppClick(row); }}
                                                    disabled={!row.telefono}
                                                    className={cn(
                                                        "p-2 rounded-lg transition-colors border",
                                                        !row.telefono ? "bg-slate-50 text-slate-300 border-slate-100 cursor-not-allowed" :
                                                            "bg-green-50 text-green-600 hover:bg-green-100 border-green-100"
                                                    )}
                                                    title={!row.telefono ? "Nessun telefono" : "Apri WhatsApp"}
                                                >
                                                    <MessageCircle size={14} />
                                                </button>
                                                <button
                                                    onClick={() => { setSelectedEntry(row); setIsDuplicateMode(false); setIsMoveMode(true); setDrawerOpen(true); }}
                                                    className="p-2 rounded-lg bg-slate-50 text-slate-500 hover:bg-blue-50 hover:text-blue-600 hover:border-blue-200 transition-colors border border-slate-200"
                                                    title="Sposta Sezione"
                                                >
                                                    <ArrowRightLeft size={14} />
                                                </button>
                                                <button
                                                    onClick={() => handleDuplicate(row)}
                                                    className="p-2 rounded-lg bg-slate-50 text-slate-500 hover:bg-slate-100 transition-colors border border-slate-200"
                                                    title="Duplica"
                                                >
                                                    <Copy size={14} />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>

            {/* Drawer */}
            <EntryDrawer
                isOpen={drawerOpen}
                onClose={() => { setDrawerOpen(false); setIsMoveMode(false); setIsDuplicateMode(false); }}
                entry={selectedEntry}
                section={section}
                date={dateParam}
                onSave={fetchRows}
                onDelete={handleDelete}
                isDuplicate={isDuplicateMode}
                allowSectionChange={isMoveMode}
                initialData={selectedConsulente && selectedConsulente !== "ALL" && selectedConsulente !== "UNASSIGNED" ? { consulente_id: selectedConsulente } : undefined}
            />

            

            {/* Reschedule Drawer */}
            <EntryDrawer
                isOpen={rescheduleDrawerOpen}
                onClose={() => setRescheduleDrawerOpen(false)}
                entry={rescheduleEntryData}
                section={rescheduleEntryData?.section || "TOUR SPONTANEI"}
                date={new Date().toISOString().slice(0, 10)}
                onSave={onRescheduleSaved}
                onDelete={() => { }}
                allowSectionChange={true}
            />

            {/* Popups */}
            <SalePopup
                isOpen={salePopup.open}
                onClose={() => setSalePopup({ open: false, entry: null })}
                entry={salePopup.entry}
                subscriptionTypes={subscriptionTypes}
                onConfirm={confirmSale}
            />
            <ReschedulePopup
                isOpen={reschedulePopup.open}
                onClose={() => setReschedulePopup({ open: false, entry: null })}
                entry={reschedulePopup.entry}
                onConfirm={confirmMiss}
            />
            <VerifyPopup
                isOpen={verifyPopup.open}
                onClose={() => setVerifyPopup({ open: false, entry: null })}
                entry={verifyPopup.entry}
                onConfirm={confirmVerify}
            />
            <AbsentPopup
                isOpen={absentPopup.open}
                onClose={() => setAbsentPopup({ open: false, entry: null })}
                entry={absentPopup.entry}
                onConfirm={confirmAbsent}
            />
            
            {/* TIMELINE MODAL */}
            <ClientTimelineDrawer 
                isOpen={timelineOpen} 
                onClose={() => setTimelineOpen(false)} 
                phone={timelinePhone} 
                name={timelineName} 
            />
        </div>
    );
}
