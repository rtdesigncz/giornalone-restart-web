// src/app/api/profile/manager-auth/route.ts
import { NextResponse } from "next/server";
import {
  getWorkspaceAdminClient,
  isManagerPasswordConfigured,
  setManagerPassword,
  signManagerToken,
  verifyManagerPassword,
  verifyManagerToken,
} from "@/lib/workspaceServer";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const action = String(body?.action || "verify");
    const supabase = getWorkspaceAdminClient();

    if (action === "setup") {
      const alreadyConfigured = await isManagerPasswordConfigured(supabase);
      if (alreadyConfigured) {
        return NextResponse.json(
          { error: "La password Club Manager è già configurata." },
          { status: 400 }
        );
      }

      const password = String(body?.password || "").trim();
      if (password.length < 4) {
        return NextResponse.json(
          { error: "La password deve contenere almeno 4 caratteri." },
          { status: 400 }
        );
      }

      await setManagerPassword(supabase, password);
      const token = signManagerToken();
      return NextResponse.json({ ok: true, token });
    }

    if (action === "verify") {
      const password = String(body?.password || "");
      const configured = await isManagerPasswordConfigured(supabase);
      if (!configured) {
        return NextResponse.json(
          { error: "Password non ancora configurata.", needsSetup: true },
          { status: 400 }
        );
      }

      const valid = await verifyManagerPassword(supabase, password);
      if (!valid) {
        return NextResponse.json(
          { error: "Password Club Manager errata." },
          { status: 401 }
        );
      }

      const token = signManagerToken();
      return NextResponse.json({ ok: true, token });
    }

    if (action === "change") {
      const tokenHeader = req.headers.get("x-manager-token");
      if (!verifyManagerToken(tokenHeader)) {
        return NextResponse.json(
          { error: "Sessione Club Manager non valida. Riaccedi come Roberto." },
          { status: 403 }
        );
      }

      const currentPassword = String(body?.currentPassword || "");
      const newPassword = String(body?.newPassword || "").trim();

      if (newPassword.length < 4) {
        return NextResponse.json(
          { error: "La nuova password deve contenere almeno 4 caratteri." },
          { status: 400 }
        );
      }

      const validCurrent = await verifyManagerPassword(supabase, currentPassword);
      if (!validCurrent) {
        return NextResponse.json(
          { error: "La password attuale non è corretta." },
          { status: 401 }
        );
      }

      await setManagerPassword(supabase, newPassword);
      const freshToken = signManagerToken();
      return NextResponse.json({ ok: true, token: freshToken });
    }

    return NextResponse.json({ error: "Azione non valida." }, { status: 400 });
  } catch (err: any) {
    console.error("POST /api/profile/manager-auth error:", err);
    return NextResponse.json(
      { error: err?.message || "Errore autenticazione Club Manager" },
      { status: 500 }
    );
  }
}
