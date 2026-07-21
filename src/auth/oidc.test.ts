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
  let privateKey: jose.KeyLike;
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

  it("rejects a token missing the configured user_claim", async () => {
    const token = await new jose.SignJWT({ sub: "colaborador-sem-email" })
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
    expect(result.authenticated).toBe(false);
  });

  it("rejects a token whose user_claim is not a string", async () => {
    const token = await new jose.SignJWT({ email: 12345 })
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
    expect(result.authenticated).toBe(false);
  });

  it("rejects when the discovery document's issuer does not match the configured issuer", async () => {
    const mismatchedIdp = Fastify();
    mismatchedIdp.get("/mismatched/.well-known/openid-configuration", async () => ({
      issuer: `${issuer}/some-other-issuer`,
      jwks_uri: `${issuer}/tenant/v2.0/jwks.json`,
    }));
    const mismatchedIssuer = await mismatchedIdp.listen({ port: 0 });

    try {
      const token = await new jose.SignJWT({ email: "colaborador@cliente.com" })
        .setProtectedHeader({ alg: "RS256", kid: "test-key" })
        .setIssuer(`${mismatchedIssuer}/mismatched`)
        .setAudience("api://minha-app")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);

      const strategy = new OidcAuthStrategy({
        type: "oidc",
        issuer: `${mismatchedIssuer}/mismatched`,
        client_id: "abc",
        audience: "api://minha-app",
        user_claim: "email",
        algorithms: ["RS256"],
      });

      const result = await strategy.authenticate(requestWithAuth(`Bearer ${token}`));
      expect(result.authenticated).toBe(false);
    } finally {
      await mismatchedIdp.close();
    }
  });

  it("rejects when the discovery document's jwks_uri is on a different origin than the issuer", async () => {
    const redirectingIdp = Fastify();
    let redirectingIssuer: string;
    redirectingIdp.get("/redirect/.well-known/openid-configuration", async () => ({
      issuer: `${redirectingIssuer}/redirect`,
      jwks_uri: "http://attacker.example.com/jwks.json",
    }));
    redirectingIssuer = await redirectingIdp.listen({ port: 0 });

    try {
      const token = await new jose.SignJWT({ email: "colaborador@cliente.com" })
        .setProtectedHeader({ alg: "RS256", kid: "test-key" })
        .setIssuer(`${redirectingIssuer}/redirect`)
        .setAudience("api://minha-app")
        .setIssuedAt()
        .setExpirationTime("5m")
        .sign(privateKey);

      const strategy = new OidcAuthStrategy({
        type: "oidc",
        issuer: `${redirectingIssuer}/redirect`,
        client_id: "abc",
        audience: "api://minha-app",
        user_claim: "email",
        algorithms: ["RS256"],
      });

      const result = await strategy.authenticate(requestWithAuth(`Bearer ${token}`));
      expect(result.authenticated).toBe(false);
    } finally {
      await redirectingIdp.close();
    }
  });
});
