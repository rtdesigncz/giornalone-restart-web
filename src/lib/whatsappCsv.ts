import { normalizeWhatsAppPhone, WhatsAppContactItem } from "./whatsappTemplates";

export const SAMPLE_CSV_FILENAME = "contatti_esempio.csv";
export const SAMPLE_CSV_CONTENT =
  "Nome;Cognome;Telefono;Abbonamento;Scadenza\n" +
  "Mario;Rossi;333 123 4567;Annuale Open;15/01/2027\n" +
  "Giulia;Bianchi;+39 392 987 6543;Semestrale;20/02/2027\n" +
  "Luca;Verdi;0039 347 555 8899;Mensile;30/12/2026\n" +
  "Anna;Neri;392 444 5566;Annuale;10/03/2027\n" +
  ";Senza Nome;0961 123456;Trimestrale;05/04/2027\n" +
  "Marco;Estero;+41 79 123 45 67;Annuale Open;01/05/2027\n" +
  "Mario;Duplicato;333-123-4567;Annuale Open;15/01/2027\n" +
  "Test;Invalido;12345;Mensile;01/01/2027\n";

const PHONE_HEADER_KEYWORDS = [
  "telefono",
  "cellulare",
  "whatsapp",
  "numero",
  "phone",
  "mobile",
  "tel",
  "cell",
  "recapito",
  "num",
];

const NAME_HEADER_KEYWORDS = [
  "nome",
  "name",
  "nominativo",
  "cliente",
  "contatto",
  "first_name",
  "firstname",
  "fullname",
  "full_name",
  "persona",
];

const INVISIBLE_RE = /[\u200b-\u200f\u202a-\u202e\ufeff\u00a0]/g;
const LOCAL_SENT_LOG_KEY = "giornalone_wa_browser_sent_phones_v1";

export function decodeCsvBuffer(buffer: ArrayBuffer): { text: string; encoding: string } {
  const bytes = new Uint8Array(buffer);
  const hasUtf8Bom =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;

  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const decoded = decoder.decode(bytes);
    return {
      text: hasUtf8Bom ? decoded.replace(/^\ufeff/, "") : decoded,
      encoding: hasUtf8Bom ? "utf-8-sig" : "utf-8",
    };
  } catch {
    try {
      const decoder = new TextDecoder("windows-1252");
      return { text: decoder.decode(bytes), encoding: "cp1252" };
    } catch {
      const decoder = new TextDecoder("iso-8859-1");
      return { text: decoder.decode(bytes), encoding: "latin-1" };
    }
  }
}

/** RFC 4180 compliant CSV parser supporting quoted fields & embedded newlines */
export function parseCsvMatrix(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      currentRow.push(field);
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      currentRow.push(field);
      if (currentRow.some((c) => c.trim().length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
      field = "";
    } else {
      field += ch;
    }
  }
  currentRow.push(field);
  if (currentRow.some((c) => c.trim().length > 0)) {
    rows.push(currentRow);
  }
  return rows;
}

export function detectDelimiter(text: string): string {
  const sampleLines = text
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .slice(0, 20);
  if (sampleLines.length === 0) return ",";

  const candidates = [",", ";", "\t"];
  let bestDelim = ",";
  let bestScore = -1;

  for (const delim of candidates) {
    const counts = sampleLines.map((line) => parseCsvMatrix(line, delim)[0]?.length || 1);
    const headerCols = counts[0] || 1;
    if (headerCols <= 1) continue;
    const matching = counts.filter((c) => c === headerCols).length;
    const consistency = matching / counts.length;
    const score = consistency * 100 + Math.min(headerCols, 20) * 1.5;
    if (score > bestScore) {
      bestScore = score;
      bestDelim = delim;
    }
  }

  return bestDelim;
}

function looksLikePhone(val: string): boolean {
  const cleaned = String(val || "").replace(INVISIBLE_RE, "").trim();
  if (!cleaned || cleaned.includes("@")) return false;
  if (/^\d{1,4}[/-]\d{1,2}[/-]\d{1,4}$/.test(cleaned)) return false;
  if (/^[€$£]?\s*\d+[.,]\d{2}\s*[€$£]?$/.test(cleaned)) return false;
  const stripped = cleaned.replace(/[\s\-.\(\)\/\+]/g, "");
  return /^\d{7,16}$/.test(stripped);
}

export function detectCsvColumns(
  columns: string[],
  rows: Record<string, string>[]
): { phoneCol: string; nameCol: string } {
  const normalized = columns.map((col) => ({ col, h: col.trim().toLowerCase() }));
  let phoneCol = "";
  let nameCol = "";

  for (const kw of PHONE_HEADER_KEYWORDS) {
    const exact = normalized.find((item) => item.h === kw);
    if (exact) {
      phoneCol = exact.col;
      break;
    }
  }
  if (!phoneCol) {
    for (const kw of PHONE_HEADER_KEYWORDS) {
      const partial = normalized.find((item) => item.h.includes(kw));
      if (partial) {
        phoneCol = partial.col;
        break;
      }
    }
  }
  if (!phoneCol && rows.length > 0) {
    const sample = rows.slice(0, 25);
    let bestCol = "";
    let bestRatio = 0;
    let bestHits = 0;
    for (const col of columns) {
      const nonEmpty = sample
        .map((r) => String(r[col] || "").trim())
        .filter(Boolean);
      if (nonEmpty.length === 0) continue;
      const hits = nonEmpty.filter(looksLikePhone).length;
      const ratio = hits / nonEmpty.length;
      if (hits > 0 && (ratio > bestRatio || (ratio === bestRatio && hits > bestHits))) {
        bestRatio = ratio;
        bestHits = hits;
        bestCol = col;
      }
    }
    if (bestCol && bestRatio >= 0.4) {
      phoneCol = bestCol;
    }
  }

  for (const kw of NAME_HEADER_KEYWORDS) {
    const exact = normalized.find((item) => item.col !== phoneCol && item.h === kw);
    if (exact) {
      nameCol = exact.col;
      break;
    }
  }
  if (!nameCol) {
    for (const kw of NAME_HEADER_KEYWORDS) {
      const partial = normalized.find((item) => item.col !== phoneCol && item.h.includes(kw));
      if (partial) {
        nameCol = partial.col;
        break;
      }
    }
  }

  return { phoneCol, nameCol };
}

export function parseCsvLocally(
  buffer: ArrayBuffer,
  filename: string
): {
  filename: string;
  delimiter: string;
  encoding: string;
  rowCount: number;
  columns: string[];
  rows: Record<string, string>[];
  phoneCol: string;
  nameCol: string;
} {
  const { text, encoding } = decodeCsvBuffer(buffer);
  const delimiter = detectDelimiter(text);
  const matrix = parseCsvMatrix(text, delimiter);
  if (matrix.length === 0) {
    return {
      filename,
      delimiter,
      encoding,
      rowCount: 0,
      columns: [],
      rows: [],
      phoneCol: "",
      nameCol: "",
    };
  }

  const seen: Record<string, number> = {};
  const columns = matrix[0].map((rawH, idx) => {
    const base = rawH.replace(INVISIBLE_RE, "").trim() || `Colonna_${idx + 1}`;
    if (seen[base]) {
      seen[base]++;
      return `${base}_${seen[base]}`;
    }
    seen[base] = 1;
    return base;
  });

  const rows: Record<string, string>[] = matrix.slice(1).map((rawRow) => {
    const obj: Record<string, string> = {};
    columns.forEach((col, idx) => {
      obj[col] = (rawRow[idx] || "").replace(INVISIBLE_RE, "").trim();
    });
    return obj;
  });

  const { phoneCol, nameCol } = detectCsvColumns(columns, rows);
  return {
    filename,
    delimiter,
    encoding,
    rowCount: rows.length,
    columns,
    rows,
    phoneCol,
    nameCol,
  };
}

export function evaluateCsvContactsLocally(
  rows: Record<string, string>[],
  phoneCol: string,
  nameCol: string,
  defaultPrefix: string,
  sentPhones: Set<string>,
  skipSent: boolean
): {
  contacts: WhatsAppContactItem[];
  counts: {
    total: number;
    valid: number;
    duplicate: number;
    invalid: number;
    already_sent: number;
  };
} {
  const seen = new Set<string>();
  const counts = {
    total: rows.length,
    valid: 0,
    duplicate: 0,
    invalid: 0,
    already_sent: 0,
  };

  const contacts: WhatsAppContactItem[] = rows.map((row, idx) => {
    const rawPhone = phoneCol ? String(row[phoneCol] || "").trim() : "";
    const nameVal = nameCol ? String(row[nameCol] || "").trim() : "";
    const { phone, error } = normalizeWhatsAppPhone(rawPhone, defaultPrefix);

    let status: WhatsAppContactItem["status"];
    let reason = "";
    let selected = false;

    if (!phone) {
      status = "invalid";
      reason = error || "Numero non valido";
      counts.invalid++;
    } else if (seen.has(phone)) {
      status = "duplicate";
      reason = "Duplicato nel CSV";
      counts.duplicate++;
    } else if (sentPhones.has(phone)) {
      seen.add(phone);
      status = "already_sent";
      reason = "Già inviato in precedenza";
      counts.already_sent++;
      selected = !skipSent;
    } else {
      seen.add(phone);
      status = "valid";
      counts.valid++;
      selected = true;
    }

    return {
      row_index: idx,
      raw_phone: rawPhone,
      phone: phone || "",
      name: nameVal,
      status,
      reason,
      selected,
      row,
    };
  });

  return { contacts, counts };
}

export function loadBrowserSentPhones(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(LOCAL_SENT_LOG_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

export function addBrowserSentPhones(phones: string[]): void {
  if (typeof window === "undefined" || phones.length === 0) return;
  try {
    const set = loadBrowserSentPhones();
    phones.forEach((p) => p && set.add(p));
    window.localStorage.setItem(LOCAL_SENT_LOG_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // Ignore
  }
}

export function clearBrowserSentPhones(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LOCAL_SENT_LOG_KEY);
  } catch {
    // Ignore
  }
}

export function triggerReportCsvDownload(
  results: Array<{
    timestamp?: string;
    name?: string;
    raw_phone?: string;
    phone?: string;
    status?: string;
    error?: string;
    message?: string;
  }>
): void {
  const esc = (v: unknown) => {
    const s = String(v ?? "");
    return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = "timestamp;name;raw_phone;phone;status;error;message";
  const lines = results.map((r) =>
    [r.timestamp, r.name, r.raw_phone, r.phone, r.status, r.error, r.message]
      .map(esc)
      .join(";")
  );
  const csv = "\ufeff" + [header, ...lines].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  a.href = url;
  a.download = `report_whatsapp_${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
