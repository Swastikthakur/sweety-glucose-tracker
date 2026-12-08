# Sweety

A blood glucose journal and reporting app built with React, Express and PostgreSQL.

## Run with Docker

```sh
docker compose up -d --build --wait
docker compose exec -e DEMO_PASSWORD=local-sweety-demo-84 app node setup.js seed --doctor-demo
```

Open http://127.0.0.1:3001. Sign in as `demo@example.test` for the patient view or `doctor@example.test` for read-only reports. Both use the demo password above. Run the seed once on a fresh database. Regular signup creates a patient account.

Docker keeps its generated signing key in a private volume, so sessions survive restarts. Removing that volume or changing `JWT_SECRET` invalidates existing sessions.

## Run locally

Install Node.js 24 and PostgreSQL. From a local PostgreSQL admin account, create a role and database:

```sh
createuser --pwprompt sweety
createdb --owner=sweety sweety
cp .env.example .env
```

Set `DATABASE_URL` in `.env` to `postgres://sweety:<password>@127.0.0.1:5432/sweety`. URL-encode special characters in the password. Set `JWT_SECRET` to the output of `openssl rand -hex 32`.

```sh
npm ci
npm run db:migrate
DEMO_PASSWORD=local-sweety-demo-84 npm run db:seed -- --doctor-demo
npm run build
npm start
```

Open http://127.0.0.1:3001. To run the frontend separately, leave the API running and run `npm run client` in another terminal. Open http://localhost:5173.

## Tests

- `npm test`: unit and React form tests.
- Run `createdb --owner=sweety sweety_test`. Set `TEST_DATABASE_URL` to that separate database, then run `npm run test:integration`.
- Set `TEST_REDIS_URL` to a disposable Redis instance to include the cache and reminder worker test.

## Demo

https://github.com/user-attachments/assets/46e5e311-c82d-4516-bd2c-9c8421633ff2

[Download the 2-minute walkthrough (MP4)](https://raw.githubusercontent.com/Swastikthakur/sweety-glucose-tracker/main/sweety-demo.mp4) if the player does not load.

## Screenshots

The screenshots show the app running in Chromium with fictional demo data.

| Patient journal | Doctor reports |
| --- | --- |
| ![Patient journal with readings and reports](sweety-patient.png) | ![Read-only reports for the assigned demo patient](sweety-doctor.png) |

| Monthly chart and Day Replay | Full-day reading limit |
| --- | --- |
| ![Monthly glucose chart and Day Replay](sweety-trend.png) | ![Neutral status note when all four reading slots are logged](sweety-validation.png) |

## Notes

- Report dates use `APP_TIME_ZONE`. The monthly report covers the previous calendar month.
- The database allows one reading per user, date, and slot. Four fixed slots limit each day to four readings.
- Signup creates patient accounts only. `--doctor-demo` seeds a read-only doctor, one assigned patient, and extra fictional readings across both months.
- Changing a reading advances that patient's report version. New requests use the new cache key; old Redis entries are no longer read and expire after 120 seconds.
- The login limiter is per process. Behind a reverse proxy, set `TRUSTED_PROXIES` to the proxy IPs or CIDRs and configure the public proxy to replace untrusted `X-Forwarded-For` headers. Leave it blank without a proxy. For multiple instances, use a shared limiter before production.
- Before using real patient data, I would add a workflow for patient consent and an audit log of doctor access.
