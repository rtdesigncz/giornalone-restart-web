// src/components/tasks/TaskReminderNotifier.tsx
"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlarmClock,
  BellRing,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MessageCircle,
  Phone,
  X,
} from "lucide-react";
import { useProfile } from "@/contexts/ProfileContext";
import { PROFILE_ACCENT_STYLES, WorkspaceTask } from "@/lib/workspaceTypes";
import { cleanPhone } from "@/lib/whatsapp";
import { getSectionLabel } from "@/lib/sections";
import { cn } from "@/lib/utils";
import { supabase } from "@/lib/supabaseClient";
import { useOutcomeManager } from "@/hooks/useOutcomeManager";
import OutcomeButtons from "@/components/outcomes/OutcomeButtons";
import {
  AbsentPopup,
  ReschedulePopup,
  SalePopup,
  VerifyPopup,
} from "@/components/outcomes/OutcomePopups";
import EntryDrawer from "@/components/agenda/EntryDrawer";

function getRomeNowParts(): { dateISO: string; timeHHMM: string } {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Rome",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === "year")?.value || "2026";
    const m = parts.find((p) => p.type === "month")?.value || "01";
    const d = parts.find((p) => p.type === "day")?.value || "01";
    const rawH = parts.find((p) => p.type === "hour")?.value || "00";
    const hh = rawH === "24" ? "00" : rawH;
    const mm = parts.find((p) => p.type === "minute")?.value || "00";
    return { dateISO: `${y}-${m}-${d}`, timeHHMM: `${hh}:${mm}` };
  } catch {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    const hh = String(now.getHours()).padStart(2, "0");
    const mm = String(now.getMinutes()).padStart(2, "0");
    return { dateISO: `${y}-${m}-${d}`, timeHHMM: `${hh}:${mm}` };
  }
}

function playGentleChime() {
  try {
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [880, 1174.66]; // A5 -> D6 soft chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.48);
    });
  } catch {
    // Ignore audio restriction before user gesture
  }
}

function reminderFingerprint(profileKey: string, task: WorkspaceTask): string {
  const effDate = task.reminderDate || task.dueDate || "";
  const effTime = task.reminderTime || task.dueTime || "";
  return `${profileKey}::${task.id}::${effDate}::${effTime}`;
}

export default function TaskReminderNotifier() {
  const router = useRouter();
  const { activeProfile, getWorkspaceHeaders } = useProfile();

  const [myTasks, setMyTasks] = useState<WorkspaceTask[]>([]);
  const [activeAlerts, setActiveAlerts] = useState<WorkspaceTask[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Live Agenda entries & subscription types for direct outcome buttons inside reminder notifications
  const [agendaEntries, setAgendaEntries] = useState<Record<string, any>>({});
  const [loadingEntries, setLoadingEntries] = useState(false);
  const [subscriptionTypes, setSubscriptionTypes] = useState<string[]>([]);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const pendingOutcomeTaskRef = useRef<WorkspaceTask | null>(null);

  // Per-session dismissed fingerprints & snooze timestamps
  const dismissedRef = useRef<Set<string>>(new Set());
  const browserNotifiedRef = useRef<Set<string>>(new Set());
  const snoozedRef = useRef<Record<string, number>>({});

  // Reset alerts when profile changes
  useEffect(() => {
    setActiveAlerts([]);
    setMyTasks([]);
    setAgendaEntries({});
  }, [activeProfile?.key]);

  const showFeedback = useCallback((msg: string) => {
    setFeedbackMsg(msg);
    setTimeout(() => {
      setFeedbackMsg((curr) => (curr === msg ? null : curr));
    }, 3500);
  }, []);

  const fetchMyTasks = useCallback(async () => {
    if (!activeProfile?.key) return;
    try {
      const res = await fetch(
        `/api/workspace/board?ownerKey=${encodeURIComponent(activeProfile.key)}`,
        {
          headers: getWorkspaceHeaders(),
          cache: "no-store",
        }
      );
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data?.board?.tasks)) {
        setMyTasks(data.board.tasks);
      }
    } catch {
      // ignore transient network errors
    }
  }, [activeProfile?.key, getWorkspaceHeaders]);

  // Poll every 30s + listen to local workspace updates
  useEffect(() => {
    if (!activeProfile?.key) return;
    fetchMyTasks();
    const poll = setInterval(fetchMyTasks, 30_000);
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.source === "notifier") return;
      fetchMyTasks();
    };
    window.addEventListener("gl-workspace-updated", onUpdated);
    return () => {
      clearInterval(poll);
      window.removeEventListener("gl-workspace-updated", onUpdated);
    };
  }, [activeProfile?.key, fetchMyTasks]);

  // Evaluate due tasks every 10s
  useEffect(() => {
    if (!activeProfile?.key) return;

    const evaluate = () => {
      const { dateISO, timeHHMM } = getRomeNowParts();
      const nowMs = Date.now();
      const dueNow: WorkspaceTask[] = [];
      let shouldChime = false;

      for (const task of myTasks) {
        if (task.ownerKey !== activeProfile.key) continue;
        if (task.columnId === "done") continue;
        const effDate = task.reminderDate || task.dueDate;
        const effTime = task.reminderTime || task.dueTime;
        if (!effDate || !effTime) continue;
        if (effDate !== dateISO) continue;
        if (effTime > timeHHMM) continue;

        const fp = reminderFingerprint(activeProfile.key, task);
        if (dismissedRef.current.has(fp)) continue;

        const snoozeUntil = snoozedRef.current[fp] || 0;
        if (snoozeUntil > nowMs) continue;

        dueNow.push(task);

        if (!browserNotifiedRef.current.has(fp)) {
          browserNotifiedRef.current.add(fp);
          shouldChime = true;

          // Native Desktop Notification if granted
          if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
            try {
              const displayTime = task.reminderTime || task.dueTime || "";
              const notif = new Notification(`Promemoria ${displayTime} — ${task.title}`, {
                body: [
                  task.clientName && task.clientName !== task.title ? `Cliente: ${task.clientName}` : "",
                  task.personalNotes?.trim() || task.agendaNote?.trim() || "È l'orario del tuo task.",
                ]
                  .filter(Boolean)
                  .join("\n"),
                icon: "/icon.png",
                tag: fp,
              });
              notif.onclick = () => {
                window.focus();
                router.push(
                  `/tasks?date=${encodeURIComponent(task.dueDate || dateISO)}&task=${encodeURIComponent(task.id)}`
                );
                notif.close();
              };
            } catch {
              // Ignore Notification constructor errors on older browsers
            }
          }
        }
      }

      if (shouldChime) {
        playGentleChime();
      }

      setActiveAlerts(dueNow.slice(0, 3));
    };

    evaluate();
    const tick = setInterval(evaluate, 10_000);
    return () => clearInterval(tick);
  }, [activeProfile?.key, myTasks, router]);

  // Fetch live Agenda entries + subscription types whenever active Agenda reminders appear
  const activeAgendaIdsKey = activeAlerts
    .filter((t) => t.sourceType === "agenda" && t.sourceId)
    .map((t) => t.sourceId as string)
    .sort()
    .join(",");

  useEffect(() => {
    if (!activeAgendaIdsKey) return;
    const ids = activeAgendaIdsKey.split(",").filter(Boolean);
    if (ids.length === 0) return;

    let cancelled = false;
    setLoadingEntries(true);
    (async () => {
      try {
        const { data } = await supabase
          .from("entries")
          .select("*, consulente:consulenti(*), tipo_abbonamento:tipi_abbonamento(*)")
          .in("id", ids);
        if (cancelled) return;
        if (Array.isArray(data)) {
          setAgendaEntries((prev) => {
            const next = { ...prev };
            for (const row of data) {
              next[row.id] = row;
            }
            return next;
          });
        }
      } finally {
        if (!cancelled) setLoadingEntries(false);
      }
    })();

    if (subscriptionTypes.length === 0) {
      fetch("/api/settings/tipo/list")
        .then((r) => (r.ok ? r.json() : { items: [] }))
        .then((d) => {
          if (!cancelled && Array.isArray(d?.items)) {
            setSubscriptionTypes(d.items.map((t: any) => t.name).filter(Boolean));
          }
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [activeAgendaIdsKey, subscriptionTypes.length]);

  const dismissAlert = useCallback(
    (task: WorkspaceTask) => {
      if (!activeProfile?.key) return;
      const fp = reminderFingerprint(activeProfile.key, task);
      dismissedRef.current.add(fp);
      setActiveAlerts((prev) => prev.filter((t) => t.id !== task.id));
    },
    [activeProfile?.key]
  );

  const snoozeAlert = (task: WorkspaceTask, minutes = 15) => {
    if (!activeProfile?.key) return;
    const fp = reminderFingerprint(activeProfile.key, task);
    snoozedRef.current[fp] = Date.now() + minutes * 60_000;
    browserNotifiedRef.current.delete(fp);
    setActiveAlerts((prev) => prev.filter((t) => t.id !== task.id));
  };

  const handleAfterAgendaOutcome = useCallback(async () => {
    const targetTask = pendingOutcomeTaskRef.current;
    if (targetTask) {
      dismissAlert(targetTask);
      pendingOutcomeTaskRef.current = null;
    }
    await fetchMyTasks();
    window.dispatchEvent(new CustomEvent("gl-workspace-updated", { detail: { source: "notifier" } }));
    showFeedback("Esito salvato in Agenda e sincronizzato!");
  }, [dismissAlert, fetchMyTasks, showFeedback]);

  const {
    salePopup,
    setSalePopup,
    reschedulePopup,
    setReschedulePopup,
    verifyPopup,
    setVerifyPopup,
    absentPopup,
    setAbsentPopup,
    rescheduleDrawerOpen,
    setRescheduleDrawerOpen,
    rescheduleEntryData,
    handleOutcomeClick,
    confirmVerify,
    confirmSale,
    confirmMiss,
    confirmAbsent,
    onRescheduleSaved,
  } = useOutcomeManager(handleAfterAgendaOutcome);

  const handleTelefonicoContattato = async (task: WorkspaceTask, entry: any) => {
    setBusyId(task.id);
    try {
      const nextVal = !entry.contattato;
      await supabase.from("entries").update({ contattato: nextVal }).eq("id", entry.id);
      dismissAlert(task);
      await fetchMyTasks();
      window.dispatchEvent(new CustomEvent("gl-workspace-updated", { detail: { source: "notifier" } }));
      showFeedback(nextVal ? "Segnato come Contattato in Agenda!" : "Stato Contattato rimosso.");
    } finally {
      setBusyId(null);
    }
  };

  const completeTask = async (task: WorkspaceTask) => {
    if (!activeProfile?.key) return;
    setBusyId(task.id);
    try {
      const res = await fetch("/api/workspace/board", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...getWorkspaceHeaders(),
        },
        body: JSON.stringify({
          action: "updateTask",
          ownerKey: activeProfile.key,
          taskId: task.id,
          patch: { columnId: "done" },
        }),
      });
      if (res.ok) {
        dismissAlert(task);
        setMyTasks((prev) =>
          prev.map((t) => (t.id === task.id ? { ...t, columnId: "done" } : t))
        );
        window.dispatchEvent(new CustomEvent("gl-workspace-updated", { detail: { source: "notifier" } }));
      }
    } finally {
      setBusyId(null);
    }
  };

  const hasOpenOutcomeModal =
    salePopup.open ||
    reschedulePopup.open ||
    verifyPopup.open ||
    absentPopup.open ||
    rescheduleDrawerOpen;

  if (!activeProfile || (activeAlerts.length === 0 && !hasOpenOutcomeModal && !feedbackMsg)) {
    return null;
  }

  const accent = PROFILE_ACCENT_STYLES[activeProfile.accent];
  const todayISO = getRomeNowParts().dateISO;

  return (
    <>
      {(activeAlerts.length > 0 || feedbackMsg) && (
        <div className="fixed bottom-4 right-4 z-[90] flex flex-col gap-3 w-[calc(100vw-2rem)] max-w-sm pointer-events-none">
          {feedbackMsg && (
            <div className="pointer-events-auto flex items-center gap-2 px-4 py-2.5 rounded-2xl bg-emerald-600 text-white text-xs font-extrabold shadow-xl animate-in slide-in-from-right-4 fade-in duration-200">
              <CheckCircle2 size={15} className="shrink-0" />
              <span>{feedbackMsg}</span>
            </div>
          )}

          {activeAlerts.map((task) => {
            const tel = task.phone ? cleanPhone(task.phone) : "";
            const isAgenda = task.sourceType === "agenda" && Boolean(task.sourceId);
            const linkedEntry = isAgenda && task.sourceId ? agendaEntries[task.sourceId] : null;

            return (
              <div
                key={task.id}
                className={cn(
                  "pointer-events-auto bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden animate-in slide-in-from-right-6 fade-in duration-300 border-l-4",
                  accent.borderLeft
                )}
              >
                <div className="px-4 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <BellRing size={15} className="text-amber-400 shrink-0" />
                    <span className="text-xs font-black tracking-wide uppercase truncate">
                      {isAgenda ? "Promemoria Appuntamento" : "Promemoria Task"} •{" "}
                      {task.reminderTime || task.dueTime}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismissAlert(task)}
                    className="p-1 rounded-lg hover:bg-white/15 text-slate-300 hover:text-white cursor-pointer"
                    title="Chiudi avviso"
                  >
                    <X size={14} />
                  </button>
                </div>

                <div className="p-4 space-y-2.5">
                  <div>
                    {isAgenda && task.agendaSection && (
                      <span className="inline-block text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md bg-cyan-50 text-cyan-800 border border-cyan-200 mb-1.5">
                        {getSectionLabel(task.agendaSection)}
                      </span>
                    )}
                    <div className="font-black text-slate-900 text-sm leading-snug">
                      {task.title}
                    </div>
                    {task.clientName &&
                      task.clientName.toLowerCase() !== task.title.toLowerCase() && (
                        <div className="text-xs font-semibold text-slate-500 mt-0.5">
                          Cliente: {task.clientName}
                        </div>
                      )}
                    {(task.personalNotes?.trim() || task.agendaNote?.trim()) && (
                      <p className="text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-xl px-2.5 py-1.5 mt-2 line-clamp-2">
                        {task.personalNotes?.trim() || task.agendaNote?.trim()}
                      </p>
                    )}
                  </div>

                  {tel && (
                    <div className="flex items-center gap-1.5">
                      <a
                        href={`tel:${tel}`}
                        className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-sky-50 text-slate-700 hover:text-sky-700"
                      >
                        <Phone size={11} /> {task.phone}
                      </a>
                      <a
                        href={`https://wa.me/${tel.startsWith("39") ? tel : `39${tel}`}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200"
                      >
                        <MessageCircle size={11} /> WhatsApp
                      </a>
                    </div>
                  )}

                  {/* Direct Agenda Outcomes inside in-app reminder notification */}
                  {isAgenda && (
                    <div className="pt-2 border-t border-slate-100 space-y-1.5">
                      <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 block">
                        Imposta esito diretto
                      </span>
                      {loadingEntries && !linkedEntry ? (
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 py-1">
                          <Loader2 size={12} className="animate-spin" /> Caricamento esiti...
                        </div>
                      ) : linkedEntry ? (
                        linkedEntry.section === "APPUNTAMENTI TELEFONICI" ? (
                          <button
                            type="button"
                            disabled={busyId === task.id}
                            onClick={() => handleTelefonicoContattato(task, linkedEntry)}
                            className={cn(
                              "w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-extrabold border transition-colors cursor-pointer disabled:opacity-60",
                              linkedEntry.contattato
                                ? "bg-emerald-600 text-white border-emerald-700"
                                : "bg-emerald-50 hover:bg-emerald-600 text-emerald-800 hover:text-white border-emerald-200"
                            )}
                          >
                            <Phone size={13} />
                            {linkedEntry.contattato ? "Contattato ✓" : "Segna come Contattato"}
                          </button>
                        ) : (
                          <div className="bg-slate-50 rounded-xl p-2 border border-slate-200/80">
                            <OutcomeButtons
                              entry={linkedEntry}
                              onOutcomeClick={(type, entry) => {
                                pendingOutcomeTaskRef.current = task;
                                handleOutcomeClick(type, entry);
                              }}
                              size="sm"
                              showLabels={true}
                              layout="grid"
                              section={linkedEntry.section || task.agendaSection}
                            />
                          </div>
                        )
                      ) : (
                        <p className="text-[11px] text-slate-400 italic">
                          Appuntamento non più presente in Agenda.
                        </p>
                      )}
                    </div>
                  )}

                  <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5 flex-wrap">
                    {!isAgenda && (
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        onClick={() => completeTask(task)}
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold cursor-pointer disabled:opacity-60"
                      >
                        <Check size={13} /> Fatto
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => snoozeAlert(task, 15)}
                      className={cn(
                        "inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold cursor-pointer",
                        isAgenda && "flex-1"
                      )}
                      title="Ripeti avviso tra 15 minuti"
                    >
                      <AlarmClock size={12} /> Rimanda +15m
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        dismissAlert(task);
                        router.push(
                          `/tasks?date=${encodeURIComponent(task.dueDate || todayISO)}&task=${encodeURIComponent(task.id)}`
                        );
                      }}
                      className={cn(
                        "inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer",
                        isAgenda && "flex-1"
                      )}
                    >
                      <ExternalLink size={12} /> Apri Task
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Standard Agenda Outcome Popups & Reschedule Drawer triggered from in-app reminder */}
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

      <EntryDrawer
        isOpen={rescheduleDrawerOpen}
        onClose={() => setRescheduleDrawerOpen(false)}
        entry={rescheduleEntryData}
        section={rescheduleEntryData?.section || "MISS CON APPUNTAMENTO"}
        date={todayISO}
        onSave={onRescheduleSaved}
        onDelete={() => {}}
        allowSectionChange={true}
      />
    </>
  );
}
