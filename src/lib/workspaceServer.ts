// src/lib/workspaceServer.ts
import { createClient } from "@supabase/supabase-js";
import crypto from "crypto";
import {
  AppProfile,
  SYNCED_AGENDA_SECTIONS,
  TeamMemberHealth,
  WorkspaceBoardData,
  WorkspaceColumnId,
  WorkspaceRecurrence,
  WorkspaceTask,
  getInitials,
} from "./workspaceTypes";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SB_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const BUCKET_NAME = "workspace-data";
const SECURITY_DIR = "security";
const BOARDS_DIR = "boards";
const RINNOVI_ASSIGN_DIR = "rinnovi-assignments";

export interface RinnovoAssignmentRecord {
  ownerKey: string;
  ownerName: string;
  consulenteId: string | null;
  updatedAt: string;
}

export async function loadRinnoviAssignments(
  supabase: ReturnType<typeof getWorkspaceAdminClient>
): Promise<Record<string, RinnovoAssignmentRecord>> {
  try {
    const latest = await listLatestJsonInDir(supabase, RINNOVI_ASSIGN_DIR);
    if (!latest) return {};
    const parsed = await readJsonFile<Record<string, RinnovoAssignmentRecord>>(
      supabase,
      latest.path
    );
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export async function setRinnovoAssignment(
  supabase: ReturnType<typeof getWorkspaceAdminClient>,
  rinnovoItemId: string,
  assignment: { ownerKey: string; ownerName: string; consulenteId: string | null } | null
): Promise<Record<string, RinnovoAssignmentRecord>> {
  const current = await loadRinnoviAssignments(supabase);
  const next = { ...current };
  if (!assignment || !assignment.ownerKey) {
    delete next[rinnovoItemId];
  } else {
    next[rinnovoItemId] = {
      ownerKey: assignment.ownerKey,
      ownerName: assignment.ownerName,
      consulenteId: assignment.consulenteId ?? null,
      updatedAt: new Date().toISOString(),
    };
  }
  await writeVersionedJson(supabase, RINNOVI_ASSIGN_DIR, next, 6);
  return next;
}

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
  // NEVER treat a transient Storage list error as "empty directory" (would risk overwriting existing boards!)
  if (error) {
    throw new Error(`Errore lettura storage (${dir}): ${error.message || error}`);
  }
  if (!items || items.length === 0) return null;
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

async function readJsonFromFallbackList<T>(
  supabase: ReturnType<typeof getWorkspaceAdminClient>,
  files: string[]
): Promise<T> {
  let lastErr: unknown = null;
  for (const path of files.slice(0, 8)) {
    const data = await readJsonFile<T>(supabase, path);
    if (data !== null) return data;
    lastErr = new Error(`Impossibile leggere ${path}`);
  }
  throw lastErr || new Error("Errore lettura file JSON workspace");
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
  const parsed = await readJsonFromFallbackList<WorkspaceBoardData>(supabase, latest.files);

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
  await writeVersionedJson(supabase, dir, stamped, 15);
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

export function getRomeNowHHMM(): string {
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

export function computeNextRecurrenceDate(
  baseDateISO: string | null | undefined,
  recurrence: WorkspaceRecurrence
): string {
  const todayISO = getRomeTodayISO();
  const start = baseDateISO && baseDateISO >= todayISO ? baseDateISO : todayISO;
  const [y, m, d] = start.split("-").map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  if (recurrence === "daily") {
    dt.setUTCDate(dt.getUTCDate() + 1);
  } else if (recurrence === "weekly") {
    dt.setUTCDate(dt.getUTCDate() + 7);
  } else if (recurrence === "monthly") {
    dt.setUTCMonth(dt.getUTCMonth() + 1);
  }
  return dt.toISOString().slice(0, 10);
}

export function computeBoardHealth(
  board: WorkspaceBoardData,
  todayISO = getRomeTodayISO(),
  nowHHMM = getRomeNowHHMM()
): TeamMemberHealth {
  const weekAgoISO = shiftDateISO(todayISO, -7);
  let open = 0;
  let todoToday = 0;
  let missingOutcome = 0;
  let recall = 0;
  let assenti = 0;
  let waiting = 0;
  let doneToday = 0;
  let doneWeek = 0;

  for (const t of board.tasks || []) {
    if (t.columnId === "done") {
      const doneDate = t.completedDate || t.dueDate || t.updatedAt?.slice(0, 10) || "";
      if (doneDate === todayISO) doneToday++;
      if (doneDate >= weekAgoISO && doneDate <= todayISO) doneWeek++;
      continue;
    }

    open++;
    const isMissingAgenda =
      t.sourceType === "agenda" &&
      !t.agendaOutcome &&
      Boolean(
        t.dueDate &&
          (t.dueDate < todayISO || (t.dueDate === todayISO && t.dueTime && t.dueTime <= nowHHMM))
      );
    const isExpiredRinnovo =
      t.sourceType === "rinnovo" &&
      t.agendaOutcome === "Rinnovo In Attesa" &&
      Boolean(t.dueDate && t.dueDate < todayISO);

    if (isMissingAgenda || isExpiredRinnovo) missingOutcome++;

    if (t.columnId === "todo") {
      // Match today's /tasks "Da fare" column: today's tasks + carried-forward past tasks + undated high-priority manual tasks
      const isUndatedHighManual =
        t.sourceType === "manual" && t.priority === "high" && !t.dueDate;
      if ((t.dueDate && t.dueDate <= todayISO) || isUndatedHighManual) todoToday++;
    } else if (t.columnId === "recall") {
      if (t.dueDate && t.dueDate <= todayISO) {
        recall++;
        if (t.agendaOutcome === "Assente") assenti++;
      }
    } else if (t.columnId === "waiting") {
      // Match today's /tasks "In attesa risposta" column: only items due today (or past if manual), NOT future days
      if (t.dueDate && t.dueDate <= todayISO) waiting++;
    }
  }

  return {
    open,
    total: (board.tasks || []).length,
    todoToday,
    missingOutcome,
    recall,
    assenti,
    waiting,
    doneToday,
    doneWeek,
  };
}

function getPrevMonthStr(todayISO: string): string {
  const [y, m] = todayISO.split("-").map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 2, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Loads recent rinnovi_items (prev month onwards, non-excluded) + resolves which consulente_id owns each item
 * (via entry_id -> entries.consulente_id, or fallback to latest renewal entry for that client).
 */
async function loadRecentRinnoviForSync(
  supabase: ReturnType<typeof getWorkspaceAdminClient>,
  todayISO: string,
  existingRinnovoIds: string[],
  managerConsulenteId: string | null
): Promise<
  Map<
    string,
    {
      id: string;
      esito: string | null;
      escluso: boolean;
      data_risposta: string | null;
      mese_riferimento: string | null;
      disciplina: string | null;
      note: string | null;
      clientName: string;
      phone: string | null;
      consulenteId: string | null;
      resolvedOwnerKey: string;
    }
  >
> {
  const result = new Map<string, any>();
  try {
    const minMonth = getPrevMonthStr(todayISO);

    // Fetch all current/recent IN ATTESA items + any existing synced rinnovo IDs + explicit assignments!
    const [{ data: activeWaiting }, { data: existingTracked }, assignments] = await Promise.all([
      supabase
        .from("rinnovi_items")
        .select(
          `id, client_id, entry_id, esito, escluso, data_risposta, mese_riferimento, disciplina, note, client:clients(nome, cognome, telefono)`
        )
        .eq("esito", "IN ATTESA")
        .eq("escluso", false)
        .gte("mese_riferimento", minMonth),
      existingRinnovoIds.length > 0
        ? supabase
            .from("rinnovi_items")
            .select(
              `id, client_id, entry_id, esito, escluso, data_risposta, mese_riferimento, disciplina, note, client:clients(nome, cognome, telefono)`
            )
            .in("id", existingRinnovoIds)
        : Promise.resolve({ data: [] as any[] }),
      loadRinnoviAssignments(supabase),
    ]);

    const combinedMap = new Map<string, any>();
    for (const r of [...(activeWaiting || []), ...(existingTracked || [])]) {
      combinedMap.set(String(r.id), r);
    }
    if (combinedMap.size === 0) return result;

    const rows = Array.from(combinedMap.values());
    const entryIds = Array.from(new Set(rows.map((r) => r.entry_id).filter(Boolean)));
    const clientIdsWithoutEntry = Array.from(
      new Set(rows.filter((r) => !r.entry_id && r.client_id).map((r) => r.client_id))
    );

    const entryConsulenteMap = new Map<string, string | null>();
    const clientConsulenteMap = new Map<string, string | null>();

    await Promise.all([
      entryIds.length > 0
        ? supabase
            .from("entries")
            .select("id, consulente_id")
            .in("id", entryIds)
            .then(({ data }) => {
              for (const e of data || []) {
                entryConsulenteMap.set(String(e.id), e.consulente_id || null);
              }
            })
        : Promise.resolve(),
      clientIdsWithoutEntry.length > 0
        ? supabase
            .from("entries")
            .select("client_id, consulente_id, entry_date")
            .in("client_id", clientIdsWithoutEntry)
            .eq("section", "APPUNTAMENTI RINNOVI E INTEGRAZIONI")
            .order("entry_date", { ascending: false })
            .then(({ data }) => {
              for (const e of data || []) {
                const cid = String(e.client_id);
                if (!clientConsulenteMap.has(cid) && e.consulente_id) {
                  clientConsulenteMap.set(cid, e.consulente_id);
                }
              }
            })
        : Promise.resolve(),
    ]);

    for (const r of rows) {
      const cl = Array.isArray(r.client) ? r.client[0] : r.client;
      const clientName = cl
        ? `${cl.cognome || ""} ${cl.nome || ""}`.trim() || "Cliente Rinnovo"
        : "Cliente Rinnovo";
      const explicitAssign = assignments[String(r.id)] || null;
      const agendaConsulenteId = r.entry_id
        ? entryConsulenteMap.get(String(r.entry_id)) || null
        : r.client_id
          ? clientConsulenteMap.get(String(r.client_id)) || null
          : null;

      let resolvedOwnerKey = "desk";
      if (explicitAssign?.ownerKey) {
        resolvedOwnerKey = explicitAssign.ownerKey;
      } else if (agendaConsulenteId) {
        resolvedOwnerKey =
          managerConsulenteId && agendaConsulenteId === managerConsulenteId
            ? "manager"
            : `consultant:${agendaConsulenteId}`;
      }

      result.set(String(r.id), {
        id: String(r.id),
        esito: r.esito || null,
        escluso: Boolean(r.escluso),
        data_risposta: r.data_risposta || null,
        mese_riferimento: r.mese_riferimento || null,
        disciplina: r.disciplina || null,
        note: r.note || null,
        clientName,
        phone: cl?.telefono || null,
        consulenteId: explicitAssign ? explicitAssign.consulenteId : agendaConsulenteId,
        resolvedOwnerKey,
      });
    }
  } catch (err) {
    console.error("Rinnovi sync error:", err);
  }
  return result;
}

/**
 * Loads a profile's board and synchronizes:
 * - All today & future Agenda entries (5 sections excluding TOUR SPONTANEI)
 * - Plus last 14 days of unresolved Agenda entries (Assenti da richiamare & esiti mancanti)
 * - Plus Rinnovi "IN ATTESA" synced automatically into column "waiting" (In attesa risposta)
 */
export async function loadAndSyncBoard(
  supabase: ReturnType<typeof getWorkspaceAdminClient>,
  targetProfile: AppProfile
): Promise<WorkspaceBoardData> {
  const board = await loadBoardRaw(supabase, targetProfile.key);
  const todayISO = getRomeTodayISO();
  const nowHHMM = getRomeNowHHMM();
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

  const existingRinnovoIds = board.tasks
    .filter((t) => t.sourceType === "rinnovo" && t.sourceId)
    .map((t) => String(t.sourceId));

  const allProfiles = await loadAppProfiles(supabase);
  const managerConsulenteId =
    allProfiles.find((p) => p.role === "manager")?.consulenteId || null;

  const [{ data: entries, error }, passLinkedIds, rinnoviMap] = await Promise.all([
    query,
    loadPassLinkedEntryIds(supabase),
    loadRecentRinnoviForSync(supabase, todayISO, existingRinnovoIds, managerConsulenteId),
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

  // Filter rinnovi belonging to this profile using explicit assignment -> agenda fallback -> desk
  const profileRinnoviById = new Map<string, ReturnType<typeof rinnoviMap.get>>();
  for (const [rid, rin] of rinnoviMap.entries()) {
    if (rin.resolvedOwnerKey === targetProfile.key) {
      profileRinnoviById.set(rid, rin);
    }
  }

  let changed = false;
  const nowIso = new Date().toISOString();
  const existingBySourceId = new Map<string, WorkspaceTask>();
  const existingRinnovoBySourceId = new Map<string, WorkspaceTask>();
  for (const t of board.tasks) {
    if (t.sourceType === "agenda" && t.sourceId) {
      existingBySourceId.set(String(t.sourceId), t);
    } else if (t.sourceType === "rinnovo" && t.sourceId) {
      existingRinnovoBySourceId.set(String(t.sourceId), t);
    }
  }

  const updatedTasks: WorkspaceTask[] = [];

  // 1. Keep manual tasks + update/reconcile existing synced agenda & rinnovo tasks
  for (const task of board.tasks) {
    if (task.sourceType === "manual" || !task.sourceId) {
      updatedTasks.push(task);
      continue;
    }

    // --- RINNOVO SYNC RECONCILIATION ---
    if (task.sourceType === "rinnovo") {
      const rid = String(task.sourceId);
      const rin = rinnoviMap.get(rid);
      if (!rin) {
        updatedTasks.push(task);
        continue;
      }

      const belongsToMe = rin.resolvedOwnerKey === targetProfile.key;

      if (!belongsToMe) {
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
        continue;
      }

      const isClosedRinnovo =
        rin.escluso ||
        rin.esito === "RINNOVO" ||
        rin.esito === "INTEGRAZIONE" ||
        rin.esito === "NEGATIVO";
      const nextOutcome = rin.escluso
        ? "Rinnovo Escluso"
        : rin.esito === "IN ATTESA"
          ? "Rinnovo In Attesa"
          : rin.esito
            ? `Rinnovo: ${rin.esito}`
            : null;
      const nextNote = [
        rin.disciplina,
        rin.mese_riferimento ? `Campagna ${rin.mese_riferimento}` : null,
        rin.note,
      ]
        .filter(Boolean)
        .join(" • ");
      const nextDueDate = rin.data_risposta || task.dueDate || todayISO;
      const isExpiredWaiting = Boolean(nextDueDate && nextDueDate < todayISO);
      let nextCol: WorkspaceColumnId = task.columnId;
      if (isClosedRinnovo && task.columnId !== "done") {
        nextCol = "done";
      } else if (rin.esito === "IN ATTESA") {
        if (isExpiredWaiting && task.columnId === "waiting") {
          // Expired "In attesa risposta" -> escalates to "Da fare" in red so it gets acted on!
          nextCol = "todo";
        } else if (!isExpiredWaiting && task.columnId === "todo" && !task.userMovedColumn) {
          // Future response date -> returns cleanly to "In attesa risposta"
          nextCol = "waiting";
        } else if (!isExpiredWaiting && task.dueDate !== nextDueDate && task.columnId === "todo") {
          // Response date was rescheduled to today/future -> move back to "In attesa risposta"
          nextCol = "waiting";
        } else if (!task.userMovedColumn && task.columnId !== "waiting" && !isExpiredWaiting) {
          nextCol = "waiting";
        }
      }
      const nextCompletedDate =
        nextCol === "done" ? task.completedDate || todayISO : task.completedDate;

      const hasDiff =
        task.title !== rin.clientName ||
        task.clientName !== rin.clientName ||
        task.phone !== rin.phone ||
        task.dueDate !== nextDueDate ||
        task.agendaNote !== (nextNote || null) ||
        task.agendaOutcome !== nextOutcome ||
        task.rinnovoMonth !== rin.mese_riferimento ||
        task.columnId !== nextCol ||
        task.completedDate !== nextCompletedDate ||
        Boolean(task.agendaDetached);

      if (hasDiff) {
        changed = true;
        updatedTasks.push({
          ...task,
          title: rin.clientName,
          clientName: rin.clientName,
          phone: rin.phone,
          dueDate: nextDueDate,
          agendaNote: nextNote || null,
          agendaOutcome: nextOutcome,
          rinnovoMonth: rin.mese_riferimento,
          agendaDetached: false,
          columnId: nextCol,
          completedDate: nextCompletedDate,
          updatedAt: nowIso,
        });
      } else {
        updatedTasks.push(task);
      }
      continue;
    }

    // --- AGENDA SYNC RECONCILIATION ---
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
      const isPassedWithoutOutcome =
        !outcome.isClosed &&
        outcome.autoColumn === "todo" &&
        Boolean(
          nextDate &&
            (nextDate < todayISO || (nextDate === todayISO && nextTime && nextTime <= nowHHMM))
        );

      if (outcome.isClosed) {
        if (outcomeChanged || !task.userMovedColumn) {
          nextCol = "done";
        }
      } else if (outcome.autoColumn === "recall") {
        if (outcomeChanged || (!task.userMovedColumn && task.columnId !== "waiting")) {
          nextCol = "recall";
        }
      } else if (isPassedWithoutOutcome && task.columnId === "waiting") {
        // Appointment was parked in "In attesa" but passed with NO outcome -> escalate back to "Da fare" in red!
        nextCol = "todo";
      } else if (!task.userMovedColumn) {
        nextCol = "todo";
      }

      const nextCompletedDate =
        nextCol === "done"
          ? task.completedDate || (nextCol !== task.columnId ? todayISO : live.entry_date || todayISO)
          : null;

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
        task.completedDate !== nextCompletedDate ||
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
          completedDate: nextCompletedDate,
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
      completedDate: outcome.autoColumn === "done" ? live.entry_date || todayISO : null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }

  // 3. Insert brand-new Rinnovi "IN ATTESA" into column "waiting" (In attesa risposta)
  for (const [rid, rin] of profileRinnoviById.entries()) {
    if (!rin || rin.esito !== "IN ATTESA" || rin.escluso) continue;
    const dismissKey = `rin:${rid}`;
    if (existingRinnovoBySourceId.has(rid) || dismissedSet.has(dismissKey)) continue;

    const noteSummary = [
      rin.disciplina,
      rin.mese_riferimento ? `Campagna ${rin.mese_riferimento}` : null,
      rin.note,
    ]
      .filter(Boolean)
      .join(" • ");

    const initialDue = rin.data_risposta || todayISO;
    const isExpired = Boolean(initialDue && initialDue < todayISO);

    changed = true;
    updatedTasks.push({
      id: `rin_${rid}`,
      ownerKey: targetProfile.key,
      columnId: isExpired ? "todo" : "waiting",
      order: nextOrder++,
      sourceType: "rinnovo",
      sourceId: rid,
      title: rin.clientName,
      clientName: rin.clientName,
      phone: rin.phone,
      agendaSection: "APPUNTAMENTI RINNOVI E INTEGRAZIONI",
      rinnovoMonth: rin.mese_riferimento,
      dueDate: initialDue,
      dueTime: null,
      agendaNote: noteSummary || null,
      agendaOutcome: "Rinnovo In Attesa",
      agendaDetached: false,
      userMovedColumn: false,
      personalNotes: "",
      checklist: [],
      priority: "normal",
      assignedBy: null,
      tag: "Rinnovo",
      completedDate: null,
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
