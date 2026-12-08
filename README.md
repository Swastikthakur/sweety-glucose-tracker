# Sweety

A blood glucose journal and reporting app built with React, Express and PostgreSQL.

## Run with Docker

```sh
docker compose up -d --build --wait
docker compose exec -e DEMO_PASSWORD=local-sweety-demo-84 app node setup.js seed --doctor-demo
```

Open http://127.0.0.1:3001. Sign in as `demo@example.test` for the patient view or `doctor@example.test` for read-only reports. Both use the demo password above. Run the seed once on a fresh database. Regular signup creates a patient account.

## Run locally

Install Node.js 24 and PostgreSQL. Create an empty database. Copy [`.env.example`](.env.example) to `.env`, set `DATABASE_URL`, and set `JWT_SECRET` to the output of `openssl rand -hex 32`.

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
- Set `TEST_DATABASE_URL` to a separate PostgreSQL test database, then run `npm run test:integration`.

## Demo

https://github.com/user-attachments/assets/46e5e311-c82d-4516-bd2c-9c8421633ff2

[Download the 2-minute walkthrough (MP4)](https://raw.githubusercontent.com/Swastikthakur/sweety-glucose-tracker/main/sweety-demo.mp4) if the player does not load.

## Screenshots

The screenshots show the app running in Chromium with fictional demo data.

| Patient journal | Doctor reports |
| --- | --- |
| ![Patient journal with readings and reports](sweety-patient.png) | ![Read-only reports for the assigned demo patient](sweety-doctor.png) |

| Monthly chart and Day Replay | Duplicate reading validation |
| --- | --- |
| ![Monthly glucose chart and Day Replay](sweety-trend.png) | ![Validation message for a duplicate reading](sweety-validation.png) |

## Notes

- Report dates use `APP_TIME_ZONE`. Monthly reports cover the previous calendar month.
- The doctor view rechecks access on focus and every 15 seconds while open.
- Demo data is fictional. Before using real data, I would add patient consent and audit logs for doctor access.
