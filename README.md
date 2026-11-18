# Freefield Studio

Freefield Studio keeps the original Freefield app manifests, ComfyUI workflows and example gallery, with a new Soyuz-inspired studio interface. Paid image, video, audio and text tasks are submitted to the Zekron API by a PHP 8.2 backend; MySQL stores the private studio's generation history.

## Project layout

- `web/` — static frontend served from Vercel.
- `tools/build-web.mjs` — packages the frontend, creates a small public preset catalog from `apps/*/app.json`, and writes the non-secret API base URL from `FREEFIELD_API_BASE_URL`.
- `backend/` — PHP API for access-code login, model catalog, estimates, generation tasks, media uploads and history.
- `backend/migrations/001_init.sql` — MySQL schema.
- `apps/`, `packs/`, `schema/`, `lab/`, `docs/` — retained Freefield source, workflows and examples.

The Zekron API key is read only by PHP from `backend/.env`. It is never bundled in Vercel output or sent to the browser. A private access code protects generation and history; the frontend does not include open registration or a public billing flow.

## Frontend

Vercel uses the repository root, `npm run build`, and `dist` as the output directory. Set this build environment variable in the Vercel project:

```text
FREEFIELD_API_BASE_URL=https://api.your-domain.com
```

Deployments need the same API hostname configured in `backend/.env` as `APP_URL`. See [DEPLOYMENT.md](DEPLOYMENT.md) for Vercel and VPS settings.

## PHP backend

Use PHP 8.2+ with cURL, Fileinfo, mbstring, PDO MySQL and JSON, plus MySQL 8 or MariaDB 10.6+. Follow [backend/README.md](backend/README.md) to create the database, configure the passcode and API key, install the schema, and point HTTPS traffic at `backend/public/`.

Generation always requests a fresh Zekron estimate before it submits a paid task. The submitted ceiling is sent back to Zekron as `max_cost_usd`. Daily and concurrent limits are set with `FREEFIELD_MAX_RUNS_PER_DAY` and `FREEFIELD_MAX_ACTIVE`.

## Original project

The inherited Freefield code remains covered by the included MIT license. The studio design uses the original product name and app examples; the reference for color, spacing and button treatment was [Soyuz AI](https://soyuzlab.ai/). The original project is [neuregex/freefield](https://github.com/neuregex/freefield).
