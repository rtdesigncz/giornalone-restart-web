"""Playwright WhatsApp Web automation worker and thread-safe persistent job manager."""

from __future__ import annotations

import os
import queue
import random
import socket
import threading
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from core import append_log_entry, get_default_log_path, load_sent_phones, render_message

LOGIN_SELECTORS = [
    "#pane-side",
    '[data-testid="chat-list"]',
    'div[aria-label="Lista chat"]',
    'div[aria-label="Chat list"]',
    '[data-testid="chatlist-header"]',
]

QR_SELECTORS = [
    'canvas[aria-label*="Scan"]',
    'canvas[aria-label*="Scansiona"]',
    '[data-testid="qrcode"]',
    'div[data-ref] canvas',
]

SEND_BUTTON_SELECTORS = [
    'button[aria-label="Invia"]',
    'button[aria-label="Send"]',
    'button:has(span[data-icon="send"])',
    'button:has(span[data-icon="wds-ic-send-filled"])',
    '[data-testid="compose-btn-send"]',
]

COMPOSE_BOX_SELECTORS = [
    'footer div[contenteditable="true"][role="textbox"]',
    'footer div[contenteditable="true"]',
    'footer [role="textbox"]',
]

INVALID_NUMBER_PHRASES = [
    "non è valido",
    "url is invalid",
    "non è su whatsapp",
    "isn't on whatsapp",
    "not on whatsapp",
    "numero di telefono condiviso tramite url non è valido",
    "phone number shared via url is invalid",
]

POPUP_CONTAINERS = [
    'div[data-animate-modal-popup="true"]',
    'div[role="dialog"]',
    '[data-testid="popup-contents"]',
    '[data-testid="confirm-popup"]',
]

POPUP_CLOSE_SELECTORS = [
    '[data-testid="popup-controls-ok"]',
    'div[role="dialog"] button:has-text("OK")',
    'div[data-animate-modal-popup="true"] button:has-text("OK")',
    'button:has-text("OK")',
    'button[aria-label="OK"]',
    'button[aria-label="Chiudi"]',
    'button[aria-label="Close"]',
]


class JobAlreadyRunningError(RuntimeError):
    """Raised when a send job is requested while another is already active."""


def get_default_session_dir() -> Path:
    env_dir = os.environ.get("WHATSAPP_SESSION_DIR")
    if env_dir:
        return Path(env_dir)
    # Project root / .whatsapp_session
    return Path(__file__).resolve().parent.parent / ".whatsapp_session"


def sleep_interruptible(
    seconds: float,
    stop_event: threading.Event,
    on_tick: Optional[Callable[[float], None]] = None,
    step: float = 0.5,
) -> bool:
    """
    Sleep for `seconds` in increments of `step` (default 0.5s), checking `stop_event`.
    Returns True if completed normally, False if interrupted by `stop_event`.
    """
    end_time = time.monotonic() + max(0.0, seconds)
    while True:
        if stop_event.is_set():
            return False
        remaining = end_time - time.monotonic()
        if remaining <= 0:
            if on_tick:
                on_tick(0.0)
            return True
        if on_tick:
            on_tick(remaining)
        time.sleep(min(step, remaining))


def _is_cdp_available(host: str = "127.0.0.1", port: int = 9222) -> bool:
    try:
        with socket.create_connection((host, port), timeout=0.2):
            return True
    except OSError:
        return False


def _is_http_cdp_json_available(host: str = "127.0.0.1", port: int = 9222) -> bool:
    """Return True only if http://host:port/json/version responds with HTTP 200."""
    if not _is_cdp_available(host, port):
        return False
    try:
        with urllib.request.urlopen(f"http://{host}:{port}/json/version", timeout=0.5) as resp:
            return resp.status == 200
    except Exception:
        return False


def get_chrome_devtools_active_port_candidates() -> List[Path]:
    """Return OS-standard paths where Chrome 144+ writes DevToolsActivePort when remote debugging is toggled on."""
    home = Path.home()
    candidates: List[Path] = []
    env_custom = os.environ.get("CHROME_DEVTOOLS_ACTIVE_PORT")
    if env_custom:
        candidates.append(Path(env_custom))

    # macOS
    candidates.append(home / "Library" / "Application Support" / "Google" / "Chrome" / "DevToolsActivePort")
    # Linux
    candidates.append(home / ".config" / "google-chrome" / "DevToolsActivePort")
    # Windows
    local_app_data = os.environ.get("LOCALAPPDATA")
    if local_app_data:
        candidates.append(Path(local_app_data) / "Google" / "Chrome" / "User Data" / "DevToolsActivePort")

    return candidates


def detect_existing_chrome_cdp() -> Optional[Dict[str, Any]]:
    """
    Detect an already-running Google Chrome instance that accepts CDP connections so Playwright
    can open a tab inside the exact same Chrome window.

    Checks in order:
    1. Chrome 144+ native toggle (`chrome://inspect/#remote-debugging`) via `DevToolsActivePort`
       (MUST be checked BEFORE plain port 9222 because Chrome 144+ listens on 9222 while
       returning 404 on `/json/version` and requiring the exact `ws://` path from DevToolsActivePort!)
    2. Explicit HTTP CDP port (default 127.0.0.1:9222, e.g. Chrome started with --remote-debugging-port=9222)
       verified via HTTP 200 on `/json/version`.
    """
    for port_file in get_chrome_devtools_active_port_candidates():
        if not port_file.exists():
            continue
        try:
            lines = [line.strip() for line in port_file.read_text(encoding="utf-8").splitlines() if line.strip()]
            if not lines:
                continue
            port = int(lines[0])
            ws_path = lines[1] if len(lines) > 1 else ""
            if not _is_cdp_available("127.0.0.1", port):
                continue
            if ws_path.startswith("/"):
                endpoint = f"ws://127.0.0.1:{port}{ws_path}"
                return {
                    "endpoint": endpoint,
                    "source": "devtools_active_port",
                    "label": "Google Chrome attivo (nuova scheda nella stessa finestra via chrome://inspect)",
                }
        except (OSError, ValueError):
            continue

    cdp_port = int(os.environ.get("WHATSAPP_CDP_PORT", "9222"))
    cdp_host = os.environ.get("WHATSAPP_CDP_HOST", "127.0.0.1")

    if _is_http_cdp_json_available(cdp_host, cdp_port):
        return {
            "endpoint": f"http://{cdp_host}:{cdp_port}",
            "source": "cdp_port",
            "label": f"Google Chrome attivo (nuova scheda nella stessa finestra - porta {cdp_port})",
        }

    return None


def _find_visible_selector(page: Any, selectors: List[str]) -> Optional[Any]:
    for sel in selectors:
        try:
            loc = page.locator(sel).first
            if loc.count() > 0 and loc.is_visible():
                return loc
        except Exception:
            continue
    return None


def _detect_invalid_number_popup(page: Any) -> Optional[str]:
    """Detect WhatsApp Web invalid phone number popup (Italian or English) strictly within modal/dialog overlays."""
    for container_sel in POPUP_CONTAINERS:
        try:
            loc = page.locator(container_sel)
            count = loc.count()
            for i in range(count):
                item = loc.nth(i)
                if not item.is_visible():
                    continue
                txt = (item.inner_text(timeout=1000) or "").strip()
                lower_txt = txt.lower()
                for phrase in INVALID_NUMBER_PHRASES:
                    if phrase in lower_txt:
                        return txt
        except Exception:
            continue
    return None


def _dismiss_popup(page: Any) -> None:
    for sel in POPUP_CLOSE_SELECTORS:
        try:
            loc = page.locator(sel).first
            if loc.count() > 0 and loc.is_visible():
                loc.click(timeout=3000)
                return
        except Exception:
            continue
    try:
        page.keyboard.press("Escape")
    except Exception:
        pass


class WhatsAppJobManager:
    """
    Manages a dedicated persistent worker thread so Playwright's CDP connection to Chrome
    remains alive across multiple send jobs (asking Chrome's native permission dialog only ONCE
    per session instead of on every send).
    """

    def __init__(
        self,
        log_path: Optional[Path] = None,
        session_dir: Optional[Path] = None,
        runner_fn: Optional[Callable[["WhatsAppJobManager", Dict[str, Any], threading.Event], None]] = None,
    ) -> None:
        self._lock = threading.Lock()
        self._stop_event = threading.Event()
        self._job_queue: "queue.Queue[Tuple[Callable[..., None], Dict[str, Any]]]" = queue.Queue()
        self._log_path = log_path
        self._session_dir = session_dir
        self._runner_fn = runner_fn
        self._state: Dict[str, Any] = self._initial_state()

        # Playwright persistent resources (ONLY accessed from the single worker thread!)
        self._pw: Any = None
        self._cdp_browser: Any = None
        self._cdp_endpoint: Optional[str] = None
        self._cdp_connected_flag: bool = False

        self._worker_thread = threading.Thread(
            target=self._worker_loop,
            daemon=True,
            name="whatsapp-sender-persistent-worker",
        )
        self._worker_thread.start()

    def _get_log_path(self) -> Path:
        return self._log_path or get_default_log_path()

    def _get_session_dir(self) -> Path:
        return self._session_dir or get_default_session_dir()

    def _initial_state(self) -> Dict[str, Any]:
        return {
            "state": "idle",  # idle | starting | waiting_chrome_approval | waiting_qr | running | pausing | stopping | completed | stopped | error
            "is_running": False,
            "status_message": "Pronto per l'invio.",
            "browser_mode": "",
            "current_index": 0,
            "total": 0,
            "sent": 0,
            "invalid_number": 0,
            "errors": 0,
            "countdown_seconds": 0,
            "current_contact": None,
            "results": [],
            "started_at": None,
            "finished_at": None,
            "limit": None,
            "job_type": "csv",
        }

    def is_chrome_cdp_connected(self) -> bool:
        with self._lock:
            return self._cdp_connected_flag

    def update_state(self, **kwargs: Any) -> None:
        with self._lock:
            self._state.update(kwargs)

    def append_result(self, result: Dict[str, Any], counter_field: Optional[str] = None) -> None:
        with self._lock:
            self._state["results"].append(result)
            if counter_field and counter_field in self._state:
                self._state[counter_field] += 1

    def get_status(self) -> Dict[str, Any]:
        sent_log_count = len(load_sent_phones(self._get_log_path()))
        with self._lock:
            snapshot = dict(self._state)
            snapshot["results"] = list(self._state["results"])
            snapshot["has_report"] = len(self._state["results"]) > 0
            snapshot["sent_log_count"] = sent_log_count
            snapshot["chrome_cdp_connected"] = self._cdp_connected_flag
            return snapshot

    def get_results(self) -> List[Dict[str, Any]]:
        with self._lock:
            return list(self._state["results"])

    def start_job(self, config: Dict[str, Any]) -> Dict[str, Any]:
        with self._lock:
            if self._state["is_running"]:
                raise JobAlreadyRunningError("Un invio è già in corso. Attendi il completamento o ferma quello attivo.")

            contacts = list(config.get("contacts") or [])
            limit = config.get("limit")
            if isinstance(limit, int) and limit > 0:
                contacts = contacts[:limit]

            if not contacts:
                raise ValueError("Nessun contatto selezionato per l'invio.")

            template = str(config.get("template") or "").strip()
            has_custom_messages = all(
                isinstance(c.get("custom_message"), str) and c.get("custom_message").strip()
                for c in contacts
            )
            if not template and not has_custom_messages:
                raise ValueError("Il testo del messaggio non può essere vuoto.")

            self._stop_event.clear()
            now_iso = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
            self._state = self._initial_state()
            self._state.update(
                {
                    "state": "starting",
                    "is_running": True,
                    "status_message": "Connessione a Google Chrome e apertura di WhatsApp Web...",
                    "total": len(contacts),
                    "started_at": now_iso,
                    "limit": limit,
                    "job_type": str(config.get("job_type") or "csv"),
                }
            )

            job_config = dict(config)
            job_config["contacts"] = contacts

            runner = self._runner_fn or self._run_playwright_job
            self._job_queue.put((runner, job_config))
            return dict(self._state)

    def stop_job(self) -> Dict[str, Any]:
        with self._lock:
            if not self._state["is_running"]:
                return dict(self._state)
            self._stop_event.set()
            self._state["state"] = "stopping"
            self._state["status_message"] = "Interruzione richiesta... chiusura pulita in corso."
            return dict(self._state)

    def _worker_loop(self) -> None:
        """Single long-lived thread that executes queued jobs while keeping Playwright CDP alive."""
        while True:
            runner, job_config = self._job_queue.get()
            try:
                runner(self, job_config, self._stop_event)
            except Exception as exc:
                self.update_state(
                    state="error",
                    status_message=f"Errore imprevisto: {exc}",
                )
            finally:
                now_iso = datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")
                with self._lock:
                    self._state["is_running"] = False
                    self._state["countdown_seconds"] = 0
                    self._state["current_contact"] = None
                    self._state["finished_at"] = now_iso
                    if self._state["state"] in (
                        "starting",
                        "waiting_chrome_approval",
                        "waiting_qr",
                        "running",
                        "pausing",
                        "stopping",
                    ):
                        if self._stop_event.is_set():
                            self._state["state"] = "stopped"
                            self._state["status_message"] = (
                                f"Invio interrotto dall'utente. Inviati: {self._state['sent']}/{self._state['total']}."
                            )
                        else:
                            self._state["state"] = "completed"
                            self._state["status_message"] = (
                                f"Invio completato! Inviati: {self._state['sent']}, "
                                f"Non su WhatsApp: {self._state['invalid_number']}, "
                                f"Errori: {self._state['errors']}."
                            )
                self._job_queue.task_done()

    def _ensure_playwright_started(self) -> Any:
        if self._pw is None:
            from playwright.sync_api import sync_playwright

            self._pw = sync_playwright().start()
        return self._pw

    def _set_cdp_connected(self, connected: bool) -> None:
        with self._lock:
            self._cdp_connected_flag = connected

    def _get_or_connect_cdp_page(self, cdp_info: Dict[str, Any]) -> Tuple[Any, str]:
        """
        Reuse the existing CDP connection to Chrome if still healthy (ZERO confirmation popup!),
        otherwise connect once and cache the browser handle on the persistent worker thread.
        """
        pw = self._ensure_playwright_started()
        endpoint = cdp_info["endpoint"]

        # 1. Try reusing the already-open CDP connection
        if self._cdp_browser is not None and self._cdp_endpoint == endpoint:
            try:
                if self._cdp_browser.is_connected():
                    context = (
                        self._cdp_browser.contexts[0]
                        if self._cdp_browser.contexts
                        else self._cdp_browser.new_context()
                    )
                    existing_wa = None
                    for p in context.pages:
                        if not p.is_closed() and "web.whatsapp.com" in (p.url or ""):
                            existing_wa = p
                            break
                    page = existing_wa or context.new_page()
                    try:
                        page.bring_to_front()
                    except Exception:
                        pass
                    self._set_cdp_connected(True)
                    return page, cdp_info["label"] + " (connessione riutilizzata)"
            except Exception:
                # Connection dropped (e.g. Chrome restarted) -> clean up and reconnect below
                self._cdp_browser = None
                self._cdp_endpoint = None
                self._set_cdp_connected(False)

        # 2. First-time connection for this session
        if cdp_info["source"] == "devtools_active_port":
            self.update_state(
                state="waiting_chrome_approval",
                status_message=(
                    "Guarda l'avviso di sicurezza su Google Chrome e clicca 'Consenti' (Allow). "
                    "Ti verrà chiesto solo questa volta per tutta la sessione!"
                ),
            )

        try:
            browser = pw.chromium.connect_over_cdp(endpoint, timeout=60000)
            self._cdp_browser = browser
            self._cdp_endpoint = endpoint
            self._set_cdp_connected(True)

            context = browser.contexts[0] if browser.contexts else browser.new_context()
            existing_wa = None
            for p in context.pages:
                if not p.is_closed() and "web.whatsapp.com" in (p.url or ""):
                    existing_wa = p
                    break
            page = existing_wa or context.new_page()
            try:
                page.bring_to_front()
            except Exception:
                pass
            return page, cdp_info["label"]
        except Exception as exc:
            self._cdp_browser = None
            self._cdp_endpoint = None
            self._set_cdp_connected(False)
            raise RuntimeError(
                f"Impossibile agganciarsi alla finestra di Chrome attiva ({exc}). "
                "Verifica di aver cliccato 'Consenti' sul popup di Chrome oppure ricarica chrome://inspect/#remote-debugging."
            ) from exc

    def _launch_browser_for_job(self) -> Tuple[Any, Any, bool, str]:
        """
        Attach to the user's already-running Google Chrome window (reusing the cached CDP
        connection across sends so Chrome only asks permission ONCE per session), OR fall back
        to `launch_persistent_context` with `.whatsapp_session/` if remote debugging is not active.
        Returns (ephemeral_context_or_none, page, is_cdp, mode_label).
        """
        cdp_info = detect_existing_chrome_cdp()
        if cdp_info:
            page, label = self._get_or_connect_cdp_page(cdp_info)
            return None, page, True, label

        pw = self._ensure_playwright_started()
        session_dir = self._get_session_dir()
        session_dir.mkdir(parents=True, exist_ok=True)
        launch_args = ["--disable-blink-features=AutomationControlled"]

        mode_label = "Google Chrome (finestra dedicata con sessione persistente)"
        try:
            context = pw.chromium.launch_persistent_context(
                user_data_dir=str(session_dir),
                channel="chrome",
                headless=False,
                viewport=None,
                args=launch_args,
            )
        except Exception:
            mode_label = "Chromium Playwright (finestra dedicata con sessione persistente)"
            context = pw.chromium.launch_persistent_context(
                user_data_dir=str(session_dir),
                headless=False,
                viewport=None,
                args=launch_args,
            )

        page = context.pages[0] if context.pages else context.new_page()
        return context, page, False, mode_label

    def _wait_for_whatsapp_login(self, page: Any, stop_event: threading.Event, timeout_sec: float = 240.0) -> bool:
        """Wait up to ~4 minutes for WhatsApp Web chat list to load, showing QR instructions if needed."""
        deadline = time.monotonic() + timeout_sec
        qr_notified = False

        while time.monotonic() < deadline:
            if stop_event.is_set():
                return False

            if _find_visible_selector(page, LOGIN_SELECTORS) is not None:
                return True

            if not qr_notified and _find_visible_selector(page, QR_SELECTORS) is not None:
                qr_notified = True
                self.update_state(
                    state="waiting_qr",
                    status_message=(
                        "QR Code rilevato su Chrome! Apri WhatsApp sul telefono -> "
                        "Dispositivi collegati -> Collega un dispositivo e inquadra il QR code."
                    ),
                )
            elif not qr_notified:
                self.update_state(
                    state="waiting_qr",
                    status_message=(
                        "Attesa caricamento WhatsApp Web su Chrome... "
                        "Se compare il QR code, inquadralo dal telefono (timeout 4 minuti)."
                    ),
                )

            if not sleep_interruptible(0.5, stop_event):
                return False

        return False

    def _send_single_contact(
        self,
        page: Any,
        phone: str,
        message: str,
        stop_event: threading.Event,
    ) -> Tuple[str, str]:
        """
        Navigate to WhatsApp Web send URL for a single phone and dispatch the message.
        Returns (status, error_message) where status is 'SENT' | 'INVALID_NUMBER' | 'ERROR' | 'STOPPED'.
        """
        encoded_text = urllib.parse.quote(message, safe="")
        url = f"https://web.whatsapp.com/send?phone={phone}&text={encoded_text}"

        try:
            page.goto(url, wait_until="domcontentloaded", timeout=45000)
        except Exception as exc:
            return "ERROR", f"Errore apertura chat: {exc}"

        ready_deadline = time.monotonic() + 35.0
        send_btn = None
        compose_box = None

        while time.monotonic() < ready_deadline:
            if stop_event.is_set():
                return "STOPPED", "Interrotto dall'utente"

            invalid_txt = _detect_invalid_number_popup(page)
            if invalid_txt:
                _dismiss_popup(page)
                sleep_interruptible(0.5, stop_event)
                return "INVALID_NUMBER", "Numero non registrato su WhatsApp"

            send_btn = _find_visible_selector(page, SEND_BUTTON_SELECTORS)
            if send_btn is not None:
                break

            compose_box = _find_visible_selector(page, COMPOSE_BOX_SELECTORS)
            if compose_box is not None:
                # Give WhatsApp a moment to render the Send icon after pre-filled text loads
                if not sleep_interruptible(1.0, stop_event):
                    return "STOPPED", "Interrotto dall'utente"
                send_btn = _find_visible_selector(page, SEND_BUTTON_SELECTORS)
                break

            if not sleep_interruptible(0.5, stop_event):
                return "STOPPED", "Interrotto dall'utente"

        if stop_event.is_set():
            return "STOPPED", "Interrotto dall'utente"

        if send_btn is None and compose_box is None:
            invalid_txt = _detect_invalid_number_popup(page)
            if invalid_txt:
                _dismiss_popup(page)
                return "INVALID_NUMBER", "Numero non registrato su WhatsApp"
            return "ERROR", "Timeout attesa caricamento chat o pulsante Invia"

        # Brief human-like pause (1-2s) before clicking Send
        if not sleep_interruptible(random.uniform(1.0, 2.0), stop_event):
            return "STOPPED", "Interrotto dall'utente"

        try:
            live_send_btn = _find_visible_selector(page, SEND_BUTTON_SELECTORS) or send_btn
            if live_send_btn is not None:
                live_send_btn.click(timeout=8000)
            elif compose_box is not None:
                compose_box.click(timeout=5000)
                page.keyboard.press("Enter")
            else:
                return "ERROR", "Pulsante Invia non disponibile"
        except Exception as exc:
            # Fallback: try pressing Enter inside footer compose box
            try:
                box = _find_visible_selector(page, COMPOSE_BOX_SELECTORS)
                if box is not None:
                    box.click(timeout=5000)
                    page.keyboard.press("Enter")
                else:
                    return "ERROR", f"Click Invia fallito: {exc}"
            except Exception as exc2:
                return "ERROR", f"Invio fallito: {exc2}"

        # Wait 2.5-4.0s after sending so WhatsApp Web dispatches the message cleanly
        if not sleep_interruptible(random.uniform(2.5, 4.0), stop_event):
            return "SENT", ""

        return "SENT", ""

    def _run_playwright_job(
        self,
        _manager: "WhatsAppJobManager",
        config: Dict[str, Any],
        stop_event: threading.Event,
    ) -> None:
        contacts: List[Dict[str, Any]] = config["contacts"]
        template: str = str(config["template"])
        name_col: Optional[str] = config.get("name_col")
        replace_placeholders: bool = bool(config.get("replace_placeholders", True))
        min_delay: float = max(1.0, float(config.get("min_delay", 8)))
        max_delay: float = max(min_delay, float(config.get("max_delay", 18)))
        long_pause_every: int = max(0, int(config.get("long_pause_every", 20)))
        log_path = self._get_log_path()

        ephemeral_context = None
        is_cdp = False

        try:
            ephemeral_context, page, is_cdp, mode_label = self._launch_browser_for_job()
            self.update_state(
                browser_mode=mode_label,
                status_message=f"{mode_label} pronto. Verifica accesso a WhatsApp Web...",
            )

            if "web.whatsapp.com" not in (page.url or ""):
                page.goto("https://web.whatsapp.com", wait_until="domcontentloaded", timeout=60000)

            logged_in = self._wait_for_whatsapp_login(page, stop_event, timeout_sec=240.0)
            if not logged_in:
                if stop_event.is_set():
                    self.update_state(state="stopped", status_message="Invio interrotto durante il login.")
                else:
                    self.update_state(
                        state="error",
                        status_message="Timeout login WhatsApp Web (4 minuti scaduti). Riprova e inquadra il QR code.",
                    )
                return

            self.update_state(
                state="running",
                status_message="WhatsApp Web connesso! Inizio invio messaggi...",
            )

            sent_since_start = 0

            for idx, contact in enumerate(contacts):
                if stop_event.is_set():
                    break

                source_id = str(contact.get("source_id") or contact.get("id") or "").strip()
                phone = str(contact.get("phone") or "").strip()
                raw_phone = str(contact.get("raw_phone") or phone).strip()
                name = str(contact.get("name") or "").strip()
                row = contact.get("row") or {}
                custom_msg = contact.get("custom_message")
                if isinstance(custom_msg, str) and custom_msg.strip():
                    rendered_msg = custom_msg
                else:
                    rendered_msg = render_message(
                        template=template,
                        row=row,
                        name_col=name_col,
                        replace_placeholders=replace_placeholders,
                    )

                self.update_state(
                    state="running",
                    current_index=idx + 1,
                    countdown_seconds=0,
                    current_contact={"name": name, "phone": phone, "raw_phone": raw_phone, "source_id": source_id},
                    status_message=f"Invio {idx + 1}/{len(contacts)}: {name or phone} ({phone})...",
                )

                status, err_msg = self._send_single_contact(page, phone, rendered_msg, stop_event)

                if status == "STOPPED":
                    break

                log_entry = append_log_entry(
                    phone=phone,
                    raw_phone=raw_phone,
                    name=name,
                    status=status,
                    message=rendered_msg,
                    error=err_msg,
                    log_path=log_path,
                )
                result_item = dict(log_entry)
                if source_id:
                    result_item["source_id"] = source_id

                counter_field = None
                if status == "SENT":
                    counter_field = "sent"
                    sent_since_start += 1
                elif status == "INVALID_NUMBER":
                    counter_field = "invalid_number"
                else:
                    counter_field = "errors"

                self.append_result(result_item, counter_field=counter_field)

                # Pause before next contact (if not the last one)
                is_last = idx >= len(contacts) - 1
                if not is_last and not stop_event.is_set():
                    if long_pause_every > 0 and sent_since_start > 0 and sent_since_start % long_pause_every == 0 and status == "SENT":
                        pause_sec = random.uniform(55.0, 65.0)
                        pause_label = f"Pausa lunga di sicurezza (dopo {sent_since_start} invii)"
                    else:
                        pause_sec = random.uniform(min_delay, max_delay)
                        pause_label = "Pausa casuale prima del prossimo invio"

                    def _on_tick(rem: float, label: str = pause_label) -> None:
                        sec_int = max(0, int(round(rem)))
                        self.update_state(
                            state="pausing",
                            countdown_seconds=sec_int,
                            status_message=f"{label}: {sec_int}s rimanenti...",
                        )

                    completed_pause = sleep_interruptible(pause_sec, stop_event, on_tick=_on_tick, step=0.5)
                    if not completed_pause:
                        break
        finally:
            # Never close the user's Chrome CDP browser! Only close fallback dedicated contexts.
            if ephemeral_context is not None and not is_cdp:
                try:
                    ephemeral_context.close()
                except Exception:
                    pass
