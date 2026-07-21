import type { AuthResult, AuthStrategy } from "./types.js";

export class NoneAuthStrategy implements AuthStrategy {
  async authenticate(): Promise<AuthResult> {
    return { authenticated: true };
  }
}
