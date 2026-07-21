import { createHash, timingSafeEqual } from "node:crypto";

export function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf-8").digest();
}

export function timingSafeEqualString(a: string, b: string): boolean {
  return timingSafeEqual(digest(a), digest(b));
}
