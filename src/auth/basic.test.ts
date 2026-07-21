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
