#!/usr/bin/env bash
# modAI installer. Safe to run again: existing secrets, certificates and data are kept.
#
#   ./install.sh                           detect GPU, set up, start, download the model
#   ./install.sh --cpu | --gpu             force CPU or GPU mode
#   ./install.sh --hostname modai.uni.edu  the name users will type (default: modai.campus.local)
#   ./install.sh --no-build                use images already loaded (offline installs)
#   ./install.sh --skip-model              don't download a model now
set -euo pipefail
cd "$(dirname "$0")"

MODE=auto HOST="" BUILD=--build PULL_MODEL=1
while [ $# -gt 0 ]; do
  case "$1" in
    --cpu) MODE=cpu ;;
    --gpu) MODE=gpu ;;
    --hostname) HOST="${2:?--hostname needs a value}"; shift ;;
    --no-build) BUILD="" ;;
    --skip-model) PULL_MODEL=0 ;;
    -h|--help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)" >&2; exit 2 ;;
  esac
  shift
done

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\033[31mError:\033[0m %s\n' "$*" >&2; exit 1; }

# --- Prerequisites -------------------------------------------------------------
command -v docker >/dev/null || die "Docker is not installed. On Ubuntu: https://docs.docker.com/engine/install/ubuntu/  On a Mac: install Docker Desktop."
docker info >/dev/null 2>&1 || die "Docker is installed but not running. Start it (on a Mac: open -a Docker), wait until it is ready, and run this again."
docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required ('docker compose')."
command -v openssl >/dev/null || die "openssl is required."

# --- .env ----------------------------------------------------------------------
[ -f .env ] || { cp .env.example .env; echo "Created .env from .env.example"; }
chmod 600 .env

getvar() { grep -E "^$1=" .env | tail -1 | cut -d= -f2- || true; }
setvar() {
  if grep -qE "^$1=" .env; then
    awk -v k="$1" -v v="$2" 'index($0, k"=")==1 { print k"="v; next } { print }' .env > .env.tmp && mv .env.tmp .env
  else
    printf '%s=%s\n' "$1" "$2" >> .env
  fi
  chmod 600 .env
}

for key in POSTGRES_PASSWORD REDIS_PASSWORD MINIO_ROOT_PASSWORD SECRET_KEY GRAFANA_ADMIN_PASSWORD; do
  [ -n "$(getvar "$key")" ] || setvar "$key" "$(openssl rand -hex 24)"
done
[ -n "$HOST" ] && setvar MODAI_HOSTNAME "$HOST"
HOST="$(getvar MODAI_HOSTNAME)"; HOST="${HOST:-modai.campus.local}"

# --- CPU or GPU ----------------------------------------------------------------
if [ "$MODE" = auto ]; then
  MODE=cpu
  if command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi -L >/dev/null 2>&1; then
    if docker info 2>/dev/null | grep -qi nvidia; then
      MODE=gpu
    else
      echo "Found an NVIDIA GPU, but Docker can't use it yet (install the NVIDIA Container Toolkit). Using CPU."
    fi
  fi
fi
if [ "$MODE" = gpu ]; then
  setvar COMPOSE_FILE "docker-compose.yml:compose.gpu.yml"
  [ -n "$(getvar MODAI_MODEL)" ] || setvar MODAI_MODEL "granite3.3:8b"
  [ -n "$(getvar LLM_MAX_TOKENS)" ] || setvar LLM_MAX_TOKENS 2048
else
  setvar COMPOSE_FILE "docker-compose.yml"
  [ -n "$(getvar MODAI_MODEL)" ] || setvar MODAI_MODEL "granite3.3:2b"
  [ -n "$(getvar LLM_MAX_TOKENS)" ] || setvar LLM_MAX_TOKENS 1024
fi
MODEL="$(getvar MODAI_MODEL)"
export COMPOSE_FILE="$(getvar COMPOSE_FILE)"
bold "Mode: $MODE · model: $MODEL · address: https://$HOST"

# --- TLS certificate -----------------------------------------------------------
if [ ! -f deploy/certs/modai.crt ] || [ ! -f deploy/certs/modai.key ]; then
  echo "Creating a self-signed certificate for $HOST (replace it with a campus CA certificate: deploy/certs/README.md)"
  openssl req -x509 -newkey rsa:2048 -nodes -days 825 \
    -keyout deploy/certs/modai.key -out deploy/certs/modai.crt \
    -subj "/CN=$HOST" -addext "subjectAltName=DNS:$HOST,DNS:localhost,IP:127.0.0.1" >/dev/null 2>&1 \
    || die "Could not create a certificate with openssl."
  chmod 600 deploy/certs/modai.key
fi

# --- Start ---------------------------------------------------------------------
bold "Starting services (the first build takes a few minutes)"
docker compose up -d $BUILD

wait_healthy() {
  local svc="$1" id status i
  for i in $(seq 1 90); do
    id="$(docker compose ps -q "$svc")"
    status="$( [ -n "$id" ] && docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || echo missing)"
    [ "$status" = healthy ] && return 0
    sleep 2
  done
  docker compose logs --tail 40 "$svc" >&2
  die "$svc did not become healthy (last status: $status). The log above shows why."
}
for svc in db redis minio ollama backend worker scheduler web proxy; do
  printf '  waiting for %-8s' "$svc"; wait_healthy "$svc"; echo " ok"
done

# --- Model ---------------------------------------------------------------------
if [ "$PULL_MODEL" = 1 ]; then
  EMBED="$(getvar EMBEDDING_MODEL)"; EMBED="${EMBED:-granite-embedding:30m}"
  for m in "$EMBED" "$MODEL"; do
    if docker compose exec -T ollama ollama show "$m" >/dev/null 2>&1; then
      echo "Model $m is already installed."
    else
      bold "Downloading $m (one-time)"
      docker compose exec -T ollama ollama pull "$m" \
        || echo "Could not download $m. See docs/DEPLOY.md, 'Offline model install'. modAI keeps running; answers quote passages until a chat model is installed."
    fi
  done
fi

# --- Check ---------------------------------------------------------------------
bold "Checking every component"
docker compose exec -T backend python - <<'PY'
import json, urllib.request, urllib.error
try:
    body = urllib.request.urlopen("http://127.0.0.1:8000/api/health/ready", timeout=15).read()
except urllib.error.HTTPError as e:
    body = e.read()
r = json.loads(body)
for name, c in r["checks"].items():
    detail = ", ".join(f"{k}={v}" for k, v in c.items() if k != "ok")
    print(f"  {'ok  ' if c['ok'] else 'FAIL'} {name:9} {detail}")
print(f"  status: {r['status']}")
PY

PORT="$(getvar HTTPS_PORT)"; URL="https://$HOST"; [ -n "$PORT" ] && [ "$PORT" != 443 ] && URL="$URL:$PORT"
bold "modAI is running: $URL"
cat <<EOF
  · Make $HOST resolve to this server in campus DNS (or add it to /etc/hosts for a quick test).
    On this machine you can also open https://localhost$( [ -n "$PORT" ] && [ "$PORT" != 443 ] && echo ":$PORT").
  · The certificate is self-signed until you install a campus one: deploy/certs/README.md
  · The first account you create becomes the IT administrator (Administration in the sidebar).
  · Optional: docker compose --profile monitoring up -d   (Grafana at /grafana/)
  · Status: docker compose ps     Logs: docker compose logs -f backend     Backup: scripts/backup.sh
EOF
