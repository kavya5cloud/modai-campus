# Phase 1 audit and integration notes

## What could be audited

The existing repository (`kavyashree/modAI`) **could not be accessed** from the build environment. GitHub access to it was not granted, so its code, the existing MODAI runtime, and any working modules were **not** audited. This codebase was built from scratch alongside the original repository, not on top of it. Nothing existing was overwritten.

When the two are merged, check:

1. **Existing model runtime.** MODAI talks to models through `backend/app/services/llm.py`. If the existing runtime exposes, or can be wrapped as, an OpenAI-compatible `/chat/completions` endpoint with SSE streaming, set `MODAI_BASE_URL` (and `MODAI_MODEL`, plus `MODAI_API_KEY` if needed). `ModaiRuntimeLLM` then uses it with no code changes. For any other interface, add a class with the same `stream(system, messages)` and `complete(...)` methods, and register it in `get_llm()`.
2. **Existing embeddings.** Implement the `Embedder` protocol in `services/embeddings.py`, or point `EMBEDDING_PROVIDER=openai_compatible` at it. If its dimension isn't 384, change `EMBEDDING_DIM` and the `Vector(...)` column with a new migration, then run *Settings → AI & indexing → Reindex workspace*.
3. **Existing data or users.** There is no importer yet. Map existing users onto `users` with scrypt password hashes, or force a password reset. Import documents as markdown through `POST /api/workspaces/{id}/documents` with `content_md`.
4. **Overlapping frontends.** If the original repo has UI worth keeping, the Next.js app is self-contained under `frontend/` and can be moved or renamed without backend changes.

## Known limitations and technical debt

- **No real-time co-editing.** Concurrent edits use optimistic locking: a stale save gets a 409 and a conflict banner. A CRDT such as Yjs over WebSockets is the natural next step.
- **Invitations work only for existing accounts.** Adding a member requires that the email address has already signed up. There are no email invites yet.
- **No OCR.** Scanned PDFs with no text layer are marked as failed with a clear error.
- **The default embeddings are lexical.** `hash` embeddings run locally and are deterministic, but they don't capture synonyms. Configure a real embedding model for semantic recall in production.
- **The login rate limiter is in memory.** It is per process, so move it to Redis when running several API replicas.
- **The embedding dimension is fixed by the migration** (384).
- **The thread task backend loses queued jobs on restart.** Use `TASK_BACKEND=rq` in production. Sources stuck in `processing` can be reprocessed from the UI.
- **The local file storage backend** is in `services/storage.py`. Swap it for an S3-compatible store when running multiple instances.
- **No SSO or OAuth yet.** Auth is email and password with server-side sessions.

## Verification done

- 27 backend tests cover auth, workspace isolation, roles and ACLs, document autosave, conflicts and versions, comments and shares, PDF/DOCX/TXT ingestion, retrieval, cited streaming answers, assistant actions, workflows and insights.
- A Playwright walkthrough in a real browser covered signup, a template document with autosave and reload, comments, history, related documents, AI summarize, upload and search, cited chat, a workflow run, the command palette, the home page, projects, settings, and mobile layout. It finished with no console errors.
