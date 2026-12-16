"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { LayoutDashboard, Users, UserPlus, Settings, BarChart3, X, ArrowLeftRight, CalendarCheck, Ticket, Stethoscope, ChevronRight, PanelLeftClose, PanelLeftOpen, Search, Sparkles, Contact2, RefreshCw, MessageSquare, KanbanSquare, ShieldCheck } from "lucide-react";
import { useState, useEffect } from "react";
import { useProfile } from "@/contexts/ProfileContext";
import { PROFILE_ACCENT_STYLES } from "@/lib/workspaceTypes";

type NavItem = 
  | { type?: "link"; label: string; href: string; icon: any }
  | { type: "divider"; id: string };

const NAV_ITEMS: NavItem[] = [
    { label: "Dashboard", href: "/", icon: LayoutDashboard },
    { label: "Agenda", href: "/agenda", icon: CalendarCheck },
    { label: "Task & Note", href: "/tasks", icon: KanbanSquare },
    { type: "divider", id: "div-1" },
    { label: "Clienti", href: "/clienti", icon: Contact2 },
    { label: "Rinnovi", href: "/rinnovi", icon: RefreshCw },
    { label: "Consegna Pass", href: "/consegna-pass", icon: Ticket },
    { label: "Leads", href: "/leads", icon: UserPlus },
    { label: "Invio WhatsApp", href: "/whatsapp", icon: MessageSquare },
    { type: "divider", id: "div-2" },
    { label: "Reportistica", href: "/reportistica", icon: BarChart3 },
    { label: "Chiedi ai Dati", href: "/ask", icon: Sparkles },
    { type: "divider", id: "div-3" },
    { label: "Visite Mediche", href: "/visite-mediche", icon: Stethoscope },
    { type: "divider", id: "div-4" },
    { label: "Impostazioni", href: "/settings", icon: Settings },
];

export default function Sidebar({ isOpen, onClose }: { isOpen: boolean; onClose: () => void; }) {
    const pathname = usePathname();
    const [collapsed, setCollapsed] = useState(false);
    const { activeProfile, isManager, openPicker } = useProfile();
    const profileAccent = activeProfile ? PROFILE_ACCENT_STYLES[activeProfile.accent] : null;

    useEffect(() => {
        const saved = localStorage.getItem("sidebar-collapsed");
        if (saved === "true") setCollapsed(true);
    }, []);

    const toggleCollapse = () => {
        const newState = !collapsed;
        setCollapsed(newState);
        localStorage.setItem("sidebar-collapsed", String(newState));
    };

    return (
        <>
            <div className={cn("fixed inset-0 z-40 bg-slate-900/20 backdrop-blur-sm transition-opacity md:hidden", isOpen ? "opacity-100" : "opacity-0 pointer-events-none")} onClick={onClose} />
            <aside className={cn(
                "fixed inset-y-0 left-0 z-50 bg-[#fbfbfb] border-r border-slate-200 transition-all duration-300 ease-in-out md:static flex flex-col shadow-2xl md:shadow-none",
                isOpen ? "translate-x-0" : "-translate-x-full md:translate-x-0",
                collapsed ? "w-[64px]" : "w-56"
            )}>
                <div className={cn("h-[54px] flex items-center border-b border-slate-200 transition-all relative shrink-0", collapsed ? "justify-center px-1" : "px-4")}>
                    {!collapsed ? (
                        <div className="flex items-center w-full justify-start py-1.5">
                            <img src="/app-logo.png" alt="Restart" className="h-8 w-auto object-contain" />
                        </div>
                    ) : (
                        <img
                            src="/logo-r-compact.png"
                            alt="Restart"
                            className="h-7 w-auto max-w-[38px] object-contain select-none"
                        />
                    )}
                    <button onClick={onClose} className="ml-auto md:hidden p-1.5 text-slate-400 hover:text-slate-700 rounded-md absolute right-2.5"><X size={18} /></button>
                </div>
                
                {/* Search Bar Trigger */}
                <div className={cn("border-b border-slate-200/50 bg-[#f8f9fa] shrink-0", collapsed ? "p-1.5" : "px-2.5 py-2")}>
                    <button 
                        onClick={() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }))}
                        className={cn(
                            "w-full flex items-center bg-white border border-slate-200 text-slate-400 rounded-lg hover:border-cyan-300 hover:text-cyan-600 hover:shadow-sm shadow-2xs transition-all group",
                            collapsed ? "p-2 justify-center" : "px-2.5 py-1.5 gap-2.5"
                        )}
                        title="Ricerca Globale (Cmd+K)"
                    >
                        <Search size={15} className="group-hover:scale-110 transition-transform" />
                        {!collapsed && (
                            <>
                                <span className="flex-1 text-left text-xs font-semibold">Cerca...</span>
                                <span className="text-[10px] font-bold bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200 text-slate-400">⌘K</span>
                            </>
                        )}
                    </button>
                </div>

                <nav className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5 custom-scrollbar">
                    {NAV_ITEMS.filter((item) => {
                        if (!isManager) {
                            if (item.type === "divider" && item.id === "div-4") return false;
                            if (item.type !== "divider" && item.href === "/settings") return false;
                        }
                        return true;
                    }).map((item) => {
                        if (item.type === "divider") {
                            return (
                                <div 
                                    key={item.id} 
                                    className="my-1.5 border-t border-slate-200/80 mx-2"
                                />
                            );
                        }

                        const isActive = pathname === item.href;
                        return (
                            <Link key={item.href} href={item.href} onClick={() => onClose()} title={collapsed ? item.label : ""} className={cn(
                                "relative flex items-center gap-2.5 rounded-lg text-[13px] font-semibold transition-all duration-150 group select-none",
                                collapsed ? "justify-center px-0 py-2" : "px-3 py-1.5",
                                isActive ? "bg-cyan-50 text-cyan-700 font-bold border border-cyan-100" : "text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                            )}>
                                {isActive && !collapsed && <div className="absolute left-0 top-0 bottom-0 w-1 bg-cyan-500 rounded-l-lg"></div>}
                                <item.icon size={17} strokeWidth={isActive ? 2.4 : 2} className={cn("transition-transform duration-200 flex-shrink-0", isActive ? "text-cyan-600" : "text-slate-400 group-hover:text-slate-700")} />
                                {!collapsed && <span className="relative z-10 whitespace-nowrap truncate">{item.label}</span>}
                            </Link>
                        );
                    })}
                </nav>

                <div className={cn("border-t border-slate-200 bg-[#fbfbfb] transition-all shrink-0", collapsed ? "p-1.5 space-y-1.5" : "p-2.5 space-y-1.5")}>
                    <button onClick={toggleCollapse} className="hidden md:flex w-full items-center justify-center p-1.5 text-slate-400 hover:text-[#21b5ba] hover:bg-slate-100 rounded-lg transition-all cursor-pointer" title={collapsed ? "Espandi" : "Riduci"}>
                        {collapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
                    </button>
                    <button
                        type="button"
                        onClick={openPicker}
                        className={cn(
                            "w-full flex items-center rounded-xl border border-slate-200/80 bg-white hover:bg-slate-50 hover:border-cyan-300 shadow-2xs transition-all group cursor-pointer text-left",
                            collapsed ? "justify-center p-1.5" : "gap-2.5 p-2"
                        )}
                        title={activeProfile ? `${activeProfile.name} (${activeProfile.subtitle}) — Clicca per cambiare profilo` : "Seleziona profilo"}
                    >
                        <div className={cn(
                            "h-7 w-7 rounded-lg flex items-center justify-center font-black text-[11px] flex-shrink-0 shadow-xs",
                            profileAccent ? profileAccent.avatarBg : "bg-slate-800 text-white"
                        )}>
                            {activeProfile?.initials || "?"}
                        </div>
                        {!collapsed && (
                            <>
                                <div className="flex-1 min-w-0">
                                    <div className="text-[12px] font-extrabold text-slate-900 truncate flex items-center gap-1 leading-tight">
                                        {activeProfile?.name || "Scegli profilo"}
                                        {activeProfile?.role === "manager" && (
                                            <ShieldCheck size={12} className="text-indigo-600 shrink-0" />
                                        )}
                                    </div>
                                    <div className="text-[10px] font-medium text-slate-400 truncate leading-tight mt-0.5">
                                        {activeProfile?.subtitle || "Clicca per selezionare"}
                                    </div>
                                </div>
                                <span
                                    className="text-slate-400 group-hover:text-[#21b5ba] p-1 rounded-lg transition-all"
                                    title="Cambia profilo"
                                >
                                    <ArrowLeftRight size={14} />
                                </span>
                            </>
                        )}
                    </button>
                </div>
            </aside>
        </>
    );
}
