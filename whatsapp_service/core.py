"""Core logic for CSV parsing, phone normalization, message rendering, and send log management."""

from __future__ import annotations

import csv
import io
import os
import re
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

SAMPLE_CSV_FILENAME = "contatti_esempio.csv"
SAMPLE_CSV_CONTENT = (
    "Nome;Cognome;Telefono;Abbonamento;Scadenza\n"
    "Mario;Rossi;333 123 4567;Annuale Open;15/01/2027\n"
    "Giulia;Bianchi;+39 392 987 6543;Semestrale;20/02/2027\n"
    "Luca;Verdi;0039 347 555 8899;Mensile;30/12/2026\n"
    "Anna;Neri;392 444 5566;Annuale;10/03/2027\n"
    ";Senza Nome;0961 123456;Trimestrale;05/04/2027\n"
    "Marco;Estero;+41 79 123 45 67;Annuale Open;01/05/2027\n"
    "Mario;Duplicato;333-123-4567;Annuale Open;15/01/2027\n"
    "Test;Invalido;12345;Mensile;01/01/2027\n"
)

PHONE_HEADER_KEYWORDS = [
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
]

NAME_HEADER_KEYWORDS = [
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
]

INVISIBLE_CHARS_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\ufeff\u00a0]")
PLACEHOLDER_RE = re.compile(r"\{([^{}]+)\}")

LOG_HEADERS = ["timestamp", "phone", "raw_phone", "name", "status", "message", "error"]
_LOG_LOCK = threading.Lock()


def decode_csv_bytes(raw_bytes: bytes) -> Tuple[str, str]:
    """Decode raw CSV bytes trying utf-8-sig, utf-8, cp1252, and latin-1."""
    for encoding in ("utf-8-sig", "utf-8", "cp1252", "latin-1"):
        try:
            text = raw_bytes.decode(encoding)
            return text, encoding
        except UnicodeDecodeError:
            continue
    return raw_bytes.decode("latin-1", errors="replace"), "latin-1"


def detect_delimiter(text: str) -> str:
    """Detect CSV delimiter among ',', ';', and '\\t'."""
    sample_lines = [line for line in text.splitlines() if line.strip()][:20]
    if not sample_lines:
        return ","

    sample_text = "\n".join(sample_lines)
    candidates = [",", ";", "\t"]

    # Try csv.Sniffer first on valid multi-line text, then validate consistency across lines
    best_delim = ","
    best_score = -1.0

    for delim in candidates:
        counts = []
        for line in sample_lines:
            try:
                parsed = next(csv.reader([line], delimiter=delim))
                counts.append(len(parsed))
            except csv.Error:
                counts.append(1)

        if not counts or max(counts) <= 1:
            continue

        header_cols = counts[0]
        if header_cols <= 1:
            continue

        # Reward consistent column counts matching header across rows
        matching = sum(1 for c in counts if c == header_cols)
        consistency = matching / len(counts)
        score = consistency * 100.0 + min(header_cols, 20) * 1.5

        if score > best_score:
            best_score = score
            best_delim = delim

    if best_score > 0:
        return best_delim

    try:
        dialect = csv.Sniffer().sniff(sample_text, delimiters=",;\t")
        if dialect.delimiter in candidates:
            return dialect.delimiter
    except csv.Error:
        pass

    return ","


def _looks_like_phone_value(value: str) -> bool:
    """Heuristic check for whether a single cell looks like a phone number."""
    if not value:
        return False
    cleaned = INVISIBLE_CHARS_RE.sub("", str(value)).strip()
    if not cleaned or "@" in cleaned:
        return False
    # Reject dates like 15/01/2027 or 2026-12-01
    if re.fullmatch(r"\d{1,4}[/-]\d{1,2}[/-]\d{1,4}", cleaned):
        return False
    # Reject prices/decimals like 120,00 or 99.99
    if re.fullmatch(r"[€$£]?\s*\d+[.,]\d{2}\s*[€$£]?", cleaned):
        return False

    # Strip standard phone punctuation
    stripped = re.sub(r"[\s\-\.\(\)\/\+]", "", cleaned)
    if not stripped.isdigit():
        return False
    return 7 <= len(stripped) <= 16


def detect_columns(
    columns: List[str], rows: List[Dict[str, str]]
) -> Tuple[Optional[str], Optional[str]]:
    """Auto-detect phone column (header first, content fallback on first 25 rows) and optional name column."""
    phone_col: Optional[str] = None
    name_col: Optional[str] = None

    normalized_headers = [(col, col.strip().lower()) for col in columns]

    # 1. Phone column by header keywords (in priority order)
    for kw in PHONE_HEADER_KEYWORDS:
        for col, h in normalized_headers:
            if h == kw:
                phone_col = col
                break
        if phone_col:
            break

    if not phone_col:
        for kw in PHONE_HEADER_KEYWORDS:
            for col, h in normalized_headers:
                if kw in h:
                    phone_col = col
                    break
            if phone_col:
                break

    # 2. Fallback: analyze first 25 rows for phone-like numeric values
    if not phone_col and rows:
        sample_rows = rows[:25]
        best_col = None
        best_hits = 0
        best_ratio = 0.0
        for col in columns:
            non_empty = [str(r.get(col, "")).strip() for r in sample_rows if str(r.get(col, "")).strip()]
            if not non_empty:
                continue
            hits = sum(1 for v in non_empty if _looks_like_phone_value(v))
            ratio = hits / len(non_empty)
            if hits > 0 and (ratio > best_ratio or (ratio == best_ratio and hits > best_hits)):
                best_ratio = ratio
                best_hits = hits
                best_col = col
        if best_col and best_ratio >= 0.4:
            phone_col = best_col

    # 3. Name column by header keywords (excluding the chosen phone column)
    for kw in NAME_HEADER_KEYWORDS:
        for col, h in normalized_headers:
            if col == phone_col:
                continue
            if h == kw:
                name_col = col
                break
        if name_col:
            break

    if not name_col:
        for kw in NAME_HEADER_KEYWORDS:
            for col, h in normalized_headers:
                if col == phone_col:
                    continue
                if kw in h:
                    name_col = col
                    break
            if name_col:
                break

    return phone_col, name_col


def parse_csv_bytes(raw_bytes: bytes) -> Dict[str, Any]:
    """Parse raw CSV bytes into columns, rows, detected delimiter, encoding, and auto-detected columns."""
    text, encoding = decode_csv_bytes(raw_bytes)
    delimiter = detect_delimiter(text)

    reader = csv.reader(io.StringIO(text), delimiter=delimiter)
    raw_rows = [row for row in reader if any(cell.strip() for cell in row)]

    if not raw_rows:
        return {
            "columns": [],
            "rows": [],
            "delimiter": delimiter,
            "encoding": encoding,
            "phone_col": None,
            "name_col": None,
            "row_count": 0,
        }

    # Deduplicate/clean column headers
    seen_headers: Dict[str, int] = {}
    columns: List[str] = []
    for idx, raw_h in enumerate(raw_rows[0]):
        h = INVISIBLE_CHARS_RE.sub("", raw_h).strip() or f"Colonna_{idx + 1}"
        if h in seen_headers:
            seen_headers[h] += 1
            h = f"{h}_{seen_headers[h]}"
        else:
            seen_headers[h] = 1
        columns.append(h)

    rows: List[Dict[str, str]] = []
    for raw_r in raw_rows[1:]:
        row_dict: Dict[str, str] = {}
        for idx, col in enumerate(columns):
            val = raw_r[idx] if idx < len(raw_r) else ""
            row_dict[col] = INVISIBLE_CHARS_RE.sub("", val).strip()
        rows.append(row_dict)

    phone_col, name_col = detect_columns(columns, rows)

    return {
        "columns": columns,
        "rows": rows,
        "delimiter": delimiter,
        "encoding": encoding,
        "phone_col": phone_col,
        "name_col": name_col,
        "row_count": len(rows),
    }


def normalize_phone(raw: Any, default_prefix: str = "39") -> Tuple[Optional[str], Optional[str]]:
    """
    Normalize a raw phone number into WhatsApp Web digits-only international format (no '+' or '00').

    Returns (normalized_digits, error_reason). If valid, error_reason is None.
    Rules:
    - If starts with '+' or '00', preserve the specified international prefix.
    - With default prefix '39' (Italy): Italian 10-digit mobile numbers can start with
      390/391/392/393 and Italian landlines start with '0', so if len <= 10 or starts with '0',
      always prepend '39'.
    - Reject numbers with < 7 or > 15 digits (or invalid non-phone text / too few raw digits).
    """
    if raw is None:
        return None, "Numero vuoto"

    s = INVISIBLE_CHARS_RE.sub("", str(raw)).strip()
    if not s:
        return None, "Numero vuoto"

    if "@" in s:
        return None, "Formato non valido"

    # Remove common formatting punctuation; reject if letters remain
    stripped_no_sep = re.sub(r"[\s\-\.\(\)\/]", "", s)
    if re.search(r"[A-Za-z]", stripped_no_sep):
        return None, "Contiene caratteri non numerici"

    clean_prefix = re.sub(r"\D", "", str(default_prefix or ""))

    has_plus = stripped_no_sep.startswith("+")
    has_double_zero = stripped_no_sep.startswith("00")

    digits = re.sub(r"\D", "", stripped_no_sep)
    if not digits:
        return None, "Numero vuoto"

    if has_plus:
        normalized = digits
        # Handle accidental '+0039...'
        if normalized.startswith("00"):
            normalized = normalized[2:]
    elif has_double_zero:
        normalized = digits[2:]
    else:
        # No explicit international prefix
        if len(digits) < 6:
            return None, "Troppo corto (< 7 cifre)"

        if clean_prefix == "39":
            # Italian mobile numbers (10 digits) can start with 390/391/392/393;
            # Italian landlines start with 0. In both cases prepend '39'.
            if len(digits) <= 10 or digits.startswith("0"):
                normalized = "39" + digits
            elif digits.startswith("39"):
                normalized = digits
            else:
                normalized = "39" + digits
        elif clean_prefix:
            if digits.startswith(clean_prefix) and len(digits) > 10:
                normalized = digits
            else:
                normalized = clean_prefix + digits
        else:
            normalized = digits

    if len(normalized) < 7:
        return None, "Troppo corto (< 7 cifre)"
    if len(normalized) > 15:
        return None, "Troppo lungo (> 15 cifre)"

    return normalized, None


def evaluate_contacts(
    rows: List[Dict[str, str]],
    phone_col: Optional[str],
    name_col: Optional[str],
    default_prefix: str = "39",
    sent_phones: Optional[Set[str]] = None,
    skip_sent: bool = True,
) -> Dict[str, Any]:
    """
    Evaluate all CSV rows into structured contact entries with status:
    - 'valid'
    - 'duplicate'
    - 'invalid'
    - 'already_sent'
    """
    sent_set = sent_phones or set()
    seen_phones: Set[str] = set()
    contacts: List[Dict[str, Any]] = []

    counts = {
        "total": len(rows),
        "valid": 0,
        "duplicate": 0,
        "invalid": 0,
        "already_sent": 0,
    }

    for idx, row in enumerate(rows):
        raw_phone = str(row.get(phone_col, "")).strip() if phone_col else ""
        name_val = str(row.get(name_col, "")).strip() if name_col else ""
        normalized, err = normalize_phone(raw_phone, default_prefix=default_prefix)

        if not normalized:
            status = "invalid"
            reason = err or "Numero non valido"
            counts["invalid"] += 1
            selected = False
        elif normalized in seen_phones:
            status = "duplicate"
            reason = "Duplicato nel CSV"
            counts["duplicate"] += 1
            selected = False
        elif normalized in sent_set:
            seen_phones.add(normalized)
            status = "already_sent"
            reason = "Già inviato in precedenza"
            counts["already_sent"] += 1
            selected = not skip_sent
        else:
            seen_phones.add(normalized)
            status = "valid"
            reason = ""
            counts["valid"] += 1
            selected = True

        contacts.append(
            {
                "row_index": idx,
                "raw_phone": raw_phone,
                "phone": normalized or "",
                "name": name_val,
                "status": status,
                "reason": reason,
                "selected": selected,
                "row": row,
            }
        )

    return {
        "contacts": contacts,
        "counts": counts,
    }


def render_message(
    template: str,
    row: Optional[Dict[str, Any]],
    name_col: Optional[str] = None,
    replace_placeholders: bool = True,
) -> str:
    """
    Render a WhatsApp message template for a single contact row.
    - When replace_placeholders is False: return template verbatim.
    - When replace_placeholders is True:
      - Replace {nome} (case-insensitive) with the mapped name_col value (or fallback 'nome' column).
      - Replace any other {column_name} (case-insensitive) from the CSV row.
      - Clean up extra spaces and spaces before punctuation when a placeholder resolves to empty.
    """
    if not template:
        return ""
    if not replace_placeholders:
        return template

    row_dict = row or {}
    lower_map: Dict[str, str] = {
        str(k).strip().lower(): str(v).strip() if v is not None else ""
        for k, v in row_dict.items()
    }

    if name_col and name_col in row_dict:
        mapped_name = str(row_dict.get(name_col) or "").strip()
    elif name_col and name_col.strip().lower() in lower_map:
        mapped_name = lower_map[name_col.strip().lower()]
    else:
        mapped_name = lower_map.get("nome", "")

    replaced_any_empty = False

    def _replace(match: re.Match[str]) -> str:
        nonlocal replaced_any_empty
        key = match.group(1).strip().lower()
        if key == "nome":
            val = mapped_name
            if not val:
                replaced_any_empty = True
            return val
        if key in lower_map:
            val = lower_map[key]
            if not val:
                replaced_any_empty = True
            return val
        # Unknown placeholder: leave intact so users don't silently lose literal braces
        return match.group(0)

    rendered = PLACEHOLDER_RE.sub(_replace, template)

    if replaced_any_empty:
        # Clean each line independently to preserve intentional line breaks
        cleaned_lines: List[str] = []
        for line in rendered.splitlines():
            # Collapse multiple horizontal spaces/tabs
            line = re.sub(r"[ \t]{2,}", " ", line)
            # Remove space before punctuation like "Ciao , come stai" -> "Ciao, come stai"
            line = re.sub(r"[ \t]+([,.;:!?])", r"\1", line)
            # Clean leading/trailing horizontal whitespace
            line = line.strip(" \t")
            cleaned_lines.append(line)
        rendered = "\n".join(cleaned_lines)

    return rendered


def get_default_log_path() -> Path:
    env_path = os.environ.get("WHATSAPP_LOG_PATH")
    if env_path:
        return Path(env_path)
    return Path(__file__).resolve().parent / "data" / "invii_log.csv"


def load_sent_phones(log_path: Optional[Path] = None) -> Set[str]:
    """Load set of normalized phone numbers already successfully sent from invii_log.csv."""
    path = log_path or get_default_log_path()
    sent: Set[str] = set()
    with _LOG_LOCK:
        if not path.exists():
            return sent
        try:
            with path.open("r", encoding="utf-8-sig", newline="") as f:
                reader = csv.DictReader(f)
                for row in reader:
                    status = (row.get("status") or "").strip().upper()
                    phone = (row.get("phone") or "").strip()
                    if status == "SENT" and phone:
                        sent.add(phone)
        except OSError:
            return sent
    return sent


def read_log_entries(log_path: Optional[Path] = None, limit: int = 200) -> List[Dict[str, str]]:
    """Read recent log entries from invii_log.csv."""
    path = log_path or get_default_log_path()
    entries: List[Dict[str, str]] = []
    with _LOG_LOCK:
        if not path.exists():
            return entries
        try:
            with path.open("r", encoding="utf-8-sig", newline="") as f:
                reader = csv.DictReader(f)
                entries = list(reader)
        except OSError:
            return []
    if limit > 0:
        return entries[-limit:]
    return entries


def append_log_entry(
    phone: str,
    raw_phone: str,
    name: str,
    status: str,
    message: str,
    error: str = "",
    log_path: Optional[Path] = None,
) -> Dict[str, str]:
    """Append a single send result row to invii_log.csv immediately (flush + fsync-safe)."""
    path = log_path or get_default_log_path()
    entry = {
        "timestamp": datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds"),
        "phone": phone,
        "raw_phone": raw_phone,
        "name": name,
        "status": status,
        "message": message,
        "error": error,
    }
    with _LOG_LOCK:
        path.parent.mkdir(parents=True, exist_ok=True)
        write_header = not path.exists() or path.stat().st_size == 0
        with path.open("a", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=LOG_HEADERS)
            if write_header:
                writer.writeheader()
            writer.writerow(entry)
            f.flush()
    return entry


def clear_log(log_path: Optional[Path] = None) -> None:
    """Reset invii_log.csv to empty (header only)."""
    path = log_path or get_default_log_path()
    with _LOG_LOCK:
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=LOG_HEADERS)
            writer.writeheader()
            f.flush()


def build_report_csv(results: List[Dict[str, Any]]) -> str:
    """Build a UTF-8 CSV report string for the current/completed send session."""
    buf = io.StringIO()
    writer = csv.DictWriter(
        buf,
        fieldnames=["timestamp", "name", "raw_phone", "phone", "status", "error", "message"],
        delimiter=";",
    )
    writer.writeheader()
    for item in results:
        writer.writerow(
            {
                "timestamp": item.get("timestamp", ""),
                "name": item.get("name", ""),
                "raw_phone": item.get("raw_phone", ""),
                "phone": item.get("phone", ""),
                "status": item.get("status", ""),
                "error": item.get("error", ""),
                "message": item.get("message", ""),
            }
        )
    return "\ufeff" + buf.getvalue()
