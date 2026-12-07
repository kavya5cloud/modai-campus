# TLS certificate

The proxy serves `modai.crt` (with the full chain) and `modai.key` from this folder.

- `install.sh` creates a self-signed certificate here if none exists. Browsers will warn until it is replaced.
- For production, put a certificate from the campus CA (or an internal ACME CA such as step-ca) here, under
  the same two names. Then set `NGINX_HSTS_MAX_AGE=31536000` in `.env` and run `docker compose restart proxy`.

Certificates and keys in this folder are ignored by git.
