import bcrypt from "bcryptjs";
import type { FastifyRequest } from "fastify";
import type { IdpConfig } from "../schema.js";
import type { AuthResult, AuthStrategy } from "./types.js";
import { timingSafeEqualString } from "../crypto-utils.js";

type BasicIdpConfig = Extract<IdpConfig, { type: "basic" }>;

export class BasicAuthStrategy implements AuthStrategy {
  constructor(private readonly config: BasicIdpConfig) {}

  async authenticate(req: FastifyRequest): Promise<AuthResult> {
    const header = req.headers.authorization;
    if (!header?.startsWith("Basic ")) {
      return { authenticated: false };
    }
    const decoded = Buffer.from(header.slice("Basic ".length), "base64").toString("utf-8");
    const separatorIndex = decoded.indexOf(":");
    if (separatorIndex === -1) {
      return { authenticated: false };
    }
    const username = decoded.slice(0, separatorIndex);
    const password = decoded.slice(separatorIndex + 1);

    const user = this.config.users.find((candidate) => timingSafeEqualString(candidate.username, username));
    if (!user) {
      return { authenticated: false };
    }

    const matches = await bcrypt.compare(password, user.password_hash);
    return matches ? { authenticated: true, userId: username } : { authenticated: false };
  }
}
