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
