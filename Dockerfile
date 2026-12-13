FROM node:24.22.3-bookworm-slim AS build
WORKDIR /app
RUN corepack enable && corepack prepare pnpm@11.26.0 --activate
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=hikari-journal-pnpm,target=/root/.local/share/pnpm/store \
    pnpm --config.fetchTimeout=900000 install --frozen-lockfile
COPY . .
ARG HIKARI_BUILD_REVISION=unknown
ENV HIKARI_BUILD_REVISION=$HIKARI_BUILD_REVISION
RUN pnpm build

FROM node:24.22.3-bookworm-slim AS runtime
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates && rm -rf /var/lib/apt/lists/*
# Fixed native CLI used by the tool-free model supervisor, independently of the
# application dependency lock. The package wrapper is not the runtime executable.
ARG HIKARI_INSTALL_CODEX=1
RUN if [ "$HIKARI_INSTALL_CODEX" = 1 ]; then \
      npm install --global "@openai/codex@0.165.0-linux-$(node -p process.arch)" && \
      native_binary_path=$(find /usr/local/lib/node_modules/@openai -type f -path '*/vendor/*/bin/codex' | head -n 1) && \
      test -n "$native_binary_path" && ln -s "$native_binary_path" /usr/local/bin/hikari-codex && \
      test "$(/usr/local/bin/hikari-codex --version)" = "codex-cli 0.165.0"; \
    else test "$HIKARI_INSTALL_CODEX" = 0; fi
COPY --from=build --chown=node:node /app /app
ARG HIKARI_BUILD_REVISION=unknown
ENV HIKARI_BUILD_REVISION=$HIKARI_BUILD_REVISION
ENV NODE_ENV=production HIKARI_CODEX_PYTHON=/usr/bin/python3 HIKARI_CODEX_SUPERVISOR_PATH=/app/src/server/journal/model/supervisor.py HIKARI_JOURNAL_SOCKET=/data/journal/wake.sock
RUN mkdir -p /data/journal /data/codex-auth && chown -R node:node /data && chmod 700 /data/journal /data/codex-auth
# PID1 initializes a fresh mounted volume, then permanently drops to uid/gid 1000.
USER root
EXPOSE 3000
STOPSIGNAL SIGTERM
CMD ["python3", "scripts/journal-worker-supervisor.py"]
