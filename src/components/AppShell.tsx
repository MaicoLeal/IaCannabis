"use client";

import React, { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Boxes,
  ClipboardCheck,
  Database,
  LayoutDashboard,
  LogOut,
  Printer,
  QrCode,
  Radio,
  RefreshCw,
  Search,
  Sprout,
  Truck,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { UserProfile } from "@/domain/types";
import { ROLE_LABELS_ES_PY } from "@/domain/rbac";
import { OfflineDraftProvider, useOfflineDrafts } from "./OfflineDraftProvider";

const NAV_ITEMS = [
  { href: "/", label: "Panel", icon: LayoutDashboard },
  { href: "/trazabilidad", label: "Buscar QR", icon: QrCode },
  { href: "/madres", label: "Plantas Madre", icon: Sprout },
  { href: "/actividades", label: "Actividades", icon: ClipboardCheck },
  { href: "/lotes", label: "Lotes y Calidad", icon: Boxes },
  { href: "/entregas", label: "Entregas", icon: Truck },
  { href: "/etiquetas", label: "Etiquetas QR", icon: Printer },
  { href: "/catalogos", label: "Catálogos", icon: Database },
  { href: "/sensores", label: "Integraciones", icon: Radio },
];

function ShellInner({
  profile,
  children,
}: {
  profile: UserProfile;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { isOnline, pendingCount, syncing, syncAllAuto } = useOfflineDrafts();
  const [quickCode, setQuickCode] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  function handleQuickSearch(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = quickCode.trim();
    if (!cleaned) return;
    router.push(`/q/${encodeURIComponent(cleaned)}`);
    setQuickCode("");
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#f4f7f4] text-[#132219]">
      {/* Top Bar */}
      <header className="no-print sticky top-0 z-30 bg-[#0e5132] text-white shadow-sm">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Sprout className="w-6 h-6 text-emerald-300 shrink-0" />
            <div className="leading-tight">
              <div className="font-bold text-sm sm:text-base tracking-tight flex items-center gap-2">
                <span>IAcannabis</span>
                {profile.organization_name && (
                  <span className="text-xs font-normal text-emerald-200 hidden sm:inline">
                    · {profile.organization_name}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-emerald-200 flex items-center gap-2">
                <span>{profile.full_name}</span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-800/80 text-emerald-100 font-medium">
                  {ROLE_LABELS_ES_PY[profile.role]}
                </span>
              </div>
            </div>
          </div>

          {/* Quick QR/Code Search */}
          <form onSubmit={handleQuickSearch} className="flex items-center gap-1.5 flex-1 max-w-xs">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-emerald-200 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={quickCode}
                onChange={(e) => setQuickCode(e.target.value)}
                placeholder="Código o QR (ej. L-DEMO-001)"
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-emerald-900/70 border border-emerald-700 text-xs sm:text-sm text-white placeholder:text-emerald-200/70 focus:outline-none focus:ring-2 focus:ring-emerald-300"
              />
            </div>
            <button
              type="submit"
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold"
            >
              Abrir
            </button>
          </form>

          {/* Status & Logout */}
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-semibold ${
                isOnline
                  ? "bg-emerald-800 text-emerald-100"
                  : "bg-amber-500 text-amber-950"
              }`}
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {isOnline ? "En línea" : "Sin conexión"}
            </span>

            {pendingCount > 0 && (
              <button
                type="button"
                onClick={() => void syncAllAuto()}
                disabled={!isOnline || syncing}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-amber-400 text-amber-950 text-xs font-bold hover:bg-amber-300 disabled:opacity-60"
                title="Borradores pendientes de sincronizar"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
                {pendingCount} pendiente{pendingCount === 1 ? "" : "s"}
              </button>
            )}

            <button
              type="button"
              onClick={handleLogout}
              disabled={loggingOut}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-900/80 hover:bg-emerald-950 text-xs font-medium"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Salir</span>
            </button>
          </div>
        </div>

        {/* Navigation Strip */}
        <nav className="bg-[#146c43] border-t border-emerald-700/50 overflow-x-auto">
          <div className="max-w-7xl mx-auto px-2 sm:px-6 flex flex-nowrap md:flex-wrap items-center gap-1 py-1.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition shrink-0 ${
                    active
                      ? "bg-white text-[#0e5132] shadow-sm"
                      : "text-emerald-50 hover:bg-emerald-700/60"
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  {item.label}
                </Link>
              );
            })}
          </div>
        </nav>
      </header>

      {/* Offline Banner */}
      {!isOnline && (
        <div className="no-print bg-amber-100 border-b border-amber-300 text-amber-950 px-4 py-2 text-xs sm:text-sm flex items-center justify-center gap-2">
          <Activity className="w-4 h-4 shrink-0" />
          <span>
            <strong>Conexión inestable o sin internet:</strong> los registros de actividades y mediciones se conservarán como{" "}
            <strong>Pendiente de sincronizar</strong>. Liberación, entrega y estorno requieren validación en línea.
          </span>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6">
        {children}
      </main>

      <footer className="no-print border-t border-emerald-900/10 bg-white/70 py-3 px-4 text-center text-xs text-slate-600">
        <strong>IAcannabis</strong> · {profile.organization_name ?? "Cooperativa Agronorte"} (Paraguay) · Horarios almacenados en UTC y mostrados en{" "}
        <strong>America/Asuncion</strong>
      </footer>
    </div>
  );
}

export function AppShell({
  profile,
  children,
}: {
  profile: UserProfile;
  children: React.ReactNode;
}) {
  return (
    <OfflineDraftProvider userId={profile.id}>
      <ShellInner profile={profile}>{children}</ShellInner>
    </OfflineDraftProvider>
  );
}
