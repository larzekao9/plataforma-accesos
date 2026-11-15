// Prueba de carga simple (sin dependencias) contra un validador en marcha. Mide p50/p95/p99, peticiones/s y errores.
//   npm run carga -- --url http://localhost:3001 --api-key pak_… --jwt <token> --enlace <token-del-link> --pin 123456 [--segundos 10] [--concurrencia 20]
// Escenarios: jwks (lo que más tráfico tendrá), validar, renovar y portal (link + PIN; cada petición con una IP distinta
// para no tropezar con el límite por IP; igual los demás: simulan muchos servidores de productos). Objetivo del plan: validación p95 < 100 ms. SOLO contra entornos de prueba.
const a = process.argv.slice(2);
const opc = (n: string, d?: string) => { const i = a.indexOf(`--${n}`); return i >= 0 ? a[i + 1] : d; };
const URL_BASE = (opc("url", "http://localhost:3001") as string).replace(/\/+$/, "");
const SEG = Number(opc("segundos", "10")), CONC = Number(opc("concurrencia", "20"));
const KEY = opc("api-key"), JWT = opc("jwt"), ENLACE = opc("enlace"), PIN = opc("pin");

interface Escenario { nombre: string; ok: (s: number) => boolean; peticion: () => Promise<Response> }
const json = { "content-type": "application/json" };
const aleatoria = () => `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const escenarios: Escenario[] = [
  { nombre: "GET /.well-known/jwks.json", ok: (s) => s === 200, peticion: () => fetch(`${URL_BASE}/.well-known/jwks.json`, { headers: { "x-forwarded-for": aleatoria() } }) },
];
if (KEY && JWT) {
  escenarios.push({ nombre: "POST /v1/validar", ok: (s) => s === 200, peticion: () => fetch(`${URL_BASE}/v1/validar`, { method: "POST", headers: { ...json, "x-forwarded-for": aleatoria(), authorization: `Bearer ${KEY}` }, body: JSON.stringify({ token: JWT }) }) });
  escenarios.push({ nombre: "POST /v1/renovar", ok: (s) => s === 200, peticion: () => fetch(`${URL_BASE}/v1/renovar`, { method: "POST", headers: { ...json, "x-forwarded-for": aleatoria(), authorization: `Bearer ${KEY}` }, body: JSON.stringify({ token: JWT }) }) });
}
if (ENLACE && PIN) {
  escenarios.push({ nombre: "POST /a/<token> (PIN correcto)", ok: (s) => s === 200, peticion: () => fetch(`${URL_BASE}/a/${ENLACE}`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": aleatoria() }, body: `pin=${PIN}` }) });
}

const pct = (v: number[], p: number) => v[Math.min(v.length - 1, Math.floor((p / 100) * v.length))] ?? 0;

console.log(`Carga contra ${URL_BASE}: ${CONC} conexiones simultáneas, ${SEG} s por escenario\n`);
console.log("escenario".padEnd(34), "req/s".padStart(8), "p50 ms".padStart(8), "p95 ms".padStart(8), "p99 ms".padStart(8), "máx ms".padStart(8), "errores".padStart(9));
let hayError = false;
for (const e of escenarios) {
  const lat: number[] = []; let errores = 0; let total = 0;
  const fin = Date.now() + SEG * 1000;
  await Promise.all(Array.from({ length: CONC }, async () => {
    while (Date.now() < fin) {
      const t0 = performance.now();
      try { const r = await e.peticion(); await r.arrayBuffer(); if (!e.ok(r.status)) errores++; } catch { errores++; }
      lat.push(performance.now() - t0); total++;
    }
  }));
  lat.sort((x, y) => x - y);
  if (errores > 0) hayError = true;
  console.log(e.nombre.padEnd(34), (total / SEG).toFixed(0).padStart(8), pct(lat, 50).toFixed(1).padStart(8), pct(lat, 95).toFixed(1).padStart(8), pct(lat, 99).toFixed(1).padStart(8), (lat[lat.length - 1] ?? 0).toFixed(0).padStart(8), `${errores}/${total}`.padStart(9));
}
process.exitCode = hayError ? 1 : 0;

export {};
