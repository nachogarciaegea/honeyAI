#!/usr/bin/env bash
# Prueba el modo "solo trampas" con un nginx o un Caddy de verdad, en Docker (solo Linux: usa --network host).
#   bash scripts/front-check.sh nginx|caddy
set -euo pipefail
WEB=$1; D=$(mktemp -d); mkdir "$D/www"; echo '<html><body>LA WEB REAL</body></html>' > "$D/www/index.html"; echo SECRETO-REAL > "$D/www/.env"
export TRAPS_ONLY=1 HOST=127.0.0.1 PORT=8180 ADMIN_PORT=7380 DATA_DIR="$D/data" TRUST_PROXY=1 HONEYAI_CONFIG="$D/none.json"
node src/index.js > "$D/log" 2>&1 & PID=$!
trap 'kill $PID 2>/dev/null || true; docker rm -f front-check >/dev/null 2>&1 || true' EXIT
for _ in $(seq 20); do curl -s -o /dev/null http://127.0.0.1:8180/ && break; sleep .3; done
node src/index.js config "$WEB" > "$D/honeyai.conf"
if [ "$WEB" = nginx ]; then # con la regla habitual que bloquea los ficheros ocultos: las trampas deben ganarle
  echo 'server { listen 8280; root /www; include /honeyai.conf; location ~ /\. { deny all; } location / { try_files $uri $uri/ =404; } }' > "$D/site.conf"
  ARGS=(-v "$D/site.conf:/etc/nginx/conf.d/default.conf:ro" nginx:stable-alpine)
else
  printf ':8280 {\n\troot * /www\n\timport /honeyai.conf\n\tfile_server\n}\n' > "$D/Caddyfile"
  ARGS=(-v "$D/Caddyfile:/etc/caddy/Caddyfile:ro" caddy:2-alpine)
fi
chmod -R a+rX "$D"
docker run -d --name front-check --network host -v "$D/www:/www:ro" -v "$D/honeyai.conf:/honeyai.conf:ro" "${ARGS[@]}"
U=http://127.0.0.1:8280
for _ in $(seq 40); do curl -sf -o /dev/null $U/ && break; sleep .5; done
ok() { echo "bien  $1"; }
no() { echo "FALLO $1"; docker logs front-check 2>&1 | tail -20; cat "$D/log"; exit 1; }
code() { curl -s -o /dev/null -m 10 -w '%{http_code}' "$@"; }
state() { curl -s http://127.0.0.1:7380/api/state; }
if curl -sf $U/ | grep -q 'LA WEB REAL'; then ok "la web la sirve $WEB"; else no "web"; fi
E=$(curl -sf $U/.env) || no "trampa /.env"
if grep -q CLIENT_SECRET <<< "$E" && ! grep -q SECRETO-REAL <<< "$E"; then ok "trampa /.env"; else no "trampa /.env"; fi
P=$(sed -n 's/^[A-Z_]*=\(\/.*\)\/openapi.json$/\1/p' <<< "$E")
if curl -sf "$U$P/openapi.json" | grep -q services; then ok "laberinto"; else no "laberinto"; fi
if [ "$(code $U/no-existe)" = 404 ] && ! grep -q no-existe "$D/data/events.jsonl"; then ok "404 propio, sin pasar por honeyAI"; else no "404"; fi
curl -s -H 'X-Forwarded-For: 203.0.113.99' $U/.git/config -o /dev/null
S=$(state); if grep -q '"ip":"127.0.0.1"' <<< "$S" && ! grep -q 203.0.113.99 <<< "$S"; then ok "no se puede falsificar la IP"; else no "ip"; fi
kill -9 $PID; sleep .5
if curl -sf -m 3 $U/ | grep -q 'LA WEB REAL'; then ok "honeyAI muerto: la web sigue"; else no "caída"; fi
C=$(code $U/.env); if [ "$C" = 404 ] || [ "$C" = 502 ]; then ok "honeyAI muerto: la trampa da $C, no el fichero real"; else no "trampa caída: $C"; fi
