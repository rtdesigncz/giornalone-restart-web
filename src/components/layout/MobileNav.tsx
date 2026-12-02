"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import {
    LayoutDashboard,
    CalendarCheck,
    Users,
    UserPlus,
    Ticket,
    Stethoscope,
    Settings,
    Menu,
    X,
    Sparkles,
    Contact2,
    RefreshCw,
    BarChart3,
    MessageSquare,
} from "lucide-react";
import { createPortal } from "react-dom";

type NavItem = 
  | { type?: "link"; label: string; href: string; icon: any }
  | { type: "divider"; id: string };

const NAV_ITEMS: NavItem[] = [
    { label: "Dashboard", href: "/", icon: LayoutDashboard },
    { label: "Agenda", href: "/agenda", icon: CalendarCheck },
    { type: "divider", id: "mdiv-1" },
    { label: "Clienti", href: "/clienti", icon: Contact2 },
    { label: "Rinnovi", href: "/rinnovi", icon: RefreshCw },
    { label: "Consegna Pass", href: "/consegna-pass", icon: Ticket },
    { label: "Leads", href: "/leads", icon: UserPlus },
    { label: "Invio WhatsApp", href: "/whatsapp", icon: MessageSquare },
    { type: "divider", id: "mdiv-2" },
    { label: "Reportistica", href: "/reportistica", icon: BarChart3 },
    { label: "Chiedi ai Dati", href: "/ask", icon: Sparkles },
    { type: "divider", id: "mdiv-3" },
    { label: "Visite Mediche", href: "/visite-mediche", icon: Stethoscope },
    { type: "divider", id: "mdiv-4" },
    { label: "Impostazioni", href: "/settings", icon: Settings },
];

export default function MobileNav() {
    const pathname = usePathname();
    const [isOpen, setIsOpen] = useState(false);
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
    }, []);

    useEffect(() => {
        setIsOpen(false);
    }, [pathname]);

    useEffect(() => {
        if (isOpen) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = 'unset';
        }
        return () => {
            document.body.style.overflow = 'unset';
        };
    }, [isOpen]);



    return (
        <>
            {/* Top Header */}
            <header className="fixed top-0 left-0 right-0 h-16 bg-white border-b border-slate-200 z-40 md:hidden flex items-center justify-between px-4 shadow-sm">
                <div className="w-10"></div>
                <div className="flex items-center justify-center">
                    <img src="/app-logo.png" alt="Restart" className="h-10 w-auto object-contain" />
                </div>
                <button
                    onClick={() => setIsOpen(true)}
                    className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-slate-100 transition-colors text-slate-700"
                >
                    <Menu size={24} />
                </button>
            </header>

            <div className="h-16 md:hidden"></div>

            {/* Drawer Portal */}
            {mounted && createPortal(
                <>
                    <div
                        className={cn(
                            "fixed inset-0 bg-black/50 z-[60] md:hidden transition-opacity duration-300 backdrop-blur-sm",
                            isOpen ? "opacity-100" : "opacity-0 pointer-events-none"
                        )}
                        onClick={() => setIsOpen(false)}
                    />

                    <div
                        className={cn(
                            "fixed inset-y-0 right-0 w-[280px] bg-white z-[70] md:hidden shadow-2xl transform transition-transform duration-300 ease-out flex flex-col",
                            isOpen ? "translate-x-0" : "translate-x-full"
                        )}
                    >
                        <div className="h-16 flex items-center justify-between px-4 border-b border-slate-100">
                            <span className="font-bold text-slate-800 text-lg">Menu</span>
                            <button
                                onClick={() => setIsOpen(false)}
                                className="w-10 h-10 flex items-center justify-center rounded-full hover:bg-slate-100 text-slate-500"
                            >
                                <X size={24} />
                            </button>
                        </div>

                        <div className="flex-1 overflow-y-auto py-4 px-3 space-y-1">
                            {NAV_ITEMS.map((item) => {
                                if (item.type === "divider") {
                                    return <div key={item.id} className="my-2 border-t border-slate-100 mx-2" />;
                                }

                                const isActive = item.href === "/"
                                    ? pathname === "/"
                                    : pathname?.startsWith(item.href);

                                return (
                                    <Link
                                        key={item.label}
                                        href={item.href}
                                        className={cn(
                                            "flex items-center gap-3 px-4 py-3 rounded-xl transition-all duration-200",
                                            isActive
                                                ? "bg-[#21b5ba]/10 text-[#21b5ba] font-semibold"
                                                : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                                        )}
                                    >
                                        <item.icon
                                            size={20}
                                            strokeWidth={isActive ? 2.5 : 2}
                                        />
                                        <span className="text-base">{item.label}</span>
                                    </Link>
                                );
                            })}
                        </div>

                        <div className="p-4 border-t border-slate-100">
                            <div className="text-xs text-center text-slate-400">
                                © {new Date().getFullYear()} Restart Fitness Club
                            </div>
                        </div>
                    </div>
                </>,
                document.body
            )}
        </>
    );
}
