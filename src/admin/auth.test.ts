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
