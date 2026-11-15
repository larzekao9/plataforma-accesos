// Vercel Cron llama con GET y la cabecera Authorization: Bearer $CRON_SECRET.
import { rutas } from "../../../../web/rutas";
export const GET = rutas.cronOutbox;
export const POST = rutas.cronOutbox;
