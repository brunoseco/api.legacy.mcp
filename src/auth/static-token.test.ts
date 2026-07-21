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
