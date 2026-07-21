// src/auth/factory.test.ts
import { describe, expect, it } from "vitest";
import { createAuthStrategy } from "./factory.js";
import { NoneAuthStrategy } from "./none.js";
import { StaticTokenAuthStrategy } from "./static-token.js";
import { BasicAuthStrategy } from "./basic.js";
import { JwtExternalAuthStrategy } from "./jwt-external.js";
import { OidcAuthStrategy } from "./oidc.js";

describe("createAuthStrategy", () => {
  it("resolves none", () => {
    expect(createAuthStrategy({ type: "none" })).toBeInstanceOf(NoneAuthStrategy);
  });

  it("resolves static_token", () => {
    expect(createAuthStrategy({ type: "static_token", token_ref: "X" })).toBeInstanceOf(StaticTokenAuthStrategy);
  });

  it("resolves basic", () => {
    expect(createAuthStrategy({ type: "basic", users: [] })).toBeInstanceOf(BasicAuthStrategy);
  });

  it("resolves jwt_external", () => {
    expect(
      createAuthStrategy({ type: "jwt_external", jwks_url: "https://x.example.com/jwks.json", algorithms: ["RS256"] })
    ).toBeInstanceOf(JwtExternalAuthStrategy);
  });

  it("resolves oidc", () => {
    expect(
      createAuthStrategy({
        type: "oidc",
        issuer: "https://issuer.example.com",
        client_id: "abc",
        audience: "aud",
        user_claim: "sub",
        algorithms: ["RS256"],
      })
    ).toBeInstanceOf(OidcAuthStrategy);
  });
});
