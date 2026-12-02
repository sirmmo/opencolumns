# The OpenColumns relay for a game. Built from a folder that holds the engine as `opencolumns/`
# (this repository, or a game's vendor copy) and the game folder as `game/`:
#   docker build -f opencolumns/relay/Dockerfile -t mygame-relay .
# A game can also use this file from its own repository by copying it (Column Inches does: see
# its relay/Dockerfile, which builds from the repository root with vendor/opencolumns).
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app/relay
COPY opencolumns/relay/package.json opencolumns/relay/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY opencolumns/src/ /app/src/
COPY opencolumns/relay/server.mjs ./
COPY game/ /app/game/
# The answer cache and the story store live in /data (a volume), written as the node user.
RUN mkdir -p /data/cache /data/store && chown -R node:node /data
USER node
ENV PORT=8080 CACHE_DIR=/data/cache STORE_DIR=/data/store GAME_DIR=/app/game
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8080/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "server.mjs"]
