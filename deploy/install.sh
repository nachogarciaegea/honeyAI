#!/usr/bin/env bash
# Installs honeyAI as a systemd service next to the web server you already have. It changes nothing in nginx,
# Caddy or DNS: it prints the one line for you to change. Run it again to update.
#   sudo bash deploy/install.sh http://127.0.0.1:3000
#   sudo HONEYAI_KEY=... HONEYAI_CLOUD=https://panel.example.com bash deploy/install.sh http://127.0.0.1:3000
#   sudo bash deploy/install.sh --uninstall      (keeps /var/lib/honeyai)
set -euo pipefail
die() { echo "Stopped: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "run this with sudo"
command -v systemctl >/dev/null || die "this needs systemd; use Docker instead"
UNIT=/etc/systemd/system/honeyai.service ENV=/etc/honeyai.env APP=/opt/honeyai

if [ "${1:-}" = --uninstall ]; then
  systemctl disable --now honeyai 2>/dev/null || true
  rm -f "$UNIT"; systemctl daemon-reload
  echo "Service removed. Point your web server back at your site. Left in place: $APP, $ENV, /var/lib/honeyai"; exit 0
fi

SRC=$(cd "$(dirname "$0")/.." && pwd)
NODE=$(command -v node) || die "install Node 22.13 or newer first: https://nodejs.org/en/download"
"$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' || die "Node 22.13 or newer is needed, this is $("$NODE" -v)"
case "$NODE" in /root/*|/home/*) die "the service cannot read $NODE; install Node system-wide" ;; esac

if [ -n "${1:-}" ]; then
  [[ $1 =~ ^https?://[^[:space:]]+$ ]] || die "'$1' is not a URL such as http://127.0.0.1:3000"
  (umask 077; { echo "UPSTREAM=$1"; echo "HOST=127.0.0.1"; echo "PORT=${PORT:-8080}"; echo "TRUST_PROXY=${TRUST_PROXY:-1}"; echo "DATA_DIR=/var/lib/honeyai"
    [ -z "${HONEYAI_KEY:-}" ] || echo "HONEYAI_KEY=$HONEYAI_KEY"; [ -z "${HONEYAI_CLOUD:-}" ] || echo "HONEYAI_CLOUD=$HONEYAI_CLOUD"; } > "$ENV")
fi
[ -f "$ENV" ] || die "say which site to protect: sudo bash deploy/install.sh http://127.0.0.1:3000"

mkdir -p "$APP"
if [ "$SRC" != "$APP" ]; then cp -r "$SRC/src" "$SRC/package.json" "$APP/"; fi
chmod -R u=rwX,go=rX "$APP"
cat > "$UNIT" <<EOF
[Unit]
Description=honeyAI
After=network-online.target
Wants=network-online.target

[Service]
DynamicUser=yes
StateDirectory=honeyai
StateDirectoryMode=0700
WorkingDirectory=$APP
EnvironmentFile=$ENV
ExecStart=$NODE $APP/src/index.js
Restart=always
RestartSec=1
MemoryMax=512M
NoNewPrivileges=yes
CapabilityBoundingSet=
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable -q honeyai
systemctl restart honeyai
port=$(sed -n 's/^PORT=//p' "$ENV")
for _ in $(seq 20); do
  if curl -s -o /dev/null -m 3 "http://127.0.0.1:$port/"; then
    cat <<EOF
honeyAI is running on 127.0.0.1:$port. Your site is still served as before. To put honeyAI in front, change
the upstream of your web server to that address and reload it:
  nginx   proxy_pass http://127.0.0.1:$port;   (with: proxy_set_header Host \$host; proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;)
  Caddy   reverse_proxy 127.0.0.1:$port
Panel:  ssh -L 7340:127.0.0.1:7340 user@this-server, then http://localhost:7340
Logs:   journalctl -u honeyai
EOF
    exit 0
  fi
  sleep 1
done
journalctl -u honeyai -n 20 --no-pager
die "it does not answer"
