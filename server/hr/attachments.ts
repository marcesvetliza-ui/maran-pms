import express, {
  type RequestHandler,
  type Request,
  type Response,
} from "express";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { HR_ACCESS } from "@shared/hr";
import {
  HR_ATTACHMENT_MAX_BYTES,
  hrAttachmentInput,
} from "@shared/hr-attachments";
import { db, withDatabaseTransaction } from "../db";
import {
  allowed,
  audit,
  employee,
  HrError,
  rows,
  type Context,
} from "./routes";
import { attachmentHash, attachmentType } from "./attachment-content";

type Route = (
  method: "get" | "post" | "put",
  path: string,
  permission: keyof typeof HR_ACCESS,
  action: (ctx: Context, req: Request, res: Response) => Promise<void>,
  ...middleware: RequestHandler[]
) => unknown;
const uuid = z.string().uuid();
const missing = () => new HrError(404, "Archivo no encontrado");
const confidential = sql`(a.confidential OR COALESCE(r.confidential,false) OR COALESCE(n.confidential,false))`;
const joins = sql`LEFT JOIN hr_private.submissions s ON s.id=a.submission_id
  LEFT JOIN hr_private.requirements r ON r.id=s.requirement_id LEFT JOIN hr_private.notes n ON n.id=a.note_id`;
const columns = sql`a.id,a.name,a.content_type AS "contentType",a.byte_size AS "byteSize",a.sha256,
  ${confidential} AS confidential,a.submission_id AS "submissionId",a.note_id AS "noteId",
  a.created_at AS "createdAt",COALESCE(NULLIF(trim(u.full_name),''),u.username,a.created_by) AS "createdBy",a.retired_at AS "retiredAt",a.retire_reason AS "retireReason"`;
const raw: RequestHandler = (req, res, next) => {
  express.raw({
    type: "application/octet-stream",
    limit: HR_ATTACHMENT_MAX_BYTES,
  })(req, res, (error) => {
    if (error) {
      res
        .status((error as any).type === "entity.too.large" ? 413 : 400)
        .json({ message: "No se pudo leer el archivo. El máximo es 5 MB" });
      return;
    }
    next();
  });
};

export function registerHrAttachments(route: Route) {
  const root = "/employees/:id/attachments";
  route("get", root, "view", async (ctx, req, res) => {
    const id = uuid.parse(req.params.id);
    await employee(ctx, id);
    res.json(
      await rows(sql`SELECT ${columns} FROM hr_private.attachments a ${joins} LEFT JOIN system_users u ON u.id=a.created_by
      WHERE a.employee_id=${id} AND (${allowed(ctx.user, "confidential")} OR NOT ${confidential}) ORDER BY a.created_at DESC,a.id`),
    );
  });
  route(
    "post",
    root,
    "edit",
    async (ctx, req, res) => {
      const id = uuid.parse(req.params.id);
      let metadata: unknown;
      try {
        metadata = JSON.parse(
          decodeURIComponent(req.header("X-HR-Attachment") ?? ""),
        );
      } catch {
        throw new HrError(400, "Revisá los datos del archivo");
      }
      const input = hrAttachmentInput.parse(metadata);
      if (!req.is("application/octet-stream") || !Buffer.isBuffer(req.body))
        throw new HrError(415, "Enviá el contenido del archivo");
      let type: string;
      try {
        type = attachmentType(req.body, input.name);
      } catch (error) {
        throw new HrError(400, (error as Error).message);
      }
      const hash = attachmentHash(req.body);
      const requestHash = attachmentHash(
        Buffer.from(
          JSON.stringify({
            ...input,
            employeeId: id,
            actor: ctx.user.id,
            hash,
          }),
        ),
      );
      const result = await withDatabaseTransaction(async () => {
        await employee(ctx, id, { lock: true });
        let privateFile = input.confidential;
        if (input.submissionId) {
          const [parent] = await rows<{ confidential: boolean }>(
            sql`SELECT r.confidential FROM hr_private.submissions s JOIN hr_private.requirements r ON r.id=s.requirement_id WHERE s.id=${input.submissionId} AND s.employee_id=${id}`,
          );
          if (
            !parent ||
            (parent.confidential && !allowed(ctx.user, "confidential"))
          )
            throw missing();
          privateFile ||= parent.confidential;
        }
        if (input.noteId) {
          const [parent] = await rows<{ confidential: boolean }>(
            sql`SELECT confidential FROM hr_private.notes WHERE id=${input.noteId} AND employee_id=${id}`,
          );
          if (
            !parent ||
            (parent.confidential && !allowed(ctx.user, "confidential"))
          )
            throw missing();
          privateFile ||= parent.confidential;
        }
        if (privateFile && !allowed(ctx.user, "confidential"))
          throw new HrError(
            403,
            "Necesitás acceso confidencial para este archivo",
          );
        const [previous] = await rows<{ id: string; request_hash: string }>(
          sql`SELECT id,request_hash FROM hr_private.attachments WHERE request_id=${input.requestId}`,
        );
        if (previous) {
          if (previous.request_hash !== requestHash)
            throw new HrError(409, "Ese envío ya se utilizó con otro archivo");
          return { id: previous.id, repeated: true };
        }
        const attachmentId = randomUUID();
        await db.execute(sql`INSERT INTO hr_private.attachments(id,employee_id,submission_id,note_id,name,content_type,byte_size,sha256,confidential,created_by,request_id,request_hash)
        VALUES(${attachmentId},${id},${input.submissionId},${input.noteId},${input.name},${type},${req.body.length},${hash},${privateFile},${ctx.user.id},${input.requestId},${requestHash})`);
        await db.execute(
          sql`INSERT INTO hr_private.attachment_contents(attachment_id,content) VALUES(${attachmentId},decode(${req.body.toString("hex")},'hex'))`,
        );
        await audit(ctx, "Archivo adjuntado al legajo", {
          employeeId: id,
          subjectId: attachmentId,
          confidential: privateFile,
          data: { name: input.name, byteSize: req.body.length, sha256: hash },
        });
        return { id: attachmentId, repeated: false };
      });
      res.status(result.repeated ? 200 : 201).json(result);
    },
    raw,
  );
  route(
    "get",
    root + "/:attachmentId/download",
    "view",
    async (ctx, req, res) => {
      const id = uuid.parse(req.params.id),
        attachmentId = uuid.parse(req.params.attachmentId);
      const file = await withDatabaseTransaction(async () => {
        await employee(ctx, id, { lock: true });
        const [file] = await rows<{
          name: string;
          contentType: string;
          content: Buffer;
          confidential: boolean;
          sha256: string;
        }>(sql`SELECT a.name,a.content_type AS "contentType",b.content,${confidential} AS confidential,a.sha256 FROM hr_private.attachments a ${joins}
        JOIN hr_private.attachment_contents b ON b.attachment_id=a.id WHERE a.id=${attachmentId} AND a.employee_id=${id} AND a.retired_at IS NULL AND (${allowed(ctx.user, "confidential")} OR NOT ${confidential}) FOR SHARE OF a`);
        if (!file) throw missing();
        if (attachmentHash(file.content) !== file.sha256)
          throw new HrError(500, "No se pudo verificar el archivo guardado");
        await audit(ctx, "Archivo de legajo descargado", {
          employeeId: id,
          subjectId: attachmentId,
          confidential: file.confidential,
        });
        return file;
      });
      res.set({
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Referrer-Policy": "no-referrer",
      });
      res.attachment(file.name).type(file.contentType).send(file.content);
    },
  );
  route(
    "post",
    root + "/:attachmentId/retire",
    "edit",
    async (ctx, req, res) => {
      const id = uuid.parse(req.params.id),
        attachmentId = uuid.parse(req.params.attachmentId);
      const { reason } = z
        .object({ reason: z.string().trim().min(3).max(500) })
        .strict()
        .parse(req.body);
      await withDatabaseTransaction(async () => {
        await employee(ctx, id, { lock: true });
        const [file] = await rows<{
          confidential: boolean;
          retired_at: string | null;
        }>(
          sql`SELECT ${confidential} AS confidential,a.retired_at FROM hr_private.attachments a ${joins} WHERE a.id=${attachmentId} AND a.employee_id=${id} AND (${allowed(ctx.user, "confidential")} OR NOT ${confidential}) FOR UPDATE OF a`,
        );
        if (!file) throw missing();
        if (file.retired_at) return;
        await db.execute(
          sql`UPDATE hr_private.attachments SET retired_at=now(),retired_by=${ctx.user.id},retire_reason=${reason} WHERE id=${attachmentId}`,
        );
        await audit(ctx, "Archivo de legajo archivado", {
          employeeId: id,
          subjectId: attachmentId,
          confidential: file.confidential,
          data: { reason },
        });
      });
      res.sendStatus(204);
    },
  );
}
