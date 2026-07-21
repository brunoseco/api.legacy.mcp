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
  // trustProxy: 1 — trust only the immediate upstream hop (Caddy inside the
  // compose network), not the whole X-Forwarded-For chain. `true` would trust
  // every hop and use the left-most (client-claimed) address, which anyone
  // can forge before it reaches Caddy — defeating rate limiting instead of
  // fixing it. Trusting exactly one hop means Fastify uses the address Caddy
  // itself observed, ignoring anything a client tried to prepend.
  const app = Fastify({ logger: true, trustProxy: 1 });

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

      // Once hijacked, Fastify no longer manages this response: if the client
      // disconnects (or the request completes normally) the underlying socket
      // still emits "close", so that's the one place we can reliably release
      // the transport/server instead of leaking them until a network timeout.
      reply.raw.on("close", () => {
        transport.close().catch((err) => request.log.error(err, "error closing mcp transport"));
        server.close().catch((err) => request.log.error(err, "error closing mcp server"));
      });

      try {
        await server.connect(transport);
        await transport.handleRequest(request.raw, reply.raw, request.body);
      } catch (err) {
        request.log.error(err, "error handling mcp request");
        if (reply.raw.writableEnded) {
          return;
        }
        if (!reply.raw.headersSent) {
          reply.raw.writeHead(500, { "content-type": "application/json" });
          reply.raw.end(
            JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "internal server error" }, id: null })
          );
        } else {
          // Response already started (e.g. mid-stream); can't send a fresh
          // JSON-RPC error body, just terminate so the socket doesn't hang.
          reply.raw.end();
        }
      }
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
