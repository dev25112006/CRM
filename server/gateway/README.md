# API gateway

A small dependency-free reverse proxy in front of the backend services.

- Routes `/api/v1/notifications*` to the notification service and everything
  else (including `/internal/v1/*`) to the core API. Add a route in
  [`src/main.ts`](src/main.ts) when another service is extracted.
- Assigns or validates `X-Request-Id`, appends the connecting address to
  `X-Forwarded-For`, strips hop-by-hop headers, streams request and response
  bodies untouched (including multiple `Set-Cookie` headers and raw webhook
  bodies), and times out stalled upstreams (`504 gateway_timeout`;
  `502 bad_gateway` when unreachable).
- Rejects non origin-form request targets (`//host/...`).
- `GET /health` liveness; `GET /health/ready` aggregates upstream readiness.
- Logs one JSON line per proxied request; shuts down gracefully.

| Variable | Default |
| --- | --- |
| `GATEWAY_PORT` / `GATEWAY_HOST` | `8080` / `127.0.0.1` (`0.0.0.0` in production) |
| `CORE_API_ORIGIN` | `http://127.0.0.1:${API_PORT or 4000}` |
| `NOTIFICATION_SERVICE_ORIGIN` | `http://127.0.0.1:${NOTIFICATION_SERVICE_PORT or 4100}` |
| `GATEWAY_UPSTREAM_TIMEOUT_MS` | `30000` |

The gateway adds one trusted proxy hop: set the core API's `TRUST_PROXY_HOPS`
to its previous value + 1.

```sh
npm run gateway:dev
npm run test --workspace @myr-crm/gateway
```
