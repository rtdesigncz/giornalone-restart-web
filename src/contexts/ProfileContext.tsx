// src/contexts/ProfileContext.tsx
"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { AppProfile } from "@/lib/workspaceTypes";

const SESSION_PROFILE_KEY = "gl_session_profile_v1";
const SESSION_MANAGER_TOKEN_KEY = "gl_session_manager_token_v1";

export interface ProfileHighlightInput {
  consulenteId?: string | null;
  consulenteName?: string | null;
  section?: string | null;
  whatsappSent?: boolean | null;
  unassigned?: boolean | null;
  isDeskTask?: boolean | null;
}

interface ProfileContextValue {
  profiles: AppProfile[];
  activeProfile: AppProfile | null;
  managerToken: string | null;
  managerPasswordConfigured: boolean;
  loadingProfiles: boolean;
  pickerOpen: boolean;
  isManager: boolean;
  openPicker: () => void;
  closePicker: () => void;
  selectNonManagerProfile: (profile: AppProfile) => void;
  completeManagerUnlock: (managerProfile: AppProfile, token: string) => void;
  updateManagerToken: (token: string) => void;
  clearProfile: () => void;
  refreshProfiles: () => Promise<void>;
  getWorkspaceHeaders: () => Record<string, string>;
  /** Returns true if an Agenda/Dashboard/Rinnovi/Pass record belongs to the currently active profile */
  isMine: (input: ProfileHighlightInput) => boolean;
}

const ProfileContext = createContext<ProfileContextValue | null>(null);

export function ProfileProvider({ children }: { children: React.ReactNode }) {
  const [profiles, setProfiles] = useState<AppProfile[]>([]);
  const [activeProfile, setActiveProfile] = useState<AppProfile | null>(null);
  const [managerToken, setManagerToken] = useState<string | null>(null);
  const [managerPasswordConfigured, setManagerPasswordConfigured] = useState<boolean>(true);
  const [loadingProfiles, setLoadingProfiles] = useState<boolean>(true);
  const [hydrated, setHydrated] = useState<boolean>(false);
  const [pickerOpen, setPickerOpen] = useState<boolean>(false);

  const fetchProfiles = useCallback(async () => {
    try {
      const res = await fetch("/api/profile/list", { cache: "no-store" });
      if (!res.ok) throw new Error("Impossibile caricare i profili");
      const data = await res.json();
      const loaded: AppProfile[] = Array.isArray(data?.profiles) ? data.profiles : [];
      setProfiles(loaded);
      setManagerPasswordConfigured(Boolean(data?.managerPasswordConfigured));
      return loaded;
    } catch (err) {
      console.error("Error loading profiles:", err);
      return [] as AppProfile[];
    } finally {
      setLoadingProfiles(false);
    }
  }, []);

  // Hydrate immediately from sessionStorage on client mount; fetch profiles in parallel
  useEffect(() => {
    let cancelled = false;
    setHydrated(true);

    let savedKey: string | null = null;
    let savedToken: string | null = null;
    try {
      savedKey = sessionStorage.getItem(SESSION_PROFILE_KEY);
      savedToken = sessionStorage.getItem(SESSION_MANAGER_TOKEN_KEY);
    } catch {
      // ignore
    }

    // If no saved profile in this tab session, open the "Chi sei?" modal immediately!
    if (!savedKey) {
      setPickerOpen(true);
    }

    (async () => {
      const loaded = await fetchProfiles();
      if (cancelled) return;

      if (savedKey) {
        const found = loaded.find((p) => p.key === savedKey) || null;
        if (found) {
          if (found.role === "manager" && !savedToken) {
            try {
              sessionStorage.removeItem(SESSION_PROFILE_KEY);
            } catch {}
            setActiveProfile(null);
            setPickerOpen(true);
          } else {
            setActiveProfile(found);
            setManagerToken(found.role === "manager" ? savedToken : null);
            setPickerOpen(false);
          }
        } else {
          setPickerOpen(true);
        }
      } else {
        setPickerOpen(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fetchProfiles]);

  const selectNonManagerProfile = useCallback((profile: AppProfile) => {
    if (profile.role === "manager") return;
    setActiveProfile(profile);
    setManagerToken(null);
    setPickerOpen(false);
    try {
      sessionStorage.setItem(SESSION_PROFILE_KEY, profile.key);
      sessionStorage.removeItem(SESSION_MANAGER_TOKEN_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  const completeManagerUnlock = useCallback((managerProfile: AppProfile, token: string) => {
    setActiveProfile(managerProfile);
    setManagerToken(token);
    setManagerPasswordConfigured(true);
    setPickerOpen(false);
    try {
      sessionStorage.setItem(SESSION_PROFILE_KEY, managerProfile.key);
      sessionStorage.setItem(SESSION_MANAGER_TOKEN_KEY, token);
    } catch {
      // ignore
    }
  }, []);

  const updateManagerToken = useCallback((token: string) => {
    setManagerToken(token);
    setManagerPasswordConfigured(true);
    try {
      sessionStorage.setItem(SESSION_MANAGER_TOKEN_KEY, token);
    } catch {
      // ignore
    }
  }, []);

  const clearProfile = useCallback(() => {
    setActiveProfile(null);
    setManagerToken(null);
    setPickerOpen(true);
    try {
      sessionStorage.removeItem(SESSION_PROFILE_KEY);
      sessionStorage.removeItem(SESSION_MANAGER_TOKEN_KEY);
    } catch {
      // ignore
    }
  }, []);

  const openPicker = useCallback(() => {
    setHydrated(true);
    setPickerOpen(true);
    if (profiles.length === 0) {
      fetchProfiles();
    }
  }, [profiles.length, fetchProfiles]);

  const closePicker = useCallback(() => {
    if (activeProfile) {
      setPickerOpen(false);
    }
  }, [activeProfile]);

  const refreshProfiles = useCallback(async () => {
    const loaded = await fetchProfiles();
    setActiveProfile((curr) => {
      if (!curr) return null;
      return loaded.find((p) => p.key === curr.key) || curr;
    });
  }, [fetchProfiles]);

  const isManager = activeProfile?.role === "manager" && Boolean(managerToken);

  const getWorkspaceHeaders = useCallback((): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (activeProfile?.key) headers["x-profile-key"] = activeProfile.key;
    if (isManager && managerToken) headers["x-manager-token"] = managerToken;
    return headers;
  }, [activeProfile, isManager, managerToken]);

  const isMine = useCallback(
    (input: ProfileHighlightInput): boolean => {
      if (!activeProfile) return false;

      // Desk highlights reception / unassigned / tour spontanei / desk tasks
      if (activeProfile.role === "desk") {
        if (input.isDeskTask) return true;
        const isUnassigned =
          input.unassigned === true || (!input.consulenteId && !input.consulenteName);
        if (isUnassigned) return true;
        if (input.section === "TOUR SPONTANEI") return true;
        return false;
      }

      // Consultant or Roberto (Club Manager linked to Roberto consulenteId)
      if (activeProfile.consulenteId && input.consulenteId) {
        if (String(input.consulenteId) === String(activeProfile.consulenteId)) return true;
      }
      if (activeProfile.name && input.consulenteName) {
        if (
          input.consulenteName.trim().toLowerCase() === activeProfile.name.trim().toLowerCase()
        ) {
          return true;
        }
      }
      return false;
    },
    [activeProfile]
  );

  const value = useMemo<ProfileContextValue>(
    () => ({
      profiles,
      activeProfile,
      managerToken,
      managerPasswordConfigured,
      loadingProfiles,
      pickerOpen: pickerOpen || (hydrated && !loadingProfiles && !activeProfile),
      isManager,
      openPicker,
      closePicker,
      selectNonManagerProfile,
      completeManagerUnlock,
      updateManagerToken,
      clearProfile,
      refreshProfiles,
      getWorkspaceHeaders,
      isMine,
    }),
    [
      profiles,
      activeProfile,
      managerToken,
      managerPasswordConfigured,
      loadingProfiles,
      hydrated,
      pickerOpen,
      isManager,
      openPicker,
      closePicker,
      selectNonManagerProfile,
      completeManagerUnlock,
      updateManagerToken,
      clearProfile,
      refreshProfiles,
      getWorkspaceHeaders,
      isMine,
    ]
  );

  return <ProfileContext.Provider value={value}>{children}</ProfileContext.Provider>;
}

export function useProfile(): ProfileContextValue {
  const ctx = useContext(ProfileContext);
  if (!ctx) {
    throw new Error("useProfile must be used inside <ProfileProvider>");
  }
  return ctx;
}
