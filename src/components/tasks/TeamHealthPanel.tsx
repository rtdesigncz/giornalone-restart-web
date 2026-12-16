// src/components/tasks/TeamHealthPanel.tsx
"use client";

import React from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  PhoneCall,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import {
  AppProfile,
  PROFILE_ACCENT_STYLES,
  TeamMemberHealth,
} from "@/lib/workspaceTypes";
import { cn } from "@/lib/utils";

interface Props {
  profiles: AppProfile[];
  healthMap: Record<string, TeamMemberHealth>;
  loading?: boolean;
  onRefresh: () => void;
  onSelectProfile: (ownerKey: string) => void;
}

export default function TeamHealthPanel({
  profiles,
  healthMap,
  loading = false,
  onRefresh,
  onSelectProfile,
}: Props) {
  const totals = profiles.reduce(
    (acc, p) => {
      const h = healthMap[p.key];
      if (!h) return acc;
      acc.missingOutcome += h.missingOutcome;
      acc.recall += h.recall;
      acc.waiting += h.waiting;
      acc.todoToday += h.todoToday;
      acc.doneToday += h.doneToday;
      acc.doneWeek += h.doneWeek;
      return acc;
    },
    { missingOutcome: 0, recall: 0, waiting: 0, todoToday: 0, doneToday: 0, doneWeek: 0 }
  );

  return (
    <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 border-b border-slate-100 bg-gradient-to-r from-blue-950 via-slate-900 to-slate-800 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
            <ShieldCheck size={20} className="text-cyan-300" />
          </div>
          <div>
            <h2 className="text-base font-black tracking-tight">
              Cruscotto Salute Team — Club Manager
            </h2>
            <p className="text-xs text-slate-300">
              Panoramica live di esiti mancanti, assenti da riprogrammare, sospesi e completamenti
              di tutto il team. Clicca una riga per aprire la bacheca.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold border border-white/15 transition-colors cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw size={13} className={cn(loading && "animate-spin")} />
          Aggiorna dati
        </button>
      </div>

      {/* Club Totals Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 border-b border-slate-200 bg-slate-50/70">
        <div className="px-4 py-3">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            Esiti Mancanti
          </div>
          <div
            className={cn(
              "text-xl font-black mt-0.5",
              totals.missingOutcome > 0 ? "text-rose-600" : "text-emerald-600"
            )}
          >
            {totals.missingOutcome}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            Da Fare Oggi
          </div>
          <div className="text-xl font-black text-sky-700 mt-0.5">{totals.todoToday}</div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            Assenti / Da Richiamare
          </div>
          <div className="text-xl font-black text-amber-600 mt-0.5">{totals.recall}</div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            In Attesa Risposta
          </div>
          <div className="text-xl font-black text-violet-700 mt-0.5">{totals.waiting}</div>
        </div>
        <div className="px-4 py-3 col-span-2 sm:col-span-1">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            Chiusi Oggi / 7gg
          </div>
          <div className="text-xl font-black text-emerald-700 mt-0.5">
            {totals.doneToday}
            <span className="text-xs font-bold text-slate-400 ml-1">/ {totals.doneWeek}</span>
          </div>
        </div>
      </div>

      {/* Per-member table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-white text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
              <th className="py-3 px-5">Profilo</th>
              <th className="py-3 px-4 text-center">Esiti Mancanti</th>
              <th className="py-3 px-4 text-center">Da Fare Oggi</th>
              <th className="py-3 px-4 text-center">Da Richiamare / Assenti</th>
              <th className="py-3 px-4 text-center">In Attesa Risposta</th>
              <th className="py-3 px-4 text-center">Completati (Oggi / 7gg)</th>
              <th className="py-3 px-5 text-right">Bacheca</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {profiles.map((p) => {
              const h = healthMap[p.key] || {
                open: 0,
                total: 0,
                todoToday: 0,
                missingOutcome: 0,
                recall: 0,
                assenti: 0,
                waiting: 0,
                doneToday: 0,
                doneWeek: 0,
              };
              const st = PROFILE_ACCENT_STYLES[p.accent];

              return (
                <tr
                  key={p.key}
                  onClick={() => onSelectProfile(p.key)}
                  className={cn(
                    "hover:bg-slate-50 transition-colors cursor-pointer group",
                    h.missingOutcome > 0 && "bg-rose-50/40 hover:bg-rose-50/70"
                  )}
                >
                  <td className="py-3.5 px-5">
                    <div className="flex items-center gap-3">
                      <span
                        className={cn(
                          "h-9 w-9 rounded-xl font-black text-xs flex items-center justify-center shadow-xs shrink-0",
                          st.avatarBg
                        )}
                      >
                        {p.initials}
                      </span>
                      <div>
                        <div className="font-extrabold text-sm text-slate-900">{p.name}</div>
                        <div className="text-[11px] font-medium text-slate-400">{p.subtitle}</div>
                      </div>
                    </div>
                  </td>

                  <td className="py-3.5 px-4 text-center">
                    {h.missingOutcome > 0 ? (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-600 text-white text-xs font-black shadow-xs">
                        <AlertCircle size={12} /> {h.missingOutcome}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold">
                        <CheckCircle2 size={12} /> 0
                      </span>
                    )}
                  </td>

                  <td className="py-3.5 px-4 text-center">
                    <span className="inline-flex items-center justify-center min-w-[32px] px-2.5 py-1 rounded-full bg-sky-50 text-sky-800 border border-sky-200 text-xs font-black">
                      {h.todoToday}
                    </span>
                  </td>

                  <td className="py-3.5 px-4 text-center">
                    <div className="inline-flex items-center gap-1.5">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-black border",
                          h.recall > 0
                            ? "bg-amber-100 text-amber-900 border-amber-300"
                            : "bg-slate-50 text-slate-400 border-slate-200"
                        )}
                      >
                        <PhoneCall size={11} /> {h.recall}
                      </span>
                      {h.assenti > 0 && (
                        <span className="text-[10px] font-bold text-amber-700">
                          ({h.assenti} ass.)
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="py-3.5 px-4 text-center">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-black border",
                        h.waiting > 0
                          ? "bg-violet-50 text-violet-800 border-violet-200"
                          : "bg-slate-50 text-slate-400 border-slate-200"
                      )}
                    >
                      <Clock size={11} /> {h.waiting}
                    </span>
                  </td>

                  <td className="py-3.5 px-4 text-center">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-black">
                      {h.doneToday}
                      <span className="font-semibold opacity-65">/ {h.doneWeek}</span>
                    </span>
                  </td>

                  <td className="py-3.5 px-5 text-right">
                    <span className="inline-flex items-center gap-1 text-xs font-extrabold text-[#147d81] group-hover:translate-x-0.5 transition-transform">
                      Apri <ArrowRight size={14} />
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
