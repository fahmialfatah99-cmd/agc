# ---- Stage 1: build client ----
FROM node:22-alpine AS client-build
WORKDIR /app/client
COPY client/package.json client/package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY client/ ./
RUN npm run build

# ---- Stage 2: build server ----
FROM node:22-alpine AS server-build
WORKDIR /app/server
COPY server/package.json server/package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY server/ ./
# Generate the Prisma client against the committed schema.
RUN ./node_modules/.bin/prisma generate
RUN npm run build

# ---- Stage 3: runtime ----
FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

# Python is bundled so the process-mode sandbox can execute Python out of the box.
# su-exec lets the entrypoint chown the data volume once, then drop to `node`.
RUN apk add --no-cache python3 py3-pip tini su-exec

COPY --from=server-build /app/server/package.json ./server/package.json
COPY --from=server-build /app/server/node_modules ./server/node_modules
COPY --from=server-build /app/server/dist ./server/dist
COPY --from=server-build /app/server/prisma ./server/prisma
COPY --from=client-build /app/client/dist ./client/dist

RUN mkdir -p /app/data && chown -R node:node /app

WORKDIR /app/server
EXPOSE 4000
VOLUME ["/app/data"]

ENTRYPOINT ["/sbin/tini", "--"]
# Start as root ONLY to fix ownership of the persistent volume (it may have been
# created by an older root-based image), then immediately drop to the
# unprivileged `node` user for the server AND every sandboxed child process.
CMD ["sh", "-c", "\
  if [ \"$(id -u)\" = \"0\" ]; then \
    chown -R node:node /app/data; \
    exec su-exec node sh -c 'cd /app/server && ./node_modules/.bin/prisma migrate deploy && exec node dist/index.js'; \
  else \
    cd /app/server && ./node_modules/.bin/prisma migrate deploy && exec node dist/index.js; \
  fi"]
