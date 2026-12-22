#!/usr/bin/env bash
# Copia diaria de las bases y de las tarjetas (con sus fotos), comprobantes y QR. Conserva 7 días.
set -euo pipefail
umask 077
D=/var/backups/aguante; hoy=$(date +%Y%m%d-%H%M%S); T="$D/.$hoy"
mkdir -p "$T"; trap 'rm -rf "$T"' EXIT
cd /
for b in plataforma_accesos_db agente_ventas_db; do
  runuser -u postgres -- pg_dump -Fc "$b" >"$T/$b.dump"
  pg_restore -l "$T/$b.dump" >/dev/null   # que se pueda leer
done
# SQLite se copia con su propia herramienta: copiar el archivo a mano puede salir a medias.
# Como usuario `tarjetas`, para no dejar archivos de root junto a la base.
C=/var/lib/tarjetas-navidenas/.copia.db; rm -f "$C"
runuser -u tarjetas -- node --disable-warning=ExperimentalWarning -e '
const { DatabaseSync } = require("node:sqlite");
const b = new DatabaseSync(process.argv[1]); b.exec("PRAGMA busy_timeout=10000"); b.prepare("VACUUM INTO ?").run(process.argv[2]); b.close();
' /var/lib/tarjetas-navidenas/tarjetas.db "$C"
mv "$C" "$T/tarjetas.db"
tar -C /var/lib -czf "$T/archivos.tgz" $(cd /var/lib && ls -d tarjetas-navidenas/fotos plataforma-gestion/ventas agente-ventas/comprobantes 2>/dev/null)
mv "$T" "$D/$hoy"
ls -1d "$D"/2* | sort -r | tail -n +8 | while read -r v; do rm -rf -- "$v"; done
echo "copia lista: $hoy ($(du -sh "$D/$hoy" | cut -f1))"
