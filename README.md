# Sweety API

A backend snapshot of Sweety. It includes the PostgreSQL schema, bcrypt login, per-user glucose readings, calendar reports, and synthetic demo data. This import does not include the React frontend.

## Run locally

Use Node.js 24 and a local PostgreSQL database. Copy `.env.example` to `.env` and set `DATABASE_URL` to your own local database.

```bash
npm ci
npm run db:migrate
DEMO_PASSWORD=local-sweety-demo-84 npm run db:seed
npm start
```

The default port is 3001. Sign in as `demo@example.test` with the password passed to the seed command. Set `Content-Type: application/json` and `X-Sweety-Request: 1` for write requests. Keep the session cookie for calls to `/api/readings` and `/api/reports`.

Use fictional data only. This is not a medical product.
