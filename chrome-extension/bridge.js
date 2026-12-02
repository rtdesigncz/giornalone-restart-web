// Content-script bridge connecting Giornalone web pages to the MV3 service worker
(function () {
  const PAGE_SOURCE = "GIORNALONE_WA_PAGE";
  const EXT_SOURCE = "GIORNALONE_WA_EXT";
  const EXT_VERSION = chrome.runtime.getManifest().version || "1.0.0";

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
    document.addEventListener("DOMContentLoaded", announceReady, { once: true });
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
