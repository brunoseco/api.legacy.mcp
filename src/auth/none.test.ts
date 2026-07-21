import { describe, expect, it } from "vitest";
import type { FastifyRequest } from "fastify";
import { NoneAuthStrategy } from "./none.js";

describe("NoneAuthStrategy", () => {
  it("always authenticates", async () => {
    const strategy = new NoneAuthStrategy();
    const result = await strategy.authenticate({} as FastifyRequest);
    expect(result.authenticated).toBe(true);
  });
});
