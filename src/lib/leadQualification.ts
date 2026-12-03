// src/lib/leadQualification.ts

export type LeadValidita = "VALIDO" | "NON_VALIDO" | null;
export type MotivoNonValido = "GIA_CLIENTE" | "ERRORE";
export type LeadEsito = "ISCRIZIONE" | "PASS_ATTIVATO" | "NEGATIVO";

export const MOTIVI_NON_VALIDO: ReadonlyArray<{ value: MotivoNonValido; label: string }> = [
  { value: "GIA_CLIENTE", label: "Già cliente" },
  { value: "ERRORE", label: "Errore" },
];

export const LEAD_ESITI: ReadonlyArray<{ value: LeadEsito; label: string }> = [
  { value: "ISCRIZIONE", label: "ISCRIZIONE" },
  { value: "PASS_ATTIVATO", label: "PASS ATTIVATO" },
  { value: "NEGATIVO", label: "NEGATIVO" },
];

export interface LeadMeta {
  lead_validita?: "VALIDO" | "NON_VALIDO" | null;
  motivo_non_valido?: MotivoNonValido | null;
  lead_esito?: LeadEsito | null;
  [key: string]: any;
}

export interface LeadLike {
  esito?: string | null;
  consulenza_fatta?: boolean | null;
  nuovo_abbonamento_name?: string | null;
  motivo_negativo?: string | null;
  meta?: LeadMeta | null;
}

/**
 * Resolves whether a lead has been qualified as VALIDO, NON_VALIDO, or not yet qualified (null).
 * Legacy leads that already have an esito or consulenza_fatta default to "VALIDO".
 */
export function getLeadValidita(item: LeadLike): LeadValidita {
  const raw = item?.meta?.lead_validita;
  if (raw === "VALIDO" || raw === "NON_VALIDO") return raw;
  if (item?.meta?.lead_esito || item?.esito || item?.consulenza_fatta) {
    return "VALIDO";
  }
  return null;
}

export function getMotivoNonValido(item: LeadLike): MotivoNonValido | null {
  if (getLeadValidita(item) !== "NON_VALIDO") return null;
  const raw = item?.meta?.motivo_non_valido;
  if (raw === "GIA_CLIENTE" || raw === "ERRORE") return raw;
  return null;
}

export function getMotivoNonValidoLabel(value: string | null | undefined): string {
  if (!value) return "Non specificato";
  return MOTIVI_NON_VALIDO.find((m) => m.value === value)?.label || value;
}

/**
 * Resolves the effective lead outcome for a VALIDO lead.
 * PASS_ATTIVATO is stored in meta.lead_esito (with DB column esito = null)
 * to stay 100% compatible with the existing gestione_items_esito_check constraint.
 */
export function getLeadEsito(item: LeadLike): LeadEsito | null {
  if (getLeadValidita(item) === "NON_VALIDO") return null;
  const metaEsito = item?.meta?.lead_esito;
  if (metaEsito === "ISCRIZIONE" || metaEsito === "PASS_ATTIVATO" || metaEsito === "NEGATIVO") {
    return metaEsito;
  }
  if (item?.esito === "ISCRIZIONE") return "ISCRIZIONE";
  if (item?.esito === "NEGATIVO") return "NEGATIVO";
  return null;
}

export function getLeadEsitoLabel(esito: LeadEsito | null): string {
  if (!esito) return "";
  return LEAD_ESITI.find((e) => e.value === esito)?.label || esito;
}
