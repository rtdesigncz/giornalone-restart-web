"""Local Flask service (127.0.0.1 only) for WhatsApp Web bulk single-message sending."""

from __future__ import annotations

import os
import sys
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Dict, Optional

# Ensure sibling modules resolve cleanly regardless of cwd
SERVICE_DIR = Path(__file__).resolve().parent
if str(SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(SERVICE_DIR))

from flask import Flask, Response, jsonify, request

from browser_worker import JobAlreadyRunningError, WhatsAppJobManager, detect_existing_chrome_cdp
from core import (
    SAMPLE_CSV_CONTENT,
    SAMPLE_CSV_FILENAME,
    build_report_csv,
    clear_log,
    evaluate_contacts,
    get_default_log_path,
    load_sent_phones,
    parse_csv_bytes,
    read_log_entries,
    render_message,
)


def create_app(
    log_path: Optional[Path] = None,
    session_dir: Optional[Path] = None,
    runner_fn: Optional[Callable[..., None]] = None,
) -> Flask:
    app = Flask(__name__)
    app.config["MAX_CONTENT_LENGTH"] = 25 * 1024 * 1024  # 25 MB max CSV

    effective_log_path = log_path or get_default_log_path()
    job_manager = WhatsAppJobManager(
        log_path=effective_log_path,
        session_dir=session_dir,
        runner_fn=runner_fn,
    )

    def _is_allowed_origin(origin: str) -> bool:
        if not origin:
            return False
        if origin.startswith("http://localhost:") or origin.startswith("http://127.0.0.1:"):
            return True
        if origin in ("http://localhost", "http://127.0.0.1"):
            return True
        extra = [o.strip() for o in os.environ.get("WHATSAPP_ALLOWED_ORIGINS", "").split(",") if o.strip()]
        if origin in extra:
            return True
        if origin.startswith("https://"):
            host = origin[len("https://") :].split("/")[0].split(":")[0].lower()
            if (
                host.endswith(".vercel.app")
                or host == "robertotavano.com"
                or host.endswith(".robertotavano.com")
                or "giornalone" in host
                or "restart" in host
            ):
                return True
        return False

    @app.before_request
    def _handle_options_preflight() -> Any:
        if request.method == "OPTIONS":
            resp = app.make_default_options_response()
            origin = request.headers.get("Origin", "")
            if _is_allowed_origin(origin):
                resp.headers["Access-Control-Allow-Origin"] = origin
                resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
                resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
                resp.headers["Access-Control-Allow-Private-Network"] = "true"
                resp.headers["Vary"] = "Origin"
            return resp
        return None

    @app.after_request
    def _add_local_cors(resp: Response) -> Response:
        origin = request.headers.get("Origin", "")
        if _is_allowed_origin(origin):
            resp.headers["Access-Control-Allow-Origin"] = origin
            resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
            resp.headers["Access-Control-Allow-Headers"] = "Content-Type"
            resp.headers["Access-Control-Allow-Private-Network"] = "true"
            resp.headers["Vary"] = "Origin"
        return resp

    @app.route("/api/health", methods=["GET"])
    def health() -> Response:
        sent_count = len(load_sent_phones(effective_log_path))
        cdp_info = detect_existing_chrome_cdp()
        return jsonify(
            {
                "ok": True,
                "service": "whatsapp-playwright-sender",
                "sent_log_count": sent_count,
                "is_running": job_manager.get_status()["is_running"],
                "chrome_same_window": bool(cdp_info),
                "chrome_cdp_connected": job_manager.is_chrome_cdp_connected(),
                "chrome_mode_label": cdp_info["label"] if cdp_info else "Finestra Chrome separata (fallback)",
            }
        )

    @app.route("/api/parse-csv", methods=["POST"])
    def api_parse_csv() -> Any:
        raw_bytes: Optional[bytes] = None
        filename = "contatti.csv"
        default_prefix = "39"
        skip_sent = True
        override_phone_col: Optional[str] = None
        override_name_col: Optional[str] = None

        if request.content_type and "multipart/form-data" in request.content_type:
            uploaded = request.files.get("file")
            if not uploaded:
                return jsonify({"error": "Nessun file CSV caricato."}), 400
            filename = uploaded.filename or "contatti.csv"
            raw_bytes = uploaded.read()
            default_prefix = request.form.get("default_prefix", "39")
            skip_sent = request.form.get("skip_sent", "true").lower() != "false"
            override_phone_col = request.form.get("phone_col") or None
            if "name_col" in request.form:
                override_name_col = request.form.get("name_col") or None
        else:
            payload = request.get_json(silent=True) or {}
            if payload.get("sample"):
                filename = SAMPLE_CSV_FILENAME
                raw_bytes = SAMPLE_CSV_CONTENT.encode("utf-8")
            elif isinstance(payload.get("content"), str):
                filename = str(payload.get("filename") or "contatti.csv")
                raw_bytes = payload["content"].encode("utf-8")
            else:
                return jsonify({"error": "Invia un file CSV o imposta sample=true."}), 400

            default_prefix = str(payload.get("default_prefix", "39"))
            skip_sent = bool(payload.get("skip_sent", True))
            override_phone_col = payload.get("phone_col") or None
            if "name_col" in payload:
                override_name_col = payload.get("name_col") or None

        parsed = parse_csv_bytes(raw_bytes)
        if not parsed["columns"]:
            return jsonify({"error": "Il file CSV è vuoto o non contiene intestazioni valide."}), 400

        phone_col = override_phone_col if override_phone_col in parsed["columns"] else parsed["phone_col"]
        if override_name_col is not None:
            name_col = override_name_col if override_name_col in parsed["columns"] else None
        else:
            name_col = parsed["name_col"]

        sent_phones = load_sent_phones(effective_log_path)
        evaluated = evaluate_contacts(
            rows=parsed["rows"],
            phone_col=phone_col,
            name_col=name_col,
            default_prefix=default_prefix,
            sent_phones=sent_phones,
            skip_sent=skip_sent,
        )

        return jsonify(
            {
                "filename": filename,
                "delimiter": parsed["delimiter"],
                "encoding": parsed["encoding"],
                "row_count": parsed["row_count"],
                "columns": parsed["columns"],
                "phone_col": phone_col,
                "name_col": name_col,
                "default_prefix": default_prefix,
                "sent_log_count": len(sent_phones),
                "contacts": evaluated["contacts"],
                "counts": evaluated["counts"],
            }
        )

    @app.route("/api/remap", methods=["POST"])
    def api_remap() -> Any:
        payload = request.get_json(silent=True) or {}
        rows = payload.get("rows")
        if not isinstance(rows, list):
            return jsonify({"error": "Parametro 'rows' mancante o non valido."}), 400

        phone_col = payload.get("phone_col") or None
        name_col = payload.get("name_col") or None
        default_prefix = str(payload.get("default_prefix", "39"))
        skip_sent = bool(payload.get("skip_sent", True))

        sent_phones = load_sent_phones(effective_log_path)
        evaluated = evaluate_contacts(
            rows=rows,
            phone_col=phone_col,
            name_col=name_col,
            default_prefix=default_prefix,
            sent_phones=sent_phones,
            skip_sent=skip_sent,
        )

        return jsonify(
            {
                "phone_col": phone_col,
                "name_col": name_col,
                "default_prefix": default_prefix,
                "sent_log_count": len(sent_phones),
                "contacts": evaluated["contacts"],
                "counts": evaluated["counts"],
            }
        )

    @app.route("/api/preview", methods=["POST"])
    def api_preview() -> Any:
        payload = request.get_json(silent=True) or {}
        template = str(payload.get("template") or "")
        name_col = payload.get("name_col") or None
        replace_placeholders = bool(payload.get("replace_placeholders", True))

        if isinstance(payload.get("row"), dict):
            rendered = render_message(
                template=template,
                row=payload["row"],
                name_col=name_col,
                replace_placeholders=replace_placeholders,
            )
            return jsonify({"rendered": rendered})

        contacts = payload.get("contacts")
        if isinstance(contacts, list):
            previews = []
            for c in contacts:
                previews.append(
                    {
                        "phone": c.get("phone", ""),
                        "name": c.get("name", ""),
                        "rendered": render_message(
                            template=template,
                            row=c.get("row") or {},
                            name_col=name_col,
                            replace_placeholders=replace_placeholders,
                        ),
                    }
                )
            return jsonify({"previews": previews})

        return jsonify({"rendered": render_message(template, {}, name_col, replace_placeholders)})

    @app.route("/api/send", methods=["POST"])
    def api_send() -> Any:
        payload = request.get_json(silent=True) or {}
        contacts = payload.get("contacts")
        template = str(payload.get("template") or "").strip()

        if not isinstance(contacts, list) or len(contacts) == 0:
            return jsonify({"error": "Seleziona almeno un contatto valido prima di avviare l'invio."}), 400
        has_custom_messages = all(
            isinstance(c, dict) and isinstance(c.get("custom_message"), str) and c.get("custom_message").strip()
            for c in contacts
        )
        if not template and not has_custom_messages:
            return jsonify({"error": "Inserisci il testo del messaggio prima di avviare l'invio."}), 400

        try:
            min_delay = float(payload.get("min_delay", 8))
            max_delay = float(payload.get("max_delay", 18))
            long_pause_every = int(payload.get("long_pause_every", 20))
        except (TypeError, ValueError):
            return jsonify({"error": "Parametri di intervallo non validi."}), 400

        if min_delay < 1 or max_delay < min_delay:
            return jsonify({"error": "Verifica gli intervalli: Min >= 1s e Max >= Min."}), 400
        if long_pause_every < 0:
            return jsonify({"error": "La pausa lunga ogni N invii deve essere >= 0."}), 400

        limit_raw = payload.get("limit")
        limit: Optional[int] = None
        if limit_raw is not None:
            try:
                limit = int(limit_raw)
                if limit <= 0:
                    limit = None
            except (TypeError, ValueError):
                return jsonify({"error": "Parametro limit non valido."}), 400

        config = {
            "contacts": contacts,
            "template": template,
            "name_col": payload.get("name_col") or None,
            "replace_placeholders": bool(payload.get("replace_placeholders", True)),
            "min_delay": min_delay,
            "max_delay": max_delay,
            "long_pause_every": long_pause_every,
            "limit": limit,
            "job_type": str(payload.get("job_type") or "csv"),
        }

        try:
            status = job_manager.start_job(config)
            return jsonify({"started": True, "status": status}), 202
        except JobAlreadyRunningError as exc:
            return jsonify({"error": str(exc)}), 409
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 400

    @app.route("/api/status", methods=["GET"])
    def api_status() -> Response:
        return jsonify(job_manager.get_status())

    @app.route("/api/stop", methods=["POST"])
    def api_stop() -> Response:
        status = job_manager.stop_job()
        return jsonify({"stopping": True, "status": status})

    @app.route("/api/report", methods=["GET"])
    def api_report() -> Any:
        results = job_manager.get_results()
        if not results:
            results = read_log_entries(effective_log_path, limit=0)
        csv_text = build_report_csv(results)
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        return Response(
            csv_text,
            mimetype="text/csv; charset=utf-8",
            headers={
                "Content-Disposition": f'attachment; filename="report_whatsapp_{stamp}.csv"',
            },
        )

    @app.route("/api/log", methods=["GET"])
    def api_log() -> Response:
        entries = read_log_entries(effective_log_path, limit=100)
        sent_phones = load_sent_phones(effective_log_path)
        return jsonify(
            {
                "sent_count": len(sent_phones),
                "entries": entries,
            }
        )

    @app.route("/api/log/clear", methods=["POST"])
    def api_log_clear() -> Response:
        clear_log(effective_log_path)
        return jsonify({"cleared": True, "sent_count": 0})

    app.job_manager = job_manager  # type: ignore[attr-defined]
    return app


if __name__ == "__main__":
    port = int(os.environ.get("WHATSAPP_SERVICE_PORT", "5055"))
    flask_app = create_app()
    print(f"[WhatsApp Service] Listening on http://127.0.0.1:{port}", flush=True)
    flask_app.run(host="127.0.0.1", port=port, debug=False, threaded=True)
