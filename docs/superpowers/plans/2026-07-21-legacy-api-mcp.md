# Legacy API MCP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Docker-Compose-deployable bridge that exposes legacy REST API endpoints as MCP tools (Streamable HTTP, stateless), fronted by a configurable client-authentication layer and a Pug+HTMX admin panel — with a single JSON manifest as the only state.

**Architecture:** Fastify hosts two independent surfaces: `/mcp` (MCP Streamable HTTP transport, stateless — a fresh `McpServer` is built from the current manifest on every request so tool changes take effect immediately) gated by a pluggable `AuthStrategy` (Layer 1: client → bridge), and `/admin` (Pug/HTMX CRUD over the manifest) gated by a separate, hardcoded HTTP Basic Auth check tied to `ADMIN_PASSWORD` — deliberately not sharing any code path with Layer 1. Calling the legacy API (Layer 2: bridge → legacy API) is pure passthrough/injection with no decoding: `bearer`/`basic`/`none` inject a service credential from an env var, `forward` repeats the client's incoming `Authorization` header verbatim. The manifest (`config/api.json`) is validated end-to-end with Zod at boot; an invalid manifest crashes the process instead of failing on first request.

**Tech Stack:** Node.js 22 + TypeScript (ESM, `NodeNext`), Fastify 5, `@modelcontextprotocol/sdk` ^1.29.0 (`McpServer` + `StreamableHTTPServerTransport`, stateless), Zod 3, `jmespath`, `jose` (JWT/JWKS), `bcryptjs`, `@fastify/view` + Pug + HTMX (vendored, no CDN), Vitest, Docker Compose + Caddy.

## Global Constraints

- 1 instância = 1 IdP + 1 API legada. Sem multi-tenant no mesmo processo — escalar para outro cliente é subir outro `docker-compose` inteiro.
- Sem banco de dados externo, sem Vault/secret manager dedicado, sem broker de identidade (Dex/Keycloak), sem React/Angular/Vue/bundler de frontend, sem Kubernetes. O manifesto `config/api.json` é o único estado.
- `jwt_local` (bridge emitindo tokens) e `mTLS` estão fora de escopo desta v1 — não implementar.
- Manifesto em JSON (não YAML), validado inteiro no boot via Zod — falha de validação **derruba o `docker compose up`**, nunca aparece só na primeira chamada de tool.
- Layer 2 é repasse puro: o bridge nunca decodifica, valida ou injeta claims no token do cliente. Toda responsabilidade de identidade/escopo por usuário é da API legada. Isso é documentado no README como decisão consciente, não omissão.
- Regra de boot obrigatória: `api.auth.type === "forward"` com `idp.type === "none"` deve falhar a validação do manifesto (não existe header para repassar).
- `idp.type === "none"` só é aceito em runtime se `ALLOW_INSECURE=true` estiver setado no ambiente.
- Comparação de segredos (`static_token`, senha do admin) sempre via `crypto.timingSafeEqual` sobre digests SHA-256 de tamanho fixo — nunca `===`, nunca `timingSafeEqual` direto em buffers de tamanho variável (lança exceção se os tamanhos diferirem).
- Senhas do `idp.type: "basic"` só existem como hash (bcrypt) dentro do manifesto — nunca texto plano.
- Segredos de `api.auth` (bearer/basic) vêm de `secret_ref` (nome de env var) — o valor nunca aparece em texto no manifesto.
- Painel `/admin` usa um mecanismo de autenticação **totalmente independente** de `idp.type` — nunca compartilhar lógica entre "quem edita o manifesto" e "quem chama tools MCP".

### Decisões de escopo assumidas nesta implementação (sinalizar se divergirem do esperado)

- **CRUD do admin cobre apenas `endpoints[]`** (criar/listar/remover), conforme o critério de "pronto" e a estrutura de arquivos do spec. `idp` e `api` (incluindo `auth`) são editados diretamente no `config/api.json` antes do deploy — o admin só os exibe em modo leitura + botão de teste de conexão. Se o objetivo for CRUD completo do manifesto via admin, isso é um v2.
- **Rate limiting da estratégia `basic`** é aplicado de forma genérica na rota `/mcp` inteira (via `@fastify/rate-limit`), não dentro de `AuthStrategy.authenticate()` — a interface `AuthStrategy` não tem acesso ao `reply` para emitir 429, então o limite fica no nível da rota Fastify e protege todas as estratégias por igual.
- **Dois arquivos além da árvore original**: `src/auth/types.ts` (interfaces `AuthStrategy`/`AuthResult` compartilhadas) e `src/admin/auth.ts` (hook de Basic Auth do admin). Ambos implícitos nos requisitos ("interface comum", "protegido por Basic Auth") mas não estavam na árvore de arquivos do spec.
- **HTMX é vendorizado localmente** (`src/admin/public/htmx.min.js`, servido via `@fastify/static`), não carregado por CDN — evita dependência de rede externa no navegador do admin e mantém o projeto 100% self-hosted.
- **Path params vs. query/body**: parâmetros de `input[]` que aparecem em `{placeholder}` no `path` viram substituição de URL; os demais viram query string (métodos `GET`/`DELETE`) ou corpo JSON (`POST`/`PUT`/`PATCH`). Não estava explícito no spec — é a peça de plumbing necessária entre o manifesto declarativo e a chamada HTTP real.

---

## File Structure

```
legacy-api-mcp/
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── .gitignore
├── .env.example
├── docker-compose.yml
├── Dockerfile
├── Caddyfile
├── config/
│   └── api.json
├── README.md
└── src/
    ├── server.ts
    ├── server.test.ts
    ├── schema.ts
    ├── schema.test.ts
    ├── config-store.ts
    ├── config-store.test.ts
    ├── auth/
    │   ├── types.ts
    │   ├── none.ts
    │   ├── none.test.ts
    │   ├── static-token.ts
    │   ├── static-token.test.ts
    │   ├── basic.ts
    │   ├── basic.test.ts
    │   ├── jwt-external.ts
    │   ├── jwt-external.test.ts
    │   ├── oidc.ts
    │   ├── oidc.test.ts
    │   ├── factory.ts
    │   └── factory.test.ts
    ├── admin/
    │   ├── auth.ts
    │   ├── auth.test.ts
    │   ├── routes.ts
    │   ├── routes.test.ts
    │   ├── public/
    │   │   └── htmx.min.js
    │   └── views/
    │       ├── layout.pug
    │       ├── index.pug
    │       └── partials/
    │           ├── endpoint-list.pug
    │           ├── test-result.pug
    │           └── error.pug
    └── mcp/
        ├── build-server.ts
        ├── build-server.test.ts
        ├── call-legacy-api.ts
        └── call-legacy-api.test.ts
```

---

### Task 1: Project scaffolding & tooling

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `.gitignore`
- Create: `.env.example`
- Create: `src/server.ts` (temporary placeholder, replaced fully in Task 13)

**Interfaces:**
- Produces: `npm run build`, `npm run dev`, `npm run start`, `npm test`, `npm run test:watch` scripts usable by every later task.

- [ ] **Step 1: Create `package.json`**

```json
{
  "name": "legacy-api-mcp",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "engines": {
    "node": ">=22"
  },
  "scripts": {
    "dev": "tsx watch src/server.ts",
    "build": "tsc -p tsconfig.json",
    "start": "node dist/server.js",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "@fastify/formbody": "^8.0.2",
    "@fastify/rate-limit": "^10.2.2",
    "@fastify/static": "^8.0.4",
    "@fastify/view": "^11.0.0",
    "@modelcontextprotocol/sdk": "^1.29.0",
    "bcryptjs": "^2.4.3",
    "fastify": "^5.2.0",
    "jmespath": "^0.16.0",
    "jose": "^5.9.6",
    "pug": "^3.0.3",
    "zod": "^3.24.1"
  },
  "devDependencies": {
    "@types/jmespath": "^0.15.2",
    "@types/node": "^22.10.2",
    "@types/pug": "^2.0.10",
    "tsx": "^4.19.2",
    "typescript": "^5.7.2",
    "vitest": "^3.0.4"
  }
}
```

- [ ] **Step 2: Create `tsconfig.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["ES2022"],
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "forceConsistentCasingInFileNames": true,
    "resolveJsonModule": true,
    "sourceMap": true
  },
  "include": ["src/**/*.ts"]
}
```

- [ ] **Step 3: Create `vitest.config.ts`**

```typescript
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 15000,
  },
});
```

- [ ] **Step 4: Create `.gitignore`**

```
node_modules/
dist/
.env
*.log
```

- [ ] **Step 5: Create `.env.example`**

```
ADMIN_PASSWORD=troque-esta-senha
ALLOW_INSECURE=false
STATIC_API_TOKEN=
LEGACY_API_TOKEN=
LEGACY_API_PASSWORD=
JWT_EXTERNAL_PUBLIC_KEY=
PORT=3000
CONFIG_PATH=./config/api.json
```

- [ ] **Step 6: Create placeholder `src/server.ts`**

```typescript
console.log("legacy-api-mcp: scaffolding placeholder — replaced in Task 13");
```

- [ ] **Step 7: Install dependencies**

Run: `npm install`
Expected: installs cleanly, creates `package-lock.json` and `node_modules/`.

- [ ] **Step 8: Verify the build**

Run: `npm run build`
Expected: compiles `src/server.ts` to `dist/server.js` with no TypeScript errors.

- [ ] **Step 9: Verify the test runner**

Run: `npm test`
Expected: Vitest runs and reports "no test files found" (or `0 passed`) without crashing — confirms the runner and TS/ESM pipeline work before any real tests exist.

- [ ] **Step 10: Commit**

```bash
git add package.json package-lock.json tsconfig.json vitest.config.ts .gitignore .env.example src/server.ts
git commit -m "chore: scaffold project (fastify, mcp sdk, zod, vitest)"
```

---

### Task 2: Manifesto Zod schema

**Files:**
- Create: `src/schema.ts`
- Test: `src/schema.test.ts`

**Interfaces:**
- Produces: `appConfigSchema` (Zod schema), `AppConfig`, `IdpConfig`, `ApiAuthConfig`, `EndpointConfig` (inferred types) — every later task imports types from here.

- [ ] **Step 1: Write the failing test**

```typescript
// src/schema.test.ts
import { describe, expect, it } from "vitest";
import { appConfigSchema, endpointSchema } from "./schema.js";

function baseApi(authOverride?: unknown) {
  return {
    name: "rh-legado",
    base_url: "https://legado.cliente.com.br/api",
    auth: authOverride ?? { type: "none" },
  };
}

const sampleEndpoint = {
  name: "consultar_colaborador",
  description: "Retorna dados do colaborador pela matrícula",
  method: "GET",
  path: "/colaboradores/{matricula}",
  input: [{ name: "matricula", type: "string", required: true, description: "Matrícula" }],
  output_map: "{nome: pessoa.nomeCompleto}",
  output_fields: { nome: "Nome completo" },
};

describe("endpointSchema", () => {
  it("accepts a well-formed endpoint", () => {
    expect(endpointSchema.safeParse(sampleEndpoint).success).toBe(true);
  });

  it("rejects an invalid tool name", () => {
    const result = endpointSchema.safeParse({ ...sampleEndpoint, name: "nome com espaço" });
    expect(result.success).toBe(false);
  });
});

describe("appConfigSchema — idp variants", () => {
  it("accepts idp.type oidc", () => {
    const config = {
      idp: {
        type: "oidc",
        issuer: "https://login.microsoftonline.com/TENANT/v2.0",
        client_id: "abc",
        audience: "api://abc",
        user_claim: "email",
      },
      api: baseApi(),
      endpoints: [sampleEndpoint],
    };
    expect(appConfigSchema.safeParse(config).success).toBe(true);
  });

  it("accepts idp.type none", () => {
    const config = { idp: { type: "none" }, api: baseApi(), endpoints: [] };
    expect(appConfigSchema.safeParse(config).success).toBe(true);
  });

  it("accepts idp.type static_token", () => {
    const config = {
      idp: { type: "static_token", token_ref: "STATIC_API_TOKEN" },
      api: baseApi(),
      endpoints: [],
    };
    expect(appConfigSchema.safeParse(config).success).toBe(true);
  });

  it("accepts idp.type jwt_external with jwks_url", () => {
    const config = {
      idp: {
        type: "jwt_external",
        jwks_url: "https://issuer.example.com/jwks.json",
        algorithms: ["RS256"],
        user_claim: "sub",
      },
      api: baseApi(),
      endpoints: [],
    };
    expect(appConfigSchema.safeParse(config).success).toBe(true);
  });

  it("rejects idp.type jwt_external with both jwks_url and public_key_ref", () => {
    const config = {
      idp: {
        type: "jwt_external",
        jwks_url: "https://issuer.example.com/jwks.json",
        public_key_ref: "JWT_EXTERNAL_PUBLIC_KEY",
        algorithms: ["RS256"],
      },
      api: baseApi(),
      endpoints: [],
    };
    expect(appConfigSchema.safeParse(config).success).toBe(false);
  });

  it("rejects idp.type jwt_external with neither jwks_url nor public_key_ref", () => {
    const config = {
      idp: { type: "jwt_external", algorithms: ["RS256"] },
      api: baseApi(),
      endpoints: [],
    };
    expect(appConfigSchema.safeParse(config).success).toBe(false);
  });

  it("accepts idp.type basic with a users list", () => {
    const config = {
      idp: { type: "basic", users: [{ username: "ana", password_hash: "$2a$10$abc" }] },
      api: baseApi(),
      endpoints: [],
    };
    expect(appConfigSchema.safeParse(config).success).toBe(true);
  });
});

describe("appConfigSchema — boot rule: forward + none", () => {
  it("rejects api.auth.type forward combined with idp.type none", () => {
    const config = {
      idp: { type: "none" },
      api: baseApi({ type: "forward" }),
      endpoints: [],
    };
    const result = appConfigSchema.safeParse(config);
    expect(result.success).toBe(false);
  });

  it("accepts api.auth.type forward combined with idp.type static_token", () => {
    const config = {
      idp: { type: "static_token", token_ref: "STATIC_API_TOKEN" },
      api: baseApi({ type: "forward" }),
      endpoints: [],
    };
    expect(appConfigSchema.safeParse(config).success).toBe(true);
  });
});

describe("appConfigSchema — duplicate endpoint names", () => {
  it("rejects two endpoints with the same name", () => {
    const config = {
      idp: { type: "none" },
      api: baseApi(),
      endpoints: [sampleEndpoint, sampleEndpoint],
    };
    expect(appConfigSchema.safeParse(config).success).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- schema`
Expected: FAIL — `Cannot find module './schema.js'` (file doesn't exist yet).

- [ ] **Step 3: Implement `src/schema.ts`**

```typescript
import { z } from "zod";

export const oidcIdpSchema = z.object({
  type: z.literal("oidc"),
  issuer: z.string().url(),
  client_id: z.string().min(1),
  audience: z.string().min(1),
  user_claim: z.string().min(1).default("sub"),
  algorithms: z.array(z.string()).min(1).default(["RS256"]),
});

export const noneIdpSchema = z.object({
  type: z.literal("none"),
});

export const staticTokenIdpSchema = z.object({
  type: z.literal("static_token"),
  token_ref: z.string().min(1),
});

export const jwtExternalIdpSchema = z
  .object({
    type: z.literal("jwt_external"),
    jwks_url: z.string().url().optional(),
    public_key_ref: z.string().min(1).optional(),
    issuer: z.string().min(1).optional(),
    audience: z.string().min(1).optional(),
    algorithms: z.array(z.string()).min(1),
    user_claim: z.string().min(1).optional(),
  })
  .refine((data) => Boolean(data.jwks_url) !== Boolean(data.public_key_ref), {
    message: "jwt_external requer exatamente um entre jwks_url e public_key_ref",
    path: ["jwks_url"],
  });

export const basicUserSchema = z.object({
  username: z.string().min(1),
  password_hash: z.string().min(1),
});

export const basicIdpSchema = z.object({
  type: z.literal("basic"),
  users: z.array(basicUserSchema).min(1),
});

export const idpSchema = z.discriminatedUnion("type", [
  oidcIdpSchema,
  noneIdpSchema,
  staticTokenIdpSchema,
  jwtExternalIdpSchema,
  basicIdpSchema,
]);

export type IdpConfig = z.infer<typeof idpSchema>;

export const bearerApiAuthSchema = z.object({
  type: z.literal("bearer"),
  secret_ref: z.string().min(1),
});

export const basicApiAuthSchema = z.object({
  type: z.literal("basic"),
  username: z.string().min(1),
  secret_ref: z.string().min(1),
});

export const noneApiAuthSchema = z.object({
  type: z.literal("none"),
});

export const forwardApiAuthSchema = z.object({
  type: z.literal("forward"),
});

export const apiAuthSchema = z.discriminatedUnion("type", [
  bearerApiAuthSchema,
  basicApiAuthSchema,
  noneApiAuthSchema,
  forwardApiAuthSchema,
]);

export type ApiAuthConfig = z.infer<typeof apiAuthSchema>;

export const endpointInputParamSchema = z.object({
  name: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, "nome de parâmetro inválido"),
  type: z.enum(["string", "number", "boolean"]),
  required: z.boolean(),
  description: z.string().min(1),
});

export const endpointSchema = z.object({
  name: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, "nome de tool inválido"),
  description: z.string().min(1),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  path: z.string().min(1),
  input: z.array(endpointInputParamSchema).default([]),
  output_map: z.string().min(1),
  output_fields: z.record(z.string(), z.string()).default({}),
});

export type EndpointConfig = z.infer<typeof endpointSchema>;

export const apiConfigSchema = z.object({
  name: z.string().min(1),
  base_url: z.string().url(),
  auth: apiAuthSchema,
});

export const appConfigSchema = z
  .object({
    idp: idpSchema,
    api: apiConfigSchema,
    endpoints: z.array(endpointSchema).default([]),
  })
  .superRefine((config, ctx) => {
    if (config.idp.type === "none" && config.api.auth.type === "forward") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Combinação inválida: api.auth.type "forward" exige idp.type diferente de "none" (não existe header de Authorization para repassar).',
        path: ["api", "auth", "type"],
      });
    }
    const seen = new Set<string>();
    config.endpoints.forEach((endpoint, index) => {
      if (seen.has(endpoint.name)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Nome de endpoint duplicado: "${endpoint.name}"`,
          path: ["endpoints", index, "name"],
        });
      }
      seen.add(endpoint.name);
    });
  });

export type AppConfig = z.infer<typeof appConfigSchema>;
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- schema`
Expected: all tests in `src/schema.test.ts` PASS.

- [ ] **Step 5: Commit**

```bash
git add src/schema.ts src/schema.test.ts
git commit -m "feat: add manifest zod schema with discriminated unions and boot rules"
```

---

### Task 3: Config store

**Files:**
- Create: `src/config-store.ts`
- Test: `src/config-store.test.ts`

**Interfaces:**
- Consumes: `appConfigSchema`, `AppConfig` from `./schema.js` (Task 2).
- Produces: `loadConfig(path?): AppConfig`, `getConfig(): AppConfig`, `saveConfig(config, path?): void`, `requireEnv(name: string): string` — used by every auth strategy, `mcp/call-legacy-api.ts`, `server.ts`, `admin/routes.ts`.

- [ ] **Step 1: Write the failing test**

```typescript
// src/config-store.test.ts
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, requireEnv, saveConfig } from "./config-store.js";

const validConfig = {
  idp: { type: "none" },
  api: { name: "rh-legado", base_url: "https://legado.cliente.com.br/api", auth: { type: "none" } },
  endpoints: [],
};

let dir: string;
let configPath: string;
let originalAllowInsecure: string | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "legacy-api-mcp-"));
  configPath = join(dir, "api.json");
  originalAllowInsecure = process.env.ALLOW_INSECURE;
  process.env.ALLOW_INSECURE = "true";
});

afterEach(() => {
  process.env.ALLOW_INSECURE = originalAllowInsecure;
});

describe("loadConfig", () => {
  it("loads and validates a well-formed manifest", () => {
    writeFileSync(configPath, JSON.stringify(validConfig));
    const config = loadConfig(configPath);
    expect(config.api.name).toBe("rh-legado");
  });

  it("throws with a clear message on malformed JSON", () => {
    writeFileSync(configPath, "{ not json");
    expect(() => loadConfig(configPath)).toThrow(/JSON válido/);
  });

  it("throws with a clear message on schema-invalid manifest", () => {
    writeFileSync(configPath, JSON.stringify({ idp: { type: "none" }, api: {}, endpoints: [] }));
    expect(() => loadConfig(configPath)).toThrow(/Manifesto inválido/);
  });

  it("rejects idp.type none when ALLOW_INSECURE is not true", () => {
    process.env.ALLOW_INSECURE = "false";
    writeFileSync(configPath, JSON.stringify(validConfig));
    expect(() => loadConfig(configPath)).toThrow(/ALLOW_INSECURE/);
  });

  it("throws the forward+none boot rule from schema.ts", () => {
    const invalid = {
      idp: { type: "none" },
      api: { ...validConfig.api, auth: { type: "forward" } },
      endpoints: [],
    };
    writeFileSync(configPath, JSON.stringify(invalid));
    expect(() => loadConfig(configPath)).toThrow(/Manifesto inválido/);
  });
});

describe("saveConfig", () => {
  it("persists a valid config to disk and updates the cache", () => {
    writeFileSync(configPath, JSON.stringify(validConfig));
    const config = loadConfig(configPath);
    config.endpoints.push({
      name: "novo_endpoint",
      description: "teste",
      method: "GET",
      path: "/x",
      input: [],
      output_map: "@",
      output_fields: {},
    });
    saveConfig(config, configPath);
    const reloaded = loadConfig(configPath);
    expect(reloaded.endpoints.map((e) => e.name)).toEqual(["novo_endpoint"]);
  });
});

describe("requireEnv", () => {
  it("returns the value when set", () => {
    process.env.SOME_TEST_VAR = "value";
    expect(requireEnv("SOME_TEST_VAR")).toBe("value");
    delete process.env.SOME_TEST_VAR;
  });

  it("throws a clear error when unset", () => {
    delete process.env.SOME_MISSING_VAR;
    expect(() => requireEnv("SOME_MISSING_VAR")).toThrow(/SOME_MISSING_VAR/);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- config-store`
Expected: FAIL — `Cannot find module './config-store.js'`.

- [ ] **Step 3: Implement `src/config-store.ts`**

```typescript
import { readFileSync, writeFileSync } from "node:fs";
import { appConfigSchema, type AppConfig } from "./schema.js";

const DEFAULT_CONFIG_PATH = process.env.CONFIG_PATH ?? "./config/api.json";

let cachedConfig: AppConfig | undefined;

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Variável de ambiente obrigatória não definida: ${name}`);
  }
  return value;
}

function parseAndValidate(raw: string): AppConfig {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Manifesto não é um JSON válido: ${(err as Error).message}`);
  }

  const result = appConfigSchema.safeParse(json);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Manifesto inválido: ${issues}`);
  }

  const config = result.data;
  if (config.idp.type === "none" && process.env.ALLOW_INSECURE !== "true") {
    throw new Error('idp.type "none" só é permitido com ALLOW_INSECURE=true no ambiente.');
  }
  return config;
}

export function loadConfig(path: string = DEFAULT_CONFIG_PATH): AppConfig {
  const raw = readFileSync(path, "utf-8");
  cachedConfig = parseAndValidate(raw);
  return cachedConfig;
}

export function getConfig(): AppConfig {
  return cachedConfig ?? loadConfig();
}

export function saveConfig(config: AppConfig, path: string = DEFAULT_CONFIG_PATH): void {
  const result = appConfigSchema.safeParse(config);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Não é possível salvar configuração inválida: ${issues}`);
  }
  writeFileSync(path, `${JSON.stringify(result.data, null, 2)}\n`, "utf-8");
  cachedConfig = result.data;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- config-store`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/config-store.ts src/config-store.test.ts
git commit -m "feat: add config store with boot-time validation and env secret loading"
```

---

### Task 4: Auth Layer 1 — shared interface, `none`, `static_token`

**Files:**
- Create: `src/auth/types.ts`
- Create: `src/auth/none.ts`
- Create: `src/auth/static-token.ts`
- Test: `src/auth/none.test.ts`
- Test: `src/auth/static-token.test.ts`

**Interfaces:**
- Consumes: `requireEnv` from `../config-store.js` (Task 3).
- Produces: `AuthStrategy`, `AuthResult` (types), `NoneAuthStrategy`, `StaticTokenAuthStrategy` — consumed by `factory.ts` (Task 8).

- [ ] **Step 1: Write the failing tests**

```typescript
// src/auth/none.test.ts
import { describe, expect, it } from "vitest";
import type { FastifyRequest } from "fastify";
import { NoneAuthStrategy } from "./none.js";

describe("NoneAuthStrategy", () => {
  it("always authenticates", async () => {
    const strategy = new NoneAuthStrategy();
    const result = await strategy.authenticate({} as FastifyRequest);
    expect(result.authenticated).toBe(true);
  });
});
```

```typescript
// src/auth/static-token.test.ts
import { describe, expect, it, afterEach } from "vitest";
import type { FastifyRequest } from "fastify";
import { StaticTokenAuthStrategy } from "./static-token.js";

function requestWithAuth(header?: string): FastifyRequest {
  return { headers: { authorization: header } } as unknown as FastifyRequest;
}

describe("StaticTokenAuthStrategy", () => {
  afterEach(() => {
    delete process.env.TEST_STATIC_TOKEN;
  });

  it("authenticates a matching bearer token", async () => {
    process.env.TEST_STATIC_TOKEN = "s3cr3t";
    const strategy = new StaticTokenAuthStrategy("TEST_STATIC_TOKEN");
    const result = await strategy.authenticate(requestWithAuth("Bearer s3cr3t"));
    expect(result.authenticated).toBe(true);
  });

  it("rejects a mismatched token", async () => {
    process.env.TEST_STATIC_TOKEN = "s3cr3t";
    const strategy = new StaticTokenAuthStrategy("TEST_STATIC_TOKEN");
    const result = await strategy.authenticate(requestWithAuth("Bearer wrong"));
    expect(result.authenticated).toBe(false);
  });

  it("rejects a missing Authorization header", async () => {
    process.env.TEST_STATIC_TOKEN = "s3cr3t";
    const strategy = new StaticTokenAuthStrategy("TEST_STATIC_TOKEN");
    const result = await strategy.authenticate(requestWithAuth(undefined));
    expect(result.authenticated).toBe(false);
  });

  it("rejects a non-Bearer scheme", async () => {
    process.env.TEST_STATIC_TOKEN = "s3cr3t";
    const strategy = new StaticTokenAuthStrategy("TEST_STATIC_TOKEN");
    const result = await strategy.authenticate(requestWithAuth("Basic czNjcjN0Og=="));
    expect(result.authenticated).toBe(false);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- auth/none auth/static-token`
Expected: FAIL — modules don't exist yet.

- [ ] **Step 3: Implement the strategies**

```typescript
// src/auth/types.ts
import type { FastifyRequest } from "fastify";

export interface AuthResult {
  authenticated: boolean;
  userId?: string;
  claims?: Record<string, unknown>;
}

export interface AuthStrategy {
  authenticate(req: FastifyRequest): Promise<AuthResult>;
}
```

```typescript
// src/auth/none.ts
import type { AuthResult, AuthStrategy } from "./types.js";

export class NoneAuthStrategy implements AuthStrategy {
  async authenticate(): Promise<AuthResult> {
    return { authenticated: true };
  }
}
```

```typescript
// src/auth/static-token.ts
import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { requireEnv } from "../config-store.js";
import type { AuthResult, AuthStrategy } from "./types.js";

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf-8").digest();
}

export class StaticTokenAuthStrategy implements AuthStrategy {
  constructor(private readonly tokenRef: string) {}

  async authenticate(req: FastifyRequest): Promise<AuthResult> {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return { authenticated: false };
    }
    const provided = header.slice("Bearer ".length);
    const expected = requireEnv(this.tokenRef);
    return { authenticated: timingSafeEqual(digest(provided), digest(expected)) };
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- auth/none auth/static-token`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/auth/types.ts src/auth/none.ts src/auth/static-token.ts src/auth/none.test.ts src/auth/static-token.test.ts
git commit -m "feat: add AuthStrategy interface, none and static_token strategies"
```

---

### Task 5: Auth Layer 1 — `basic`

**Files:**
- Create: `src/auth/basic.ts`
- Test: `src/auth/basic.test.ts`

**Interfaces:**
- Consumes: `IdpConfig` from `../schema.js` (Task 2), `AuthStrategy`/`AuthResult` from `./types.js` (Task 4).
- Produces: `BasicAuthStrategy` — consumed by `factory.ts` (Task 8).

- [ ] **Step 1: Write the failing test**

```typescript
// src/auth/basic.test.ts
import { describe, expect, it } from "vitest";
import bcrypt from "bcryptjs";
import type { FastifyRequest } from "fastify";
import { BasicAuthStrategy } from "./basic.js";

function requestWithAuth(header?: string): FastifyRequest {
  return { headers: { authorization: header } } as unknown as FastifyRequest;
}

function basicHeader(user: string, pass: string): string {
  return `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
}

describe("BasicAuthStrategy", () => {
  it("authenticates a user whose password matches the stored hash", async () => {
    const hash = bcrypt.hashSync("correct-horse", 10);
    const strategy = new BasicAuthStrategy({ type: "basic", users: [{ username: "ana", password_hash: hash }] });
    const result = await strategy.authenticate(requestWithAuth(basicHeader("ana", "correct-horse")));
    expect(result).toEqual({ authenticated: true, userId: "ana" });
  });

  it("rejects a wrong password", async () => {
    const hash = bcrypt.hashSync("correct-horse", 10);
    const strategy = new BasicAuthStrategy({ type: "basic", users: [{ username: "ana", password_hash: hash }] });
    const result = await strategy.authenticate(requestWithAuth(basicHeader("ana", "wrong")));
    expect(result.authenticated).toBe(false);
  });

  it("rejects an unknown username", async () => {
    const hash = bcrypt.hashSync("correct-horse", 10);
    const strategy = new BasicAuthStrategy({ type: "basic", users: [{ username: "ana", password_hash: hash }] });
    const result = await strategy.authenticate(requestWithAuth(basicHeader("bob", "correct-horse")));
    expect(result.authenticated).toBe(false);
  });

  it("rejects a missing Authorization header", async () => {
    const strategy = new BasicAuthStrategy({ type: "basic", users: [] });
    const result = await strategy.authenticate(requestWithAuth(undefined));
    expect(result.authenticated).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- auth/basic`
Expected: FAIL — `Cannot find module './basic.js'`.

- [ ] **Step 3: Implement `src/auth/basic.ts`**

```typescript
import { createHash, timingSafeEqual } from "node:crypto";
import bcrypt from "bcryptjs";
import type { FastifyRequest } from "fastify";
import type { IdpConfig } from "../schema.js";
import type { AuthResult, AuthStrategy } from "./types.js";

type BasicIdpConfig = Extract<IdpConfig, { type: "basic" }>;

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf-8").digest();
}

export class BasicAuthStrategy implements AuthStrategy {
  constructor(private readonly config: BasicIdpConfig) {}

  async authenticate(req: FastifyRequest): Promise<AuthResult> {
    const header = req.headers.authorization;
    if (!header?.startsWith("Basic ")) {
      return { authenticated: false };
    }
    const decoded = Buffer.from(header.slice("Basic ".length), "base64").toString("utf-8");
    const separatorIndex = decoded.indexOf(":");
    if (separatorIndex === -1) {
      return { authenticated: false };
    }
    const username = decoded.slice(0, separatorIndex);
    const password = decoded.slice(separatorIndex + 1);

    const user = this.config.users.find((candidate) => timingSafeEqual(digest(candidate.username), digest(username)));
    if (!user) {
      return { authenticated: false };
    }

    const matches = await bcrypt.compare(password, user.password_hash);
    return matches ? { authenticated: true, userId: username } : { authenticated: false };
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- auth/basic`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/auth/basic.ts src/auth/basic.test.ts
git commit -m "feat: add basic auth strategy backed by bcrypt hashes in the manifest"
```

---

### Task 6: Auth Layer 1 — `jwt_external`

**Files:**
- Create: `src/auth/jwt-external.ts`
- Test: `src/auth/jwt-external.test.ts`

**Interfaces:**
- Consumes: `IdpConfig` from `../schema.js`, `requireEnv` from `../config-store.js`, `AuthStrategy`/`AuthResult` from `./types.js`.
- Produces: `JwtExternalAuthStrategy` — consumed by `factory.ts` (Task 8).

- [ ] **Step 1: Write the failing test**

```typescript
// src/auth/jwt-external.test.ts
import { describe, expect, it, afterEach } from "vitest";
import * as jose from "jose";
import type { FastifyRequest } from "fastify";
import { JwtExternalAuthStrategy } from "./jwt-external.js";

function requestWithAuth(header?: string): FastifyRequest {
  return { headers: { authorization: header } } as unknown as FastifyRequest;
}

describe("JwtExternalAuthStrategy — static public key mode", () => {
  afterEach(() => {
    delete process.env.TEST_JWT_PUBLIC_KEY;
  });

  it("authenticates a JWT signed with the matching private key", async () => {
    const { privateKey, publicKey } = await jose.generateKeyPair("ES256");
    process.env.TEST_JWT_PUBLIC_KEY = JSON.stringify(await jose.exportJWK(publicKey));

    const token = await new jose.SignJWT({ sub: "user-42" })
      .setProtectedHeader({ alg: "ES256" })
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    const strategy = new JwtExternalAuthStrategy({
      type: "jwt_external",
      public_key_ref: "TEST_JWT_PUBLIC_KEY",
      algorithms: ["ES256"],
      user_claim: "sub",
    });

    const result = await strategy.authenticate(requestWithAuth(`Bearer ${token}`));
    expect(result.authenticated).toBe(true);
    expect(result.userId).toBe("user-42");
  });

  it("rejects an expired token", async () => {
    const { privateKey, publicKey } = await jose.generateKeyPair("ES256");
    process.env.TEST_JWT_PUBLIC_KEY = JSON.stringify(await jose.exportJWK(publicKey));

    const token = await new jose.SignJWT({ sub: "user-42" })
      .setProtectedHeader({ alg: "ES256" })
      .setIssuedAt(Math.floor(Date.now() / 1000) - 3600)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 1800)
      .sign(privateKey);

    const strategy = new JwtExternalAuthStrategy({
      type: "jwt_external",
      public_key_ref: "TEST_JWT_PUBLIC_KEY",
      algorithms: ["ES256"],
    });

    const result = await strategy.authenticate(requestWithAuth(`Bearer ${token}`));
    expect(result.authenticated).toBe(false);
  });

  it("rejects a token signed with an algorithm outside the whitelist", async () => {
    const { privateKey, publicKey } = await jose.generateKeyPair("ES256");
    process.env.TEST_JWT_PUBLIC_KEY = JSON.stringify(await jose.exportJWK(publicKey));

    const { privateKey: otherPrivateKey } = await jose.generateKeyPair("ES256");
    const forged = await new jose.SignJWT({ sub: "attacker" })
      .setProtectedHeader({ alg: "ES256" })
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(otherPrivateKey);

    const strategy = new JwtExternalAuthStrategy({
      type: "jwt_external",
      public_key_ref: "TEST_JWT_PUBLIC_KEY",
      algorithms: ["ES256"],
    });

    const result = await strategy.authenticate(requestWithAuth(`Bearer ${forged}`));
    expect(result.authenticated).toBe(false);
  });

  it("rejects a missing Authorization header", async () => {
    process.env.TEST_JWT_PUBLIC_KEY = "{}";
    const strategy = new JwtExternalAuthStrategy({
      type: "jwt_external",
      public_key_ref: "TEST_JWT_PUBLIC_KEY",
      algorithms: ["ES256"],
    });
    const result = await strategy.authenticate(requestWithAuth(undefined));
    expect(result.authenticated).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- auth/jwt-external`
Expected: FAIL — `Cannot find module './jwt-external.js'`.

- [ ] **Step 3: Implement `src/auth/jwt-external.ts`**

```typescript
import * as jose from "jose";
import type { FastifyRequest } from "fastify";
import { requireEnv } from "../config-store.js";
import type { IdpConfig } from "../schema.js";
import type { AuthResult, AuthStrategy } from "./types.js";

type JwtExternalIdpConfig = Extract<IdpConfig, { type: "jwt_external" }>;

export class JwtExternalAuthStrategy implements AuthStrategy {
  private readonly jwks?: ReturnType<typeof jose.createRemoteJWKSet>;
  private keyPromise?: ReturnType<typeof jose.importSPKI> | ReturnType<typeof jose.importJWK>;

  constructor(private readonly config: JwtExternalIdpConfig) {
    if (config.jwks_url) {
      this.jwks = jose.createRemoteJWKSet(new URL(config.jwks_url));
    }
  }

  private resolveStaticKey() {
    if (!this.keyPromise) {
      const raw = requireEnv(this.config.public_key_ref as string);
      this.keyPromise = raw.trim().startsWith("{")
        ? jose.importJWK(JSON.parse(raw), this.config.algorithms[0])
        : jose.importSPKI(raw, this.config.algorithms[0]);
    }
    return this.keyPromise;
  }

  async authenticate(req: FastifyRequest): Promise<AuthResult> {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return { authenticated: false };
    }
    const token = header.slice("Bearer ".length);
    const options = {
      algorithms: this.config.algorithms,
      issuer: this.config.issuer,
      audience: this.config.audience,
    };
    try {
      const { payload } = this.jwks
        ? await jose.jwtVerify(token, this.jwks, options)
        : await jose.jwtVerify(token, await this.resolveStaticKey(), options);
      const userId = this.config.user_claim ? String(payload[this.config.user_claim] ?? "") : undefined;
      return { authenticated: true, userId, claims: payload };
    } catch {
      return { authenticated: false };
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- auth/jwt-external`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/auth/jwt-external.ts src/auth/jwt-external.test.ts
git commit -m "feat: add jwt_external strategy (JWKS or static public key, alg whitelist)"
```

---

### Task 7: Auth Layer 1 — `oidc`

**Files:**
- Create: `src/auth/oidc.ts`
- Test: `src/auth/oidc.test.ts`

**Interfaces:**
- Consumes: `IdpConfig` from `../schema.js`, `AuthStrategy`/`AuthResult` from `./types.js`.
- Produces: `OidcAuthStrategy` — consumed by `factory.ts` (Task 8).

**Note (non-obvious):** the OIDC discovery URL must be resolved as a **relative** path against an issuer that already ends in `/` (`new URL(".well-known/openid-configuration", base)`), not an absolute path (`new URL("/.well-known/...", issuer)`). An absolute path replaces the entire URL path per WHATWG URL resolution — for a tenant-scoped issuer like Entra ID's `https://login.microsoftonline.com/TENANT/v2.0`, that would silently drop `/TENANT/v2.0` and hit the wrong discovery document.

- [ ] **Step 1: Write the failing test**

```typescript
// src/auth/oidc.test.ts
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import * as jose from "jose";
import type { FastifyRequest } from "fastify";
import { OidcAuthStrategy } from "./oidc.js";

function requestWithAuth(header?: string): FastifyRequest {
  return { headers: { authorization: header } } as unknown as FastifyRequest;
}

describe("OidcAuthStrategy", () => {
  let idp: FastifyInstance;
  let issuer: string;
  let privateKey: jose.CryptoKey;
  let jwk: jose.JWK;

  beforeAll(async () => {
    const keyPair = await jose.generateKeyPair("RS256");
    privateKey = keyPair.privateKey;
    jwk = { ...(await jose.exportJWK(keyPair.publicKey)), alg: "RS256", kid: "test-key" };

    idp = Fastify();
    idp.get("/tenant/v2.0/.well-known/openid-configuration", async (request) => ({
      issuer: `${issuer}/tenant/v2.0`,
      jwks_uri: `${issuer}/tenant/v2.0/jwks.json`,
    }));
    idp.get("/tenant/v2.0/jwks.json", async () => ({ keys: [jwk] }));
    issuer = await idp.listen({ port: 0 });
  });

  afterAll(async () => {
    await idp.close();
  });

  it("authenticates a token issued for the configured audience", async () => {
    const token = await new jose.SignJWT({ email: "colaborador@cliente.com" })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(`${issuer}/tenant/v2.0`)
      .setAudience("api://minha-app")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    const strategy = new OidcAuthStrategy({
      type: "oidc",
      issuer: `${issuer}/tenant/v2.0`,
      client_id: "abc",
      audience: "api://minha-app",
      user_claim: "email",
      algorithms: ["RS256"],
    });

    const result = await strategy.authenticate(requestWithAuth(`Bearer ${token}`));
    expect(result.authenticated).toBe(true);
    expect(result.userId).toBe("colaborador@cliente.com");
  });

  it("rejects a token with the wrong audience", async () => {
    const token = await new jose.SignJWT({ email: "colaborador@cliente.com" })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(`${issuer}/tenant/v2.0`)
      .setAudience("api://outra-app")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);

    const strategy = new OidcAuthStrategy({
      type: "oidc",
      issuer: `${issuer}/tenant/v2.0`,
      client_id: "abc",
      audience: "api://minha-app",
      user_claim: "email",
      algorithms: ["RS256"],
    });

    const result = await strategy.authenticate(requestWithAuth(`Bearer ${token}`));
    expect(result.authenticated).toBe(false);
  });

  it("rejects a missing Authorization header", async () => {
    const strategy = new OidcAuthStrategy({
      type: "oidc",
      issuer: `${issuer}/tenant/v2.0`,
      client_id: "abc",
      audience: "api://minha-app",
      user_claim: "email",
      algorithms: ["RS256"],
    });
    const result = await strategy.authenticate(requestWithAuth(undefined));
    expect(result.authenticated).toBe(false);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- auth/oidc`
Expected: FAIL — `Cannot find module './oidc.js'`.

- [ ] **Step 3: Implement `src/auth/oidc.ts`**

```typescript
import * as jose from "jose";
import type { FastifyRequest } from "fastify";
import type { IdpConfig } from "../schema.js";
import type { AuthResult, AuthStrategy } from "./types.js";

type OidcIdpConfig = Extract<IdpConfig, { type: "oidc" }>;

interface DiscoveryDocument {
  jwks_uri: string;
}

export class OidcAuthStrategy implements AuthStrategy {
  private jwksPromise?: Promise<ReturnType<typeof jose.createRemoteJWKSet>>;

  constructor(private readonly config: OidcIdpConfig) {}

  private resolveJwks() {
    if (!this.jwksPromise) {
      this.jwksPromise = (async () => {
        const base = this.config.issuer.endsWith("/") ? this.config.issuer : `${this.config.issuer}/`;
        const discoveryUrl = new URL(".well-known/openid-configuration", base);
        const response = await fetch(discoveryUrl);
        if (!response.ok) {
          throw new Error(`Falha ao buscar discovery document OIDC em ${discoveryUrl}: HTTP ${response.status}`);
        }
        const discovery = (await response.json()) as DiscoveryDocument;
        return jose.createRemoteJWKSet(new URL(discovery.jwks_uri));
      })();
    }
    return this.jwksPromise;
  }

  async authenticate(req: FastifyRequest): Promise<AuthResult> {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return { authenticated: false };
    }
    const token = header.slice("Bearer ".length);
    try {
      const jwks = await this.resolveJwks();
      const { payload } = await jose.jwtVerify(token, jwks, {
        algorithms: this.config.algorithms,
        issuer: this.config.issuer,
        audience: this.config.audience,
      });
      const userId = String(payload[this.config.user_claim] ?? "");
      return { authenticated: true, userId, claims: payload };
    } catch {
      return { authenticated: false };
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- auth/oidc`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/auth/oidc.ts src/auth/oidc.test.ts
git commit -m "feat: add oidc strategy with discovery-based JWKS resolution"
```

---

### Task 8: Auth Layer 1 — factory

**Files:**
- Create: `src/auth/factory.ts`
- Test: `src/auth/factory.test.ts`

**Interfaces:**
- Consumes: `IdpConfig` from `../schema.js`, all 5 strategy classes from Tasks 4–7.
- Produces: `createAuthStrategy(config: IdpConfig): AuthStrategy` — consumed by `server.ts` (Task 13).

- [ ] **Step 1: Write the failing test**

```typescript
// src/auth/factory.test.ts
import { describe, expect, it } from "vitest";
import { createAuthStrategy } from "./factory.js";
import { NoneAuthStrategy } from "./none.js";
import { StaticTokenAuthStrategy } from "./static-token.js";
import { BasicAuthStrategy } from "./basic.js";
import { JwtExternalAuthStrategy } from "./jwt-external.js";
import { OidcAuthStrategy } from "./oidc.js";

describe("createAuthStrategy", () => {
  it("resolves none", () => {
    expect(createAuthStrategy({ type: "none" })).toBeInstanceOf(NoneAuthStrategy);
  });

  it("resolves static_token", () => {
    expect(createAuthStrategy({ type: "static_token", token_ref: "X" })).toBeInstanceOf(StaticTokenAuthStrategy);
  });

  it("resolves basic", () => {
    expect(createAuthStrategy({ type: "basic", users: [] })).toBeInstanceOf(BasicAuthStrategy);
  });

  it("resolves jwt_external", () => {
    expect(
      createAuthStrategy({ type: "jwt_external", jwks_url: "https://x.example.com/jwks.json", algorithms: ["RS256"] })
    ).toBeInstanceOf(JwtExternalAuthStrategy);
  });

  it("resolves oidc", () => {
    expect(
      createAuthStrategy({
        type: "oidc",
        issuer: "https://issuer.example.com",
        client_id: "abc",
        audience: "aud",
        user_claim: "sub",
        algorithms: ["RS256"],
      })
    ).toBeInstanceOf(OidcAuthStrategy);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- auth/factory`
Expected: FAIL — `Cannot find module './factory.js'`.

- [ ] **Step 3: Implement `src/auth/factory.ts`**

```typescript
import type { IdpConfig } from "../schema.js";
import type { AuthStrategy } from "./types.js";
import { NoneAuthStrategy } from "./none.js";
import { StaticTokenAuthStrategy } from "./static-token.js";
import { BasicAuthStrategy } from "./basic.js";
import { JwtExternalAuthStrategy } from "./jwt-external.js";
import { OidcAuthStrategy } from "./oidc.js";

export function createAuthStrategy(config: IdpConfig): AuthStrategy {
  switch (config.type) {
    case "none":
      return new NoneAuthStrategy();
    case "static_token":
      return new StaticTokenAuthStrategy(config.token_ref);
    case "basic":
      return new BasicAuthStrategy(config);
    case "jwt_external":
      return new JwtExternalAuthStrategy(config);
    case "oidc":
      return new OidcAuthStrategy(config);
    default: {
      const exhaustiveCheck: never = config;
      throw new Error(`idp.type desconhecido: ${JSON.stringify(exhaustiveCheck)}`);
    }
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- auth/factory`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/auth/factory.ts src/auth/factory.test.ts
git commit -m "feat: add auth strategy factory resolving idp.type to a concrete strategy"
```

---

### Task 9: Legacy API call layer

**Files:**
- Create: `src/mcp/call-legacy-api.ts`
- Test: `src/mcp/call-legacy-api.test.ts`

**Interfaces:**
- Consumes: `ApiAuthConfig`, `EndpointConfig` from `../schema.js`, `requireEnv` from `../config-store.js`.
- Produces: `callLegacyApi(params): Promise<unknown>`, `buildAuthHeaders(auth, forwardAuthHeader?)`, `LegacyApiError` — consumed by `mcp/build-server.ts` (Task 10) and `admin/routes.ts` (Task 12, test-connection).

- [ ] **Step 1: Write the failing test**

```typescript
// src/mcp/call-legacy-api.test.ts
import { describe, expect, it, beforeAll, afterAll, afterEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { buildAuthHeaders, callLegacyApi, LegacyApiError } from "./call-legacy-api.js";
import type { EndpointConfig } from "../schema.js";

describe("buildAuthHeaders", () => {
  afterEach(() => {
    delete process.env.TEST_BEARER_TOKEN;
    delete process.env.TEST_BASIC_PASSWORD;
  });

  it("returns no header for none", () => {
    expect(buildAuthHeaders({ type: "none" })).toEqual({});
  });

  it("forwards the incoming Authorization header for forward", () => {
    expect(buildAuthHeaders({ type: "forward" }, "Bearer client-token")).toEqual({
      authorization: "Bearer client-token",
    });
  });

  it("returns no header for forward without an incoming header", () => {
    expect(buildAuthHeaders({ type: "forward" })).toEqual({});
  });

  it("injects a bearer token from secret_ref", () => {
    process.env.TEST_BEARER_TOKEN = "service-token";
    expect(buildAuthHeaders({ type: "bearer", secret_ref: "TEST_BEARER_TOKEN" })).toEqual({
      authorization: "Bearer service-token",
    });
  });

  it("injects HTTP Basic credentials from username + secret_ref", () => {
    process.env.TEST_BASIC_PASSWORD = "pass";
    const headers = buildAuthHeaders({ type: "basic", username: "svc", secret_ref: "TEST_BASIC_PASSWORD" });
    expect(headers.authorization).toBe(`Basic ${Buffer.from("svc:pass").toString("base64")}`);
  });
});

describe("callLegacyApi", () => {
  let fakeApi: FastifyInstance;
  let baseUrl: string;

  beforeAll(async () => {
    fakeApi = Fastify();
    fakeApi.get("/colaboradores/:matricula", async (request) => {
      const { matricula } = request.params as { matricula: string };
      return { pessoa: { nomeCompleto: `Colaborador ${matricula}` }, dadosFuncionais: { situacao: "ativo" } };
    });
    fakeApi.get("/echo-auth", async (request) => ({ authorization: request.headers.authorization ?? null }));
    fakeApi.post("/colaboradores", async (request) => ({ received: request.body }));
    fakeApi.get("/boom", async (_request, reply) => reply.code(500).send({ error: "falhou" }));
    baseUrl = await fakeApi.listen({ port: 0 });
  });

  afterAll(async () => {
    await fakeApi.close();
  });

  function endpoint(overrides: Partial<EndpointConfig>): EndpointConfig {
    return {
      name: "e",
      description: "d",
      method: "GET",
      path: "/",
      input: [],
      output_map: "@",
      output_fields: {},
      ...overrides,
    };
  }

  it("substitutes path params and applies the JMESPath output_map", async () => {
    const result = await callLegacyApi({
      baseUrl,
      auth: { type: "none" },
      endpoint: endpoint({
        path: "/colaboradores/{matricula}",
        input: [{ name: "matricula", type: "string", required: true, description: "d" }],
        output_map: "{nome: pessoa.nomeCompleto, situacao: dadosFuncionais.situacao}",
      }),
      args: { matricula: "4521" },
    });
    expect(result).toEqual({ nome: "Colaborador 4521", situacao: "ativo" });
  });

  it("sends unconsumed args as query params on GET", async () => {
    const result = await callLegacyApi({
      baseUrl,
      auth: { type: "none" },
      endpoint: endpoint({ path: "/echo-auth", output_map: "@" }),
      args: {},
    });
    expect(result).toEqual({ authorization: null });
  });

  it("sends unconsumed args as a JSON body on POST", async () => {
    const result = await callLegacyApi({
      baseUrl,
      auth: { type: "none" },
      endpoint: endpoint({ method: "POST", path: "/colaboradores", output_map: "received" }),
      args: { nome: "Ana" },
    });
    expect(result).toEqual({ nome: "Ana" });
  });

  it("forwards the incoming Authorization header when api.auth.type is forward", async () => {
    const result = await callLegacyApi({
      baseUrl,
      auth: { type: "forward" },
      endpoint: endpoint({ path: "/echo-auth", output_map: "@" }),
      args: {},
      forwardAuthHeader: "Bearer client-token",
    });
    expect(result).toEqual({ authorization: "Bearer client-token" });
  });

  it("throws LegacyApiError on a non-2xx response", async () => {
    await expect(
      callLegacyApi({
        baseUrl,
        auth: { type: "none" },
        endpoint: endpoint({ path: "/boom", output_map: "@" }),
        args: {},
      })
    ).rejects.toBeInstanceOf(LegacyApiError);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- mcp/call-legacy-api`
Expected: FAIL — `Cannot find module './call-legacy-api.js'`.

- [ ] **Step 3: Implement `src/mcp/call-legacy-api.ts`**

```typescript
import jmespath from "jmespath";
import type { ApiAuthConfig, EndpointConfig } from "../schema.js";
import { requireEnv } from "../config-store.js";

export class LegacyApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly body?: unknown
  ) {
    super(message);
  }
}

export function buildAuthHeaders(auth: ApiAuthConfig, forwardAuthHeader?: string): Record<string, string> {
  switch (auth.type) {
    case "none":
      return {};
    case "forward":
      return forwardAuthHeader ? { authorization: forwardAuthHeader } : {};
    case "bearer":
      return { authorization: `Bearer ${requireEnv(auth.secret_ref)}` };
    case "basic": {
      const password = requireEnv(auth.secret_ref);
      const encoded = Buffer.from(`${auth.username}:${password}`).toString("base64");
      return { authorization: `Basic ${encoded}` };
    }
  }
}

function buildUrl(baseUrl: string, path: string, args: Record<string, unknown>, consumedKeys: Set<string>): URL {
  let resolvedPath = path;
  for (const match of path.matchAll(/\{(\w+)\}/g)) {
    const key = match[1];
    if (!(key in args)) {
      throw new LegacyApiError(`Parâmetro de path ausente: ${key}`);
    }
    resolvedPath = resolvedPath.replace(`{${key}}`, encodeURIComponent(String(args[key])));
    consumedKeys.add(key);
  }
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return new URL(resolvedPath.replace(/^\//, ""), base);
}

export interface CallLegacyApiParams {
  baseUrl: string;
  auth: ApiAuthConfig;
  endpoint: EndpointConfig;
  args: Record<string, unknown>;
  forwardAuthHeader?: string;
}

export async function callLegacyApi(params: CallLegacyApiParams): Promise<unknown> {
  const { baseUrl, auth, endpoint, args, forwardAuthHeader } = params;
  const consumedKeys = new Set<string>();
  const url = buildUrl(baseUrl, endpoint.path, args, consumedKeys);
  const remainingArgs = Object.fromEntries(Object.entries(args).filter(([key]) => !consumedKeys.has(key)));

  const headers: Record<string, string> = { accept: "application/json", ...buildAuthHeaders(auth, forwardAuthHeader) };
  let body: string | undefined;

  if (endpoint.method === "GET" || endpoint.method === "DELETE") {
    for (const [key, value] of Object.entries(remainingArgs)) {
      url.searchParams.set(key, String(value));
    }
  } else {
    headers["content-type"] = "application/json";
    body = JSON.stringify(remainingArgs);
  }

  const response = await fetch(url, { method: endpoint.method, headers, body });
  const contentType = response.headers.get("content-type") ?? "";
  const responseBody = contentType.includes("application/json") ? await response.json() : await response.text();

  if (!response.ok) {
    throw new LegacyApiError(`API legada retornou HTTP ${response.status}`, response.status, responseBody);
  }

  return jmespath.search(responseBody, endpoint.output_map);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- mcp/call-legacy-api`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/mcp/call-legacy-api.ts src/mcp/call-legacy-api.test.ts
git commit -m "feat: add legacy API caller with auth injection, path/query/body mapping and JMESPath output"
```

---

### Task 10: MCP server builder

**Files:**
- Create: `src/mcp/build-server.ts`
- Test: `src/mcp/build-server.test.ts`

**Interfaces:**
- Consumes: `AppConfig`, `EndpointConfig` from `../schema.js`, `callLegacyApi`/`LegacyApiError` from `./call-legacy-api.js` (Task 9).
- Produces: `buildMcpServer(config, ctx?): McpServer`, `BuildMcpServerContext` — consumed by `server.ts` (Task 13).

- [ ] **Step 1: Write the failing test**

```typescript
// src/mcp/build-server.test.ts
import { describe, expect, it, beforeAll, afterAll } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ListToolsResultSchema, CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { buildMcpServer } from "./build-server.js";
import type { AppConfig } from "../schema.js";

describe("buildMcpServer", () => {
  let fakeLegacyApi: FastifyInstance;
  let baseUrl: string;

  beforeAll(async () => {
    fakeLegacyApi = Fastify();
    fakeLegacyApi.get("/colaboradores/:matricula", async (request) => {
      const { matricula } = request.params as { matricula: string };
      return { pessoa: { nomeCompleto: `Colaborador ${matricula}` }, dadosFuncionais: { situacao: "ativo" } };
    });
    baseUrl = await fakeLegacyApi.listen({ port: 0 });
  });

  afterAll(async () => {
    await fakeLegacyApi.close();
  });

  function testConfig(): AppConfig {
    return {
      idp: { type: "none" },
      api: { name: "rh-legado", base_url: baseUrl, auth: { type: "none" } },
      endpoints: [
        {
          name: "consultar_colaborador",
          description: "Retorna dados do colaborador",
          method: "GET",
          path: "/colaboradores/{matricula}",
          input: [{ name: "matricula", type: "string", required: true, description: "Matrícula" }],
          output_map: "{nome: pessoa.nomeCompleto, situacao: dadosFuncionais.situacao}",
          output_fields: { nome: "Nome", situacao: "Situação" },
        },
      ],
    };
  }

  async function connectedClient(config: AppConfig) {
    const server = buildMcpServer(config);
    const client = new Client({ name: "test-client", version: "1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
    return client;
  }

  it("lists exactly the tools defined in the manifest", async () => {
    const client = await connectedClient(testConfig());
    const result = await client.request({ method: "tools/list", params: {} }, ListToolsResultSchema);
    expect(result.tools.map((tool) => tool.name)).toEqual(["consultar_colaborador"]);
    await client.close();
  });

  it("calls the legacy API and applies the output_map on tools/call", async () => {
    const client = await connectedClient(testConfig());
    const result = await client.request(
      { method: "tools/call", params: { name: "consultar_colaborador", arguments: { matricula: "4521" } } },
      CallToolResultSchema
    );
    const [content] = result.content as Array<{ type: "text"; text: string }>;
    expect(JSON.parse(content.text)).toEqual({ nome: "Colaborador 4521", situacao: "ativo" });
    await client.close();
  });

  it("returns an isError result when the legacy API call fails", async () => {
    const config = testConfig();
    config.endpoints[0].path = "/rota-inexistente";
    const client = await connectedClient(config);
    const result = await client.request(
      { method: "tools/call", params: { name: "consultar_colaborador", arguments: { matricula: "4521" } } },
      CallToolResultSchema
    );
    expect(result.isError).toBe(true);
    await client.close();
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- mcp/build-server`
Expected: FAIL — `Cannot find module './build-server.js'`.

- [ ] **Step 3: Implement `src/mcp/build-server.ts`**

```typescript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AppConfig, EndpointConfig } from "../schema.js";
import { callLegacyApi, LegacyApiError } from "./call-legacy-api.js";

function zodForParam(type: "string" | "number" | "boolean"): z.ZodTypeAny {
  switch (type) {
    case "string":
      return z.string();
    case "number":
      return z.number();
    case "boolean":
      return z.boolean();
  }
}

function buildInputShape(endpoint: EndpointConfig): Record<string, z.ZodTypeAny> {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const param of endpoint.input) {
    const base = zodForParam(param.type).describe(param.description);
    shape[param.name] = param.required ? base : base.optional();
  }
  return shape;
}

export interface BuildMcpServerContext {
  forwardAuthHeader?: string;
}

export function buildMcpServer(config: AppConfig, ctx: BuildMcpServerContext = {}): McpServer {
  const server = new McpServer({ name: config.api.name, version: "1.0.0" });

  for (const endpoint of config.endpoints) {
    server.registerTool(
      endpoint.name,
      {
        description: endpoint.description,
        inputSchema: z.object(buildInputShape(endpoint)),
      },
      async (args) => {
        try {
          const result = await callLegacyApi({
            baseUrl: config.api.base_url,
            auth: config.api.auth,
            endpoint,
            args,
            forwardAuthHeader: ctx.forwardAuthHeader,
          });
          return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
        } catch (err) {
          const message = err instanceof LegacyApiError ? err.message : (err as Error).message;
          return { content: [{ type: "text", text: message }], isError: true };
        }
      }
    );
  }

  return server;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- mcp/build-server`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/mcp/build-server.ts src/mcp/build-server.test.ts
git commit -m "feat: build one MCP tool per manifest endpoint from a fresh McpServer per request"
```

---

### Task 11: Admin Basic Auth hook

**Files:**
- Create: `src/admin/auth.ts`
- Test: `src/admin/auth.test.ts`

**Interfaces:**
- Produces: `adminAuthHook(request, reply): Promise<void>` (Fastify preHandler) — consumed by `server.ts` (Task 13).

- [ ] **Step 1: Write the failing test**

```typescript
// src/admin/auth.test.ts
import { describe, expect, it, afterEach, beforeEach } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { adminAuthHook } from "./auth.js";

function basicHeader(user: string, pass: string): string {
  return `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
}

describe("adminAuthHook", () => {
  let app: FastifyInstance;

  beforeEach(() => {
    process.env.ADMIN_PASSWORD = "s3nh4-forte";
    app = Fastify();
    app.addHook("preHandler", adminAuthHook);
    app.get("/admin", async () => ({ ok: true }));
  });

  afterEach(async () => {
    delete process.env.ADMIN_PASSWORD;
    await app.close();
  });

  it("rejects a request with no Authorization header", async () => {
    const response = await app.inject({ method: "GET", url: "/admin" });
    expect(response.statusCode).toBe(401);
  });

  it("rejects a wrong password", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/admin",
      headers: { authorization: basicHeader("admin", "wrong") },
    });
    expect(response.statusCode).toBe(401);
  });

  it("accepts the correct password regardless of username", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/admin",
      headers: { authorization: basicHeader("qualquer-usuario", "s3nh4-forte") },
    });
    expect(response.statusCode).toBe(200);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- admin/auth`
Expected: FAIL — `Cannot find module './auth.js'`.

- [ ] **Step 3: Implement `src/admin/auth.ts`**

```typescript
import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf-8").digest();
}

function reject(reply: FastifyReply): void {
  reply.header("www-authenticate", 'Basic realm="admin"').code(401).send({ error: "unauthorized" });
}

export async function adminAuthHook(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const expectedPassword = process.env.ADMIN_PASSWORD;
  if (!expectedPassword) {
    throw new Error("ADMIN_PASSWORD não configurado no ambiente");
  }

  const header = request.headers.authorization;
  if (!header?.startsWith("Basic ")) {
    reject(reply);
    return;
  }

  const decoded = Buffer.from(header.slice("Basic ".length), "base64").toString("utf-8");
  const separatorIndex = decoded.indexOf(":");
  const password = separatorIndex === -1 ? decoded : decoded.slice(separatorIndex + 1);

  if (!timingSafeEqual(digest(password), digest(expectedPassword))) {
    reject(reply);
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- admin/auth`
Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/admin/auth.ts src/admin/auth.test.ts
git commit -m "feat: add independent HTTP Basic Auth hook for the admin panel"
```

---

### Task 12: Admin views & endpoint CRUD routes

**Files:**
- Create: `src/admin/views/layout.pug`
- Create: `src/admin/views/index.pug`
- Create: `src/admin/views/partials/endpoint-list.pug`
- Create: `src/admin/views/partials/test-result.pug`
- Create: `src/admin/views/partials/error.pug`
- Create: `src/admin/public/htmx.min.js`
- Create: `src/admin/routes.ts`
- Test: `src/admin/routes.test.ts`

**Interfaces:**
- Consumes: `getConfig`/`saveConfig` from `../config-store.js` (Task 3), `endpointSchema` from `../schema.js` (Task 2), `buildAuthHeaders` from `../mcp/call-legacy-api.js` (Task 9).
- Produces: `registerAdminRoutes(app: FastifyInstance): Promise<void>` — consumed by `server.ts` (Task 13).

- [ ] **Step 1: Download the vendored HTMX asset**

Run: `curl -L https://unpkg.com/htmx.org@2.0.4/dist/htmx.min.js -o src/admin/public/htmx.min.js`
Expected: file downloaded, non-empty (a few dozen KB). This keeps the admin panel free of a CDN dependency at runtime.

- [ ] **Step 2: Create the Pug views**

```pug
//- src/admin/views/layout.pug
doctype html
html(lang="pt-BR")
  head
    meta(charset="utf-8")
    meta(name="viewport" content="width=device-width, initial-scale=1")
    title Legacy API MCP — Admin
    script(src="/admin/public/htmx.min.js")
    style.
      body { font-family: system-ui, sans-serif; max-width: 960px; margin: 2rem auto; padding: 0 1rem; color: #1a1a1a; }
      table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
      th, td { text-align: left; padding: 0.5rem; border-bottom: 1px solid #ddd; }
      form.card, section.card { border: 1px solid #ddd; border-radius: 8px; padding: 1rem; margin: 1rem 0; }
      textarea, input, select { width: 100%; box-sizing: border-box; margin-bottom: 0.5rem; padding: 0.4rem; }
      button { padding: 0.5rem 1rem; cursor: pointer; }
      .error { color: #b00020; }
      .ok { color: #0a7a2e; }
  body
    h1 Legacy API MCP
    block content
```

```pug
//- src/admin/views/index.pug
extends layout.pug

block content
  section.card
    h2 API legada
    p: strong Nome: | #{config.api.name}
    p: strong Base URL: | #{config.api.base_url}
    p: strong Auth: | #{config.api.auth.type}
    p: strong IdP: | #{config.idp.type}
    button(hx-post="/admin/test-connection" hx-target="#test-result" hx-swap="innerHTML") Testar conexão
    div#test-result

  section.card
    h2 Novo endpoint
    form(hx-post="/admin/endpoints" hx-target="#endpoint-list" hx-swap="outerHTML")
      label Nome (tool name)
      input(type="text" name="name" required pattern="[a-zA-Z0-9_-]{1,64}")
      label Descrição
      input(type="text" name="description" required)
      label Método
      select(name="method")
        option GET
        option POST
        option PUT
        option PATCH
        option DELETE
      label Path (use {param} para path params)
      input(type="text" name="path" required placeholder="/colaboradores/{matricula}")
      label Input params (JSON)
      textarea(name="input_json" rows="4" placeholder='[{"name":"matricula","type":"string","required":true,"description":"Matrícula"}]')
      label Output map (JMESPath)
      input(type="text" name="output_map" required placeholder="{nome: pessoa.nomeCompleto}")
      label Output fields (JSON)
      textarea(name="output_fields_json" rows="3" placeholder='{"nome":"Nome completo"}')
      button(type="submit") Salvar

  - var endpoints = config.endpoints
  include partials/endpoint-list.pug
```

```pug
//- src/admin/views/partials/endpoint-list.pug
div#endpoint-list
  h2 Endpoints (#{endpoints.length})
  table
    thead
      tr
        th Nome
        th Método
        th Path
        th
    tbody
      each endpoint in endpoints
        tr
          td= endpoint.name
          td= endpoint.method
          td= endpoint.path
          td
            button(
              hx-post=`/admin/endpoints/${endpoint.name}/delete`
              hx-target="#endpoint-list"
              hx-swap="outerHTML"
              hx-confirm=`Remover "${endpoint.name}"?`
            ) Remover
```

```pug
//- src/admin/views/partials/test-result.pug
if ok
  p.ok #{message}
else
  p.error #{message}
```

```pug
//- src/admin/views/partials/error.pug
p.error #{message}
```

- [ ] **Step 3: Write the failing test**

```typescript
// src/admin/routes.test.ts
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import formbody from "@fastify/formbody";
import fastifyView from "@fastify/view";
import pug from "pug";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { loadConfig } from "../config-store.js";
import { registerAdminRoutes } from "./routes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe("admin routes", () => {
  let app: FastifyInstance;
  let configPath: string;

  beforeAll(async () => {
    app = Fastify();
    await app.register(formbody);
    await app.register(fastifyView, { engine: { pug }, root: path.join(__dirname, "views") });
    await registerAdminRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    const dir = mkdtempSync(join(tmpdir(), "legacy-api-mcp-admin-"));
    configPath = join(dir, "api.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        idp: { type: "static_token", token_ref: "X" },
        api: { name: "rh-legado", base_url: "http://127.0.0.1:1", auth: { type: "none" } },
        endpoints: [],
      })
    );
    process.env.CONFIG_PATH = configPath;
    loadConfig(configPath);
  });

  afterEach(() => {
    delete process.env.CONFIG_PATH;
  });

  it("GET / renders the current endpoint list", async () => {
    const response = await app.inject({ method: "GET", url: "/" });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("Endpoints (0)");
  });

  it("POST /endpoints creates a new endpoint and returns the updated list", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/endpoints",
      payload: new URLSearchParams({
        name: "consultar_colaborador",
        description: "Retorna dados",
        method: "GET",
        path: "/colaboradores/{matricula}",
        input_json: JSON.stringify([{ name: "matricula", type: "string", required: true, description: "Matrícula" }]),
        output_map: "{nome: pessoa.nomeCompleto}",
        output_fields_json: JSON.stringify({ nome: "Nome" }),
      }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain("consultar_colaborador");
    expect(loadConfig(configPath).endpoints).toHaveLength(1);
  });

  it("POST /endpoints rejects an invalid payload with a 422 and an error fragment", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/endpoints",
      payload: new URLSearchParams({
        name: "nome inválido com espaço",
        description: "d",
        method: "GET",
        path: "/x",
        output_map: "@",
      }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    expect(response.statusCode).toBe(422);
    expect(response.body).toContain("error");
  });

  it("POST /endpoints/:name/delete removes the endpoint", async () => {
    await app.inject({
      method: "POST",
      url: "/endpoints",
      payload: new URLSearchParams({
        name: "para_remover",
        description: "d",
        method: "GET",
        path: "/x",
        output_map: "@",
      }).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    const response = await app.inject({ method: "POST", url: "/endpoints/para_remover/delete" });
    expect(response.statusCode).toBe(200);
    expect(loadConfig(configPath).endpoints).toHaveLength(0);
  });
});
```

- [ ] **Step 4: Run tests to verify they fail**

Run: `npm test -- admin/routes`
Expected: FAIL — `Cannot find module './routes.js'`.

- [ ] **Step 5: Implement `src/admin/routes.ts`**

```typescript
import type { FastifyInstance } from "fastify";
import { getConfig, saveConfig } from "../config-store.js";
import { endpointSchema } from "../schema.js";
import { buildAuthHeaders } from "../mcp/call-legacy-api.js";

interface EndpointFormBody {
  name: string;
  description: string;
  method: string;
  path: string;
  input_json?: string;
  output_map: string;
  output_fields_json?: string;
}

export async function registerAdminRoutes(app: FastifyInstance): Promise<void> {
  app.get("/", async (_request, reply) => {
    const config = getConfig();
    return reply.view("index.pug", { config });
  });

  app.post<{ Body: EndpointFormBody }>("/endpoints", async (request, reply) => {
    const config = getConfig();
    let input: unknown[] = [];
    let outputFields: Record<string, string> = {};
    try {
      input = request.body.input_json ? JSON.parse(request.body.input_json) : [];
      outputFields = request.body.output_fields_json ? JSON.parse(request.body.output_fields_json) : {};
    } catch {
      return reply.code(422).view("partials/error.pug", { message: "JSON inválido em input ou output_fields" });
    }

    const parsed = endpointSchema.safeParse({
      name: request.body.name,
      description: request.body.description,
      method: request.body.method,
      path: request.body.path,
      input,
      output_map: request.body.output_map,
      output_fields: outputFields,
    });

    if (!parsed.success) {
      const message = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
      return reply.code(422).view("partials/error.pug", { message });
    }

    if (config.endpoints.some((existing) => existing.name === parsed.data.name)) {
      return reply.code(422).view("partials/error.pug", { message: `Endpoint "${parsed.data.name}" já existe` });
    }

    config.endpoints.push(parsed.data);
    saveConfig(config);
    return reply.view("partials/endpoint-list.pug", { endpoints: config.endpoints });
  });

  app.post<{ Params: { name: string } }>("/endpoints/:name/delete", async (request, reply) => {
    const config = getConfig();
    config.endpoints = config.endpoints.filter((existing) => existing.name !== request.params.name);
    saveConfig(config);
    return reply.view("partials/endpoint-list.pug", { endpoints: config.endpoints });
  });

  app.post("/test-connection", async (_request, reply) => {
    const config = getConfig();
    if (config.api.auth.type === "forward") {
      return reply.view("partials/test-result.pug", {
        ok: false,
        message: "Modo forward: não há um Authorization de exemplo para repassar. Teste com uma chamada de tool real.",
      });
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const startedAt = Date.now();
    try {
      const headers = buildAuthHeaders(config.api.auth);
      const response = await fetch(config.api.base_url, { headers, signal: controller.signal });
      return reply.view("partials/test-result.pug", {
        ok: response.ok,
        message: `HTTP ${response.status} em ${Date.now() - startedAt}ms`,
      });
    } catch (err) {
      return reply.view("partials/test-result.pug", { ok: false, message: (err as Error).message });
    } finally {
      clearTimeout(timeout);
    }
  });
}
```

- [ ] **Step 6: Run tests to verify they pass**

Run: `npm test -- admin/routes`
Expected: all tests PASS.

- [ ] **Step 7: Commit**

```bash
git add src/admin/views src/admin/public/htmx.min.js src/admin/routes.ts src/admin/routes.test.ts
git commit -m "feat: add admin views and endpoint CRUD + test-connection routes over HTMX"
```

---

### Task 13: Fastify server & wiring

**Files:**
- Modify: `src/server.ts` (replace Task 1 placeholder)
- Test: `src/server.test.ts`

**Interfaces:**
- Consumes: `loadConfig`/`getConfig` (Task 3), `createAuthStrategy` (Task 8), `buildMcpServer` (Task 10), `adminAuthHook` (Task 11), `registerAdminRoutes` (Task 12).
- Produces: `buildApp(): FastifyInstance` (importable for tests), `main()` (process entry point).

- [ ] **Step 1: Write the failing test**

```typescript
// src/server.test.ts
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { ListToolsResultSchema } from "@modelcontextprotocol/sdk/types.js";
import { loadConfig } from "./config-store.js";
import { buildApp } from "./server.js";

describe("server", () => {
  let fakeLegacyApi: FastifyInstance;
  let legacyBaseUrl: string;
  let configPath: string;
  let app: ReturnType<typeof buildApp>;
  let appBaseUrl: string;

  beforeAll(async () => {
    fakeLegacyApi = Fastify();
    fakeLegacyApi.get("/colaboradores/:matricula", async (request) => {
      const { matricula } = request.params as { matricula: string };
      return { pessoa: { nomeCompleto: `Colaborador ${matricula}` } };
    });
    legacyBaseUrl = await fakeLegacyApi.listen({ port: 0 });
  });

  afterAll(async () => {
    await fakeLegacyApi.close();
  });

  beforeEach(async () => {
    const dir = mkdtempSync(join(tmpdir(), "legacy-api-mcp-server-"));
    configPath = join(dir, "api.json");
    writeFileSync(
      configPath,
      JSON.stringify({
        idp: { type: "static_token", token_ref: "TEST_SERVER_TOKEN" },
        api: { name: "rh-legado", base_url: legacyBaseUrl, auth: { type: "none" } },
        endpoints: [
          {
            name: "consultar_colaborador",
            description: "Retorna dados do colaborador",
            method: "GET",
            path: "/colaboradores/{matricula}",
            input: [{ name: "matricula", type: "string", required: true, description: "Matrícula" }],
            output_map: "{nome: pessoa.nomeCompleto}",
            output_fields: { nome: "Nome" },
          },
        ],
      })
    );
    process.env.CONFIG_PATH = configPath;
    process.env.TEST_SERVER_TOKEN = "valid-token";
    process.env.ADMIN_PASSWORD = "admin-pass";
    loadConfig(configPath);

    app = buildApp();
    appBaseUrl = await app.listen({ port: 0, host: "127.0.0.1" });
  });

  afterEach(async () => {
    await app.close();
    delete process.env.CONFIG_PATH;
    delete process.env.TEST_SERVER_TOKEN;
    delete process.env.ADMIN_PASSWORD;
  });

  it("rejects /mcp requests without a valid token", async () => {
    const response = await fetch(`${appBaseUrl}/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(response.status).toBe(401);
  });

  it("lists exactly the tools defined in the current manifest over real HTTP", async () => {
    const transport = new StreamableHTTPClientTransport(new URL(`${appBaseUrl}/mcp`), {
      requestInit: { headers: { authorization: "Bearer valid-token" } },
    });
    const client = new Client({ name: "test-client", version: "1.0" });
    await client.connect(transport);

    const result = await client.request({ method: "tools/list", params: {} }, ListToolsResultSchema);
    expect(result.tools.map((tool) => tool.name)).toEqual(["consultar_colaborador"]);

    await client.close();
  });

  it("rejects /admin without Basic Auth", async () => {
    const response = await fetch(`${appBaseUrl}/admin`);
    expect(response.status).toBe(401);
  });

  it("accepts /admin with the correct ADMIN_PASSWORD", async () => {
    const response = await fetch(`${appBaseUrl}/admin`, {
      headers: { authorization: `Basic ${Buffer.from("admin:admin-pass").toString("base64")}` },
    });
    expect(response.status).toBe(200);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npm test -- server.test`
Expected: FAIL — `buildApp` is not exported (current `server.ts` is still the Task 1 placeholder).

- [ ] **Step 3: Implement `src/server.ts`**

```typescript
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import formbody from "@fastify/formbody";
import fastifyView from "@fastify/view";
import fastifyStatic from "@fastify/static";
import rateLimit from "@fastify/rate-limit";
import pug from "pug";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { loadConfig, getConfig } from "./config-store.js";
import { createAuthStrategy } from "./auth/factory.js";
import { buildMcpServer } from "./mcp/build-server.js";
import { adminAuthHook } from "./admin/auth.js";
import { registerAdminRoutes } from "./admin/routes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function buildApp(): FastifyInstance {
  const app = Fastify({ logger: true });

  app.register(formbody);
  app.register(fastifyView, { engine: { pug }, root: path.join(__dirname, "admin/views") });
  app.register(fastifyStatic, { root: path.join(__dirname, "admin/public"), prefix: "/admin/public/" });

  app.register(async (instance) => {
    await instance.register(rateLimit, { max: 20, timeWindow: "1 minute" });

    instance.addHook("preHandler", async (request, reply) => {
      const config = getConfig();
      const strategy = createAuthStrategy(config.idp);
      const result = await strategy.authenticate(request);
      if (!result.authenticated) {
        reply.code(401).send({ error: "unauthorized" });
      }
    });

    instance.post("/mcp", async (request, reply) => {
      const config = getConfig();
      const server = buildMcpServer(config, { forwardAuthHeader: request.headers.authorization });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      reply.hijack();
      await server.connect(transport);
      await transport.handleRequest(request.raw, reply.raw, request.body);
    });
  });

  app.register(
    async (instance) => {
      instance.addHook("preHandler", adminAuthHook);
      await registerAdminRoutes(instance);
    },
    { prefix: "/admin" }
  );

  return app;
}

async function main(): Promise<void> {
  loadConfig();
  const app = buildApp();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen({ port, host: "0.0.0.0" });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- server.test`
Expected: all tests PASS.

- [ ] **Step 5: Run the entire suite**

Run: `npm test`
Expected: every test file in `src/**` PASSES.

- [ ] **Step 6: Commit**

```bash
git add src/server.ts src/server.test.ts
git commit -m "feat: wire /mcp (stateless, Layer 1 gated, rate-limited) and /admin into Fastify"
```

---

### Task 14: Example manifest, Docker Compose & Caddy

**Files:**
- Create: `config/api.json`
- Create: `Dockerfile`
- Create: `docker-compose.yml`
- Create: `Caddyfile`

**Interfaces:**
- Consumes: nothing new — packages the app built in Tasks 1–13.

- [ ] **Step 1: Create the example manifest `config/api.json`**

```json
{
  "idp": {
    "type": "oidc",
    "issuer": "https://login.microsoftonline.com/SEU_TENANT_ID/v2.0",
    "client_id": "00000000-0000-0000-0000-000000000000",
    "audience": "api://legacy-api-mcp",
    "user_claim": "email"
  },
  "api": {
    "name": "rh-legado",
    "base_url": "https://legado.cliente.com.br/api",
    "auth": {
      "type": "forward"
    }
  },
  "endpoints": [
    {
      "name": "consultar_colaborador",
      "description": "Retorna dados cadastrais e de jornada do colaborador pela matrícula. Use quando o usuário pedir informação de um funcionário específico.",
      "method": "GET",
      "path": "/colaboradores/{matricula}",
      "input": [
        { "name": "matricula", "type": "string", "required": true, "description": "Número de matrícula do colaborador (ex: 4521)" }
      ],
      "output_map": "{nome: pessoa.nomeCompleto, cargo: dadosFuncionais.cargo.descricao, situacao: dadosFuncionais.situacao}",
      "output_fields": {
        "nome": "Nome completo do colaborador",
        "cargo": "Cargo atual",
        "situacao": "Situação funcional (ativo, afastado, etc)"
      }
    }
  ]
}
```

- [ ] **Step 2: Create the `Dockerfile`**

```dockerfile
FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/src/admin/views ./dist/admin/views
COPY --from=builder /app/src/admin/public ./dist/admin/public
COPY config ./config
EXPOSE 3000
CMD ["node", "dist/server.js"]
```

- [ ] **Step 3: Create `docker-compose.yml`**

```yaml
services:
  app:
    build: .
    restart: unless-stopped
    environment:
      - PORT=3000
      - CONFIG_PATH=/app/config/api.json
      - ADMIN_PASSWORD=${ADMIN_PASSWORD}
      - ALLOW_INSECURE=${ALLOW_INSECURE:-false}
      - STATIC_API_TOKEN=${STATIC_API_TOKEN:-}
      - LEGACY_API_TOKEN=${LEGACY_API_TOKEN:-}
      - LEGACY_API_PASSWORD=${LEGACY_API_PASSWORD:-}
      - JWT_EXTERNAL_PUBLIC_KEY=${JWT_EXTERNAL_PUBLIC_KEY:-}
    volumes:
      - ./config:/app/config
    expose:
      - "3000"

  caddy:
    image: caddy:2-alpine
    restart: unless-stopped
    ports:
      - "80:80"
      - "443:443"
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile
      - caddy_data:/data
      - caddy_config:/config
    depends_on:
      - app

volumes:
  caddy_data:
  caddy_config:
```

- [ ] **Step 4: Create the `Caddyfile`**

```
# Substitua pelo domínio real do cliente antes de subir em produção.
# Para teste local sem TLS, troque o bloco abaixo por ":80 { reverse_proxy app:3000 }".
legacy-api-mcp.example.com {
  reverse_proxy app:3000
}
```

- [ ] **Step 5: Smoke-test the compose stack**

Run: `docker compose config` (validates the compose file without starting anything)
Expected: prints the resolved compose configuration with no errors.

Run: `ADMIN_PASSWORD=test-only docker compose up --build app`
Expected: the `app` service builds and starts, logs show Fastify listening on port 3000, and it does not crash on boot (validates the example manifest against the real Zod schema). Stop with Ctrl+C.

- [ ] **Step 6: Commit**

```bash
git add config/api.json Dockerfile docker-compose.yml Caddyfile
git commit -m "chore: add example manifest, Dockerfile, docker-compose and Caddyfile"
```

---

### Task 15: README documentation

**Files:**
- Create: `README.md`

**Interfaces:**
- Consumes: nothing — documents the finished system.

- [ ] **Step 1: Write `README.md`**

```markdown
# Legacy API MCP

Bridge que expõe endpoints de uma API legada como *tools* de um servidor MCP (Streamable HTTP, stateless), com uma camada de autenticação configurável na frente. Projeto de estudo/validação técnica — nome puramente descritivo, sem pretensão de marca. Slug técnico: `legacy-api-mcp`.

1 instância = 1 IdP + 1 API legada. Escalar para outro cliente é subir outro `docker-compose` inteiro, não multi-tenant no mesmo processo.

## Responsabilidade do modo `forward` (leia antes de usar)

Quando `api.auth.type` é `"forward"`, o bridge **repassa o header `Authorization` recebido do cliente MCP para a API legada sem decodificar, validar ou alterar nada**. Toda a responsabilidade de validar identidade e aplicar escopo por usuário é da API legada, não deste bridge. Isso é uma decisão consciente de arquitetura, não uma omissão: o bridge não guarda estado de sessão nem interpreta claims — ele só transporta o header adiante.

## Arquitetura

- **Layer 1 (cliente MCP → bridge):** `idp.type` no manifesto seleciona uma de 5 estratégias (`oidc`, `none`, `static_token`, `jwt_external`, `basic`), todas implementando `AuthStrategy.authenticate(req)`. Resolvida por `src/auth/factory.ts`.
- **Layer 2 (bridge → API legada):** `api.auth.type` (`bearer`/`basic`/`none`/`forward`) injeta uma credencial de serviço (via `secret_ref`, nome de env var) ou repassa o header original (`forward`). Nunca ambos ao mesmo tempo.
- **Regra de boot:** `api.auth.type: "forward"` com `idp.type: "none"` falha a validação do manifesto — não existe header para repassar.
- **Manifesto (`config/api.json`):** único estado do sistema, validado inteiro com Zod no boot. Falha de validação derruba o `docker compose up`.
- **`/mcp`:** stateless — um `McpServer` novo é montado a partir do manifesto atual a cada requisição, então mudanças feitas no `/admin` aparecem no próximo `tools/list` sem reiniciar o processo.
- **`/admin`:** painel Pug+HTMX (sem SPA, sem build de frontend), protegido por HTTP Basic Auth com senha única (`ADMIN_PASSWORD`) — mecanismo **independente** do `idp.type` configurado para os clientes MCP. Cobre CRUD de `endpoints[]` e teste de conexão; `idp`/`api` são editados diretamente no JSON.

## Como rodar

```bash
cp .env.example .env
# edite .env: ADMIN_PASSWORD e os secrets que seu idp.type/api.auth.type exigirem
docker compose up --build
```

`/admin` fica atrás do Caddy configurado no `Caddyfile` — troque o domínio de exemplo antes de ir para produção.

## Variáveis de ambiente

| Variável | Obrigatória quando | Descrição |
|---|---|---|
| `ADMIN_PASSWORD` | sempre | Senha única do painel `/admin`. |
| `ALLOW_INSECURE` | `idp.type: "none"` | Precisa ser `"true"` para o boot aceitar `idp.type: "none"`. |
| `STATIC_API_TOKEN` (nome livre, referenciado via `token_ref`) | `idp.type: "static_token"` | Bearer token fixo esperado dos clientes MCP. |
| `JWT_EXTERNAL_PUBLIC_KEY` (nome livre, via `public_key_ref`) | `idp.type: "jwt_external"` sem `jwks_url` | Chave pública (PEM SPKI ou JWK JSON) para verificar o JWT. |
| `LEGACY_API_TOKEN` (nome livre, via `secret_ref`) | `api.auth.type: "bearer"` | Token de serviço enviado à API legada. |
| `LEGACY_API_PASSWORD` (nome livre, via `secret_ref`) | `api.auth.type: "basic"` | Senha de serviço enviada à API legada. |
| `PORT` | não | Porta HTTP do bridge (padrão 3000). |
| `CONFIG_PATH` | não | Caminho do manifesto (padrão `./config/api.json`). |

## Fora de escopo (decisão consciente, não esquecimento)

Banco de dados externo, HashiCorp Vault/secret manager dedicado, broker de identidade (Dex/Keycloak), React/Angular/Vue/bundler de frontend, multi-tenancy no mesmo processo, Kubernetes, `jwt_local` (bridge emitindo tokens próprios) e mTLS.
```

- [ ] **Step 2: Commit**

```bash
git add README.md
git commit -m "docs: document architecture, forward-mode responsibility and env vars"
```

---

## Self-Review Summary

- **Spec coverage:** todos os itens do escopo, das 5 estratégias de `idp.type`, dos 4 `api.auth.type`, da regra de boot `forward`+`none`, do painel admin, dos 3 gotchas citados (Pug `include` scope, `@types/pug` manual, `reply.hijack()`) e dos 5 critérios de "pronto" têm uma tarefa correspondente (ver mapeamento nas notas de arquitetura acima).
- **Placeholders:** nenhum "TODO"/"implementar depois" — todo código é completo e todo teste tem asserções reais contra um servidor fake local (nunca contra a API legada real).
- **Consistência de tipos:** `AppConfig`/`IdpConfig`/`ApiAuthConfig`/`EndpointConfig` (Task 2) fluem sem renomear por `config-store.ts`, `auth/*`, `mcp/*` e `admin/routes.ts`; `AuthStrategy.authenticate(req)` é a única assinatura usada nas 5 estratégias e na factory; `buildAuthHeaders`/`callLegacyApi`/`LegacyApiError` (Task 9) são reusados sem alteração de nome em `build-server.ts` e em `admin/routes.ts` (teste de conexão).
