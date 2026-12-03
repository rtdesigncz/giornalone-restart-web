import { getWhatsAppServiceBase } from "./whatsappTemplates";
import {
  addBrowserSentPhones,
  clearBrowserSentPhones,
  loadBrowserSentPhones,
  triggerReportCsvDownload,
} from "./whatsappCsv";

export type WhatsAppEngineMode = "extension" | "python" | "offline";

export interface WhatsAppEngineInfo {
  mode: WhatsAppEngineMode;
  online: boolean;
  chromeSameWindow: boolean;
  chromeCdpConnected: boolean;
  label: string;
  version?: string;
  sentLogCount: number;
}

const PAGE_SOURCE = "GIORNALONE_WA_PAGE";
const EXT_SOURCE = "GIORNALONE_WA_EXT";

function callExtensionBridge<T = any>(
  action: string,
  payload?: any,
  timeoutMs = 1500
): Promise<{ ok: boolean; status?: number; data?: T; error?: string }> {
  if (typeof window === "undefined") {
    return Promise.resolve({ ok: false, error: "SSR" });
  }

  return new Promise((resolve) => {
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
    let settled = false;

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      resolve({ ok: false, error: "Extension timeout" });
    }, timeoutMs);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const msg = event.data;
      if (!msg || msg.source !== EXT_SOURCE || msg.requestId !== requestId) return;
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve({
        ok: Boolean(msg.ok),
        status: msg.status,
        data: msg.data,
        error: msg.error,
      });
    };

    window.addEventListener("message", onMessage);
    window.postMessage(
      {
        source: PAGE_SOURCE,
        requestId,
        action,
        payload,
      },
      window.location.origin
    );
  });
}

/** Detect best available engine: 1) Chrome Extension (zero setup), 2) Local Python service fallback */
export async function detectWhatsAppEngine(): Promise<WhatsAppEngineInfo> {
  // 1. Check Chrome Extension via content-script bridge
  const extPing = await callExtensionBridge("PING", undefined, 450);
  if (extPing.ok && extPing.data?.ok) {
    const logRes = await callExtensionBridge("GET_LOG", undefined, 1500);
    const extPhones: string[] = logRes.ok && Array.isArray(logRes.data?.sent_phones)
      ? logRes.data.sent_phones
      : [];
    const mergedCount = new Set([...Array.from(loadBrowserSentPhones()), ...extPhones]).size;
    return {
      mode: "extension",
      online: true,
      chromeSameWindow: true,
      chromeCdpConnected: true,
      label: `Estensione Chrome v${extPing.data.version || "1.0"} (stessa finestra)`,
      version: extPing.data.version,
      sentLogCount: mergedCount,
    };
  }

  // 2. Fallback: Local Python Flask + Playwright service
  try {
    const res = await fetch(`${getWhatsAppServiceBase()}/health`, { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      if (data?.ok) {
        return {
          mode: "python",
          online: true,
          chromeSameWindow: Boolean(data.chrome_same_window),
          chromeCdpConnected: Boolean(data.chrome_cdp_connected),
          label: "Servizio locale Python (127.0.0.1:5055)",
          sentLogCount: typeof data.sent_log_count === "number" ? data.sent_log_count : 0,
        };
      }
    }
  } catch {
    // Python service offline
  }

  return {
    mode: "offline",
    online: false,
    chromeSameWindow: false,
    chromeCdpConnected: false,
    label: "Estensione Chrome non installata",
    sentLogCount: loadBrowserSentPhones().size,
  };
}

export async function getWhatsAppStatus(mode: WhatsAppEngineMode): Promise<any | null> {
  if (mode === "extension") {
    const res = await callExtensionBridge("STATUS", undefined, 3000);
    if (res.ok && res.data) {
      // Mirror any sent phones into localStorage too
      const sentNow = (res.data.results || [])
        .filter((r: any) => r.status === "SENT" && r.phone)
        .map((r: any) => r.phone);
      if (sentNow.length > 0) addBrowserSentPhones(sentNow);
      return res.data;
    }
    return null;
  }

  if (mode === "python") {
    const res = await fetch(`${getWhatsAppServiceBase()}/status`, { cache: "no-store" });
    if (!res.ok) return null;
    return res.json();
  }

  return null;
}

export async function startWhatsAppSend(
  mode: WhatsAppEngineMode,
  payload: Record<string, any>
): Promise<{ ok: boolean; status?: any; error?: string; serviceOffline?: boolean }> {
  if (mode === "extension") {
    const res = await callExtensionBridge("START_SEND", payload, 5000);
    if (!res.ok) {
      return { ok: false, error: res.error || "Errore avvio invio tramite estensione Chrome." };
    }
    return { ok: true, status: res.data?.status };
  }

  if (mode === "python") {
    try {
      const res = await fetch(`${getWhatsAppServiceBase()}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        return {
          ok: false,
          error: data.error || "Errore avvio invio.",
          serviceOffline: Boolean(data.service_offline),
        };
      }
      return { ok: true, status: data.status };
    } catch {
      return {
        ok: false,
        error: "Servizio locale non raggiungibile.",
        serviceOffline: true,
      };
    }
  }

  return {
    ok: false,
    error: "Installa l'estensione Chrome del Giornalone per inviare automaticamente.",
    serviceOffline: true,
  };
}

export async function stopWhatsAppSend(mode: WhatsAppEngineMode): Promise<any | null> {
  if (mode === "extension") {
    const res = await callExtensionBridge("STOP", undefined, 3000);
    return res.ok ? res.data?.status : null;
  }
  if (mode === "python") {
    try {
      const res = await fetch(`${getWhatsAppServiceBase()}/stop`, { method: "POST" });
      const data = await res.json();
      return res.ok ? data.status : null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function getWhatsAppSentPhones(mode: WhatsAppEngineMode): Promise<Set<string>> {
  const local = loadBrowserSentPhones();
  if (mode === "extension") {
    const res = await callExtensionBridge("GET_LOG", undefined, 2000);
    if (res.ok && Array.isArray(res.data?.sent_phones)) {
      res.data.sent_phones.forEach((p: string) => local.add(p));
    }
  }
  return local;
}

export async function getWhatsAppSentSourceIds(mode: WhatsAppEngineMode): Promise<Set<string>> {
  const ids = new Set<string>();
  if (mode === "extension") {
    const res = await callExtensionBridge("GET_LOG", undefined, 2000);
    if (res.ok && Array.isArray(res.data?.sent_source_ids)) {
      res.data.sent_source_ids.forEach((id: string) => {
        if (id) ids.add(String(id));
      });
    }
  }
  return ids;
}

export async function clearWhatsAppSentLog(mode: WhatsAppEngineMode): Promise<boolean> {
  clearBrowserSentPhones();
  if (mode === "extension") {
    const res = await callExtensionBridge("CLEAR_LOG", undefined, 2000);
    return res.ok;
  }
  if (mode === "python") {
    try {
      const res = await fetch(`${getWhatsAppServiceBase()}/log/clear`, { method: "POST" });
      return res.ok;
    } catch {
      return false;
    }
  }
  return true;
}

export function downloadWhatsAppReport(mode: WhatsAppEngineMode, results: any[]): void {
  if (mode === "python" && results.length === 0) {
    window.location.href = `${getWhatsAppServiceBase()}/report`;
    return;
  }
  triggerReportCsvDownload(results);
}
