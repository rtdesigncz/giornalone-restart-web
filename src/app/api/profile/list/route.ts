// src/app/api/profile/list/route.ts
import { NextResponse } from "next/server";
import {
  getWorkspaceAdminClient,
  isManagerPasswordConfigured,
  loadAppProfiles,
} from "@/lib/workspaceServer";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const supabase = getWorkspaceAdminClient();
    const [profiles, managerPasswordConfigured] = await Promise.all([
      loadAppProfiles(supabase),
      isManagerPasswordConfigured(supabase),
    ]);

    return NextResponse.json(
      {
        profiles,
        managerPasswordConfigured,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (err: any) {
    console.error("GET /api/profile/list error:", err);
    return NextResponse.json(
      { error: err?.message || "Errore nel caricamento profili" },
      { status: 500 }
    );
  }
}
