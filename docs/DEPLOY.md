# Deploying modAI on campus

modAI runs entirely on institution-owned servers. Documents, questions and AI answers stay on campus, and nothing needs the internet once it is installed.

## 1. What you need

| | Pilot (one server) |
|---|---|
| OS | Ubuntu Server 24.04 LTS (any Linux with Docker works; a Mac with Docker Desktop works for evaluation) |
| Software | Docker Engine with Compose v2, `openssl`. GPU servers also need the NVIDIA driver and NVIDIA Container Toolkit. |
| CPU-only | 8+ cores, 16 GB RAM minimum (32 GB recommended), 100 GB disk |
| With GPU | 16–32 cores, 64–128 GB RAM, one NVIDIA GPU with 24–48 GB, 500 GB+ NVMe |
| Network | One IP on a server VLAN, a DNS name (e.g. `modai.campus.local`), port 443 open from campus VLANs and the VPN pool |

Larger tiers are in `docs/ONPREM_PLAN.md`, section 6.

## 2. Install

```bash
git clone <your modAI repository> /opt/modai && cd /opt/modai
./install.sh --hostname modai.campus.local
```

The installer:
1. Creates `.env` from `.env.example`, with fresh random passwords for Postgres, Redis and MinIO. `.env` is readable only by its owner and never committed.
2. Detects an NVIDIA GPU that Docker can use. Force a mode with `--cpu` or `--gpu`.
3. Picks a model for that mode (see section 4), unless `MODAI_MODEL` is already set.
4. Creates a self-signed TLS certificate if `deploy/certs/` has none.
5. Builds and starts every service, waits for each one to report healthy, and downloads the model.
6. Prints a status line for the database, queue, file storage and model.

Running it again is safe. Existing secrets, certificates, data and models are kept.

Then:
- Add the DNS record (`modai.campus.local` → the server's IP) in campus DNS.
- Open `https://modai.campus.local` and create the first account.

### What runs

| Service | Role | Reachable from |
|---|---|---|
| `proxy` (Nginx) | TLS, HTTP→HTTPS redirect, security headers, rate limits, streaming | Campus clients on 80/443. The only published ports. |
| `web` (Next.js) | User interface | Proxy |
| `backend` (FastAPI) | API, permissions, retrieval, AI orchestration | Proxy |
| `worker` (RQ) | Ingesting and indexing uploads | No inbound connections |
| `db` (Postgres + pgvector) | Data and vector index | API and worker only (internal network, no route out) |
| `redis` | Job queue (password protected) | API and worker only (internal network) |
| `minio` | Uploaded files (S3 API) | API and worker only (internal network) |
| `ollama` | Local language model | API and worker only |

Useful commands:

```bash
docker compose ps                    # status and health
docker compose logs -f backend       # API logs (JSON)
docker compose restart proxy         # after changing the certificate
docker compose up -d                 # apply changes to .env
```

## 3. TLS certificate

The self-signed certificate makes browsers show a warning. For real use:
1. Get a certificate for the hostname from the campus CA, or an internal ACME CA such as step-ca.
2. Save it as `deploy/certs/modai.crt` (with the full chain) and the key as `deploy/certs/modai.key`.
3. In `.env`, set `NGINX_HSTS_MAX_AGE=31536000`.
4. Run `docker compose up -d proxy`.

## 4. Models

Ollama serves the model on campus. The defaults are Apache-2.0 licensed:

| Mode | Default | Size | Notes |
|---|---|---|---|
| CPU | `granite3.3:2b` | 1.5 GB | About 10–15 s per answer on 4 cores. Fine for a pilot. |
| GPU | `granite3.3:8b` | 4.9 GB | Better answers. Runs on a 12 GB+ GPU. |

To change the model, the operator pulls it and sets `MODAI_MODEL`:

```bash
docker compose exec ollama ollama pull qwen2.5:7b-instruct   # any model from the Ollama library
```

Then set `MODAI_MODEL=qwen2.5:7b-instruct` in `.env` and run `docker compose up -d backend worker`.

Check each model's licence before using it campus-wide.

`ALLOW_EXTERNAL_AI=false` (the default) blocks external AI providers even if a key is present. If the model server is down, modAI still answers by quoting the matching passages from documents.

### Offline model install (air-gapped servers)

On any machine with internet and Docker:

```bash
docker run -d --name pull -v modai-models:/root/.ollama ollama/ollama:0.40.21
docker exec pull ollama pull granite3.3:2b
docker run --rm -v modai-models:/m -v "$PWD":/out nginx:1.27-alpine tar czf /out/models.tgz -C /m models
docker rm -f pull
```

Copy `models.tgz` to the server, then:

```bash
docker run --rm --entrypoint sh -v modai_ollama:/root/.ollama -v "$PWD/models.tgz":/in.tgz:ro nginx:1.27-alpine -c 'tar xzf /in.tgz -C /root/.ollama'
docker compose exec ollama ollama list
```

Container images can be moved the same way: `docker save` on a connected machine, `docker load` on the server, then `./install.sh --no-build`. Or mirror them into a campus registry and set the `*_IMAGE` variables in `.env`.

## 5. Firewall

| Allow | From | To |
|---|---|---|
| TCP 443 (and 80, which redirects) | Campus client VLANs, VPN pool | modAI server |
| TCP 22 | Management VLAN / bastion only | modAI server |
| Outbound HTTPS | modAI server | Only while installing or updating images and models. Can be closed afterwards. |

Everything else stays closed. Internal services publish no ports. For debugging, `compose.dev.yml` exposes them on `127.0.0.1` only:

```bash
docker compose down && docker compose -f docker-compose.yml -f compose.dev.yml up -d
```

## 6. Backup and restore

```bash
scripts/backup.sh                          # database + files → backups/<timestamp>/
scripts/restore.sh backups/20261207-021500 # asks you to type RESTORE
```

- Run it nightly from cron: `15 2 * * * /opt/modai/scripts/backup.sh >> /var/log/modai-backup.log 2>&1`.
- `BACKUP_KEEP_DAYS` (operator setting, default 14) prunes old backups.
- Each backup has checksums, and restore refuses a backup whose checksums don't match.
- Backups include a copy of `.env`, which holds secrets. Keep the folder private and encrypt off-site copies (restic, or the campus backup system).
- Models aren't backed up; download or copy them again.
- Rehearse a restore on a spare machine every term.

## 7. Operator settings

Every setting is in `.env`, documented in `.env.example`. The ones operators change most:

| Setting | What it does |
|---|---|
| `MODAI_HOSTNAME` | The address users type |
| `MODAI_MODEL`, `LLM_MAX_TOKENS` | Which local model answers, and how long answers can be |
| `OLLAMA_NUM_PARALLEL` | How many answers are generated at once. Raise it on GPUs. |
| `ALLOW_EXTERNAL_AI` | Keep `false` to guarantee nothing leaves campus |
| `MAX_UPLOAD_MB`, `NGINX_MAX_BODY` | Upload size limit |
| `BACKUP_KEEP_DAYS` | How long backups are kept |
| `MODEL_DOWNLOAD_PROXY` | Campus proxy for model downloads, if required |

Retention periods for documents, conversations and audit logs will also be operator settings once those features land (milestones M4 and M8).

## 8. Troubleshooting

| Symptom | Fix |
|---|---|
| `Docker is installed but not running` | Start Docker (on a Mac: `open -a Docker`) and run the installer again. |
| `port is already allocated` | Something else uses 80 or 443. Set `HTTP_PORT` and `HTTPS_PORT` in `.env` (e.g. 8080/8443), then rerun `./install.sh`. |
| Status shows `FAIL model` | The model isn't downloaded. Run `docker compose exec ollama ollama pull <MODAI_MODEL>`. |
| Answers are slow | On CPU, use a smaller model or lower `LLM_MAX_TOKENS`. Better: run the GPU mode. |
| A service is unhealthy | Run `docker compose logs --tail 50 <service>`. |
