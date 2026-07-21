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

  it("POST /endpoints succeeds when Origin matches the request Host (same-origin)", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/endpoints",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        host: "admin.local",
        origin: "http://admin.local",
      },
      payload: new URLSearchParams({
        name: "mesmo_origin",
        description: "d",
        method: "GET",
        path: "/x",
        output_map: "@",
      }).toString(),
    });
    expect(response.statusCode).toBe(200);
    expect(loadConfig(configPath).endpoints).toHaveLength(1);
  });

  it("POST /endpoints rejects a cross-origin Origin header with 403", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/endpoints",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        host: "admin.local",
        origin: "http://evil.example.com",
      },
      payload: new URLSearchParams({
        name: "deveria_ser_bloqueado",
        description: "d",
        method: "GET",
        path: "/x",
        output_map: "@",
      }).toString(),
    });
    expect(response.statusCode).toBe(403);
    expect(loadConfig(configPath).endpoints).toHaveLength(0);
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
