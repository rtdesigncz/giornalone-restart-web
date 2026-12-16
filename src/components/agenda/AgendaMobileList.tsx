import { cn } from "@/lib/utils";
import { SalePopup, ReschedulePopup, VerifyPopup, AbsentPopup } from "../outcomes/OutcomePopups";
import { useOutcomeManager } from "@/hooks/useOutcomeManager";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, useEffect } from "react";
import { Search, Plus, Filter } from "lucide-react";
import { getWhatsAppLink, markWhatsAppSent } from "@/lib/whatsapp";
import { getLocalDateISO } from "@/lib/dateUtils";
import { supabase } from "@/lib/supabaseClient";
import EntryDrawer from "./EntryDrawer";
import EntryCard from "../EntryCard";
import { deleteEntryWithRinnoviSync } from "@/lib/agendaDeleteUtils";

import AgendaMobileBar from "./AgendaMobileBar";
import { useProfile } from "@/contexts/ProfileContext";
import { PROFILE_ACCENT_STYLES } from "@/lib/workspaceTypes";

// ... existing imports ...

export default function AgendaMobileList({
    section,
    onSectionChange,
    selectedConsulente = "ALL",
    onConsulenteChange,
    consulenti = [],
}: {
    section: string;
    onSectionChange: (s: string) => void;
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
    
    const highlightId = sp?.get("highlight");
    const [flashId, setFlashId] = useState<string | null>(null);



    const [rows, setRows] = useState<any[]>([]);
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
    const [loading, setLoading] = useState(false);
    const [search, setSearch] = useState("");

    // Drawer State
    const [drawerOpen, setDrawerOpen] = useState(false);
    const [selectedEntry, setSelectedEntry] = useState<any | null>(null);
    const [isDuplicateMode, setIsDuplicateMode] = useState(false);
    const [isMoveMode, setIsMoveMode] = useState(false);

    const fetchRows = async () => {
        setLoading(true);
        let q = supabase
            .from("entries")
            .select(`*, consulente:consulenti(*), tipo_abbonamento:tipi_abbonamento(*), client:clients(id, pacchetto_originale, data_scadenza, stato, disciplina)`)
            .eq("section", section)
            .eq("entry_date", dateParam)
            .order("entry_time", { ascending: true });

        const { data, error } = await q;
        if (error) console.error(error);
        else setRows(data || []);
        setLoading(false);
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
    } = useOutcomeManager(fetchRows);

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

    const handleEdit = (row: any) => {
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

    const handleDelete = async (rowOrId: any) => {
        const id = typeof rowOrId === "string" ? rowOrId : rowOrId?.id;
        const row = rows.find(r => r.id === id) || (typeof rowOrId === "object" && rowOrId.nome ? rowOrId : null) || (selectedEntry?.id === id ? selectedEntry : null);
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
        const link = getWhatsAppLink(row);
        if (!link) return;

        window.open(link, "_blank");
        // Generic button does NOT mark as sent anymore
    };

    const handleCallClick = (row: any) => {
        if (row.telefono) window.location.href = `tel:${row.telefono}`;
    };

    return (
        <div className="flex flex-col h-full bg-slate-50/50 relative">
            {/* Search (Scrollable) */}
            <div className="p-4 pb-2">
                <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                    <input
                        className="input pl-9 w-full bg-white border-slate-200 focus:border-brand/50 text-sm h-11 shadow-sm rounded-xl"
                        placeholder="Cerca nome, telefono..."
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                    />
                </div>
            </div>

            {/* Consultant Filter Pills (Mobile) */}
            <div className="flex gap-1.5 overflow-x-auto px-4 pb-2 no-scrollbar">
                <button
                    type="button"
                    onClick={() => onConsulenteChange?.("ALL")}
                    className={cn(
                        "px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all border flex items-center gap-1.5 shrink-0 shadow-2xs",
                        selectedConsulente === "ALL"
                            ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                            : "bg-white text-slate-600 border-slate-200"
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
                                "px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all border flex items-center gap-1.5 shrink-0 shadow-2xs",
                                isSelected
                                    ? "bg-[#21b5ba] text-white border-[#21b5ba] shadow-xs"
                                    : "bg-white text-slate-600 border-slate-200"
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
            </div>

            {/* List */}
            <div className="flex-1 overflow-auto px-4 pb-24 space-y-3">
                {/* ... existing list rendering ... */}
                {loading ? (
                    <div className="flex flex-col items-center justify-center py-12 text-slate-400 gap-3">
                        <div className="spinner-dots"><div className="dot"></div><div className="dot"></div><div className="dot"></div></div>
                        <span className="text-xs uppercase tracking-widest font-medium opacity-70">Caricamento...</span>
                    </div>
                ) : filteredRows.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-12 text-slate-400 gap-2">
                        <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center text-slate-300 mb-2">
                            <Filter size={20} />
                        </div>
                        <p className="text-sm font-semibold text-slate-700">
                            {selectedConsulente !== "ALL" ? "Nessun appuntamento per questo consulente." : "Nessun appuntamento."}
                        </p>
                        {selectedConsulente !== "ALL" && (
                            <button
                                type="button"
                                onClick={() => onConsulenteChange?.("ALL")}
                                className="text-xs font-bold text-brand hover:underline mt-1"
                            >
                                Mostra tutti ({rows.length})
                            </button>
                        )}
                    </div>
                ) : (
                    filteredRows.map((row) => {
                        const rowIsMine = isMine({
                            consulenteId: row.consulente_id || row.consulente?.id,
                            consulenteName: row.consulente?.name,
                            section,
                        });
                        return (
                        <div key={row.id} id={`row-${row.id}`} className={cn("transition-all duration-700 rounded-2xl", flashId === String(row.id) ? "ring-4 ring-amber-400 scale-[1.02]" : "")}><EntryCard
                            row={row}
                            onEdit={handleEdit}
                            onDelete={handleDelete}
                            onWhatsapp={handleWhatsAppClick}
                            onCall={handleCallClick}
                            onOutcomeClick={handleOutcomeClick}
                            onToggleContattato={handlePhoneToggle}
                            onDuplicate={handleDuplicate}
                            isMine={rowIsMine}
                            mineBadgeLabel={mineLabel}
                            mineBorderClass={profileAccent?.borderLeft}
                            mineBadgeClass={profileAccent ? `${profileAccent.badgeBg} ${profileAccent.badgeText} ${profileAccent.pillBorder}` : undefined}
                        />
                        </div>
                        );
                    })
                )}
            </div>

            {/* Unified Bottom Bar */}
            <AgendaMobileBar
                activeSection={section}
                onSelect={onSectionChange}
                onNewClick={handleNewClick}
            />

            {/* Drawer */}
            <EntryDrawer
                // ... existing props ...
                isOpen={drawerOpen}
                onClose={() => { setDrawerOpen(false); setIsDuplicateMode(false); setIsMoveMode(false); }}
                entry={selectedEntry}
                section={section}
                date={dateParam}
                onSave={fetchRows}
                onDelete={(id) => handleDelete({ id })}
                isDuplicate={isDuplicateMode}
            />

            {/* ... other drawers and popups ... */}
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
        </div>
    );
}
