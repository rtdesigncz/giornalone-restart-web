import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

/**
 * Mark one or many records as WhatsApp-sent immediately after confirmed send.
 * Supports single `{ source_type, source_id, timestamp? }` or batch `{ items: [...] }`.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const items: Array<{ source_type: string; source_id: string; timestamp?: string }> =
      Array.isArray(body?.items)
        ? body.items
        : body?.source_type && body?.source_id
        ? [{ source_type: body.source_type, source_id: body.source_id, timestamp: body.timestamp }]
        : [];

    if (items.length === 0) {
      return NextResponse.json({ ok: true, updated: 0 });
    }

    const supabase = getSupabase();
    let updated = 0;

    for (const item of items) {
      const sourceType = String(item.source_type || "").trim();
      const sourceId = String(item.source_id || "").trim();
      if (!sourceId || sourceType === "csv") continue;

      if (sourceType === "appointments") {
        const { error } = await supabase
          .from("entries")
          .update({ whatsapp_sent: true })
          .eq("id", sourceId);
        if (!error) updated++;
      } else if (sourceType === "medical") {
        const { error } = await supabase
          .from("medical_appointments")
          .update({ whatsapp_sent: true })
          .eq("id", sourceId);
        if (!error) updated++;
      } else if (sourceType === "pass") {
        const ts = item.timestamp || new Date().toISOString();
        // Only fill whatsapp_sent_date if still NULL so we never overwrite an older real timestamp
        const { error } = await supabase
          .from("pass_items")
          .update({ whatsapp_sent_date: ts })
          .eq("id", sourceId)
          .is("whatsapp_sent_date", null);
        if (!error) updated++;
      }
    }

    return NextResponse.json({ ok: true, updated });
  } catch (err: any) {
    console.error("whatsapp-mark-sent error:", err);
    return NextResponse.json({ error: err?.message || "Errore aggiornamento stato invio" }, { status: 500 });
  }
}
