import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { generateSecret, generateURI, verify } from "otplib";
import QRCode from "qrcode";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const b64 = (value: Buffer) => value.toString("base64url");

export function readTwoFactorKey(value?: string): Buffer | undefined {
  if (!value) return;
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) throw Error("XENIA_CONTROL_TOTP_ENCRYPTION_KEY requiere una clave privada de 32 bytes en base64.");
  const key = Buffer.from(value, "base64");
  if (key.length !== 32 || key.toString("base64") !== value) throw Error("XENIA_CONTROL_TOTP_ENCRYPTION_KEY no tiene un formato válido.");
  return key;
}
export function twoFactorKeyId(key: Buffer) {
  if (key.length !== 32) throw Error("Clave de verificación en dos pasos inválida.");
  return createHash("sha256").update("xenia-control:totp-key:v1\0").update(key).digest("hex");
}
function context(controlId: string, principalId: string) {
  if (!uuid.test(controlId) || !uuid.test(principalId)) throw Error("Identidad de verificación inválida.");
  return Buffer.from("xenia-control:totp-seed:v1\0" + controlId + "\0" + principalId);
}
export function encryptControlSeed(seed: string, key: Buffer, controlId: string, principalId: string) {
  if (!/^[A-Z2-7]{32,64}$/.test(seed)) throw Error("Semilla de verificación inválida.");
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(context(controlId, principalId));
  const data = Buffer.concat([cipher.update(seed, "utf8"), cipher.final()]);
  return ["v1", twoFactorKeyId(key), b64(iv), b64(cipher.getAuthTag()), b64(data)].join(".");
}
export function decryptControlSeed(envelope: string, key: Buffer, controlId: string, principalId: string) {
  try {
    const parts = envelope.split(".");
    if (parts.length !== 5 || parts[0] !== "v1" || parts[1] !== twoFactorKeyId(key) ||
        parts.slice(2).some(v => !/^[A-Za-z0-9_-]+$/.test(v))) throw Error();
    const [iv, tag, data] = parts.slice(2).map(v => Buffer.from(v, "base64url"));
    if (iv.length !== 12 || tag.length !== 16 || data.length < 32 || data.length > 64) throw Error();
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(context(controlId, principalId)); decipher.setAuthTag(tag);
    const seed = Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
    if (!/^[A-Z2-7]{32,64}$/.test(seed)) throw Error();
    return seed;
  } catch { throw Error("No se pudo abrir la configuración de segundo factor."); }
}
export async function controlEnrollment(key: Buffer, controlId: string, principalId: string, username: string) {
  const secret = generateSecret();
  const uri = generateURI({ issuer: "Xenia Control", label: username, secret });
  return { secret, encrypted: encryptControlSeed(secret, key, controlId, principalId),
    qrCodeDataUrl: await QRCode.toDataURL(uri, { errorCorrectionLevel: "M", margin: 2, width: 240 }) };
}
export async function verifyControlToken(seed: string, token: string, lastStep: number | null, now: number) {
  if (!/^\d{6}$/.test(token) || !Number.isFinite(now) || now < 0) return null;
  const epoch = Math.floor(now / 1000);
  if (lastStep !== null && (!Number.isSafeInteger(lastStep) || lastStep < 0 || lastStep > Math.floor(epoch / 30) + 1)) return null;
  const result = await verify({ strategy: "totp", secret: seed, token, epoch, epochTolerance: 30,
    ...(lastStep === null ? {} : { afterTimeStep: lastStep }) });
  return result.valid && "timeStep" in result && typeof result.timeStep === "number" ? result.timeStep : null;
}
export function recoveryCodeHash(principalId: string, value: string) {
  const normalized = value.trim().toUpperCase();
  if (!/^[A-F0-9]{6}(?:-[A-F0-9]{6}){3}$/.test(normalized)) return null;
  return createHash("sha256").update("xenia-control:recovery-code:v1\0" + principalId + "\0" + normalized).digest("hex");
}
export function controlRecoveryCodes(principalId: string) {
  const codes = Array.from({ length: 10 }, () => randomBytes(12).toString("hex").toUpperCase().match(/.{6}/g)!.join("-"));
  return { codes, hashes: codes.map(c => recoveryCodeHash(principalId, c)!) };
}
export function consumeControlRecoveryCode(principalId: string, value: string, hashes: string[]) {
  const candidate = recoveryCodeHash(principalId, value);
  if (!candidate) return null;
  const found = hashes.findIndex(h => /^[a-f0-9]{64}$/.test(h) && timingSafeEqual(Buffer.from(h, "hex"), Buffer.from(candidate, "hex")));
  return found < 0 ? null : hashes.filter((_h, index) => index !== found);
}
