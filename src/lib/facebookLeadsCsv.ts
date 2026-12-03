import { detectDelimiter, parseCsvMatrix } from "./whatsappCsv";

export interface ParsedFacebookLead {
  rowIndex: number;
  nome: string;
  cognome: string;
  telefono: string; // clean Italian 10-digit or international digits
  telefonoKey: string; // normalized dedup key (last 10 digits or full digits)
  rawTelefono: string;
  email: string;
  dataCreazione: string | null; // YYYY-MM-DD
  rawDataCreazione: string;
  modulo: string;
  origine: string;
  canale: string;
  etichette: string;
  extraNotes: string;
  isCsvDuplicate: boolean;
  isExistingDuplicate: boolean;
  selected: boolean;
}

export interface FacebookCsvParseResult {
  filename: string;
  encoding: string;
  delimiter: string;
  totalRows: number;
  moduli: Array<{ name: string; count: number }>;
  leads: ParsedFacebookLead[];
}

/** Decode UTF-16LE/BE, UTF-8-BOM, UTF-8, or CP1252/Latin-1 (covers both Meta Business Suite & Ads Manager) */
export function decodeFacebookCsvBuffer(buffer: ArrayBuffer): { text: string; encoding: string } {
  const bytes = new Uint8Array(buffer);

  // Check UTF-16 LE / BE BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: new TextDecoder("utf-16le").decode(bytes.subarray(2)), encoding: "utf-16le" };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: new TextDecoder("utf-16be").decode(bytes.subarray(2)), encoding: "utf-16be" };
  }

  // Heuristic for UTF-16LE without BOM (null bytes in odd positions)
  if (bytes.length >= 20) {
    let nullCount = 0;
    for (let i = 1; i < Math.min(bytes.length, 100); i += 2) {
      if (bytes[i] === 0) nullCount++;
    }
    if (nullCount > 20) {
      return { text: new TextDecoder("utf-16le").decode(bytes), encoding: "utf-16le" };
    }
  }

  const hasUtf8Bom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  try {
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return {
      text: hasUtf8Bom ? decoded.replace(/^\ufeff/, "") : decoded,
      encoding: hasUtf8Bom ? "utf-8-sig" : "utf-8",
    };
  } catch {
    return { text: new TextDecoder("windows-1252").decode(bytes), encoding: "cp1252" };
  }
}

/** Clean Facebook phone: strips 'p:', spaces, dashes, and Italian +39/0039 prefix for Giornalone storage */
export function cleanFacebookPhone(raw?: string | null): { telefono: string; key: string } {
  if (!raw) return { telefono: "", key: "" };
  let s = String(raw).trim();
  if (!s) return { telefono: "", key: "" };

  // Meta Lead Ads often prefixes phone numbers with "p:"
  s = s.replace(/^p\s*:/i, "").trim();

  const hasPlus = s.startsWith("+");
  const has00 = s.startsWith("00");
  const digits = s.replace(/\D/g, "");
  if (!digits) return { telefono: "", key: "" };

  let stored = digits;
  if (hasPlus) {
    if (digits.startsWith("39") && digits.length >= 11 && digits.length <= 13) {
      stored = digits.slice(2);
    } else {
      stored = "+" + digits;
    }
  } else if (has00) {
    const no00 = digits.slice(2);
    if (no00.startsWith("39") && no00.length >= 11 && no00.length <= 13) {
      stored = no00.slice(2);
    } else {
      stored = "+" + no00;
    }
  } else if (digits.startsWith("39") && digits.length >= 12) {
    stored = digits.slice(2);
  }

  const cleanDigits = stored.replace(/\D/g, "");
  const key = cleanDigits.length >= 9 ? cleanDigits.slice(-10) : cleanDigits;
  return { telefono: stored, key };
}

export function normalizePhoneKey(raw?: string | null): string {
  return cleanFacebookPhone(raw).key;
}

/** Split full name ("Tonino Garito", "Daniela De Fazio", "Elena") into uppercase NOME and COGNOME */
export function splitFullName(fullName?: string | null): { nome: string; cognome: string } {
  const cleaned = String(fullName || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return { nome: "", cognome: "" };

  const parts = cleaned.split(" ");
  if (parts.length === 1) {
    return { nome: parts[0].toUpperCase(), cognome: "" };
  }
  return {
    nome: parts[0].toUpperCase(),
    cognome: parts.slice(1).join(" ").toUpperCase(),
  };
}

/**
 * Parse Facebook creation date into YYYY-MM-DD.
 * Detects Meta Business Suite US format `MM/DD/YYYY 11:19pm`, ISO `YYYY-MM-DD...`, and IT `DD/MM/YYYY`.
 */
export function parseFacebookDate(raw: string, preferMDY: boolean): string | null {
  const s = String(raw || "").trim();
  if (!s) return null;

  // ISO format: 2026-12-02 or 2026-12-02T15:24:10+01:00
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  }

  // Slash or dash date with optional time/am/pm: e.g. "12/02/2026 11:19pm" or "30/11/2026"
  const m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})(?:\s+.*?(am|pm))?/i);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    const hasAmPm = Boolean(m[4]);

    let month: number;
    let day: number;

    if (b > 12 && a <= 12) {
      // Unambiguously MM/DD/YYYY (e.g. 11/30/2026)
      month = a;
      day = b;
    } else if (a > 12 && b <= 12) {
      // Unambiguously DD/MM/YYYY (e.g. 30/11/2026)
      day = a;
      month = b;
    } else if (hasAmPm || preferMDY) {
      // Meta Business Suite uses MM/DD/YYYY whenever am/pm is present
      month = a;
      day = b;
    } else {
      // Default IT DD/MM/YYYY
      day = a;
      month = b;
    }

    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }

  return null;
}

function findColumn(headers: string[], candidates: string[]): string | null {
  const norm = headers.map((h) => ({ raw: h, key: h.trim().toLowerCase() }));
  for (const c of candidates) {
    const exact = norm.find((h) => h.key === c);
    if (exact) return exact.raw;
  }
  for (const c of candidates) {
    const partial = norm.find((h) => h.key.includes(c));
    if (partial) return partial.raw;
  }
  return null;
}

export function parseFacebookLeadsCsv(
  buffer: ArrayBuffer,
  filename: string,
  existingPhoneKeys: Set<string> = new Set()
): FacebookCsvParseResult {
  const { text, encoding } = decodeFacebookCsvBuffer(buffer);
  const delimiter = detectDelimiter(text);
  const matrix = parseCsvMatrix(text, delimiter);

  if (matrix.length < 2) {
    return {
      filename,
      encoding,
      delimiter,
      totalRows: 0,
      moduli: [],
      leads: [],
    };
  }

  const headers = matrix[0].map((h) => h.replace(/^\ufeff/, "").trim());
  const dataRows = matrix.slice(1).map((arr) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => {
      obj[h] = (arr[i] || "").trim();
    });
    return obj;
  });

  // Detect Meta Business Suite / Ads Manager columns
  const colDate = findColumn(headers, ["data creazione", "created_time", "data", "date"]);
  const colFullName = findColumn(headers, ["full_name", "nome completo", "nominativo", "nome", "name"]);
  const colFirstName = findColumn(headers, ["first_name", "nome proprio"]);
  const colLastName = findColumn(headers, ["last_name", "cognome", "surname"]);
  const colPhone = findColumn(headers, ["telefono", "phone_number", "phone", "cellulare", "mobile"]);
  const colPhone2 = findColumn(headers, ["numero di telefono secondario", "secondary_phone"]);
  const colWhatsapp = findColumn(headers, ["numero whatsapp", "whatsapp"]);
  const colEmail = findColumn(headers, ["indirizzo e-mail", "email", "e-mail"]);
  const colModulo = findColumn(headers, ["modulo", "form_name", "campaign_name", "campagna", "ad_name"]);
  const colOrigine = findColumn(headers, ["origine", "source", "platform"]);
  const colCanale = findColumn(headers, ["canale", "channel"]);
  const colEtichette = findColumn(headers, ["etichette", "labels", "tags"]);

  // Detect whether the whole date column uses US MM/DD/YYYY (like Meta Business Suite)
  let preferMDY = false;
  if (colDate) {
    for (const r of dataRows) {
      const v = r[colDate] || "";
      if (/\b(am|pm)\b/i.test(v)) {
        preferMDY = true;
        break;
      }
      const m = v.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
      if (m && Number(m[2]) > 12) {
        preferMDY = true;
        break;
      }
    }
  }

  const knownCols = new Set(
    [
      colDate,
      colFullName,
      colFirstName,
      colLastName,
      colPhone,
      colPhone2,
      colWhatsapp,
      colEmail,
      colModulo,
      colOrigine,
      colCanale,
      colEtichette,
      findColumn(headers, ["fase", "stage"]),
      findColumn(headers, ["proprietario", "owner"]),
      findColumn(headers, ["id", "ad_id", "adset_id", "campaign_id", "form_id", "is_organic"]),
    ].filter(Boolean) as string[]
  );

  const seenInCsv = new Set<string>();
  const moduloCountMap = new Map<string, number>();

  const leads: ParsedFacebookLead[] = dataRows.map((row, idx) => {
    // Name extraction
    let nome = "";
    let cognome = "";
    if (colFirstName && colLastName && (row[colFirstName] || row[colLastName])) {
      nome = (row[colFirstName] || "").trim().toUpperCase();
      cognome = (row[colLastName] || "").trim().toUpperCase();
    } else if (colFullName && colLastName && colFullName !== colLastName && row[colLastName]) {
      nome = (row[colFullName] || "").trim().toUpperCase();
      cognome = (row[colLastName] || "").trim().toUpperCase();
    } else if (colFullName) {
      const split = splitFullName(row[colFullName]);
      nome = split.nome;
      cognome = split.cognome;
    }

    // Phone extraction with fallback to WhatsApp and Secondary Phone
    const rawTelefono =
      (colPhone && row[colPhone]) ||
      (colWhatsapp && row[colWhatsapp]) ||
      (colPhone2 && row[colPhone2]) ||
      "";
    const { telefono, key: telefonoKey } = cleanFacebookPhone(rawTelefono);

    const rawDataCreazione = colDate ? row[colDate] || "" : "";
    const dataCreazione = parseFacebookDate(rawDataCreazione, preferMDY);
    const email = colEmail ? (row[colEmail] || "").trim() : "";
    const modulo = colModulo ? (row[colModulo] || "").trim() : "";
    const origine = colOrigine ? (row[colOrigine] || "").trim() : "";
    const canale = colCanale ? (row[colCanale] || "").trim() : "";
    const etichette = colEtichette ? (row[colEtichette] || "").trim() : "";

    // Collect any custom Facebook form question columns into extraNotes
    const extraParts: string[] = [];
    for (const h of headers) {
      if (knownCols.has(h)) continue;
      const val = (row[h] || "").trim();
      if (val) extraParts.push(`${h}: ${val}`);
    }
    if (etichette) extraParts.push(`Etichette: ${etichette}`);

    const isExistingDuplicate = Boolean(telefonoKey && existingPhoneKeys.has(telefonoKey));
    const isCsvDuplicate = Boolean(telefonoKey && !isExistingDuplicate && seenInCsv.has(telefonoKey));
    if (telefonoKey) seenInCsv.add(telefonoKey);

    if (modulo) {
      moduloCountMap.set(modulo, (moduloCountMap.get(modulo) || 0) + 1);
    }

    const hasIdentity = Boolean(nome || cognome || telefono);
    const selected = hasIdentity && !isExistingDuplicate && !isCsvDuplicate;

    return {
      rowIndex: idx,
      nome,
      cognome,
      telefono,
      telefonoKey,
      rawTelefono,
      email,
      dataCreazione,
      rawDataCreazione,
      modulo,
      origine,
      canale,
      etichette,
      extraNotes: extraParts.join(" | "),
      isCsvDuplicate,
      isExistingDuplicate,
      selected,
    };
  });

  const moduli = Array.from(moduloCountMap.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  return {
    filename,
    encoding,
    delimiter,
    totalRows: leads.length,
    moduli,
    leads,
  };
}
