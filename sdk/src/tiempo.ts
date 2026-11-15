/** Corta una espera a los `ms` aunque la implementación de `fetch` ignore la señal de aborto (un validador colgado no cuelga al producto). */
export function conTiempo<T>(promesa: Promise<T>, ms: number, abortar?: AbortController): Promise<T> {
  let temporizador: ReturnType<typeof setTimeout>;
  const limite = new Promise<never>((_, rechazar) => {
    temporizador = setTimeout(() => { abortar?.abort(); rechazar(new Error("timeout")); }, ms);
  });
  return Promise.race([promesa, limite]).finally(() => clearTimeout(temporizador));
}
