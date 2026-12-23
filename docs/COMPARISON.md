# modAI compared with cloud knowledge tools

This page compares modAI with Almanac (almanac.io), a cloud tool that has recently repositioned as "shared docs for people and AI agents". The details about Almanac are from its public website as of December 2026. Where its pages didn't say, this page says so rather than guessing.

| | modAI | Almanac |
| --- | --- | --- |
| Where your data lives | Your own servers. Install with one script, on CPU or GPU, with no outside service needed | Their cloud. No self-hosted option is described |
| AI models | Local models you choose and switch (Ollama), or a provider you configure | Not disclosed |
| AI cost | No per-use credits: it runs on your hardware | Metered agent credits |
| Agent access (MCP) | Built in, on your network. Tokens expire (at most 1 year), are read-only or read-write, can be limited to one workspace, and act with the owner's permissions | Remote MCP server in their cloud. Long-lived API keys for clients without sign-in |
| Audit | Append-only audit log of sign-ins, admin actions, document access and every agent call, with CSV export and retention policies | Not described |
| Sign-in | Campus single sign-on (OpenID Connect), roles and departments | Not described |
| Trusted knowledge | Page owners, verification tied to the exact version, review periods, a review queue, a knowledge-health score. Verified pages rank higher, and AI answers are told which sources are verified or overdue | Not described |
| Cited answers | Every answer cites numbered passages from your documents and files | Not described |
| Files | PDF, DOCX, TXT, MD, HTML, CSV and JSON are extracted, indexed and searchable alongside documents | Docs-first, with GitHub as the source of truth |
| Publishing to an audience | Knowledge Hub: publish collections to roles and departments, with private items never leaking | Not described |
| Workflows | Reusable multi-step pipelines (retrieve, summarize, compare, extract, report, write a document) with run history | Not described |
| Monitoring | Prometheus metrics and a Grafana dashboard | Not applicable (hosted) |

Where Almanac is ahead today: a polished hosted service with nothing to install, and a docs workflow built around GitHub. Teams that are happy for their knowledge to live in someone else's cloud may prefer that.

modAI is for organisations that need their knowledge, and the AI that reads it, to stay on their own premises: universities, hospitals, public bodies, law and finance teams, and any company with data it can't send out.
