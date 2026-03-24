FROM node:22-slim AS base

# Install pnpm
RUN corepack enable && corepack prepare pnpm@latest --activate

# Install build tools for better-sqlite3 native addon
RUN apt-get update && apt-get install -y python3 make g++ && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install dependencies
COPY package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

# Copy source
COPY src/ src/
COPY tsconfig.json ./
COPY .env.example .env.example

# Create data directory and default .env if not mounted
RUN mkdir -p /app/data

# Setup endpoint writes to this path
ENV ENV_FILE_PATH=/app/data/.env

EXPOSE 3939

CMD ["node", "--import", "tsx", "src/api.ts"]
