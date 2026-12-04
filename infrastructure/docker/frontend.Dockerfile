# Next.js web app. Build from the repository root:
#   docker build -f infrastructure/docker/frontend.Dockerfile \
#     --build-arg API_PROXY_URL=http://gateway:8080/api/v1 -t myr-crm-web .
FROM node:24-alpine
# The /api/v1 rewrite target is baked into the Next.js build.
ARG API_PROXY_URL=http://gateway:8080/api/v1
WORKDIR /repo

COPY package.json package-lock.json ./
COPY frontend/package.json frontend/package.json
COPY server/gateway/package.json server/gateway/package.json
COPY server/services/core-api/package.json server/services/core-api/package.json
COPY server/services/notification-service/package.json server/services/notification-service/package.json
RUN npm ci --include=dev --workspace @myr-crm/web

COPY frontend frontend
ENV API_PROXY_URL=${API_PROXY_URL}
RUN npm run build --workspace @myr-crm/web

ENV NODE_ENV=production
WORKDIR /repo/frontend
USER node
EXPOSE 3000
CMD ["npx", "next", "start", "--hostname", "0.0.0.0"]
