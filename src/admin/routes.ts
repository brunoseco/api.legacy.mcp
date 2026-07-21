import type { FastifyInstance, FastifyRequest } from "fastify";
import { getConfig, saveConfig } from "../config-store.js";
import { endpointSchema } from "../schema.js";
import { buildAuthHeaders } from "../mcp/call-legacy-api.js";

interface EndpointFormBody {
  name: string;
  description: string;
  method: string;
  path: string;
  input_json?: string;
  output_map: string;
  output_fields_json?: string;
}

function isSameOrigin(request: FastifyRequest): boolean {
  const host = request.headers.host;
  if (!host) return false;
  const origin = request.headers.origin;
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  const referer = request.headers.referer;
  if (referer) {
    try {
      return new URL(referer).host === host;
    } catch {
      return false;
    }
  }
  // No Origin/Referer at all — typical of non-browser clients (curl, scripts).
  // Basic Auth still gates access; don't block legitimate API-style usage.
  return true;
}

export async function registerAdminRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", async (request, reply) => {
    if (!isSameOrigin(request)) {
      reply.code(403).send({ error: "cross-origin request rejected" });
    }
  });

  app.get("/", async (_request, reply) => {
    const config = getConfig();
    return reply.view("index.pug", { config });
  });

  app.post<{ Body: EndpointFormBody }>("/endpoints", async (request, reply) => {
    const config = getConfig();
    let input: unknown[] = [];
    let outputFields: Record<string, string> = {};
    try {
      input = request.body.input_json ? JSON.parse(request.body.input_json) : [];
      outputFields = request.body.output_fields_json ? JSON.parse(request.body.output_fields_json) : {};
    } catch {
      return reply.code(422).view("partials/error.pug", { message: "JSON inválido em input ou output_fields" });
    }

    const parsed = endpointSchema.safeParse({
      name: request.body.name,
      description: request.body.description,
      method: request.body.method,
      path: request.body.path,
      input,
      output_map: request.body.output_map,
      output_fields: outputFields,
    });

    if (!parsed.success) {
      const message = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
      return reply.code(422).view("partials/error.pug", { message });
    }

    if (config.endpoints.some((existing) => existing.name === parsed.data.name)) {
      return reply.code(422).view("partials/error.pug", { message: `Endpoint "${parsed.data.name}" já existe` });
    }

    config.endpoints.push(parsed.data);
    saveConfig(config);
    return reply.view("partials/endpoint-list.pug", { endpoints: config.endpoints });
  });

  app.post<{ Params: { name: string } }>("/endpoints/:name/delete", async (request, reply) => {
    const config = getConfig();
    config.endpoints = config.endpoints.filter((existing) => existing.name !== request.params.name);
    saveConfig(config);
    return reply.view("partials/endpoint-list.pug", { endpoints: config.endpoints });
  });

  app.post("/test-connection", async (_request, reply) => {
    const config = getConfig();
    if (config.api.auth.type === "forward") {
      return reply.view("partials/test-result.pug", {
        ok: false,
        message: "Modo forward: não há um Authorization de exemplo para repassar. Teste com uma chamada de tool real.",
      });
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    const startedAt = Date.now();
    try {
      const headers = buildAuthHeaders(config.api.auth);
      const response = await fetch(config.api.base_url, { headers, signal: controller.signal });
      return reply.view("partials/test-result.pug", {
        ok: response.ok,
        message: `HTTP ${response.status} em ${Date.now() - startedAt}ms`,
      });
    } catch (err) {
      return reply.view("partials/test-result.pug", { ok: false, message: (err as Error).message });
    } finally {
      clearTimeout(timeout);
    }
  });
}
