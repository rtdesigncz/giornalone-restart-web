// src/components/tasks/WorkspaceBoard.tsx
"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CollisionDetection,
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import {
  Activity,
  AlarmClock,
  AlertCircle,
  Bell,
  BellOff,
  BellRing,
  Calendar,
  CalendarCheck,
  CalendarClock,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Flag,
  GripVertical,
  KanbanSquare,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  MessageCircle,
  NotebookPen,
  PanelRightClose,
  PanelRightOpen,
  Phone,
  PhoneCall,
  Pin,
  Plus,
  RefreshCw,
  Repeat,
  Rows3,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  StickyNote,
  Tag,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { useProfile } from "@/contexts/ProfileContext";
import {
  AppProfile,
  PROFILE_ACCENT_STYLES,
  TeamMemberHealth,
  WORKSPACE_COLUMNS,
  WorkspaceBoardData,
  WorkspaceChecklistItem,
  WorkspaceColumnId,
  WorkspaceColumnMeta,
  WorkspacePriority,
  WorkspaceRecurrence,
  WorkspaceStickyNote,
  WorkspaceTask,
} from "@/lib/workspaceTypes";
import { getSectionLabel } from "@/lib/sections";
import { getLocalDateISO } from "@/lib/dateUtils";
import { cleanPhone } from "@/lib/whatsapp";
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
import EntryDrawer, { isRenewalSection } from "@/components/agenda/EntryDrawer";
import ClientAutocompleteInput from "./ClientAutocompleteInput";
import TeamHealthPanel from "./TeamHealthPanel";
import ContactAttemptBar from "./ContactAttemptBar";

const PRIORITY_RANK: Record<WorkspacePriority, number> = {
  high: 0,
  normal: 1,
  low: 2,
};

const RECURRENCE_LABELS: Record<WorkspaceRecurrence, string> = {
  none: "Nessuna",
  daily: "Ogni giorno",
  weekly: "Ogni settimana",
  monthly: "Ogni mese",
};

const SECTION_BADGE_COLORS: Record<string, string> = {
  "APPUNTAMENTI (Pianificazione)": "bg-sky-50 text-sky-700 border-sky-200",
  "MISS CON APPUNTAMENTO": "bg-orange-50 text-orange-700 border-orange-200",
  "APPUNTAMENTI RINNOVI E INTEGRAZIONI": "bg-emerald-50 text-emerald-700 border-emerald-200",
  "APPUNTAMENTI VERIFICHE DEL BISOGNO": "bg-violet-50 text-violet-700 border-violet-200",
  "APPUNTAMENTI TELEFONICI": "bg-amber-50 text-amber-700 border-amber-200",
};

const NOTE_COLOR_STYLES: Record<
  WorkspaceStickyNote["color"],
  { card: string; border: string; dot: string; label: string }
> = {
  yellow: {
    card: "bg-amber-50/90 text-amber-950",
    border: "border-amber-200",
    dot: "bg-amber-400",
    label: "Giallo",
  },
  teal: {
    card: "bg-cyan-50/90 text-cyan-950",
    border: "border-cyan-200",
    dot: "bg-[#21b5ba]",
    label: "Turchese",
  },
  violet: {
    card: "bg-violet-50/90 text-violet-950",
    border: "border-violet-200",
    dot: "bg-violet-500",
    label: "Viola",
  },
  rose: {
    card: "bg-rose-50/90 text-rose-950",
    border: "border-rose-200",
    dot: "bg-rose-500",
    label: "Rosa",
  },
  slate: {
    card: "bg-slate-100/90 text-slate-900",
    border: "border-slate-200",
    dot: "bg-slate-500",
    label: "Grigio",
  },
};

function formatShortDateIT(dateStr?: string | null): string {
  if (!dateStr) return "";
  try {
    const [y, m, d] = dateStr.split("-").map(Number);
    if (!y || !m || !d) return dateStr;
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short" });
  } catch {
    return dateStr;
  }
}

function getRomeCurrentHHMM(): string {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Rome",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(new Date());
    const rawH = parts.find((p) => p.type === "hour")?.value || "00";
    const hh = rawH === "24" ? "00" : rawH;
    const mm = parts.find((p) => p.type === "minute")?.value || "00";
    return `${hh}:${mm}`;
  } catch {
    const d = new Date();
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
}

/**
 * True when:
 * 1) An Agenda appointment has already passed (past day OR today with passed time)
 *    and STILL has no outcome recorded in Agenda; OR
 * 2) A synced Rinnovo "IN ATTESA" has an expired data_risposta (< todayISO) and is still open.
 * Both escalate into "Da fare" and render in solid high-contrast RED so nothing stays hanging!
 */
function isTaskMissingOutcome(task: WorkspaceTask, todayISO: string, nowHHMM: string): boolean {
  if (task.columnId === "done") return false;
  if (task.sourceType === "rinnovo") {
    return (
      task.agendaOutcome === "Rinnovo In Attesa" &&
      Boolean(task.dueDate && task.dueDate < todayISO)
    );
  }
  if (task.sourceType !== "agenda") return false;
  if (task.agendaOutcome) return false;
  if (!task.dueDate) return false;
  if (task.dueDate < todayISO) return true;
  if (task.dueDate === todayISO && task.dueTime && task.dueTime <= nowHHMM) return true;
  return false;
}

// ============================================================
// Draggable Task Card
// ============================================================
type TaskViewMode = "cards" | "compact" | "list";

function getCompactSourceLabel(task: WorkspaceTask): string {
  if (task.sourceType === "rinnovo") return "Rinnovo";
  if (task.sourceType === "manual") return "Task";
  const sec = (task.agendaSection || "").toUpperCase();
  if (sec.includes("TELEFONIC")) return "Telefonico";
  if (sec.includes("VERIFICH")) return "Verifica";
  if (sec.includes("RINNOV")) return "Rinnovo";
  if (sec.includes("MISS")) return "Miss App.";
  return "Appunt.";
}

function TaskCardContent({
  task,
  todayISO,
  nowHHMM,
  onClick,
  onQuickReschedule,
  isOverlay = false,
  compact = false,
}: {
  task: WorkspaceTask;
  todayISO: string;
  nowHHMM: string;
  onClick?: () => void;
  onQuickReschedule?: (task: WorkspaceTask) => void;
  isOverlay?: boolean;
  compact?: boolean;
}) {
  const isDone = task.columnId === "done";
  const missingOutcome = isTaskMissingOutcome(task, todayISO, nowHHMM);
  const isOverdue = Boolean(!isDone && task.dueDate && task.dueDate < todayISO);
  const isToday = Boolean(task.dueDate && task.dueDate === todayISO);
  const checklistTotal = task.checklist?.length || 0;
  const checklistDone = task.checklist?.filter((c) => c.done).length || 0;
  const hasNotes = Boolean(task.personalNotes?.trim() || task.agendaNote?.trim());
  const tel = task.phone ? cleanPhone(task.phone) : "";

  if (compact) {
    return (
      <div
        onClick={onClick}
        className={cn(
          "group relative rounded-xl border px-2.5 py-2 select-none",
          isOverlay
            ? "bg-white shadow-2xl border-[#21b5ba] cursor-grabbing"
            : missingOutcome
              ? "bg-rose-50 border-2 border-rose-500 border-l-[5px] border-l-rose-600 shadow-2xs cursor-pointer"
              : task.sourceType === "rinnovo" && !isDone
                ? "bg-white border-slate-200/90 border-l-4 border-l-violet-500 hover:border-slate-300 hover:shadow-xs cursor-pointer"
                : isOverdue
                  ? "bg-white border-slate-200/90 border-l-4 border-l-amber-500 hover:border-slate-300 hover:shadow-xs cursor-pointer"
                  : task.priority === "high" && !isDone
                    ? "bg-white border-slate-200/90 border-l-4 border-l-rose-500 hover:border-slate-300 hover:shadow-xs cursor-pointer"
                    : "bg-white border-slate-200/90 hover:border-slate-300 hover:shadow-xs cursor-pointer",
          isDone && "opacity-75"
        )}
      >
        {/* Line 1: Time + Title + micro actions */}
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {(task.dueTime || task.dueDate) && (
              <span
                className={cn(
                  "text-[10px] font-black px-1.5 py-0.5 rounded-md shrink-0 tabular-nums",
                  missingOutcome
                    ? "bg-rose-600 text-white"
                    : isOverdue
                      ? "bg-rose-100 text-rose-700"
                      : isToday
                        ? "bg-[#21b5ba]/15 text-[#147d81]"
                        : "bg-slate-100 text-slate-600"
                )}
              >
                {task.dueTime
                  ? isToday
                    ? task.dueTime
                    : `${task.dueDate?.slice(8, 10)}/${task.dueDate?.slice(5, 7)} ${task.dueTime}`
                  : isToday
                    ? "Oggi"
                    : `${task.dueDate?.slice(8, 10)}/${task.dueDate?.slice(5, 7)}`}
              </span>
            )}
            <h4
              className={cn(
                "font-extrabold text-xs text-slate-900 truncate",
                isDone && "line-through text-slate-500"
              )}
              title={task.title}
            >
              {task.title}
            </h4>
          </div>

          {!isOverlay && (
            <div
              className="flex items-center gap-1 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              {task.sourceType === "agenda" &&
                task.columnId === "recall" &&
                onQuickReschedule && (
                  <button
                    type="button"
                    onClick={() => onQuickReschedule(task)}
                    className="p-1 rounded-md bg-amber-500 hover:bg-amber-600 text-white cursor-pointer"
                    title="Riprogramma in Agenda"
                  >
                    <CalendarClock size={11} />
                  </button>
                )}
              {tel && (
                <>
                  <a
                    href={`tel:${tel}`}
                    className="p-1 rounded-md bg-slate-50 hover:bg-sky-50 text-slate-500 hover:text-sky-600 border border-slate-200/80"
                    title={`Chiama ${task.phone}`}
                  >
                    <Phone size={11} />
                  </a>
                  <a
                    href={`https://wa.me/${tel.startsWith("39") ? tel : `39${tel}`}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="p-1 rounded-md bg-emerald-50 hover:bg-emerald-100 text-emerald-600 border border-emerald-200/80"
                    title={`WhatsApp ${task.phone}`}
                  >
                    <MessageCircle size={11} />
                  </a>
                </>
              )}
            </div>
          )}
        </div>

        {/* Line 2: Compact status / alert / metadata pills */}
        <div className="mt-1.5 flex items-center gap-1 flex-wrap">
          {missingOutcome ? (
            <span className="inline-flex items-center gap-0.5 text-[9px] font-black uppercase px-1.5 py-0.5 rounded-md bg-rose-600 text-white">
              <AlertCircle size={9} />
              {task.sourceType === "rinnovo" ? "Risposta scaduta" : "Esito mancante"}
            </span>
          ) : (
            <span
              className={cn(
                "text-[9px] font-extrabold uppercase px-1.5 py-0.5 rounded-md border",
                task.sourceType === "rinnovo"
                  ? "bg-violet-50 text-violet-800 border-violet-200"
                  : task.sourceType === "agenda" && task.agendaSection
                    ? SECTION_BADGE_COLORS[task.agendaSection] ||
                      "bg-cyan-50 text-cyan-700 border-cyan-200"
                    : "bg-slate-100 text-slate-600 border-slate-200"
              )}
            >
              {getCompactSourceLabel(task)}
            </span>
          )}

          {task.agendaOutcome && !missingOutcome && (
            <span
              className={cn(
                "text-[9px] font-bold px-1.5 py-0.5 rounded-md border",
                task.agendaOutcome === "Assente"
                  ? "bg-amber-100 text-amber-900 border-amber-300"
                  : task.agendaOutcome === "Rinnovo In Attesa"
                    ? "bg-violet-50 text-violet-800 border-violet-200"
                    : task.agendaOutcome.includes("Miss")
                      ? "bg-orange-50 text-orange-700 border-orange-200"
                      : task.agendaOutcome === "Negativo"
                        ? "bg-rose-50 text-rose-700 border-rose-200"
                        : "bg-emerald-50 text-emerald-700 border-emerald-200"
              )}
            >
              {task.agendaOutcome}
            </span>
          )}

          {task.priority === "high" && !isDone && (
            <span className="inline-flex items-center gap-0.5 text-[9px] font-black px-1.5 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200">
              <Flag size={9} /> Alta
            </span>
          )}

          {task.priority === "low" && !isDone && (
            <span className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-slate-200">
              Bassa
            </span>
          )}

          {(task.contactAttempts || 0) > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
              <PhoneCall size={9} /> {task.contactAttempts}
            </span>
          )}

          {task.reminderDate && task.reminderTime && !isDone && (
            <span className="inline-flex items-center gap-0.5 text-[9px] font-extrabold px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-200">
              <AlarmClock size={9} />
              {task.reminderDate === todayISO
                ? task.reminderTime
                : `${task.reminderDate.slice(8, 10)}/${task.reminderDate.slice(5, 7)} ${task.reminderTime}`}
            </span>
          )}

          {checklistTotal > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600">
              <CheckSquare size={9} /> {checklistDone}/{checklistTotal}
            </span>
          )}

          {task.recurrence && task.recurrence !== "none" && (
            <span className="inline-flex items-center text-[9px] font-bold px-1 py-0.5 rounded-md bg-cyan-50 text-cyan-700 border border-cyan-200">
              <Repeat size={9} />
            </span>
          )}

          {hasNotes && (
            <NotebookPen size={10} className="text-slate-400 ml-auto" />
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      onClick={onClick}
      className={cn(
        "group relative rounded-2xl border p-3.5 select-none",
        isOverlay
          ? "bg-white shadow-2xl border-[#21b5ba] cursor-grabbing"
          : missingOutcome
            ? "bg-rose-50 border-2 border-rose-500 border-l-[6px] border-l-rose-600 shadow-sm cursor-pointer"
            : "bg-white border-slate-200/90 shadow-2xs hover:shadow-md hover:border-slate-300 cursor-pointer",
        !missingOutcome && isOverdue && "border-l-4 border-l-amber-500",
        !missingOutcome && !isOverdue && task.priority === "high" && !isDone && "border-l-4 border-l-rose-500",
        isDone && "opacity-80"
      )}
    >
      {/* Missing outcome / expired waiting static high-contrast red banner */}
      {missingOutcome && !isOverlay && (
        <div className="mb-2 flex items-center justify-between gap-1.5 px-2.5 py-1 rounded-xl bg-rose-600 text-white text-[10px] font-black uppercase tracking-wider">
          <span className="inline-flex items-center gap-1">
            <AlertCircle size={12} />
            {task.sourceType === "rinnovo"
              ? "Risposta scaduta (Rinnovo)"
              : "Esito mancante in Agenda"}
          </span>
          <span className="text-[9px] opacity-90">Da chiudere</span>
        </div>
      )}
      {/* Top badges row */}
      <div className="flex items-center justify-between gap-1.5 mb-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          {task.sourceType === "agenda" && task.agendaSection ? (
            <span
              className={cn(
                "inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full border",
                SECTION_BADGE_COLORS[task.agendaSection] ||
                  "bg-cyan-50 text-cyan-700 border-cyan-200"
              )}
            >
              <CalendarCheck size={10} />
              {getSectionLabel(task.agendaSection)}
            </span>
          ) : task.sourceType === "rinnovo" ? (
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full border bg-violet-100 text-violet-800 border-violet-300">
              <RefreshCw size={10} />
              Rinnovo in attesa
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wide px-2 py-0.5 rounded-full border bg-slate-100 text-slate-600 border-slate-200">
              <StickyNote size={10} />
              Task libero
            </span>
          )}

          {task.recurrence && task.recurrence !== "none" && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-cyan-50 text-cyan-800 border border-cyan-200">
              <Repeat size={9} /> {RECURRENCE_LABELS[task.recurrence]}
            </span>
          )}

          {task.assignedBy && (
            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
              Da {task.assignedBy}
            </span>
          )}

          {task.priority === "high" && !isDone && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-black px-1.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200">
              <Flag size={9} /> Alta
            </span>
          )}

          {task.priority === "low" && !isDone && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200">
              Bassa
            </span>
          )}

          {task.tag && (
            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200">
              <Tag size={9} /> {task.tag}
            </span>
          )}
        </div>

        <GripVertical
          size={14}
          className="text-slate-300 group-hover:text-slate-400 shrink-0 transition-colors"
        />
      </div>

      {/* Title */}
      <h4
        className={cn(
          "font-extrabold text-sm text-slate-900 leading-snug break-words",
          isDone && "line-through text-slate-500"
        )}
      >
        {task.title}
      </h4>

      {/* Subtitle client name if manual task has clientName different from title */}
      {task.sourceType === "manual" &&
        task.clientName &&
        task.clientName.toLowerCase() !== task.title.toLowerCase() && (
          <p className="text-xs font-semibold text-slate-500 mt-0.5 truncate">{task.clientName}</p>
        )}

      {/* Agenda outcome or detached warning */}
      {(task.agendaOutcome || task.agendaDetached) && (
        <div className="flex items-center gap-1.5 mt-2 flex-wrap">
          {task.agendaOutcome && (
            <span
              className={cn(
                "text-[10px] font-bold px-2 py-0.5 rounded-md border",
                task.agendaOutcome === "Venduto" ||
                task.agendaOutcome === "Contattato" ||
                task.agendaOutcome === "Presentato" ||
                task.agendaOutcome === "Presentato (Pass)" ||
                task.agendaOutcome.includes("RINNOVO") ||
                task.agendaOutcome.includes("INTEGRAZIONE")
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : task.agendaOutcome === "Assente"
                    ? "bg-amber-100 text-amber-900 border-amber-300"
                    : task.agendaOutcome === "Rinnovo In Attesa"
                      ? "bg-violet-50 text-violet-800 border-violet-200"
                      : task.agendaOutcome.includes("Miss")
                        ? "bg-orange-50 text-orange-700 border-orange-200"
                        : "bg-rose-50 text-rose-700 border-rose-200"
              )}
            >
              {task.agendaOutcome === "Assente"
                ? "Assente — Da riprogrammare"
                : task.agendaOutcome === "Rinnovo In Attesa"
                  ? "In attesa risposta (Rinnovi)"
                  : `Esito: ${task.agendaOutcome}`}
            </span>
          )}
          {task.agendaDetached && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
              Spostato/rimosso in Agenda
            </span>
          )}
        </div>
      )}

      {/* Personal note snippet */}
      {task.personalNotes?.trim() && (
        <p className="mt-2 text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-xl px-2.5 py-1.5 line-clamp-2 whitespace-pre-line">
          {task.personalNotes.trim()}
        </p>
      )}
      {!task.personalNotes?.trim() && task.agendaNote?.trim() && (
        <p className="mt-2 text-[11px] text-slate-500 italic line-clamp-2">
          Agenda: {task.agendaNote.trim()}
        </p>
      )}

      {/* Quick "Riprogramma in Agenda" action directly on Assente / recall Agenda cards */}
      {!isOverlay &&
        task.sourceType === "agenda" &&
        task.columnId === "recall" &&
        onQuickReschedule && (
          <div className="mt-2.5" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => onQuickReschedule(task)}
              className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-extrabold shadow-2xs transition-colors cursor-pointer"
            >
              <CalendarClock size={13} /> Riprogramma in Agenda
            </button>
          </div>
        )}

      {/* Footer metadata */}
      <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {task.dueDate && (
            <span
              className={cn(
                "inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-lg",
                isOverdue
                  ? "bg-rose-100 text-rose-700"
                  : isToday
                    ? "bg-[#21b5ba]/15 text-[#147d81]"
                    : "bg-slate-100 text-slate-600"
              )}
            >
              <Clock size={11} />
              {isToday ? "Oggi" : formatShortDateIT(task.dueDate)}
              {task.dueTime ? ` • ${task.dueTime}` : ""}
            </span>
          )}

          {task.reminderDate && task.reminderTime && !isDone && (
            <span className="inline-flex items-center gap-1 text-[10px] font-extrabold px-1.5 py-0.5 rounded-lg bg-amber-100 text-amber-900 border border-amber-200">
              <AlarmClock size={10} />
              {task.reminderDate === todayISO
                ? task.reminderTime
                : `${task.reminderDate.slice(8, 10)}/${task.reminderDate.slice(5, 7)} ${task.reminderTime}`}
            </span>
          )}

          {(task.contactAttempts || 0) > 0 && (
            <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-lg bg-slate-100 text-slate-700 border border-slate-200">
              <PhoneCall size={10} />
              {task.contactAttempts}
            </span>
          )}

          {checklistTotal > 0 && (
            <span
              className={cn(
                "inline-flex items-center gap-1 text-[11px] font-bold px-1.5 py-0.5 rounded-lg",
                checklistDone === checklistTotal
                  ? "bg-emerald-100 text-emerald-700"
                  : "bg-slate-100 text-slate-600"
              )}
            >
              <CheckSquare size={11} />
              {checklistDone}/{checklistTotal}
            </span>
          )}

          {hasNotes && !task.personalNotes?.trim() && (
            <NotebookPen size={12} className="text-slate-400" />
          )}
        </div>

        {/* Quick WhatsApp / Call icons */}
        {tel && !isOverlay && (
          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <a
              href={`tel:${tel}`}
              className="p-1.5 rounded-lg bg-slate-50 hover:bg-sky-50 text-slate-500 hover:text-sky-600 border border-slate-200/80 transition-colors"
              title={`Chiama ${task.phone}`}
            >
              <Phone size={12} />
            </a>
            <a
              href={`https://wa.me/${tel.startsWith("39") ? tel : `39${tel}`}`}
              target="_blank"
              rel="noopener noreferrer"
              className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-600 border border-emerald-200/80 transition-colors"
              title={`WhatsApp ${task.phone}`}
            >
              <MessageCircle size={12} />
            </a>
          </div>
        )}
      </div>
    </div>
  );
}

function DraggableTaskCard({
  task,
  todayISO,
  nowHHMM,
  onClick,
  onQuickReschedule,
  compact = false,
}: {
  task: WorkspaceTask;
  todayISO: string;
  nowHHMM: string;
  onClick: () => void;
  onQuickReschedule: (task: WorkspaceTask) => void;
  compact?: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: task.id,
    data: { task },
  });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    opacity: isDragging ? 0.35 : 1,
  };

  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      <TaskCardContent
        task={task}
        todayISO={todayISO}
        nowHHMM={nowHHMM}
        onClick={onClick}
        onQuickReschedule={onQuickReschedule}
        compact={compact}
      />
    </div>
  );
}

function DroppableColumn({
  column,
  tasks,
  todayISO,
  nowHHMM,
  onCardClick,
  onQuickAdd,
  onQuickReschedule,
  compact = false,
  collapsed = false,
  onToggleCollapse,
}: {
  column: WorkspaceColumnMeta;
  tasks: WorkspaceTask[];
  todayISO: string;
  nowHHMM: string;
  onCardClick: (task: WorkspaceTask) => void;
  onQuickAdd: (colId: WorkspaceColumnId) => void;
  onQuickReschedule: (task: WorkspaceTask) => void;
  compact?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}) {
  const { isOver, setNodeRef } = useDroppable({ id: column.id });

  if (collapsed) {
    return (
      <div
        ref={setNodeRef}
        onClick={onToggleCollapse}
        title={`Espandi "${column.title}" (${tasks.length}) — puoi anche trascinare qui una card`}
        className={cn(
          "flex xl:flex-col items-center justify-between xl:justify-start gap-2.5 rounded-2xl border p-3 xl:py-3.5 xl:px-1.5 transition-all cursor-pointer xl:min-h-[calc(100vh-230px)] select-none",
          isOver
            ? "border-[#21b5ba] bg-cyan-50/70 ring-2 ring-[#21b5ba]/30"
            : "border-emerald-200/90 bg-emerald-50/60 hover:bg-emerald-50"
        )}
      >
        <div className="flex xl:flex-col items-center gap-2">
          <span className="p-1 rounded-lg bg-white border border-emerald-200 text-emerald-700">
            <PanelRightOpen size={14} />
          </span>
          <span
            className={cn(
              "text-[11px] font-black px-2 py-0.5 rounded-full",
              column.badgeClass
            )}
          >
            {tasks.length}
          </span>
        </div>
        <span className="text-xs xl:text-[11px] font-black uppercase tracking-widest text-emerald-900 xl:[writing-mode:vertical-rl] xl:rotate-180">
          {column.title}
        </span>
        <span className="xl:hidden text-[11px] font-bold text-emerald-700">
          Espandi
        </span>
      </div>
    );
  }

  return (
    <div
      ref={setNodeRef}
      className={cn(
        "flex flex-col rounded-2xl border bg-slate-100/70 transition-all min-h-[420px] lg:min-h-[calc(100vh-230px)]",
        isOver
          ? "border-[#21b5ba] bg-cyan-50/40 ring-2 ring-[#21b5ba]/25"
          : "border-slate-200/80"
      )}
    >
      {/* Column Header */}
      <div
        className={cn(
          "px-3.5 py-3 rounded-t-2xl border-b flex items-center justify-between gap-2",
          column.headerBgClass
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span className={cn("w-2.5 h-2.5 rounded-full shrink-0", column.dotClass)} />
          <div className="min-w-0">
            <h3 className="text-xs font-black text-slate-800 uppercase tracking-wide truncate">
              {column.title}
            </h3>
          </div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <span
            className={cn(
              "text-[11px] font-black px-2 py-0.5 rounded-full",
              column.badgeClass
            )}
          >
            {tasks.length}
          </span>
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="p-1 rounded-lg hover:bg-white/80 text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
              title={`Comprimi colonna "${column.title}"`}
            >
              <PanelRightClose size={15} />
            </button>
          )}
          <button
            type="button"
            onClick={() => onQuickAdd(column.id)}
            className="p-1 rounded-lg hover:bg-white/80 text-slate-500 hover:text-slate-900 transition-colors cursor-pointer"
            title={`Aggiungi task in "${column.title}"`}
          >
            <Plus size={15} />
          </button>
        </div>
      </div>

      {/* Cards list */}
      <div className={cn("flex-1 overflow-y-auto", compact ? "p-2 space-y-1.5" : "p-2.5 space-y-2.5")}>
        {tasks.length === 0 ? (
          <div className="h-28 rounded-xl border border-dashed border-slate-300/80 flex flex-col items-center justify-center text-center px-4 text-slate-400">
            <span className="text-xs font-semibold">Nessun task qui</span>
            <span className="text-[10px] mt-0.5">Trascina una card o clicca +</span>
          </div>
        ) : (
          tasks.map((task) => (
            <DraggableTaskCard
              key={task.id}
              task={task}
              todayISO={todayISO}
              nowHHMM={nowHHMM}
              onClick={() => onCardClick(task)}
              onQuickReschedule={onQuickReschedule}
              compact={compact}
            />
          ))
        )}
      </div>
    </div>
  );
}

// ============================================================
// Main Workspace Board Component
// ============================================================
export default function WorkspaceBoard() {
  const {
    profiles,
    activeProfile,
    loadingProfiles,
    isManager,
    getWorkspaceHeaders,
    openPicker,
  } = useProfile();

  const todayISO = getLocalDateISO();
  const [nowHHMM, setNowHHMM] = useState<string>(() => getRomeCurrentHHMM());
  const searchParams = useSearchParams();
  const dateParam = searchParams?.get("date");
  const openTaskParam = searchParams?.get("task");
  const filterParam = searchParams?.get("filter");

  useEffect(() => {
    const t = setInterval(() => setNowHHMM(getRomeCurrentHHMM()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Date navigation (Agenda-style per-day view by default, with toggle to view all days)
  const [viewScope, setViewScope] = useState<"day" | "all">("day");
  const [selectedDate, setSelectedDate] = useState<string>(
    dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : todayISO
  );

  // View density & layout mode (persisted per profile in localStorage)
  const [viewMode, setViewMode] = useState<TaskViewMode>("cards");
  const [doneCollapsed, setDoneCollapsed] = useState(false);
  const [listCollapsedCols, setListCollapsedCols] = useState<Record<WorkspaceColumnId, boolean>>({
    todo: false,
    recall: false,
    waiting: false,
    done: true,
  });

  useEffect(() => {
    if (typeof window === "undefined" || !activeProfile?.key) return;
    try {
      const savedMode = window.localStorage.getItem(`gl_tasks_view_mode_${activeProfile.key}`);
      if (savedMode === "cards" || savedMode === "compact" || savedMode === "list") {
        setViewMode(savedMode);
      } else {
        setViewMode("cards");
      }
      const savedDone = window.localStorage.getItem(`gl_tasks_done_collapsed_${activeProfile.key}`);
      setDoneCollapsed(savedDone === "1");
    } catch {
      // ignore storage errors
    }
  }, [activeProfile?.key]);

  const handleChangeViewMode = (mode: TaskViewMode) => {
    setViewMode(mode);
    if (typeof window !== "undefined" && activeProfile?.key) {
      try {
        window.localStorage.setItem(`gl_tasks_view_mode_${activeProfile.key}`, mode);
      } catch {
        // ignore
      }
    }
  };

  const toggleDoneCollapsed = () => {
    setDoneCollapsed((prev) => {
      const next = !prev;
      if (typeof window !== "undefined" && activeProfile?.key) {
        try {
          window.localStorage.setItem(`gl_tasks_done_collapsed_${activeProfile.key}`, next ? "1" : "0");
        } catch {
          // ignore
        }
      }
      return next;
    });
  };

  const toggleListSection = (colId: WorkspaceColumnId) => {
    setListCollapsedCols((prev) => ({ ...prev, [colId]: !prev[colId] }));
  };

  // Browser desktop notification permission state
  const [notifPerm, setNotifPerm] = useState<"default" | "granted" | "denied" | "unsupported">("default");

  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) {
      setNotifPerm("unsupported");
      return;
    }
    setNotifPerm(Notification.permission);
  }, []);

  useEffect(() => {
    if (dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)) {
      setSelectedDate(dateParam);
      setViewScope("day");
    }
  }, [dateParam]);

  const requestDesktopNotifications = async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const res = await Notification.requestPermission();
      setNotifPerm(res);
    } catch {
      // ignore
    }
  };

  const shiftSelectedDate = (deltaDays: number) => {
    const [y, m, d] = selectedDate.split("-").map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    dt.setDate(dt.getDate() + deltaDays);
    const nextIso = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    setSelectedDate(nextIso);
    setViewScope("day");
  };

  // Target board key: for non-managers always locked to activeProfile.key; Roberto can switch!
  const [viewedOwnerKey, setViewedOwnerKey] = useState<string>("");
  const [board, setBoard] = useState<WorkspaceBoardData | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  // Team counts & full Team Health metrics for Roberto (Club Manager)
  const [teamCounts, setTeamCounts] = useState<Record<string, { open: number; total: number }>>({});
  const [teamHealthMap, setTeamHealthMap] = useState<Record<string, TeamMemberHealth>>({});
  const [loadingTeamHealth, setLoadingTeamHealth] = useState(false);
  const [showTeamHealth, setShowTeamHealth] = useState(false);

  // Filters
  const [search, setSearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState<
    "all" | "agenda" | "manual" | "missing_outcome" | "overdue" | "undated"
  >(() =>
    filterParam === "missing_outcome" || filterParam === "overdue" || filterParam === "undated"
      ? filterParam
      : "all"
  );

  // Live linked Agenda entry for closing outcomes directly from the Task Detail Modal
  const [linkedAgendaEntry, setLinkedAgendaEntry] = useState<any | null>(null);
  const [loadingLinkedEntry, setLoadingLinkedEntry] = useState(false);
  const [subscriptionTypes, setSubscriptionTypes] = useState<string[]>([]);

  // Quick "Riprogramma in Agenda" drawer state for Assente / Da fare / Rinnovo cards
  const [quickRescheduleOpen, setQuickRescheduleOpen] = useState(false);
  const [quickRescheduleSource, setQuickRescheduleSource] = useState<any | null>(null);
  const [quickRescheduleRinnovoId, setQuickRescheduleRinnovoId] = useState<string | null>(null);
  const [quickRescheduleDraft, setQuickRescheduleDraft] = useState<any | null>(null);

  // Direct Rinnovo outcome controls inside Task Detail Modal
  const [rinnovoPositivePick, setRinnovoPositivePick] = useState<"RINNOVO" | "INTEGRAZIONE" | null>(
    null
  );
  const [rinnovoSubChoice, setRinnovoSubChoice] = useState("");
  const [rinnovoNewReplyDate, setRinnovoNewReplyDate] = useState("");
  const [savingRinnovoAction, setSavingRinnovoAction] = useState(false);

  // Subtle toast feedback (e.g., recurring task spawned / rescheduled)
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((curr) => (curr === msg ? null : curr)), 4500);
  }, []);

  useEffect(() => {
    if (filterParam === "missing_outcome" || filterParam === "overdue" || filterParam === "undated") {
      setSourceFilter(filterParam);
    }
  }, [filterParam]);

  useEffect(() => {
    fetch("/api/settings/tipo/list")
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .then((d) => {
        if (Array.isArray(d?.items)) {
          setSubscriptionTypes(d.items.map((t: any) => t.name).filter(Boolean));
        }
      })
      .catch(() => {});
  }, []);

  // Active Drag
  const [draggingTask, setDraggingTask] = useState<WorkspaceTask | null>(null);

  // Selected card for detail modal
  const [selectedTask, setSelectedTask] = useState<WorkspaceTask | null>(null);
  const [editDraft, setEditDraft] = useState<WorkspaceTask | null>(null);
  const [newCheckItem, setNewCheckItem] = useState("");
  const [savingTask, setSavingTask] = useState(false);

  // Create new task modal
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState({
    ownerKey: "",
    columnId: "todo" as WorkspaceColumnId,
    title: "",
    clientName: "",
    phone: "",
    dueDate: todayISO,
    dueTime: "",
    priority: "normal" as WorkspacePriority,
    recurrence: "none" as WorkspaceRecurrence,
    tag: "",
    personalNotes: "",
  });
  const [creatingTask, setCreatingTask] = useState(false);

  // Sticky Notes drawer
  const [notesOpen, setNotesOpen] = useState(false);
  const [newNoteTitle, setNewNoteTitle] = useState("");
  const [newNoteContent, setNewNoteContent] = useState("");
  const [newNoteColor, setNewNoteColor] = useState<WorkspaceStickyNote["color"]>("yellow");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editNoteDraft, setEditNoteDraft] = useState<{ title: string; content: string; color: WorkspaceStickyNote["color"] }>({
    title: "",
    content: "",
    color: "yellow",
  });
  const [savingNote, setSavingNote] = useState(false);

  // Sync viewedOwnerKey whenever activeProfile changes
  useEffect(() => {
    if (!activeProfile) {
      setViewedOwnerKey("");
      setBoard(null);
      return;
    }
    setViewedOwnerKey(activeProfile.key);
  }, [activeProfile?.key]);

  const effectiveOwnerKey = isManager
    ? viewedOwnerKey || activeProfile?.key || ""
    : activeProfile?.key || "";

  const viewedProfile: AppProfile | null = useMemo(
    () => profiles.find((p) => p.key === effectiveOwnerKey) || activeProfile,
    [profiles, effectiveOwnerKey, activeProfile]
  );

  const loadBoard = useCallback(
    async (ownerKey: string, silent = false): Promise<WorkspaceBoardData | null> => {
      if (!ownerKey || !activeProfile) return null;
      if (silent) setSyncing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/workspace/board?ownerKey=${encodeURIComponent(ownerKey)}`,
          {
            headers: getWorkspaceHeaders(),
            cache: "no-store",
          }
        );
        const data = await res.json();
        if (!res.ok) {
          setError(data?.error || "Errore nel caricamento della bacheca.");
          return null;
        }
        setBoard(data.board);
        return data.board as WorkspaceBoardData;
      } catch (err: any) {
        setError(err?.message || "Errore di connessione.");
        return null;
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [activeProfile, getWorkspaceHeaders]
  );

  const loadTeamSummary = useCallback(async () => {
    if (!isManager) return;
    setLoadingTeamHealth(true);
    try {
      const res = await fetch("/api/workspace/board?summary=1", {
        headers: getWorkspaceHeaders(),
        cache: "no-store",
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.counts) setTeamCounts(data.counts);
      if (data?.health) setTeamHealthMap(data.health);
    } catch {
      // non-fatal
    } finally {
      setLoadingTeamHealth(false);
    }
  }, [isManager, getWorkspaceHeaders]);

  // Fetch live Agenda entry whenever an Agenda card modal is opened
  const refreshLinkedAgendaEntry = useCallback(async (entryId: string | null | undefined) => {
    if (!entryId) {
      setLinkedAgendaEntry(null);
      return;
    }
    setLoadingLinkedEntry(true);
    try {
      const { data } = await supabase
        .from("entries")
        .select("*, consulente:consulenti(*), tipo_abbonamento:tipi_abbonamento(*)")
        .eq("id", entryId)
        .maybeSingle();
      setLinkedAgendaEntry(data || null);
    } catch {
      setLinkedAgendaEntry(null);
    } finally {
      setLoadingLinkedEntry(false);
    }
  }, []);

  const handleAfterAgendaOutcome = useCallback(async () => {
    const freshBoard = effectiveOwnerKey
      ? await loadBoard(effectiveOwnerKey, true)
      : null;
    if (isManager) loadTeamSummary();

    let toastText = "Esito salvato in Agenda e sincronizzato nella bacheca!";

    if (editDraft?.sourceType === "agenda" && editDraft.sourceId) {
      await refreshLinkedAgendaEntry(editDraft.sourceId);
      const updatedTask = freshBoard?.tasks?.find((t) => t.id === editDraft.id) || null;
      if (updatedTask) {
        const prevCol = editDraft.columnId;
        if (updatedTask.columnId !== prevCol) {
          const colTitle =
            WORKSPACE_COLUMNS.find((c) => c.id === updatedTask.columnId)?.title ||
            updatedTask.columnId;
          toastText = `Esito "${updatedTask.agendaOutcome || "aggiornato"}" salvato — spostato in "${colTitle}"!`;
          // Close modal automatically once the card moved to its new column so stale draft can never overwrite it
          setSelectedTask(null);
          setEditDraft(null);
          setLinkedAgendaEntry(null);
        } else {
          // Sync modal draft with fresh server state (never keep stale columnId/agendaOutcome!)
          setSelectedTask(updatedTask);
          setEditDraft({
            ...updatedTask,
            checklist: (updatedTask.checklist || []).map((c) => ({ ...c })),
          });
        }
      }
    }

    window.dispatchEvent(new CustomEvent("gl-workspace-updated", { detail: { source: "board" } }));
    showToast(toastText);
  }, [
    effectiveOwnerKey,
    loadBoard,
    isManager,
    loadTeamSummary,
    editDraft?.id,
    editDraft?.columnId,
    editDraft?.sourceType,
    editDraft?.sourceId,
    refreshLinkedAgendaEntry,
    showToast,
  ]);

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

  const handleToggleTelefonicoContattato = async () => {
    if (!linkedAgendaEntry) return;
    const nextVal = !linkedAgendaEntry.contattato;
    setLinkedAgendaEntry({ ...linkedAgendaEntry, contattato: nextVal });
    await supabase.from("entries").update({ contattato: nextVal }).eq("id", linkedAgendaEntry.id);
    await handleAfterAgendaOutcome();
  };

  // Quick "Riprogramma in Agenda" from an Agenda (Assente / Da fare) OR Rinnovo card
  const handleQuickReschedule = useCallback(
    async (task: WorkspaceTask) => {
      if (task.sourceType === "rinnovo" && task.sourceId) {
        const { data: rin } = await supabase
          .from("rinnovi_items")
          .select("*, client:clients(id, nome, cognome, telefono)")
          .eq("id", task.sourceId)
          .maybeSingle();
        if (!rin) {
          alert("Rinnovo non trovato nel database.");
          return;
        }
        const cl = Array.isArray(rin.client) ? rin.client[0] : rin.client;
        setQuickRescheduleSource(null);
        setQuickRescheduleRinnovoId(String(rin.id));
        setQuickRescheduleDraft({
          id: "new",
          section: "APPUNTAMENTI RINNOVI E INTEGRAZIONI",
          lockSectionChange: true,
          nome: cl?.nome || "",
          cognome: cl?.cognome || "",
          telefono: cl?.telefono || task.phone || "",
          client_id: rin.client_id || null,
          consulente_id: viewedProfile?.consulenteId || "",
          entry_date: todayISO,
          entry_time: "",
          mese_riferimento: rin.mese_riferimento || "",
          rinnovo_item_id: rin.id,
          note: `RINNOVO ${rin.mese_riferimento || ""} - Riprogrammato dai Task`,
        });
        setQuickRescheduleOpen(true);
        return;
      }

      if (task.sourceType !== "agenda" || !task.sourceId) return;
      const { data: entry } = await supabase
        .from("entries")
        .select("*")
        .eq("id", task.sourceId)
        .maybeSingle();
      if (!entry) {
        alert("Appuntamento originale non trovato in Agenda.");
        return;
      }

      const entrySec = String(entry.section || "").toUpperCase();
      const isRinnovi =
        entrySec === "APPUNTAMENTI RINNOVI E INTEGRAZIONI" ||
        entrySec.includes("RINNOV") ||
        entrySec.includes("INTEGRAZION");
      const targetSection = isRinnovi
        ? "APPUNTAMENTI RINNOVI E INTEGRAZIONI"
        : "MISS CON APPUNTAMENTO";

      setQuickRescheduleRinnovoId(null);
      setQuickRescheduleSource(entry);
      setQuickRescheduleDraft({
        ...entry,
        id: "new",
        section: targetSection,
        lockSectionChange: isRinnovi,
        miss: false,
        venduto: false,
        presentato: false,
        negativo: false,
        assente: false,
        comeback: false,
        contattato: false,
        entry_time: "",
        whatsapp_sent: false,
        note: `Riprogrammato il ${new Date().toLocaleDateString("it-IT")}.${
          entry.note ? ` Note prec: ${entry.note}` : ""
        }`,
      });
      setQuickRescheduleOpen(true);
    },
    [todayISO, viewedProfile?.consulenteId]
  );

  const handleQuickRescheduleSaved = async (savedEntry?: any) => {
    if (quickRescheduleRinnovoId) {
      await fetch(`/api/rinnovi/${encodeURIComponent(quickRescheduleRinnovoId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contattato: true,
          preso_appuntamento: true,
          consulenza_fatta: false,
          esito: null,
          data_risposta: null,
          data_consulenza: savedEntry?.entry_date || todayISO,
          ...(savedEntry?.id ? { entry_id: savedEntry.id } : {}),
        }),
      });
    } else if (quickRescheduleSource?.id) {
      await supabase
        .from("entries")
        .update({
          miss: true,
          assente: false,
          presentato: false,
          venduto: false,
          negativo: false,
        })
        .eq("id", quickRescheduleSource.id);

      if (quickRescheduleSource.client_id && isRenewalSection(quickRescheduleSource.section)) {
        const { data: linkedRin } = await supabase
          .from("rinnovi_items")
          .select("id")
          .eq("entry_id", quickRescheduleSource.id)
          .maybeSingle();
        if (linkedRin) {
          await supabase
            .from("rinnovi_items")
            .update({ consulenza_fatta: false, esito: null })
            .eq("id", linkedRin.id);
        }
      }
    }
    setQuickRescheduleOpen(false);
    setQuickRescheduleSource(null);
    setQuickRescheduleRinnovoId(null);
    setQuickRescheduleDraft(null);
    setSelectedTask(null);
    setEditDraft(null);
    setLinkedAgendaEntry(null);
    if (effectiveOwnerKey) await loadBoard(effectiveOwnerKey, true);
    if (isManager) loadTeamSummary();
    window.dispatchEvent(new CustomEvent("gl-workspace-updated", { detail: { source: "board" } }));
    showToast(
      quickRescheduleRinnovoId
        ? "Nuovo appuntamento Rinnovo fissato in Agenda!"
        : "Riprogrammato in Agenda! Il vecchio appuntamento è stato chiuso come Miss."
    );
  };

  const handleDirectRinnovoOutcome = async (
    esito: "RINNOVO" | "INTEGRAZIONE" | "NEGATIVO" | "IN ATTESA",
    extra?: { nuovoAbb?: string; dataRisposta?: string }
  ) => {
    if (!editDraft || editDraft.sourceType !== "rinnovo" || !editDraft.sourceId) return;
    setSavingRinnovoAction(true);
    try {
      const payload: Record<string, any> = {
        contattato: true,
        preso_appuntamento: true,
        consulenza_fatta: true,
        esito,
      };
      if (esito === "RINNOVO" || esito === "INTEGRAZIONE") {
        payload.nuovo_abbonamento_name = extra?.nuovoAbb || null;
        payload.data_risposta = null;
      } else if (esito === "NEGATIVO") {
        payload.data_risposta = null;
      } else if (esito === "IN ATTESA") {
        payload.data_risposta = extra?.dataRisposta || null;
      }

      const res = await fetch(`/api/rinnovi/${encodeURIComponent(editDraft.sourceId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        alert("Errore nel salvataggio dell'esito Rinnovo.");
        return;
      }

      setRinnovoPositivePick(null);
      setRinnovoSubChoice("");
      setRinnovoNewReplyDate("");
      setSelectedTask(null);
      setEditDraft(null);
      if (effectiveOwnerKey) await loadBoard(effectiveOwnerKey, true);
      if (isManager) loadTeamSummary();
      window.dispatchEvent(new CustomEvent("gl-workspace-updated", { detail: { source: "board" } }));
      showToast(
        esito === "IN ATTESA"
          ? `Nuova data risposta salvata (${formatShortDateIT(extra?.dataRisposta)}) — spostato in In attesa risposta!`
          : `Esito "${esito}" salvato in Rinnovi — spostato in Completati!`
      );
    } finally {
      setSavingRinnovoAction(false);
    }
  };

  useEffect(() => {
    if (effectiveOwnerKey) {
      loadBoard(effectiveOwnerKey);
    }
  }, [effectiveOwnerKey, loadBoard]);

  useEffect(() => {
    if (isManager) {
      loadTeamSummary();
    }
  }, [isManager, loadTeamSummary]);

  // Listen ONLY to external updates (e.g. completing a task from the reminder popup)
  useEffect(() => {
    const onUpdated = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail?.source === "board") return;
      if (effectiveOwnerKey) loadBoard(effectiveOwnerKey, true);
    };
    window.addEventListener("gl-workspace-updated", onUpdated);
    return () => window.removeEventListener("gl-workspace-updated", onUpdated);
  }, [effectiveOwnerKey, loadBoard]);

  // Pointer-first collision detection so tall columns (like "Da fare") ALWAYS accept drops reliably
  const columnCollisionDetection: CollisionDetection = useCallback((args) => {
    const pointerHits = pointerWithin(args);
    if (pointerHits.length > 0) return pointerHits;
    return rectIntersection(args);
  }, []);

  // Auto-open a specific task when coming from a notification link (?task=...)
  useEffect(() => {
    if (!openTaskParam || !board?.tasks?.length) return;
    const found = board.tasks.find((t) => t.id === openTaskParam);
    if (found) {
      setSelectedTask(found);
      setEditDraft({
        ...found,
        checklist: (found.checklist || []).map((c) => ({ ...c })),
      });
      setNewCheckItem("");
    }
  }, [openTaskParam, board?.tasks]);

  // DnD sensors
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    })
  );

  const missingOutcomeCount = useMemo(
    () =>
      (board?.tasks || []).filter((t) => isTaskMissingOutcome(t, todayISO, nowHHMM)).length,
    [board?.tasks, todayISO, nowHHMM]
  );

  const dayTasksCount = useMemo(() => {
    const list = board?.tasks || [];
    if (selectedDate === todayISO) {
      return list.filter((t) => {
        if (t.dueDate === todayISO) return true;
        if (t.dueDate && t.dueDate < todayISO && t.columnId !== "done") return true;
        if (t.sourceType === "manual" && t.priority === "high" && !t.dueDate && t.columnId !== "done")
          return true;
        return false;
      }).length;
    }
    return list.filter((t) => t.dueDate === selectedDate).length;
  }, [board?.tasks, selectedDate, todayISO]);

  const undatedCount = useMemo(
    () => (board?.tasks || []).filter((t) => !t.dueDate && t.columnId !== "done").length,
    [board?.tasks]
  );

  const filteredTasks = useMemo(() => {
    const list = board?.tasks || [];
    const q = search.trim().toLowerCase();
    return list
      .filter((t) => {
        // Explicit global special filters bypass day scope
        if (sourceFilter === "missing_outcome") {
          if (!isTaskMissingOutcome(t, todayISO, nowHHMM)) return false;
        } else if (sourceFilter === "overdue") {
          if (t.columnId === "done" || !t.dueDate || t.dueDate >= todayISO) return false;
        } else if (sourceFilter === "undated") {
          if (t.dueDate) return false;
        } else {
          // Day vs All scope
          if (viewScope === "day") {
            if (selectedDate === todayISO) {
              // On TODAY: show today's cards + carry forward ALL open pending items from past days
              // + undated high-priority manual tasks so they are always visible at the top!
              const isTodayCard = t.dueDate === todayISO;
              const isCarryForwardPending = Boolean(
                t.dueDate && t.dueDate < todayISO && t.columnId !== "done"
              );
              const isUndatedHighManual = Boolean(
                t.sourceType === "manual" &&
                  t.priority === "high" &&
                  !t.dueDate &&
                  t.columnId !== "done"
              );
              if (!isTodayCard && !isCarryForwardPending && !isUndatedHighManual) return false;
            } else {
              if (t.dueDate !== selectedDate) return false;
            }
          }
          if (sourceFilter === "agenda" && t.sourceType !== "agenda") return false;
          if (sourceFilter === "manual" && t.sourceType !== "manual") return false;
        }

        if (!q) return true;
        return (
          t.title.toLowerCase().includes(q) ||
          (t.clientName || "").toLowerCase().includes(q) ||
          (t.phone || "").toLowerCase().includes(q) ||
          (t.personalNotes || "").toLowerCase().includes(q) ||
          (t.agendaNote || "").toLowerCase().includes(q) ||
          (t.tag || "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.columnId === b.columnId) {
          // 1. High-priority manual tasks ALWAYS at the very top of their column
          const aHighManual =
            a.sourceType === "manual" && a.priority === "high" && a.columnId !== "done" ? 0 : 1;
          const bHighManual =
            b.sourceType === "manual" && b.priority === "high" && b.columnId !== "done" ? 0 : 1;
          if (aHighManual !== bHighManual) return aHighManual - bHighManual;

          // 2. Missing-outcome / expired red alerts right after
          const aMissing = isTaskMissingOutcome(a, todayISO, nowHHMM) ? 0 : 1;
          const bMissing = isTaskMissingOutcome(b, todayISO, nowHHMM) ? 0 : 1;
          if (aMissing !== bMissing) return aMissing - bMissing;

          // 3. Priority ordering: Alta (0) -> Normale (1) -> Bassa (2)
          const prioA = PRIORITY_RANK[a.priority || "normal"] ?? 1;
          const prioB = PRIORITY_RANK[b.priority || "normal"] ?? 1;
          if (prioA !== prioB) return prioA - prioB;

          // 4. Chronological ordering (date + time)
          const dateA = `${a.dueDate || "9999-99-99"} ${a.dueTime || "99:99"}`;
          const dateB = `${b.dueDate || "9999-99-99"} ${b.dueTime || "99:99"}`;
          const dtDiff = dateA.localeCompare(dateB);
          if (dtDiff !== 0) return dtDiff;

          return (a.order ?? 0) - (b.order ?? 0);
        }
        return 0;
      });
  }, [board?.tasks, search, sourceFilter, todayISO, nowHHMM, viewScope, selectedDate]);

  const tasksByColumn = useMemo(() => {
    const map: Record<WorkspaceColumnId, WorkspaceTask[]> = {
      todo: [],
      recall: [],
      waiting: [],
      done: [],
    };
    for (const t of filteredTasks) {
      if (map[t.columnId]) map[t.columnId].push(t);
    }
    return map;
  }, [filteredTasks]);

  const handleDragStart = (event: DragStartEvent) => {
    const task = (board?.tasks || []).find((t) => t.id === event.active.id) || null;
    setDraggingTask(task);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setDraggingTask(null);
    const { active, over } = event;
    if (!over || !board) return;

    const targetCol = String(over.id) as WorkspaceColumnId;
    if (!WORKSPACE_COLUMNS.some((c) => c.id === targetCol)) return;

    const taskId = String(active.id);
    const current = board.tasks.find((t) => t.id === taskId);
    if (!current || current.columnId === targetCol) return;

    // Optimistic update
    const updatedTasks = board.tasks.map((t) =>
      t.id === taskId
        ? { ...t, columnId: targetCol, userMovedColumn: true, order: -1 }
        : t
    );
    setBoard({ ...board, tasks: updatedTasks });

    try {
      const res = await fetch("/api/workspace/board", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...getWorkspaceHeaders(),
        },
        body: JSON.stringify({
          action: "updateTask",
          ownerKey: board.ownerKey,
          taskId,
          patch: { columnId: targetCol, order: 0 },
        }),
      });
      const data = await res.json();
      if (res.ok && data?.board) {
        setBoard(data.board);
        if (data?.spawnedTask?.dueDate) {
          showToast(
            `Task ricorrente completato! Prossima occorrenza creata per il ${formatShortDateIT(
              data.spawnedTask.dueDate
            )}.`
          );
        }
        if (isManager) loadTeamSummary();
        window.dispatchEvent(new CustomEvent("gl-workspace-updated", { detail: { source: "board" } }));
      } else {
        loadBoard(board.ownerKey, true);
      }
    } catch {
      loadBoard(board.ownerKey, true);
    }
  };

  const openTaskModal = (task: WorkspaceTask) => {
    setSelectedTask(task);
    setEditDraft({
      ...task,
      checklist: (task.checklist || []).map((c) => ({ ...c })),
    });
    setNewCheckItem("");
    setRinnovoPositivePick(null);
    setRinnovoSubChoice("");
    setRinnovoNewReplyDate("");
    if (task.sourceType === "agenda" && task.sourceId) {
      refreshLinkedAgendaEntry(task.sourceId);
    } else {
      setLinkedAgendaEntry(null);
    }
  };

  const saveTaskDraft = async (
    overrideDraft?: WorkspaceTask,
    options: { closeAfter?: boolean } = {}
  ) => {
    const draft = overrideDraft || editDraft;
    if (!draft || !board) return;
    setSavingTask(true);
    try {
      const res = await fetch("/api/workspace/board", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...getWorkspaceHeaders(),
        },
        body: JSON.stringify({
          action: "updateTask",
          ownerKey: board.ownerKey,
          taskId: draft.id,
          patch: {
            columnId: draft.columnId,
            title: draft.title,
            clientName: draft.clientName,
            phone: draft.phone,
            dueDate: draft.dueDate,
            dueTime: draft.dueTime,
            reminderDate: draft.reminderDate ?? null,
            reminderTime: draft.reminderTime ?? null,
            personalNotes: draft.personalNotes,
            priority: draft.priority,
            contactAttempts: draft.contactAttempts ?? 0,
            recurrence: draft.recurrence || "none",
            tag: draft.tag,
            checklist: draft.checklist,
          },
        }),
      });
      const data = await res.json();
      if (res.ok && data?.board) {
        setBoard(data.board);
        if (data?.spawnedTask?.dueDate) {
          showToast(
            `Task ricorrente completato! Prossima occorrenza creata per il ${formatShortDateIT(
              data.spawnedTask.dueDate
            )}.`
          );
        }
        if (options.closeAfter) {
          setSelectedTask(null);
          setEditDraft(null);
          setLinkedAgendaEntry(null);
        } else {
          const refreshed = data.board.tasks.find((t: WorkspaceTask) => t.id === draft.id) || null;
          setSelectedTask(refreshed);
          setEditDraft(refreshed ? { ...refreshed, checklist: [...(refreshed.checklist || [])] } : null);
        }
        if (isManager) loadTeamSummary();
        window.dispatchEvent(new CustomEvent("gl-workspace-updated", { detail: { source: "board" } }));
      }
    } finally {
      setSavingTask(false);
    }
  };

  const handleLogContactAttempt = async (label: string) => {
    if (!editDraft) return;
    const now = new Date();
    const stamp = new Intl.DateTimeFormat("it-IT", {
      timeZone: "Europe/Rome",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(now);
    const line = `${stamp} — ${label}`;
    const prevNotes = (editDraft.personalNotes || "").trim();
    const nextNotes = prevNotes ? `${line}\n${prevNotes}` : line;
    const nextDraft: WorkspaceTask = {
      ...editDraft,
      personalNotes: nextNotes,
      contactAttempts: (editDraft.contactAttempts || 0) + 1,
    };
    setEditDraft(nextDraft);
    await saveTaskDraft(nextDraft);
  };

  const handleSetCustomReminder = async (dateISO: string | null, timeHHMM: string | null) => {
    if (!editDraft) return;
    const nextDraft: WorkspaceTask = {
      ...editDraft,
      reminderDate: dateISO,
      reminderTime: timeHHMM,
    };
    setEditDraft(nextDraft);
    await saveTaskDraft(nextDraft);
  };

  const handleUpdateContactAttemptLine = async (lineIndex: number, newLine: string | null) => {
    if (!editDraft) return;
    const lines = (editDraft.personalNotes || "").split("\n");
    if (lineIndex < 0 || lineIndex >= lines.length) return;
    let nextAttempts = editDraft.contactAttempts || 0;
    if (newLine === null) {
      lines.splice(lineIndex, 1);
      nextAttempts = Math.max(0, nextAttempts - 1);
    } else {
      lines[lineIndex] = newLine;
    }
    const nextDraft: WorkspaceTask = {
      ...editDraft,
      personalNotes: lines.join("\n").trim(),
      contactAttempts: nextAttempts,
    };
    setEditDraft(nextDraft);
    await saveTaskDraft(nextDraft);
  };

  const deleteTask = async (task: WorkspaceTask) => {
    if (!board) return;
    const msg =
      task.sourceType === "agenda"
        ? "Rimuovere questa card dalla bacheca? (L'appuntamento in Agenda NON verrà cancellato)."
        : "Eliminare definitivamente questo task?";
    if (!confirm(msg)) return;

    setSavingTask(true);
    try {
      const res = await fetch("/api/workspace/board", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
          ...getWorkspaceHeaders(),
        },
        body: JSON.stringify({
          ownerKey: board.ownerKey,
          taskId: task.id,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.board) {
        setBoard(data.board);
        setSelectedTask(null);
        setEditDraft(null);
        if (isManager) loadTeamSummary();
        window.dispatchEvent(new CustomEvent("gl-workspace-updated", { detail: { source: "board" } }));
      }
    } finally {
      setSavingTask(false);
    }
  };

  const openCreateModal = (colId: WorkspaceColumnId = "todo") => {
    setCreateForm({
      ownerKey: effectiveOwnerKey,
      columnId: colId,
      title: "",
      clientName: "",
      phone: "",
      dueDate: viewScope === "day" ? selectedDate : todayISO,
      dueTime: "",
      priority: "normal",
      recurrence: "none",
      tag: "",
      personalNotes: "",
    });
    setCreateOpen(true);
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createForm.title.trim() || !activeProfile) return;
    const targetKey = createForm.ownerKey || effectiveOwnerKey;
    const isDelegation = targetKey !== activeProfile.key;

    setCreatingTask(true);
    try {
      const res = await fetch("/api/workspace/board", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getWorkspaceHeaders(),
        },
        body: JSON.stringify({
          action: "createTask",
          ownerKey: targetKey,
          columnId: createForm.columnId,
          title: createForm.title.trim(),
          clientName: createForm.clientName.trim() || null,
          phone: createForm.phone.trim() || null,
          dueDate: createForm.dueDate || null,
          dueTime: createForm.dueTime || null,
          priority: createForm.priority,
          recurrence: createForm.recurrence,
          tag: createForm.tag.trim() || null,
          personalNotes: createForm.personalNotes.trim(),
          assignedBy: isDelegation ? activeProfile.name : null,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setCreateOpen(false);
        if (targetKey === effectiveOwnerKey && data?.board) {
          setBoard(data.board);
        }
        if (isManager) loadTeamSummary();
        window.dispatchEvent(new CustomEvent("gl-workspace-updated", { detail: { source: "board" } }));
      } else {
        alert(data?.error || "Errore nella creazione del task.");
      }
    } finally {
      setCreatingTask(false);
    }
  };

  // Sticky Notes actions
  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!board || (!newNoteTitle.trim() && !newNoteContent.trim())) return;
    setSavingNote(true);
    try {
      const res = await fetch("/api/workspace/board", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getWorkspaceHeaders(),
        },
        body: JSON.stringify({
          action: "createNote",
          ownerKey: board.ownerKey,
          title: newNoteTitle.trim() || "Appunto",
          content: newNoteContent.trim(),
          color: newNoteColor,
          pinned: false,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.board) {
        setBoard(data.board);
        setNewNoteTitle("");
        setNewNoteContent("");
      }
    } finally {
      setSavingNote(false);
    }
  };

  const handleSaveEditedNote = async (noteId: string) => {
    if (!board) return;
    setSavingNote(true);
    try {
      const res = await fetch("/api/workspace/board", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...getWorkspaceHeaders(),
        },
        body: JSON.stringify({
          action: "updateNote",
          ownerKey: board.ownerKey,
          noteId,
          patch: editNoteDraft,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.board) {
        setBoard(data.board);
        setEditingNoteId(null);
      }
    } finally {
      setSavingNote(false);
    }
  };

  const handleTogglePinNote = async (note: WorkspaceStickyNote) => {
    if (!board) return;
    const res = await fetch("/api/workspace/board", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...getWorkspaceHeaders(),
      },
      body: JSON.stringify({
        action: "updateNote",
        ownerKey: board.ownerKey,
        noteId: note.id,
        patch: { pinned: !note.pinned },
      }),
    });
    const data = await res.json();
    if (res.ok && data?.board) setBoard(data.board);
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!board || !confirm("Eliminare questo appunto?")) return;
    const res = await fetch("/api/workspace/board", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        ...getWorkspaceHeaders(),
      },
      body: JSON.stringify({
        ownerKey: board.ownerKey,
        noteId,
      }),
    });
    const data = await res.json();
    if (res.ok && data?.board) setBoard(data.board);
  };

  const sortedNotes = useMemo(() => {
    return [...(board?.notes || [])].sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
    );
  }, [board?.notes]);

  const overdueCount = useMemo(
    () =>
      (board?.tasks || []).filter(
        (t) => t.columnId !== "done" && t.dueDate && t.dueDate < todayISO
      ).length,
    [board?.tasks, todayISO]
  );

  const canDelegate = isManager || activeProfile?.role === "desk";

  if (!activeProfile) {
    if (loadingProfiles) {
      return (
        <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center bg-slate-50 gap-3 text-slate-400">
          <Loader2 className="w-8 h-8 animate-spin text-[#21b5ba]" />
          <span className="text-xs font-bold uppercase tracking-wider">Caricamento profili...</span>
        </div>
      );
    }
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-6 text-center bg-slate-50">
        <div className="h-14 w-14 rounded-2xl bg-[#21b5ba]/15 text-[#21b5ba] flex items-center justify-center mb-4">
          <UserCheck size={28} />
        </div>
        <h1 className="text-xl font-black text-slate-900">Seleziona il tuo profilo</h1>
        <p className="text-sm text-slate-500 mt-1 max-w-sm">
          Per accedere alla tua bacheca Task & Note personale, indica prima chi sta usando il
          gestionale.
        </p>
        <button
          type="button"
          onClick={openPicker}
          className="mt-4 px-5 py-2.5 rounded-xl bg-[#21b5ba] text-white font-bold text-sm shadow-sm hover:bg-[#1ca2a7] cursor-pointer"
        >
          Scegli Profilo
        </button>
      </div>
    );
  }

  const viewedAccent = viewedProfile ? PROFILE_ACCENT_STYLES[viewedProfile.accent] : PROFILE_ACCENT_STYLES.teal;

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-slate-900 font-sans pb-10">
      {/* Top Header */}
      <div className="bg-white border-b border-slate-200 px-4 md:px-7 py-4">
        <div className="max-w-[1800px] mx-auto space-y-3.5">
          {/* Title + Main Actions */}
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={cn(
                  "h-11 w-11 rounded-2xl flex items-center justify-center font-black text-sm shadow-sm shrink-0",
                  viewedAccent.avatarBg
                )}
              >
                {viewedProfile?.initials || <KanbanSquare size={20} />}
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-xl font-black text-slate-900 tracking-tight">
                    Bacheca Task — {viewedProfile?.name}
                  </h1>
                  <span className="inline-flex items-center gap-1 text-[11px] font-bold text-cyan-700 bg-cyan-50 border border-cyan-200 px-2.5 py-0.5 rounded-full">
                    <Sparkles size={11} /> Sync Agenda Live
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 bg-slate-100 border border-slate-200 px-2.5 py-0.5 rounded-full">
                    {isManager ? (
                      <>
                        <ShieldCheck size={11} className="text-indigo-600" /> Vista Club Manager
                      </>
                    ) : (
                      <>
                        <Lock size={10} /> Privata (solo {activeProfile.name} e Roberto)
                      </>
                    )}
                  </span>
                </div>
                <p className="text-xs text-slate-500 font-medium mt-0.5">
                  Gli appuntamenti in Agenda di oggi e futuri (esclusi Tour Spontanei) si
                  autocompilano qui. Trascina le card, aggiungi appunti e checklist personali.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {notifPerm !== "unsupported" && (
                <button
                  type="button"
                  onClick={requestDesktopNotifications}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold shadow-2xs transition-colors cursor-pointer",
                    notifPerm === "granted"
                      ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                      : notifPerm === "denied"
                        ? "bg-slate-100 border-slate-200 text-slate-400"
                        : "bg-indigo-50 hover:bg-indigo-100 border-indigo-200 text-indigo-700"
                  )}
                  title={
                    notifPerm === "granted"
                      ? "Notifiche desktop attive per i tuoi task con orario"
                      : notifPerm === "denied"
                        ? "Notifiche desktop bloccate nel browser (gli avvisi in-app restano comunque attivi)"
                        : "Attiva le notifiche desktop per i promemoria con orario"
                  }
                >
                  {notifPerm === "granted" ? (
                    <>
                      <BellRing size={14} /> Notifiche attive
                    </>
                  ) : notifPerm === "denied" ? (
                    <>
                      <BellOff size={14} /> Solo in-app
                    </>
                  ) : (
                    <>
                      <Bell size={14} /> Attiva notifiche
                    </>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => loadBoard(effectiveOwnerKey, true)}
                disabled={syncing || loading}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-xs font-bold text-slate-700 shadow-2xs transition-colors cursor-pointer disabled:opacity-60"
                title="Risincronizza subito con l'Agenda"
              >
                <RefreshCw size={14} className={cn(syncing && "animate-spin text-[#21b5ba]")} />
                Sincronizza Agenda
              </button>

              <button
                type="button"
                onClick={() => setNotesOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-xs font-bold text-amber-900 shadow-2xs transition-colors cursor-pointer"
              >
                <NotebookPen size={14} />
                Blocco Note
                <span className="px-1.5 py-0.2 rounded-full bg-amber-200/80 text-amber-950 text-[10px] font-black">
                  {sortedNotes.length}
                </span>
              </button>

              <button
                type="button"
                onClick={() => openCreateModal("todo")}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#21b5ba] hover:bg-[#1ca2a7] text-white text-xs font-extrabold shadow-sm transition-colors cursor-pointer"
              >
                <Plus size={15} />
                Nuovo Task
              </button>
            </div>
          </div>

          {/* Club Manager Team Switcher + Salute Team Button (VISIBLE ONLY TO ROBERTO) */}
          {isManager && (
            <div className="pt-2 border-t border-slate-100 flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-blue-900 flex items-center gap-1 mr-1">
                <ShieldCheck size={13} /> Bacheche Team:
              </span>

              <button
                type="button"
                onClick={() => {
                  setShowTeamHealth((v) => !v);
                  loadTeamSummary();
                }}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-extrabold border transition-all cursor-pointer",
                  showTeamHealth
                    ? "bg-blue-900 text-white border-blue-900 shadow-sm"
                    : "bg-blue-50 text-blue-900 border-blue-200 hover:bg-blue-100"
                )}
              >
                <Activity size={13} />
                <span>Salute Team</span>
                {Object.values(teamHealthMap).reduce((s, h) => s + (h.missingOutcome || 0), 0) >
                  0 && (
                  <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-rose-600 text-white">
                    {Object.values(teamHealthMap).reduce((s, h) => s + (h.missingOutcome || 0), 0)}
                  </span>
                )}
              </button>

              {profiles.map((p) => {
                const isSelected = !showTeamHealth && effectiveOwnerKey === p.key;
                const st = PROFILE_ACCENT_STYLES[p.accent];
                const cnt = teamCounts[p.key];
                const h = teamHealthMap[p.key];
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => {
                      setShowTeamHealth(false);
                      setViewedOwnerKey(p.key);
                    }}
                    className={cn(
                      "inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer",
                      isSelected
                        ? "bg-slate-900 text-white border-slate-900 shadow-sm"
                        : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                    )}
                  >
                    <span
                      className={cn(
                        "h-5 w-5 rounded-full text-[9px] font-black flex items-center justify-center",
                        st.avatarBg
                      )}
                    >
                      {p.initials}
                    </span>
                    <span>{p.name}</span>
                    {h && h.missingOutcome > 0 ? (
                      <span className="px-1.5 py-0.2 rounded-full text-[10px] font-black bg-rose-600 text-white">
                        {h.missingOutcome}!
                      </span>
                    ) : cnt ? (
                      <span
                        className={cn(
                          "px-1.5 py-0.2 rounded-full text-[10px] font-black",
                          isSelected
                            ? "bg-white/20 text-white"
                            : cnt.open > 0
                              ? "bg-cyan-50 text-cyan-700"
                              : "bg-slate-100 text-slate-400"
                        )}
                      >
                        {cnt.open}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          )}

          {/* Row 1: Per-Day Navigator + Scope Switch (left) & Search (right) */}
          <div className="pt-2 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            {/* Left: Giorno / Tutti toggle + Day Navigator */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <div className="inline-flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setViewScope("day");
                    if (
                      sourceFilter === "overdue" ||
                      sourceFilter === "undated" ||
                      sourceFilter === "missing_outcome"
                    ) {
                      setSourceFilter("all");
                    }
                  }}
                  className={cn(
                    "px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer whitespace-nowrap",
                    viewScope === "day" &&
                      sourceFilter !== "overdue" &&
                      sourceFilter !== "undated" &&
                      sourceFilter !== "missing_outcome"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  )}
                >
                  Per Giorno
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewScope("all");
                    if (
                      sourceFilter === "overdue" ||
                      sourceFilter === "undated" ||
                      sourceFilter === "missing_outcome"
                    ) {
                      setSourceFilter("all");
                    }
                  }}
                  className={cn(
                    "px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all cursor-pointer whitespace-nowrap",
                    viewScope === "all" &&
                      sourceFilter !== "overdue" &&
                      sourceFilter !== "undated" &&
                      sourceFilter !== "missing_outcome"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-500 hover:text-slate-800"
                  )}
                >
                  Tutti ({board?.tasks?.length || 0})
                </button>
              </div>

              {/* Date Picker Navigation (same feel as Agenda!) */}
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => shiftSelectedDate(-1)}
                  className="h-9 w-9 flex items-center justify-center bg-white border border-slate-200 rounded-xl text-slate-500 hover:bg-slate-50 hover:text-slate-800 transition-colors shadow-2xs cursor-pointer"
                  title="Giorno precedente"
                >
                  <ChevronLeft size={18} />
                </button>

                <div className="relative bg-white h-9 rounded-xl border border-slate-200 shadow-2xs overflow-hidden min-w-[200px] sm:min-w-[240px] flex items-center justify-center px-3">
                  <div className="flex flex-col items-center justify-center pointer-events-none">
                    <span className="text-[9px] uppercase font-bold text-slate-400 tracking-wider leading-none">
                      {selectedDate === todayISO
                        ? "Oggi"
                        : new Date(`${selectedDate}T12:00:00`).toLocaleDateString("it-IT", {
                            weekday: "long",
                          })}
                    </span>
                    <span className="text-xs font-black text-slate-800 leading-tight mt-0.5">
                      {new Date(`${selectedDate}T12:00:00`).toLocaleDateString("it-IT", {
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                      })}
                    </span>
                  </div>

                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => {
                      if (e.target.value) {
                        setSelectedDate(e.target.value);
                        setViewScope("day");
                        if (sourceFilter === "overdue" || sourceFilter === "undated") {
                          setSourceFilter("all");
                        }
                      }
                    }}
                    className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                    title="Scegli data"
                  />

                  {selectedDate !== todayISO && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedDate(todayISO);
                        setViewScope("day");
                      }}
                      className="absolute right-1.5 z-20 px-2 py-0.5 rounded-lg bg-[#21b5ba]/15 text-[#147d81] hover:bg-[#21b5ba] hover:text-white text-[10px] font-black transition-colors cursor-pointer"
                    >
                      Oggi
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => shiftSelectedDate(1)}
                  className="h-9 w-9 flex items-center justify-center bg-white border border-slate-200 rounded-xl text-slate-500 hover:bg-slate-50 hover:text-slate-800 transition-colors shadow-2xs cursor-pointer"
                  title="Giorno successivo"
                >
                  <ChevronRight size={18} />
                </button>
              </div>
            </div>

            {/* Right: Search */}
            <div className="relative w-full lg:w-72">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Cerca cliente, appunti o tag..."
                className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-[#21b5ba] outline-none text-xs font-semibold"
              />
            </div>
          </div>

          {/* Row 2: Dedicated row for View Mode Switcher (Schede / Compatta / Lista) + Quick Filters */}
          <div className="pt-2 border-t border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
            {/* Left: Smart View Mode Switcher */}
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Vista:
              </span>
              <div
                className="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 shrink-0"
                role="group"
                aria-label="Modalità visualizzazione task"
              >
                {(
                  [
                    { id: "cards", label: "Schede", icon: LayoutGrid },
                    { id: "compact", label: "Compatta", icon: Rows3 },
                    { id: "list", label: "Lista", icon: List },
                  ] as const
                ).map((m) => {
                  const Icon = m.icon;
                  const active = viewMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleChangeViewMode(m.id)}
                      className={cn(
                        "inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-extrabold transition-all cursor-pointer whitespace-nowrap",
                        active
                          ? "bg-white text-slate-900 shadow-xs"
                          : "text-slate-500 hover:text-slate-800"
                      )}
                      title={`Vista ${m.label}`}
                    >
                      <Icon size={13} />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right: Quick Filters */}
            <div className="flex items-center gap-1.5 flex-wrap">
                {missingOutcomeCount > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSourceFilter(
                        sourceFilter === "missing_outcome" ? "all" : "missing_outcome"
                      )
                    }
                    className={cn(
                      "px-3 py-1.5 rounded-full text-xs font-black border cursor-pointer inline-flex items-center gap-1.5",
                      sourceFilter === "missing_outcome"
                        ? "bg-rose-700 text-white border-rose-700 shadow-sm"
                        : "bg-rose-600 text-white border-rose-600 hover:bg-rose-700"
                    )}
                  >
                    <AlertCircle size={13} />
                    Esito mancante ({missingOutcomeCount})
                  </button>
                )}

                {(
                  [
                    {
                      id: "all",
                      label:
                        viewScope === "day"
                          ? `Giornata (${dayTasksCount})`
                          : `Tutti (${board?.tasks?.length || 0})`,
                    },
                    { id: "agenda", label: "Da Agenda" },
                    { id: "manual", label: "Task Liberi" },
                    {
                      id: "overdue",
                      label: `Scaduti${overdueCount > 0 ? ` (${overdueCount})` : ""}`,
                    },
                    ...(undatedCount > 0
                      ? [{ id: "undated" as const, label: `Senza data (${undatedCount})` }]
                      : []),
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setSourceFilter(f.id)}
                    className={cn(
                      "px-3 py-1.5 rounded-full text-xs font-bold border transition-all cursor-pointer",
                      sourceFilter === f.id
                        ? f.id === "overdue"
                          ? "bg-rose-600 text-white border-rose-600"
                          : "bg-slate-900 text-white border-slate-900"
                        : f.id === "overdue" && overdueCount > 0
                          ? "bg-rose-50 text-rose-700 border-rose-200 hover:bg-rose-100"
                          : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                    )}
                  >
                    {f.label}
                  </button>
                ))}
            </div>
          </div>
        </div>
      </div>

      {/* Main Board Area */}
      <div className="flex-1 max-w-[1800px] w-full mx-auto px-4 md:px-7 pt-5">
        {toastMsg && (
          <div className="mb-4 p-3.5 rounded-2xl bg-emerald-600 text-white text-xs font-extrabold shadow-md flex items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <Check size={16} />
              {toastMsg}
            </span>
            <button
              type="button"
              onClick={() => setToastMsg(null)}
              className="p-1 rounded-lg hover:bg-white/20 cursor-pointer"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {error && (
          <div className="mb-4 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-sm font-bold flex items-center gap-2">
            <AlertCircle size={18} />
            {error}
          </div>
        )}

        {isManager && showTeamHealth ? (
          <TeamHealthPanel
            profiles={profiles}
            healthMap={teamHealthMap}
            loading={loadingTeamHealth}
            onRefresh={loadTeamSummary}
            onSelectProfile={(key) => {
              setShowTeamHealth(false);
              setViewedOwnerKey(key);
            }}
          />
        ) : loading && !board ? (
          <div className="py-24 flex flex-col items-center justify-center gap-3 text-slate-400">
            <Loader2 className="w-8 h-8 animate-spin text-[#21b5ba]" />
            <span className="text-xs font-bold uppercase tracking-wider">
              Sincronizzazione bacheca e Agenda...
            </span>
          </div>
        ) : viewMode === "list" ? (
          <div className="space-y-3">
            {WORKSPACE_COLUMNS.map((col) => {
              const colTasks = tasksByColumn[col.id];
              const isCollapsed = listCollapsedCols[col.id];
              const colMissingCount = colTasks.filter((t) =>
                isTaskMissingOutcome(t, todayISO, nowHHMM)
              ).length;

              return (
                <div
                  key={col.id}
                  className="rounded-2xl border border-slate-200/90 bg-white shadow-2xs overflow-hidden"
                >
                  {/* Accordion Section Header */}
                  <div
                    onClick={() => toggleListSection(col.id)}
                    className={cn(
                      "px-4 py-2.5 flex items-center justify-between gap-2 cursor-pointer select-none border-b transition-colors",
                      col.headerBgClass,
                      isCollapsed && "border-b-transparent"
                    )}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ChevronDown
                        size={16}
                        className={cn(
                          "text-slate-500 transition-transform shrink-0",
                          isCollapsed && "-rotate-90"
                        )}
                      />
                      <span className={cn("w-2.5 h-2.5 rounded-full shrink-0", col.dotClass)} />
                      <h3 className="text-xs font-black text-slate-800 uppercase tracking-wide truncate">
                        {col.title}
                      </h3>
                      <span
                        className={cn(
                          "text-[11px] font-black px-2 py-0.5 rounded-full",
                          col.badgeClass
                        )}
                      >
                        {colTasks.length}
                      </span>
                      {colMissingCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-black px-2 py-0.5 rounded-full bg-rose-600 text-white">
                          <AlertCircle size={11} />
                          {colMissingCount} da chiudere
                        </span>
                      )}
                    </div>

                    <div
                      className="flex items-center gap-1.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => openCreateModal(col.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/80 hover:bg-white border border-slate-200/80 text-[11px] font-bold text-slate-700 hover:text-slate-900 cursor-pointer"
                        title={`Aggiungi task in "${col.title}"`}
                      >
                        <Plus size={13} /> Nuovo
                      </button>
                    </div>
                  </div>

                  {/* Accordion Rows */}
                  {!isCollapsed && (
                    colTasks.length === 0 ? (
                      <div className="px-4 py-5 text-center text-xs font-semibold text-slate-400">
                        Nessun task in &ldquo;{col.title}&rdquo;.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {colTasks.map((task) => {
                          const isDone = task.columnId === "done";
                          const missingOutcome = isTaskMissingOutcome(task, todayISO, nowHHMM);
                          const isOverdue = Boolean(!isDone && task.dueDate && task.dueDate < todayISO);
                          const isToday = Boolean(task.dueDate && task.dueDate === todayISO);
                          const tel = task.phone ? cleanPhone(task.phone) : "";
                          const checklistTotal = task.checklist?.length || 0;
                          const checklistDone = task.checklist?.filter((c) => c.done).length || 0;

                          return (
                            <div
                              key={task.id}
                              onClick={() => openTaskModal(task)}
                              className={cn(
                                "px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 cursor-pointer transition-colors",
                                missingOutcome
                                  ? "bg-rose-50 hover:bg-rose-100/70 border-l-4 border-l-rose-600"
                                  : isOverdue
                                    ? "bg-white hover:bg-amber-50/40 border-l-4 border-l-amber-400"
                                    : task.sourceType === "rinnovo" && !isDone
                                      ? "bg-white hover:bg-violet-50/40 border-l-4 border-l-violet-500"
                                      : "bg-white hover:bg-slate-50/80 border-l-4 border-l-transparent",
                                isDone && "opacity-75"
                              )}
                            >
                              {/* Left: Time + Title + Badges */}
                              <div className="flex items-center gap-2.5 min-w-0 flex-1 flex-wrap sm:flex-nowrap">
                                <span
                                  className={cn(
                                    "inline-flex items-center gap-1 text-[11px] font-black px-2 py-0.5 rounded-lg shrink-0 tabular-nums",
                                    missingOutcome
                                      ? "bg-rose-600 text-white"
                                      : isOverdue
                                        ? "bg-rose-100 text-rose-700"
                                        : isToday
                                          ? "bg-[#21b5ba]/15 text-[#147d81]"
                                          : "bg-slate-100 text-slate-600"
                                  )}
                                >
                                  <Clock size={11} />
                                  {task.dueDate
                                    ? isToday
                                      ? task.dueTime || "Oggi"
                                      : `${formatShortDateIT(task.dueDate)}${task.dueTime ? ` • ${task.dueTime}` : ""}`
                                    : "Senza data"}
                                </span>

                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span
                                      className={cn(
                                        "font-extrabold text-sm text-slate-900 truncate",
                                        isDone && "line-through text-slate-500"
                                      )}
                                    >
                                      {task.title}
                                    </span>
                                    {task.sourceType === "manual" &&
                                      task.clientName &&
                                      task.clientName.toLowerCase() !== task.title.toLowerCase() && (
                                        <span className="text-xs font-semibold text-slate-500 truncate hidden md:inline">
                                          · {task.clientName}
                                        </span>
                                      )}
                                  </div>
                                  {(task.personalNotes?.trim() || task.agendaNote?.trim()) && (
                                    <p className="text-[11px] text-slate-500 truncate max-w-xl">
                                      {task.personalNotes?.trim() || task.agendaNote?.trim()}
                                    </p>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                                  {missingOutcome ? (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-black uppercase px-2 py-0.5 rounded-md bg-rose-600 text-white">
                                      <AlertCircle size={10} />
                                      {task.sourceType === "rinnovo"
                                        ? "Risposta scaduta"
                                        : "Esito mancante"}
                                    </span>
                                  ) : (
                                    <span
                                      className={cn(
                                        "text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-md border",
                                        task.sourceType === "rinnovo"
                                          ? "bg-violet-50 text-violet-800 border-violet-200"
                                          : task.sourceType === "agenda" && task.agendaSection
                                            ? SECTION_BADGE_COLORS[task.agendaSection] ||
                                              "bg-cyan-50 text-cyan-700 border-cyan-200"
                                            : "bg-slate-100 text-slate-600 border-slate-200"
                                      )}
                                    >
                                      {getCompactSourceLabel(task)}
                                    </span>
                                  )}

                                  {task.agendaOutcome && !missingOutcome && (
                                    <span
                                      className={cn(
                                        "text-[10px] font-bold px-2 py-0.5 rounded-md border",
                                        task.agendaOutcome === "Assente"
                                          ? "bg-amber-100 text-amber-900 border-amber-300"
                                          : task.agendaOutcome === "Rinnovo In Attesa"
                                            ? "bg-violet-50 text-violet-800 border-violet-200"
                                            : task.agendaOutcome.includes("Miss")
                                              ? "bg-orange-50 text-orange-700 border-orange-200"
                                              : task.agendaOutcome === "Negativo"
                                                ? "bg-rose-50 text-rose-700 border-rose-200"
                                                : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                      )}
                                    >
                                      {task.agendaOutcome}
                                    </span>
                                  )}

                                  {task.priority === "high" && !isDone && (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] font-black px-1.5 py-0.5 rounded-md bg-rose-50 text-rose-700 border border-rose-200">
                                      <Flag size={10} /> Alta
                                    </span>
                                  )}

                                  {task.priority === "low" && !isDone && (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500 border border-slate-200">
                                      Bassa
                                    </span>
                                  )}

                                  {(task.contactAttempts || 0) > 0 && (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200">
                                      <PhoneCall size={10} /> {task.contactAttempts}
                                    </span>
                                  )}

                                  {task.reminderDate && task.reminderTime && !isDone && (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] font-extrabold px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-200">
                                      <AlarmClock size={10} />
                                      {task.reminderDate === todayISO
                                        ? task.reminderTime
                                        : `${task.reminderDate.slice(8, 10)}/${task.reminderDate.slice(5, 7)} ${task.reminderTime}`}
                                    </span>
                                  )}

                                  {checklistTotal > 0 && (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600">
                                      <CheckSquare size={10} /> {checklistDone}/{checklistTotal}
                                    </span>
                                  )}

                                  {task.recurrence && task.recurrence !== "none" && (
                                    <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-cyan-50 text-cyan-800 border border-cyan-200">
                                      <Repeat size={10} /> {RECURRENCE_LABELS[task.recurrence]}
                                    </span>
                                  )}
                                </div>
                              </div>

                              {/* Right: Quick inline actions */}
                              <div
                                className="flex items-center gap-1.5 shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {task.sourceType === "agenda" && task.columnId === "recall" && (
                                  <button
                                    type="button"
                                    onClick={() => handleQuickReschedule(task)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-extrabold cursor-pointer"
                                  >
                                    <CalendarClock size={12} /> Riprogramma
                                  </button>
                                )}
                                {tel && (
                                  <>
                                    <a
                                      href={`tel:${tel}`}
                                      className="p-1.5 rounded-lg bg-slate-50 hover:bg-sky-50 text-slate-500 hover:text-sky-600 border border-slate-200/80"
                                      title={`Chiama ${task.phone}`}
                                    >
                                      <Phone size={12} />
                                    </a>
                                    <a
                                      href={`https://wa.me/${tel.startsWith("39") ? tel : `39${tel}`}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-600 border border-emerald-200/80"
                                      title={`WhatsApp ${task.phone}`}
                                    >
                                      <MessageCircle size={12} />
                                    </a>
                                  </>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={columnCollisionDetection}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
          >
            <div
              className={cn(
                "grid grid-cols-1 md:grid-cols-2 gap-4 items-start",
                doneCollapsed
                  ? "xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_56px]"
                  : "xl:grid-cols-4"
              )}
            >
              {WORKSPACE_COLUMNS.map((col) => (
                <DroppableColumn
                  key={col.id}
                  column={col}
                  tasks={tasksByColumn[col.id]}
                  todayISO={todayISO}
                  nowHHMM={nowHHMM}
                  onCardClick={openTaskModal}
                  onQuickAdd={openCreateModal}
                  onQuickReschedule={handleQuickReschedule}
                  compact={viewMode === "compact"}
                  collapsed={col.id === "done" && doneCollapsed}
                  onToggleCollapse={col.id === "done" ? toggleDoneCollapsed : undefined}
                />
              ))}
            </div>

            <DragOverlay>
              {draggingTask ? (
                <div className="w-[300px]">
                  <TaskCardContent
                    task={draggingTask}
                    todayISO={todayISO}
                    nowHHMM={nowHHMM}
                    compact={viewMode === "compact"}
                    isOverlay
                  />
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
        )}
      </div>

      {/* ============================================================
          TASK DETAIL / EDIT MODAL
         ============================================================ */}
      {selectedTask && editDraft && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => {
            setSelectedTask(null);
            setEditDraft(null);
          }}
        >
          <div
            className="w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-3 bg-slate-50/70">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap mb-1.5">
                  {editDraft.sourceType === "agenda" && editDraft.agendaSection ? (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border",
                        SECTION_BADGE_COLORS[editDraft.agendaSection] ||
                          "bg-cyan-50 text-cyan-700 border-cyan-200"
                      )}
                    >
                      <CalendarCheck size={10} />
                      {getSectionLabel(editDraft.agendaSection)}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full border bg-slate-100 text-slate-600 border-slate-200">
                      Task libero
                    </span>
                  )}
                  {editDraft.assignedBy && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                      Assegnato da {editDraft.assignedBy}
                    </span>
                  )}
                </div>

                {editDraft.sourceType === "manual" ? (
                  <input
                    value={editDraft.title}
                    onChange={(e) => setEditDraft({ ...editDraft, title: e.target.value })}
                    className="w-full text-lg font-black text-slate-900 bg-transparent border-b border-transparent focus:border-[#21b5ba] outline-none pb-0.5"
                  />
                ) : (
                  <h3 className="text-lg font-black text-slate-900">{editDraft.title}</h3>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedTask(null);
                  setEditDraft(null);
                }}
                className="p-2 rounded-xl hover:bg-slate-200/70 text-slate-500 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
              {/* Column Switcher Pills */}
              <div>
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-2">
                  Stato / Colonna
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {WORKSPACE_COLUMNS.map((col) => {
                    const active = editDraft.columnId === col.id;
                    return (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() => setEditDraft({ ...editDraft, columnId: col.id })}
                        className={cn(
                          "px-2.5 py-2 rounded-xl text-xs font-bold border text-center transition-all cursor-pointer flex items-center justify-center gap-1.5",
                          active
                            ? "bg-slate-900 text-white border-slate-900 shadow-sm"
                            : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                        )}
                      >
                        <span className={cn("w-2 h-2 rounded-full shrink-0", col.dotClass)} />
                        <span className="truncate">{col.shortTitle}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Linked Agenda Info Card */}
              {editDraft.sourceType === "agenda" && (
                <div className="p-4 rounded-2xl bg-cyan-50/60 border border-cyan-200/80 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-black text-cyan-900 flex items-center gap-1.5">
                      <Calendar size={14} className="text-cyan-700" />
                      Collegato all&apos;Agenda: {formatShortDateIT(editDraft.dueDate)}
                      {editDraft.dueTime ? ` alle ${editDraft.dueTime}` : ""}
                    </span>
                    {editDraft.dueDate && editDraft.agendaSection && (
                      <Link
                        href={`/agenda?section=${encodeURIComponent(
                          editDraft.agendaSection
                        )}&date=${editDraft.dueDate}${
                          editDraft.sourceId ? `&highlight=${editDraft.sourceId}` : ""
                        }`}
                        className="inline-flex items-center gap-1 text-xs font-bold text-cyan-700 hover:text-cyan-900 underline"
                      >
                        Apri in Agenda <ExternalLink size={12} />
                      </Link>
                    )}
                  </div>

                  {editDraft.phone && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-mono font-bold text-slate-700 bg-white px-2.5 py-1 rounded-lg border border-cyan-200/70">
                        {editDraft.phone}
                      </span>
                      <a
                        href={`tel:${cleanPhone(editDraft.phone)}`}
                        className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 hover:text-sky-700"
                      >
                        <Phone size={12} /> Chiama
                      </a>
                      <a
                        href={`https://wa.me/${
                          cleanPhone(editDraft.phone).startsWith("39")
                            ? cleanPhone(editDraft.phone)
                            : `39${cleanPhone(editDraft.phone)}`
                        }`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                      >
                        <MessageCircle size={12} /> WhatsApp
                      </a>
                    </div>
                  )}

                  {editDraft.agendaNote && (
                    <div className="text-xs text-slate-700 bg-white/80 rounded-xl p-2.5 border border-cyan-100">
                      <span className="font-bold text-slate-500 uppercase text-[10px] block mb-0.5">
                        Note presenti in Agenda
                      </span>
                      {editDraft.agendaNote}
                    </div>
                  )}

                  {/* Direct Agenda Outcomes inside Task Modal (syncs immediately with Agenda!) */}
                  <div className="pt-2.5 border-t border-cyan-200/70 space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-cyan-900">
                        Registra Esito Agenda in 1 clic
                      </span>
                      {(editDraft.columnId === "recall" || editDraft.columnId === "todo") && (
                        <button
                          type="button"
                          onClick={() => handleQuickReschedule(editDraft)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold shadow-xs cursor-pointer"
                        >
                          <CalendarClock size={13} /> Riprogramma in Agenda
                        </button>
                      )}
                    </div>

                    {loadingLinkedEntry ? (
                      <div className="flex items-center gap-2 text-xs text-cyan-700 py-1">
                        <Loader2 size={14} className="animate-spin" /> Caricamento esiti Agenda...
                      </div>
                    ) : linkedAgendaEntry ? (
                      linkedAgendaEntry.section === "APPUNTAMENTI TELEFONICI" ? (
                        <button
                          type="button"
                          onClick={handleToggleTelefonicoContattato}
                          className={cn(
                            "inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer",
                            linkedAgendaEntry.contattato
                              ? "bg-emerald-600 text-white border-emerald-700 shadow-sm"
                              : "bg-white text-slate-700 border-slate-200 hover:border-emerald-400 hover:text-emerald-700"
                          )}
                        >
                          <Phone size={14} />
                          {linkedAgendaEntry.contattato
                            ? "Contattato (clicca per annullare)"
                            : "Segna come Contattato"}
                        </button>
                      ) : (
                        <div className="bg-white/90 rounded-2xl p-2.5 border border-cyan-100 flex justify-center">
                          <OutcomeButtons
                            entry={linkedAgendaEntry}
                            onOutcomeClick={handleOutcomeClick}
                            size="sm"
                            showLabels={true}
                            section={linkedAgendaEntry.section}
                          />
                        </div>
                      )
                    ) : (
                      <p className="text-[11px] text-slate-500 italic">
                        Appuntamento non più presente in Agenda.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Linked Rinnovo Info Card */}
              {editDraft.sourceType === "rinnovo" && (
                <div className="p-4 rounded-2xl bg-violet-50/70 border border-violet-200/80 space-y-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="text-xs font-black text-violet-900 flex items-center gap-1.5">
                      <RefreshCw size={14} className="text-violet-700" />
                      Rinnovo in Attesa — Risposta prevista: {formatShortDateIT(editDraft.dueDate)}
                    </span>
                    <Link
                      href={`/rinnovi${
                        editDraft.rinnovoMonth
                          ? `?mese=${encodeURIComponent(editDraft.rinnovoMonth)}`
                          : ""
                      }`}
                      className="inline-flex items-center gap-1 text-xs font-bold text-violet-700 hover:text-violet-900 underline"
                    >
                      Apri in Rinnovi <ExternalLink size={12} />
                    </Link>
                  </div>

                  {editDraft.phone && (
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-mono font-bold text-slate-700 bg-white px-2.5 py-1 rounded-lg border border-violet-200/70">
                        {editDraft.phone}
                      </span>
                      <a
                        href={`tel:${cleanPhone(editDraft.phone)}`}
                        className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 hover:text-sky-700"
                      >
                        <Phone size={12} /> Chiama
                      </a>
                      <a
                        href={`https://wa.me/${
                          cleanPhone(editDraft.phone).startsWith("39")
                            ? cleanPhone(editDraft.phone)
                            : `39${cleanPhone(editDraft.phone)}`
                        }`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700"
                      >
                        <MessageCircle size={12} /> WhatsApp
                      </a>
                    </div>
                  )}

                  {editDraft.agendaNote && (
                    <div className="text-xs text-slate-700 bg-white/80 rounded-xl p-2.5 border border-violet-100">
                      <span className="font-bold text-slate-500 uppercase text-[10px] block mb-0.5">
                        Dettagli Rinnovo
                      </span>
                      {editDraft.agendaNote}
                    </div>
                  )}

                  {/* Direct Rinnovo outcome + reschedule actions right inside the Task modal */}
                  <div className="pt-2.5 border-t border-violet-200/80 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-violet-900">
                        Chiudi Esito Rinnovo o Riprogramma
                      </span>
                      <button
                        type="button"
                        onClick={() => handleQuickReschedule(editDraft)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold shadow-xs cursor-pointer"
                      >
                        <CalendarClock size={13} /> Riprogramma in Agenda
                      </button>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        disabled={savingRinnovoAction}
                        onClick={() => {
                          setRinnovoPositivePick("RINNOVO");
                          setRinnovoSubChoice(subscriptionTypes[0] || "");
                        }}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                      >
                        Rinnovo
                      </button>
                      <button
                        type="button"
                        disabled={savingRinnovoAction}
                        onClick={() => {
                          setRinnovoPositivePick("INTEGRAZIONE");
                          setRinnovoSubChoice(subscriptionTypes[0] || "");
                        }}
                        className="px-3 py-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                      >
                        Integrazione
                      </button>
                      <button
                        type="button"
                        disabled={savingRinnovoAction}
                        onClick={() => {
                          if (confirm("Confermi esito NEGATIVO per questo rinnovo?")) {
                            handleDirectRinnovoOutcome("NEGATIVO");
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                      >
                        Negativo
                      </button>
                    </div>

                    {rinnovoPositivePick && (
                      <div className="p-3 rounded-xl bg-white border border-emerald-200 flex items-center gap-2 flex-wrap">
                        <select
                          value={rinnovoSubChoice}
                          onChange={(e) => setRinnovoSubChoice(e.target.value)}
                          className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-bold outline-none"
                        >
                          <option value="">— Seleziona abbonamento —</option>
                          {subscriptionTypes.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={savingRinnovoAction || !rinnovoSubChoice}
                          onClick={() =>
                            handleDirectRinnovoOutcome(rinnovoPositivePick, {
                              nuovoAbb: rinnovoSubChoice,
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                        >
                          Conferma {rinnovoPositivePick}
                        </button>
                        <button
                          type="button"
                          onClick={() => setRinnovoPositivePick(null)}
                          className="px-2 py-1.5 text-xs font-bold text-slate-500 cursor-pointer"
                        >
                          Annulla
                        </button>
                      </div>
                    )}

                    {/* Quick postpone response date */}
                    <div className="flex items-center gap-2 flex-wrap pt-1">
                      <span className="text-[11px] font-bold text-slate-600">
                        Nuova data risposta:
                      </span>
                      <input
                        type="date"
                        value={rinnovoNewReplyDate}
                        onChange={(e) => setRinnovoNewReplyDate(e.target.value)}
                        className="px-2.5 py-1 rounded-lg border border-violet-200 bg-white text-xs font-bold outline-none"
                      />
                      <button
                        type="button"
                        disabled={savingRinnovoAction || !rinnovoNewReplyDate}
                        onClick={() =>
                          handleDirectRinnovoOutcome("IN ATTESA", {
                            dataRisposta: rinnovoNewReplyDate,
                          })
                        }
                        className="px-3 py-1 rounded-lg bg-violet-700 hover:bg-violet-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        Sposta Attesa
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Quick 1-click Contact Attempt Logger on Da richiamare / In attesa cards */}
              {(editDraft.columnId === "recall" || editDraft.columnId === "waiting") && (
                <ContactAttemptBar
                  contactAttempts={editDraft.contactAttempts || 0}
                  personalNotes={editDraft.personalNotes || ""}
                  currentReminderDate={editDraft.reminderDate}
                  currentReminderTime={editDraft.reminderTime}
                  saving={savingTask}
                  onLogAttempt={handleLogContactAttempt}
                  onSetReminder={handleSetCustomReminder}
                  onUpdateAttemptLine={handleUpdateContactAttemptLine}
                />
              )}

              {/* Manual Task Metadata */}
              {editDraft.sourceType === "manual" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">
                      Cliente (opzionale — cerca in anagrafica)
                    </label>
                    <ClientAutocompleteInput
                      value={editDraft.clientName || ""}
                      onChange={(val) =>
                        setEditDraft({ ...editDraft, clientName: val })
                      }
                      onSelectClient={(c) =>
                        setEditDraft({
                          ...editDraft,
                          clientName: c.fullName,
                          phone: c.phone || editDraft.phone,
                        })
                      }
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">
                      Telefono (opzionale)
                    </label>
                    <input
                      value={editDraft.phone || ""}
                      onChange={(e) => setEditDraft({ ...editDraft, phone: e.target.value })}
                      placeholder="333..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">
                      Scadenza (Data)
                    </label>
                    <input
                      type="date"
                      value={editDraft.dueDate || ""}
                      onChange={(e) => setEditDraft({ ...editDraft, dueDate: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-500 mb-1">
                      Orario (opzionale)
                    </label>
                    <input
                      type="time"
                      value={editDraft.dueTime || ""}
                      onChange={(e) => setEditDraft({ ...editDraft, dueTime: e.target.value })}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-bold text-slate-500 mb-1 flex items-center gap-1">
                      <Repeat size={11} className="text-[#21b5ba]" />
                      Task Ricorrente (si ricrea da solo quando lo completi)
                    </label>
                    <select
                      value={editDraft.recurrence || "none"}
                      onChange={(e) =>
                        setEditDraft({
                          ...editDraft,
                          recurrence: e.target.value as WorkspaceRecurrence,
                        })
                      }
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold outline-none focus:border-[#21b5ba]"
                    >
                      <option value="none">Nessuna ripetizione (una tantum)</option>
                      <option value="daily">Ogni giorno (Giornaliero)</option>
                      <option value="weekly">Ogni settimana (Settimanale)</option>
                      <option value="monthly">Ogni mese (Mensile)</option>
                    </select>
                  </div>
                </div>
              )}

              {/* Priority & Tag */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-1.5">
                    Priorità
                  </label>
                  <div className="flex gap-1.5">
                    {(
                      [
                        { id: "low", label: "Bassa" },
                        { id: "normal", label: "Normale" },
                        { id: "high", label: "Alta" },
                      ] as const
                    ).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setEditDraft({ ...editDraft, priority: p.id })}
                        className={cn(
                          "flex-1 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer",
                          editDraft.priority === p.id
                            ? p.id === "high"
                              ? "bg-rose-600 text-white border-rose-600"
                              : "bg-slate-900 text-white border-slate-900"
                            : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                        )}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-1.5">
                    Etichetta / Tag
                  </label>
                  <input
                    value={editDraft.tag || ""}
                    onChange={(e) => setEditDraft({ ...editDraft, tag: e.target.value })}
                    placeholder="Es. Preventivo, Richiamare..."
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                  />
                </div>
              </div>

              {/* Personal Notes */}
              <div>
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-1.5">
                  Appunti Personali (privati, non modificano l&apos;Agenda)
                </label>
                <textarea
                  rows={4}
                  value={editDraft.personalNotes || ""}
                  onChange={(e) =>
                    setEditDraft({ ...editDraft, personalNotes: e.target.value })
                  }
                  placeholder="Scrivi qui promemoria, dettagli emersi al telefono, proposte fatte..."
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:border-[#21b5ba] outline-none text-sm leading-relaxed"
                />
              </div>

              {/* Checklist */}
              <div>
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-2">
                  Checklist Operativa
                </label>
                <div className="space-y-1.5 mb-2.5">
                  {(editDraft.checklist || []).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center gap-2 p-2 rounded-xl bg-slate-50 border border-slate-200/70"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const updated: WorkspaceChecklistItem[] = editDraft.checklist.map(
                            (c) => (c.id === item.id ? { ...c, done: !c.done } : c)
                          );
                          setEditDraft({ ...editDraft, checklist: updated });
                        }}
                        className="text-slate-600 hover:text-emerald-600 cursor-pointer shrink-0"
                      >
                        {item.done ? (
                          <CheckSquare size={17} className="text-emerald-600" />
                        ) : (
                          <Square size={17} />
                        )}
                      </button>
                      <span
                        className={cn(
                          "flex-1 text-xs font-semibold",
                          item.done ? "line-through text-slate-400" : "text-slate-800"
                        )}
                      >
                        {item.text}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setEditDraft({
                            ...editDraft,
                            checklist: editDraft.checklist.filter((c) => c.id !== item.id),
                          })
                        }
                        className="text-slate-400 hover:text-rose-600 p-1 cursor-pointer"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ))}
                </div>

                <div className="flex gap-2">
                  <input
                    value={newCheckItem}
                    onChange={(e) => setNewCheckItem(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && newCheckItem.trim()) {
                        e.preventDefault();
                        setEditDraft({
                          ...editDraft,
                          checklist: [
                            ...(editDraft.checklist || []),
                            {
                              id: `chk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                              text: newCheckItem.trim(),
                              done: false,
                            },
                          ],
                        });
                        setNewCheckItem("");
                      }
                    }}
                    placeholder="Aggiungi un punto alla checklist (es. Invia listino WhatsApp)..."
                    className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!newCheckItem.trim()) return;
                      setEditDraft({
                        ...editDraft,
                        checklist: [
                          ...(editDraft.checklist || []),
                          {
                            id: `chk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                            text: newCheckItem.trim(),
                            done: false,
                          },
                        ],
                      });
                      setNewCheckItem("");
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Aggiungi
                  </button>
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => deleteTask(editDraft)}
                disabled={savingTask}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition-colors cursor-pointer"
              >
                <Trash2 size={14} />
                {editDraft.sourceType === "agenda" ? "Rimuovi dalla bacheca" : "Elimina"}
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedTask(null);
                    setEditDraft(null);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200/70 cursor-pointer"
                >
                  Chiudi
                </button>
                <button
                  type="button"
                  onClick={() => saveTaskDraft(undefined, { closeAfter: true })}
                  disabled={savingTask}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#21b5ba] hover:bg-[#1ca2a7] text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-60"
                >
                  {savingTask ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                  Salva e chiudi
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================
          CREATE NEW TASK MODAL (supports Delegation for Roberto & Desk)
         ============================================================ */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          onClick={() => setCreateOpen(false)}
        >
          <form
            onSubmit={handleCreateTask}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden my-auto"
          >
            <div className="px-6 py-4 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between">
              <div>
                <h3 className="text-base font-black text-slate-900">Nuovo Task</h3>
                <p className="text-xs text-slate-500">
                  Aggiungi un&apos;attività personalizzata alla bacheca
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-2 rounded-xl hover:bg-slate-200/70 text-slate-500 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
              {canDelegate && (
                <div>
                  <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-1.5">
                    Assegna a Bacheca
                  </label>
                  <select
                    value={createForm.ownerKey}
                    onChange={(e) =>
                      setCreateForm({ ...createForm, ownerKey: e.target.value })
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 text-sm font-bold text-slate-800 outline-none focus:border-[#21b5ba]"
                  >
                    {profiles.map((p) => (
                      <option key={p.key} value={p.key}>
                        {p.name} ({p.subtitle})
                        {p.key === activeProfile.key ? " — La mia bacheca" : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-1.5">
                  Cosa devi fare? *
                </label>
                <input
                  required
                  autoFocus
                  value={createForm.title}
                  onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })}
                  placeholder="Es. Richiamare Mario Rossi per proposta annuale..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm font-bold outline-none focus:border-[#21b5ba]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    Cliente (opzionale — cerca in anagrafica)
                  </label>
                  <ClientAutocompleteInput
                    value={createForm.clientName}
                    onChange={(val) =>
                      setCreateForm({ ...createForm, clientName: val })
                    }
                    onSelectClient={(c) =>
                      setCreateForm({
                        ...createForm,
                        clientName: c.fullName,
                        phone: c.phone || createForm.phone,
                      })
                    }
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    Telefono (opzionale)
                  </label>
                  <input
                    value={createForm.phone}
                    onChange={(e) => setCreateForm({ ...createForm, phone: e.target.value })}
                    placeholder="333..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    Data scadenza
                  </label>
                  <input
                    type="date"
                    value={createForm.dueDate}
                    onChange={(e) => setCreateForm({ ...createForm, dueDate: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1 flex items-center gap-1">
                    Orario promemoria (opzionale)
                    <Bell size={11} className="text-[#21b5ba]" />
                  </label>
                  <input
                    type="time"
                    value={createForm.dueTime}
                    onChange={(e) => setCreateForm({ ...createForm, dueTime: e.target.value })}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    Colonna iniziale
                  </label>
                  <select
                    value={createForm.columnId}
                    onChange={(e) =>
                      setCreateForm({
                        ...createForm,
                        columnId: e.target.value as WorkspaceColumnId,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold outline-none focus:border-[#21b5ba]"
                  >
                    {WORKSPACE_COLUMNS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    Priorità
                  </label>
                  <select
                    value={createForm.priority}
                    onChange={(e) =>
                      setCreateForm({
                        ...createForm,
                        priority: e.target.value as WorkspacePriority,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold outline-none focus:border-[#21b5ba]"
                  >
                    <option value="low">Bassa</option>
                    <option value="normal">Normale</option>
                    <option value="high">Alta (Urgente)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1 flex items-center gap-1">
                    <Repeat size={11} className="text-[#21b5ba]" />
                    Ripetizione (Task Ricorrente)
                  </label>
                  <select
                    value={createForm.recurrence}
                    onChange={(e) =>
                      setCreateForm({
                        ...createForm,
                        recurrence: e.target.value as WorkspaceRecurrence,
                      })
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-bold outline-none focus:border-[#21b5ba]"
                  >
                    <option value="none">Nessuna (una tantum)</option>
                    <option value="daily">Ogni giorno</option>
                    <option value="weekly">Ogni settimana</option>
                    <option value="monthly">Ogni mese</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-slate-500 mb-1">
                    Etichetta / Tag (opzionale)
                  </label>
                  <input
                    value={createForm.tag}
                    onChange={(e) => setCreateForm({ ...createForm, tag: e.target.value })}
                    placeholder="Es. Richiamo, Preventivo, Promo..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-500 mb-1">
                  Note / Appunti
                </label>
                <textarea
                  rows={3}
                  value={createForm.personalNotes}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, personalNotes: e.target.value })
                  }
                  placeholder="Dettagli o promemoria..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs leading-relaxed outline-none focus:border-[#21b5ba]"
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/70 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-200/70 cursor-pointer"
              >
                Annulla
              </button>
              <button
                type="submit"
                disabled={creatingTask}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#21b5ba] hover:bg-[#1ca2a7] text-white text-xs font-extrabold shadow-sm cursor-pointer disabled:opacity-60"
              >
                {creatingTask ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Send size={14} />
                )}
                {createForm.ownerKey !== activeProfile.key ? "Assegna Task" : "Crea Task"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ============================================================
          BLOCCO NOTE / POST-IT SLIDE-OVER DRAWER
         ============================================================ */}
      {notesOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-xs flex justify-end"
          onClick={() => setNotesOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-amber-50/60">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-xl bg-amber-400 text-amber-950 flex items-center justify-center shadow-xs">
                  <NotebookPen size={18} />
                </div>
                <div>
                  <h3 className="font-black text-slate-900 text-sm">
                    Blocco Note — {viewedProfile?.name}
                  </h3>
                  <p className="text-[11px] font-medium text-slate-500">
                    Appunti personali privati (solo {viewedProfile?.name} e Roberto)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNotesOpen(false)}
                className="p-2 rounded-xl hover:bg-amber-100 text-slate-600 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            {/* New Note Form */}
            <form onSubmit={handleAddNote} className="p-4 border-b border-slate-200 bg-slate-50/70 space-y-2.5">
              <input
                value={newNoteTitle}
                onChange={(e) => setNewNoteTitle(e.target.value)}
                placeholder="Titolo appunto..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold outline-none focus:border-[#21b5ba]"
              />
              <textarea
                rows={3}
                value={newNoteContent}
                onChange={(e) => setNewNoteContent(e.target.value)}
                placeholder="Scrivi un appunto veloce, promemoria, idee..."
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs leading-relaxed outline-none focus:border-[#21b5ba]"
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {(Object.keys(NOTE_COLOR_STYLES) as WorkspaceStickyNote["color"][]).map(
                    (c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setNewNoteColor(c)}
                        className={cn(
                          "w-5 h-5 rounded-full transition-transform cursor-pointer",
                          NOTE_COLOR_STYLES[c].dot,
                          newNoteColor === c ? "ring-2 ring-offset-2 ring-slate-900 scale-110" : "opacity-70 hover:opacity-100"
                        )}
                        title={NOTE_COLOR_STYLES[c].label}
                      />
                    )
                  )}
                </div>
                <button
                  type="submit"
                  disabled={savingNote || (!newNoteTitle.trim() && !newNoteContent.trim())}
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  <Plus size={13} /> Salva Appunto
                </button>
              </div>
            </form>

            {/* Saved Notes List */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {sortedNotes.length === 0 ? (
                <div className="py-12 text-center text-slate-400">
                  <NotebookPen size={28} className="mx-auto mb-2 opacity-40" />
                  <p className="text-xs font-bold">Nessun appunto ancora salvato.</p>
                </div>
              ) : (
                sortedNotes.map((note) => {
                  const st = NOTE_COLOR_STYLES[note.color] || NOTE_COLOR_STYLES.yellow;
                  const isEditing = editingNoteId === note.id;

                  return (
                    <div
                      key={note.id}
                      className={cn("rounded-2xl border p-3.5 shadow-2xs transition-all", st.card, st.border)}
                    >
                      {isEditing ? (
                        <div className="space-y-2">
                          <input
                            value={editNoteDraft.title}
                            onChange={(e) =>
                              setEditNoteDraft({ ...editNoteDraft, title: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-white/90 border border-slate-200 text-xs font-bold outline-none"
                          />
                          <textarea
                            rows={4}
                            value={editNoteDraft.content}
                            onChange={(e) =>
                              setEditNoteDraft({ ...editNoteDraft, content: e.target.value })
                            }
                            className="w-full px-2.5 py-1.5 rounded-lg bg-white/90 border border-slate-200 text-xs leading-relaxed outline-none"
                          />
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingNoteId(null)}
                              className="px-2.5 py-1 rounded-lg bg-white/80 text-slate-600 text-[11px] font-bold cursor-pointer"
                            >
                              Annulla
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveEditedNote(note.id)}
                              disabled={savingNote}
                              className="px-3 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
                            >
                              Salva
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-start justify-between gap-2 mb-1.5">
                            <h4 className="font-extrabold text-xs leading-snug">
                              {note.title || "Appunto"}
                            </h4>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleTogglePinNote(note)}
                                className={cn(
                                  "p-1 rounded-lg transition-colors cursor-pointer",
                                  note.pinned
                                    ? "bg-slate-900 text-white"
                                    : "hover:bg-black/5 opacity-60 hover:opacity-100"
                                )}
                                title={note.pinned ? "Sblocca" : "Fissa in alto"}
                              >
                                <Pin size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingNoteId(note.id);
                                  setEditNoteDraft({
                                    title: note.title,
                                    content: note.content,
                                    color: note.color,
                                  });
                                }}
                                className="p-1 rounded-lg hover:bg-black/5 text-[11px] font-bold opacity-70 hover:opacity-100 cursor-pointer"
                                title="Modifica"
                              >
                                Modifica
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteNote(note.id)}
                                className="p-1 rounded-lg hover:bg-rose-500/15 text-rose-700 opacity-70 hover:opacity-100 cursor-pointer"
                                title="Elimina"
                              >
                                <Trash2 size={12} />
                              </button>
                            </div>
                          </div>
                          <p className="text-xs whitespace-pre-line leading-relaxed opacity-90">
                            {note.content}
                          </p>
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
      {/* Agenda Outcome Popups (when closing Agenda outcomes directly from a Task card!) */}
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

      {/* Miss Reschedule EntryDrawer (from OutcomeButtons -> Miss) */}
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

      {/* Quick "Riprogramma in Agenda" EntryDrawer (from Assente card button) */}
      <EntryDrawer
        isOpen={quickRescheduleOpen}
        onClose={() => {
          setQuickRescheduleOpen(false);
          setQuickRescheduleSource(null);
          setQuickRescheduleDraft(null);
        }}
        entry={quickRescheduleDraft}
        section={quickRescheduleDraft?.section || "MISS CON APPUNTAMENTO"}
        date={todayISO}
        onSave={handleQuickRescheduleSaved}
        onDelete={() => {}}
        allowSectionChange={true}
      />
    </div>
  );
}
