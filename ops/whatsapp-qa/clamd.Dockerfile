# Isolated CI-only engine test. No application build, credentials, or networked scan.
FROM node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends clamav-daemon \
    && rm -rf /var/lib/apt/lists/* && install -d -o node -g node -m 0700 /run/clamav
WORKDIR /qa
COPY backend/services/metaAssets.js backend/services/metaMediaScan.js ./
COPY ops/whatsapp-qa/clamd.test.cjs ./
USER node
ENTRYPOINT ["node", "--test", "--test-reporter=tap", "clamd.test.cjs"]
