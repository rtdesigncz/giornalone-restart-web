import { supabase } from "./supabaseClient";

export type WhatsAppSourceType = "csv" | "appointments" | "medical" | "pass";

export interface WhatsAppContactItem {
  row_index: number;
  source_id?: string;
  raw_phone: string;
  phone: string;
  name: string;
  subtitle?: string;
  status: "valid" | "duplicate" | "invalid" | "already_sent";
  reason: string;
  selected: boolean;
  row: Record<string, string>;
}

const TEMPLATES_STORAGE_KEY = "giornalone_whatsapp_templates_v1";

export const DEFAULT_TEMPLATES: Record<Exclude<WhatsAppSourceType, "csv">, string> = {
  appointments:
    "Ciao {nome}, ti ricordiamo l'appuntamento del {data} alle {ora} con {consulente}. Ti aspettiamo!",
  medical: `Ciao {nome},
ti ricordiamo che in data {data} alle ore {ora}, ti aspettiamo in palestra per il rilascio del certificato medico.
Il prezzo sarà di €{prezzo} pagabili in contanti al desk.

Ti aspettiamo!`,
  pass: `Ciao {nome},
Ti scriviamo da Restart Fitness Club!

Qualche giorno fa ti abbiamo affidato un pass da donare a qualcuno a cui vuoi bene… un piccolo gesto che può diventare il primo passo verso più movimento, più energia, più benessere.

Crediamo davvero che muoversi cambi la vita: rende la mente più leggera, il corpo più vivo e le giornate un po’ più nostre. Per questo ci chiedevamo se, nel frattempo, hai pensato a qualcuno a cui potrebbe far bene questo invito.
Se la risposta è sì, puoi lasciarci il suo contatto, ci farebbe piacere farci una chiacchierata, capire come sta e mettere a disposizione il nostro aiuto, un passo alla volta, a ritrovare il piacere di muoversi e prendersi cura di sé.

Che ne pensi? Facci sapere, grazie di cuore!`,
};

export const SOURCE_PLACEHOLDERS: Record<Exclude<WhatsAppSourceType, "csv">, string[]> = {
  appointments: ["nome", "cognome", "data", "ora", "consulente", "sezione"],
  medical: ["nome", "cognome", "data", "ora", "prezzo"],
  pass: ["nome", "cognome", "data_consegna"],
};

/**
 * Resolve base URL for the local Python Playwright service:
 * - On localhost/127.0.0.1: use same-origin Next.js proxy `/api/whatsapp`
 * - On Vercel/production HTTPS: call the user's local loopback service `http://127.0.0.1:5055/api` directly
 */
export function getWhatsAppServiceBase(): string {
  if (typeof window === "undefined") return "/api/whatsapp";
  const host = window.location.hostname;
  if (host === "localhost" || host === "127.0.0.1") {
    return "/api/whatsapp";
  }
  return "http://127.0.0.1:5055/api";
}

export function loadSavedTemplate(type: Exclude<WhatsAppSourceType, "csv">): string {
  if (typeof window === "undefined") return DEFAULT_TEMPLATES[type];
  try {
    const raw = window.localStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return DEFAULT_TEMPLATES[type];
    const parsed = JSON.parse(raw);
    if (typeof parsed?.[type] === "string" && parsed[type].trim()) {
      return parsed[type];
    }
  } catch {
    // Ignore storage parse error
  }
  return DEFAULT_TEMPLATES[type];
}

export function saveTemplate(type: Exclude<WhatsAppSourceType, "csv">, value: string): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(TEMPLATES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    parsed[type] = value;
    window.localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(parsed));
  } catch {
    // Ignore storage error
  }
}

export function resetTemplate(type: Exclude<WhatsAppSourceType, "csv">): string {
  const def = DEFAULT_TEMPLATES[type];
  saveTemplate(type, def);
  return def;
}

/**
 * Normalize phone number to WhatsApp Web digits-only international format (no '+' or '00').
 * Mirrors Python whatsapp_service/core.py normalize_phone().
 */
export function normalizeWhatsAppPhone(
  raw?: string | null,
  defaultPrefix = "39"
): { phone: string | null; error: string | null } {
  if (!raw) return { phone: null, error: "Numero vuoto" };
  const s = String(raw)
    .replace(/[\u200b-\u200f\u202a-\u202e\ufeff\u00a0]/g, "")
    .trim();
  if (!s) return { phone: null, error: "Numero vuoto" };
  if (s.includes("@")) return { phone: null, error: "Formato non valido" };

  const strippedNoSep = s.replace(/[\s\-.\(\)\/]/g, "");
  if (/[A-Za-z]/.test(strippedNoSep)) {
    return { phone: null, error: "Contiene caratteri non numerici" };
  }

  const cleanPrefix = String(defaultPrefix || "").replace(/\D/g, "");
  const hasPlus = strippedNoSep.startsWith("+");
  const hasDoubleZero = strippedNoSep.startsWith("00");
  const digits = strippedNoSep.replace(/\D/g, "");
  if (!digits) return { phone: null, error: "Numero vuoto" };

  let normalized = "";
  if (hasPlus) {
    normalized = digits.startsWith("00") ? digits.slice(2) : digits;
  } else if (hasDoubleZero) {
    normalized = digits.slice(2);
  } else {
    if (digits.length < 6) {
      return { phone: null, error: "Troppo corto (< 7 cifre)" };
    }
    if (cleanPrefix === "39") {
      if (digits.length <= 10 || digits.startsWith("0")) {
        normalized = "39" + digits;
      } else if (digits.startsWith("39")) {
        normalized = digits;
      } else {
        normalized = "39" + digits;
      }
    } else if (cleanPrefix) {
      normalized =
        digits.startsWith(cleanPrefix) && digits.length > 10
          ? digits
          : cleanPrefix + digits;
    } else {
      normalized = digits;
    }
  }

  if (normalized.length < 7) return { phone: null, error: "Troppo corto (< 7 cifre)" };
  if (normalized.length > 15) return { phone: null, error: "Troppo lungo (> 15 cifre)" };
  return { phone: normalized, error: null };
}

/**
 * Render template with case-insensitive {nome} and {colonna} placeholders and empty-value cleanup.
 * Mirrors Python whatsapp_service/core.py render_message().
 */
export function renderWhatsAppTemplate(
  template: string,
  row: Record<string, string> | undefined,
  nameCol = "nome",
  replacePlaceholders = true
): string {
  if (!template) return "";
  if (!replacePlaceholders) return template;

  const rowDict = row || {};
  const lowerMap: Record<string, string> = {};
  for (const [k, v] of Object.entries(rowDict)) {
    lowerMap[k.trim().toLowerCase()] = (v ?? "").trim();
  }

  let mappedName = "";
  if (nameCol && nameCol in rowDict) {
    mappedName = (rowDict[nameCol] ?? "").trim();
  } else if (nameCol && nameCol.trim().toLowerCase() in lowerMap) {
    mappedName = lowerMap[nameCol.trim().toLowerCase()];
  } else {
    mappedName = lowerMap["nome"] || "";
  }

  let replacedAnyEmpty = false;
  let rendered = template.replace(/\{([^{}]+)\}/g, (full, rawKey) => {
    const key = String(rawKey).trim().toLowerCase();
    if (key === "nome") {
      if (!mappedName) replacedAnyEmpty = true;
      return mappedName;
    }
    if (key in lowerMap) {
      const val = lowerMap[key];
      if (!val) replacedAnyEmpty = true;
      return val;
    }
    return full;
  });

  if (replacedAnyEmpty) {
    rendered = rendered
      .split("\n")
      .map((line) =>
        line
          .replace(/[ \t]{2,}/g, " ")
          .replace(/[ \t]+([,.;:!?])/g, "$1")
          .replace(/^[ \t]+|[ \t]+$/g, "")
      )
      .join("\n");
  }

  return rendered;
}

export function formatItalianDayMonth(dateIso?: string | null): string {
  if (!dateIso) return "";
  const clean = dateIso.slice(0, 10);
  const parts = clean.split("-");
  if (parts.length !== 3) return clean;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return clean;
  return d.toLocaleDateString("it-IT", { day: "numeric", month: "long" });
}

export function toTitleCaseFirst(raw?: string | null): string {
  const s = (raw || "").trim();
  if (!s) return "";
  return s
    .toLowerCase()
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
    .join(" ");
}

/**
 * Mark a specific Supabase record as WhatsApp-sent ONLY after confirmed SENT.
 */
export async function markSourceRecordSent(
  sourceType: WhatsAppSourceType,
  sourceId: string,
  timestamp?: string
): Promise<boolean> {
  if (!sourceId || sourceType === "csv") return false;

  try {
    const res = await fetch("/api/whatsapp-mark-sent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source_type: sourceType,
        source_id: sourceId,
        timestamp: timestamp || new Date().toISOString(),
      }),
    });
    if (res.ok) return true;
  } catch (err) {
    console.error("markSourceRecordSent API failed, trying fallback:", err);
  }

  try {
    if (sourceType === "appointments") {
      const { error } = await supabase
        .from("entries")
        .update({ whatsapp_sent: true })
        .eq("id", sourceId);
      return !error;
    }

    if (sourceType === "medical") {
      const { error } = await supabase
        .from("medical_appointments")
        .update({ whatsapp_sent: true })
        .eq("id", sourceId);
      return !error;
    }

    if (sourceType === "pass") {
      const res = await fetch(`/api/pass/items?id=${encodeURIComponent(sourceId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ whatsapp_sent_date: timestamp || new Date().toISOString() }),
      });
      return res.ok;
    }
  } catch (err) {
    console.error("markSourceRecordSent fallback failed:", err);
  }
  return false;
}

export async function markSourceRecordsBatchSent(
  items: Array<{ source_type: string; source_id: string; timestamp?: string }>
): Promise<number> {
  if (!items || items.length === 0) return 0;
  try {
    const res = await fetch("/api/whatsapp-mark-sent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items }),
    });
    if (!res.ok) return 0;
    const data = await res.json();
    return Number(data.updated || 0);
  } catch {
    return 0;
  }
}
