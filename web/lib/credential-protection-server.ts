import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function credentialKey(value: string | undefined) {
  const encoded = value?.trim();
  if (!encoded || !/^[A-Za-z0-9+/]{43}=$/.test(encoded)) return null;
  const key = Buffer.from(encoded, "base64");
  return key.length === 32 && key.toString("base64") === encoded && new Set(key).size >= 16 ? key : null;
}

export function protectCredential(key: Buffer, associatedData: Buffer, secret: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(associatedData);
  const encrypted = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
  return ["v1", nonce.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}

export function recoverCredential(key: Buffer, associatedData: Buffer, encrypted: unknown, maxPayload=1366) {
  if (typeof encrypted !== "string" || encrypted.length>maxPayload+43 || !/^v1\.[a-zA-Z0-9_-]{16}\.[a-zA-Z0-9_-]{22}\.[a-zA-Z0-9_-]{11,}$/.test(encrypted)) throw new Error();
  const [, nonce, tag, payload] = encrypted.split(".");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(nonce, "base64url"), { authTagLength: 16 });
  decipher.setAAD(associatedData);
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(payload, "base64url")), decipher.final()]).toString("utf8");
}

export function credentialLoopback(request: Request, origin: string, allowLocalBuild = false) {
  if (!allowLocalBuild && process.env.NODE_ENV !== "development") return false;
  const localHost = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i;
  const direct = new URL(request.url);
  const selected = new URL(origin);
  const host = request.headers.get("host") ?? direct.host;
  const forwarded = request.headers.get("x-forwarded-for");
  const forwardedHost = request.headers.get("x-forwarded-host");
  return localHost.test(direct.host) && localHost.test(host) && host.toLowerCase() === selected.host &&
    (!forwardedHost || forwardedHost.toLowerCase() === selected.host) &&
    (selected.protocol === "http:" || selected.protocol === "https:") &&
    (!forwarded || forwarded.split(",").every(part => /^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(part.trim())));
}
