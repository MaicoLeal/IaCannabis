"use client";

import React, { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Lock, Sprout } from "lucide-react";

const DEMO_ACCOUNTS = [
  { label: "Administrador", email: "admin@agronorte-demo.local", pass: "DemoAgronorte2026!" },
  { label: "Operador", email: "operador@agronorte-demo.local", pass: "DemoAgronorte2026!" },
  { label: "Calidad", email: "calidad@agronorte-demo.local", pass: "DemoAgronorte2026!" },
  { label: "Consulta", email: "consulta@agronorte-demo.local", pass: "DemoAgronorte2026!" },
];

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get("next") || "/";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? "No se pudo iniciar sesión.");
        return;
      }
      router.push(nextPath.startsWith("/") ? nextPath : "/");
      router.refresh();
    } catch {
      setError("Sin conexión con el servidor. Verificá tu internet e intentá de nuevo.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4 bg-gradient-to-b from-emerald-950 via-[#0e5132] to-emerald-900">
      <div className="w-full max-w-md bg-white rounded-2xl shadow-xl p-6 sm:p-8 space-y-6">
        <div className="text-center space-y-2">
          <div className="mx-auto w-12 h-12 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
            <Sprout className="w-7 h-7" />
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">
            Cooperativa Agronorte
          </h1>
          <p className="text-sm text-slate-600">
            Trazabilidad de Vivero · Acceso autenticado (Paraguay)
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Correo electrónico
            </label>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="usuario@agronorte-demo.local"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Contraseña
            </label>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-[#146c43] hover:bg-[#0e5132] text-white font-semibold text-sm flex items-center justify-center gap-2 transition disabled:opacity-60"
          >
            <Lock className="w-4 h-4" />
            {loading ? "Ingresando..." : "Iniciar sesión"}
          </button>
        </form>

        <div className="pt-4 border-t border-slate-200 space-y-2">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">
            Accesos ficticios de demostración local
          </p>
          <div className="grid grid-cols-2 gap-2">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                onClick={() => {
                  setEmail(acc.email);
                  setPassword(acc.pass);
                }}
                className="px-2.5 py-2 rounded-lg border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100 text-left text-xs transition"
              >
                <div className="font-semibold text-emerald-900">{acc.label}</div>
                <div className="text-[11px] text-slate-600 truncate">{acc.email}</div>
              </button>
            ))}
          </div>
          <p className="text-[11px] text-slate-500">
            Los códigos QR no contienen datos personales y exigen iniciar sesión para abrir cualquier ficha.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-emerald-950" />}>
      <LoginForm />
    </Suspense>
  );
}
