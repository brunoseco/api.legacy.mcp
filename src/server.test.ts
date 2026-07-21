import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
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

  it("responds with a 500 instead of hanging when the mcp transport fails mid-request", async () => {
    const handleRequestSpy = vi
      .spyOn(StreamableHTTPServerTransport.prototype, "handleRequest")
      .mockRejectedValueOnce(new Error("simulated transport failure"));

    try {
      const response = await fetch(`${appBaseUrl}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer valid-token" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      });
      expect(response.status).toBe(500);
      const body = await response.json();
      expect(body).toEqual({ jsonrpc: "2.0", error: { code: -32603, message: "internal server error" }, id: null });
    } finally {
      handleRequestSpy.mockRestore();
    }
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
