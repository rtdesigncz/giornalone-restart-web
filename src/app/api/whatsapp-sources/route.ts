import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import {
  formatItalianDayMonth,
  normalizeWhatsAppPhone,
  toTitleCaseFirst,
  WhatsAppContactItem,
} from "@/lib/whatsappTemplates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function getSupabase() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );
}

function getLocalTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function getDaysDiffFromToday(dateStr?: string | null): number | null {
  if (!dateStr) return null;
  const iso = dateStr.slice(0, 10);
  const parts = iso.split("-");
  if (parts.length !== 3) return null;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return null;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.floor((today.getTime() - d.getTime()) / (1000 * 60 * 60 * 24));
}

function countStatuses(contacts: WhatsAppContactItem[]) {
  const counts = { total: contacts.length, valid: 0, duplicate: 0, invalid: 0, already_sent: 0 };
  for (const c of contacts) {
    counts[c.status]++;
  }
  return counts;
}

export async function GET(req: NextRequest) {
  const supabase = getSupabase();
  const { searchParams } = new URL(req.url);
  const type = searchParams.get("type") || "appointments";

  try {
    // ------------------------------------------------------------------
    // 1. CONFERME APPUNTAMENTI
    // ------------------------------------------------------------------
    if (type === "appointments") {
      const date = searchParams.get("date") || getLocalTodayISO();
      const applyCutoff = searchParams.get("cutoff") !== "false";

      const { data: entries, error } = await supabase
        .from("entries")
        .select("id, nome, cognome, telefono, section, entry_date, entry_time, whatsapp_sent, created_at, consulente:consulenti(name)")
        .eq("entry_date", date)
        .order("entry_time", { ascending: true });

      if (error) throw error;

      const cutoffDate = new Date(`${date}T06:30:00`);
      const todayIso = getLocalTodayISO();

      const filtered = (entries || []).filter((e: any) => {
        if (e.section === "TOUR SPONTANEI") return false;
        if (e.section === "APPUNTAMENTI TELEFONICI") return false;
        // Apply 06:30 cutoff rule on today's reminders when requested
        if (applyCutoff && date === todayIso && e.created_at) {
          return new Date(e.created_at) < cutoffDate;
        }
        return true;
      });

      const seenPhones = new Set<string>();
      const contacts: WhatsAppContactItem[] = filtered.map((e: any, idx: number) => {
        const rawPhone = (e.telefono || "").trim();
        const { phone, error: phoneErr } = normalizeWhatsAppPhone(rawPhone, "39");
        const consulenteName = Array.isArray(e.consulente)
          ? e.consulente[0]?.name || "noi"
          : e.consulente?.name || "noi";
        const ora = e.entry_time ? String(e.entry_time).slice(0, 5) : "--:--";
        const dataLabel = formatItalianDayMonth(e.entry_date);
        const nomeClean = toTitleCaseFirst(e.nome) || (e.nome || "").trim();
        const cognomeClean = toTitleCaseFirst(e.cognome) || (e.cognome || "").trim();

        let status: WhatsAppContactItem["status"] = "valid";
        let reason = "";
        let selected = true;

        if (!phone) {
          status = "invalid";
          reason = phoneErr || "Telefono mancante o non valido";
          selected = false;
        } else if (e.whatsapp_sent) {
          seenPhones.add(phone);
          status = "already_sent";
          reason = "Conferma già inviata";
          selected = false;
        } else if (seenPhones.has(phone)) {
          status = "duplicate";
          reason = "Stesso numero già presente";
          selected = false;
        } else {
          seenPhones.add(phone);
        }

        return {
          row_index: idx,
          source_id: e.id,
          raw_phone: rawPhone,
          phone: phone || "",
          name: `${nomeClean} ${cognomeClean}`.trim(),
          subtitle: `${ora} • ${consulenteName}`,
          status,
          reason,
          selected,
          row: {
            nome: nomeClean,
            cognome: cognomeClean,
            data: dataLabel,
            ora,
            consulente: consulenteName,
            sezione: e.section || "",
          },
        };
      });

      return NextResponse.json({
        type: "appointments",
        date,
        columns: ["nome", "cognome", "data", "ora", "consulente", "sezione"],
        contacts,
        counts: countStatuses(contacts),
      });
    }

    // ------------------------------------------------------------------
    // 2. REMINDER VISITE MEDICHE
    // ------------------------------------------------------------------
    if (type === "medical") {
      const { data: sessions, error: sessErr } = await supabase
        .from("medical_sessions")
        .select("*")
        .order("date", { ascending: false });

      if (sessErr) throw sessErr;

      const todayIso = getLocalTodayISO();
      let selectedSessionId = searchParams.get("session_id") || "";
      if (!selectedSessionId && sessions && sessions.length > 0) {
        // Prefer earliest upcoming session >= today, else most recent
        const upcoming = [...sessions]
          .filter((s: any) => s.date >= todayIso)
          .sort((a: any, b: any) => (a.date > b.date ? 1 : -1));
        selectedSessionId = upcoming.length > 0 ? upcoming[0].id : sessions[0].id;
      }

      const selectedSession = (sessions || []).find((s: any) => s.id === selectedSessionId) || null;
      let contacts: WhatsAppContactItem[] = [];

      if (selectedSession) {
        const { data: apps, error: appErr } = await supabase
          .from("medical_appointments")
          .select("*")
          .eq("session_id", selectedSession.id)
          .order("time_slot", { ascending: true });

        if (appErr) throw appErr;

        const dataLabel = formatItalianDayMonth(selectedSession.date);
        const seenPhones = new Set<string>();

        contacts = (apps || []).map((app: any, idx: number) => {
          const rawPhone = (app.client_phone || "").trim();
          const { phone, error: phoneErr } = normalizeWhatsAppPhone(rawPhone, "39");
          const ora = app.time_slot ? String(app.time_slot).slice(0, 5) : "--:--";
          const prezzo = app.price !== null && app.price !== undefined ? String(app.price) : "35";
          const nomeClean = toTitleCaseFirst(app.client_name) || (app.client_name || "").trim();
          const cognomeClean = toTitleCaseFirst(app.client_surname) || (app.client_surname || "").trim();

          let status: WhatsAppContactItem["status"] = "valid";
          let reason = "";
          let selected = true;

          if (!phone) {
            status = "invalid";
            reason = phoneErr || "Telefono mancante o non valido";
            selected = false;
          } else if (app.whatsapp_sent) {
            seenPhones.add(phone);
            status = "already_sent";
            reason = "Reminder già inviato";
            selected = false;
          } else if (seenPhones.has(phone)) {
            status = "duplicate";
            reason = "Stesso numero già presente";
            selected = false;
          } else {
            seenPhones.add(phone);
          }

          return {
            row_index: idx,
            source_id: app.id,
            raw_phone: rawPhone,
            phone: phone || "",
            name: `${nomeClean} ${cognomeClean}`.trim(),
            subtitle: `${ora} • €${prezzo}`,
            status,
            reason,
            selected,
            row: {
              nome: nomeClean,
              cognome: cognomeClean,
              data: dataLabel,
              ora,
              prezzo,
            },
          };
        });
      }

      return NextResponse.json({
        type: "medical",
        sessions: sessions || [],
        selected_session_id: selectedSessionId,
        columns: ["nome", "cognome", "data", "ora", "prezzo"],
        contacts,
        counts: countStatuses(contacts),
      });
    }

    // ------------------------------------------------------------------
    // 3. SOLLECITI CONSEGNA PASS
    // ------------------------------------------------------------------
    if (type === "pass") {
      const { data: gestioni, error: gestErr } = await supabase
        .from("pass_gestioni")
        .select("*")
        .order("created_at", { ascending: false });

      if (gestErr) throw gestErr;

      let selectedGestioneId = searchParams.get("gestione_id") || "";
      if (!selectedGestioneId && gestioni && gestioni.length > 0) {
        selectedGestioneId = gestioni[0].id;
      }

      const onlyOverdue = searchParams.get("only_overdue") !== "false";
      let contacts: WhatsAppContactItem[] = [];

      if (selectedGestioneId) {
        const { data: items, error: itemsErr } = await supabase
          .from("pass_items")
          .select("*")
          .eq("gestione_id", selectedGestioneId)
          .order("data_consegna", { ascending: true });

        if (itemsErr) throw itemsErr;

        // Only physical passes given to clients that haven't been activated yet
        const eligible = (items || []).filter((i: any) => {
          const isPhysical = !i.source_type || i.source_type === "pass";
          if (!isPhysical) return false;
          if (i.is_lead || i.data_attivazione) return false;
          if (onlyOverdue && !i.whatsapp_sent_date) {
            const diff = getDaysDiffFromToday(i.data_consegna);
            return diff !== null && diff >= 3;
          }
          return true;
        });

        const alreadySentPhones = new Set<string>();
        for (const item of eligible) {
          if (item.whatsapp_sent_date) {
            const { phone } = normalizeWhatsAppPhone((item.cliente_telefono || "").trim(), "39");
            if (phone) alreadySentPhones.add(phone);
          }
        }

        const seenPhones = new Set<string>();
        contacts = eligible.map((item: any, idx: number) => {
          const rawPhone = (item.cliente_telefono || "").trim();
          const { phone, error: phoneErr } = normalizeWhatsAppPhone(rawPhone, "39");
          const diffDays = getDaysDiffFromToday(item.data_consegna);
          const dataConsegnaLabel = formatItalianDayMonth(item.data_consegna);
          const nomeClean = toTitleCaseFirst(item.cliente_nome) || (item.cliente_nome || "").trim();
          const cognomeClean = toTitleCaseFirst(item.cliente_cognome) || (item.cliente_cognome || "").trim();

          let status: WhatsAppContactItem["status"] = "valid";
          let reason = diffDays !== null ? `Consegnato ${diffDays} gg fa` : "";
          let selected = true;

          if (!phone) {
            status = "invalid";
            reason = phoneErr || "Telefono mancante o non valido";
            selected = false;
          } else if (item.whatsapp_sent_date) {
            seenPhones.add(phone);
            status = "already_sent";
            reason = `Sollecito inviato il ${formatItalianDayMonth(item.whatsapp_sent_date)}`;
            selected = false;
          } else if (alreadySentPhones.has(phone)) {
            seenPhones.add(phone);
            status = "already_sent";
            reason = "Numero già sollecitato in questa gestione";
            selected = false;
          } else if (seenPhones.has(phone)) {
            status = "duplicate";
            reason = "Stesso cliente già presente";
            selected = false;
          } else {
            seenPhones.add(phone);
            if (!onlyOverdue && (diffDays === null || diffDays < 3)) {
              selected = false;
              reason = diffDays !== null ? `Consegnato ${diffDays} gg fa (< 3 gg)` : "";
            }
          }

          return {
            row_index: idx,
            source_id: item.id,
            raw_phone: rawPhone,
            phone: phone || "",
            name: `${nomeClean} ${cognomeClean}`.trim(),
            subtitle: dataConsegnaLabel ? `Consegna: ${dataConsegnaLabel}` : undefined,
            status,
            reason,
            selected,
            row: {
              nome: nomeClean,
              cognome: cognomeClean,
              data_consegna: dataConsegnaLabel,
            },
          };
        });
      }

      return NextResponse.json({
        type: "pass",
        gestioni: gestioni || [],
        selected_gestione_id: selectedGestioneId,
        only_overdue: onlyOverdue,
        columns: ["nome", "cognome", "data_consegna"],
        contacts,
        counts: countStatuses(contacts),
      });
    }

    return NextResponse.json({ error: "Tipo sorgente non supportato." }, { status: 400 });
  } catch (err: any) {
    console.error("Error loading whatsapp sources:", err);
    return NextResponse.json({ error: err?.message || "Errore caricamento contatti" }, { status: 500 });
  }
}
