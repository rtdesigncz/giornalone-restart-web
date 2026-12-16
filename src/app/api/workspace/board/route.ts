// src/app/api/workspace/board/route.ts
import { NextResponse } from "next/server";
import crypto from "crypto";
import {
  computeBoardHealth,
  computeNextRecurrenceDate,
  getRomeNowHHMM,
  getRomeTodayISO,
  getWorkspaceAdminClient,
  loadAndSyncBoard,
  loadAppProfiles,
  loadBoardRaw,
  saveBoardRaw,
  verifyManagerToken,
} from "@/lib/workspaceServer";
import {
  TeamMemberHealth,
  WorkspaceColumnId,
  WorkspacePriority,
  WorkspaceRecurrence,
  WorkspaceStickyNote,
  WorkspaceTask,
} from "@/lib/workspaceTypes";

export const dynamic = "force-dynamic";

const VALID_COLUMNS = new Set<WorkspaceColumnId>(["todo", "recall", "waiting", "done"]);
const VALID_PRIORITIES = new Set<WorkspacePriority>(["low", "normal", "high"]);
const VALID_RECURRENCES = new Set<WorkspaceRecurrence>(["none", "daily", "weekly", "monthly"]);
const VALID_NOTE_COLORS = new Set<WorkspaceStickyNote["color"]>([
  "yellow",
  "teal",
  "violet",
  "rose",
  "slate",
]);

function checkBoardAccess(req: Request, targetOwnerKey: string): {
  allowed: boolean;
  isManager: boolean;
  viewerKey: string;
} {
  const viewerKey = (req.headers.get("x-profile-key") || "").trim();
  const managerToken = req.headers.get("x-manager-token");
  const isManager = verifyManagerToken(managerToken);

  if (isManager) {
    return { allowed: true, isManager: true, viewerKey: "manager" };
  }

  // Non-manager can NEVER access "manager" board or another user's board
  if (!viewerKey || viewerKey === "manager") {
    return { allowed: false, isManager: false, viewerKey };
  }

  return {
    allowed: viewerKey === targetOwnerKey,
    isManager: false,
    viewerKey,
  };
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const ownerKey = (url.searchParams.get("ownerKey") || "").trim();
    const wantSummary = url.searchParams.get("summary") === "1";
    const wantMyDay = url.searchParams.get("myDay") === "1";

    const supabase = getWorkspaceAdminClient();
    const profiles = await loadAppProfiles(supabase);
    const todayISO = getRomeTodayISO();
    const nowHHMM = getRomeNowHHMM();

    // Team summary (Club Manager only): returns full TeamMemberHealth for every profile board
    if (wantSummary) {
      const managerToken = req.headers.get("x-manager-token");
      if (!verifyManagerToken(managerToken)) {
        return NextResponse.json({ error: "Accesso riservato al Club Manager." }, { status: 403 });
      }
      const counts: Record<string, { open: number; total: number }> = {};
      const health: Record<string, TeamMemberHealth> = {};
      await Promise.all(
        profiles.map(async (p) => {
          const b = await loadAndSyncBoard(supabase, p);
          const h = computeBoardHealth(b, todayISO, nowHHMM);
          health[p.key] = h;
          counts[p.key] = { open: h.open, total: h.total };
        })
      );
      return NextResponse.json({ counts, health }, { headers: { "Cache-Control": "no-store" } });
    }

    if (!ownerKey) {
      return NextResponse.json({ error: "ownerKey mancante" }, { status: 400 });
    }

    const access = checkBoardAccess(req, ownerKey);
    if (!access.allowed) {
      return NextResponse.json(
        { error: "Accesso non autorizzato a questa bacheca personale." },
        { status: 403 }
      );
    }

    const targetProfile = profiles.find((p) => p.key === ownerKey);
    if (!targetProfile) {
      return NextResponse.json({ error: "Profilo non trovato." }, { status: 404 });
    }

    const board = await loadAndSyncBoard(supabase, targetProfile);
    const health = computeBoardHealth(board, todayISO, nowHHMM);

    if (wantMyDay) {
      return NextResponse.json(
        { health, profile: targetProfile },
        { headers: { "Cache-Control": "no-store, max-age=0" } }
      );
    }

    return NextResponse.json(
      { board, health, profile: targetProfile },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (err: any) {
    console.error("GET /api/workspace/board error:", err);
    return NextResponse.json(
      { error: err?.message || "Errore nel caricamento della bacheca" },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const action = String(body?.action || "createTask");
    const ownerKey = String(body?.ownerKey || "").trim();

    if (!ownerKey) {
      return NextResponse.json({ error: "ownerKey mancante" }, { status: 400 });
    }

    const access = checkBoardAccess(req, ownerKey);
    // Allow delegation: Desk or Manager can assign a new task to any profile's board (write-only),
    // while reading another board remains strictly Manager-only!
    const isDelegationCreate =
      action === "createTask" &&
      (access.isManager || access.viewerKey === "desk");

    if (!access.allowed && !isDelegationCreate) {
      return NextResponse.json(
        { error: "Non hai i permessi per modificare questa bacheca." },
        { status: 403 }
      );
    }

    const supabase = getWorkspaceAdminClient();
    const board = await loadBoardRaw(supabase, ownerKey);
    const nowIso = new Date().toISOString();

    if (action === "createTask") {
      const title = String(body?.title || "").trim();
      if (!title) {
        return NextResponse.json({ error: "Inserisci un titolo per il task." }, { status: 400 });
      }

      const columnId: WorkspaceColumnId = VALID_COLUMNS.has(body?.columnId)
        ? body.columnId
        : "todo";
      const priority: WorkspacePriority = VALID_PRIORITIES.has(body?.priority)
        ? body.priority
        : "normal";
      const recurrence: WorkspaceRecurrence = VALID_RECURRENCES.has(body?.recurrence)
        ? body.recurrence
        : "none";

      const newTask: WorkspaceTask = {
        id: `task_${crypto.randomBytes(6).toString("hex")}`,
        ownerKey,
        columnId,
        order: 0,
        sourceType: "manual",
        sourceId: null,
        title,
        clientName: body?.clientName ? String(body.clientName).trim() : null,
        phone: body?.phone ? String(body.phone).trim() : null,
        agendaSection: null,
        dueDate: body?.dueDate ? String(body.dueDate).trim() : null,
        dueTime: body?.dueTime ? String(body.dueTime).trim().slice(0, 5) : null,
        reminderDate: null,
        reminderTime: null,
        agendaNote: null,
        agendaOutcome: null,
        agendaDetached: false,
        userMovedColumn: true,
        personalNotes: String(body?.personalNotes || "").trim(),
        checklist: Array.isArray(body?.checklist)
          ? body.checklist
              .filter((c: any) => c && String(c.text || "").trim())
              .map((c: any) => ({
                id: String(c.id || `chk_${crypto.randomBytes(4).toString("hex")}`),
                text: String(c.text).trim(),
                done: Boolean(c.done),
              }))
          : [],
        priority,
        contactAttempts: 0,
        recurrence,
        recurrenceSpawned: false,
        assignedBy: body?.assignedBy ? String(body.assignedBy).trim() : null,
        tag: body?.tag ? String(body.tag).trim() : null,
        completedDate: columnId === "done" ? getRomeTodayISO() : null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      // Put new task at top of its column
      const tasks = [
        newTask,
        ...board.tasks.map((t) =>
          t.columnId === columnId ? { ...t, order: (t.order ?? 0) + 1 } : t
        ),
      ];

      const saved = await saveBoardRaw(supabase, { ...board, tasks });
      return NextResponse.json({ ok: true, task: newTask, board: saved });
    }

    if (action === "createNote") {
      if (!access.allowed) {
        return NextResponse.json({ error: "Accesso negato." }, { status: 403 });
      }
      const color: WorkspaceStickyNote["color"] = VALID_NOTE_COLORS.has(body?.color)
        ? body.color
        : "yellow";
      const note: WorkspaceStickyNote = {
        id: `note_${crypto.randomBytes(5).toString("hex")}`,
        title: String(body?.title || "").trim(),
        content: String(body?.content || "").trim(),
        color,
        pinned: Boolean(body?.pinned),
        updatedAt: nowIso,
      };
      const saved = await saveBoardRaw(supabase, {
        ...board,
        notes: [note, ...board.notes],
      });
      return NextResponse.json({ ok: true, note, board: saved });
    }

    return NextResponse.json({ error: "Azione non riconosciuta." }, { status: 400 });
  } catch (err: any) {
    console.error("POST /api/workspace/board error:", err);
    return NextResponse.json(
      { error: err?.message || "Errore salvataggio task" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    const action = String(body?.action || "updateTask");
    const ownerKey = String(body?.ownerKey || "").trim();

    if (!ownerKey) {
      return NextResponse.json({ error: "ownerKey mancante" }, { status: 400 });
    }

    const access = checkBoardAccess(req, ownerKey);
    if (!access.allowed) {
      return NextResponse.json(
        { error: "Non hai i permessi per modificare questa bacheca." },
        { status: 403 }
      );
    }

    const supabase = getWorkspaceAdminClient();
    const board = await loadBoardRaw(supabase, ownerKey);
    const nowIso = new Date().toISOString();

    if (action === "updateTask") {
      const taskId = String(body?.taskId || "");
      const patch = body?.patch || {};
      const idx = board.tasks.findIndex((t) => t.id === taskId);
      if (idx === -1) {
        return NextResponse.json({ error: "Task non trovato." }, { status: 404 });
      }

      const prev = board.tasks[idx];
      const nextColumnId: WorkspaceColumnId = VALID_COLUMNS.has(patch.columnId)
        ? patch.columnId
        : prev.columnId;
      const columnChanged = nextColumnId !== prev.columnId;
      const nextRecurrence: WorkspaceRecurrence =
        prev.sourceType === "manual" && VALID_RECURRENCES.has(patch.recurrence)
          ? patch.recurrence
          : prev.recurrence || "none";
      const justCompleted = nextColumnId === "done" && prev.columnId !== "done";
      const shouldSpawnRecurrence =
        justCompleted &&
        prev.sourceType === "manual" &&
        nextRecurrence !== "none" &&
        !prev.recurrenceSpawned;

      const updated: WorkspaceTask = {
        ...prev,
        columnId: nextColumnId,
        userMovedColumn: columnChanged ? true : prev.userMovedColumn,
        order: typeof patch.order === "number" ? patch.order : prev.order,
        title:
          prev.sourceType === "manual" && typeof patch.title === "string" && patch.title.trim()
            ? patch.title.trim()
            : prev.title,
        clientName:
          prev.sourceType === "manual" && "clientName" in patch
            ? patch.clientName
              ? String(patch.clientName).trim()
              : null
            : prev.clientName,
        phone:
          prev.sourceType === "manual" && "phone" in patch
            ? patch.phone
              ? String(patch.phone).trim()
              : null
            : prev.phone,
        dueDate:
          prev.sourceType === "manual" && "dueDate" in patch
            ? patch.dueDate
              ? String(patch.dueDate).trim()
              : null
            : prev.dueDate,
        dueTime:
          prev.sourceType === "manual" && "dueTime" in patch
            ? patch.dueTime
              ? String(patch.dueTime).trim().slice(0, 5)
              : null
            : prev.dueTime,
        reminderDate:
          "reminderDate" in patch
            ? patch.reminderDate
              ? String(patch.reminderDate).trim()
              : null
            : prev.reminderDate ?? null,
        reminderTime:
          "reminderTime" in patch
            ? patch.reminderTime
              ? String(patch.reminderTime).trim().slice(0, 5)
              : null
            : prev.reminderTime ?? null,
        personalNotes:
          typeof patch.personalNotes === "string" ? patch.personalNotes : prev.personalNotes,
        priority: VALID_PRIORITIES.has(patch.priority) ? patch.priority : prev.priority,
        contactAttempts:
          typeof patch.contactAttempts === "number"
            ? Math.max(0, Math.floor(patch.contactAttempts))
            : prev.contactAttempts ?? 0,
        recurrence: nextRecurrence,
        recurrenceSpawned: shouldSpawnRecurrence ? true : prev.recurrenceSpawned,
        tag: "tag" in patch ? (patch.tag ? String(patch.tag).trim() : null) : prev.tag,
        completedDate:
          nextColumnId === "done"
            ? prev.completedDate || getRomeTodayISO()
            : null,
        checklist: Array.isArray(patch.checklist)
          ? patch.checklist
              .filter((c: any) => c && String(c.text || "").trim())
              .map((c: any) => ({
                id: String(c.id || `chk_${crypto.randomBytes(4).toString("hex")}`),
                text: String(c.text).trim(),
                done: Boolean(c.done),
              }))
          : prev.checklist,
        updatedAt: nowIso,
      };

      const tasks = [...board.tasks];
      tasks[idx] = updated;

      let spawnedTask: WorkspaceTask | null = null;
      if (shouldSpawnRecurrence) {
        const nextDueDate = computeNextRecurrenceDate(updated.dueDate, nextRecurrence);
        spawnedTask = {
          ...updated,
          id: `task_${crypto.randomBytes(6).toString("hex")}`,
          columnId: "todo",
          order: 0,
          dueDate: nextDueDate,
          reminderDate: null,
          reminderTime: null,
          contactAttempts: 0,
          recurrenceSpawned: false,
          completedDate: null,
          checklist: (updated.checklist || []).map((c) => ({
            ...c,
            id: `chk_${crypto.randomBytes(4).toString("hex")}`,
            done: false,
          })),
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        tasks.unshift(spawnedTask);
      }

      const saved = await saveBoardRaw(supabase, { ...board, tasks });
      return NextResponse.json({ ok: true, task: updated, spawnedTask, board: saved });
    }

    if (action === "reorderTasks") {
      // Accepts array of { id, columnId, order }
      const updates: Array<{ id: string; columnId: WorkspaceColumnId; order: number }> =
        Array.isArray(body?.items) ? body.items : [];
      const map = new Map(updates.map((u) => [u.id, u]));

      const tasks = board.tasks.map((t) => {
        const u = map.get(t.id);
        if (!u) return t;
        const nextCol = VALID_COLUMNS.has(u.columnId) ? u.columnId : t.columnId;
        const colChanged = nextCol !== t.columnId;
        return {
          ...t,
          columnId: nextCol,
          order: typeof u.order === "number" ? u.order : t.order,
          userMovedColumn: colChanged ? true : t.userMovedColumn,
          updatedAt: colChanged ? nowIso : t.updatedAt,
        };
      });

      const saved = await saveBoardRaw(supabase, { ...board, tasks });
      return NextResponse.json({ ok: true, board: saved });
    }

    if (action === "updateNote") {
      const noteId = String(body?.noteId || "");
      const patch = body?.patch || {};
      const notes = board.notes.map((n) => {
        if (n.id !== noteId) return n;
        return {
          ...n,
          title: typeof patch.title === "string" ? patch.title : n.title,
          content: typeof patch.content === "string" ? patch.content : n.content,
          color: VALID_NOTE_COLORS.has(patch.color) ? patch.color : n.color,
          pinned: typeof patch.pinned === "boolean" ? patch.pinned : n.pinned,
          updatedAt: nowIso,
        };
      });
      const saved = await saveBoardRaw(supabase, { ...board, notes });
      return NextResponse.json({ ok: true, board: saved });
    }

    return NextResponse.json({ error: "Azione non valida." }, { status: 400 });
  } catch (err: any) {
    console.error("PATCH /api/workspace/board error:", err);
    return NextResponse.json(
      { error: err?.message || "Errore aggiornamento bacheca" },
      { status: 500 }
    );
  }
}

export async function DELETE(req: Request) {
  try {
    const body = await req.json();
    const ownerKey = String(body?.ownerKey || "").trim();
    const taskId = body?.taskId ? String(body.taskId) : null;
    const noteId = body?.noteId ? String(body.noteId) : null;

    if (!ownerKey) {
      return NextResponse.json({ error: "ownerKey mancante" }, { status: 400 });
    }

    const access = checkBoardAccess(req, ownerKey);
    if (!access.allowed) {
      return NextResponse.json(
        { error: "Non hai i permessi per modificare questa bacheca." },
        { status: 403 }
      );
    }

    const supabase = getWorkspaceAdminClient();
    const board = await loadBoardRaw(supabase, ownerKey);

    if (taskId) {
      const target = board.tasks.find((t) => t.id === taskId);
      const tasks = board.tasks.filter((t) => t.id !== taskId);
      const dismissedAgendaIds = [...(board.dismissedAgendaIds || [])];
      if (target?.sourceType === "agenda" && target.sourceId) {
        if (!dismissedAgendaIds.includes(String(target.sourceId))) {
          dismissedAgendaIds.push(String(target.sourceId));
        }
      } else if (target?.sourceType === "rinnovo" && target.sourceId) {
        const rinKey = `rin:${target.sourceId}`;
        if (!dismissedAgendaIds.includes(rinKey)) {
          dismissedAgendaIds.push(rinKey);
        }
      }
      const saved = await saveBoardRaw(supabase, {
        ...board,
        tasks,
        dismissedAgendaIds: dismissedAgendaIds.slice(-300),
      });
      return NextResponse.json({ ok: true, board: saved });
    }

    if (noteId) {
      const notes = board.notes.filter((n) => n.id !== noteId);
      const saved = await saveBoardRaw(supabase, { ...board, notes });
      return NextResponse.json({ ok: true, board: saved });
    }

    return NextResponse.json({ error: "Specifica taskId o noteId." }, { status: 400 });
  } catch (err: any) {
    console.error("DELETE /api/workspace/board error:", err);
    return NextResponse.json(
      { error: err?.message || "Errore eliminazione elemento" },
      { status: 500 }
    );
  }
}
