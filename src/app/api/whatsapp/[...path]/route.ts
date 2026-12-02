import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ENDPOINTS = new Set([
  "health",
  "parse-csv",
  "remap",
  "preview",
  "send",
  "status",
  "stop",
  "report",
  "log",
  "log/clear",
]);

function getBaseUrl(): string {
  const port = process.env.WHATSAPP_SERVICE_PORT || "5055";
  return `http://127.0.0.1:${port}/api`;
}

async function proxyRequest(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const { path } = await context.params;
  const subpath = (path || []).join("/");

  if (!ALLOWED_ENDPOINTS.has(subpath)) {
    return NextResponse.json({ error: "Endpoint non supportato." }, { status: 404 });
  }

  const targetUrl = `${getBaseUrl()}/${subpath}`;

  try {
    const headers: Record<string, string> = {};
    const contentType = req.headers.get("content-type");
    if (contentType) {
      headers["content-type"] = contentType;
    }

    const init: RequestInit = {
      method: req.method,
      headers,
      cache: "no-store",
    };

    if (req.method !== "GET" && req.method !== "HEAD") {
      const bodyBuffer = await req.arrayBuffer();
      if (bodyBuffer.byteLength > 0) {
        init.body = bodyBuffer;
      }
    }

    const upstream = await fetch(targetUrl, init);
    const respHeaders = new Headers();
    const upstreamContentType = upstream.headers.get("content-type");
    if (upstreamContentType) {
      respHeaders.set("content-type", upstreamContentType);
    }
    const contentDisposition = upstream.headers.get("content-disposition");
    if (contentDisposition) {
      respHeaders.set("content-disposition", contentDisposition);
    }

    const data = await upstream.arrayBuffer();
    return new NextResponse(data, {
      status: upstream.status,
      headers: respHeaders,
    });
  } catch {
    return NextResponse.json(
      {
        error:
          "Servizio locale WhatsApp non raggiungibile su 127.0.0.1:5055. Avvialo con 'npm run whatsapp:service'.",
        service_offline: true,
      },
      { status: 503 }
    );
  }
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  return proxyRequest(req, context);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  return proxyRequest(req, context);
}
