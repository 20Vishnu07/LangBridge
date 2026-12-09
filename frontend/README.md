# Frontend status

The `frontend/` directory is not a runnable application yet. It contains Create React App package metadata, but the required `src/` and `public/` application files are absent, so `npm start` and `npm run build` cannot currently work.

The available app is the API in `backend/`. A future client can use the routes documented in the root [README](../README.md). Keep server-only credentials such as `GROQ_API_KEY` out of browser code and `REACT_APP_*` variables.
