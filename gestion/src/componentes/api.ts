/** Cliente mínimo de la API del panel. Los errores llegan unificados: `{ error, mensaje?, id_peticion }`. */
export class ErrorApi extends Error {
  constructor(readonly codigo: string, readonly estado: number, readonly detalle?: string | null) { super(codigo); }
}

export async function llamar<T = unknown>(metodo: "GET" | "POST" | "DELETE", ruta: string, cuerpo?: unknown): Promise<T> {
  const res = await fetch(ruta, {
    method: metodo,
    headers: cuerpo === undefined ? undefined : { "content-type": "application/json" },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) {
    const codigo: string = datos.error ?? "interno";
    // Avisos globales: el panel los muestra arriba aunque quien llamó ya muestre su propio error
    if (typeof window !== "undefined" && ruta !== "/api/login") {
      if (codigo === "sesion") window.dispatchEvent(new Event("sesion-terminada"));
      else if (["demasiadas_peticiones", "no_disponible"].includes(codigo)) window.dispatchEvent(new CustomEvent("aviso-global", { detail: codigo }));
    }
    throw new ErrorApi(codigo, res.status, datos.mensaje);
  }
  return datos as T;
}

export async function subirFormulario<T = unknown>(ruta: string, formData: FormData): Promise<T> {
  const res = await fetch(ruta, { method: "POST", body: formData });
  const datos = await res.json().catch(() => ({}));
  if (!res.ok) {
    const codigo: string = datos.error ?? "interno";
    if (typeof window !== "undefined" && codigo === "sesion") window.dispatchEvent(new Event("sesion-terminada"));
    throw new ErrorApi(codigo, res.status, datos.mensaje);
  }
  return datos as T;
}

const TEXTOS: Record<string, string> = {
  credenciales: "Usuario o contraseña incorrectos.",
  bloqueado: "Demasiados intentos.",
  demasiadas_peticiones: "Demasiadas peticiones; espera un momento.",
  sesion: "Tu sesión terminó. Vuelve a entrar.",
  sin_permiso: "No tienes permiso para hacer esto.",
  cupo_agotado: "El cupo de esta asignación se agotó.",
  asignacion_no_activa: "La asignación no está activa: no se pueden emitir accesos.",
  asignacion_vencida: "La asignación venció.",
  transicion_invalida: "Esa acción no es válida para el estado actual.",
  entrada: "Revisa los datos del formulario.",
  conflicto: "Conflicto con el estado actual.",
  usuario_ocupado: "Ese usuario ya existe.",
  ya_emitida: "Esa emisión ya se hizo (el PIN y el enlace solo se muestran una vez).",
  no_disponible: "El servicio no está disponible.",
  interno: "Error interno. Intenta de nuevo.",
  no_existe: "El agente no tiene esa conversación.",
  ventana_cerrada: "Pasaron más de 24 h desde el último mensaje del cliente: WhatsApp no permite escribirle hasta que responda.",
  agente_no_configurado: "El agente de WhatsApp todavía no está conectado.",
  agente_no_disponible: "El agente de WhatsApp no responde. Intenta en un momento.",
  agente_error: "El agente de WhatsApp tuvo un problema. Intenta de nuevo.",
};

export function mensajeDe(e: unknown): string {
  if (e instanceof ErrorApi) {
    const base = TEXTOS[e.codigo] ?? e.codigo;
    return e.detalle && ["bloqueado", "demasiadas_peticiones", "conflicto"].includes(e.codigo) ? `${base} ${e.detalle}` : base;
  }
  return "No se pudo conectar.";
}
