// src/components/profile/ProfileGateModal.tsx
"use client";

import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  Building2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import { useProfile } from "@/contexts/ProfileContext";
import { AppProfile, PROFILE_ACCENT_STYLES } from "@/lib/workspaceTypes";
import { cn } from "@/lib/utils";

export default function ProfileGateModal() {
  const {
    profiles,
    activeProfile,
    managerPasswordConfigured,
    loadingProfiles,
    pickerOpen,
    closePicker,
    selectNonManagerProfile,
    completeManagerUnlock,
  } = useProfile();

  const [managerStep, setManagerStep] = useState<AppProfile | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!pickerOpen) {
      setManagerStep(null);
      setPassword("");
      setConfirmPassword("");
      setShowPwd(false);
      setError(null);
    }
  }, [pickerOpen]);

  if (!pickerOpen) return null;

  const isFirstSetup = !managerPasswordConfigured;
  const managerProfile = profiles.find((p) => p.role === "manager") || null;
  const deskProfile = profiles.find((p) => p.role === "desk") || null;
  const consultantProfiles = profiles.filter((p) => p.role === "consultant");

  const handleCardClick = (p: AppProfile) => {
    setError(null);
    if (p.role === "manager") {
      setManagerStep(p);
      setPassword("");
      setConfirmPassword("");
      return;
    }
    selectNonManagerProfile(p);
  };

  const handleManagerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managerStep) return;
    setError(null);

    if (isFirstSetup) {
      if (password.trim().length < 4) {
        setError("Scegli una password di almeno 4 caratteri.");
        return;
      }
      if (password !== confirmPassword) {
        setError("Le due password non coincidono.");
        return;
      }
    } else if (!password) {
      setError("Inserisci la password Club Manager.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/profile/manager-auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: isFirstSetup ? "setup" : "verify",
          password,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.token) {
        setError(data?.error || "Password non valida.");
        return;
      }
      completeManagerUnlock(managerStep, data.token);
    } catch (err: any) {
      setError(err?.message || "Errore di connessione.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/65 backdrop-blur-md p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-slate-200/80 overflow-hidden animate-in fade-in zoom-in-95 duration-200 my-auto">
        {/* Header */}
        <div className="relative px-6 pt-7 pb-5 bg-gradient-to-br from-slate-900 via-slate-800 to-cyan-950 text-white">
          {activeProfile && (
            <button
              type="button"
              onClick={closePicker}
              className="absolute top-4 right-4 p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white/80 hover:text-white transition-colors"
              title="Chiudi"
            >
              <X size={18} />
            </button>
          )}

          <div className="flex items-center gap-3 mb-2">
            <div className="h-10 w-10 rounded-2xl bg-[#21b5ba] flex items-center justify-center shadow-lg shadow-cyan-500/30">
              <UserCheck size={20} className="text-white" />
            </div>
            <div>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wider text-cyan-300">
                <Sparkles size={11} /> Giornalone Restart
              </span>
              <h2 className="text-xl sm:text-2xl font-black tracking-tight leading-tight">
                {managerStep ? "Accesso Club Manager" : "Chi sta usando il Giornalone?"}
              </h2>
            </div>
          </div>

          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
            {managerStep
              ? isFirstSetup
                ? "Prima configurazione: imposta la tua password personale per proteggere il profilo Roberto e la vista su tutte le bacheche."
                : "Inserisci la tua password speciale per accedere come Club Manager e visualizzare tutte le bacheche del team."
              : "Seleziona il tuo profilo: continuerai a vedere tutto il gestionale, con le tue attività evidenziate e la tua bacheca Task personale."}
          </p>
        </div>

        {/* Body */}
        <div className="p-6">
          {loadingProfiles ? (
            <div className="py-12 flex flex-col items-center justify-center gap-3 text-slate-400">
              <Loader2 className="w-7 h-7 animate-spin text-[#21b5ba]" />
              <span className="text-xs font-bold uppercase tracking-wider">
                Caricamento profili...
              </span>
            </div>
          ) : managerStep ? (
            <form onSubmit={handleManagerSubmit} className="space-y-4 max-w-md mx-auto py-2">
              <button
                type="button"
                onClick={() => {
                  setManagerStep(null);
                  setError(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-slate-900 transition-colors"
              >
                <ArrowLeft size={14} /> Torna alla scelta profilo
              </button>

              <div className="flex items-center gap-3 p-3.5 rounded-2xl bg-blue-50 border border-blue-200/80">
                <div className="h-11 w-11 rounded-xl bg-blue-900 text-white font-black flex items-center justify-center text-sm shadow-sm">
                  {managerStep.initials}
                </div>
                <div>
                  <div className="font-black text-slate-900 flex items-center gap-1.5">
                    {managerStep.name}
                    <ShieldCheck size={15} className="text-blue-900" />
                  </div>
                  <div className="text-xs font-semibold text-blue-900">
                    {managerStep.subtitle}
                  </div>
                </div>
              </div>

              {error && (
                <div className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3.5 py-2.5">
                  {error}
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  {isFirstSetup ? "Scegli Password Club Manager" : "Password Club Manager"}
                </label>
                <div className="relative">
                  <Lock
                    size={16}
                    className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type={showPwd ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoFocus
                    placeholder={
                      isFirstSetup ? "Minimo 4 caratteri..." : "Inserisci la tua password..."
                    }
                    className="w-full pl-10 pr-10 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 outline-none text-sm font-semibold"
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

              {isFirstSetup && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Conferma Password
                  </label>
                  <div className="relative">
                    <Lock
                      size={16}
                      className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                    />
                    <input
                      type={showPwd ? "text" : "password"}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Ripeti la password..."
                      className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-slate-50/70 focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 outline-none text-sm font-semibold"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-md shadow-indigo-500/20 transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Verifica in corso...
                  </>
                ) : isFirstSetup ? (
                  <>
                    <ShieldCheck size={16} /> Salva Password ed Entra
                  </>
                ) : (
                  <>
                    <ShieldCheck size={16} /> Entra come Roberto
                  </>
                )}
              </button>
            </form>
          ) : (
            <div className="space-y-5">
              {/* Top Row: Club Manager + Desk */}
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-2.5">
                  Direzione & Reception
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {managerProfile && (
                    <button
                      type="button"
                      onClick={() => handleCardClick(managerProfile)}
                      className={cn(
                        "group relative flex items-center gap-3.5 p-4 rounded-2xl border-2 text-left transition-all cursor-pointer",
                        activeProfile?.key === managerProfile.key
                          ? "border-indigo-500 bg-indigo-50/70 shadow-md"
                          : "border-slate-200 bg-white hover:border-indigo-400 hover:bg-indigo-50/40 hover:shadow-md"
                      )}
                    >
                      <div className="h-12 w-12 rounded-2xl bg-blue-900 text-white font-black text-base flex items-center justify-center shadow-sm shrink-0 group-hover:scale-105 transition-transform">
                        {managerProfile.initials}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="font-black text-slate-900 text-base truncate">
                            {managerProfile.name}
                          </span>
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-900 border border-blue-200">
                            <Lock size={9} /> Protetto
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-500 mt-0.5">
                          {managerProfile.subtitle}
                        </div>
                      </div>
                    </button>
                  )}

                  {deskProfile && (
                    <button
                      type="button"
                      onClick={() => handleCardClick(deskProfile)}
                      className={cn(
                        "group relative flex items-center gap-3.5 p-4 rounded-2xl border-2 text-left transition-all cursor-pointer",
                        activeProfile?.key === deskProfile.key
                          ? "border-[#21b5ba] bg-cyan-50/70 shadow-md"
                          : "border-slate-200 bg-white hover:border-[#21b5ba] hover:bg-cyan-50/40 hover:shadow-md"
                      )}
                    >
                      <div className="h-12 w-12 rounded-2xl bg-[#21b5ba] text-white font-black text-base flex items-center justify-center shadow-sm shrink-0 group-hover:scale-105 transition-transform">
                        <Building2 size={22} />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="font-black text-slate-900 text-base truncate">
                          {deskProfile.name}
                        </div>
                        <div className="text-xs font-semibold text-slate-500 mt-0.5">
                          {deskProfile.subtitle}
                        </div>
                      </div>
                    </button>
                  )}
                </div>
              </div>

              {/* Consultants Grid */}
              <div>
                <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400 mb-2.5">
                  Consulenti
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {consultantProfiles.map((p) => {
                    const style = PROFILE_ACCENT_STYLES[p.accent];
                    const isSelected = activeProfile?.key === p.key;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => handleCardClick(p)}
                        className={cn(
                          "group flex flex-col items-center justify-center gap-2 p-4 rounded-2xl border-2 text-center transition-all cursor-pointer",
                          isSelected
                            ? "border-[#21b5ba] bg-cyan-50/70 shadow-md"
                            : "border-slate-200 bg-white hover:border-[#21b5ba] hover:bg-cyan-50/30 hover:shadow-md"
                        )}
                      >
                        <div
                          className={cn(
                            "h-12 w-12 rounded-2xl font-black text-base flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform",
                            style.avatarBg
                          )}
                        >
                          {p.initials}
                        </div>
                        <div className="min-w-0 w-full">
                          <div className="font-extrabold text-slate-900 text-sm truncate">
                            {p.name}
                          </div>
                          <div className="text-[11px] font-medium text-slate-400">
                            {p.subtitle}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-400 text-center font-medium">
                Puoi cambiare profilo in qualsiasi momento cliccando sul tuo nome in basso a sinistra.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
