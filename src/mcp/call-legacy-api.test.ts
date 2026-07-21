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
