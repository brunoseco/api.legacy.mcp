import type { FastifyRequest } from "fastify";

export interface AuthResult {
  authenticated: boolean;
  userId?: string;
  claims?: Record<string, unknown>;
}

export interface AuthStrategy {
  authenticate(req: FastifyRequest): Promise<AuthResult>;
}
