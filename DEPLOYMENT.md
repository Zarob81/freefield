# Deployment map

## GitHub

The repository includes the Freefield MIT source, original app manifests and workflows, the static frontend, and the PHP/MySQL API. Keep `backend/.env` and API keys out of Git.

## Vercel frontend

- Import the GitHub repository and keep the project root at the repository root.
- Framework preset: Other.
- Build command: `npm run build`.
- Output directory: `dist`.
- Add `FREEFIELD_API_BASE_URL=https://api.your-domain.com` to the Vercel build environment.
- Rebuild after changing the API URL. Add both the production URL and any preview URLs that should be allowed to `FRONTEND_ORIGINS` on the VPS.

## VPS backend

- Install `backend/` and keep its `storage/` directory writable by PHP. The Vercel build reads app manifests from `apps/` and serves the original gallery from `web/examples/`.
- Serve `backend/public/` from a PHP 8.2+ site with MySQL and HTTPS.
- Apply `backend/migrations/001_init.sql` and fill out `backend/.env` from `backend/.env.example`.
- Set `APP_URL` to the API origin, `FRONTEND_ORIGINS` to the deployed Vercel origin, and `ZEKRON_API_KEY` on the VPS only.
- Schedule `backend/bin/cleanup.php` daily.

The PHP backend needs the complete project checkout: it uses the original Freefield manifests and media examples as the preset library, while the browser only receives the generated static site.
