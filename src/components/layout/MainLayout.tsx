"use client";

import { useState, Suspense } from "react";
import { usePathname } from "next/navigation";
import Sidebar from "./Sidebar";
import TopBar from "./TopBar";
import CommandPalette from "../ui/CommandPalette";
import MobileNav from "./MobileNav";
import { ProfileProvider } from "@/contexts/ProfileContext";
import ProfileGateModal from "../profile/ProfileGateModal";
import TaskReminderNotifier from "../tasks/TaskReminderNotifier";

export default function MainLayout({ children }: { children: React.ReactNode }) {
    const [sidebarOpen, setSidebarOpen] = useState(false);
    const pathname = usePathname();
    const isFullWidth = pathname?.startsWith("/leads") || pathname?.startsWith("/consulenze") || pathname?.startsWith("/reportistica") || pathname?.startsWith("/consegna-pass") || pathname?.startsWith("/agenda") || pathname?.startsWith("/tasks") || pathname?.startsWith("/visite-mediche") || pathname?.startsWith("/ask") || pathname?.startsWith("/clienti") || pathname?.startsWith("/rinnovi") || pathname?.startsWith("/settings");

    const isLogin = pathname === "/login";
    const isTvDisplay = pathname === "/tv" || pathname?.startsWith("/tv/") || pathname === "/tv-lite" || pathname?.startsWith("/tv-lite/");

    if (isLogin) {
        return <div className="min-h-screen bg-slate-50">{children}</div>;
    }

    if (isTvDisplay) {
        return <div className="fixed inset-0 w-screen h-screen bg-black overflow-hidden">{children}</div>;
    }

    return (
        <ProfileProvider>
            <ProfileGateModal />
            <TaskReminderNotifier />
            <div className="flex h-screen bg-slate-50 overflow-hidden font-sans text-slate-900">
                <CommandPalette />

                {/* Desktop Sidebar - Hidden on Mobile */}
                <div className="hidden md:flex">
                    <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
                </div>

                <div className="flex-1 flex flex-col min-w-0 overflow-hidden pt-16 md:pt-0 md:pb-0">
                    {/* Desktop TopBar - Hidden on Mobile - REMOVED as requested */}
                    {/* <div className="hidden md:block">
                        <Suspense fallback={<div className="h-16 bg-white/50 border-b border-slate-200" />}>
                            <TopBar onMenuClick={() => setSidebarOpen(true)} />
                        </Suspense>
                    </div> */}

                    <main className={`flex-1 overflow-y-auto scroll-smooth ${isFullWidth ? 'p-0' : 'p-4 md:p-6 lg:p-8'}`}>
                        {isFullWidth ? (
                            children
                        ) : (
                            <div className="max-w-7xl mx-auto space-y-8">
                                {children}
                            </div>
                        )}
                    </main>
                </div>

                {/* Mobile Navigation (Includes Header) */}
                <MobileNav />
            </div>
        </ProfileProvider>
    );
}
