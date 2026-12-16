// src/components/tasks/ContactAttemptBar.tsx
"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlarmClock,
  Check,
  MessageCircle,
  Pencil,
  PhoneMissed,
  Trash2,
  X,
} from "lucide-react";

interface Props {
  contactAttempts?: number;
  personalNotes?: string;
  currentReminderDate?: string | null;
  currentReminderTime?: string | null;
  saving?: boolean;
  onLogAttempt: (label: string) => Promise<void> | void;
  onSetReminder: (dateISO: string | null, timeHHMM: string | null) => Promise<void> | void;
  onUpdateAttemptLine?: (lineIndex: number, newLine: string | null) => Promise<void> | void;
}

const ATTEMPT_LINE_REGEX = /^(\d{2}\/\d{2}(?:,\s*|\s+)\d{2}:\d{2})\s+—\s+(.+)$/;

function getRomeDateAndPlusHours(addHours: number): { dateISO: string; timeHHMM: string } {
  const dt = new Date(Date.now() + addHours * 60 * 60 * 1000);
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Rome",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(dt);
    const y = parts.find((p) => p.type === "year")?.value || "2026";
    const m = parts.find((p) => p.type === "month")?.value || "01";
    const d = parts.find((p) => p.type === "day")?.value || "01";
    const rawH = parts.find((p) => p.type === "hour")?.value || "10";
    const hh = rawH === "24" ? "00" : rawH;
    const mm = parts.find((p) => p.type === "minute")?.value || "00";
    return { dateISO: `${y}-${m}-${d}`, timeHHMM: `${hh}:${mm}` };
  } catch {
    return {
      dateISO: dt.toISOString().slice(0, 10),
      timeHHMM: `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`,
    };
  }
}

function getTomorrowRomeISO(): string {
  const dt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Rome",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(dt);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback
  }
  return dt.toISOString().slice(0, 10);
}

export default function ContactAttemptBar({
  contactAttempts = 0,
  personalNotes = "",
  currentReminderDate,
  currentReminderTime,
  saving = false,
  onLogAttempt,
  onSetReminder,
  onUpdateAttemptLine,
}: Props) {
  const [askReminder, setAskReminder] = useState(false);
  const [showCustomPicker, setShowCustomPicker] = useState(false);
  const [customDate, setCustomDate] = useState(() => currentReminderDate || getTomorrowRomeISO());
  const [customTime, setCustomTime] = useState(() => currentReminderTime || "10:00");
  const [feedback, setFeedback] = useState<string | null>(null);

  // Inline edit state for individual logged contact attempts
  const [editingLineIdx, setEditingLineIdx] = useState<number | null>(null);
  const [editingStamp, setEditingStamp] = useState("");
  const [editingBody, setEditingBody] = useState("");

  useEffect(() => {
    if (currentReminderDate) setCustomDate(currentReminderDate);
    if (currentReminderTime) setCustomTime(currentReminderTime);
  }, [currentReminderDate, currentReminderTime]);

  const loggedAttempts = useMemo(() => {
    const lines = (personalNotes || "").split("\n");
    const matches: { lineIndex: number; full: string; stamp: string; body: string }[] = [];
    lines.forEach((raw, idx) => {
      const trimmed = raw.trim();
      const m = trimmed.match(ATTEMPT_LINE_REGEX);
      if (m) {
        matches.push({
          lineIndex: idx,
          full: trimmed,
          stamp: m[1],
          body: m[2],
        });
      }
    });
    return matches;
  }, [personalNotes]);

  const handleQuickLog = async (label: string) => {
    await onLogAttempt(label);
    setFeedback(`Registrato: ${label}`);
    setAskReminder(true);
    setShowCustomPicker(false);
  };

  const handleQuickReminder = async (
    dateISO: string | null,
    timeHHMM: string | null,
    text: string
  ) => {
    await onSetReminder(dateISO, timeHHMM);
    setFeedback(text);
    setAskReminder(false);
    setShowCustomPicker(false);
  };

  const openReminderEditor = () => {
    setCustomDate(currentReminderDate || getTomorrowRomeISO());
    setCustomTime(currentReminderTime || "10:00");
    setAskReminder(true);
    setShowCustomPicker(true);
  };

  const startEditingAttempt = (item: { lineIndex: number; stamp: string; body: string }) => {
    setEditingLineIdx(item.lineIndex);
    setEditingStamp(item.stamp);
    setEditingBody(item.body);
  };

  const saveEditedAttempt = async () => {
    if (editingLineIdx === null || !onUpdateAttemptLine) return;
    const cleanBody = editingBody.trim();
    if (!cleanBody) return;
    await onUpdateAttemptLine(editingLineIdx, `${editingStamp} — ${cleanBody}`);
    setEditingLineIdx(null);
    setFeedback("Tentativo aggiornato");
  };

  const deleteAttempt = async (lineIndex: number) => {
    if (!onUpdateAttemptLine) return;
    await onUpdateAttemptLine(lineIndex, null);
    if (editingLineIdx === lineIndex) setEditingLineIdx(null);
    setFeedback("Tentativo rimosso");
  };

  return (
    <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/90 space-y-2.5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-900">
          Log Veloce Ricontatto
        </span>
        <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-800 flex-wrap">
          {contactAttempts > 0 && (
            <span className="px-2 py-0.5 rounded-full bg-amber-200/70 text-amber-950">
              {contactAttempts} {contactAttempts === 1 ? "tentativo" : "tentativi"}
            </span>
          )}
          {currentReminderDate && currentReminderTime ? (
            <div className="inline-flex items-center rounded-full bg-white border border-amber-300 text-amber-900 overflow-hidden shadow-2xs">
              <button
                type="button"
                disabled={saving}
                onClick={openReminderEditor}
                className="inline-flex items-center gap-1 px-2 py-0.5 hover:bg-amber-100/80 transition-colors cursor-pointer"
                title="Modifica data/ora del promemoria di ricontatto"
              >
                <AlarmClock size={11} className="text-amber-700" />
                <span>
                  {currentReminderDate.slice(8, 10)}/{currentReminderDate.slice(5, 7)} •{" "}
                  {currentReminderTime}
                </span>
                <Pencil size={10} className="text-amber-600 ml-0.5" />
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleQuickReminder(null, null, "Promemoria rimosso")}
                className="px-1.5 py-0.5 border-l border-amber-200 hover:bg-rose-50 text-slate-400 hover:text-rose-600 transition-colors cursor-pointer"
                title="Rimuovi promemoria"
              >
                <X size={11} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={openReminderEditor}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white hover:bg-amber-100 border border-amber-300 text-amber-900 transition-colors cursor-pointer"
              title="Imposta un promemoria di ricontatto"
            >
              <AlarmClock size={11} className="text-amber-700" />
              <span>Imposta promemoria</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => handleQuickLog("📞 Non risponde")}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-rose-50 border border-amber-200 hover:border-rose-300 text-xs font-extrabold text-slate-800 hover:text-rose-700 transition-colors cursor-pointer disabled:opacity-60"
        >
          <PhoneMissed size={14} className="text-rose-600" />
          Non risponde
        </button>

        <button
          type="button"
          disabled={saving}
          onClick={() => handleQuickLog("💬 Scritto su WA")}
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-emerald-50 border border-amber-200 hover:border-emerald-300 text-xs font-extrabold text-slate-800 hover:text-emerald-700 transition-colors cursor-pointer disabled:opacity-60"
        >
          <MessageCircle size={14} className="text-emerald-600" />
          Scritto su WA
        </button>
      </div>

      {feedback && (
        <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
          <Check size={12} /> {feedback}
        </div>
      )}

      {/* Editable reminder panel (opens after logging OR anytime by clicking the reminder pill) */}
      {askReminder && (
        <div className="pt-2 border-t border-amber-200/80 space-y-2">
          <div className="text-[11px] font-extrabold text-amber-950 flex items-center justify-between gap-1.5">
            <span className="inline-flex items-center gap-1.5">
              <AlarmClock size={13} className="text-amber-700" />
              {currentReminderDate && currentReminderTime
                ? "Modifica promemoria di ricontatto"
                : "Vuoi impostare un promemoria di notifica?"}
            </span>
            <button
              type="button"
              onClick={() => {
                setAskReminder(false);
                setShowCustomPicker(false);
              }}
              className="p-0.5 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
              title="Chiudi"
            >
              <X size={13} />
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                const { dateISO, timeHHMM } = getRomeDateAndPlusHours(2);
                handleQuickReminder(
                  dateISO,
                  timeHHMM,
                  `Promemoria spostato: tra 2 ore (${timeHHMM})`
                );
              }}
              className="px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-extrabold cursor-pointer"
            >
              +2 ore
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                const tmr = getTomorrowRomeISO();
                handleQuickReminder(tmr, "10:00", "Promemoria spostato: domani alle 10:00");
              }}
              className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold cursor-pointer"
            >
              Domani 10:00
            </button>
            <button
              type="button"
              onClick={() => setShowCustomPicker((v) => !v)}
              className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-bold cursor-pointer"
            >
              Scegli data/ora
            </button>
            {currentReminderDate && currentReminderTime && (
              <button
                type="button"
                disabled={saving}
                onClick={() => handleQuickReminder(null, null, "Promemoria rimosso")}
                className="px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer"
              >
                Rimuovi
              </button>
            )}
          </div>

          {showCustomPicker && (
            <div className="flex items-center gap-2 flex-wrap pt-1">
              <input
                type="date"
                value={customDate}
                onChange={(e) => setCustomDate(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl border border-amber-300 bg-white text-xs font-bold outline-none"
              />
              <input
                type="time"
                value={customTime}
                onChange={(e) => setCustomTime(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl border border-amber-300 bg-white text-xs font-bold outline-none"
              />
              <button
                type="button"
                disabled={saving || !customDate || !customTime}
                onClick={() =>
                  handleQuickReminder(
                    customDate,
                    customTime,
                    `Promemoria salvato: ${customDate.slice(8, 10)}/${customDate.slice(5, 7)} alle ${customTime}`
                  )
                }
                className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
              >
                Salva orario
              </button>
            </div>
          )}
        </div>
      )}

      {/* Logged attempts history — editable & removable */}
      {loggedAttempts.length > 0 && onUpdateAttemptLine && (
        <div className="pt-2 border-t border-amber-200/80 space-y-1.5">
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800/80 block">
            Tentativi salvati (modificabili)
          </span>
          <div className="space-y-1 max-h-36 overflow-y-auto pr-0.5">
            {loggedAttempts.map((item) => {
              const isEditing = editingLineIdx === item.lineIndex;
              return (
                <div
                  key={`${item.lineIndex}-${item.stamp}`}
                  className="bg-white/90 border border-amber-200/80 rounded-xl px-2.5 py-1.5 text-xs"
                >
                  {isEditing ? (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <input
                          type="text"
                          value={editingStamp}
                          onChange={(e) => setEditingStamp(e.target.value)}
                          className="w-28 px-2 py-1 rounded-lg border border-amber-300 text-[11px] font-mono font-bold outline-none"
                          title="Data e ora"
                        />
                        <input
                          type="text"
                          value={editingBody}
                          onChange={(e) => setEditingBody(e.target.value)}
                          className="flex-1 min-w-[140px] px-2 py-1 rounded-lg border border-amber-300 text-xs font-semibold outline-none"
                          placeholder="Esito tentativo..."
                        />
                      </div>
                      <div className="flex items-center justify-between gap-1.5 flex-wrap">
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setEditingBody("📞 Non risponde")}
                            className="px-2 py-0.5 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[10px] font-bold cursor-pointer"
                          >
                            📞 Non risponde
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingBody("💬 Scritto su WA")}
                            className="px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-bold cursor-pointer"
                          >
                            💬 Scritto su WA
                          </button>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={saving || !editingBody.trim()}
                            onClick={saveEditedAttempt}
                            className="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          >
                            Salva
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingLineIdx(null)}
                            className="px-2 py-1 rounded-lg text-[11px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                          >
                            Annulla
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-700 truncate">
                        <span className="font-mono text-slate-500">{item.stamp}</span> —{" "}
                        {item.body}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => startEditingAttempt(item)}
                          className="p-1 rounded-lg text-slate-400 hover:text-amber-700 hover:bg-amber-50 transition-colors cursor-pointer"
                          title="Modifica questo tentativo"
                        >
                          <Pencil size={12} />
                        </button>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => deleteAttempt(item.lineIndex)}
                          className="p-1 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                          title="Elimina questo tentativo"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
