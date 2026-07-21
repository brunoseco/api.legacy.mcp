import type { IdpConfig } from "../schema.js";
import type { AuthStrategy } from "./types.js";
import { NoneAuthStrategy } from "./none.js";
import { StaticTokenAuthStrategy } from "./static-token.js";
import { BasicAuthStrategy } from "./basic.js";
import { JwtExternalAuthStrategy } from "./jwt-external.js";
import { OidcAuthStrategy } from "./oidc.js";

export function createAuthStrategy(config: IdpConfig): AuthStrategy {
  switch (config.type) {
    case "none":
      return new NoneAuthStrategy();
    case "static_token":
      return new StaticTokenAuthStrategy(config.token_ref);
    case "basic":
      return new BasicAuthStrategy(config);
    case "jwt_external":
      return new JwtExternalAuthStrategy(config);
    case "oidc":
      return new OidcAuthStrategy(config);
    default: {
      const exhaustiveCheck: never = config;
      throw new Error(`idp.type desconhecido: ${JSON.stringify(exhaustiveCheck)}`);
    }
  }
}
