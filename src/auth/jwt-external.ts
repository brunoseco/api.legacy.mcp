import * as jose from "jose";
import type { FastifyRequest } from "fastify";
import { requireEnv } from "../config-store.js";
import type { IdpConfig } from "../schema.js";
import type { AuthResult, AuthStrategy } from "./types.js";

type JwtExternalIdpConfig = Extract<IdpConfig, { type: "jwt_external" }>;

export class JwtExternalAuthStrategy implements AuthStrategy {
  private readonly jwks?: ReturnType<typeof jose.createRemoteJWKSet>;
  private keyPromise?: ReturnType<typeof jose.importSPKI> | ReturnType<typeof jose.importJWK>;

  constructor(private readonly config: JwtExternalIdpConfig) {
    if (config.jwks_url) {
      this.jwks = jose.createRemoteJWKSet(new URL(config.jwks_url));
    }
  }

  private resolveStaticKey() {
    if (!this.keyPromise) {
      const raw = requireEnv(this.config.public_key_ref as string);
      this.keyPromise = raw.trim().startsWith("{")
        ? jose.importJWK(JSON.parse(raw), this.config.algorithms[0])
        : jose.importSPKI(raw, this.config.algorithms[0]);
    }
    return this.keyPromise;
  }

  async authenticate(req: FastifyRequest): Promise<AuthResult> {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return { authenticated: false };
    }
    const token = header.slice("Bearer ".length);
    const options = {
      algorithms: this.config.algorithms,
      issuer: this.config.issuer,
      audience: this.config.audience,
    };
    if (!this.jwks) {
      // Resolve (and cache) the static key outside the try block: a missing
      // env var or malformed key material must throw immediately, not be
      // reported as an ordinary authentication failure.
      await this.resolveStaticKey();
    }
    try {
      const { payload } = this.jwks
        ? await jose.jwtVerify(token, this.jwks, options)
        : await jose.jwtVerify(token, await this.resolveStaticKey(), options);
      const userId = this.config.user_claim ? String(payload[this.config.user_claim] ?? "") : undefined;
      return { authenticated: true, userId, claims: payload };
    } catch {
      return { authenticated: false };
    }
  }
}
