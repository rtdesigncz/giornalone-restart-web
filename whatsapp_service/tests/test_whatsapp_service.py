"""Automated tests for WhatsApp CSV parsing, phone normalization, rendering, and Flask API."""

from __future__ import annotations

import io
import sys
import threading
import time
from pathlib import Path

import pytest

SERVICE_DIR = Path(__file__).resolve().parent.parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

from app import create_app
from browser_worker import detect_existing_chrome_cdp, sleep_interruptible
from core import (
    append_log_entry,
    clear_log,
    evaluate_contacts,
    load_sent_phones,
    normalize_phone,
    parse_csv_bytes,
    render_message,
)


# ---------------------------------------------------------------------------
# 1. CSV Parsing & Column Auto-Detection
# ---------------------------------------------------------------------------


def test_parse_csv_comma_and_header_detection():
    raw = (
        "Nome,Telefono,Note\n"
        "Mario,3331234567,VIP\n"
        "Anna,+39 347 111 2233,Rinnovo\n"
    ).encode("utf-8")

    parsed = parse_csv_bytes(raw)
    assert parsed["delimiter"] == ","
    assert parsed["encoding"] == "utf-8-sig"
    assert parsed["row_count"] == 2
    assert parsed["columns"] == ["Nome", "Telefono", "Note"]
    assert parsed["phone_col"] == "Telefono"
    assert parsed["name_col"] == "Nome"


def test_parse_csv_semicolon_excel_it_and_cp1252_encoding():
    raw = (
        "Cliente;Cellulare;Città\n"
        "Niccolò;392 123 4567;Catanzaro\n"
        "Giùlia;0961 998877;Lamezia\n"
    ).encode("cp1252")

    parsed = parse_csv_bytes(raw)
    assert parsed["delimiter"] == ";"
    assert parsed["encoding"] == "cp1252"
    assert parsed["row_count"] == 2
    assert parsed["phone_col"] == "Cellulare"
    assert parsed["name_col"] == "Cliente"
    assert parsed["rows"][0]["Cliente"] == "Niccolò"
    assert parsed["rows"][0]["Città"] == "Catanzaro"


def test_parse_csv_tab_and_content_fallback_phone_detection():
    # Generic headers without phone keywords -> must detect phone column via first 25 rows content
    raw = (
        "ColA\tColB\tColC\n"
        "15/01/2027\t333 123 4567\tAnnuale\n"
        "20/02/2027\t+39 392 987 6543\tMensile\n"
        "01/03/2027\t0961 445566\tSemestrale\n"
    ).encode("utf-8-sig")

    parsed = parse_csv_bytes(raw)
    assert parsed["delimiter"] == "\t"
    assert parsed["phone_col"] == "ColB"
    assert parsed["name_col"] is None


# ---------------------------------------------------------------------------
# 2. Phone Normalization, Duplicates & Validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "raw,prefix,expected",
    [
        ("+39 333 123 4567", "39", "393331234567"),
        ("0039 347 555 8899", "39", "393475558899"),
        ("392 123 4567", "39", "393921234567"),  # Italian 10-digit mobile starting with 392
        ("390 123 4567", "39", "393901234567"),  # Italian 10-digit mobile starting with 390
        ("391 123 4567", "39", "393911234567"),  # Italian 10-digit mobile starting with 391
        ("393 987 6543", "39", "393939876543"),  # Italian 10-digit mobile starting with 393
        ("0961 123456", "39", "390961123456"),  # Italian landline starting with 0
        ("02 123456789", "39", "3902123456789"),  # 11-digit Italian landline starting with 0
        ("393331234567", "39", "393331234567"),  # Already prefixed 12 digits
        ("+41 79 123 45 67", "39", "41791234567"),  # Foreign Swiss with +
        ("0033 6 12 34 56 78", "39", "33612345678"),  # Foreign French with 00
        ("(333) 123-4567", "39", "393331234567"),
    ],
)
def test_normalize_phone_valid_cases(raw, prefix, expected):
    normalized, err = normalize_phone(raw, default_prefix=prefix)
    assert err is None
    assert normalized == expected


@pytest.mark.parametrize(
    "raw",
    [
        "",
        "   ",
        "12345",  # Too short (< 6 raw digits / < 7 final)
        "+391234",  # 6 digits total (< 7)
        "+3912345678901234",  # 16 digits (> 15)
        "mario@example.com",
        "non disponibile",
    ],
)
def test_normalize_phone_invalid_cases(raw):
    normalized, err = normalize_phone(raw, default_prefix="39")
    assert normalized is None
    assert err is not None


def test_evaluate_contacts_duplicates_invalids_and_already_sent():
    rows = [
        {"Nome": "Mario", "Telefono": "333 123 4567"},
        {"Nome": "Mario Dup", "Telefono": "+39 333-123-4567"},
        {"Nome": "Giulia", "Telefono": "392 987 6543"},
        {"Nome": "Bad", "Telefono": "12345"},
    ]
    res = evaluate_contacts(
        rows=rows,
        phone_col="Telefono",
        name_col="Nome",
        default_prefix="39",
        sent_phones={"393929876543"},
        skip_sent=True,
    )
    statuses = [c["status"] for c in res["contacts"]]
    selected = [c["selected"] for c in res["contacts"]]
    assert statuses == ["valid", "duplicate", "already_sent", "invalid"]
    assert selected == [True, False, False, False]
    assert res["counts"] == {
        "total": 4,
        "valid": 1,
        "duplicate": 1,
        "invalid": 1,
        "already_sent": 1,
    }


# ---------------------------------------------------------------------------
# 3. Message Rendering (ON / OFF / Empty Name Cleanup)
# ---------------------------------------------------------------------------


def test_render_message_with_placeholders_on():
    row = {"Cliente": "Mario", "Abbonamento": "Annuale Open"}
    template = "Ciao {NOME}, il tuo piano {abbonamento} è attivo!"
    rendered = render_message(template, row, name_col="Cliente", replace_placeholders=True)
    assert rendered == "Ciao Mario, il tuo piano Annuale Open è attivo!"


def test_render_message_with_empty_name_cleanup_and_multiline():
    row = {"Nome": "", "Abbonamento": "Mensile"}
    template = "Ciao {nome}, come stai?\nBuongiorno {nome} ti aspettiamo in sede!\nPiano: {Abbonamento}"
    rendered = render_message(template, row, name_col="Nome", replace_placeholders=True)
    assert rendered == "Ciao, come stai?\nBuongiorno ti aspettiamo in sede!\nPiano: Mensile"


def test_render_message_with_placeholders_off():
    row = {"Nome": "Mario", "Abbonamento": "Annuale"}
    template = "Ciao {nome}, piano {Abbonamento} invariato."
    rendered = render_message(template, row, name_col="Nome", replace_placeholders=False)
    assert rendered == template


# ---------------------------------------------------------------------------
# 4. Flask API Endpoints, Concurrency 409, Stop & Report
# ---------------------------------------------------------------------------


def test_api_parse_remap_preview_and_log(tmp_path):
    log_path = tmp_path / "invii_log.csv"
    app = create_app(log_path=log_path)
    client = app.test_client()

    # Health check
    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    assert r_health.get_json()["ok"] is True

    # Sample CSV parse
    r_sample = client.post("/api/parse-csv", json={"sample": True})
    assert r_sample.status_code == 200
    data = r_sample.get_json()
    assert data["delimiter"] == ";"
    assert data["phone_col"] == "Telefono"
    assert data["name_col"] == "Nome"
    assert data["counts"]["duplicate"] == 1
    assert data["counts"]["invalid"] == 1

    # Multipart CSV upload
    csv_bytes = b"Nome,Tel\nLuca,392 111 2222\n"
    r_upload = client.post(
        "/api/parse-csv",
        data={"file": (io.BytesIO(csv_bytes), "test.csv"), "default_prefix": "39"},
        content_type="multipart/form-data",
    )
    assert r_upload.status_code == 200
    up_data = r_upload.get_json()
    assert up_data["contacts"][0]["phone"] == "393921112222"

    # Preview endpoint
    r_prev = client.post(
        "/api/preview",
        json={
            "template": "Ciao {nome}, benvenuto!",
            "row": {"Nome": ""},
            "name_col": "Nome",
            "replace_placeholders": True,
        },
    )
    assert r_prev.status_code == 200
    assert r_prev.get_json()["rendered"] == "Ciao, benvenuto!"

    # Log persistence & clear
    append_log_entry("393921112222", "392 111 2222", "Luca", "SENT", "Ciao", log_path=log_path)
    assert "393921112222" in load_sent_phones(log_path)

    r_remap = client.post(
        "/api/remap",
        json={
            "rows": [{"Nome": "Luca", "Tel": "392 111 2222"}],
            "phone_col": "Tel",
            "name_col": "Nome",
            "default_prefix": "39",
            "skip_sent": True,
        },
    )
    assert r_remap.status_code == 200
    assert r_remap.get_json()["contacts"][0]["status"] == "already_sent"
    assert r_remap.get_json()["contacts"][0]["selected"] is False

    r_clear = client.post("/api/log/clear")
    assert r_clear.status_code == 200
    assert len(load_sent_phones(log_path)) == 0


def test_api_send_concurrency_409_stop_limit_and_report(tmp_path):
    log_path = tmp_path / "invii_log.csv"
    gate = threading.Event()

    def fake_runner(manager, config, stop_event):
        contacts = config["contacts"]
        for idx, c in enumerate(contacts):
            if stop_event.is_set():
                break
            manager.update_state(state="running", current_index=idx + 1)
            entry = append_log_entry(
                phone=c["phone"],
                raw_phone=c["raw_phone"],
                name=c["name"],
                status="SENT",
                message=render_message(config["template"], c.get("row"), config.get("name_col"), True),
                log_path=log_path,
            )
            manager.append_result(entry, counter_field="sent")
            gate.set()
            # Simulate interruptible delay
            if idx < len(contacts) - 1:
                if not sleep_interruptible(5.0, stop_event, step=0.1):
                    break

    app = create_app(log_path=log_path, runner_fn=fake_runner)
    client = app.test_client()

    contacts = [
        {"phone": "393331234567", "raw_phone": "3331234567", "name": "Mario", "row": {"Nome": "Mario"}},
        {"phone": "393929876543", "raw_phone": "3929876543", "name": "Giulia", "row": {"Nome": "Giulia"}},
    ]

    # Start job
    r1 = client.post(
        "/api/send",
        json={
            "contacts": contacts,
            "template": "Ciao {nome}",
            "name_col": "Nome",
            "min_delay": 5,
            "max_delay": 10,
            "long_pause_every": 20,
        },
    )
    assert r1.status_code == 202
    assert gate.wait(timeout=3.0)

    # Concurrent send must be rejected with HTTP 409
    r_conflict = client.post(
        "/api/send",
        json={"contacts": contacts, "template": "Test"},
    )
    assert r_conflict.status_code == 409

    # Stop job cleanly during pause
    r_stop = client.post("/api/stop")
    assert r_stop.status_code == 200

    # Wait briefly for thread to settle
    for _ in range(30):
        st = client.get("/api/status").get_json()
        if not st["is_running"]:
            break
        time.sleep(0.05)

    st = client.get("/api/status").get_json()
    assert st["is_running"] is False
    assert st["state"] == "stopped"
    assert st["sent"] == 1

    # Download report CSV
    r_rep = client.get("/api/report")
    assert r_rep.status_code == 200
    assert "text/csv" in r_rep.content_type
    assert "393331234567" in r_rep.get_data(as_text=True)

    # Limit=1 test mode
    gate.clear()
    r_limit = client.post(
        "/api/send",
        json={
            "contacts": contacts,
            "template": "Prova {nome}",
            "name_col": "Nome",
            "limit": 1,
        },
    )
    assert r_limit.status_code == 202
    for _ in range(30):
        st2 = client.get("/api/status").get_json()
        if not st2["is_running"]:
            break
        time.sleep(0.05)
    assert st2["total"] == 1
    assert st2["sent"] == 1
    assert st2["state"] == "completed"


def test_detect_existing_chrome_devtools_active_port(tmp_path, monkeypatch):
    import socket

    # Start a dummy local TCP socket to simulate Chrome listening on a random port
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)
    port = srv.getsockname()[1]

    try:
        port_file = tmp_path / "DevToolsActivePort"
        port_file.write_text(f"{port}\n/devtools/browser/test-uuid-123\n", encoding="utf-8")

        monkeypatch.setenv("WHATSAPP_CDP_PORT", "1")  # ensure port 1 is closed
        monkeypatch.setenv("CHROME_DEVTOOLS_ACTIVE_PORT", str(port_file))

        detected = detect_existing_chrome_cdp()
        assert detected is not None
        assert detected["source"] == "devtools_active_port"
        assert detected["endpoint"] == f"ws://127.0.0.1:{port}/devtools/browser/test-uuid-123"
    finally:
        srv.close()

