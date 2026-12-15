// src/app/settings/ManagerSecuritySettings.tsx
"use client";

import React, { useState } from "react";
import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, Lock, ShieldCheck } from "lucide-react";
import { useProfile } from "@/contexts/ProfileContext";

export default function ManagerSecuritySettings() {
  const { isManager, getWorkspaceHeaders, updateManagerToken } = useProfile();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  if (!isManager) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center max-w-lg mx-auto">
        <div className="h-12 w-12 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto mb-3">
          <Lock size={22} />
        </div>
        <h3 className="font-black text-slate-900 text-base">Area riservata al Club Manager</h3>
        <p className="text-xs text-slate-500 mt-1">
          Accedi con il profilo Roberto (Club Manager) per gestire la password speciale.
        </p>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!currentPassword) {
      setError("Inserisci la password attuale.");
      return;
    }
    if (newPassword.trim().length < 4) {
      setError("La nuova password deve avere almeno 4 caratteri.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("La nuova password e la conferma non coincidono.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/profile/manager-auth", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getWorkspaceHeaders(),
        },
        body: JSON.stringify({
          action: "change",
          currentPassword,
          newPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "Impossibile aggiornare la password.");
        return;
      }
      if (data?.token) updateManagerToken(data.token);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setSuccess("Password Club Manager aggiornata con successo.");
    } catch (err: any) {
      setError(err?.message || "Errore di connessione.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden max-w-2xl">
      <div className="p-6 border-b border-slate-100 bg-gradient-to-r from-indigo-50/80 to-white flex items-center gap-3">
        <div className="h-11 w-11 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-sm shrink-0">
          <ShieldCheck size={22} />
        </div>
        <div>
          <h2 className="text-lg font-black text-slate-900">Sicurezza Club Manager (Roberto)</h2>
          <p className="text-xs text-slate-500 font-medium">
            Questa password protegge l&apos;accesso al profilo Roberto e la visualizzazione delle bacheche private di tutto il team.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="p-6 space-y-4">
        {error && (
          <div className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-4 py-3">
            {error}
          </div>
        )}
        {success && (
          <div className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-3 flex items-center gap-2">
            <CheckCircle2 size={16} />
            {success}
          </div>
        )}

        <div>
          <label className="block text-xs font-bold text-slate-700 mb-1.5">
            Password Attuale
          </label>
          <div className="relative">
            <Lock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type={showPwd ? "text" : "password"}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Inserisci la password attuale..."
              className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-indigo-500 outline-none text-sm font-semibold"
            />
            <button
              type="button"
              onClick={() => setShowPwd((v) => !v)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              tabIndex={-1}
            >
              {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Nuova Password
            </label>
            <div className="relative">
              <KeyRound size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type={showPwd ? "text" : "password"}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimo 4 caratteri..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-indigo-500 outline-none text-sm font-semibold"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Conferma Nuova Password
            </label>
            <div className="relative">
              <KeyRound size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type={showPwd ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Ripeti la nuova password..."
                className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-indigo-500 outline-none text-sm font-semibold"
              />
            </div>
          </div>
        </div>

        <div className="pt-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold shadow-sm transition-colors cursor-pointer disabled:opacity-60"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={15} />}
            Aggiorna Password Club Manager
          </button>
        </div>
      </form>
    </div>
  );
}
