// src/app/api/rinnovi/route.ts
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { getWorkspaceAdminClient, loadRinnoviAssignments } from "@/lib/workspaceServer";

const SB_URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const SB_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

function getMonthBounds(monthStr: string) {
  // monthStr is format "YYYY-MM" (e.g. "2026-11")
  const [y, m] = monthStr.split("-").map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  const startDate = `${monthStr}-01`;
  const endDate = `${monthStr}-${String(lastDay).padStart(2, "0")}`;

  // Time window for renewal appointments: from 45 days before the month starts to 30 days after month ends
  const wStart = new Date(Date.UTC(y, m - 1, 1 - 45)).toISOString().slice(0, 10);
  const wEnd = new Date(Date.UTC(y, m, 30)).toISOString().slice(0, 10);

  return { startDate, endDate, wStart, wEnd };
}

export async function GET(req: Request) {
  const supabase = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

  try {
    const { searchParams } = new URL(req.url);
    const now = new Date();
    const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const mese = (searchParams.get("mese") || defaultMonth).trim();
    const q = (searchParams.get("q") || "").trim();
    const filtro = searchParams.get("filtro") || "ALL"; // ALL, DA_CONTATTARE, CONTATTATI, APP_DA_FISSARE, APP_DA_FARE, CONSULENZE_FATTE, VENDUTI, RINNOVO, INTEGRAZIONE, IN ATTESA, NEGATIVO
    const disciplinaFilter = searchParams.get("disciplina") || "ALL";
    const motivoFilter = searchParams.get("motivo") || "ALL";
    const abbonamentoFilter = (searchParams.get("abbonamento") || "").trim();

    const { startDate, endDate, wStart, wEnd } = getMonthBounds(mese);

    // 1. Auto-seed / sync clients expiring in this month into rinnovi_items if not already present
    const { data: expiringClients, error: expErr } = await supabase
      .from("clients")
      .select("id, cognome, nome, telefono, email, pacchetto_originale, disciplina, data_scadenza, prezzo, escluso_rinnovi")
      .gte("data_scadenza", startDate)
      .lte("data_scadenza", endDate)
      .eq("escluso_rinnovi", false);

    if (expErr) throw expErr;

    if (expiringClients && expiringClients.length > 0) {
      // Find which ones already exist in rinnovi_items for this month
      const { data: existingItems } = await supabase
        .from("rinnovi_items")
        .select("client_id")
        .eq("mese_riferimento", mese);

      const existingClientIds = new Set((existingItems || []).map((x: any) => x.client_id));

      const toInsert = expiringClients
        .filter((c: any) => !existingClientIds.has(c.id))
        .map((c: any) => ({
          client_id: c.id,
          mese_riferimento: mese,
          scadenza_originaria: c.data_scadenza,
          abbonamento_originario: c.pacchetto_originale ? c.pacchetto_originale.replace(/^=+\s*/, "").trim() : null,
          disciplina: c.disciplina || "ALTRO",
          prezzo_originario: c.prezzo || 0,
          contattato: false,
          preso_appuntamento: false,
          consulenza_fatta: false,
        }));

      if (toInsert.length > 0) {
        const { error: insErr } = await supabase.from("rinnovi_items").insert(toInsert);
        if (insErr) console.error("Error auto-inserting rinnovi_items:", insErr);
      }
    }

    // 2. Fetch all rinnovi_items for this month + explicit profile assignments
    const [{ data: items, error: itemsErr }, assignmentsMap] = await Promise.all([
      supabase
        .from("rinnovi_items")
        .select(`
          *,
          client:clients (
            id, nome, cognome, telefono, email, data_nascita, stato, data_inizio, data_scadenza, ultimo_accesso, accessi_effettuati, pacchetto_originale, disciplina, escluso_rinnovi
          )
        `)
        .eq("mese_riferimento", mese)
        .order("scadenza_originaria", { ascending: true }),
      loadRinnoviAssignments(getWorkspaceAdminClient()),
    ]);

    if (itemsErr) throw itemsErr;

    // Filter out any items for clients permanently marked escluso_rinnovi,
    // and clean up obsolete virgin ghost items whose client expiration was moved/corrected to a different month
    const obsoleteGhostIds: string[] = [];
    const validItems = (items || []).filter((it: any) => {
      if (!it.client || it.client.escluso_rinnovi) return false;

      const clientMonth = it.client.data_scadenza ? it.client.data_scadenza.slice(0, 7) : null;
      const isVirgin = !it.preso_appuntamento && !it.esito && !it.entry_id && !it.consulenza_fatta;

      if (isVirgin && clientMonth && clientMonth !== mese) {
        obsoleteGhostIds.push(it.id);
        return false;
      }
      return true;
    });

    if (obsoleteGhostIds.length > 0) {
      supabase.from("rinnovi_items").delete().in("id", obsoleteGhostIds).then();
    }

    // 3. Real-time enrichment from entries (Agenda)
    // Match entries that belong to renewal sections (without artificial date cutoffs)
    const clientIds = validItems.map((it: any) => it.client_id).filter(Boolean);
    const explicitEntryIds = validItems.map((it: any) => it.entry_id).filter(Boolean);
    const clientEntriesMap = new Map<string, any[]>();
    const clientRinnoviItemsMap = new Map<string, any[]>();
    const entriesById = new Map<string, any>();

    // Fetch all renewal items for these clients to isolate monthly drawers and prevent cross-month leakage
    if (clientIds.length > 0) {
      const { data: allRinItems } = await supabase
        .from("rinnovi_items")
        .select("id, client_id, mese_riferimento, scadenza_originaria, data_consulenza, data_risposta, entry_id, esito")
        .in("client_id", clientIds);

      (allRinItems || []).forEach((ri: any) => {
        const arr = clientRinnoviItemsMap.get(ri.client_id) || [];
        arr.push(ri);
        clientRinnoviItemsMap.set(ri.client_id, arr);
      });
    }

    // Phone and Name mappings for fallback matching when agenda entry has client_id == null
    const phoneToClientId = new Map<string, string>();
    const nameToClientId = new Map<string, string>();
    const clientPhones: string[] = [];

    validItems.forEach((it: any) => {
      const c = it.client;
      if (it.client_id) {
        if (c?.telefono) {
          const cleanPhone = c.telefono.replace(/\D/g, "");
          if (cleanPhone.length >= 6) {
            phoneToClientId.set(cleanPhone, it.client_id);
            phoneToClientId.set(c.telefono.trim(), it.client_id);
            clientPhones.push(c.telefono.trim());
          }
        }
        if (c?.cognome && c?.nome) {
          const key = `${c.cognome.trim().toLowerCase()} ${c.nome.trim().toLowerCase()}`;
          nameToClientId.set(key, it.client_id);
        }
      }
    });

    const renewalSections = ["APPUNTAMENTI RINNOVI E INTEGRAZIONI", "MISS CON APPUNTAMENTO"];
    const allFoundEntries: any[] = [];

    // 1. Fetch by client_id (ordered by entry_date DESC, entry_time DESC)
    if (clientIds.length > 0) {
      const { data: byClientId } = await supabase
        .from("entries")
        .select(`
          id, entry_date, entry_time, section, venduto, presentato, assente, miss, negativo, note,
          client_id, telefono, nome, cognome,
          consulente:consulenti(name),
          tipo_abbonamento:tipi_abbonamento(name)
        `)
        .in("client_id", clientIds)
        .in("section", renewalSections)
        .order("entry_date", { ascending: false })
        .order("entry_time", { ascending: false });

      if (byClientId) allFoundEntries.push(...byClientId);
    }

    // 2. Fetch by phone number for any entries that have client_id == null
    if (clientPhones.length > 0) {
      const { data: byPhone } = await supabase
        .from("entries")
        .select(`
          id, entry_date, entry_time, section, venduto, presentato, assente, miss, negativo, note,
          client_id, telefono, nome, cognome,
          consulente:consulenti(name),
          tipo_abbonamento:tipi_abbonamento(name)
        `)
        .in("telefono", clientPhones)
        .in("section", renewalSections)
        .order("entry_date", { ascending: false })
        .order("entry_time", { ascending: false });

      if (byPhone) {
        const existingIds = new Set(allFoundEntries.map((e) => e.id));
        for (const ep of byPhone) {
          if (!existingIds.has(ep.id)) {
            allFoundEntries.push(ep);
            existingIds.add(ep.id);
          }
        }
      }
    }

    // Map entries to clientIds
    for (const e of allFoundEntries) {
      let cId = e.client_id;
      if (!cId && e.telefono) {
        const cleanP = e.telefono.replace(/\D/g, "");
        cId = phoneToClientId.get(e.telefono.trim()) || phoneToClientId.get(cleanP);
      }
      if (!cId && e.cognome && e.nome) {
        const key = `${e.cognome.trim().toLowerCase()} ${e.nome.trim().toLowerCase()}`;
        cId = nameToClientId.get(key);
      }

      if (cId) {
        // Self-heal entry in background if client_id was null
        if (!e.client_id) {
          supabase.from("entries").update({ client_id: cId }).eq("id", e.id).then();
        }
        const arr = clientEntriesMap.get(cId) || [];
        arr.push(e);
        clientEntriesMap.set(cId, arr);
      }
    }

    if (explicitEntryIds.length > 0) {
      const { data: explicitEntries } = await supabase
        .from("entries")
        .select(`
          id, entry_date, entry_time, section, venduto, presentato, assente, miss, note,
          client_id,
          consulente:consulenti(name),
          tipo_abbonamento:tipi_abbonamento(name)
        `)
        .in("id", explicitEntryIds);

      (explicitEntries || []).forEach((e: any) => {
        entriesById.set(e.id, e);
      });
    }

    const todayStr = new Date().toISOString().split("T")[0];

    function isEntryPertinentToMonth(
      entry: any,
      targetMonth: string,
      client: any,
      it: any,
      otherRenewalItems: any[],
      isExplicitEntry: boolean
    ) {
      const entryDate = entry.entry_date;
      if (!entryDate) return false;

      // 1. Cross-month isolation against other renewal items for the same client:
      for (const other of otherRenewalItems) {
        if (other.id !== it.id) {
          // If explicitly tied to another month's item
          if (other.entry_id === entry.id) return false;

          // If recorded as consultation date for another month and not for this one
          if (other.data_consulenza === entryDate && it.data_consulenza !== entryDate) {
            return false;
          }

          // If recorded as response date for another month and not for this one
          if (other.data_risposta === entryDate && it.data_risposta !== entryDate) {
            return false;
          }

          // If entry is sold and belongs to another month's campaign
          if (entry.venduto && other.mese_riferimento !== targetMonth) {
            if (entryDate.slice(0, 7) === other.mese_riferimento) return false;
          }
        }
      }

      // If validated explicit entry and not claimed by another item, it is pertinent
      if (isExplicitEntry) return true;

      // 1b. If appointment is already marked venduto and is not explicitly tied to this renewal item,
      // it can NEVER attach implicitly across months!
      if (entry.venduto && !isExplicitEntry) {
        if (entryDate.slice(0, 7) !== targetMonth) {
          return false;
        }
      }

      // 2. Contract start date boundary:
      // If client contract started on client.data_inizio, and this campaign is for a later month (e.g. Dec > Nov),
      // an appointment on or before data_inizio belongs to the prior contract cycle that sold/created it
      if (client?.data_inizio && targetMonth > client.data_inizio.slice(0, 7) && entryDate <= client.data_inizio) {
        return false;
      }

      // 3. Concluded renewal in this campaign:
      // If this item already has a concluded renewal (venduto) in this month, any subsequent appointment
      // belongs to the next contract cycle, not this one
      if (it.esito === "RINNOVO" && it.data_consulenza && entryDate > it.data_consulenza) {
        return false;
      }

      // 4. Target month boundaries:
      const [tYear, tMonth] = targetMonth.split("-").map(Number);
      const windowStart = new Date(Date.UTC(tYear, tMonth - 1, 1 - 30)).toISOString().split("T")[0];
      const windowEnd = new Date(Date.UTC(tYear, tMonth, 30)).toISOString().split("T")[0];

      const isUpcoming = entryDate >= todayStr;

      if (!isUpcoming) {
        // Past appointments belong strictly to the campaign window of their time
        return entryDate >= windowStart && entryDate <= windowEnd;
      }

      // Upcoming appointments (today onwards):
      // Only attach to targetMonth if targetMonth matches client's next expiration AND entryDate falls within targetMonth window
      const isClientNextExpiration = client?.data_scadenza && client.data_scadenza.startsWith(targetMonth);
      if (isClientNextExpiration && targetMonth >= todayStr.slice(0, 7)) {
        return entryDate >= windowStart && entryDate <= windowEnd;
      }

      return entryDate >= windowStart && entryDate <= windowEnd;
    }

    function resolveClientAgenda(entries: any[] | undefined) {
      if (!entries || entries.length === 0) return null;
      // Sort descending by entry_date, entry_time
      const sorted = [...entries].sort((a, b) => {
        const da = `${a.entry_date} ${a.entry_time || "00:00"}`;
        const db = `${b.entry_date} ${b.entry_time || "00:00"}`;
        return db.localeCompare(da);
      });

      const sold = sorted.find((e: any) => e.venduto);
      if (sold) return { entry: sold, riprogrammato: false, daRiprogrammare: false };

      const hasPastMissOrAssente = sorted.some((e: any) => e.assente || (e.miss && !e.presentato));
      const activeUpcoming = sorted.find((e: any) => !e.assente && (!e.miss || e.presentato));

      if (activeUpcoming) {
        const isRescheduled = hasPastMissOrAssente && activeUpcoming.id !== sorted[sorted.length - 1].id;
        return {
          entry: activeUpcoming,
          riprogrammato: isRescheduled || (activeUpcoming.note || "").toUpperCase().includes("RIPROGRAMMATO"),
          daRiprogrammare: false,
        };
      }

      // All entries are miss or assente without presentato -> needs rescheduling
      return {
        entry: sorted[0],
        riprogrammato: false,
        daRiprogrammare: true,
      };
    }

    // 4. Enrich and calculate live states
    const enrichedList = validItems.map((it: any) => {
      const explicitEntry = it.entry_id ? entriesById.get(it.entry_id) : null;
      const clientEntries = clientEntriesMap.get(it.client_id) || [];
      const allClientItems = clientRinnoviItemsMap.get(it.client_id) || [];
      const otherRenewalItems = allClientItems.filter((x: any) => x.id !== it.id);

      // Validate explicitEntry: ensure it is not already claimed by another renewal month, and is within valid campaign window
      let validExplicitEntry = explicitEntry;
      if (validExplicitEntry) {
        const isClaimedByEarlier = otherRenewalItems.some(
          (o: any) => o.entry_id === validExplicitEntry.id && o.mese_riferimento < mese
        );
        const entryDate = validExplicitEntry.entry_date;
        const isOutOfRange = !entryDate || entryDate < wStart || entryDate > wEnd;

        if (isClaimedByEarlier || isOutOfRange) {
          // Self-heal: clear invalid entry_id and associated outcomes on this item
          supabase
            .from("rinnovi_items")
            .update({
              entry_id: null,
              preso_appuntamento: false,
              consulenza_fatta: false,
              esito: null,
              nuovo_abbonamento_name: null,
              data_consulenza: null,
            })
            .eq("id", it.id)
            .then();
          validExplicitEntry = null;
        }
      }

      const pertinentEntries = clientEntries.filter((e: any) =>
        isEntryPertinentToMonth(e, mese, it.client, it, otherRenewalItems, validExplicitEntry?.id === e.id)
      );

      // If validExplicitEntry is present and wasn't in clientEntries, include it
      if (validExplicitEntry && !pertinentEntries.some((e: any) => e.id === validExplicitEntry.id)) {
        pertinentEntries.unshift(validExplicitEntry);
      }

      const resolved = resolveClientAgenda(pertinentEntries);
      const agenda = validExplicitEntry || resolved?.entry || null;
      
      const riprogrammato = resolved?.riprogrammato || false;
      const daRiprogrammare = resolved?.daRiprogrammare || false;

      let presoApp = !!it.preso_appuntamento || !!agenda;
      let consulenzaFatta = !!it.consulenza_fatta;
      let esito = it.esito || null;
      let nuovoAbb = it.nuovo_abbonamento_name || null;
      let assente = agenda ? !!agenda.assente : false;

      if (agenda) {
        if (agenda.venduto) {
          consulenzaFatta = true;
          esito = "RINNOVO";
          nuovoAbb = agenda.tipo_abbonamento?.name || "Rinnovato";
        } else if (agenda.negativo) {
          consulenzaFatta = true;
          esito = "NEGATIVO";
        } else if (agenda.miss && agenda.presentato) {
          // Cliente PRESENTATO alla consulenza ma NON ha rinnovato subito -> IN ATTESA
          consulenzaFatta = true;
          if (!esito) esito = "IN ATTESA";
        } else if (agenda.presentato && !agenda.miss && !agenda.assente) {
          consulenzaFatta = true;
        } else if (daRiprogrammare) {
          // Miss o assente senza presentazione e NON ancora riprogrammato
          consulenzaFatta = false;
          if (esito === "IN ATTESA") esito = null;
        } else if (riprogrammato) {
          // Ha già ereditato il nuovo appuntamento riprogrammato:
          // Se la nuova data non è ancora stata svolta, la consulenza non è ancora fatta
          if (!it.consulenza_fatta && !agenda.presentato && !agenda.venduto) {
            consulenzaFatta = false;
            if (esito === "IN ATTESA") esito = null;
          }
        }
      }

      // If appointment is taken or esito is set, contacted is logically true
      const contattato = !!it.contattato || presoApp || !!esito;
      const dataConsulenza = (it.consulenza_fatta && it.data_consulenza) ? it.data_consulenza : (agenda?.entry_date || it.data_consulenza || null);

      const explicitAssign = assignmentsMap[String(it.id)] || null;

      return {
        ...it,
        escluso: !!it.escluso,
        assigned_owner_key: explicitAssign?.ownerKey || null,
        assigned_owner_name: explicitAssign?.ownerName || null,
        assigned_consulente_id: explicitAssign?.consulenteId || null,
        data_consulenza: dataConsulenza,
        contattato,
        preso_appuntamento: presoApp,
        consulenza_fatta: consulenzaFatta,
        esito,
        nuovo_abbonamento_name: nuovoAbb,
        assente,
        da_riprogrammare: daRiprogrammare,
        riprogrammato,
        agenda_entry: agenda
          ? {
              id: agenda.id,
              date: agenda.entry_date,
              time: agenda.entry_time,
              consulente_name: agenda.consulente?.name || null,
              section: agenda.section,
              venduto: agenda.venduto,
              presentato: agenda.presentato,
              assente: agenda.assente,
              miss: agenda.miss,
              note: agenda.note,
            }
          : null,
      };
    });

    // 5. Filter list by search query and category filters
    let filtered = enrichedList;

    if (filtro === "ESCLUSI") {
      filtered = filtered.filter((it: any) => !!it.escluso);
    } else {
      // By default, hide excluded items from normal views
      filtered = filtered.filter((it: any) => !it.escluso);

      if (filtro && filtro !== "ALL") {
        switch (filtro) {
          case "DA_CONTATTARE":
            filtered = filtered.filter((it: any) => !it.contattato && !it.preso_appuntamento && !it.esito);
            break;
          case "CONTATTATI":
            filtered = filtered.filter((it: any) => it.contattato);
            break;
          case "APP_DA_FISSARE":
            filtered = filtered.filter((it: any) => it.contattato && !it.preso_appuntamento && !it.esito);
            break;
          case "APP_DA_FARE":
            filtered = filtered.filter((it: any) => it.preso_appuntamento && !it.consulenza_fatta && !it.esito);
            break;
          case "CONSULENZE_FATTE":
            filtered = filtered.filter((it: any) => it.consulenza_fatta);
            break;
          case "VENDUTI":
            filtered = filtered.filter((it: any) => ["RINNOVO", "INTEGRAZIONE"].includes((it.esito || "").toUpperCase()));
            break;
          case "RINNOVO":
          case "INTEGRAZIONE":
          case "IN ATTESA":
          case "NEGATIVO":
            filtered = filtered.filter((it: any) => (it.esito || "").toUpperCase() === filtro.toUpperCase());
            break;
        }
      }
    }

    if (q) {
      const words = q.toLowerCase().split(/\s+/).filter(Boolean);
      filtered = filtered.filter((it: any) => {
        const c = it.client;
        const text = `${c?.cognome || ""} ${c?.nome || ""} ${c?.telefono || ""} ${it.abbonamento_originario || ""} ${it.note || ""}`.toLowerCase();
        return words.every((w: string) => text.includes(w));
      });
    }

    if (disciplinaFilter && disciplinaFilter !== "ALL") {
      filtered = filtered.filter((it: any) => (it.disciplina || "").toUpperCase() === disciplinaFilter.toUpperCase());
    }

    if (motivoFilter && motivoFilter !== "ALL") {
      filtered = filtered.filter((it: any) => (it.motivo_negativo || "").toUpperCase() === motivoFilter.toUpperCase());
    }

    if (abbonamentoFilter && abbonamentoFilter !== "ALL") {
      filtered = filtered.filter((it: any) =>
        (it.nuovo_abbonamento_name || "").toUpperCase().includes(abbonamentoFilter.toUpperCase())
      );
    }

    // 6. Compute KPI summary for the entire month (unfiltered, excluding excluded items)
    const activeList = enrichedList.filter((x: any) => !x.escluso);
    const esclusi = enrichedList.filter((x: any) => !!x.escluso).length;

    const total = activeList.length;
    const contattati = activeList.filter((x: any) => x.contattato).length;
    const daContattare = activeList.filter((x: any) => !x.contattato && !x.preso_appuntamento && !x.esito).length;
    const appuntamentiDaFissare = activeList.filter((x: any) => x.contattato && !x.preso_appuntamento && !x.esito).length;
    const appuntamentiDaFare = activeList.filter((x: any) => x.preso_appuntamento && !x.consulenza_fatta && !x.esito).length;
    const appuntamentiTotali = activeList.filter((x: any) => x.preso_appuntamento).length;
    const consulenzeFatte = activeList.filter((x: any) => x.consulenza_fatta).length;
    const rinnovati = activeList.filter((x: any) => x.esito === "RINNOVO").length;
    const integrazioni = activeList.filter((x: any) => x.esito === "INTEGRAZIONE").length;
    const inAttesa = activeList.filter((x: any) => x.esito === "IN ATTESA").length;
    const negativi = activeList.filter((x: any) => x.esito === "NEGATIVO").length;
    const venduti = rinnovati + integrazioni;
    const tassoChiusura = consulenzeFatte > 0 ? Math.round((rinnovati / consulenzeFatte) * 100) : 0;

    // Breakdown nuovi abbonamenti (computed on activeList)
    const abbMap = new Map<string, number>();
    activeList.forEach((r: any) => {
      const n = r.nuovo_abbonamento_name?.trim();
      if (!n) return;
      const clean = n.replace(/^=+\s*/, "").trim().toUpperCase();
      abbMap.set(clean, (abbMap.get(clean) || 0) + 1);
    });
    const nuoviAbb = Array.from(abbMap.entries()).map(([name, cnt]) => ({ name, cnt }));

    // Negativi reasons breakdown (computed on activeList)
    const motiviCounts: Record<string, number> = {};
    activeList
      .filter((x: any) => x.esito === "NEGATIVO")
      .forEach((x: any) => {
        const m = (x.motivo_negativo || "ALTRO").toUpperCase();
        motiviCounts[m] = (motiviCounts[m] || 0) + 1;
      });

    const MOTIVI_STANDARD = [
      { value: "INSODDISFATTO", label: "Insoddisfatto" },
      { value: "NON FREQUENTA", label: "Non frequenta" },
      { value: "TRASFERIMENTO", label: "Trasferimento" },
      { value: "INFORTUNIO", label: "Infortunio" },
      { value: "ALTRO", label: "Altro" },
    ];
    const motiviNegativo = MOTIVI_STANDARD.map((m) => {
      const cnt = motiviCounts[m.value] || 0;
      const pct = negativi > 0 ? Math.round((cnt / negativi) * 100) : 0;
      return { value: m.value, label: m.label, cnt, pct };
    });

    // 7. Curated available months list
    // Get unique months from rinnovi_items + clients data_scadenza + past 2 months + next 6 months
    const { data: dbMonths } = await supabase
      .from("rinnovi_items")
      .select("mese_riferimento");

    const { data: clientExpiryDates } = await supabase
      .from("clients")
      .select("data_scadenza")
      .not("data_scadenza", "is", null);

    const monthsSet = new Set<string>();
    (dbMonths || []).forEach((r: any) => {
      if (r.mese_riferimento) monthsSet.add(r.mese_riferimento);
    });
    (clientExpiryDates || []).forEach((c: any) => {
      if (c.data_scadenza) monthsSet.add(c.data_scadenza.slice(0, 7));
    });

    // Add reasonable window around today: -2 months to +6 months
    const currYear = now.getFullYear();
    const currMonth = now.getMonth() + 1;
    for (let offset = -2; offset <= 6; offset++) {
      const d = new Date(Date.UTC(currYear, currMonth - 1 + offset, 1));
      const mStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
      monthsSet.add(mStr);
    }

    const availableMonths = Array.from(monthsSet).sort();

    return NextResponse.json({
      mese,
      items: filtered,
      counts: {
        total,
        contattati,
        daContattare,
        appuntamentiDaFissare,
        appuntamentiDaFare,
        appuntamentiTotali,
        consulenzeFatte,
        rinnovati,
        integrazioni,
        venduti,
        inAttesa,
        negativi,
        tassoChiusura,
        motiviCounts,
        motiviNegativo,
        nuoviAbb,
        esclusi,
      },
      availableMonths,
    });
  } catch (err: any) {
    console.error("GET /api/rinnovi error:", err);
    return NextResponse.json({ error: err.message || "Internal server error" }, { status: 500 });
  }
}
