# Legacy API MCP

> **🚧 Work in progress — not production-ready yet.**
> This project is still under active development. APIs, the manifest schema and the admin panel may change without notice. **A beta release is coming soon.**

Bridge that exposes endpoints of a legacy API as *tools* of an MCP server (Streamable HTTP, stateless), with a configurable authentication layer in front of it. Study / technical-validation project — the name is purely descriptive, with no branding intent. Technical slug: `legacy-api-mcp`.

1 instance = 1 IdP + 1 legacy API. Scaling to another customer means bringing up a whole separate `docker-compose`, not multi-tenancy inside the same process.

## Responsibility of `forward` mode (read before using)

When `api.auth.type` is `"forward"`, the bridge **passes the `Authorization` header received from the MCP client straight through to the legacy API, without decoding, validating or altering anything**. All responsibility for validating identity and enforcing per-user scope belongs to the legacy API, not to this bridge. This is a deliberate architectural decision, not an omission: the bridge keeps no session state and does not interpret claims — it only carries the header forward.

## Architecture

- **Layer 1 (MCP client → bridge):** `idp.type` in the manifest selects one of 5 strategies (`oidc`, `none`, `static_token`, `jwt_external`, `basic`), all implementing `AuthStrategy.authenticate(req)`. Resolved by `src/auth/factory.ts`.
- **Layer 2 (bridge → legacy API):** `api.auth.type` (`bearer`/`basic`/`none`/`forward`) either injects a service credential (via `secret_ref`, an env var name) or forwards the original header (`forward`). Never both at the same time.
- **Boot rule:** `api.auth.type: "forward"` combined with `idp.type: "none"` fails manifest validation — there is no header to forward.
- **Manifest (`config/api.json`):** the single source of state for the system, validated in full with Zod at boot. A validation failure brings `docker compose up` down.
- **`/mcp`:** stateless — a fresh `McpServer` is built from the current manifest on every request, so changes made in `/admin` show up in the next `tools/list` without restarting the process.
- **`/admin`:** Pug+HTMX panel (no SPA, no frontend build), protected by HTTP Basic Auth with a single password (`ADMIN_PASSWORD`) — a mechanism **independent** of the `idp.type` configured for MCP clients. It covers creating, listing and removing `endpoints[]` (no in-place editing) plus a connection test; `idp`/`api` are edited directly in the JSON.

## Running it

```bash
cp .env.example .env
# edit .env: ADMIN_PASSWORD and whatever secrets your idp.type/api.auth.type require
docker compose up --build
```

`/admin` sits behind the Caddy instance configured in `Caddyfile` — replace the example domain before going to production.

## Environment variables

| Variable | Required when | Description |
|---|---|---|
| `ADMIN_PASSWORD` | always | Single password for the `/admin` panel. |
| `ALLOW_INSECURE` | `idp.type: "none"` | Must be `"true"` for boot to accept `idp.type: "none"`. |
| `STATIC_API_TOKEN` (name is free, referenced via `token_ref`) | `idp.type: "static_token"` | Fixed bearer token expected from MCP clients. |
| `JWT_EXTERNAL_PUBLIC_KEY` (name is free, via `public_key_ref`) | `idp.type: "jwt_external"` without `jwks_url` | Public key (PEM SPKI or JWK JSON) used to verify the JWT. |
| `LEGACY_API_TOKEN` (name is free, via `secret_ref`) | `api.auth.type: "bearer"` | Service token sent to the legacy API. |
| `LEGACY_API_PASSWORD` (name is free, via `secret_ref`) | `api.auth.type: "basic"` | Service password sent to the legacy API. |
| `PORT` | no | Bridge HTTP port (defaults to 3000). |
| `CONFIG_PATH` | no | Manifest path (defaults to `./config/api.json`). |

## Out of scope (deliberate decision, not an oversight)

External database, HashiCorp Vault / dedicated secret manager, identity broker (Dex/Keycloak), React/Angular/Vue/frontend bundler, multi-tenancy in the same process, Kubernetes, `jwt_local` (bridge issuing its own tokens) and mTLS.
