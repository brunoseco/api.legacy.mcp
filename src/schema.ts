import { z } from "zod";

export const oidcIdpSchema = z.object({
  type: z.literal("oidc"),
  issuer: z.string().url(),
  client_id: z.string().min(1),
  audience: z.string().min(1),
  user_claim: z.string().min(1).default("sub"),
  algorithms: z.array(z.string()).min(1).default(["RS256"]),
});

export const noneIdpSchema = z.object({
  type: z.literal("none"),
});

export const staticTokenIdpSchema = z.object({
  type: z.literal("static_token"),
  token_ref: z.string().min(1),
});

export const jwtExternalIdpSchema = z.object({
  type: z.literal("jwt_external"),
  jwks_url: z.string().url().optional(),
  public_key_ref: z.string().min(1).optional(),
  issuer: z.string().min(1).optional(),
  audience: z.string().min(1).optional(),
  algorithms: z.array(z.string()).min(1),
  user_claim: z.string().min(1).optional(),
});

export const basicUserSchema = z.object({
  username: z.string().min(1),
  password_hash: z.string().min(1),
});

export const basicIdpSchema = z.object({
  type: z.literal("basic"),
  users: z.array(basicUserSchema).min(1),
});

export const idpSchema = z.discriminatedUnion("type", [
  oidcIdpSchema,
  noneIdpSchema,
  staticTokenIdpSchema,
  jwtExternalIdpSchema,
  basicIdpSchema,
]);

export type IdpConfig = z.infer<typeof idpSchema>;

export const bearerApiAuthSchema = z.object({
  type: z.literal("bearer"),
  secret_ref: z.string().min(1),
});

export const basicApiAuthSchema = z.object({
  type: z.literal("basic"),
  username: z.string().min(1),
  secret_ref: z.string().min(1),
});

export const noneApiAuthSchema = z.object({
  type: z.literal("none"),
});

export const forwardApiAuthSchema = z.object({
  type: z.literal("forward"),
});

export const apiAuthSchema = z.discriminatedUnion("type", [
  bearerApiAuthSchema,
  basicApiAuthSchema,
  noneApiAuthSchema,
  forwardApiAuthSchema,
]);

export type ApiAuthConfig = z.infer<typeof apiAuthSchema>;

export const endpointInputParamSchema = z.object({
  name: z.string().regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, "nome de parâmetro inválido"),
  type: z.enum(["string", "number", "boolean"]),
  required: z.boolean(),
  description: z.string().min(1),
});

export const endpointSchema = z.object({
  name: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, "nome de tool inválido"),
  description: z.string().min(1),
  method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
  path: z.string().min(1),
  input: z.array(endpointInputParamSchema).default([]),
  output_map: z.string().min(1),
  output_fields: z.record(z.string(), z.string()).default({}),
});

export type EndpointConfig = z.infer<typeof endpointSchema>;

export const apiConfigSchema = z.object({
  name: z.string().min(1),
  base_url: z.string().url(),
  auth: apiAuthSchema,
});

export const appConfigSchema = z
  .object({
    idp: idpSchema,
    api: apiConfigSchema,
    endpoints: z.array(endpointSchema).default([]),
  })
  .superRefine((config, ctx) => {
    if (config.idp.type === "none" && config.api.auth.type === "forward") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          'Combinação inválida: api.auth.type "forward" exige idp.type diferente de "none" (não existe header de Authorization para repassar).',
        path: ["api", "auth", "type"],
      });
    }
    if (config.idp.type === "jwt_external" && Boolean(config.idp.jwks_url) === Boolean(config.idp.public_key_ref)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "jwt_external requer exatamente um entre jwks_url e public_key_ref",
        path: ["idp", "jwks_url"],
      });
    }
    const seen = new Set<string>();
    config.endpoints.forEach((endpoint, index) => {
      if (seen.has(endpoint.name)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Nome de endpoint duplicado: "${endpoint.name}"`,
          path: ["endpoints", index, "name"],
        });
      }
      seen.add(endpoint.name);
    });
  });

export type AppConfig = z.infer<typeof appConfigSchema>;
