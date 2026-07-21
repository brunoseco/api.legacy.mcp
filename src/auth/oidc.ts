import * as jose from "jose";
import type { FastifyRequest } from "fastify";
import type { IdpConfig } from "../schema.js";
import type { AuthResult, AuthStrategy } from "./types.js";

type OidcIdpConfig = Extract<IdpConfig, { type: "oidc" }>;

interface DiscoveryDocument {
  issuer: string;
  jwks_uri: string;
}

export class OidcAuthStrategy implements AuthStrategy {
  private jwksPromise?: Promise<ReturnType<typeof jose.createRemoteJWKSet>>;

  constructor(private readonly config: OidcIdpConfig) {}

  private resolveJwks() {
    if (!this.jwksPromise) {
      const promise = (async () => {
        const base = this.config.issuer.endsWith("/") ? this.config.issuer : `${this.config.issuer}/`;
        const discoveryUrl = new URL(".well-known/openid-configuration", base);
        const response = await fetch(discoveryUrl);
        if (!response.ok) {
          throw new Error(`Falha ao buscar discovery document OIDC em ${discoveryUrl}: HTTP ${response.status}`);
        }
        const discovery = (await response.json()) as DiscoveryDocument;
        if (discovery.issuer !== this.config.issuer) {
          throw new Error("Discovery document OIDC retornou issuer diferente do configurado");
        }
        const issuerUrl = new URL(this.config.issuer);
        const jwksUrl = new URL(discovery.jwks_uri);
        if (jwksUrl.origin !== issuerUrl.origin) {
          throw new Error("jwks_uri do discovery document deve ser do mesmo origin do issuer");
        }
        return jose.createRemoteJWKSet(jwksUrl);
      })();
      // Cache the promise optimistically, but evict it on rejection so a
      // transient discovery-endpoint failure (cold start, DNS blip, momentary
      // 5xx) doesn't permanently wedge authentication for the process
      // lifetime — the next request gets a fresh attempt instead of reusing
      // a forever-rejected promise. Attaching .catch() here marks the
      // rejection as handled from Node's perspective; the original
      // `await this.resolveJwks()` call site still observes and propagates it.
      promise.catch(() => {
        if (this.jwksPromise === promise) {
          this.jwksPromise = undefined;
        }
      });
      this.jwksPromise = promise;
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
      const raw = payload[this.config.user_claim];
      if (typeof raw !== "string" || raw.length === 0) {
        return { authenticated: false };
      }
      return { authenticated: true, userId: raw, claims: payload };
    } catch {
      return { authenticated: false };
    }
  }
}
