import type { FastifyRequest } from "fastify";
import { requireEnv } from "../config-store.js";
import { timingSafeEqualString } from "../crypto-utils.js";
import type { AuthResult, AuthStrategy } from "./types.js";

export class StaticTokenAuthStrategy implements AuthStrategy {
  constructor(private readonly tokenRef: string) {}

  async authenticate(req: FastifyRequest): Promise<AuthResult> {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return { authenticated: false };
    }
    const provided = header.slice("Bearer ".length);
    const expected = requireEnv(this.tokenRef);
    return { authenticated: timingSafeEqualString(provided, expected) };
  }
}
