import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, requireEnv, saveConfig } from "./config-store.js";

const validConfig = {
  idp: { type: "none" },
  api: { name: "rh-legado", base_url: "https://legado.cliente.com.br/api", auth: { type: "none" } },
  endpoints: [],
};

let dir: string;
let configPath: string;
let originalAllowInsecure: string | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "legacy-api-mcp-"));
  configPath = join(dir, "api.json");
  originalAllowInsecure = process.env.ALLOW_INSECURE;
  process.env.ALLOW_INSECURE = "true";
});

afterEach(() => {
  process.env.ALLOW_INSECURE = originalAllowInsecure;
});

describe("loadConfig", () => {
  it("loads and validates a well-formed manifest", () => {
    writeFileSync(configPath, JSON.stringify(validConfig));
    const config = loadConfig(configPath);
    expect(config.api.name).toBe("rh-legado");
  });

  it("throws with a clear message on malformed JSON", () => {
    writeFileSync(configPath, "{ not json");
    expect(() => loadConfig(configPath)).toThrow(/JSON válido/);
  });

  it("throws with a clear message on schema-invalid manifest", () => {
    writeFileSync(configPath, JSON.stringify({ idp: { type: "none" }, api: {}, endpoints: [] }));
    expect(() => loadConfig(configPath)).toThrow(/Manifesto inválido/);
  });

  it("rejects idp.type none when ALLOW_INSECURE is not true", () => {
    process.env.ALLOW_INSECURE = "false";
    writeFileSync(configPath, JSON.stringify(validConfig));
    expect(() => loadConfig(configPath)).toThrow(/ALLOW_INSECURE/);
  });

  it("throws the forward+none boot rule from schema.ts", () => {
    const invalid = {
      idp: { type: "none" },
      api: { ...validConfig.api, auth: { type: "forward" } },
      endpoints: [],
    };
    writeFileSync(configPath, JSON.stringify(invalid));
    expect(() => loadConfig(configPath)).toThrow(/Manifesto inválido/);
  });
});

describe("saveConfig", () => {
  it("persists a valid config to disk and updates the cache", () => {
    writeFileSync(configPath, JSON.stringify(validConfig));
    const config = loadConfig(configPath);
    config.endpoints.push({
      name: "novo_endpoint",
      description: "teste",
      method: "GET",
      path: "/x",
      input: [],
      output_map: "@",
      output_fields: {},
    });
    saveConfig(config, configPath);
    const reloaded = loadConfig(configPath);
    expect(reloaded.endpoints.map((e) => e.name)).toEqual(["novo_endpoint"]);
  });

  it("rejects saving idp.type none without ALLOW_INSECURE", () => {
    process.env.ALLOW_INSECURE = "false";
    writeFileSync(configPath, JSON.stringify(validConfig));
    process.env.ALLOW_INSECURE = "true";
    const config = loadConfig(configPath);
    process.env.ALLOW_INSECURE = "false";
    expect(() => saveConfig(config, configPath)).toThrow(/ALLOW_INSECURE/);
  });
});

describe("requireEnv", () => {
  it("returns the value when set", () => {
    process.env.SOME_TEST_VAR = "value";
    expect(requireEnv("SOME_TEST_VAR")).toBe("value");
    delete process.env.SOME_TEST_VAR;
  });

  it("throws a clear error when unset", () => {
    delete process.env.SOME_MISSING_VAR;
    expect(() => requireEnv("SOME_MISSING_VAR")).toThrow(/SOME_MISSING_VAR/);
  });
});
