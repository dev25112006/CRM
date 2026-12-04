# Shared image definition for the Node services (core-api, gateway, notification-service).
# Build from the repository root so the workspace lockfile is available:
#   docker build -f infrastructure/docker/service.Dockerfile \
#     --build-arg WORKSPACE=@myr-crm/gateway --build-arg SERVICE_DIR=server/gateway -t myr-crm-gateway .
FROM node:24-alpine
ARG WORKSPACE
ARG SERVICE_DIR
WORKDIR /repo

COPY package.json package-lock.json ./
COPY frontend/package.json frontend/package.json
COPY server/gateway/package.json server/gateway/package.json
COPY server/services/core-api/package.json server/services/core-api/package.json
COPY server/services/notification-service/package.json server/services/notification-service/package.json
RUN npm ci --include=dev --workspace "${WORKSPACE}"

COPY ${SERVICE_DIR} ${SERVICE_DIR}
# Prisma needs a syntactically valid URL to generate the client; it never connects here.
RUN if [ -f "${SERVICE_DIR}/prisma/schema.prisma" ]; then \
      DATABASE_URL=postgresql://build:build@localhost:5432/build npm run db:generate --workspace "${WORKSPACE}"; \
    fi \
 && npm run build --workspace "${WORKSPACE}"

ENV NODE_ENV=production
WORKDIR /repo/${SERVICE_DIR}
USER node
CMD ["node", "dist/src/main.js"]
