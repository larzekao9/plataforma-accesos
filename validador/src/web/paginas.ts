// Páginas HTML mínimas del portal del cliente (sin JavaScript propio, accesibles y con modo oscuro).
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const ESTILO = `:root{--f:#f6f7f9;--t:#fff;--x:#16181d;--s:#5b6270;--b:#dfe2e8;--p:#1f4fd8;--pt:#fff;--e:#b3261e}
@media(prefers-color-scheme:dark){:root{--f:#0f1115;--t:#181b22;--x:#eceef2;--s:#9aa2b1;--b:#2b303b;--p:#6d8dff;--pt:#0f1115;--e:#ff8a80}}
*{box-sizing:border-box}body{margin:0;background:var(--f);color:var(--x);font:16px/1.5 system-ui,sans-serif;min-height:100vh;display:grid;place-items:center;padding:16px}
main{width:min(380px,100%);background:var(--t);border:1px solid var(--b);border-radius:12px;padding:24px}
h1{font-size:1.2rem;margin:0 0 8px}p{margin:0 0 12px;color:var(--s)}label{display:block;margin:12px 0 4px;color:var(--s);font-size:.9rem}
input{width:100%;font:inherit;font-size:1.4rem;letter-spacing:.4em;text-align:center;padding:10px;border:1px solid var(--b);border-radius:8px;background:var(--f);color:var(--x)}
button{width:100%;margin-top:16px;font:inherit;padding:10px;border-radius:8px;border:0;background:var(--p);color:var(--pt);cursor:pointer}
.error{color:var(--e);margin-top:8px}`;

const pagina = (titulo: string, cuerpo: string) =>
  `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="referrer" content="no-referrer"><title>${esc(titulo)}</title><style>${ESTILO}</style></head><body><main>${cuerpo}</main></body></html>`;

export const paginaPin = (token: string, error?: string): string => pagina("Ingresa tu PIN",
  `<h1>Ingresa tu PIN</h1><p>Escribe el PIN de 6 dígitos que te dieron junto con el enlace.</p>
<form method="post" action="/a/${esc(token)}" autocomplete="off">
<label for="pin">PIN</label><input id="pin" name="pin" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required autofocus>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
<button type="submit">Entrar</button></form>`);

export const paginaMensaje = (titulo: string, texto: string): string => pagina(titulo, `<h1>${esc(titulo)}</h1><p>${esc(texto)}</p>`);

/** Entrega el token al producto con un POST automático (el token no viaja en la URL ni queda en historiales o logs). */
export const paginaRedireccion = (destino: string, token: string): string => pagina("Entrando…",
  `<h1>Entrando…</h1><p>Te llevamos a tu producto.</p>
<form id="f" method="post" action="${esc(destino)}"><input type="hidden" name="access_token" value="${esc(token)}"><noscript><button type="submit">Continuar</button></noscript></form>
<script>document.getElementById("f").submit()</script>`);

export const MENSAJES_RECHAZO: Record<"suspendido" | "revocado" | "vencido", string> = {
  suspendido: "Este acceso está suspendido. Contacta a quien te lo entregó.",
  revocado: "Este acceso fue revocado.",
  vencido: "Este acceso venció. Contacta a quien te lo entregó para renovarlo.",
};
