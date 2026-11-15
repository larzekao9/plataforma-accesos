"use client";
import { ArrowRight, Eye, EyeOff, IdCard, Lock, ShieldCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { llamar, mensajeDe } from "../../componentes/api";
import { Aviso, Boton, Campo, claseInput } from "../../componentes/ui";

export default function Login() {
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);
  const [ver, setVer] = useState(false);
  const [sesionTerminada, setSesionTerminada] = useState(false);

  useEffect(() => { setSesionTerminada(new URLSearchParams(window.location.search).get("m") === "sesion"); }, []);

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setCargando(true); setError(null);
    try {
      await llamar("POST", "/api/login", { usuario: String(f.get("usuario")), clave: String(f.get("clave")) });
      window.location.assign("/");
    } catch (err) { setError(mensajeDe(err)); setCargando(false); }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-4">
      <div className="w-full max-w-[420px] rounded-2xl border border-borde bg-card p-6 shadow-[0_4px_12px_rgba(15,23,42,0.06)] sm:p-8">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <span className="flex size-14 items-center justify-center rounded-2xl bg-primary-soft text-primary-strong"><ShieldCheck className="size-7" aria-hidden /></span>
          <span className="rounded-full bg-soft px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-muted">Acceso para administrador y vendedor</span>
          <div><h1 className="text-2xl font-bold tracking-tight">Gestión de Accesos</h1><p className="mt-1 text-sm text-muted">Panel de control de accesos a productos digitales</p></div>
        </div>
        {sesionTerminada && !error && <div className="mb-4"><Aviso tipo="warn">Tu sesión terminó. Vuelve a entrar.</Aviso></div>}
        <form onSubmit={enviar} className="flex flex-col gap-4">
          <Campo etiqueta="Usuario" derecha="Obligatorio">{(id) => (
            <div className="relative"><IdCard className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /><input id={id} name="usuario" required autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder="ej. demo-vendedor" className={`${claseInput} pl-10`} /></div>)}</Campo>
          <Campo etiqueta="Contraseña">{(id) => (
            <div className="relative"><Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden /><input id={id} name="clave" type={ver ? "text" : "password"} required autoComplete="current-password" className={`${claseInput} pl-10 pr-11`} />
              <button type="button" aria-label={ver ? "Ocultar contraseña" : "Mostrar contraseña"} onClick={() => setVer((v) => !v)} className="absolute right-1 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-lg text-muted hover:bg-borde/60">{ver ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button></div>)}</Campo>
          {error && <Aviso tipo="error">{error}</Aviso>}
          <Boton type="submit" ancho cargando={cargando}>{cargando ? "Entrando…" : <>Entrar al panel<ArrowRight className="size-4" aria-hidden /></>}</Boton>
        </form>
      </div>
      <p className="text-center text-xs text-muted">Los enlaces y PIN que emitas se muestran una sola vez.</p>
    </div>
  );
}
