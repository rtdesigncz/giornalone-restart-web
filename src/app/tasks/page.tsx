// src/app/tasks/page.tsx
export const dynamic = "force-dynamic";

import { Suspense } from "react";
import WorkspaceBoard from "@/components/tasks/WorkspaceBoard";

export default function TasksPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-slate-500">Caricamento bacheca task...</div>}>
      <WorkspaceBoard />
    </Suspense>
  );
}
