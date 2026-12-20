import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import type { LtbAppPassword } from "../../shared/interfaces/LtbUser";

const ALGORITHM = "aes-256-gcm";

export function stripAppPasswordSpaces(password: string): string {
  return password.replace(/\s+/g, "");
}

function credentialKey(): Buffer {
  const raw = process.env.LTB_CREDENTIAL_KEY;
  if (!raw) {
    throw new Error("LTB_CREDENTIAL_KEY environment variable is required");
  }
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error("LTB_CREDENTIAL_KEY must be 32 bytes encoded as base64");
  }
  return key;
}

export function assertLtbCredentialKeyConfigured(): void {
  credentialKey();
}

export function encryptSecret(plaintext: string): LtbAppPassword {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, credentialKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
  };
}

export function decryptSecret(payload: LtbAppPassword): string {
  const decipher = createDecipheriv(ALGORITHM, credentialKey(), Buffer.from(payload.iv, "base64"));
  decipher.setAuthTag(Buffer.from(payload.tag, "base64"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]);
  return plaintext.toString("utf8");
}
