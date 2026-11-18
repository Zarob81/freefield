# Freefield PHP API

PHP 8.2+ and MySQL/MariaDB backend for the Vercel hosted studio. The Zekron API key stays on this server; browser requests carry only a short lived studio token.

## Requirements

- PHP 8.2 or newer with `curl`, `fileinfo`, `mbstring`, `pdo_mysql`, and `json`
- MySQL 8 or MariaDB 10.6+
- HTTPS on the API domain
- A Zekron API key with an available balance
- PHP upload limits set to `upload_max_filesize=25M` and `post_max_size=27M` for media uploads

## Install

1. Create a database and a dedicated database user.
2. Copy `.env.example` to `.env` and set the API URL, Zekron key, access code, session secret, database settings, `APP_URL`, and the Vercel origin.
3. Apply the initial schema: `mysql -u freefield_user -p freefield < migrations/001_init.sql`.
4. Point the web server document root to `backend/public/` and route `/api/*` to `index.php`.
5. Ensure `backend/storage/uploads/` is writable by PHP. The directory is outside the public document root.
6. Schedule `php /absolute/path/to/backend/bin/cleanup.php` once per day.

Generate the signing secret with `openssl rand -hex 32`. The access code must be at least 12 characters. Do not commit `.env` or place the Zekron key in the Vercel project.

## Nginx example

```nginx
server {
    listen 443 ssl http2;
    server_name api.your-domain.com;
    root /var/www/freefield/backend/public;
    index index.php;

    location / {
        try_files $uri $uri/ /index.php?$query_string;
    }

    location ~ \.php$ {
        include fastcgi_params;
        fastcgi_param SCRIPT_FILENAME $document_root$fastcgi_script_name;
        fastcgi_pass unix:/run/php/php8.2-fpm.sock;
    }

    location ~ /\. { deny all; }
}
```

Configure TLS for the API domain before adding it to `APP_URL`. The frontend origin in `FRONTEND_ORIGINS` must exactly match the browser origin, without a trailing slash.

## Routes

| Method | Route | Access |
| --- | --- | --- |
| `GET` | `/api/health` | Public; also checks MySQL connectivity |
| `GET` | `/api/models` | Public Zekron model catalog |
| `POST` | `/api/auth/login` | Passcode login, rate limited by IP |
| `GET` | `/api/auth/me` | Studio token |
| `POST` | `/api/quote` | Studio token; asks Zekron for a dry-run estimate |
| `POST` | `/api/generations` | Studio token; requires the estimate as a cost ceiling |
| `GET` | `/api/generations` | Studio token; MySQL history |
| `GET` | `/api/generations/{id}` | Studio token; polls Zekron and saves the latest state |
| `POST` | `/api/uploads` | Studio token; accepts media up to 25 MB |
| `GET` | `/api/media/{id}?expires=…&signature=…` | Signed, expiring URL for Zekron to fetch uploaded media |

Generation requests are capped by `FREEFIELD_MAX_RUNS_PER_DAY` and `FREEFIELD_MAX_ACTIVE`. The UI shows a fresh price estimate and submits that amount as `max_cost_usd`; the backend checks the quote again before starting the paid task.
