import { exportJWK, generateKeyPair, SignJWT, type JSONWebKeySet } from "jose";

export const ISS = "https://acceso.test";
export const AUD = "microcurso";
export const SUB = "11111111-1111-4111-8111-111111111111";

export interface Par { privateKey: CryptoKey; jwks: JSONWebKeySet; kid: string }
export async function nuevoPar(kid = "kid-1"): Promise<Par> {
  const { publicKey, privateKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
  return { privateKey, kid, jwks: { keys: [{ ...(await exportJWK(publicKey)), kid, alg: "EdDSA", use: "sig" }] } };
}

export function firmar(par: Par, o: { ahora: Date; ttl?: number; aud?: string; iss?: string; typ?: string; kid?: string | null; sin?: string[] } = { ahora: new Date() }): Promise<string> {
  const iat = Math.floor(o.ahora.getTime() / 1000);
  const claims: Record<string, unknown> = { iss: o.iss ?? ISS, aud: o.aud ?? AUD, sub: SUB, iat, exp: iat + (o.ttl ?? 900), jti: "jti-" + Math.random().toString(36).slice(2) };
  for (const k of o.sin ?? []) delete claims[k];
  const cab: { alg: string; typ: string; kid?: string } = { alg: "EdDSA", typ: o.typ ?? "at+jwt" };
  if (o.kid !== null) cab.kid = o.kid ?? par.kid;
  return new SignJWT(claims).setProtectedHeader(cab).sign(par.privateKey);
}

/** fetch falso que sirve un JWKS y se puede romper. */
export function servidorJwks(par: { jwks: JSONWebKeySet }) {
  const estado = { jwks: par.jwks, modo: "ok" as "ok" | "caido" | "500" | "vacio" | "lento", llamadas: 0 };
  const fetchFalso = (async (_url: string | URL | Request, init?: RequestInit) => {
    estado.llamadas++;
    if (estado.modo === "caido") throw new Error("ECONNREFUSED");
    if (estado.modo === "500") return new Response("x", { status: 500 });
    if (estado.modo === "vacio") return Response.json({ keys: [] });
    if (estado.modo === "lento") await new Promise((_, rej) => init?.signal?.addEventListener("abort", () => rej(new Error("timeout"))));
    return Response.json(estado.jwks);
  }) as unknown as typeof fetch;
  return { estado, fetch: fetchFalso };
}
