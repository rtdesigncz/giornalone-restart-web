"use client";

import { X, PieChart, Calendar, Users, Check, Copy, Activity, ThumbsUp, Ban, Ticket } from "lucide-react";
import { useState } from "react";
import { getLeadEsito, getLeadValidita, getMotivoNonValido } from "@/lib/leadQualification";

type Item = any;

interface Props {
  isOpen: boolean;
  onClose: () => void;
  items: Item[];
  listName: string;
}

export default function LeadsReportModal({ isOpen, onClose, items, listName }: Props) {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  // 1. PANORAMICA & QUALIFICA
  const totale = items.length;
  const validiItems = items.filter(i => getLeadValidita(i) === "VALIDO");
  const nonValidiItems = items.filter(i => getLeadValidita(i) === "NON_VALIDO");
  const daQualificare = items.filter(i => getLeadValidita(i) === null).length;

  const validiTotale = validiItems.length;
  const nonValidiTotale = nonValidiItems.length;
  const nonValidiGiaCliente = nonValidiItems.filter(i => getMotivoNonValido(i) === "GIA_CLIENTE").length;
  const nonValidiErrore = nonValidiItems.filter(i => getMotivoNonValido(i) === "ERRORE").length;
  const nonValidiAltro = nonValidiTotale - nonValidiGiaCliente - nonValidiErrore;

  const activeItems = items.filter(i => getLeadValidita(i) !== "NON_VALIDO");
  const contattati = activeItems.filter(i => i.contattato).length;

  // 2. DA LAVORARE (esclusi Non Validi)
  const nonContattati = activeItems.filter(i => !i.contattato).length;
  const contattatiSenzaApp = activeItems.filter(i => i.contattato && !i.preso_appuntamento && !i.consulenza_fatta).length;
  const daLavorareTotale = nonContattati + contattatiSenzaApp;

  // 3. APPUNTAMENTI FISSATI
  const appuntamentiFatti = activeItems.filter(i => i.consulenza_fatta).length;
  const daSvolgereItems = activeItems.filter(i => i.preso_appuntamento && !i.consulenza_fatta);
  const appuntamentiDaSvolgere = daSvolgereItems.length;
  const appuntamentiFuturo = daSvolgereItems.filter(i => i.data_consulenza && i.data_consulenza >= today).length;
  const appuntamentiMancati = appuntamentiDaSvolgere - appuntamentiFuturo;
  const appuntamentiFissatiTotale = appuntamentiFatti + appuntamentiDaSvolgere;

  // 4. ESITI (solo su Lead Validi)
  // ISCRIZIONI
  const iscrittiItems = items.filter(i => getLeadEsito(i) === "ISCRIZIONE");
  const iscrittiTotale = iscrittiItems.length;
  const abbonamentiMap: Record<string, number> = {};
  iscrittiItems.forEach(i => {
    if (i.nuovo_abbonamento_name) {
      const name = i.nuovo_abbonamento_name.toUpperCase();
      abbonamentiMap[name] = (abbonamentiMap[name] || 0) + 1;
    }
  });
  const abbonamentiBreakdown = Object.entries(abbonamentiMap)
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `${count} ${name}`)
    .join(" - ");

  // PASS ATTIVATI
  const passAttivatiTotale = items.filter(i => getLeadEsito(i) === "PASS_ATTIVATO").length;

  // NEGATIVI
  const negativiItems = items.filter(i => getLeadEsito(i) === "NEGATIVO");
  const negativi = negativiItems.length;
  const motiviMap: Record<string, number> = {
    "INSODDISFATTO": 0,
    "NON FREQUENTA": 0,
    "TRASFERIMENTO": 0,
    "INFORTUNIO": 0,
    "NON_RISPONDE": 0,
    "ALTRA_PALESTRA": 0,
  };
  let nonSpecificati = 0;
  negativiItems.forEach(i => {
    const m = (i.motivo_negativo || "").toUpperCase();
    if (m in motiviMap) {
      motiviMap[m]++;
    } else {
      nonSpecificati++;
    }
  });

  const motiviBreakdownText = [
    motiviMap["INSODDISFATTO"] > 0 ? `${motiviMap["INSODDISFATTO"]} Prezzo/Non Convinto` : null,
    motiviMap["NON FREQUENTA"] > 0 ? `${motiviMap["NON FREQUENTA"]} Mancanza di tempo` : null,
    motiviMap["TRASFERIMENTO"] > 0 ? `${motiviMap["TRASFERIMENTO"]} Distanza/Fuori sede` : null,
    motiviMap["INFORTUNIO"] > 0 ? `${motiviMap["INFORTUNIO"]} Salute/Infortunio` : null,
    motiviMap["NON_RISPONDE"] > 0 ? `${motiviMap["NON_RISPONDE"]} Non risponde` : null,
    motiviMap["ALTRA_PALESTRA"] > 0 ? `${motiviMap["ALTRA_PALESTRA"]} Altra palestra` : null,
    nonSpecificati > 0 ? `${nonSpecificati} Non specificato` : null,
  ].filter(Boolean).join(" - ");

  const nonValidiBreakdown = [
    nonValidiGiaCliente > 0 ? `${nonValidiGiaCliente} Già cliente` : null,
    nonValidiErrore > 0 ? `${nonValidiErrore} Errore` : null,
    nonValidiAltro > 0 ? `${nonValidiAltro} Motivo non indicato` : null,
  ].filter(Boolean).join(" - ");

  const tassoChiusura = validiTotale > 0 ? Math.round((iscrittiTotale / validiTotale) * 100) : 0;

  const handleCopy = () => {
    const text = `📊 Report Campagna Leads: ${listName || "Senza Nome"}

TOTALE LEADS: ${totale}
- LEAD VALIDI: ${validiTotale}
- LEAD NON VALIDI: ${nonValidiTotale}${nonValidiBreakdown ? ` (${nonValidiBreakdown})` : ""}
- DA QUALIFICARE: ${daQualificare}

CONTATTATI (su attivi): ${contattati}
DA LAVORARE: ${daLavorareTotale}
- Non contattati: ${nonContattati}
- Contattati senza appuntamento: ${contattatiSenzaApp}

APPUNTAMENTI FISSATI: ${appuntamentiFissatiTotale}
- Consulenze/Tour svolti: ${appuntamentiFatti}
- Appuntamenti da svolgere: ${appuntamentiDaSvolgere} (${appuntamentiFuturo} futuri, ${appuntamentiMancati} passati da riprogrammare)

ESITI LEAD VALIDI:
- ISCRIZIONI: ${iscrittiTotale}${abbonamentiBreakdown ? ` (${abbonamentiBreakdown})` : ""}
- PASS ATTIVATI: ${passAttivatiTotale}
- NEGATIVI: ${negativi}${motiviBreakdownText ? ` (${motiviBreakdownText})` : ""}
- TASSO CONVERSIONE ISCRIZIONI: ${tassoChiusura}% (su lead validi)`;

    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  return (
    <div className="fixed inset-0 z-[200] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 animate-in fade-in duration-200" onClick={onClose}>
      <div className="bg-[#fbfbfb] w-full max-w-4xl rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 border border-slate-200" onClick={e => e.stopPropagation()}>
        
        {/* Header */}
        <div className="bg-white border-b border-slate-200 p-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="bg-cyan-500/10 p-2 rounded-xl text-cyan-600">
              <PieChart size={22} strokeWidth={2.5} />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-800 leading-tight">Report Campagna Leads</h2>
              <p className="text-slate-500 text-xs font-semibold uppercase tracking-wide">{listName || "Nessuna lista"}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button 
              onClick={handleCopy} 
              className="flex items-center gap-2 px-3 py-1.5 text-xs font-bold rounded-lg border transition-all bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-cyan-600 cursor-pointer"
            >
              {copied ? <Check size={14} className="text-emerald-500" /> : <Copy size={14} />}
              {copied ? "Copiato!" : "Copia Report"}
            </button>
            <button onClick={onClose} className="p-2 hover:bg-slate-100 text-slate-400 hover:text-slate-700 rounded-full transition-colors cursor-pointer">
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Content Body */}
        <div className="p-6 space-y-6 max-h-[80vh] overflow-y-auto">
          
          {/* Top KPI Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div className="bg-white border border-slate-200 p-3 rounded-xl shadow-xs">
              <span className="text-xs font-semibold text-slate-400 uppercase tracking-wider block">Totale Leads</span>
              <span className="text-2xl font-black text-slate-800">{totale}</span>
            </div>
            <div className="bg-white border border-cyan-200 p-3 rounded-xl shadow-xs">
              <span className="text-xs font-semibold text-cyan-600 uppercase tracking-wider block">Lead Validi</span>
              <span className="text-2xl font-black text-cyan-700">{validiTotale}</span>
            </div>
            <div className="bg-white border border-slate-200 p-3 rounded-xl shadow-xs">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">Non Validi</span>
              <span className="text-2xl font-black text-slate-600">{nonValidiTotale}</span>
            </div>
            <div className="bg-white border border-violet-200 p-3 rounded-xl shadow-xs">
              <span className="text-xs font-semibold text-violet-600 uppercase tracking-wider block">Pass Attivati</span>
              <span className="text-2xl font-black text-violet-700">{passAttivatiTotale}</span>
            </div>
            <div className="bg-white border border-emerald-200 p-3 rounded-xl shadow-xs">
              <span className="text-xs font-semibold text-emerald-600 uppercase tracking-wider block">Iscrizioni ({tassoChiusura}%)</span>
              <span className="text-2xl font-black text-emerald-600">{iscrittiTotale}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

            {/* QUALIFICA LEADS */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
              <div className="flex items-center gap-2 mb-3">
                <ThumbsUp size={16} className="text-cyan-600" />
                <h3 className="font-bold text-slate-800 text-sm uppercase tracking-wide">Qualifica Leads</h3>
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between items-center py-1 border-b border-slate-50">
                  <span className="text-slate-500 font-medium">Lead Validi:</span>
                  <span className="font-bold text-cyan-700">{validiTotale}</span>
                </div>
                <div className="flex justify-between items-center py-1 border-b border-slate-50">
                  <span className="text-slate-500 font-medium flex items-center gap-1"><Ban size={12} className="text-rose-400" /> Non Validi — Già cliente:</span>
                  <span className="font-bold text-slate-700">{nonValidiGiaCliente}</span>
                </div>
                <div className="flex justify-between items-center py-1 border-b border-slate-50">
                  <span className="text-slate-500 font-medium flex items-center gap-1"><Ban size={12} className="text-orange-400" /> Non Validi — Errore:</span>
                  <span className="font-bold text-orange-700">{nonValidiErrore}</span>
                </div>
                <div className="flex justify-between items-center py-1">
                  <span className="text-slate-500 font-medium">Ancora da qualificare:</span>
                  <span className="font-bold text-slate-500">{daQualificare}</span>
                </div>
              </div>
            </div>

            {/* DA LAVORARE & APPUNTAMENTI */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
              <div className="flex items-center gap-2 mb-3">
                <Calendar size={16} className="text-teal-500" />
                <h3 className="font-bold text-slate-800 text-sm uppercase tracking-wide">Lavorazione & Appuntamenti</h3>
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex justify-between items-center py-1 border-b border-slate-50">
                  <span className="text-slate-500 font-medium flex items-center gap-1"><Users size={12} className="text-amber-500" /> Da contattare (attivi):</span>
                  <span className="font-bold text-slate-700">{nonContattati}</span>
                </div>
                <div className="flex justify-between items-center py-1 border-b border-slate-50">
                  <span className="text-slate-500 font-medium">Contattati senza appuntamento:</span>
                  <span className="font-bold text-slate-700">{contattatiSenzaApp}</span>
                </div>
                <div className="flex justify-between items-center py-1 border-b border-slate-50">
                  <span className="text-slate-500 font-medium">Appuntamenti in programma (futuri):</span>
                  <span className="font-bold text-teal-600">{appuntamentiFuturo}</span>
                </div>
                <div className="flex justify-between items-center py-1">
                  <span className="text-slate-500 font-medium">Passati da riprogrammare:</span>
                  <span className="font-bold text-rose-600">{appuntamentiMancati}</span>
                </div>
              </div>
            </div>

            {/* ESITI LEAD VALIDI */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs md:col-span-2">
              <div className="flex items-center gap-2 mb-3">
                <Activity size={16} className="text-cyan-600" />
                <h3 className="font-bold text-slate-800 text-sm uppercase tracking-wide">Esiti Lead Validi</h3>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                
                {/* Iscrizioni */}
                <div className="bg-emerald-50/50 border border-emerald-100 p-3 rounded-lg">
                  <span className="text-[11px] font-bold text-emerald-800 uppercase block mb-1">Iscrizioni ({iscrittiTotale})</span>
                  <p className="text-xs text-slate-600">{abbonamentiBreakdown || "Nessuna iscrizione registrata"}</p>
                </div>

                {/* Pass Attivati */}
                <div className="bg-violet-50/50 border border-violet-100 p-3 rounded-lg">
                  <span className="text-[11px] font-bold text-violet-800 uppercase flex items-center gap-1 mb-1">
                    <Ticket size={12} /> Pass Attivati ({passAttivatiTotale})
                  </span>
                  <p className="text-xs text-slate-600">
                    {passAttivatiTotale > 0 ? `${passAttivatiTotale} lead convertiti in Pass Attivato` : "Nessun pass attivato"}
                  </p>
                </div>

                {/* Negativi */}
                <div className="bg-rose-50/50 border border-rose-100 p-3 rounded-lg">
                  <span className="text-[11px] font-bold text-rose-800 uppercase block mb-1">Negativi ({negativi})</span>
                  <p className="text-xs text-slate-600">{motiviBreakdownText || "Nessun negativo"}</p>
                </div>

              </div>
            </div>

          </div>

        </div>

      </div>
    </div>
  );
}
