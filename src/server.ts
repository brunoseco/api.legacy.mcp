import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify, { type FastifyInstance } from "fastify";
import formbody from "@fastify/formbody";
import fastifyView from "@fastify/view";
import fastifyStatic from "@fastify/static";
import rateLimit from "@fastify/rate-limit";
import pug from "pug";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { loadConfig, getConfig, requireEnv } from "./config-store.js";
import { createAuthStrategy } from "./auth/factory.js";
import { buildMcpServer } from "./mcp/build-server.js";
import { adminAuthHook } from "./admin/auth.js";
import { registerAdminRoutes } from "./admin/routes.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function buildApp(): FastifyInstance {
  const app = Fastify({ logger: true, trustProxy: true });

  app.register(formbody);
  app.register(fastifyView, { engine: { pug }, root: path.join(__dirname, "admin/views") });
  app.register(fastifyStatic, { root: path.join(__dirname, "admin/public"), prefix: "/admin/public/" });

  app.register(async (instance) => {
    await instance.register(rateLimit, { max: 20, timeWindow: "1 minute" });

    // Built once per app instance (not per-request): jwt_external/oidc strategies
    // memoize their key/JWKS fetches internally, and idp config never changes at
    // runtime (only endpoints[] does, via admin CRUD), so there is no benefit to
    // rebuilding this per-request — only added latency and IdP load.
    const strategy = createAuthStrategy(getConfig().idp);

    instance.addHook("preHandler", async (request, reply) => {
      let result;
      try {
        result = await strategy.authenticate(request);
      } catch (err) {
        request.log.error(err, "auth strategy configuration error");
        reply.code(500).send({ error: "internal server error" });
        return;
      }
      if (!result.authenticated) {
        reply.code(401).send({ error: "unauthorized" });
      }
    });

    instance.post("/mcp", async (request, reply) => {
      const config = getConfig();
      const server = buildMcpServer(config, { forwardAuthHeader: request.headers.authorization });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      reply.hijack();
      await server.connect(transport);
      await transport.handleRequest(request.raw, reply.raw, request.body);
    });
  });

  app.register(
    async (instance) => {
      instance.addHook("preHandler", adminAuthHook);
      await registerAdminRoutes(instance);
    },
    { prefix: "/admin" }
  );

  return app;
}

async function main(): Promise<void> {
  loadConfig();
  requireEnv("ADMIN_PASSWORD");
  const app = buildApp();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen({ port, host: "0.0.0.0" });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
