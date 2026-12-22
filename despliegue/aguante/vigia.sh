#!/usr/bin/env bash
# Un programa colgado sigue «encendido» para systemd. Aquí se le pregunta si responde: tras 3 minutos
# seguidos sin respuesta, se reinicia. Lo ejecuta aguante-vigia.timer cada minuto.
set -uo pipefail
E=/run/aguante; mkdir -p "$E"
mirar() {
  local servicio=$1 url=$2 f="$E/$1" n
  # Si está apagado a propósito o se está instalando una versión, no se toca.
  systemctl is-active -q "$servicio" || { rm -f "$f"; return; }
  if curl -fsS -m 10 -o /dev/null "$url" 2>/dev/null; then rm -f "$f"; return; fi
  n=$(( $(cat "$f" 2>/dev/null || echo 0) + 1 )); echo "$n" >"$f"
  echo "$servicio no responde ($n de 3)"
  if (( n >= 3 )); then echo "$servicio colgado: se reinicia"; rm -f "$f"; systemctl restart "$servicio"; fi
}
mirar plataforma-gestion   http://127.0.0.1:3100/login
mirar plataforma-validador http://127.0.0.1:3001/salud
mirar tarjetas-navidenas   http://127.0.0.1:3200/salud
mirar agente-ventas        http://127.0.0.1:8100/health
uso=$(df --output=pcent / | tail -1 | tr -dc 0-9); (( uso < 85 )) || echo "ATENCIÓN: disco al $uso %"
