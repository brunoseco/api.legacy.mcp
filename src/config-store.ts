import { readFileSync, writeFileSync } from "node:fs";
import { appConfigSchema, type AppConfig } from "./schema.js";

function defaultConfigPath(): string {
  return process.env.CONFIG_PATH ?? "./config/api.json";
}

let cachedConfig: AppConfig | undefined;

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Variável de ambiente obrigatória não definida: ${name}`);
  }
  return value;
}

function assertAllowInsecure(config: AppConfig): void {
  if (config.idp.type === "none" && process.env.ALLOW_INSECURE !== "true") {
    throw new Error('idp.type "none" só é permitido com ALLOW_INSECURE=true no ambiente.');
  }
}

function parseAndValidate(raw: string): AppConfig {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Manifesto não é um JSON válido: ${(err as Error).message}`);
  }

  const result = appConfigSchema.safeParse(json);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Manifesto inválido: ${issues}`);
  }

  const config = result.data;
  assertAllowInsecure(config);
  return config;
}

export function loadConfig(path: string = defaultConfigPath()): AppConfig {
  const raw = readFileSync(path, "utf-8");
  cachedConfig = parseAndValidate(raw);
  return cachedConfig;
}

export function getConfig(): AppConfig {
  return cachedConfig ?? loadConfig();
}

export function saveConfig(config: AppConfig, path: string = defaultConfigPath()): void {
  const result = appConfigSchema.safeParse(config);
  if (!result.success) {
    const issues = result.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Não é possível salvar configuração inválida: ${issues}`);
  }
  assertAllowInsecure(result.data);
  writeFileSync(path, `${JSON.stringify(result.data, null, 2)}\n`, "utf-8");
  cachedConfig = result.data;
}
