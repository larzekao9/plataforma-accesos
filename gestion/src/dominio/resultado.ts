// Resultado explícito en vez de excepciones: el dominio nunca lanza por reglas de negocio.
export type Ok<T> = { readonly ok: true; readonly valor: T };
export type Fallo<E extends string> = { readonly ok: false; readonly error: E };
export type Resultado<T, E extends string = string> = Ok<T> | Fallo<E>;

export const ok = <T>(valor: T): Ok<T> => ({ ok: true, valor });
export const fallo = <E extends string>(error: E): Fallo<E> => ({ ok: false, error });
