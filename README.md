# Sweety

A blood glucose journal and reporting app built with React, Express and PostgreSQL.

## Run with Docker

```sh
docker compose up -d --build --wait
docker compose exec -e DEMO_PASSWORD=local-sweety-demo-84 app node setup.js seed --doctor-demo
```

Open http://127.0.0.1:3001. Sign in as `demo@example.test` for the patient view or `doctor@example.test` for read-only reports. Both use the demo password above. Run the seed once on a fresh database.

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

## Screenshots

[Patient journal](preview-journal.png) · [Doctor reports](preview-doctor.png)

## Notes

- Report dates use `APP_TIME_ZONE`. Monthly reports cover the previous calendar month.
- The doctor view rechecks access on focus and every 15 seconds while open.
- Demo data is fictional. Before using real data, I would add patient consent and audit logs for doctor access.
