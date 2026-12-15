// src/components/tasks/ClientAutocompleteInput.tsx
"use client";

import React, { useEffect, useRef, useState } from "react";
import { Loader2, Phone, Search, User } from "lucide-react";
import { cn } from "@/lib/utils";

interface ClientSuggestion {
  id: string;
  nome?: string | null;
  cognome?: string | null;
  telefono?: string | null;
  stato?: string | null;
  disciplina?: string | null;
  pacchetto_originale?: string | null;
}

interface Props {
  value: string;
  onChange: (val: string) => void;
  onSelectClient: (client: { fullName: string; phone: string | null; id: string }) => void;
  placeholder?: string;
}

export default function ClientAutocompleteInput({
  value,
  onChange,
  onSelectClient,
  placeholder = "Cerca nome, cognome o telefono cliente...",
}: Props) {
  const [suggestions, setSuggestions] = useState<ClientSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const handleInputChange = (nextVal: string) => {
    onChange(nextVal);
    if (timerRef.current) clearTimeout(timerRef.current);

    const q = nextVal.trim();
    if (q.length < 2) {
      setSuggestions([]);
      setOpen(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    timerRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/clients?q=${encodeURIComponent(q)}&limit=6`);
        if (!res.ok) throw new Error("fetch error");
        const data = await res.json();
        const list: ClientSuggestion[] = Array.isArray(data?.clients) ? data.clients : [];
        setSuggestions(list);
        setOpen(list.length > 0);
      } catch {
        setSuggestions([]);
        setOpen(false);
      } finally {
        setLoading(false);
      }
    }, 220);
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="relative">
        <Search
          size={13}
          className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
        />
        <input
          value={value}
          onChange={(e) => handleInputChange(e.target.value)}
          onFocus={() => {
            if (suggestions.length > 0) setOpen(true);
          }}
          placeholder={placeholder}
          className="w-full pl-8 pr-8 py-2 rounded-xl border border-slate-200 text-xs font-semibold outline-none focus:border-[#21b5ba] bg-white"
        />
        {loading && (
          <Loader2
            size={13}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#21b5ba] animate-spin"
          />
        )}
      </div>

      {open && suggestions.length > 0 && (
        <div className="absolute left-0 right-0 top-full mt-1 z-50 bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden max-h-56 overflow-y-auto divide-y divide-slate-100">
          {suggestions.map((c) => {
            const fullName = `${c.cognome || ""} ${c.nome || ""}`.trim() || "Cliente";
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  onSelectClient({
                    id: c.id,
                    fullName,
                    phone: c.telefono || null,
                  });
                  setOpen(false);
                }}
                className="w-full px-3 py-2 text-left hover:bg-cyan-50/70 transition-colors flex items-center justify-between gap-2 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-slate-900 truncate flex items-center gap-1.5">
                    <User size={12} className="text-[#21b5ba] shrink-0" />
                    <span className="truncate">{fullName}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 flex items-center gap-2 mt-0.5">
                    {c.telefono && (
                      <span className="inline-flex items-center gap-1 font-mono">
                        <Phone size={10} /> {c.telefono}
                      </span>
                    )}
                    {c.disciplina && <span className="truncate">• {c.disciplina}</span>}
                  </div>
                </div>
                {c.stato && (
                  <span
                    className={cn(
                      "shrink-0 text-[9px] font-black uppercase px-1.5 py-0.5 rounded-full border",
                      c.stato === "ATTIVO"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                        : c.stato === "IN_SCADENZA"
                          ? "bg-amber-50 text-amber-700 border-amber-200"
                          : "bg-rose-50 text-rose-700 border-rose-200"
                    )}
                  >
                    {c.stato.replace("_", " ")}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
