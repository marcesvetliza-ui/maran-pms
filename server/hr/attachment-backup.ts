import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  unlink,
} from "node:fs/promises";
import path from "node:path";
import { HR_ATTACHMENT_MAX_BYTES } from "@shared/hr-attachments";
import { attachmentHash } from "./attachment-content";

// Immutable encrypted objects are shared by backup manifests. Never delete them
// automatically: older backups can still reference an archived attachment.
export async function attachmentObjectPath(
  directory: string,
  key: Buffer,
  hash: string,
  create = false,
) {
  if (
    !/^[a-f0-9]{64}$/.test(hash) ||
    !path.isAbsolute(directory) ||
    key.length !== 32
  )
    throw Error("Referencia de respaldo inválida");
  const keyId = createHash("sha256").update(key).digest("hex").slice(0, 24);
  const root = await realpath(directory);
  let folder = root;
  for (const part of [".rrhh-files", keyId]) {
    folder = path.join(folder, part);
    if (create)
      await mkdir(folder, { mode: 0o700 }).catch((e: any) => {
        if (e.code !== "EEXIST") throw e;
      });
    const stat = await lstat(folder);
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      (await realpath(folder)) !== folder
    )
      throw Error("El respaldo requiere almacenamiento privado");
    if (create) await chmod(folder, 0o700);
  }
  return path.join(folder, hash + ".hrblob");
}
const aad = (hash: string) => Buffer.from("maran-hr-file:v1:" + hash);
export async function readAttachmentObject(
  directory: string,
  key: Buffer,
  hash: string,
) {
  const filename = await attachmentObjectPath(directory, key, hash);
  const stat = await lstat(filename);
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.size > HR_ATTACHMENT_MAX_BYTES + 32
  )
    throw Error("Archivo de respaldo inválido");
  const frame = await readFile(filename);
  if (frame.length < 33 || frame.subarray(0, 4).toString() !== "HRF1")
    throw Error("Archivo de respaldo inválido");
  const decipher = createDecipheriv("aes-256-gcm", key, frame.subarray(4, 16));
  decipher.setAAD(aad(hash));
  decipher.setAuthTag(frame.subarray(16, 32));
  const bytes = Buffer.concat([
    decipher.update(frame.subarray(32)),
    decipher.final(),
  ]);
  if (attachmentHash(bytes) !== hash)
    throw Error("Archivo de respaldo inválido");
  return bytes;
}
export async function writeAttachmentObject(
  directory: string,
  key: Buffer,
  bytes: Buffer,
) {
  if (!bytes.length || bytes.length > HR_ATTACHMENT_MAX_BYTES)
    throw Error("Archivo de respaldo inválido");
  const hash = attachmentHash(bytes);
  try {
    if (bytes.equals(await readAttachmentObject(directory, key, hash)))
      return hash;
  } catch {
    /* Repair a missing or corrupt object from the consistent database snapshot. */
  }
  const filename = await attachmentObjectPath(directory, key, hash, true),
    temporary = filename + "." + randomUUID() + ".tmp";
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(hash));
  const ciphertext = Buffer.concat([cipher.update(bytes), cipher.final()]);
  const frame = Buffer.concat([
    Buffer.from("HRF1"),
    iv,
    cipher.getAuthTag(),
    ciphertext,
  ]);
  try {
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(frame);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temporary, filename);
    const parent = await open(path.dirname(filename), "r");
    try {
      await parent.sync();
    } finally {
      await parent.close();
    }
    if (!bytes.equals(await readAttachmentObject(directory, key, hash)))
      throw Error("No se pudo verificar el adjunto respaldado");
    return hash;
  } finally {
    await unlink(temporary).catch(() => {});
  }
}
