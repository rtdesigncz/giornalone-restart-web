"use client";

import React, { useMemo, useRef, useState } from "react";
import {
  X,
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
  History,
  Check,
  Sparkles,
  Filter,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  FacebookCsvParseResult,
  ParsedFacebookLead,
  normalizePhoneKey,
  parseFacebookLeadsCsv,
} from "@/lib/facebookLeadsCsv";

interface Props {
  gestioneId: string;
  gestioneNome: string;
  existingPhones: string[];
  onClose: () => void;
  onImported: (summary: { inserted: number; skipped: number }) => void;
}

function formatDateIT(iso: string | null): string {
  if (!iso) return "-";
  const p = iso.split("-");
  if (p.length !== 3) return iso;
  return `${p[2]}/${p[1]}/${p[0]}`;
}

export default function ImportFacebookLeadsModal({
  gestioneId,
  gestioneNome,
  existingPhones,
  onClose,
  onImported,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [parsed, setParsed] = useState<FacebookCsvParseResult | null>(null);
  const [leads, setLeads] = useState<ParsedFacebookLead[]>([]);
  const [selectedModulo, setSelectedModulo] = useState<string>("ALL");
  const [includeEmailInNotes, setIncludeEmailInNotes] = useState<boolean>(true);
  const [skipDuplicates, setSkipDuplicates] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>("");

  const existingPhoneKeySet = useMemo(() => {
    const s = new Set<string>();
    for (const p of existingPhones) {
      const k = normalizePhoneKey(p);
      if (k) s.add(k);
    }
    return s;
  }, [existingPhones]);

  const handleFile = async (file: File) => {
    setError("");
    try {
      const buf = await file.arrayBuffer();
      const res = parseFacebookLeadsCsv(buf, file.name, existingPhoneKeySet);
      if (res.totalRows === 0) {
        setError("Il file CSV non contiene righe di lead valide.");
        return;
      }
      setParsed(res);
      setLeads(res.leads);
      setSelectedModulo("ALL");
    } catch (e: any) {
      setError(String(e?.message || "Errore durante la lettura del CSV."));
    }
  };

  // Apply Modulo filter visually & for selection count
  const visibleLeads = useMemo(() => {
    if (selectedModulo === "ALL") return leads;
    return leads.filter((l) => l.modulo === selectedModulo);
  }, [leads, selectedModulo]);

  const leadsReadyToImport = useMemo(() => {
    return visibleLeads.filter((l) => l.selected);
  }, [visibleLeads]);

  const stats = useMemo(() => {
    let validNew = 0;
    let existingDup = 0;
    let csvDup = 0;
    for (const l of visibleLeads) {
      if (l.isExistingDuplicate) existingDup++;
      else if (l.isCsvDuplicate) csvDup++;
      else validNew++;
    }
    return { total: visibleLeads.length, validNew, existingDup, csvDup };
  }, [visibleLeads]);

  const toggleLead = (rowIndex: number) => {
    setLeads((prev) =>
      prev.map((l) => (l.rowIndex === rowIndex ? { ...l, selected: !l.selected } : l))
    );
  };

  const handleSelectOnlyNew = () => {
    const visibleSet = new Set(visibleLeads.map((l) => l.rowIndex));
    setLeads((prev) =>
      prev.map((l) => {
        if (!visibleSet.has(l.rowIndex)) return l;
        return {
          ...l,
          selected: !l.isExistingDuplicate && !l.isCsvDuplicate,
        };
      })
    );
  };

  const handleDeselectVisible = () => {
    const visibleSet = new Set(visibleLeads.map((l) => l.rowIndex));
    setLeads((prev) =>
      prev.map((l) => (visibleSet.has(l.rowIndex) ? { ...l, selected: false } : l))
    );
  };

  const handleConfirmImport = async () => {
    if (leadsReadyToImport.length === 0) {
      setError("Seleziona almeno un lead da importare.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const payloadLeads = leadsReadyToImport.map((l) => {
        const noteParts: string[] = [];
        if (includeEmailInNotes && l.email) noteParts.push(`Email: ${l.email}`);
        if (l.extraNotes) noteParts.push(l.extraNotes);

        return {
          nome: l.nome,
          cognome: l.cognome,
          telefono: l.telefono,
          scadenza: l.dataCreazione,
          tipo_abbonamento_corrente: l.modulo || l.origine || "Facebook Ads",
          note: noteParts.join(" | ") || null,
        };
      });

      const res = await fetch("/api/leads/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gestione_id: gestioneId,
          leads: payloadLeads,
          skip_duplicates: skipDuplicates,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || "Errore durante l'importazione");

      onImported({
        inserted: Number(json.inserted || 0),
        skipped: Number(json.skipped || 0),
      });
      onClose();
    } catch (e: any) {
      setError(String(e?.message || e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-3 md:p-6 animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-5xl max-h-[90vh] overflow-hidden flex flex-col border border-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 bg-white shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-cyan-50 border border-cyan-100 rounded-xl text-[#21b5ba]">
              <FileSpreadsheet className="w-6 h-6" />
            </div>
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                Importa Lead da Facebook CSV
              </h2>
              <p className="text-xs text-slate-500">
                Lista di destinazione:{" "}
                <span className="font-bold text-[#0f766e]">{gestioneNome}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-slate-100 rounded-xl text-slate-400 hover:text-slate-700 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 md:p-6 space-y-5 bg-slate-50/40">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFile(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={cn(
              "border-2 border-dashed rounded-2xl p-6 transition-all text-center cursor-pointer",
              isDragging
                ? "border-[#21b5ba] bg-cyan-50/60 scale-[1.005]"
                : parsed
                ? "border-emerald-300 bg-emerald-50/30"
                : "border-slate-300 hover:border-[#21b5ba] bg-white"
            )}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
                e.target.value = "";
              }}
            />
            <div className="mx-auto w-11 h-11 rounded-xl bg-cyan-50 text-[#21b5ba] flex items-center justify-center mb-2.5">
              <Upload className="w-5 h-5" />
            </div>
            {parsed ? (
              <div className="space-y-1">
                <p className="text-sm font-extrabold text-emerald-800">
                  {parsed.filename} ({parsed.totalRows} righe lette)
                </p>
                <p className="text-xs text-slate-500">
                  Rilevato formato Meta/Facebook • Pulizia automatica di date, nomi/cognomi e prefissi +39 • Clicca qui per cambiare file
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-800">
                  Trascina qui il file <span className="text-[#21b5ba]">leads.csv</span> scaricato da Facebook / Meta Business Suite
                </p>
                <p className="text-xs text-slate-500">
                  Riconosce automaticamente Nome + Cognome, Telefono (+39 / p:+39), Data creazione, Modulo ed Email
                </p>
              </div>
            )}
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle size={16} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {parsed && (
            <>
              {/* Filter by Modulo / Campagna */}
              {parsed.moduli.length > 0 && (
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
                    <Filter size={14} className="text-[#21b5ba]" />
                    <span>Filtra per Modulo Facebook (opzionale):</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedModulo("ALL")}
                      className={cn(
                        "px-3 py-1.5 rounded-xl text-xs font-bold border transition-all",
                        selectedModulo === "ALL"
                          ? "bg-slate-900 text-white border-slate-900"
                          : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                      )}
                    >
                      Tutti i moduli ({parsed.totalRows})
                    </button>
                    {parsed.moduli.map((m) => (
                      <button
                        key={m.name}
                        type="button"
                        onClick={() => setSelectedModulo(m.name)}
                        className={cn(
                          "px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5",
                          selectedModulo === m.name
                            ? "bg-[#21b5ba] text-white border-[#1c9c9f] shadow-sm"
                            : "bg-white text-slate-700 border-slate-200 hover:bg-cyan-50/50"
                        )}
                      >
                        <Sparkles size={12} />
                        <span>
                          {m.name} ({m.count})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Options + Summary */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
                    Nuovi: {stats.validNew}
                  </span>
                  {stats.existingDup > 0 && (
                    <span className="px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 border border-blue-200 font-bold">
                      Già in lista: {stats.existingDup}
                    </span>
                  )}
                  {stats.csvDup > 0 && (
                    <span className="px-2.5 py-1 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-bold">
                      Duplicati nel CSV: {stats.csvDup}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs">
                  <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeEmailInNotes}
                      onChange={(e) => setIncludeEmailInNotes(e.target.checked)}
                      className="rounded border-slate-300 text-[#21b5ba]"
                    />
                    <span>Salva email nelle note</span>
                  </label>
                  <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={skipDuplicates}
                      onChange={(e) => setSkipDuplicates(e.target.checked)}
                      className="rounded border-slate-300 text-[#21b5ba]"
                    />
                    <span>Salta duplicati</span>
                  </label>
                  <button
                    type="button"
                    onClick={handleSelectOnlyNew}
                    className="text-[#21b5ba] font-bold hover:underline"
                  >
                    Solo nuovi
                  </button>
                  <button
                    type="button"
                    onClick={handleDeselectVisible}
                    className="text-slate-400 font-bold hover:underline"
                  >
                    Deseleziona
                  </button>
                </div>
              </div>

              {/* Preview Table */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10">
                      <tr>
                        <th className="py-2.5 px-3 w-10 text-center font-bold text-slate-500">
                          Importa
                        </th>
                        <th className="py-2.5 px-3 font-bold text-slate-500">Data Lead</th>
                        <th className="py-2.5 px-3 font-bold text-slate-500">Nome</th>
                        <th className="py-2.5 px-3 font-bold text-slate-500">Cognome</th>
                        <th className="py-2.5 px-3 font-bold text-slate-500">Telefono</th>
                        <th className="py-2.5 px-3 font-bold text-slate-500">Modulo / Canale</th>
                        <th className="py-2.5 px-3 font-bold text-slate-500">Stato</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {visibleLeads.map((l) => (
                        <tr
                          key={l.rowIndex}
                          className={cn(
                            "transition-colors",
                            l.selected
                              ? "bg-emerald-50/30 hover:bg-emerald-50/60"
                              : "bg-white hover:bg-slate-50/60 opacity-75"
                          )}
                        >
                          <td className="py-2 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={l.selected}
                              onChange={() => toggleLead(l.rowIndex)}
                              className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                            />
                          </td>
                          <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
                            {formatDateIT(l.dataCreazione)}
                          </td>
                          <td className="py-2 px-3 font-bold text-slate-900">
                            {l.nome || "-"}
                          </td>
                          <td className="py-2 px-3 font-semibold text-slate-700">
                            {l.cognome || <span className="text-slate-400 italic">-</span>}
                          </td>
                          <td className="py-2 px-3 font-mono font-bold text-slate-800 whitespace-nowrap">
                            {l.telefono || "-"}
                          </td>
                          <td className="py-2 px-3 text-slate-600 max-w-[200px] truncate" title={l.modulo}>
                            {l.modulo || "-"}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            {l.isExistingDuplicate ? (
                              <span className="badge-status bg-blue-50 text-blue-700 border-blue-200">
                                <History size={11} /> Già presente
                              </span>
                            ) : l.isCsvDuplicate ? (
                              <span className="badge-status bg-amber-50 text-amber-800 border-amber-200">
                                <AlertTriangle size={11} /> Duplicato CSV
                              </span>
                            ) : (
                              <span className="badge-status bg-emerald-50 text-emerald-700 border-emerald-200">
                                <CheckCircle2 size={11} /> Nuovo
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-slate-500">
            {parsed ? (
              <span>
                Pronti all&apos;importazione in <b>{gestioneNome}</b>:{" "}
                <b className="text-emerald-700">{leadsReadyToImport.length} lead</b>
              </span>
            ) : (
              <span>Seleziona un file CSV per vedere l&apos;anteprima</span>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="btn btn-outline text-xs"
            >
              Annulla
            </button>
            <button
              type="button"
              disabled={loading || leadsReadyToImport.length === 0}
              onClick={handleConfirmImport}
              className="btn btn-brand text-xs gap-1.5"
            >
              <Check size={15} />
              {loading
                ? "Importazione in corso..."
                : `Importa ${leadsReadyToImport.length} lead`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
