FROM node:22-bookworm-slim AS base
WORKDIR /app

# Native build deps for better-sqlite3 & sharp
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ sqlite3 \
    && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund && npm rebuild better-sqlite3 sharp

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

RUN apt-get update && apt-get install -y --no-install-recommends sqlite3 rsync \
    && rm -rf /var/lib/apt/lists/*

COPY --from=builder /app/public ./public
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static

RUN mkdir -p /app/data/uploads/meals /app/data/uploads/scales /app/data/backups

EXPOSE 3000
CMD ["node", "server.js"]
