// Giornalone Restart - WhatsApp Web Automation Service Worker (MV3)

const SENT_LOG_STORAGE_KEY = "giornalone_wa_ext_sent_log_v1";
const SYNCED_IDS_STORAGE_KEY = "giornalone_wa_ext_synced_ids_v1";

function inferSourceTypeFromEntry(entry) {
  if (entry.source_type && entry.source_type !== "csv") return entry.source_type;
  const msg = String(entry.message || "").toLowerCase();
  if (msg.includes("certificato medico")) return "medical";
  if (msg.includes("affidato un pass") || msg.includes("pass da donare")) return "pass";
  if (msg.includes("ricordiamo l'appuntamento")) return "appointments";
  return "";
}

async function getSyncedIdsSet() {
  try {
    const res = await chrome.storage.local.get(SYNCED_IDS_STORAGE_KEY);
    return new Set(Array.isArray(res[SYNCED_IDS_STORAGE_KEY]) ? res[SYNCED_IDS_STORAGE_KEY] : []);
  } catch {
    return new Set();
  }
}

async function addSyncedIds(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return;
  try {
    const set = await getSyncedIdsSet();
    for (const id of ids) {
      if (id) set.add(String(id));
    }
    const arr = Array.from(set).slice(-5000);
    await chrome.storage.local.set({ [SYNCED_IDS_STORAGE_KEY]: arr });
  } catch (_) {}
}

/** Push a single confirmed SENT record immediately to the Giornalone tab even while it is in background */
async function pushSyncToOriginTab(originTabId, item) {
  if (!originTabId || !item || !item.source_id || !item.source_type || item.source_type === "csv") {
    return false;
  }
  return new Promise((resolve) => {
    try {
      chrome.tabs.sendMessage(
        originTabId,
        { type: "SYNC_SENT_RECORDS", items: [item] },
        (resp) => {
          if (chrome.runtime.lastError || !resp || !resp.ok) {
            resolve(false);
            return;
          }
          addSyncedIds([item.source_id]).then(() => resolve(true));
        }
      );
    } catch {
      resolve(false);
    }
  });
}

function createInitialState() {
  return {
    state: "idle", // idle | starting | waiting_qr | running | pausing | stopping | completed | stopped | error
    is_running: false,
    status_message: "Pronto per l'invio.",
    browser_mode: "Estensione Chrome (scheda nella stessa finestra)",
    chrome_cdp_connected: true,
    job_type: "csv",
    current_index: 0,
    total: 0,
    sent: 0,
    invalid_number: 0,
    errors: 0,
    countdown_seconds: 0,
    current_contact: null,
    results: [],
    has_report: false,
    started_at: null,
    finished_at: null,
    limit: null,
  };
}

let jobState = createInitialState();
let stopRequested = false;

function nowIsoLocal() {
  return new Date().toISOString();
}

function randomBetween(min, max) {
  return min + Math.random() * Math.max(0, max - min);
}

/** Interruptible sleep in 500ms steps checking stopRequested & keeping MV3 SW alive */
async function sleepInterruptible(seconds, onTick) {
  const end = Date.now() + Math.max(0, seconds * 1000);
  while (true) {
    if (stopRequested) return false;
    const remMs = end - Date.now();
    if (remMs <= 0) {
      if (onTick) onTick(0);
      return true;
    }
    if (onTick) onTick(remMs / 1000);
    // Lightweight Chrome API call every ~5s keeps MV3 worker alive during long pauses
    if (Math.floor(remMs / 500) % 10 === 0) {
      try {
        await chrome.runtime.getPlatformInfo();
      } catch (_) {}
    }
    await new Promise((r) => setTimeout(r, Math.min(500, remMs)));
  }
}

/** Mirror of core.py / whatsappTemplates.ts template rendering */
function renderMessage(template, row, nameCol, replacePlaceholders) {
  if (!template) return "";
  if (!replacePlaceholders) return template;

  const rowDict = row || {};
  const lowerMap = {};
  for (const [k, v] of Object.entries(rowDict)) {
    lowerMap[String(k).trim().toLowerCase()] = String(v ?? "").trim();
  }

  let mappedName = "";
  if (nameCol && nameCol in rowDict) {
    mappedName = String(rowDict[nameCol] ?? "").trim();
  } else if (nameCol && String(nameCol).trim().toLowerCase() in lowerMap) {
    mappedName = lowerMap[String(nameCol).trim().toLowerCase()];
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

async function getSentLog() {
  try {
    const res = await chrome.storage.local.get(SENT_LOG_STORAGE_KEY);
    return Array.isArray(res[SENT_LOG_STORAGE_KEY]) ? res[SENT_LOG_STORAGE_KEY] : [];
  } catch {
    return [];
  }
}

async function appendSentLog(entry) {
  try {
    const list = await getSentLog();
    list.push(entry);
    // Cap storage at last 5000 entries to stay super fast
    const trimmed = list.length > 5000 ? list.slice(-5000) : list;
    await chrome.storage.local.set({ [SENT_LOG_STORAGE_KEY]: trimmed });
  } catch (_) {}
}

/** Find or open a WhatsApp Web tab inside the exact same Chrome window */
async function ensureWhatsAppTab(windowId) {
  const existing = await chrome.tabs.query({
    windowId,
    url: ["https://web.whatsapp.com/*"],
  });
  if (existing && existing.length > 0) {
    const tab = existing[0];
    await chrome.tabs.update(tab.id, { active: true });
    return tab.id;
  }

  const created = await chrome.tabs.create({
    windowId,
    url: "https://web.whatsapp.com",
    active: true,
  });
  return created.id;
}

/** Wait until tab reaches status === "complete" or timeout */
async function waitForTabComplete(tabId, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (stopRequested) return false;
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab && tab.status === "complete") return true;
    } catch {
      return false;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  return true;
}

/** Execute a check inside the WhatsApp Web tab to see login / QR state */
async function probeWhatsAppLoginState(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const isVisible = (el) => {
          if (!el) return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };
        const loginSelectors = [
          "#pane-side",
          '[data-testid="chat-list"]',
          'div[aria-label="Lista chat"]',
          'div[aria-label="Chat list"]',
          '[data-testid="chatlist-header"]',
        ];
        for (const sel of loginSelectors) {
          const el = document.querySelector(sel);
          if (isVisible(el)) return { loggedIn: true, qrVisible: false };
        }
        const qrSelectors = [
          'canvas[aria-label*="Scan"]',
          'canvas[aria-label*="Scansiona"]',
          '[data-testid="qrcode"]',
          'div[data-ref] canvas',
        ];
        for (const sel of qrSelectors) {
          const el = document.querySelector(sel);
          if (isVisible(el)) return { loggedIn: false, qrVisible: true };
        }
        return { loggedIn: false, qrVisible: false };
      },
    });
    return results && results[0] && results[0].result
      ? results[0].result
      : { loggedIn: false, qrVisible: false };
  } catch {
    return { loggedIn: false, qrVisible: false };
  }
}

/** Probe chat state inside WhatsApp Web tab: invalid popup vs send button / compose box */
async function probeWhatsAppChatReady(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const isVisible = (el) => {
          if (!el) return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };

        const invalidPhrases = [
          "non è valido",
          "url is invalid",
          "non è su whatsapp",
          "isn't on whatsapp",
          "not on whatsapp",
          "numero di telefono condiviso tramite url non è valido",
          "phone number shared via url is invalid",
        ];

        const popupContainers = [
          'div[data-animate-modal-popup="true"]',
          'div[role="dialog"]',
          '[data-testid="popup-contents"]',
          '[data-testid="confirm-popup"]',
        ];

        for (const sel of popupContainers) {
          const nodes = document.querySelectorAll(sel);
          for (const node of nodes) {
            if (!isVisible(node)) continue;
            const txt = (node.innerText || "").toLowerCase();
            for (const phrase of invalidPhrases) {
              if (txt.includes(phrase)) {
                // Try closing popup cleanly
                const okBtn =
                  node.querySelector('[data-testid="popup-controls-ok"]') ||
                  Array.from(node.querySelectorAll("button")).find((b) =>
                    /^(ok|chiudi|close)$/i.test((b.innerText || "").trim())
                  );
                if (okBtn) okBtn.click();
                return { status: "invalid_popup" };
              }
            }
          }
        }

        const sendSelectors = [
          'button[aria-label="Invia"]',
          'button[aria-label="Send"]',
          '[data-testid="compose-btn-send"]',
        ];
        for (const sel of sendSelectors) {
          const el = document.querySelector(sel);
          if (isVisible(el)) return { status: "send_button_ready" };
        }
        // Check icon-based buttons
        const sendIcon =
          document.querySelector('span[data-icon="send"]') ||
          document.querySelector('span[data-icon="wds-ic-send-filled"]');
        if (sendIcon) {
          const btn = sendIcon.closest("button");
          if (isVisible(btn || sendIcon)) return { status: "send_button_ready" };
        }

        const composeSelectors = [
          'footer div[contenteditable="true"][role="textbox"]',
          'footer div[contenteditable="true"]',
          'footer [role="textbox"]',
        ];
        for (const sel of composeSelectors) {
          const el = document.querySelector(sel);
          if (isVisible(el)) return { status: "compose_ready" };
        }

        return { status: "loading" };
      },
    });
    return results && results[0] && results[0].result
      ? results[0].result
      : { status: "loading" };
  } catch {
    return { status: "loading" };
  }
}

/** Click the Send button (or press Enter in footer compose box as fallback) */
async function triggerWhatsAppSend(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const isVisible = (el) => {
          if (!el) return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };

        const sendSelectors = [
          'button[aria-label="Invia"]',
          'button[aria-label="Send"]',
          '[data-testid="compose-btn-send"]',
        ];
        for (const sel of sendSelectors) {
          const el = document.querySelector(sel);
          if (isVisible(el)) {
            el.click();
            return { clicked: true, method: sel };
          }
        }

        const sendIcon =
          document.querySelector('span[data-icon="send"]') ||
          document.querySelector('span[data-icon="wds-ic-send-filled"]');
        if (sendIcon) {
          const target = sendIcon.closest("button") || sendIcon;
          if (isVisible(target)) {
            target.click();
            return { clicked: true, method: "data-icon" };
          }
        }

        const compose =
          document.querySelector('footer div[contenteditable="true"][role="textbox"]') ||
          document.querySelector('footer div[contenteditable="true"]') ||
          document.querySelector('footer [role="textbox"]');
        if (isVisible(compose)) {
          compose.focus();
          const evInit = {
            key: "Enter",
            code: "Enter",
            keyCode: 13,
            which: 13,
            bubbles: true,
            cancelable: true,
          };
          compose.dispatchEvent(new KeyboardEvent("keydown", evInit));
          compose.dispatchEvent(new KeyboardEvent("keypress", evInit));
          compose.dispatchEvent(new KeyboardEvent("keyup", evInit));
          return { clicked: true, method: "enter_fallback" };
        }

        return { clicked: false, error: "Pulsante Invia non trovato" };
      },
    });
    return results && results[0] && results[0].result
      ? results[0].result
      : { clicked: false, error: "Impossibile eseguire click nella scheda WhatsApp" };
  } catch (err) {
    return { clicked: false, error: String(err) };
  }
}

async function runSendJob(config, originWindowId, originTabId) {
  const contacts = config.contacts;
  const template = String(config.template || "");
  const nameCol = config.name_col || "nome";
  const replacePlaceholders = config.replace_placeholders !== false;
  const minDelay = Math.max(1, Number(config.min_delay) || 8);
  const maxDelay = Math.max(minDelay, Number(config.max_delay) || 18);
  const longPauseEvery = Math.max(0, Number(config.long_pause_every) || 20);

  let waTabId = null;

  try {
    jobState.state = "starting";
    jobState.status_message = "Apertura scheda WhatsApp Web nella stessa finestra di Chrome...";
    waTabId = await ensureWhatsAppTab(originWindowId);

    // Wait up to 4 minutes for WhatsApp Web login
    const loginDeadline = Date.now() + 240 * 1000;
    let loggedIn = false;
    let qrShown = false;

    while (Date.now() < loginDeadline) {
      if (stopRequested) break;
      const probe = await probeWhatsAppLoginState(waTabId);
      if (probe.loggedIn) {
        loggedIn = true;
        break;
      }
      if (probe.qrVisible && !qrShown) {
        qrShown = true;
        jobState.state = "waiting_qr";
        jobState.status_message =
          "QR Code rilevato nella scheda WhatsApp Web! Inquadralo dal telefono (Dispositivi collegati -> Collega un dispositivo).";
      } else if (!qrShown) {
        jobState.state = "waiting_qr";
        jobState.status_message =
          "Attesa caricamento WhatsApp Web nella scheda... Se compare il QR code, inquadralo dal telefono.";
      }
      const ok = await sleepInterruptible(0.5);
      if (!ok) break;
    }

    if (stopRequested) {
      jobState.state = "stopped";
      jobState.status_message = "Invio interrotto durante il login.";
      return;
    }

    if (!loggedIn) {
      jobState.state = "error";
      jobState.status_message =
        "Timeout attesa WhatsApp Web (4 minuti). Verifica la scheda WhatsApp Web e riprova.";
      return;
    }

    jobState.state = "running";
    jobState.status_message = "WhatsApp Web connesso! Inizio invio messaggi...";

    let sentSinceStart = 0;

    for (let idx = 0; idx < contacts.length; idx++) {
      if (stopRequested) break;

      const contact = contacts[idx];
      const sourceId = String(contact.source_id || contact.id || "").trim();
      const phone = String(contact.phone || "").trim();
      const rawPhone = String(contact.raw_phone || phone).trim();
      const name = String(contact.name || "").trim();
      const renderedMsg =
        typeof contact.custom_message === "string" && contact.custom_message.trim()
          ? contact.custom_message
          : renderMessage(template, contact.row, nameCol, replacePlaceholders);

      jobState.state = "running";
      jobState.current_index = idx + 1;
      jobState.countdown_seconds = 0;
      jobState.current_contact = { name, phone, raw_phone: rawPhone, source_id: sourceId };
      jobState.status_message = `Invio ${idx + 1}/${contacts.length}: ${name || phone} (${phone})...`;

      const targetUrl = `https://web.whatsapp.com/send?phone=${encodeURIComponent(
        phone
      )}&text=${encodeURIComponent(renderedMsg)}`;

      let outcomeStatus = "ERROR";
      let outcomeError = "";

      try {
        await chrome.tabs.update(waTabId, { url: targetUrl, active: true });
        await waitForTabComplete(waTabId, 20000);

        // Wait up to 35s for invalid popup or send button / compose box
        const chatDeadline = Date.now() + 35 * 1000;
        let chatReady = "loading";

        while (Date.now() < chatDeadline) {
          if (stopRequested) {
            chatReady = "stopped";
            break;
          }
          const probe = await probeWhatsAppChatReady(waTabId);
          if (probe.status === "invalid_popup") {
            chatReady = "invalid_popup";
            break;
          }
          if (probe.status === "send_button_ready") {
            chatReady = "send_button_ready";
            break;
          }
          if (probe.status === "compose_ready") {
            const ok = await sleepInterruptible(1.0);
            if (!ok) {
              chatReady = "stopped";
              break;
            }
            const recheck = await probeWhatsAppChatReady(waTabId);
            chatReady = recheck.status === "invalid_popup" ? "invalid_popup" : "compose_ready";
            break;
          }
          const ok = await sleepInterruptible(0.5);
          if (!ok) {
            chatReady = "stopped";
            break;
          }
        }

        if (chatReady === "stopped" || stopRequested) {
          break;
        }

        if (chatReady === "invalid_popup") {
          outcomeStatus = "INVALID_NUMBER";
          outcomeError = "Numero non registrato su WhatsApp";
        } else if (chatReady === "send_button_ready" || chatReady === "compose_ready") {
          // Human-like pre-send pause (1-2s)
          const preOk = await sleepInterruptible(randomBetween(1.0, 2.0));
          if (!preOk) break;

          const clickRes = await triggerWhatsAppSend(waTabId);
          if (clickRes.clicked) {
            outcomeStatus = "SENT";
            outcomeError = "";
            // Wait 2.5-4.0s after clicking Send so WhatsApp Web dispatches cleanly
            await sleepInterruptible(randomBetween(2.5, 4.0));
          } else {
            outcomeStatus = "ERROR";
            outcomeError = clickRes.error || "Click Invia non riuscito";
          }
        } else {
          outcomeStatus = "ERROR";
          outcomeError = "Timeout attesa caricamento chat o pulsante Invia";
        }
      } catch (err) {
        outcomeStatus = "ERROR";
        outcomeError = `Errore scheda WhatsApp: ${err}`;
      }

      if (stopRequested && outcomeStatus === "ERROR" && !outcomeError) {
        break;
      }

      const resultItem = {
        timestamp: nowIsoLocal(),
        phone,
        raw_phone: rawPhone,
        name,
        status: outcomeStatus,
        message: renderedMsg,
        error: outcomeError,
      };
      if (sourceId) {
        resultItem.source_id = sourceId;
        resultItem.source_type = jobState.job_type || "csv";
      }

      jobState.results.push(resultItem);
      jobState.has_report = true;
      await appendSentLog(resultItem);

      if (outcomeStatus === "SENT") {
        jobState.sent += 1;
        sentSinceStart += 1;
        // Immediately mark as sent in Supabase via Giornalone tab (works even while tab is backgrounded!)
        if (sourceId && jobState.job_type && jobState.job_type !== "csv") {
          await pushSyncToOriginTab(originTabId, {
            source_type: jobState.job_type,
            source_id: sourceId,
            timestamp: resultItem.timestamp,
          });
        }
      } else if (outcomeStatus === "INVALID_NUMBER") {
        jobState.invalid_number += 1;
      } else {
        jobState.errors += 1;
      }

      // Pause before next contact
      const isLast = idx >= contacts.length - 1;
      if (!isLast && !stopRequested) {
        let pauseSec;
        let pauseLabel;
        if (
          longPauseEvery > 0 &&
          sentSinceStart > 0 &&
          sentSinceStart % longPauseEvery === 0 &&
          outcomeStatus === "SENT"
        ) {
          pauseSec = randomBetween(55, 65);
          pauseLabel = `Pausa lunga di sicurezza (dopo ${sentSinceStart} invii)`;
        } else {
          pauseSec = randomBetween(minDelay, maxDelay);
          pauseLabel = "Pausa casuale prima del prossimo invio";
        }

        const pauseOk = await sleepInterruptible(pauseSec, (rem) => {
          const secInt = Math.max(0, Math.round(rem));
          jobState.state = "pausing";
          jobState.countdown_seconds = secInt;
          jobState.status_message = `${pauseLabel}: ${secInt}s rimanenti...`;
        });
        if (!pauseOk) break;
      }
    }
  } catch (err) {
    jobState.state = "error";
    jobState.status_message = `Errore imprevisto: ${err}`;
  } finally {
    jobState.is_running = false;
    jobState.countdown_seconds = 0;
    jobState.current_contact = null;
    jobState.finished_at = nowIsoLocal();

    if (
      ["starting", "waiting_qr", "running", "pausing", "stopping"].includes(jobState.state)
    ) {
      if (stopRequested) {
        jobState.state = "stopped";
        jobState.status_message = `Invio interrotto dall'utente. Inviati: ${jobState.sent}/${jobState.total}.`;
      } else {
        jobState.state = "completed";
        jobState.status_message = `Invio completato! Inviati: ${jobState.sent}, Non su WhatsApp: ${jobState.invalid_number}, Errori: ${jobState.errors}.`;
      }
    }

    // Bring user back to the Giornalone tab cleanly when finished
    if (originTabId) {
      try {
        await chrome.tabs.update(originTabId, { active: true });
      } catch (_) {}
    }
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { action, payload } = message || {};

  if (action === "STATUS") {
    getSentLog().then((log) => {
      const sentPhones = new Set(
        log.filter((e) => e.status === "SENT" && e.phone).map((e) => e.phone)
      );
      sendResponse({
        ok: true,
        data: {
          ...jobState,
          results: [...jobState.results],
          sent_log_count: sentPhones.size,
        },
      });
    });
    return true;
  }

  if (action === "STOP") {
    if (jobState.is_running) {
      stopRequested = true;
      jobState.state = "stopping";
      jobState.status_message = "Interruzione richiesta... chiusura pulita in corso.";
    }
    sendResponse({ ok: true, data: { stopping: true, status: { ...jobState } } });
    return false;
  }

  if (action === "START_SEND") {
    if (jobState.is_running) {
      sendResponse({
        ok: false,
        status: 409,
        error: "Un invio è già in corso. Attendi il completamento o ferma quello attivo.",
      });
      return false;
    }

    const cfg = payload || {};
    let contacts = Array.isArray(cfg.contacts) ? [...cfg.contacts] : [];
    const limit = Number(cfg.limit);
    if (Number.isInteger(limit) && limit > 0) {
      contacts = contacts.slice(0, limit);
    }

    if (contacts.length === 0) {
      sendResponse({ ok: false, status: 400, error: "Nessun contatto selezionato per l'invio." });
      return false;
    }

    const template = String(cfg.template || "").trim();
    const hasCustom = contacts.every(
      (c) => typeof c.custom_message === "string" && c.custom_message.trim()
    );
    if (!template && !hasCustom) {
      sendResponse({ ok: false, status: 400, error: "Inserisci il testo del messaggio." });
      return false;
    }

    stopRequested = false;
    jobState = createInitialState();
    jobState.state = "starting";
    jobState.is_running = true;
    jobState.total = contacts.length;
    jobState.started_at = nowIsoLocal();
    jobState.limit = Number.isInteger(limit) && limit > 0 ? limit : null;
    jobState.job_type = String(cfg.job_type || "csv");
    jobState.status_message = "Avvio scheda WhatsApp Web nella stessa finestra...";

    const originWindowId = sender && sender.tab ? sender.tab.windowId : undefined;
    const originTabId = sender && sender.tab ? sender.tab.id : undefined;

    // Start async loop without blocking sendResponse
    runSendJob({ ...cfg, contacts }, originWindowId, originTabId);

    sendResponse({
      ok: true,
      status: 202,
      data: { started: true, status: { ...jobState } },
    });
    return false;
  }

  if (action === "GET_LOG") {
    getSentLog().then((entries) => {
      const sentEntries = entries.filter((e) => e.status === "SENT");
      const sentPhones = Array.from(
        new Set(sentEntries.filter((e) => e.phone).map((e) => e.phone))
      );
      const sentSourceIds = Array.from(
        new Set(sentEntries.filter((e) => e.source_id).map((e) => String(e.source_id)))
      );
      sendResponse({
        ok: true,
        data: {
          sent_phones: sentPhones,
          sent_source_ids: sentSourceIds,
          sent_count: sentPhones.length,
          entries: entries.slice(-200),
        },
      });
    });
    return true;
  }

  if (action === "GET_UNSYNCED_RECORDS") {
    Promise.all([getSentLog(), getSyncedIdsSet()]).then(([entries, syncedSet]) => {
      const seen = new Set();
      const unsynced = [];
      for (const e of entries) {
        if (e.status !== "SENT" || !e.source_id) continue;
        const sid = String(e.source_id);
        if (syncedSet.has(sid) || seen.has(sid)) continue;
        const st = inferSourceTypeFromEntry(e);
        if (!st) continue;
        seen.add(sid);
        unsynced.push({
          source_type: st,
          source_id: sid,
          timestamp: e.timestamp || nowIsoLocal(),
        });
      }
      sendResponse({ ok: true, data: { items: unsynced } });
    });
    return true;
  }

  if (action === "ACK_SYNCED_RECORDS") {
    const ids = payload && Array.isArray(payload.source_ids) ? payload.source_ids : [];
    addSyncedIds(ids).then(() => {
      sendResponse({ ok: true, data: { acked: ids.length } });
    });
    return true;
  }

  if (action === "CLEAR_LOG") {
    chrome.storage.local.set({ [SENT_LOG_STORAGE_KEY]: [] }).then(() => {
      sendResponse({ ok: true, data: { cleared: true, sent_count: 0 } });
    });
    return true;
  }

  sendResponse({ ok: false, error: "Azione estensione non riconosciuta." });
  return false;
});
