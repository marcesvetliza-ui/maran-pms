import { expect, it } from "vitest";
import {
  hrAttachmentInput,
  HR_ATTACHMENT_MAX_BYTES,
} from "@shared/hr-attachments";
import { attachmentType, attachmentHash } from "../hr/attachment-content";
it("reconoce un PNG y un PDF por contenido y extensión; no sirve SVG o HTML renombrado", () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jvJkAAAAASUVORK5CYII=",
    "base64",
  );
  expect(attachmentType(png, "Documento.PNG")).toBe("image/png");
  expect(() => attachmentType(png, "Documento.pdf")).toThrow();
  expect(attachmentType(Buffer.from("%PDF-1.4\n%%EOF"), "contrato.pdf")).toBe(
    "application/pdf",
  );
  expect(() =>
    attachmentType(Buffer.from("<html>personal</html>"), "personal.pdf"),
  ).toThrow();
  expect(() => attachmentType(Buffer.from("<svg/>"), "imagen.svg")).toThrow();
});
it("limita tamaño y nombres y exige una sola vinculación", () => {
  expect(() =>
    attachmentType(Buffer.alloc(HR_ATTACHMENT_MAX_BYTES + 1), "foto.jpg"),
  ).toThrow(/5 MB/);
  expect(() => attachmentType(Buffer.alloc(0), "vacio.pdf")).toThrow();
  const base = {
    requestId: "b90b1504-38be-4fa8-b897-c59fb89a22dc",
    name: "Contrato.pdf",
  };
  expect(hrAttachmentInput.parse(base).confidential).toBe(true);
  for (const name of ["../Contrato.pdf", "C:\\Contrato.pdf", "Contrato\n.pdf"])
    expect(hrAttachmentInput.safeParse({ ...base, name }).success).toBe(false);
  expect(
    hrAttachmentInput.safeParse({
      ...base,
      noteId: base.requestId,
      submissionId: base.requestId,
    }).success,
  ).toBe(false);
  expect(attachmentHash(Buffer.from("documento"))).toHaveLength(64);
});
