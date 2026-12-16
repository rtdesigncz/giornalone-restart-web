// src/lib/workspaceTypes.ts

export type ProfileRole = "manager" | "desk" | "consultant";

export interface AppProfile {
  /** Unique profile key used for board storage: "manager" | "desk" | "consultant:<uuid>" */
  key: string;
  role: ProfileRole;
  name: string;
  subtitle: string;
  /** Linked consulenti.id when this profile corresponds to a consultant (including Roberto) */
  consulenteId: string | null;
  initials: string;
  /** Accent palette key */
  accent:
    | "black"
    | "navy"
    | "orange"
    | "emerald"
    | "pink"
    | "teal"
    | "indigo"
    | "amber"
    | "rose"
    | "violet"
    | "sky";
}

export type WorkspaceColumnId = "todo" | "recall" | "waiting" | "done";

export interface WorkspaceColumnMeta {
  id: WorkspaceColumnId;
  title: string;
  shortTitle: string;
  description: string;
  dotClass: string;
  headerBgClass: string;
  badgeClass: string;
}

export const WORKSPACE_COLUMNS: WorkspaceColumnMeta[] = [
  {
    id: "todo",
    title: "Da fare",
    shortTitle: "Da fare",
    description: "Appuntamenti del giorno e task in arrivo",
    dotClass: "bg-sky-500",
    headerBgClass: "bg-sky-50/70 border-sky-200/80",
    badgeClass: "bg-sky-100 text-sky-800",
  },
  {
    id: "recall",
    title: "Da richiamare / Riprogrammare",
    shortTitle: "Da richiamare",
    description: "Assenti dall'Agenda e clienti da ricontattare",
    dotClass: "bg-amber-500",
    headerBgClass: "bg-amber-50/70 border-amber-200/80",
    badgeClass: "bg-amber-100 text-amber-800",
  },
  {
    id: "waiting",
    title: "In attesa risposta",
    shortTitle: "In attesa",
    description: "Preventivi o conferme in sospeso dal cliente",
    dotClass: "bg-violet-500",
    headerBgClass: "bg-violet-50/70 border-violet-200/80",
    badgeClass: "bg-violet-100 text-violet-800",
  },
  {
    id: "done",
    title: "Completati",
    shortTitle: "Completati",
    description: "Venduti, negativi, riprogrammati (Miss) e chiusi",
    dotClass: "bg-emerald-500",
    headerBgClass: "bg-emerald-50/70 border-emerald-200/80",
    badgeClass: "bg-emerald-100 text-emerald-800",
  },
];

export type WorkspacePriority = "low" | "normal" | "high";
export type WorkspaceRecurrence = "none" | "daily" | "weekly" | "monthly";

export interface TeamMemberHealth {
  open: number;
  total: number;
  todoToday: number;
  missingOutcome: number;
  recall: number;
  assenti: number;
  waiting: number;
  doneToday: number;
  doneWeek: number;
}

export interface WorkspaceChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface WorkspaceTask {
  id: string;
  ownerKey: string;
  columnId: WorkspaceColumnId;
  order: number;
  sourceType: "agenda" | "rinnovo" | "manual";
  /** entries.id when sourceType === "agenda", or rinnovi_items.id when sourceType === "rinnovo" */
  sourceId?: string | null;
  title: string;
  clientName?: string | null;
  phone?: string | null;
  /** Agenda section name */
  agendaSection?: string | null;
  /** Linked Rinnovi campaign month (YYYY-MM) when sourceType === "rinnovo" */
  rinnovoMonth?: string | null;
  /** YYYY-MM-DD */
  dueDate?: string | null;
  /** HH:MM */
  dueTime?: string | null;
  /** Optional custom follow-up reminder override (YYYY-MM-DD) — never overwritten by Agenda/Rinnovi sync */
  reminderDate?: string | null;
  /** Optional custom follow-up reminder override (HH:MM) — never overwritten by Agenda/Rinnovi sync */
  reminderTime?: string | null;
  /** Read-only note coming from Agenda entry or Rinnovo */
  agendaNote?: string | null;
  /** Summary of outcome in Agenda or Rinnovo */
  agendaOutcome?: string | null;
  /** True if the entry was removed/reassigned in Agenda while user had custom notes */
  agendaDetached?: boolean;
  /** True if user manually moved an agenda card between columns (prevents auto-override) */
  userMovedColumn?: boolean;
  /** Personal editable notes (stored only on workspace board, never alters Agenda) */
  personalNotes: string;
  checklist: WorkspaceChecklistItem[];
  priority: WorkspacePriority;
  /** Number of logged contact attempts (Non risponde / Scritto su WA) */
  contactAttempts?: number;
  /** Recurrence rule for manual tasks */
  recurrence?: WorkspaceRecurrence;
  /** True once completing a recurring task has spawned the next occurrence */
  recurrenceSpawned?: boolean;
  /** Name of whoever assigned/delegated the task if different from owner */
  assignedBy?: string | null;
  /** Optional tag / label */
  tag?: string | null;
  /** ISO date (YYYY-MM-DD) when moved to done */
  completedDate?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceStickyNote {
  id: string;
  title: string;
  content: string;
  color: "yellow" | "teal" | "violet" | "rose" | "slate";
  pinned?: boolean;
  updatedAt: string;
}

export interface WorkspaceBoardData {
  ownerKey: string;
  tasks: WorkspaceTask[];
  notes: WorkspaceStickyNote[];
  /** Agenda entry IDs explicitly dismissed/archived by owner so sync won't re-add them */
  dismissedAgendaIds: string[];
  updatedAt: string;
}

export const SYNCED_AGENDA_SECTIONS = [
  "APPUNTAMENTI (Pianificazione)",
  "MISS CON APPUNTAMENTO",
  "APPUNTAMENTI RINNOVI E INTEGRAZIONI",
  "APPUNTAMENTI VERIFICHE DEL BISOGNO",
  "APPUNTAMENTI TELEFONICI",
] as const;

export const PROFILE_ACCENT_STYLES: Record<
  AppProfile["accent"],
  {
    avatarBg: string;
    ring: string;
    softBg: string;
    borderLeft: string;
    badgeBg: string;
    badgeText: string;
    pillBorder: string;
  }
> = {
  black: {
    avatarBg: "bg-slate-950 text-white",
    ring: "ring-slate-900/30",
    softBg: "bg-slate-100/80",
    borderLeft: "border-l-slate-950",
    badgeBg: "bg-slate-900",
    badgeText: "text-white",
    pillBorder: "border-slate-900",
  },
  navy: {
    avatarBg: "bg-blue-900 text-white",
    ring: "ring-blue-900/30",
    softBg: "bg-blue-50/70",
    borderLeft: "border-l-blue-900",
    badgeBg: "bg-blue-900",
    badgeText: "text-white",
    pillBorder: "border-blue-900",
  },
  orange: {
    avatarBg: "bg-orange-500 text-white",
    ring: "ring-orange-500/30",
    softBg: "bg-orange-50/70",
    borderLeft: "border-l-orange-500",
    badgeBg: "bg-orange-500",
    badgeText: "text-white",
    pillBorder: "border-orange-500",
  },
  emerald: {
    avatarBg: "bg-emerald-600 text-white",
    ring: "ring-emerald-600/30",
    softBg: "bg-emerald-50/70",
    borderLeft: "border-l-emerald-600",
    badgeBg: "bg-emerald-600",
    badgeText: "text-white",
    pillBorder: "border-emerald-600",
  },
  pink: {
    avatarBg: "bg-pink-500 text-white",
    ring: "ring-pink-500/30",
    softBg: "bg-pink-50/70",
    borderLeft: "border-l-pink-500",
    badgeBg: "bg-pink-500",
    badgeText: "text-white",
    pillBorder: "border-pink-500",
  },
  teal: {
    avatarBg: "bg-[#21b5ba] text-white",
    ring: "ring-[#21b5ba]/30",
    softBg: "bg-cyan-50/70",
    borderLeft: "border-l-[#21b5ba]",
    badgeBg: "bg-[#21b5ba]/15",
    badgeText: "text-[#147d81]",
    pillBorder: "border-[#21b5ba]/40",
  },
  indigo: {
    avatarBg: "bg-indigo-600 text-white",
    ring: "ring-indigo-500/30",
    softBg: "bg-indigo-50/70",
    borderLeft: "border-l-indigo-500",
    badgeBg: "bg-indigo-100",
    badgeText: "text-indigo-800",
    pillBorder: "border-indigo-300",
  },
  amber: {
    avatarBg: "bg-amber-500 text-white",
    ring: "ring-amber-500/30",
    softBg: "bg-amber-50/70",
    borderLeft: "border-l-amber-500",
    badgeBg: "bg-amber-100",
    badgeText: "text-amber-800",
    pillBorder: "border-amber-300",
  },
  rose: {
    avatarBg: "bg-rose-500 text-white",
    ring: "ring-rose-500/30",
    softBg: "bg-rose-50/70",
    borderLeft: "border-l-rose-500",
    badgeBg: "bg-rose-100",
    badgeText: "text-rose-800",
    pillBorder: "border-rose-300",
  },
  violet: {
    avatarBg: "bg-violet-600 text-white",
    ring: "ring-violet-500/30",
    softBg: "bg-violet-50/70",
    borderLeft: "border-l-violet-500",
    badgeBg: "bg-violet-100",
    badgeText: "text-violet-800",
    pillBorder: "border-violet-300",
  },
  sky: {
    avatarBg: "bg-sky-600 text-white",
    ring: "ring-sky-500/30",
    softBg: "bg-sky-50/70",
    borderLeft: "border-l-sky-500",
    badgeBg: "bg-sky-100",
    badgeText: "text-sky-800",
    pillBorder: "border-sky-300",
  },
};

export function getInitials(name: string): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
