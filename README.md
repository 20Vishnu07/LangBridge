# LangBridge

LangBridge is a Node.js API prototype for Hindi–Santali classroom translation and bilingual worksheet generation. This repository currently contains the API backend and a frontend package placeholder; it does **not** contain a runnable React application.

## What is implemented

- `POST /api/translate/text` proxies text translation to the configured speech service, caches successful responses in Redis, and stores low-confidence translations in PostgreSQL when the upstream provides a confidence score.
- `POST /api/translate/ocr` and `POST /api/translate/voice` forward uploaded images/audio to the speech service. Uploads are limited to 10 MB.
- `GET /api/translate/unresolved-terms` returns unresolved translations with bounded pagination.
- `POST /api/worksheet/generate` requests a bilingual worksheet from Groq and checks the returned JSON structure.
- `GET /health` reports backend liveness after database initialization.

## Architecture

```text
Client (not included)
        |
        v
Express API (backend/)
  |         |           |
  v         v           v
Speech     Redis     PostgreSQL
service    cache     unresolved terms
  |
  +--- Groq API is used directly by the worksheet route
```

The speech service is a separate process and must implement the `/translate`, `/ocr`, and `/pipeline/voice` endpoints expected by this proxy. Translation confidence is optional in the upstream response; without it, responses still work but confidence-based unresolved-term logging is skipped. Redis is used as a best-effort cache; PostgreSQL is required for backend startup and unresolved-term persistence. Worksheet generation requires a Groq API key; the other routes do not.

## Requirements

- Node.js 22 or newer and npm
- PostgreSQL
- Redis (optional for caching; the backend continues without successful cache reads/writes)
- A compatible speech service for translation, OCR, and voice routes
- A Groq API key only if worksheet generation is needed

## Local setup

```powershell
cd backend
npm ci
Copy-Item .env.example .env
```

Edit the generated `.env` with local connection details, then start the API:

```powershell
npm start
```

The backend listens on `http://localhost:3000` by default and creates the `unresolved_terms` and `teachers` tables on startup. Override `PORT` to change the listening port.

### Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | No | HTTP port; defaults to `3000`. |
| `DATABASE_URL` | Yes | PostgreSQL connection string. |
| `REDIS_URL` | No | Redis connection string; defaults to local Redis. |
| `SPEECH_SERVICE_URL` | For translation/OCR/voice | Base URL of the speech-service API; defaults to `http://localhost:8000`. |
| `GROQ_API_KEY` | For worksheets | Secret key used by the worksheet route. |

Keep `.env` local. The committed `backend/.env.example` contains placeholders only; never put real credentials in tracked files, client-side variables, screenshots, or issue reports. If a real credential was ever committed, rotate it even if the file was later deleted. No `.env` file is tracked in the current repository history.

## API examples

Translate text:

```sh
curl -X POST http://localhost:3000/api/translate/text \
  -H "Content-Type: application/json" \
  -d '{"text":"नमस्ते","src_lang":"hin_Deva","tgt_lang":"sat_Olck"}'
```

Successful text responses contain `translated` and a `cached` boolean; a numeric `confidence` is included when the speech service returns one.

List unresolved translations:

```sh
curl "http://localhost:3000/api/translate/unresolved-terms?limit=20&offset=0"
```

Generate a worksheet (requires `GROQ_API_KEY`):

```sh
curl -X POST http://localhost:3000/api/worksheet/generate \
  -H "Content-Type: application/json" \
  -d '{"hindi_text":"यह एक छोटा उदाहरण है।","title":"भाषा अभ्यास"}'
```

For OCR and voice, send multipart form data with an `image` or `audio` field respectively:

```sh
curl -X POST http://localhost:3000/api/translate/ocr -F "image=@sample.png"
curl -X POST http://localhost:3000/api/translate/voice -F "audio=@sample.wav"
```

## Tests

From `backend/`, run:

```sh
npm test
```

The focused route tests use fake Redis/PostgreSQL adapters and stub the speech-service HTTP call; they do not require live databases, credentials, or external APIs.

## Deployment

Deploy `backend/` as a Node.js 22+ service, set `DATABASE_URL` and any required integration URLs/keys in the hosting provider's secret configuration, and ensure the service can reach PostgreSQL, Redis, the speech service, and Groq as applicable. Configure HTTPS and restrict cross-origin access at the deployment boundary. The repository has no container, CI, frontend, authentication, rate limiting, or production observability setup, so it is a learning/prototype API rather than a production-ready public service.

## Current limitations

- No React source, `public/` assets, or frontend entry point is present. The `frontend/` directory only has package metadata and documentation; its Create React App start/build scripts are not currently usable.
- The `teachers` table is initialized, but there are no teacher-management endpoints.
- Translation and OCR quality depend on the external speech service; worksheet quality depends on Groq. This repository does not include evaluation datasets or quality benchmarks.
- The API has no authentication or authorization. Do not expose it publicly with sensitive data until access control, rate limits, and deployment-specific CORS policy are added.
