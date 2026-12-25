FROM node:22-bookworm-slim AS build
WORKDIR /app
ARG NEXT_PUBLIC_QUIZ_HUB_BASE_PATH
ENV NEXT_PUBLIC_QUIZ_HUB_BASE_PATH=$NEXT_PUBLIC_QUIZ_HUB_BASE_PATH \
    NEXT_TELEMETRY_DISABLED=1
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 HOSTNAME=0.0.0.0 QUIZ_HUB_DB_PATH=/app/data/quiz-hub.sqlite
RUN mkdir -p /app/data && chown node:node /app/data
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/workers ./workers
USER node
EXPOSE 3000
CMD ["node", "server.js"]
