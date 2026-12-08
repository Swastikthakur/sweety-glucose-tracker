# Sweety

A personal glucose journal with up to four readings per day and daily, month-to-date, and previous-month reports. It uses React, Express, and PostgreSQL.

## Run with Docker Compose

With Docker and the Compose plugin installed, run:

```bash
docker compose up --build
```

Open http://127.0.0.1:3001 when the app is ready. PostgreSQL stays inside the Compose network and its data survives `docker compose down`. If port 3001 is in use, run `SWEETY_PORT=3002 docker compose up --build` and open http://127.0.0.1:3002.

## Try the app

Choose **Create an account** to start your own private journal. Or seed two fictional accounts in a fresh local database:

```bash
docker compose exec -e DEMO_PASSWORD=local-sweety-demo-84 app node setup.js seed --doctor-demo
```

| Sign-in email | What to try |
| --- | --- |
| `demo@example.test` | Add and edit readings. Open the monthly chart and Day Replay. |
| `doctor@example.test` | Select Demo User and open their read-only reports. |

Use the password from the seed command for either demo account. Public signup only creates patient accounts.

The database password is for local Compose use. The app generates a fresh signing secret at each startup. Set your own random `JWT_SECRET` to keep sessions across restarts.

## Run locally

Use Node.js 24 and a local PostgreSQL database. Copy `.env.example` to `.env` and set `DATABASE_URL` to your own database. Generate a signing secret with `openssl rand -hex 32` and set it as `JWT_SECRET` in `.env`. Keep this secret out of Git.

```bash
npm ci
npm run db:migrate
DEMO_PASSWORD=local-sweety-demo-84 npm run db:seed -- --doctor-demo
npm run build
npm start
```

Open http://127.0.0.1:3001 and sign in as `demo@example.test` with the password passed to the seed command, or create an account. The seed is optional.

For frontend development, keep the API running on port 3001 and run `npm run client` in a second terminal. Open http://localhost:5173.

Sessions expire after 12 hours and are revoked on sign-out. If you were signed in before the JWT update, sign in again. Set `COOKIE_SECURE=true` when serving over HTTPS.

Reading history shows 20 entries per page, newest dates first. The authenticated endpoint is `GET /api/readings?page=1&limit=20`. The maximum limit is 100; add `date=YYYY-MM-DD` to filter by day.

The trend chart shows individual readings from the first day of the selected month through the selected date. The tooltip shows the reading date, time slot, and value in mg/dL. Select a chart point or use the Day Replay date picker to highlight a day and review its four time slots. Missing readings are shown as “Not logged.” The cards respect reduced-motion preferences.

Loading indicators appear while Sweety waits for a response. Unknown page links show a 404 and a link back home. The chart, reports, and forms resize to fit phones, tablets, and desktops. Motion respects your system settings.

Use fictional data only. This is not a medical product.

## Run tests

Run `npm test` for calendar and validation unit tests and the React reading form tests. No database is needed for those tests.

Run the API integration tests against a dedicated PostgreSQL test database. The test role needs permission to create a schema in that database. The tests create and drop only their own randomly named schema and use fictional accounts.

```bash
TEST_DATABASE_URL=postgres://user:password@localhost:5432/sweety_test npm run test:integration
```

## Reports and reminders

- Compose starts Redis. For local Node setup, leave `REDIS_URL` blank to use PostgreSQL only.
- Redis stores reports for up to two minutes. Every reading change immediately makes the old cache key unusable. Reports still work if Redis is down.
- At 12:05 a.m. in `APP_TIME_ZONE`, BullMQ checks the previous day. It writes one local log entry for each patient with fewer than four readings. No emails or texts are sent. Set `ENABLE_REMINDERS=false` to turn this off.
- For the extra Redis/BullMQ test, set `TEST_REDIS_URL` to a **separate, disposable** Redis before running the integration suite. The test runs a fast schedule.

## Notes

- Reports use the app's configured time zone and show values in mg/dL.
- The seed is only for local review. Do not enter real health data.
- Next steps: add patient consent, track doctor access in an audit log, and add a way to manage assignments.
- Reminder jobs do not backfill missed nights when the app is offline.

## Screenshots

| Patient journal | Doctor reports |
| --- | --- |
| ![Patient journal with sample glucose readings](preview-journal.png) | ![Doctor view with read-only reports for an assigned patient](preview-doctor.png) |
