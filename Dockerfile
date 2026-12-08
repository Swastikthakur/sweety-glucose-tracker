FROM node:24-bookworm-slim AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY index.html src.jsx ui.jsx DoctorDesk.jsx GlucoseTrend.jsx domain.js style.css vite.config.js ./
RUN npm run build

FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY --chown=node:node app.js domain.js runtime.js main.js setup.js schema.sql docker-start.sh ./
COPY --from=build --chown=node:node /app/dist ./dist

RUN install -d -m 0700 -o node -g node /var/lib/sweety/key-store

USER node
EXPOSE 3001
CMD ["sh", "/app/docker-start.sh"]
