import jmespath from "jmespath";
import type { ApiAuthConfig, EndpointConfig } from "../schema.js";
import { requireEnv } from "../config-store.js";

export class LegacyApiError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly body?: unknown
  ) {
    super(message);
  }
}

export function buildAuthHeaders(auth: ApiAuthConfig, forwardAuthHeader?: string): Record<string, string> {
  switch (auth.type) {
    case "none":
      return {};
    case "forward":
      return forwardAuthHeader ? { authorization: forwardAuthHeader } : {};
    case "bearer":
      return { authorization: `Bearer ${requireEnv(auth.secret_ref)}` };
    case "basic": {
      const password = requireEnv(auth.secret_ref);
      const encoded = Buffer.from(`${auth.username}:${password}`).toString("base64");
      return { authorization: `Basic ${encoded}` };
    }
  }
}

function buildUrl(baseUrl: string, path: string, args: Record<string, unknown>, consumedKeys: Set<string>): URL {
  let resolvedPath = path;
  for (const match of path.matchAll(/\{(\w+)\}/g)) {
    const key = match[1];
    if (!(key in args)) {
      throw new LegacyApiError(`Parâmetro de path ausente: ${key}`);
    }
    resolvedPath = resolvedPath.replace(`{${key}}`, encodeURIComponent(String(args[key])));
    consumedKeys.add(key);
  }
  const base = baseUrl.endsWith("/") ? baseUrl : `${baseUrl}/`;
  return new URL(resolvedPath.replace(/^\//, ""), base);
}

export interface CallLegacyApiParams {
  baseUrl: string;
  auth: ApiAuthConfig;
  endpoint: EndpointConfig;
  args: Record<string, unknown>;
  forwardAuthHeader?: string;
}

export async function callLegacyApi(params: CallLegacyApiParams): Promise<unknown> {
  const { baseUrl, auth, endpoint, args, forwardAuthHeader } = params;
  const consumedKeys = new Set<string>();
  const url = buildUrl(baseUrl, endpoint.path, args, consumedKeys);
  const remainingArgs = Object.fromEntries(Object.entries(args).filter(([key]) => !consumedKeys.has(key)));

  const headers: Record<string, string> = { accept: "application/json", ...buildAuthHeaders(auth, forwardAuthHeader) };
  let body: string | undefined;

  if (endpoint.method === "GET" || endpoint.method === "DELETE") {
    for (const [key, value] of Object.entries(remainingArgs)) {
      url.searchParams.set(key, String(value));
    }
  } else {
    headers["content-type"] = "application/json";
    body = JSON.stringify(remainingArgs);
  }

  const response = await fetch(url, { method: endpoint.method, headers, body });
  const contentType = response.headers.get("content-type") ?? "";
  const responseBody = contentType.includes("application/json") ? await response.json() : await response.text();

  if (!response.ok) {
    throw new LegacyApiError(`API legada retornou HTTP ${response.status}`, response.status, responseBody);
  }

  return jmespath.search(responseBody, endpoint.output_map);
}
