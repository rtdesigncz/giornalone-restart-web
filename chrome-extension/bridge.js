// Content-script bridge connecting Giornalone web pages to the MV3 service worker
(function () {
  const PAGE_SOURCE = "GIORNALONE_WA_PAGE";
  const EXT_SOURCE = "GIORNALONE_WA_EXT";
  const EXT_VERSION = chrome.runtime.getManifest().version || "1.1.0";

  async function syncRecordsToServer(items) {
    if (!Array.isArray(items) || items.length === 0) return { ok: true, updated: 0 };
    try {
      const res = await fetch("/api/whatsapp-mark-sent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      if (!res.ok) return { ok: false, updated: 0 };
      const data = await res.json().catch(() => ({}));
      return { ok: true, updated: Number(data.updated || 0) };
    } catch {
      return { ok: false, updated: 0 };
    }
  }

  // Receive instant sync pushes from background.js even when this tab is in the background!
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.type !== "SYNC_SENT_RECORDS") return false;
    syncRecordsToServer(msg.items).then((result) => {
      if (result.ok) {
        window.postMessage(
          {
            source: EXT_SOURCE,
            type: "RECORDS_SYNCED",
            items: msg.items,
            updated: result.updated,
          },
          window.location.origin
        );
      }
      sendResponse(result);
    });
    return true;
  });

  // Auto-reconcile any pending/unsynced SENT records stored in extension storage when Giornalone loads
  function reconcileUnsyncedOnLoad() {
    try {
      chrome.runtime.sendMessage({ action: "GET_UNSYNCED_RECORDS" }, async (res) => {
        if (chrome.runtime.lastError || !res || !res.ok) return;
        const items = res.data && Array.isArray(res.data.items) ? res.data.items : [];
        if (items.length === 0) return;
        const syncRes = await syncRecordsToServer(items);
        if (syncRes.ok) {
          const syncedIds = items.map((i) => i.source_id).filter(Boolean);
          chrome.runtime.sendMessage({ action: "ACK_SYNCED_RECORDS", payload: { source_ids: syncedIds } });
          window.postMessage(
            {
              source: EXT_SOURCE,
              type: "RECORDS_SYNCED",
              items,
              updated: syncRes.updated,
            },
            window.location.origin
          );
        }
      });
    } catch (_) {}
  }

  // Announce extension presence to the page immediately and on DOMContentLoaded
  function announceReady() {
    window.postMessage(
      {
        source: EXT_SOURCE,
        type: "READY",
        version: EXT_VERSION,
      },
      window.location.origin
    );
  }

  announceReady();
  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        announceReady();
        reconcileUnsyncedOnLoad();
      },
      { once: true }
    );
  } else {
    reconcileUnsyncedOnLoad();
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== PAGE_SOURCE || !msg.requestId) return;

    const { requestId, action, payload } = msg;

    if (action === "PING") {
      window.postMessage(
        {
          source: EXT_SOURCE,
          requestId,
          ok: true,
          data: {
            ok: true,
            version: EXT_VERSION,
            mode: "extension",
            chrome_same_window: true,
            chrome_cdp_connected: true,
            chrome_mode_label: "Estensione Chrome attiva (scheda nella stessa finestra)",
          },
        },
        window.location.origin
      );
      return;
    }

    try {
      chrome.runtime.sendMessage({ action, payload }, (response) => {
        const lastErr = chrome.runtime.lastError;
        if (lastErr) {
          window.postMessage(
            {
              source: EXT_SOURCE,
              requestId,
              ok: false,
              error: lastErr.message || "Errore comunicazione con l'estensione Chrome.",
            },
            window.location.origin
          );
          return;
        }
        window.postMessage(
          {
            source: EXT_SOURCE,
            requestId,
            ok: Boolean(response && response.ok),
            status: response && response.status ? response.status : 200,
            data: response && response.data !== undefined ? response.data : response,
            error: response && response.error ? response.error : undefined,
          },
          window.location.origin
        );
      });
    } catch (err) {
      window.postMessage(
        {
          source: EXT_SOURCE,
          requestId,
          ok: false,
          error: String(err),
        },
        window.location.origin
      );
    }
  });
})();
