import * as jose from "jose";
import type { FastifyRequest } from "fastify";
import type { IdpConfig } from "../schema.js";
import type { AuthResult, AuthStrategy } from "./types.js";

type OidcIdpConfig = Extract<IdpConfig, { type: "oidc" }>;

interface DiscoveryDocument {
  jwks_uri: string;
}

export class OidcAuthStrategy implements AuthStrategy {
  private jwksPromise?: Promise<ReturnType<typeof jose.createRemoteJWKSet>>;

  constructor(private readonly config: OidcIdpConfig) {}

  private resolveJwks() {
    if (!this.jwksPromise) {
      this.jwksPromise = (async () => {
        const base = this.config.issuer.endsWith("/") ? this.config.issuer : `${this.config.issuer}/`;
        const discoveryUrl = new URL(".well-known/openid-configuration", base);
        const response = await fetch(discoveryUrl);
        if (!response.ok) {
          throw new Error(`Falha ao buscar discovery document OIDC em ${discoveryUrl}: HTTP ${response.status}`);
        }
        const discovery = (await response.json()) as DiscoveryDocument;
        return jose.createRemoteJWKSet(new URL(discovery.jwks_uri));
      })();
    }
    return this.jwksPromise;
  }

  async authenticate(req: FastifyRequest): Promise<AuthResult> {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return { authenticated: false };
    }
    const token = header.slice("Bearer ".length);
    try {
      const jwks = await this.resolveJwks();
      const { payload } = await jose.jwtVerify(token, jwks, {
        algorithms: this.config.algorithms,
        issuer: this.config.issuer,
        audience: this.config.audience,
      });
      const userId = String(payload[this.config.user_claim] ?? "");
      return { authenticated: true, userId, claims: payload };
    } catch {
      return { authenticated: false };
    }
  }
}
