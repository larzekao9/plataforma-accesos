"use client";
import { useState } from "react";
import { llamar, mensajeDe } from "../../componentes/api";

export default function Login() {
  const [error, setError] = useState<string | null>(null);
  const [cargando, setCargando] = useState(false);

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setCargando(true);
    setError(null);
    try {
      await llamar("POST", "/api/login", { usuario: String(f.get("usuario")), clave: String(f.get("clave")) });
      window.location.assign("/");
    } catch (err) {
      setError(mensajeDe(err));
      setCargando(false);
    }
  }

  return (
    <div className="centro">
      <div className="tarjeta login">
        <h1>Gestión de accesos</h1>
        <p className="suave">Ingreso del personal (administrador o vendedor).</p>
        <form onSubmit={enviar}>
          <label>Usuario<input name="usuario" autoComplete="username" required /></label>
          <label>Contraseña<input name="clave" type="password" autoComplete="current-password" required /></label>
          <button className="boton" disabled={cargando}>{cargando ? "Entrando…" : "Entrar"}</button>
          {error && <p className="error" role="alert">{error}</p>}
        </form>
      </div>
    </div>
  );
}
