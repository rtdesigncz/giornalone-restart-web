import { Suspense } from "react";
import WhatsAppSenderClient from "./WhatsAppSenderClient";

export const dynamic = "force-dynamic";

export default function WhatsAppPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-slate-500">Caricamento Centro Invii WhatsApp...</div>}>
      <WhatsAppSenderClient />
    </Suspense>
  );
}
