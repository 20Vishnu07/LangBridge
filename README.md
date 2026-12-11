# LangBridge

LangBridge is a Node.js API prototype for Hindi–Santali classroom translation and bilingual worksheet generation. This repository currently contains the API backend and a frontend package placeholder; it does **not** contain a runnable React application.

## What is implemented

- `POST /api/translate/text` proxies text translation to the configured speech service, caches successful responses in Redis, and stores low-confidence translations in PostgreSQL when the upstream provides a confidence score.
- `POST /api/translate/ocr` and `POST /api/translate/voice` forward uploaded images/audio to the speech service. Uploads are limited to 10 MB.
- `GET /api/translate/unresolved-terms` returns unresolved translations with bounded pagination.
- `POST /api/worksheet/generate` requests a bilingual worksheet from Groq and checks the returned JSON structure.
- `GET /health` reports backend liveness after database initialization.

## Technology stack

| Area | Verified technologies |
|---|---|
| API runtime | Node.js `>=22`, Express `^4.19.2`, CORS `^2.8.5`, and dotenv `^16.4.5`. |
| HTTP and uploads | Axios `^1.7.2`, Multer `^2.5.0`, and form-data `^4.0.0` for calls to the external speech service. |
| Persistence and cache | PostgreSQL via `pg` `^8.12.0`; Redis via `ioredis` `^5.4.1` for best-effort caching. |
| Worksheet generation | Groq SDK `^0.5.0` calling `llama-3.3-70b-versatile`. |
| Frontend package metadata only | React `^19.2.8` and Create React App (`react-scripts` `5.0.1`) are declared, but there is no frontend source or runnable UI. |

Dependency versions are the ranges declared in the package manifests. The frontend row describes package metadata, not implemented application functionality.

## Repository map

| Path | Purpose |
|---|---|
| `backend/server.js` | Configures Express, Redis and PostgreSQL clients, initializes database tables, mounts routes, and starts the server. |
| `backend/routes/translate.js` | Implements text translation, OCR and voice proxy routes, Redis caching, and unresolved-term logging/listing. |
| `backend/routes/worksheet.js` | Validates worksheet requests and calls Groq to generate the worksheet response. |
| `backend/test/routes.test.js` | Route tests using stubbed upstream HTTP and fake Redis/PostgreSQL adapters. |
| `backend/.env.example` | Placeholder environment-variable values for local setup. |
| `backend/package.json` | Backend scripts, runtime requirement, and dependency declarations. |
| `frontend/package.json` | Frontend dependency and script metadata; the application source files are not present. |
| `frontend/README.md` | Explains the current frontend status and points to the API documentation. |

## Architecture

```mermaid
flowchart TD
  Client["Client (not included)"] --> API["Express API<br/>backend/"]
  API --> Text["POST /api/translate/text"]
  API --> OCR["POST /api/translate/ocr"]
  API --> Voice["POST /api/translate/voice"]
  Text --> Redis[("Redis cache<br/>best-effort, 24-hour TTL")]
  Voice --> Redis
  Text --> Speech["External speech service<br/>/translate"]
  OCR --> SpeechOCR["External speech service<br/>/ocr"]
  Voice --> SpeechVoice["External speech service<br/>/pipeline/voice"]
  Text -. "confidence below 0.7" .-> Postgres[("PostgreSQL<br/>unresolved_terms")]
  Voice -. "confidence below 0.7" .-> Postgres
  API --> Worksheet["POST /api/worksheet/generate"]
  Worksheet --> Groq["Groq API<br/>llama-3.3-70b-versatile"]
  API --> Health["GET /health"]
```

The diagram shows only the API behavior implemented here. Text translation and voice requests use Redis as a best-effort cache; OCR requests are forwarded without caching. Text and voice responses with a supplied confidence below `0.7` are logged to PostgreSQL. The speech service is a separate process and must implement the `/translate`, `/ocr`, and `/pipeline/voice` endpoints expected by this proxy. The repository does not include that service or its internal model pipeline. PostgreSQL is required for backend startup and unresolved-term persistence. Worksheet generation calls Groq directly.

### Model inventory

| Model | Role | Status in this repository |
|---|---|---|
| `llama-3.3-70b-versatile` (Groq) | Generates bilingual worksheets | Called by `backend/routes/worksheet.js`; requires `GROQ_API_KEY`. |
| IndicTrans2 | Machine translation mentioned in the SIH proposal | Proposed in the deck; no model implementation or configuration is included here. |
| VITS | Speech synthesis mentioned in the SIH proposal | Proposed in the deck; no model implementation or configuration is included here. |

These are the model names identifiable from the backend and proposal, not three models integrated by this repository. The deck describes ASR, MT, OCR, and TTS capabilities, but does not name a third speech model. Its internal speech pipeline and model choices are unspecified here; no stage order is inferred.

### SIH proposal deck

The [SIH LangBridge presentation](SIH_Langbridge.pptx) is included in the repository as project context. Slide 2's unrelated tunnel-booster-fan heading has been corrected in this repository copy to **“VaaniSetu: Offline Teaching Assistant”**; the rest of the supplied deck is preserved. The presentation describes a proposed product direction, not a feature-complete implementation.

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

## Proposed direction

The SIH deck proposes an offline-first classroom assistant for Hindi-speaking teachers working with Santali, Ho, and Mundari; ideas include a PWA, locally hosted speech/translation capabilities, OCR-based bilingual learning materials, and a classroom glossary/data flywheel. These remain proposal concepts: this repository currently provides an API prototype, not an offline client or self-hosted ASR/MT/OCR/TTS implementation. No performance, offline-operation, or data-privacy claims from the proposal are established by this codebase.
