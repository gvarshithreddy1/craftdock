#!/usr/bin/env bash
set -euo pipefail

echo "============================================"
echo "  CraftDock — Oracle Cloud Always-Free Setup"
echo "============================================"

if [ "$EUID" -ne 0 ]; then
  echo "Please run as root: sudo bash deploy/oci-setup.sh"
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

echo "[1/5] Installing Docker & Compose plugin..."
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker
fi

echo "[2/5] Preparing /var/lib/craftdock..."
mkdir -p /var/lib/craftdock/servers

echo "[3/5] Detecting public IP..."
PUBLIC_IP="${PUBLIC_IP:-$(curl -fsSL https://api.ipify.org)}"
DOMAIN="${DOMAIN:-${PUBLIC_IP}.nip.io}"
echo "  Public IP : $PUBLIC_IP"
echo "  HTTPS URL : https://$DOMAIN"

echo "[4/5] Opening Oracle Ubuntu OS firewall ports (80, 443, 25565-25595, 30037-30067)..."
for port in 80 443; do
  iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || iptables -I INPUT 6 -p tcp --dport "$port" -j ACCEPT
done
iptables -C INPUT -p tcp --dport 25565:25595 -j ACCEPT 2>/dev/null || iptables -I INPUT 6 -p tcp --dport 25565:25595 -j ACCEPT
iptables -C INPUT -p tcp --dport 30037:30067 -j ACCEPT 2>/dev/null || iptables -I INPUT 6 -p tcp --dport 30037:30067 -j ACCEPT
if command -v netfilter-persistent >/dev/null 2>&1; then
  netfilter-persistent save || true
fi

echo "[5/5] Writing agent/.env and deploy/Caddyfile..."
if [ ! -f "$ROOT_DIR/agent/.env" ]; then
  JWT_SECRET="$(openssl rand -hex 32)"
  ADMIN_PASS="${ADMIN_PASSWORD:-$(openssl rand -base64 12 | tr -dc 'a-zA-Z0-9' | head -c 14)}"
  cat > "$ROOT_DIR/agent/.env" <<EOF
PORT=4000
HOST=0.0.0.0
PUBLIC_HOST=${PUBLIC_IP}
RUNTIME_MODE=docker
DATA_DIR=/var/lib/craftdock
JWT_SECRET=${JWT_SECRET}
ADMIN_USERNAME=admin
ADMIN_PASSWORD=${ADMIN_PASS}
CORS_ORIGIN=*
CURSEFORGE_API_KEY=${CURSEFORGE_API_KEY:-}
GEMINI_API_KEY=${GEMINI_API_KEY:-}
MC_PORT_START=25565
MC_PORT_END=25595
AUTOMODPACK_PORT_START=30037
AUTOMODPACK_PORT_END=30067
EOF
  echo ""
  echo "  Generated Admin Login:"
  echo "    Username : admin"
  echo "    Password : ${ADMIN_PASS}"
  echo "  (Saved in $ROOT_DIR/agent/.env)"
fi

cat > "$SCRIPT_DIR/Caddyfile" <<EOF
${DOMAIN} {
    reverse_proxy agent:4000
}
EOF

echo "Starting CraftDock Agent + Caddy HTTPS..."
cd "$SCRIPT_DIR"
docker compose up -d --build

echo ""
echo "============================================"
echo "  CraftDock Agent is LIVE!"
echo "  Agent HTTPS URL : https://${DOMAIN}"
echo "  Minecraft Host  : ${PUBLIC_IP}"
echo ""
echo "  Don't forget to also add Ingress Rules in"
echo "  Oracle Cloud VCN Security List for TCP:"
echo "    80, 443, 25565-25595, 30037-30067"
echo "============================================"
