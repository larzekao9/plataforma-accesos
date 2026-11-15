// Entrada para Vercel (funciones sin estado). Todas las rutas se reescriben aquí (ver vercel.json).
import { handle } from "hono/vercel";
import { crearApp } from "../src/web/app.ts";

const app = crearApp();
export const GET = handle(app);
export const POST = handle(app);
