// src/components/tasks/TaskReminderNotifier.tsx
"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlarmClock,
  BellRing,
  Check,
  Clock,
  ExternalLink,
  MessageCircle,
  Phone,
  X,
} from "lucide-react";
import { useProfile } from "@/contexts/ProfileContext";
import { PROFILE_ACCENT_STYLES, WorkspaceTask } from "@/lib/workspaceTypes";
import { cleanPhone } from "@/lib/whatsapp";
import { cn } from "@/lib/utils";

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
  return `${profileKey}::${task.id}::${task.dueDate || ""}::${task.dueTime || ""}`;
}

export default function TaskReminderNotifier() {
  const router = useRouter();
  const { activeProfile, getWorkspaceHeaders } = useProfile();

  const [myTasks, setMyTasks] = useState<WorkspaceTask[]>([]);
  const [activeAlerts, setActiveAlerts] = useState<WorkspaceTask[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Per-session dismissed fingerprints & snooze timestamps
  const dismissedRef = useRef<Set<string>>(new Set());
  const browserNotifiedRef = useRef<Set<string>>(new Set());
  const snoozedRef = useRef<Record<string, number>>({});

  // Reset alerts when profile changes
  useEffect(() => {
    setActiveAlerts([]);
    setMyTasks([]);
  }, [activeProfile?.key]);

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
    const onUpdated = () => fetchMyTasks();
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
        if (!task.dueDate || !task.dueTime) continue;
        if (task.dueDate !== dateISO) continue;
        if (task.dueTime > timeHHMM) continue;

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
              const notif = new Notification(`Promemoria ${task.dueTime} — ${task.title}`, {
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

  const dismissAlert = (task: WorkspaceTask) => {
    if (!activeProfile?.key) return;
    const fp = reminderFingerprint(activeProfile.key, task);
    dismissedRef.current.add(fp);
    setActiveAlerts((prev) => prev.filter((t) => t.id !== task.id));
  };

  const snoozeAlert = (task: WorkspaceTask, minutes = 15) => {
    if (!activeProfile?.key) return;
    const fp = reminderFingerprint(activeProfile.key, task);
    snoozedRef.current[fp] = Date.now() + minutes * 60_000;
    browserNotifiedRef.current.delete(fp);
    setActiveAlerts((prev) => prev.filter((t) => t.id !== task.id));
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
        window.dispatchEvent(new CustomEvent("gl-workspace-updated"));
      }
    } finally {
      setBusyId(null);
    }
  };

  if (!activeProfile || activeAlerts.length === 0) return null;

  const accent = PROFILE_ACCENT_STYLES[activeProfile.accent];

  return (
    <div className="fixed bottom-4 right-4 z-[90] flex flex-col gap-3 w-[calc(100vw-2rem)] max-w-sm pointer-events-none">
      {activeAlerts.map((task) => {
        const tel = task.phone ? cleanPhone(task.phone) : "";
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
                  Promemoria Task • {task.dueTime}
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

              <div className="pt-2 border-t border-slate-100 flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  disabled={busyId === task.id}
                  onClick={() => completeTask(task)}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold cursor-pointer disabled:opacity-60"
                >
                  <Check size={13} /> Fatto
                </button>
                <button
                  type="button"
                  onClick={() => snoozeAlert(task, 15)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold cursor-pointer"
                  title="Ripeti avviso tra 15 minuti"
                >
                  <AlarmClock size={12} /> +15m
                </button>
                <button
                  type="button"
                  onClick={() => {
                    dismissAlert(task);
                    router.push(
                      `/tasks?date=${encodeURIComponent(task.dueDate || getRomeNowParts().dateISO)}&task=${encodeURIComponent(task.id)}`
                    );
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold cursor-pointer"
                >
                  <ExternalLink size={12} /> Apri
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
