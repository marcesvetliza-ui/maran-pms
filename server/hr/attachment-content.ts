import { createHash } from "node:crypto";
import { HR_ATTACHMENT_MAX_BYTES } from "@shared/hr-attachments";

export const attachmentHash = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
export function attachmentType(bytes: Buffer, name: string) {
  if (!bytes.length || bytes.length > HR_ATTACHMENT_MAX_BYTES)
    throw new Error("El archivo debe tener contenido y pesar hasta 5 MB");
  const ext = name.split(".").at(-1)?.toLowerCase();
  if (
    ext === "pdf" &&
    bytes.subarray(0, 5).toString("ascii") === "%PDF-" &&
    bytes.subarray(-1024).includes(Buffer.from("%%EOF"))
  )
    return "application/pdf";
  if (
    ext === "png" &&
    bytes.length >= 45 &&
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
    bytes.subarray(12, 16).toString("ascii") === "IHDR" &&
    bytes.subarray(-8, -4).toString("ascii") === "IEND"
  )
    return "image/png";
  if (
    ["jpg", "jpeg"].includes(ext ?? "") &&
    bytes.length >= 4 &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255 &&
    bytes.at(-2) === 255 &&
    bytes.at(-1) === 217
  )
    return "image/jpeg";
  throw new Error(
    "Usá un PDF, JPG o PNG válido con su extensión correspondiente",
  );
}
