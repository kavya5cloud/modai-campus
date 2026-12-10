# modAI on-premise campus platform: audit and plan

Status: **approved defaults; M2 (local deployment) built and tested.** See section 9 for the decisions taken.

## 0. Summary

- **The original repository could not be audited.** `kavyashree/modAI` is private and this build environment has no access to it. The audit below covers the modAI codebase in this folder, built earlier in this project: 73 API endpoints, 17 tables, 27 passing tests, and a working Next.js frontend. Whatever runtime, models or UI the original repo contains are still unknown. Preserving them is gated on access (decision D1).
- **The current codebase is a good base for on-prem.** It already has the stack you asked for (Next.js, FastAPI, Postgres with pgvector, Redis, Docker Compose). Retrieval is already permission-filtered in SQL. Its model client already speaks the OpenAI-compatible API that Ollama and vLLM serve, so local inference needs configuration rather than a rewrite.
- **The main gaps** are an institution layer (departments, campus roles, a published Knowledge Hub), campus SSO, local semantic embeddings, MinIO storage, a reverse proxy with TLS, monitoring, audit logs, backups and retention.
- **Recommended shape:** Docker Compose on one server for the pilot, then split the same services across 3+ servers by role. No Kubernetes until there are more than about 4 GPU nodes or an HA requirement that Compose can't meet, unless campus IT already runs Kubernetes.

## 1. Repository audit

### 1.1 What was audited

| Item | Status |
|---|---|
| `kavyashree/modAI` (original) | **Not accessible.** Needs the Claude GitHub App installed on it, or a zip of the repo. |
| `/modai` (this codebase) | Audited. Backend about 4,100 lines of Python, frontend about 4,250 lines of TypeScript. |

### 1.2 Component inventory (this codebase)

| Layer | Component | Current state | On-prem verdict |
|---|---|---|---|
| Frontend | Next.js 16, React 19, TypeScript, Tailwind 4, TipTap editor | 30 components and pages: home, documents, knowledge, assistant, projects, workflows, settings. Fonts are self-hosted, with no CDN calls. | **Keep.** Add workspace types, the Knowledge Hub and the admin console. |
| API | FastAPI, SQLAlchemy 2, Alembic | 73 endpoints. Structured errors and a CSRF header guard. | **Keep.** Add metrics, audit logging and OIDC. |
| Auth | Email and password (scrypt), server-side sessions in Postgres, httpOnly cookie | The login rate limiter is in memory, so each process counts separately. | **Extend.** Add OIDC through campus SSO, move the limiter to Redis, keep local accounts for break-glass access. |
| Tenancy and RBAC | Workspace, membership (viewer < editor < admin < owner), document visibility (workspace/private), per-user shares capped by role | No institution or department layer. **Gap:** uploaded files that aren't attached to a document are visible to every workspace member. | **Extend.** Add org units, campus roles, Knowledge Hub audiences and source-level ACLs. |
| Retrieval | Hybrid full-text plus pgvector, fused with reciprocal rank fusion. Filtered by workspace and document visibility in SQL. | Only one workspace is searched per query. | **Keep.** Add hub collections and a reranker. |
| Embeddings | `hash` (lexical, 384 dimensions) by default, plus an OpenAI-compatible client | The hash embedder doesn't capture meaning. | **Replace the default** with local `bge-m3` (1024 dimensions), which needs a migration and a reindex. |
| LLM | `AnthropicLLM` (external), `ModaiRuntimeLLM` (any OpenAI-compatible server), and a local extractive fallback | External use is opt-in by key. | **Point at Ollama or vLLM. Block external providers by default.** |
| Ingestion | PDF, DOCX, TXT and MD. Extract, chunk, embed. Runs on an RQ worker. 50 MB limit and an extension allowlist. | No OCR, no malware scan, no magic-byte check. | **Extend** with ClamAV, MIME sniffing and OCR. |
| Storage | Local filesystem volume | Works on a single node only. | **Move to MinIO** (S3 API). |
| Workflows | Built-in templates and run history | No scheduling, no approvals. | **Extend.** |
| Deployment | Compose: db, redis, backend, worker, web | Credentials are hard-coded (`modai:modai`). Redis has no password. No TLS, no proxy, no healthchecks on the app containers, no `.env` template. | **Rework for production.** |
| Ops | Structured JSON logs | No metrics, dashboards, backups or audit log. | **Build.** |
| Tests | 27 backend tests, a Playwright walkthrough | | **Keep.** Add RBAC isolation and retrieval-leak tests. |

### 1.3 Preserving the original repository (once it's accessible)

1. Inventory its runtime, models, APIs and UI. Label each one keep, wrap or retire.
2. **Model runtime:** if it serves (or can be wrapped as) `/v1/chat/completions`, register it as a model in the model registry (M5) and use it as-is.
3. **APIs:** mount them under `/api/legacy/*` behind the same auth until they're replaced. Don't delete them.
4. **UI:** bring components into `frontend/` route by route.
5. Do all of this on a branch, with nothing force-pushed. Merging into `main` happens only after you review it.

## 2. Target architecture

```
                     Campus network (no internet required)
 ┌────────────── Client VLANs ───────────────┐
 │ Student Wi-Fi · Staff LAN · Labs · VPN pool│
 └───────────────┬───────────────────────────┘
                 │ HTTPS 443 → modai.campus.example (internal DNS)
        ┌────────▼────────┐   Firewall: only 80/443 from client VLANs
        │ Nginx (TLS, rate │   Services VLAN
        │ limits, headers) │
        └──┬───────────┬──┘
   /       │           │ /api, /api/*/stream (SSE)
 ┌─────────▼──┐   ┌────▼─────────┐   ┌──────────────┐   App VLAN
 │ web        │   │ api (FastAPI)│◄──┤ worker (RQ)  │
 │ (Next.js)  │   │ auth, RBAC,  │   │ ingest, embed│
 └────────────┘   │ RAG, agents  │   │ retention    │
                  └─┬──┬──┬───┬──┘   └──┬───────────┘
        SQL+vector  │  │  │   │ OIDC     │
 ┌──────────────────▼┐ │  │  ┌▼────────────────┐  Identity
 │ Postgres+pgvector │ │  │  │ Keycloak ⇄ AD/  │  (on-prem)
 │ Redis   MinIO (S3)│◄┘  │  │ LDAP / SAML IdP │
 └─────────┬─────────┘    │  └─────────────────┘
  Data VLAN│              │ OpenAI-compatible /v1
           │        ┌─────▼──────────────────────┐ AI VLAN (GPU)
           │        │ Ollama or vLLM (chat)       │
           │        │ TEI: bge-m3 embed, reranker │
           │        └────────────────────────────┘
 ┌─────────▼──────────────────────────────────────┐ Mgmt VLAN
 │ Prometheus · Grafana · Alertmanager · exporters │
 │ restic backups → campus NAS / offsite           │
 └────────────────────────────────────────────────┘
```

### 2.1 Choices

| Concern | Choice | Why |
|---|---|---|
| Reverse proxy | **Nginx** | Static config that campus IT can review, mature TLS and rate limiting, and it handles SSE correctly with `proxy_buffering off`. Traefik's auto-discovery helps mostly with dynamic container fleets. |
| Chat inference | **Ollama for the pilot, vLLM at scale** | Ollama makes model pulls and switching easy. vLLM's continuous batching gives much higher throughput per GPU. Both serve the OpenAI-compatible API that `ModaiRuntimeLLM` already uses. |
| Embeddings and rerank | **Hugging Face Text Embeddings Inference (TEI)**: `BAAI/bge-m3` (1024 dimensions, multilingual), `bge-reranker-v2-m3` | Local, fast, an OpenAI-compatible `/v1/embeddings` endpoint, and it runs on CPU or GPU. |
| PyTorch | Runtime inside vLLM and TEI. A separate `ml` profile for fine-tuning and batch jobs later. | No custom PyTorch serving to maintain. |
| Agents | In-process orchestrator in FastAPI, using the tool-calling API of the local model | No extra framework. Each agent is a definition: prompt, allowed tools, retrieval scope and roles. |
| Identity | **Keycloak** federating campus AD/LDAP, or SAML (Shibboleth). modAI speaks OIDC only. | One integration point. MFA and lockout policies stay with IT. Logins keep working offline if the directory is on-prem. |
| Object storage | **MinIO** | S3 API. Single node for the pilot, erasure-coded across 4 or more nodes later. |
| Orchestration | **Docker Compose with profiles** (`core`, `ai`, `monitoring`, `backup`) and one Compose file per server role | Kubernetes isn't justified at pilot or department scale. |

### 2.2 Offline operation

modAI must work when the campus WAN link is down:
- Container images are mirrored to a campus registry (Harbor or `registry:2`). Builds happen on a build host, never at runtime.
- Model weights are pre-pulled into a volume, with `HF_HUB_OFFLINE=1` set. Ollama models are pulled once and pinned.
- No external calls at runtime: fonts are bundled, `NEXT_TELEMETRY_DISABLED=1` is set, and external LLM providers are disabled unless an admin enables them.
- **Identity risk:** if campus SSO is a cloud IdP (Entra ID or Google), logins fail when the internet is down. Mitigations are Keycloak federating on-prem AD/LDAP, Keycloak caching users, or break-glass local accounts.
- DNS: an internal zone record such as `modai.campus.example`, with split-horizon if the institution later publishes it externally.

## 3. Campus network design

| Zone or VLAN | Hosts | Inbound allowed |
|---|---|---|
| Client (Wi-Fi, LAN, labs, VPN pool) | Users | none |
| Services | Nginx (a keepalived VIP pair at scale) | 443 (and 80 redirect) from client VLANs and the VPN pool |
| App | web, api, worker | 3000/8000 from Nginx only |
| Data | Postgres 5432, Redis 6379, MinIO 9000 | From App only. MinIO console 9001 from Mgmt only. |
| AI (GPU) | Ollama 11434 / vLLM 8000, TEI 8080 | From api and worker only |
| Identity | Keycloak 8443, AD/LDAP 636 | Keycloak from Nginx and api, LDAPS from Keycloak |
| Mgmt | Prometheus, Grafana, Alertmanager, backup, SSH bastion | Grafana via Nginx for the IT admin group. Scrapes go out to every zone on exporter ports. |

- **On a single server**, these zones are Docker networks (`edge`, `app`, `data`, `ai`, `mgmt`). Only Nginx publishes ports. The host firewall (nftables or ufw) allows 443 from campus ranges and 22 from the Mgmt VLAN.
- **HTTPS:** a certificate from the campus CA (AD CS) or an internal ACME CA (step-ca), with TLS 1.2 or later and HSTS. On multi-server deployments, TLS is also used between nodes for Postgres and MinIO.
- **Remote access:** only through the approved campus VPN. VPN clients land in the VPN pool, which is treated like a client VLAN. modAI is not exposed to the internet.

## 4. Data, tenancy and security model

**Hierarchy:** Institution → Org units (faculty → department, nested) → Workspaces → documents, sources and collections.

| Workspace type | Default visibility | Typical owners |
|---|---|---|
| Personal (student or staff) | Private to the owner | The user |
| Course | Members (enrolled students as viewers) | Faculty |
| Department or office (administration) | Org-unit members | Department admin |
| Research group | Invited members only, never in the hub by default | Principal investigator |
| Knowledge Hub (institutional) | Published collections with **audience rules** (everyone, students, faculty, staff, or org unit X) | Content owners and reviewers |

**Campus roles** (from SSO groups): `student`, `faculty`, `researcher`, `staff`, `dept_admin`, `it_admin`, `auditor`. Workspace roles stay viewer, editor, admin and owner. An `it_admin` manages infrastructure and users but **gets no implicit read access** to workspace content. Access to content requires an explicit, audited break-glass grant.

**Permission-aware retrieval.** A user can retrieve a chunk only if one of these holds:
1. It is in a workspace where they are a member, and they can view the document or source under its ACL.
2. It is in a Knowledge Hub collection whose audience matches their roles or org units.

This is enforced in the SQL query that ranks chunks, before anything reaches the model. Postgres row-level security can be added as defence in depth. Leak tests (user A must never get B's chunk) run in CI.

| Control | Implementation |
|---|---|
| Authentication | OIDC (Keycloak, with MFA set by IT). Server-side sessions with idle and absolute timeouts. Local break-glass accounts. |
| Authorization | Campus roles, org units, workspace roles, document and source ACLs, hub audiences |
| File validation | Extension allowlist, magic-byte MIME check, size limit, ClamAV scan before ingestion, PDF page and decompression limits |
| Encryption in transit | TLS at Nginx. TLS between nodes for Postgres and MinIO. Redis protected by password and network isolation. |
| Encryption at rest | LUKS on data volumes (Postgres, MinIO and backups). Optional MinIO SSE with KES. restic backups are AES-256 encrypted. |
| Audit logs | An append-only `audit_events` table recording actor, action, resource, IP and outcome. Covers logins, document access, shares, admin actions, and AI queries with their cited source IDs. Can be forwarded to the campus SIEM over syslog. |
| Retention | Policies per workspace type and data class: AI conversations, audit, deleted items, graduated students. Values come from the registrar and legal office. Enforced by a scheduled worker job, with legal hold. |
| Backup and restore | Nightly `pg_dump -Fc` (pgBackRest with point-in-time recovery from the department tier), MinIO mirror, restic to campus NAS plus an offsite copy. Scripted restore, tested every quarter. |
| Secrets | A generated `.env` that is never committed. Docker secrets in production. No default passwords. |

## 5. Core modules mapped to the code

| # | Module | Builds on | New work |
|---|---|---|---|
| 1 | Student workspace | Workspaces, documents, assistant | Personal and course workspace types, a student home |
| 2 | Faculty workspace | Workspaces, collections, sharing | Course workspaces, publishing material to enrolled students |
| 3 | Administration workspace | Workspaces, workflows | Office workspaces, policy publishing to the hub, approval steps |
| 4 | Research workspace | Workspaces, private docs, citations | Research-group type, stricter defaults, data-classification labels |
| 5 | Institutional Knowledge Hub | Collections, retrieval | Published collections, audiences, owners, review dates |
| 6 | Local AI assistant | Assistant (SSE, citations) | Local models, agents, model picker |
| 7 | Document management | Editor, versions, comments, shares | MinIO, source ACLs, retention and legal hold |
| 8 | Campus information search | Hybrid search, ⌘K | Search across workspaces and the hub, semantic embeddings, reranker |
| 9 | Workflow automation | Workflow templates and runs | Schedules, approvals, triggers |
| 10 | Admin and infrastructure dashboard | Settings | Users, org units, roles, audit viewer, model registry, inference and storage metrics, backup status, Grafana links |

**Specialized agents** (M7): Campus policy and handbook, Course assistant, Research assistant, Admin operations (runs workflows). Each one is a prompt plus tools plus retrieval scope plus the roles allowed to use it.

## 6. Server requirements

These are starting points to validate with the M8 load test. They are not guarantees.

| Tier | Users (peak concurrent AI chats) | Servers | Per server |
|---|---|---|---|
| **A. Pilot** | ≤300 (about 20) | 1 | 16–32 cores, 128 GB RAM, **1× 48 GB GPU** (L40S / RTX 6000 Ada class). Minimum 1× 24 GB for 7–8B models at low concurrency. 2× 1.9 TB NVMe RAID1 (OS and DB), 4–8 TB RAID for objects. 10 GbE. Plus a separate NAS for backups. |
| **B. Faculty or department** | ≤3,000 (about 100) | 3–4 | App: 32 cores, 128 GB. Data: 32 cores, 256 GB, NVMe RAID10. GPU: 2× 48–80 GB with vLLM. Optional monitoring and backup node. |
| **C. Campus** | ≤25,000 (about 300–600) | 8+ | 2 app nodes behind a keepalived Nginx pair. Postgres primary and streaming replica. MinIO on 4 nodes, erasure-coded. 2–4 GPU nodes with vLLM and a TEI node. Monitoring node. At this tier, look at Kubernetes only if IT already runs it. Otherwise use Compose per role, deployed with Ansible. |

**Software:** Ubuntu Server 24.04 LTS, Docker Engine with Compose v2, NVIDIA driver and Container Toolkit. **CPU-only** works for embeddings and evaluation but is too slow for chat beyond a handful of users.

**Models** are configurable, and their licences need the institution's approval (decision D4). For the pilot: a 7–14B instruct model for chat, `bge-m3` for embeddings, and `bge-reranker-v2-m3` for reranking.

## 7. Implementation roadmap

| Milestone | Delivers | Exists today | Acceptance |
|---|---|---|---|
| **M1 Repository audit** | This document. An audit of the original repo and a merge plan for it. | This codebase is audited. The original is blocked. | The original repo's inventory is approved. |
| **M2 Local deployment** | Compose profiles, Nginx with TLS, `.env.example` with generated secrets, healthchecks on every service, an `install.sh`, a dev override, the MinIO service | Basic Compose (5 services) | A fresh Ubuntu server reaches `https://modai.campus.example` with one command, and every container reports healthy. |
| **M3 Database and authentication** | Org units, campus roles, OIDC through Keycloak, the audit table, a Redis rate limiter, additive Alembic migrations | Local auth, sessions, workspace roles | SSO login maps groups to roles. Every auth event is in the audit log. |
| **M4 Campus workspace** | Workspace types and templates, the Knowledge Hub with audiences, source ACLs, MinIO storage, role-specific home pages | Workspaces, documents, collections | Student, faculty, admin and research users each see only their scopes. The leak test suite passes. |
| **M5 Local model inference** | Ollama (and a vLLM profile), a model registry and admin switching, external providers off by default, inference metrics | An OpenAI-compatible client | Chat and embeddings work with the WAN unplugged. An admin can switch models without a redeploy. |
| **M6 Knowledge ingestion and RAG** | bge-m3 embeddings with reindex, a reranker, ClamAV, MIME checks, OCR, search across workspaces and the hub | Hybrid RRF retrieval, ingestion | Retrieval eval set meets the agreed recall target. Infected or spoofed files are rejected. |
| **M7 Campus AI assistant** | An agent orchestrator, 4 agents, tool calling, citation enforcement, conversation memory | Cited streaming chat | Every answer cites only sources the user can access. The agent eval set passes. |
| **M8 Monitoring, security, production** | Prometheus, Grafana and exporters (node, cAdvisor, Postgres, Redis, DCGM GPU, app), alerts, backups with a restore drill, retention jobs, hardening, a load test, production and multi-server guides | Logs only | A restore drill succeeds. Load test numbers are recorded against the tier table. A security checklist is signed off. |

All migrations are **additive**. Existing tables and endpoints are kept, and nothing destructive runs without approval.

## 8. Decisions needed before building

- **D1.** Give access to `kavyashree/modAI` by installing the Claude GitHub App, or share a zip, so the original can be audited and preserved.
- **D2.** Identity source: on-prem AD/LDAP, Shibboleth/SAML, or a cloud IdP (Entra or Google, which carries the offline-login risk).
- **D3.** Pilot hardware: which GPU, or CPU-only for now.
- **D4.** Approved model families and licences.
- **D5.** Confirm the defaults: Nginx, Ollama for the pilot then vLLM, Keycloak, MinIO, and no Kubernetes.
- **D6.** Retention periods and data classes, owned by the registrar, legal and IT security.

## 9. Decisions taken and progress

| Decision | Answer |
|---|---|
| D1 Repository access | **Open.** The original repository still can't be read from the build environment. |
| D2 Identity source | **Built generic.** OpenID Connect works with Keycloak, Entra ID, Google Workspace or Shibboleth OIDC; email + password stays available. The campus picks its provider at install time. |
| D3 Hardware | Both CPU and GPU are supported. The installer detects an NVIDIA GPU and falls back to CPU. |
| D4 Models | Defaults chosen for the operator: `granite3.3:2b` (CPU) and `granite3.3:8b` (GPU), both Apache-2.0. The operator can switch to any Ollama model. |
| D5 Defaults | Approved: Nginx, Ollama then vLLM, Keycloak, MinIO, no Kubernetes. |
| D6 Retention | Operator policies in the admin console (conversations, trash, audit log, model logs), applied hourly. Backups: `BACKUP_KEEP_DAYS`. |

**M2 delivered:**
- `install.sh`, `docker-compose.yml` with internal networks, `compose.gpu.yml`, `compose.dev.yml` and `.env.example`.
- Nginx with TLS, redirect, security headers, rate limits and SSE.
- MinIO file storage through a generic S3 backend, and Ollama local inference.
- Healthchecks on every service, a `/api/health/ready` dependency check, and `scripts/backup.sh` / `restore.sh`.
- `ALLOW_EXTERNAL_AI` guard (off by default), campus email domains such as `.local` accepted, and `docs/DEPLOY.md`.

**How it was verified:** a clean install on Docker; a browser signup with a `.local` address; an upload stored in MinIO and indexed by the worker; a cited answer from the local CPU model, streamed through Nginx; the HTTP→HTTPS redirect; the login rate limit; and a backup, wipe and restore cycle. 30 backend tests pass.

**Note:** MinIO no longer publishes free container images. The default is Chainguard's build of MinIO (`MINIO_IMAGE`). Because storage uses the S3 API, Ceph RGW or SeaweedFS can replace it through configuration alone.

**M3–M8 delivered:**
- **M3 identity:** departments (nested), campus roles (student, faculty, researcher, staff), admin roles (IT admin, auditor), OIDC SSO with PKCE and group mapping, a registration policy, Redis rate limits, and an append-only audit log enforced by a database trigger.
- **M4 campus workspaces:** course, department, research and team workspaces with role-gated creation and class-list enrolment; private files inside shared workspaces; the Knowledge Hub, with publishing to roles and departments and permission-aware retrieval across workspace and Hub.
- **M5 models:** local embeddings through Ollama with automatic re-indexing on change, model download, switching and deletion in the console, and per-call latency telemetry.
- **M6 hardening:** content-based upload validation (type must match, no executables, no macros, no zip bombs), optional ClamAV, and correct client addresses behind the proxy.
- **M7 agents:** workspace assistant, campus guide, course tutor, research assistant and operations assistant, each with an enforced retrieval scope.
- **M8 operations:** admin console (overview, people, departments, models, audit, policies), Prometheus metrics, Grafana dashboard, exporters, and a retention scheduler.

**How M3–M8 were verified:** 57 backend tests, including leak tests per persona and an end-to-end SSO test against a signed-token fake identity provider. The installer then upgraded the running M2 deployment in place (migration, new secrets, automatic re-embedding of existing knowledge). A browser run through Nginx covered an IT admin, a professor, a student and a researcher:
- A professor published a course syllabus to Science students.
- A student found it in the Hub, and the campus guide answered from it with a citation using the local model.
- The professor's private answer key stayed unreachable by detail, download, search and assistant.
- The researcher (wrong role) and the IT admin (no content rights) saw nothing.
- A renamed executable was refused.
- Assistant use was audited without its text.

Monitoring came up with all scrape targets healthy. A backup and restore preserved data and the audit trigger.

**Remaining before production on a real campus:** connect the campus identity provider (D2), install a campus TLS certificate, and point campus DNS at the server. D1 (auditing the original repository) still needs GitHub access.
