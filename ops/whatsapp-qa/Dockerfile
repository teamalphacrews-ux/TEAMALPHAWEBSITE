# Build from the repository root with -f ops/whatsapp-qa/Dockerfile.
# No build arguments, secret mounts, application startup or external database.
# Pinned from the successful isolated run 52475246931. Refresh with the replica and callback tests.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS dependencies
WORKDIR /deps
COPY backend/package.json backend/package-lock.json ./
# Narrow the temporary manifest to the test runtime. npm ci still checks the
# original lockfile. Mongoose supplies sift, also used by the fixture.
RUN node -e 'const {name, version, dependencies} = require("./package.json"); \
    const {express, jsonwebtoken, mongoose} = dependencies; \
    require("node:fs").writeFileSync("package.json", JSON.stringify({name, version, private: true, dependencies: {express, jsonwebtoken, mongoose}}))' \
    && npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
    && node -e 'for (const m of ["express", "jsonwebtoken", "mongoose", "sift"]) require.resolve(m)'

FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202 AS private-inbox
WORKDIR /ui
COPY frontend/package.json frontend/package-lock.json ./
RUN node -e 'const {name, version, dependencies} = require("./package.json"); \
    const esbuild = require("./package-lock.json").packages["node_modules/esbuild"].version; \
    const deps = {react: dependencies.react, "react-dom": dependencies["react-dom"], "lucide-react": dependencies["lucide-react"], esbuild}; \
    require("node:fs").writeFileSync("package.json", JSON.stringify({name, version, private: true, dependencies: deps}))' \
    && npm ci --ignore-scripts --no-audit --no-fund
COPY frontend/src/ ./src/
COPY frontend/test/ ./test/
RUN node test/build-meta-live.cjs && test -s .vite/connect/metaLiveInbox.cjs

# The Render builder cannot expose the CPU topology required by MongoDB
# 8's allocator. The isolated GitHub host still exercises 8.0 separately.
FROM mongo:7.0.50-jammy@sha256:6906055e7ba07510fd90079afd6e7e77b353e8dc0b8a5d13954a9eae1a71a8b9 AS mongo

# Use MongoDB's Ubuntu base without inheriting its entrypoint, volumes or ports.
FROM ubuntu:22.04@sha256:f8094bc50f643efc04935a4bc01e4050c7e117cfaefc6653c8215aa876f7762f
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates libatomic1 libcurl4 liblzma5 libssl3 libstdc++6 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=dependencies /usr/local/bin/node /usr/local/bin/node
COPY --from=mongo /usr/bin/mongod /usr/bin/mongod
WORKDIR /app
COPY --from=dependencies /deps/node_modules ./backend/node_modules/
COPY --chmod=0755 connect-replica-check connect-meta-check ./
COPY backend/scripts/metaDashboardSample.cjs backend/scripts/metaDirectCheck.cjs backend/scripts/whatsappQaHost.cjs backend/scripts/connectRequest.js ./backend/scripts/
COPY backend/routes/metaBusiness.js ./backend/routes/
COPY backend/middleware/auth.js backend/middleware/requireAdmin.js ./backend/middleware/
# The adjacent Dockerfile.dockerignore lists the allowed modules in these folders.
COPY backend/models/*.js ./backend/models/
COPY backend/saas/*.js ./backend/saas/
COPY backend/services/*.js ./backend/services/
COPY backend/utils/*.js ./backend/utils/
COPY backend/tests/*.js ./backend/tests/
COPY --from=private-inbox /ui/node_modules/react ./frontend/node_modules/react/
COPY --from=private-inbox /ui/node_modules/react-dom ./frontend/node_modules/react-dom/
COPY --from=private-inbox /ui/node_modules/scheduler ./frontend/node_modules/scheduler/
COPY --from=private-inbox /ui/.vite/connect/metaLiveInbox.cjs ./frontend/.vite/connect/
COPY frontend/package.json ./frontend/
COPY frontend/src/utils/metaCommercial.js frontend/src/utils/metaInbox.js ./frontend/src/utils/

# Group 1000 can read Render's runtime secret file. All code stays root-owned.
USER 1000:1000
ENV HOME=/tmp
RUN node --check backend/scripts/whatsappQaHost.cjs \
    && node --check backend/scripts/metaDirectCheck.cjs \
    && node -e 'require("./backend/tests/metaRoundTrip"); require("./backend/tests/metaWorkflowHarness")' \
    && mongod --version | grep -Fx 'db version v7.0.50'
EXPOSE 10000
ENTRYPOINT ["/usr/local/bin/node", "backend/scripts/whatsappQaHost.cjs"]
