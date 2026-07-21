import { timingSafeEqualString } from "../crypto-utils.js";
import type { FastifyReply, FastifyRequest } from "fastify";

function reject(reply: FastifyReply): void {
  reply.header("www-authenticate", 'Basic realm="admin"').code(401).send({ error: "unauthorized" });
}

export async function adminAuthHook(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const expectedPassword = process.env.ADMIN_PASSWORD;
  if (!expectedPassword) {
    throw new Error("ADMIN_PASSWORD não configurado no ambiente");
  }

  const header = request.headers.authorization;
  if (!header?.startsWith("Basic ")) {
    reject(reply);
    return;
  }

  const decoded = Buffer.from(header.slice("Basic ".length), "base64").toString("utf-8");
  const separatorIndex = decoded.indexOf(":");
  const password = separatorIndex === -1 ? decoded : decoded.slice(separatorIndex + 1);

  if (!timingSafeEqualString(password, expectedPassword)) {
    reject(reply);
  }
}
