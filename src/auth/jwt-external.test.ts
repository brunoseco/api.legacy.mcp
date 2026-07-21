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

  it("rejects a token signed with a different key (signature mismatch)", async () => {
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

  it("rejects a token signed with an algorithm outside the whitelist", async () => {
    const { publicKey } = await jose.generateKeyPair("ES256");
    process.env.TEST_JWT_PUBLIC_KEY = JSON.stringify(await jose.exportJWK(publicKey));

    const secret = new TextEncoder().encode("some-hmac-secret-unrelated-to-the-es256-key");
    const forged = await new jose.SignJWT({ sub: "attacker" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(secret);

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
