#!/usr/bin/env bash
# Prepara el servidor para mucho tráfico. Se puede repetir sin problema. Uso: sudo bash instalar.sh
set -euo pipefail
cd "$(dirname "$0")"
G=/var/backups/aguante/ajustes-$(date +%Y%m%d-%H%M%S); mkdir -p "$G"; chmod 700 /var/backups/aguante "$G"

echo "1. nginx: más conexiones a la vez y video guardado en memoria de nginx"
cp -a /etc/nginx/nginx.conf /etc/nginx/snippets/gestion-ventas.conf "$G/"
cat >/etc/nginx/conf.d/aguante.conf <<'N'
proxy_cache_path /var/cache/nginx/medios levels=1:2 keys_zone=medios:1m max_size=300m inactive=7d use_temp_path=off;
N
mkdir -p /var/cache/nginx/medios; chown -R www-data: /var/cache/nginx/medios
sed -i -E 's/worker_connections [0-9]+;/worker_connections 4096;/' /etc/nginx/nginx.conf
grep -q worker_rlimit_nofile /etc/nginx/nginx.conf || sed -i '/^worker_processes/a worker_rlimit_nofile 16384;' /etc/nginx/nginx.conf
install -m 644 ../nginx-gestion-ventas.conf /etc/nginx/snippets/gestion-ventas.conf
if ! nginx -t 2>/dev/null; then
  nginx -t || true
  cp -a "$G/nginx.conf" /etc/nginx/nginx.conf; cp -a "$G/gestion-ventas.conf" /etc/nginx/snippets/; rm -f /etc/nginx/conf.d/aguante.conf
  echo "nginx no aceptó los cambios: quedó como estaba"; exit 1
fi
systemctl reload nginx

echo "2. PostgreSQL: tope por programa (suman 46 de 50) y consultas trabadas que se cortan solas"
runuser -u postgres -- psql -v ON_ERROR_STOP=1 -qX <<'S'
ALTER ROLE gestion_app CONNECTION LIMIT 10;
ALTER ROLE agente_ventas_app CONNECTION LIMIT 16;
ALTER ROLE gestion_app SET statement_timeout = '60s';
ALTER ROLE gestion_app SET idle_in_transaction_session_timeout = '2min';
ALTER ROLE validador_app SET statement_timeout = '60s';
ALTER ROLE validador_app SET idle_in_transaction_session_timeout = '2min';
ALTER ROLE agente_ventas_app SET statement_timeout = '2min';
ALTER ROLE agente_ventas_app SET idle_in_transaction_session_timeout = '5min';
S

echo "3. systemd: siempre vuelve a encenderse y ninguno se come toda la memoria"
poner() { mkdir -p "/etc/systemd/system/$1.service.d"; printf '[Unit]\nStartLimitIntervalSec=0\n[Service]\nRestart=always\nMemoryMax=%s\nLimitNOFILE=16384\n' "$2" >"/etc/systemd/system/$1.service.d/aguante.conf"; }
poner plataforma-gestion 800M; poner plataforma-validador 500M; poner plataforma-outbox 400M
poner tarjetas-navidenas 700M; poner agente-ventas 700M
install -m 755 vigia.sh /usr/local/sbin/aguante-vigia
install -m 755 copias.sh /usr/local/sbin/aguante-copias
unidad() { printf '[Unit]\nDescription=%s\n[Service]\nType=oneshot\nExecStart=/usr/local/sbin/%s\n' "$2" "$1" >"/etc/systemd/system/$1.service"; printf '[Unit]\nDescription=%s\n[Timer]\n%s\n[Install]\nWantedBy=timers.target\n' "$2" "$3" >"/etc/systemd/system/$1.timer"; }
unidad aguante-vigia "Reinicia lo que se quede colgado" $'OnBootSec=3min\nOnUnitActiveSec=1min'
unidad aguante-copias "Copia diaria de datos" $'OnCalendar=*-*-* 04:00\nPersistent=true'
systemctl daemon-reload
systemctl enable -q --now aguante-vigia.timer aguante-copias.timer
systemctl start aguante-copias.service && journalctl -u aguante-copias -n 1 -o cat --no-pager
echo "Listo. Ajustes anteriores en $G. Los topes de memoria se aplican ya; nada se reinició."
