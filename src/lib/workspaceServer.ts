// src/lib/workspaceServer.ts
import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";
import {
  AppProfile,
  SYNCED_AGENDA_SECTIONS,
  WorkspaceBoardData,
  WorkspaceColumnId,
  WorkspaceTask,
  getInitials,
} from "./workspaceTypes";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SB_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const BUCKET_NAME = "workspace-data";
const SECURITY_DIR = "security";
const BOARDS_DIR = "boards";

const MANAGER_TOKEN_TTL_MS = 18 * 60 * 60 * 1000; // 18 hours

const CONSULTANT_ACCENTS: AppProfile["accent"][] = [
  "violet",
  "sky",
  "indigo",
  "teal",
  "amber",
  "rose",
];

function getAccentForConsultantName(
  name: string,
  fallbackIndex: number
): AppProfile["accent"] {
  const n = name.trim().toLowerCase();
  if (n.includes("asia")) return "black";
  if (n.includes("roberto")) return "navy";
  if (n.includes("francesco")) return "orange";
  if (n.includes("daniela")) return "emerald";
  if (n.includes("alessia")) return "pink";
  return CONSULTANT_ACCENTS[fallbackIndex % CONSULTANT_ACCENTS.length];
}

export function getWorkspaceAdminClient() {
  return createClient(SB_URL, SB_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
    },
  });
}

let bucketReadyPromise: Promise<void> | null = null;

export async function ensureWorkspaceBucket(
  supabase: ReturnType<typeof getWorkspaceAdminClient>
) {
  if (!bucketReadyPromise) {
    bucketReadyPromise = (async () => {
      const { data: buckets, error } = await supabase.storage.listBuckets();
      if (error) throw error;
      const exists = (buckets || []).some((b) => b.name === BUCKET_NAME);
      if (!exists) {
        const { error: createErr } = await supabase.storage.createBucket(BUCKET_NAME, {
          public: false,
          fileSizeLimit: 5 * 1024 * 1024,
          allowedMimeTypes: ["application/json"],
        });
        if (createErr && !String(createErr.message || "").toLowerCase().includes("already")) {
          throw createErr;
        }
      }
    })().catch((err) => {
      bucketReadyPromise = null;
      throw err;
    });
  }
  await bucketReadyPromise;
}

// ============================================================
// Crypto: Manager Password & Signed Session Token
// ============================================================

function getSigningSecret(): string {
  return crypto
    .createHash("sha256")
    .update(`restart-manager-secret:${SB_SERVICE_ROLE_KEY || "local-fallback"}`)
    .digest("hex");
}

function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64).toString("hex");
  return { salt, hash };
}

function verifyPasswordHash(password: string, salt: string, storedHash: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const storedBuf = Buffer.from(storedHash, "hex");
    if (derived.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(derived, storedBuf);
  } catch {
    return false;
  }
}

export function signManagerToken(): string {
  const payload = JSON.stringify({
    role: "manager",
    exp: Date.now() + MANAGER_TOKEN_TTL_MS,
    nonce: crypto.randomBytes(8).toString("hex"),
  });
  const payloadB64 = Buffer.from(payload, "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payloadB64)
    .digest("base64url");
  return `${payloadB64}.${sig}`;
}

export function verifyManagerToken(token: string | null | undefined): boolean {
  if (!token || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) return false;

  const expectedSig = crypto
    .createHmac("sha256", getSigningSecret())
    .update(payloadB64)
    .digest("base64url");

  try {
    const a = Buffer.from(sig, "utf8");
    const b = Buffer.from(expectedSig, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    return parsed?.role === "manager" && typeof parsed?.exp === "number" && parsed.exp > Date.now();
  } catch {
    return false;
  }
}

interface ManagerSecurityRecord {
  salt: string;
  hash: string;
  updatedAt: string;
}

async function listLatestJsonInDir(
  supabase: ReturnType<typeof getWorkspaceAdminClient>,
  dir: string
): Promise<{ path: string; files: string[] } | null> {
  await ensureWorkspaceBucket(supabase);
  const { data: items, error } = await supabase.storage.from(BUCKET_NAME).list(dir, {
    limit: 50,
    sortBy: { column: "name", order: "desc" },
  });
  if (error || !items || items.length === 0) return null;
  const jsonFiles = items
    .filter((f) => f.name.endsWith(".json"))
    .map((f) => f.name)
    .sort((a, b) => b.localeCompare(a));
  if (jsonFiles.length === 0) return null;
  return {
    path: `${dir}/${jsonFiles[0]}`,
    files: jsonFiles.map((n) => `${dir}/${n}`),
  };
}

async function readJsonFile<T>(
  supabase: ReturnType<typeof getWorkspaceAdminClient>,
  path: string
): Promise<T | null> {
  const { data, error } = await supabase.storage.from(BUCKET_NAME).download(path);
  if (error || !data) return null;
  try {
    const text = await data.text();
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

async function writeVersionedJson<T>(
  supabase: ReturnType<typeof getWorkspaceAdminClient>,
  dir: string,
  payload: T,
  keepCount = 6
): Promise<void> {
  await ensureWorkspaceBucket(supabase);
  const stamp = String(Date.now()).padStart(15, "0");
  const rand = crypto.randomBytes(3).toString("hex");
  const filename = `${stamp}_${rand}.json`;
  const fullPath = `${dir}/${filename}`;

  const body = new Blob([JSON.stringify(payload)], { type: "application/json" });
  const { error } = await supabase.storage.from(BUCKET_NAME).upload(fullPath, body, {
    contentType: "application/json",
    upsert: false,
  });
  if (error) throw error;

  // Prune older versions asynchronously (best-effort)
  try {
    const { data: items } = await supabase.storage.from(BUCKET_NAME).list(dir, {
      limit: 100,
    });
    const jsonFiles = (items || [])
      .filter((f) => f.name.endsWith(".json"))
      .map((f) => f.name)
      .sort((a, b) => b.localeCompare(a));
    const toRemove = jsonFiles.slice(keepCount).map((n) => `${dir}/${n}`);
    if (toRemove.length > 0) {
      await supabase.storage.from(BUCKET_NAME).remove(toRemove);
    }
  } catch {
    // Non-fatal
  }
}

export async function getManagerSecurityRecord(
  supabase: ReturnType<typeof getWorkspaceAdminClient>
): Promise<ManagerSecurityRecord | null> {
  const latest = await listLatestJsonInDir(supabase, SECURITY_DIR);
  if (!latest) return null;
  return readJsonFile<ManagerSecurityRecord>(supabase, latest.path);
}

export async function isManagerPasswordConfigured(
  supabase: ReturnType<typeof getWorkspaceAdminClient>
): Promise<boolean> {
  if (process.env.MANAGER_PASSWORD && process.env.MANAGER_PASSWORD.trim().length >= 4) {
    return true;
  }
  const rec = await getManagerSecurityRecord(supabase);
  return Boolean(rec?.hash && rec?.salt);
}

export async function setManagerPassword(
  supabase: ReturnType<typeof getWorkspaceAdminClient>,
  plainPassword: string
): Promise<void> {
  const { salt, hash } = hashPassword(plainPassword);
  const record: ManagerSecurityRecord = {
    salt,
    hash,
    updatedAt: new Date().toISOString(),
  };
  await writeVersionedJson(supabase, SECURITY_DIR, record, 4);
}

export async function verifyManagerPassword(
  supabase: ReturnType<typeof getWorkspaceAdminClient>,
  plainPassword: string
): Promise<boolean> {
  const rec = await getManagerSecurityRecord(supabase);
  if (rec?.salt && rec?.hash) {
    if (verifyPasswordHash(plainPassword, rec.salt, rec.hash)) return true;
  }
  const envPass = process.env.MANAGER_PASSWORD?.trim();
  if (envPass && envPass.length >= 4) {
    try {
      const a = Buffer.from(plainPassword, "utf8");
      const b = Buffer.from(envPass, "utf8");
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

// ============================================================
// Profiles Builder (Roberto Club Manager + Desk + Consulenti)
// ============================================================

export async function loadAppProfiles(
  supabase: ReturnType<typeof getWorkspaceAdminClient>
): Promise<AppProfile[]> {
  const { data: rawConsulenti } = await supabase.from("consulenti").select("*");
  const sorted = (rawConsulenti || []).sort(
    (a: any, b: any) =>
      Number(a.sort_order ?? 999) - Number(b.sort_order ?? 999) ||
      String(a.name ?? a.nome ?? "").localeCompare(String(b.name ?? b.nome ?? ""), "it", {
        sensitivity: "base",
      })
  );

  // Detect Roberto inside consulenti table so he isn't duplicated and gets his own agenda sync
  const robertoRow = sorted.find(
    (c: any) => String(c.name ?? c.nome ?? "").trim().toLowerCase() === "roberto"
  );

  const profiles: AppProfile[] = [
    {
      key: "manager",
      role: "manager",
      name: "Roberto",
      subtitle: "Club Manager",
      consulenteId: robertoRow?.id || null,
      initials: "RB",
      accent: "navy",
    },
    {
      key: "desk",
      role: "desk",
      name: "Desk",
      subtitle: "Reception & Accoglienza",
      consulenteId: null,
      initials: "DK",
      accent: "teal",
    },
  ];

  let colorIdx = 0;
  for (const row of sorted) {
    const name = String(row.name ?? row.nome ?? "").trim();
    if (!name) continue;
    if (robertoRow && row.id === robertoRow.id) continue;

    profiles.push({
      key: `consultant:${row.id}`,
      role: "consultant",
      name,
      subtitle: "Consulente",
      consulenteId: row.id,
      initials: getInitials(name),
      accent: getAccentForConsultantName(name, colorIdx),
    });
    colorIdx++;
  }

  return profiles;
}

// ============================================================
// Board Persistence + Live Agenda Sync (Today & Future, non-Tour)
// ============================================================

function sanitizeOwnerKeyForDir(ownerKey: string): string {
  return ownerKey.replace(/[^a-zA-Z0-9_-]/g, "_");
}

export function getRomeTodayISO(): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Rome",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback
  }
  return new Date().toISOString().slice(0, 10);
}

function createEmptyBoard(ownerKey: string): WorkspaceBoardData {
  return {
    ownerKey,
    tasks: [],
    notes: [],
    dismissedAgendaIds: [],
    updatedAt: new Date().toISOString(),
  };
}

function shiftDateISO(baseISO: string, deltaDays: number): string {
  const [y, m, d] = baseISO.split("-").map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  return dt.toISOString().slice(0, 10);
}

function normalizeColumnId(raw: any): WorkspaceColumnId {
  if (raw === "todo" || raw === "recall" || raw === "waiting" || raw === "done") return raw;
  // Migrate legacy "in_progress" to "recall"
  if (raw === "in_progress") return "recall";
  return "todo";
}

export async function loadBoardRaw(
  supabase: ReturnType<typeof getWorkspaceAdminClient>,
  ownerKey: string
): Promise<WorkspaceBoardData> {
  const dir = `${BOARDS_DIR}/${sanitizeOwnerKeyForDir(ownerKey)}`;
  const latest = await listLatestJsonInDir(supabase, dir);
  if (!latest) return createEmptyBoard(ownerKey);
  const parsed = await readJsonFile<WorkspaceBoardData>(supabase, latest.path);
  if (!parsed) return createEmptyBoard(ownerKey);

  const tasks = Array.isArray(parsed.tasks)
    ? parsed.tasks.map((t) => ({
        ...t,
        columnId: normalizeColumnId((t as any).columnId),
      }))
    : [];

  return {
    ownerKey,
    tasks,
    notes: Array.isArray(parsed.notes) ? parsed.notes : [],
    dismissedAgendaIds: Array.isArray(parsed.dismissedAgendaIds) ? parsed.dismissedAgendaIds : [],
    updatedAt: parsed.updatedAt || new Date().toISOString(),
  };
}

export async function saveBoardRaw(
  supabase: ReturnType<typeof getWorkspaceAdminClient>,
  board: WorkspaceBoardData
): Promise<WorkspaceBoardData> {
  const dir = `${BOARDS_DIR}/${sanitizeOwnerKeyForDir(board.ownerKey)}`;
  const stamped: WorkspaceBoardData = {
    ...board,
    updatedAt: new Date().toISOString(),
  };
  await writeVersionedJson(supabase, dir, stamped, 6);
  return stamped;
}

/**
 * Loads all entry IDs linked to a Pass inside pass_items (id_app_1, id_app_2, id_app_3, plus extra_apps in note JSON).
 */
async function loadPassLinkedEntryIds(
  supabase: ReturnType<typeof getWorkspaceAdminClient>
): Promise<Set<string>> {
  const ids = new Set<string>();
  try {
    const { data, error } = await supabase
      .from("pass_items")
      .select("id_app_1, id_app_2, id_app_3, note");
    if (error || !data) return ids;
    for (const row of data) {
      if (row.id_app_1) ids.add(String(row.id_app_1));
      if (row.id_app_2) ids.add(String(row.id_app_2));
      if (row.id_app_3) ids.add(String(row.id_app_3));
      if (typeof row.note === "string" && row.note.trim().startsWith("{")) {
        try {
          const parsed = JSON.parse(row.note);
          const extras = Array.isArray(parsed?.extra_apps) ? parsed.extra_apps : [];
          for (const ex of extras) {
            if (ex?.entry_id) ids.add(String(ex.entry_id));
          }
        } catch {
          // ignore non-JSON notes
        }
      }
    }
  } catch {
    // non-fatal
  }
  return ids;
}

/**
 * Computes the automatic Workspace routing from an Agenda entry's outcomes:
 * - Venduto / Negativo / Miss con App. (riprogrammato) / Contattato (telefonici) -> "done"
 * - Presentato in "APPUNTAMENTI VERIFICHE DEL BISOGNO" -> "done"
 * - Presentato in an Agenda Pass appointment (linked in pass_items OR flagged fonte="PASS") -> "done"
 * - Assente (non chiuso) -> "recall" (Da richiamare / Riprogrammare)
 * - Nessun esito (o solo Presentato su appuntamento normale) -> "todo" (Da fare; lampeggia se passato!)
 */
function computeAgendaOutcome(
  entry: any,
  isPassEntry: boolean
): {
  label: string | null;
  autoColumn: WorkspaceColumnId;
  isClosed: boolean;
} {
  const isTelefonici = entry.section === "APPUNTAMENTI TELEFONICI";
  if (isTelefonici) {
    if (entry.contattato) {
      return { label: "Contattato", autoColumn: "done", isClosed: true };
    }
    return { label: null, autoColumn: "todo", isClosed: false };
  }

  if (entry.venduto) {
    return { label: "Venduto", autoColumn: "done", isClosed: true };
  }
  if (entry.negativo) {
    return { label: "Negativo", autoColumn: "done", isClosed: true };
  }
  if (entry.miss) {
    return { label: "Riprogrammato (Miss)", autoColumn: "done", isClosed: true };
  }
  if (entry.assente) {
    const noteText = String(entry.note || "");
    if (noteText.includes("(NON PRESENTATO)")) {
      return { label: "Non presentato", autoColumn: "done", isClosed: true };
    }
    return { label: "Assente", autoColumn: "recall", isClosed: false };
  }

  // ONLY in "APPUNTAMENTI VERIFICHE DEL BISOGNO", "Presentato" is a valid closed outcome!
  if (entry.presentato && entry.section === "APPUNTAMENTI VERIFICHE DEL BISOGNO") {
    return { label: "Presentato", autoColumn: "done", isClosed: true };
  }

  // Pass appointments (linked to Consegna Pass OR marked fonte="PASS" in Agenda) close once Presentato is checked!
  if (entry.presentato && isPassEntry) {
    return { label: "Presentato (Pass)", autoColumn: "done", isClosed: true };
  }

  // In all other sections, "Presentato" alone is NOT a final outcome: stays in "Da fare" until closed!
  return { label: null, autoColumn: "todo", isClosed: false };
}

function buildAgendaTitle(entry: any): string {
  const fullName = `${entry.nome || ""} ${entry.cognome || ""}`.trim();
  return fullName || "Cliente senza nome";
}

function toShortTime(timeStr: string | null | undefined): string | null {
  if (!timeStr) return null;
  return String(timeStr).slice(0, 5);
}

/**
 * Loads a profile's board and synchronizes:
 * - All today & future Agenda entries (5 sections excluding TOUR SPONTANEI)
 * - Plus last 14 days of unresolved Agenda entries (Assenti da richiamare & esiti mancanti)
 *   so nothing stays hanging without an outcome!
 */
export async function loadAndSyncBoard(
  supabase: ReturnType<typeof getWorkspaceAdminClient>,
  targetProfile: AppProfile
): Promise<WorkspaceBoardData> {
  const board = await loadBoardRaw(supabase, targetProfile.key);
  const todayISO = getRomeTodayISO();
  const lookbackISO = shiftDateISO(todayISO, -14);

  let query = supabase
    .from("entries")
    .select(
      "id, entry_date, entry_time, section, nome, cognome, telefono, consulente_id, fonte, note, venduto, negativo, miss, assente, presentato, contattato"
    )
    .gte("entry_date", lookbackISO)
    .in("section", [...SYNCED_AGENDA_SECTIONS])
    .order("entry_date", { ascending: true })
    .order("entry_time", { ascending: true });

  if (targetProfile.role === "desk") {
    query = query.is("consulente_id", null);
  } else if (targetProfile.consulenteId) {
    query = query.eq("consulente_id", targetProfile.consulenteId);
  } else {
    return board;
  }

  const [{ data: entries, error }, passLinkedIds] = await Promise.all([
    query,
    loadPassLinkedEntryIds(supabase),
  ]);
  if (error) {
    console.error("Agenda sync query error:", error);
    return board;
  }

  const isPassEntry = (entry: any): boolean => {
    if (passLinkedIds.has(String(entry.id))) return true;
    return String(entry.fonte || "").trim().toUpperCase() === "PASS";
  };

  const dismissedSet = new Set(board.dismissedAgendaIds || []);
  const liveById = new Map<string, any>();
  for (const e of entries || []) {
    liveById.set(String(e.id), e);
  }

  let changed = false;
  const nowIso = new Date().toISOString();
  const existingBySourceId = new Map<string, WorkspaceTask>();
  for (const t of board.tasks) {
    if (t.sourceType === "agenda" && t.sourceId) {
      existingBySourceId.set(String(t.sourceId), t);
    }
  }

  const updatedTasks: WorkspaceTask[] = [];

  // 1. Keep manual tasks + update/reconcile existing synced agenda tasks
  for (const task of board.tasks) {
    if (task.sourceType !== "agenda" || !task.sourceId) {
      updatedTasks.push(task);
      continue;
    }

    const sourceId = String(task.sourceId);
    const live = liveById.get(sourceId);

    if (live) {
      const outcome = computeAgendaOutcome(live, isPassEntry(live));
      const nextTitle = buildAgendaTitle(live);
      const nextTime = toShortTime(live.entry_time);
      const nextDate = live.entry_date || null;
      const nextPhone = live.telefono || null;
      const nextSection = live.section || null;
      const nextAgendaNote = live.note || null;

      let nextCol: WorkspaceColumnId = task.columnId;
      const outcomeChanged = task.agendaOutcome !== outcome.label;

      if (outcome.isClosed) {
        // Any final Agenda outcome (Venduto / Negativo / Miss / Contattato) always completes the card
        if (outcomeChanged || !task.userMovedColumn) {
          nextCol = "done";
        }
      } else if (outcome.autoColumn === "recall") {
        // Assente -> moves automatically to "Da richiamare / Riprogrammare"
        if (outcomeChanged || (!task.userMovedColumn && task.columnId !== "waiting")) {
          nextCol = "recall";
        }
      } else if (!task.userMovedColumn) {
        // No outcome yet (or Presentato): stays in "Da fare"
        nextCol = "todo";
      }

      const hasDiff =
        task.title !== nextTitle ||
        task.clientName !== nextTitle ||
        task.dueDate !== nextDate ||
        task.dueTime !== nextTime ||
        task.phone !== nextPhone ||
        task.agendaSection !== nextSection ||
        task.agendaNote !== nextAgendaNote ||
        task.agendaOutcome !== outcome.label ||
        task.columnId !== nextCol ||
        Boolean(task.agendaDetached);

      if (hasDiff) {
        changed = true;
        updatedTasks.push({
          ...task,
          title: nextTitle,
          clientName: nextTitle,
          dueDate: nextDate,
          dueTime: nextTime,
          phone: nextPhone,
          agendaSection: nextSection,
          agendaNote: nextAgendaNote,
          agendaOutcome: outcome.label,
          agendaDetached: false,
          columnId: nextCol,
          updatedAt: nowIso,
        });
      } else {
        updatedTasks.push(task);
      }
      continue;
    }

    // Entry older than lookback window -> keep if still open or has personal notes
    if (task.dueDate && task.dueDate < lookbackISO) {
      updatedTasks.push(task);
      continue;
    }

    // Entry was within lookback/future window, so it was deleted or reassigned to another consultant
    const hasPersonalWork =
      Boolean(task.personalNotes?.trim()) || (task.checklist && task.checklist.length > 0);
    if (hasPersonalWork) {
      if (!task.agendaDetached) {
        changed = true;
        updatedTasks.push({ ...task, agendaDetached: true, updatedAt: nowIso });
      } else {
        updatedTasks.push(task);
      }
    } else {
      changed = true;
    }
  }

  // 2. Insert brand-new Agenda entries not yet on this board
  let nextOrder = updatedTasks.length;
  for (const [sourceId, live] of liveById.entries()) {
    if (existingBySourceId.has(sourceId) || dismissedSet.has(sourceId)) continue;
    const outcome = computeAgendaOutcome(live, isPassEntry(live));

    // For past days (< todayISO), only auto-add UNRESOLVED entries (Assente or missing outcome)
    if (live.entry_date && live.entry_date < todayISO && outcome.isClosed) {
      continue;
    }

    const title = buildAgendaTitle(live);

    changed = true;
    updatedTasks.push({
      id: `ag_${sourceId}`,
      ownerKey: targetProfile.key,
      columnId: outcome.autoColumn,
      order: nextOrder++,
      sourceType: "agenda",
      sourceId,
      title,
      clientName: title,
      phone: live.telefono || null,
      agendaSection: live.section || null,
      dueDate: live.entry_date || null,
      dueTime: toShortTime(live.entry_time),
      agendaNote: live.note || null,
      agendaOutcome: outcome.label,
      agendaDetached: false,
      userMovedColumn: false,
      personalNotes: "",
      checklist: [],
      priority: "normal",
      assignedBy: null,
      tag: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  if (changed) {
    return saveBoardRaw(supabase, {
      ...board,
      tasks: updatedTasks,
    });
  }

  return board;
}
