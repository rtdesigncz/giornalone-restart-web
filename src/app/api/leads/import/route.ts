export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { cleanFacebookPhone } from "@/lib/facebookLeadsCsv";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SB_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

interface IncomingLead {
  nome?: string | null;
  cognome?: string | null;
  telefono?: string | null;
  scadenza?: string | null;
  tipo_abbonamento_corrente?: string | null;
  note?: string | null;
}

export async function POST(req: Request) {
  const supabase = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

  try {
    const body = await req.json();
    const gestione_id = String(body?.gestione_id || "").trim();
    const skip_duplicates = body?.skip_duplicates !== false;
    const incoming: IncomingLead[] = Array.isArray(body?.leads) ? body.leads : [];

    if (!gestione_id) {
      return NextResponse.json({ error: "Lista lead di destinazione mancante." }, { status: 400 });
    }
    if (incoming.length === 0) {
      return NextResponse.json({ error: "Nessun lead selezionato da importare." }, { status: 400 });
    }

    // Fetch existing phones in this gestione for normalized deduplication (e.g. +39351... == 351...)
    const existingPhoneKeys = new Set<string>();
    if (skip_duplicates) {
      const { data: existRows, error: existErr } = await supabase
        .from("gestione_items")
        .select("telefono")
        .eq("gestione_id", gestione_id);

      if (existErr) throw existErr;

      for (const r of existRows || []) {
        const { key } = cleanFacebookPhone(r.telefono);
        if (key) existingPhoneKeys.add(key);
      }
    }

    const seenInBatch = new Set<string>();
    const toInsert: any[] = [];
    let skipped = 0;

    for (const item of incoming) {
      const nome = (item.nome || "").trim().toUpperCase() || null;
      const cognome = (item.cognome || "").trim().toUpperCase() || null;
      const { telefono, key } = cleanFacebookPhone(item.telefono);
      const scadenza =
        item.scadenza && /^\d{4}-\d{2}-\d{2}$/.test(String(item.scadenza).trim())
          ? String(item.scadenza).trim()
          : null;
      const tipo_abbonamento_corrente = (item.tipo_abbonamento_corrente || "").trim() || null;
      const note = (item.note || "").trim() || null;

      if (!nome && !cognome && !telefono) {
        skipped++;
        continue;
      }

      if (skip_duplicates && key) {
        if (existingPhoneKeys.has(key) || seenInBatch.has(key)) {
          skipped++;
          continue;
        }
        seenInBatch.add(key);
      }

      toInsert.push({
        gestione_id,
        nome,
        cognome,
        telefono: telefono || null,
        scadenza,
        tipo_abbonamento_corrente,
        note,
      });
    }

    let inserted = 0;
    const CHUNK = 500;
    for (let i = 0; i < toInsert.length; i += CHUNK) {
      const chunk = toInsert.slice(i, i + CHUNK);
      if (chunk.length === 0) continue;
      const { error: insErr, count } = await supabase
        .from("gestione_items")
        .insert(chunk, { count: "exact" });
      if (insErr) throw insErr;
      inserted += count ?? chunk.length;
    }

    return NextResponse.json({
      ok: true,
      inserted,
      skipped,
      total: incoming.length,
    });
  } catch (err: any) {
    console.error("Error importing Facebook leads:", err);
    return NextResponse.json(
      { error: String(err?.message || err || "Errore durante l'importazione dei lead") },
      { status: 500 }
    );
  }
}
