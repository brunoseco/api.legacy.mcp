import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { AppConfig, EndpointConfig } from "../schema.js";
import { callLegacyApi, LegacyApiError } from "./call-legacy-api.js";

function zodForParam(type: "string" | "number" | "boolean"): z.ZodTypeAny {
  switch (type) {
    case "string":
      return z.string();
    case "number":
      return z.number();
    case "boolean":
      return z.boolean();
  }
}

function buildInputShape(endpoint: EndpointConfig): Record<string, z.ZodTypeAny> {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const param of endpoint.input) {
    const base = zodForParam(param.type).describe(param.description);
    shape[param.name] = param.required ? base : base.optional();
  }
  return shape;
}

export interface BuildMcpServerContext {
  forwardAuthHeader?: string;
}

export function buildMcpServer(config: AppConfig, ctx: BuildMcpServerContext = {}): McpServer {
  const server = new McpServer({ name: config.api.name, version: "1.0.0" });

  for (const endpoint of config.endpoints) {
    server.registerTool(
      endpoint.name,
      {
        description: endpoint.description,
        inputSchema: z.object(buildInputShape(endpoint)),
      },
      async (args) => {
        try {
          const result = await callLegacyApi({
            baseUrl: config.api.base_url,
            auth: config.api.auth,
            endpoint,
            args,
            forwardAuthHeader: ctx.forwardAuthHeader,
          });
          return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
        } catch (err) {
          const message = err instanceof LegacyApiError ? err.message : (err as Error).message;
          return { content: [{ type: "text", text: message }], isError: true };
        }
      }
    );
  }

  return server;
}
