// src/components/dashboard/MyDayWidget.tsx
"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CalendarCheck,
  Clock,
  KanbanSquare,
  PhoneCall,
} from "lucide-react";
import { useProfile } from "@/contexts/ProfileContext";
import {
  PROFILE_ACCENT_STYLES,
  TeamMemberHealth,
} from "@/lib/workspaceTypes";
import { cn } from "@/lib/utils";

export default function MyDayWidget() {
  const { activeProfile, getWorkspaceHeaders } = useProfile();
  const [health, setHealth] = useState<TeamMemberHealth | null>(null);
  const [loading, setLoading] = useState(false);

  const loadMyDay = useCallback(async () => {
    if (!activeProfile?.key) return;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/workspace/board?myDay=1&ownerKey=${encodeURIComponent(activeProfile.key)}`,
        {
          headers: getWorkspaceHeaders(),
          cache: "no-store",
        }
      );
      if (!res.ok) return;
      const data = await res.json();
      if (data?.health) setHealth(data.health);
    } catch {
      // non-fatal
    } finally {
      setLoading(false);
    }
  }, [activeProfile?.key, getWorkspaceHeaders]);

  useEffect(() => {
    setHealth(null);
    if (activeProfile?.key) {
      loadMyDay();
    }
  }, [activeProfile?.key, loadMyDay]);

  useEffect(() => {
    const onUpdated = () => loadMyDay();
    window.addEventListener("gl-workspace-updated", onUpdated);
    return () => window.removeEventListener("gl-workspace-updated", onUpdated);
  }, [loadMyDay]);

  if (!activeProfile) return null;

  const accent = PROFILE_ACCENT_STYLES[activeProfile.accent];

  return (
    <div
      className={cn(
        "rounded-2xl bg-white border border-slate-200 shadow-xs p-4 md:px-5 md:py-4 border-l-4 transition-all",
        accent.borderLeft
      )}
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        {/* Greeting + Avatar */}
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={cn(
              "h-10 w-10 rounded-xl font-black text-xs flex items-center justify-center shadow-xs shrink-0",
              accent.avatarBg
            )}
          >
            {activeProfile.initials}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-black text-slate-900 text-sm md:text-base leading-tight">
                Ciao {activeProfile.name} — La tua giornata
              </h3>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200">
                {activeProfile.subtitle}
              </span>
            </div>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              {loading && !health
                ? "Caricamento dei tuoi task..."
                : health
                  ? health.missingOutcome > 0
                    ? `Attenzione: hai ${health.missingOutcome} ${
                        health.missingOutcome === 1
                          ? "appuntamento senza esito"
                          : "appuntamenti senza esito"
                      } da chiudere.`
                    : "Tutti gli esiti passati sono in ordine! Ecco il riepilogo dei tuoi sospesi."
                  : "Apri la tua bacheca per gestire appuntamenti, assenti e appunti."}
            </p>
          </div>
        </div>

        {/* Clickable Live Stat Pills + CTA */}
        <div className="flex items-center gap-2 flex-wrap">
          {health && (
            <>
              <Link
                href="/tasks"
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-extrabold transition-colors",
                  health.todoToday > 0
                    ? "bg-sky-50 hover:bg-sky-100 border-sky-200 text-sky-900"
                    : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-500"
                )}
              >
                <CalendarCheck
                  size={13}
                  className={health.todoToday > 0 ? "text-sky-600" : "text-slate-400"}
                />
                <span>{health.todoToday}</span>
                <span className="font-semibold opacity-80">Da fare</span>
              </Link>

              <Link
                href="/tasks"
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-extrabold transition-colors",
                  health.recall > 0
                    ? "bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-900"
                    : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-500"
                )}
              >
                <PhoneCall
                  size={13}
                  className={health.recall > 0 ? "text-amber-600" : "text-slate-400"}
                />
                <span>{health.recall}</span>
                <span className="font-semibold opacity-80">
                  {health.assenti > 0 ? `Assenti/Richiami` : `Da richiamare`}
                </span>
              </Link>

              <Link
                href="/tasks"
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-extrabold transition-colors",
                  health.waiting > 0
                    ? "bg-violet-50 hover:bg-violet-100 border-violet-200 text-violet-900"
                    : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-500"
                )}
              >
                <Clock
                  size={13}
                  className={health.waiting > 0 ? "text-violet-600" : "text-slate-400"}
                />
                <span>{health.waiting}</span>
                <span className="font-semibold opacity-80">In attesa</span>
              </Link>

              {health.missingOutcome > 0 && (
                <Link
                  href="/tasks?filter=missing_outcome"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-black shadow-xs transition-colors"
                >
                  <AlertCircle size={13} />
                  <span>{health.missingOutcome}</span>
                  <span>Esiti mancanti</span>
                </Link>
              )}
            </>
          )}

          <Link
            href="/tasks"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold shadow-xs transition-colors"
          >
            <KanbanSquare size={13} />
            <span>Apri Task</span>
            <ArrowRight size={13} />
          </Link>
        </div>
      </div>
    </div>
  );
}
