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
- Open `https://modai.campus.local` and create the first account. **The first account becomes the IT administrator**: it sees *Administration* in the sidebar, and every later account follows the sign-up policy.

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
| `ollama` | Local language and embedding models | API and worker only |
| `scheduler` | Applies retention policies hourly | No inbound connections |
| *optional* `prometheus`, `grafana`, exporters | Monitoring (`--profile monitoring`) | Grafana through the proxy at `/grafana/` |
| *optional* `clamav` | Antivirus for uploads (`--profile antivirus`) | API only |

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

**Switching models without a restart:** *Administration → AI models* lists what's installed, downloads suggested or any other Ollama models (progress is shown), switches the model that answers, and deletes unused ones. `MODAI_MODEL` in `.env` stays the installation default; the console's choice overrides it.

**Embeddings** (semantic search) come from the same Ollama, `granite-embedding:30m` by default (384 dimensions). For multilingual campuses set `EMBEDDING_MODEL=granite-embedding:278m` and `EMBEDDING_DIM=768`, pull it, and run `docker compose up -d`: the API notices the change and re-indexes everything in the background. Search keeps working (by keyword) while it does.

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

## 7. Campus sign-in (SSO)

modAI speaks OpenID Connect, so it works with Keycloak, Microsoft Entra ID, Google Workspace, Okta and Shibboleth's OIDC provider.

1. At the identity provider, register a **confidential** client with redirect URI `https://<MODAI_HOSTNAME>/api/auth/oidc/callback`, scopes `openid email profile`, and a `groups` claim in the ID token.
2. In `.env` set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, and map groups to campus roles:
   ```
   OIDC_ROLE_MAP={"students":"student","faculty":"faculty","researchers":"researcher","staff":"staff"}
   OIDC_ADMIN_GROUPS=["modai-admins"]
   OIDC_AUDITOR_GROUPS=["modai-auditors"]
   OIDC_ORG_UNIT_CLAIM=department     # optional: a claim holding the department code
   ```
3. `docker compose up -d backend`. The sign-in page now shows *Continue with Campus sign-in*.
4. In *Administration → Policies*, set self sign-up to *Off*, and optionally turn off password sign-in (IT administrators keep it as a break-glass route).

Each sign-in refreshes the person's name, role and department from the identity provider. Accounts that already exist with the same email are linked, not duplicated. Departments are matched by the code set in *Administration → Departments*.

## 8. Roles, the Knowledge Hub and agents

| Who | Can |
|---|---|
| Student | Use their personal workspace, join course and team workspaces, read what's published to them in the Knowledge Hub, create team and research workspaces |
| Faculty | Also create course workspaces and publish collections to the Hub |
| Researcher | Like students, plus research workspaces where uploads are private by default |
| Staff | Also create department workspaces and publish to the Hub |
| IT administrator | Run the platform: people, departments, models, policies. **No access to anyone's content** unless invited to a workspace like anyone else |
| Auditor | Read and export the audit log |

**Knowledge Hub.** A workspace admin who is faculty or staff can publish a collection to an audience: roles (e.g. students) and/or departments (a faculty includes its departments). Everyone in the audience can then read, download and ask the assistant about it. Files marked private, and private documents, are never published, even inside a published collection.

**Assistant agents.** *Workspace assistant* (this workspace plus what's published to you), *Campus guide* (Hub only), *Course tutor* (explains, doesn't hand over graded answers), *Research assistant* (this workspace only, never the Hub), and *Operations assistant* (IT admins only; reads platform health, never documents). What each agent can read is enforced by the search, not by its prompt.

**Audit log.** Sign-ins, failures and denials, admin actions, sharing and visibility changes, publishing, Hub downloads, deletions and (by default) assistant use are recorded, the last as "who asked, which agent, which sources" without the question or answer. The database refuses to change or delete entries; only the retention job may remove entries older than the operator's limit. *Administration → Audit log* filters and exports CSV.

**Talk to an engineer.** This button is on the home page and in the workspace's top bar. It opens modAI's booking page. To send people somewhere else, set an email address, a phone number with country code, or an `https://` link under *Administration → Policies*. The contact is public.

## 9. Monitoring and antivirus

```bash
docker compose --profile monitoring up -d
```
Prometheus, Grafana, and node, Postgres and Redis exporters start. Open `https://<MODAI_HOSTNAME>/grafana/` and sign in as `admin` with `GRAFANA_ADMIN_PASSWORD` from `.env`. The *modAI overview* dashboard shows request rate and latency, AI answer time and time to first token, queue depth, CPU, memory, disk, Postgres and Redis. `/metrics` is only reachable inside the server's Docker networks.

```bash
docker compose --profile antivirus up -d    # then set CLAMAV_HOST=clamav in .env
docker compose up -d backend
```
Every upload is then scanned before it is stored. If the scanner is down, uploads are refused rather than stored unscanned. Without it, uploads are still checked by content: the bytes must match the file type, executables and macro-enabled Word files are rejected.

## 10. Operator settings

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

Institution policies live in *Administration → Policies* and apply without a restart: institution name, self sign-up (open, campus domains only, or off), the role new accounts start with, password sign-in, auditing of assistant use, and **retention** for assistant conversations, deleted documents, the audit log and model performance logs (0 keeps forever; applied hourly by the `scheduler` service, which records each run in the audit log).

## 11. Troubleshooting

| Symptom | Fix |
|---|---|
| `Docker is installed but not running` | Start Docker (on a Mac: `open -a Docker`) and run the installer again. |
| `port is already allocated` | Something else uses 80 or 443. Set `HTTP_PORT` and `HTTPS_PORT` in `.env` (e.g. 8080/8443), then rerun `./install.sh`. |
| Status shows `FAIL model` | The model isn't downloaded. Run `docker compose exec ollama ollama pull <MODAI_MODEL>`. |
| Answers are slow | On CPU, use a smaller model or lower `LLM_MAX_TOKENS`. Better: run the GPU mode. |
| A service is unhealthy | Run `docker compose logs --tail 50 <service>`. |
| Uploads stay "failed" with an indexing error | The embedding model isn't installed: `docker compose exec ollama ollama pull granite-embedding:30m`, then *Reprocess*. |
| Campus sign-in returns to the login page with an error | *Administration → Audit log*, filter `auth.sso_login`: the failure reason is recorded (wrong redirect URI, clock skew, unverified email, disabled account). |
| `node-exporter` fails with "not a shared or slave mount" | Already handled: the compose file mounts `/` read-only without mount propagation. |

## 12. Optional: deploy on Vercel

`vercel.json` at the repository root deploys the project on Vercel as two services under one domain:

| Service | Folder | Public path |
| --- | --- | --- |
| `frontend` (Next.js) | `frontend` | everything except `/api` |
| `backend` (FastAPI) | `backend` | `/api/...`, passed through with the full path |

The browser only calls `/api` on the same domain, so neither service calls the other directly and no bindings are needed.

Vercel runs the web app and the API only. The database must run somewhere the backend can reach over the internet. Set these in the Vercel project's **Environment Variables**:

| Variable | What to set |
| --- | --- |
| `DATABASE_URL` | A Postgres 16 database with the `pgvector` extension, e.g. `postgresql://user:password@host:5432/modai?sslmode=require`. The address your database host shows works as is |
| `SECRET_KEY` | A long random value (`openssl rand -hex 32`). It also encrypts the AI key saved in the admin console, so changing it means entering that key again |
| Optional: `STORAGE_BACKEND=s3`, `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET` | Keep uploaded files in an object store. Without it they are kept in the database |
| Optional: `MODAI_BASE_URL`, `EMBEDDING_PROVIDER`, `EMBEDDING_BASE_URL` (see section 4) | Your model server (Ollama on a GPU host), reachable over HTTPS |
| `ENVIRONMENT=production` | |

On Vercel the backend changes these defaults:
- **The database sets itself up.** The first request after a deployment creates or upgrades the tables, in one transaction, so a failed upgrade changes nothing (`AUTO_MIGRATE`).
- Uploaded files are kept in the database (`STORAGE_BACKEND=database`), up to 4 MB each. Watch your database plan's size limit.
- An IT administrator may connect an outside AI service (see section 16), because the data is already hosted outside your network.
- Upload processing runs inside the request, because background threads stop when a response is sent.
- Cookies are marked secure.
- Campus sign-in returns to the project's production domain.

Setting `AUTO_MIGRATE`, `STORAGE_BACKEND=s3`, `TASK_BACKEND`, `COOKIE_SECURE` or `PUBLIC_URL` overrides these.

To run the migrations yourself instead, set `AUTO_MIGRATE=false` and run this before each deployment:

```bash
cd backend && DATABASE_URL='<same value>' alembic upgrade head
```

To test locally with both services, run `vercel dev` from the repository root.

If sign-in says "The database can't be reached", `DATABASE_URL` is missing or wrong (redeploy after changing it). If it says the database is missing tables, the automatic upgrade failed: the backend's log in Vercel says why.

Known limits:
- The backend sees Vercel's servers as the client, so audit IP addresses and the sign-in rate limit apply to Vercel's addresses instead of each person's.
- Uploads are limited to about 4.5 MB per request.
- Each request can run for at most 300 seconds.
- The hourly retention job (the `scheduler` service) doesn't run on Vercel.

Large files, long AI answers and fully on-campus data work best with the on-premise install (section 2).

## 13. Invoices and PDFs

Ask the assistant in plain language, or use the **Invoices** page:

- "Create an invoice for Acme Corp: 10 hours of design at ₹2,000, 18% GST, due in 15 days", then "add 10% discount" or "mark it as paid".
- "Turn that into a PDF", "Export the Leave policy as a PDF", "Write a PDF report on onboarding".

An admin should first fill in **Invoices → Business details** (name, address, tax number, payment details, currency, default tax and terms). These are printed on every new invoice.

What to know:

- **It works without a language model**, using ordinary phrasing like the example above. With a model connected it also understands looser requests and can look up a rate in your documents.
- **Amounts are calculated in code with exact decimals, never by the model.** A price has to appear in the request or in a document the person can read, otherwise the assistant asks for it.
- Invoices start as drafts. Only drafts can be edited or deleted; after that they are marked sent, paid or void, so the numbering keeps its record. Every workspace member can see that workspace's invoices, and editors can create them.
- PDFs are made on the server when someone downloads them. Nothing is sent to an outside service and no file is stored.
- The page shows what is owed, overdue and paid in each currency. **Export** gives your accountant a CSV of every invoice, and **Duplicate** starts a new draft from an old one.
- modAI doesn't email invoices or take payments. Check with your accountant that the layout meets your tax rules (for example, Indian GST invoices may need HSN/SAC codes and a CGST/SGST split, which you'd type into the item descriptions or notes).

This feature adds two tables (migration `0005`). Run the migrations after updating; until then everything else keeps working.

## 14. Connect AI agents (MCP)

modAI includes a Model Context Protocol server at `/api/mcp` on the same address as the web app (streamable HTTP, JSON responses). Agents use it to search, ask, read and write your knowledge without anything leaving your network.

1. In modAI, open **Settings → Agents & API** and create a token. Pick **Read only** or **Read and write**, all your workspaces or a single one, and an expiry (30 days to 1 year). The token is shown once.
2. Connect your agent. For Claude Code:

   ```bash
   claude mcp add --transport http modai https://modai.example.edu/api/mcp --header "Authorization: Bearer modai_..."
   ```

   Other MCP clients take the same URL and header; the settings page shows a ready-to-paste JSON block.

Tools: `list_workspaces`, `search_knowledge`, `ask`, `list_documents`, `read_document`, `list_invoices`, `export_pdf`, plus `create_document`, `update_document` and `create_invoice` for write tokens. `update_document` takes the `base_version` the agent read, so it never overwrites someone's newer edit, and every save stays in the page's history.

What IT should know:

- A token acts as the person who made it and never more. It gets the same workspace membership, private-page, sharing and Knowledge Hub audience checks as the web app, narrowed further by its scope and workspace. Disabling a person's account stops their tokens at once.
- Tokens are stored only as hashes, expire after at most a year, can be revoked by their owner, and are limited to 25 active tokens per person.
- Every tool call is in the audit log as `mcp.<tool>`, with ids and result counts but never queries or content. A failed call is recorded with outcome `failure`.
- The endpoint accepts only bearer tokens, never browser cookies. It refuses browser requests from origins other than `CORS_ORIGINS` and `PUBLIC_URL`.
- To keep agents off entirely, block `/api/mcp` at your reverse proxy.

## 15. Windows and Mac apps

`desktop/` holds a small app that opens your modAI server in its own window. It stores only the server's address, the window position and the sign-in session. Your data stays on the server.

**Get the installers.** GitHub builds them on Windows and Mac machines whenever `desktop/` changes (the *Desktop app* workflow). They land in a **draft release** on the repository's Releases page, which only people with write access can see. Open the draft and press **Publish release** to let everyone download it. Raise `version` in `desktop/package.json` for each new release.

**First start.** The app asks for the address people use in the browser, such as `modai.example.com`. It accepts `https` addresses, and `http` only for this computer or a private network. **File → Change server** switches later.

**The installers aren't signed yet.** Windows shows "Windows protected your PC" (choose *More info → Run anyway*), and macOS blocks the first start (allow it under *System Settings → Privacy & Security → Open Anyway*). To remove these warnings you need an Apple Developer ID and a Windows code-signing certificate, added to the workflow as secrets.

Updates to modAI itself appear in the app straight away, because it shows the live server. The app doesn't update its own shell; install a newer version over the old one.

**Without an installer:** in Chrome or Edge, open modAI and choose *Install* in the address bar. In Safari on a Mac, choose *File → Add to Dock*.

## 16. Connect an AI model from the admin console

**Administration → AI connection** connects Claude, OpenAI, Groq, OpenRouter or any OpenAI-compatible server without changing environment variables. modAI sends one short test question first and saves only a connection that answers. It then replaces the model set in the environment, for everyone.

- Questions, and the passages used to answer them, are sent to that model. With an outside service they leave your premises.
- Outside services are refused unless `ALLOW_EXTERNAL_AI=true` (Vercel is the exception, see section 12). Servers on your own network are always allowed.
- The key is encrypted with `SECRET_KEY`, never shown again, and never sent to a different address than the one it was entered for. The audit log records the change without the key.

## 17. Invite links

In a team workspace, admins can create a link under **Settings → Workspace & members**. Anyone who has it can join with the chosen role for 7 days, or until it is turned off. Links never grant the owner role, and stop working if the person who made them is no longer an admin. If sign-up is closed or limited to certain domains, that still applies to new accounts.

## 18. The company brain

**Assistant** opens with the company brain. For each question it:

1. splits a compound question into parts (with the connected model, or by its wording without one)
2. searches every workspace the asker belongs to, and Knowledge Hub collections shared with them
3. with a model connected, checks what is still missing and searches once more
4. adds exact figures from invoices when the question is about money, and recent edits when it is about what changed.

It never reads a page the asker couldn't open. A hard question makes up to three calls to the model, and a simple one makes one. Course and research workspaces still open with their own assistants, and the workspace assistant is unchanged.

The line under the question box says whether questions leave your network. It reads the actual configuration: a model or embedding server with a public address counts as outside.

## 19. Email

Under **Administration → Email**, enter your mail server (SMTP). modAI sends you a test message and saves the settings only if it goes through. `SECRET_KEY` must be set, because the password is encrypted with it.

- Gmail and accounts with two-step sign-in need an app password.
- Only administrators can send until you tick **Let everyone with an account send**. Keep it off while anyone can sign up.
- Each person can send 100 messages a day. The audit log records who sent what to whom, never the message.
- Emailed invitation links use `PUBLIC_URL`.

## 20. The welcome and the guide

A new account starts at `/start`: the business's name and size, what kind it is, what it does, its logo and invoice details, first documents, first question. Each step is saved as it is finished, and it can be skipped. People who sign up through an invitation go straight to their team. Someone who works with others gets a team workspace, so colleagues can be invited.

- The answers are given to the language model as background with every request. They also become an ordinary page, **About (name)**, so search finds them with no model connected. Once someone edits or deletes that page, modAI leaves it alone.
- With an outside model, these answers leave your network like the rest of the question does.
- Only workspace administrators can change them, at `/start` or **Settings → Workspace & members**. The audit log records that they changed, not what they say.
- The logo is redrawn as a PNG when it is uploaded and printed on invoice PDFs, including older ones.
- `/guide` explains each part of modAI and links to it.

This adds one table (migration `0007`).
