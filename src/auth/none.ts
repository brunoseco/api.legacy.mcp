import type { FastifyRequest } from "fastify";
import type { AuthResult, AuthStrategy } from "./types.js";

export class NoneAuthStrategy implements AuthStrategy {
  async authenticate(_req: FastifyRequest): Promise<AuthResult> {
    return { authenticated: true };
  }
}
