# MODAI

**Superintelligence for your company, on your premises only.**

MODAI is an AI-native workspace for writing documents, collecting knowledge, and putting both to work. You write documents and upload files. MODAI indexes them, answers questions with citations, runs reusable multi-step workflows, and shows what your workspace knows and what it is missing.

| Module | What it does |
| --- | --- |
| Workspace | Personal and team workspaces, projects and folders, roles (viewer, editor, admin, owner), an activity feed, unified search (⌘K) |
| Documents | A rich-text editor with markdown shortcuts, tables, task lists and code. Autosave with conflict detection, version history and restore, comments, sharing, templates, and AI writing tools |
| Knowledge | PDF, DOCX, TXT, MD, HTML, CSV and JSON uploads, collections, extraction and chunking, hybrid semantic and keyword search, related sources |
| Welcome and guide | A step-by-step start: what the business does, its logo, first documents, first question. The assistant uses the answers in every reply, and a guide explains the rest |
| Company brain | One assistant over every workspace you belong to, the Knowledge Hub and your invoices. It splits hard questions into parts, searches each, looks again for what is missing and shows its steps. Figures are added up in code, never by a model |
| Assistant | Chat across the whole workspace with streaming, cited answers (`[1]` links to the passage). Summarize, compare, extract, report and draft, then save any result as a document |
| Workflows | Reusable step pipelines (retrieve, summarize, compare, extract, report, LLM, create document) with inputs, templating and run history. Five built-in workflows |
| Campus | Course, department, research and team workspaces; student, faculty, researcher and staff roles; departments; campus single sign-on (OpenID Connect); private files |
| Knowledge Hub | Faculty and staff publish collections to roles and departments. Everyone in the audience can browse, search, download and ask about them, and private items never leak |
| Agents | Workspace assistant, campus guide, course tutor, research assistant and an operations assistant for IT. What each one can read is enforced by retrieval |
| Agent access (MCP) | Claude Code, Codex, IDE assistants and your own scripts connect over the Model Context Protocol to search, ask, read and write, on your own server. Expiring personal tokens, read or write scope, optional single workspace, the owner's permissions and never more, every call audited |
| Trusted knowledge | Page owners, verification tied to the exact version, review periods, a review queue and a knowledge-health score. Verified pages rank higher, and the assistant and agents are told which sources are verified, edited since or overdue |
| Email | Send invoices (with the PDF) and invitations through your own mail server, set up and tested in the admin console |
| Administration | People, departments, local AI models (download, switch), an append-only audit log with CSV export, retention policies, and Prometheus/Grafana monitoring |
| Intelligence | Related knowledge, document gaps, recurring themes, stale or unfiled content, questions the workspace couldn't answer, and forecasts that appear only once there is enough history |

Stack: Next.js 16, React 19, TypeScript, Tailwind 4 and TipTap on the frontend. FastAPI, SQLAlchemy 2, Alembic, PostgreSQL with pgvector, PyMuPDF, python-docx and Redis/RQ on the backend. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design [docs/AUDIT.md](docs/AUDIT.md) for the audit notes and known limitations, and [docs/COMPARISON.md](docs/COMPARISON.md) for how modAI compares with cloud knowledge tools.

## Install on a campus server (or a laptop)

modAI runs entirely on institution-owned hardware, with a local AI model and no internet needed after installation.

```bash
./install.sh --hostname modai.campus.local
```

The installer generates secrets and a TLS certificate, detects a GPU (or uses the CPU), starts every service behind Nginx on HTTPS, downloads a local model and checks each component. Then open `https://modai.campus.local` (or `https://localhost` on the same machine) and create the first account, which becomes the IT administrator.

Full guide: [docs/DEPLOY.md](docs/DEPLOY.md), covering requirements, certificates, models and offline installs, the firewall, backup and restore, and operator settings. Architecture and roadmap: [docs/ONPREM_PLAN.md](docs/ONPREM_PLAN.md).

## Local development

Requirements: Python 3.12+, Node 22+, and PostgreSQL 16 with the `vector` extension available.

```bash
createdb modai && createdb modai_test   # as a role "modai" / password "modai", or edit DATABASE_URL
```

Backend:

```bash
cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env
alembic upgrade head
uvicorn app.main:app --reload
```

Frontend (proxies `/api` to `MODAI_API_URL`, default `http://localhost:8000`):

```bash
cd frontend
npm install
npm run dev
```

Tests (these use the `modai_test` database, which is reset on every run):

```bash
cd backend && pytest
```

```bash
cd frontend && npm run typecheck && npm run build
```

## Windows and Mac apps

Installers are built from `desktop/` by GitHub Actions. See [docs/DEPLOY.md](docs/DEPLOY.md), section 15. To run it from source: `cd desktop && npm install && npm start`.

## Configuration

All backend settings are environment variables. See `backend/.env.example`.

| Variable | Default | Notes |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql+psycopg://modai@localhost:5432/modai` | Add the password to the URL, or set `PGPASSWORD`. The Docker install generates it |
| `LLM_PROVIDER` | `auto` | `auto` uses `modai` if `MODAI_BASE_URL` is set, else `anthropic` if a key is set and `ALLOW_EXTERNAL_AI=true`, else `local` |
| `ALLOW_EXTERNAL_AI` | `false` | External AI providers are blocked unless this is `true`, so documents never leave the institution by accident |
| `ANTHROPIC_API_KEY` | | Enables Claude (`ANTHROPIC_MODEL`, default `claude-opus-5-5`; `ANTHROPIC_EFFORT`, default `medium`) |
| `MODAI_BASE_URL` / `MODAI_MODEL` | | Any OpenAI-compatible `/chat/completions` endpoint: Ollama or vLLM on campus (the Docker install uses Ollama), or an existing MODAI runtime |
| `EMBEDDING_PROVIDER` | `hash` | `hash` is local and deterministic (lexical). `openai_compatible` uses `EMBEDDING_BASE_URL` and `EMBEDDING_MODEL` |
| `EMBEDDING_DIM` | `384` | Must match the migration's vector column |
| `TASK_BACKEND` | `thread` | `thread` runs in process, `rq` uses Redis (run `rq worker modai`), `sync` runs inline (tests) |
| `STORAGE_BACKEND` | `local` | `local` uses `STORAGE_DIR`. `s3` uses `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` and `S3_BUCKET` (MinIO in the Docker install). `database` keeps files in Postgres, the default on Vercel |
| `AUTO_MIGRATE` | `false` (`true` on Vercel) | Create or upgrade the tables when the app starts. The Docker install does this itself |
| `STORAGE_DIR` | `./storage` | Uploaded files when `STORAGE_BACKEND=local`. Keys are generated by the server |
| `MAX_UPLOAD_MB` | `50` | |
| `COOKIE_SECURE` | `true` | Set to `false` for plain-http local development |

With no model configured, everything still works offline. The assistant answers with cited passages, and summaries and reports are extractive. Only the free-form writing tools need a model.

## Repository layout

```
backend/   FastAPI app (app/), Alembic migrations, pytest suite
frontend/  Next.js app router UI (app/, components/, lib/)
docs/      Architecture and audit notes
```
