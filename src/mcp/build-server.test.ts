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
