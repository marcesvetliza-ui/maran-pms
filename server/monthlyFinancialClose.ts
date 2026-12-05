import { monthlyClosePdf } from "./monthlyFinancialClosePdf";
import type { Express, Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { z, ZodError } from "zod";
import ExcelJS from "exceljs";
import {
  db,
  withReadOnlyDatabaseTransaction,
  withRepeatableReadDatabaseTransaction,
} from "./db";
import { requireAuth, requirePermission } from "./auth";
import { financialCloseData, closeHash } from "./monthlyFinancialCloseData";
import {
  MONTHLY_CLOSE_PERMISSION,
  approveCloseInput,
  closePeriod,
  compareFinancialClose,
  type FinancialCloseVersion,
  monthlyCloseOverview,
} from "@shared/monthlyFinancialClose";
import { formatArgentinaDateTime } from "./utils/argentinaDateTime";
const rows = async (q: SQL) => (await db.execute(q)).rows as any[];
function fail(message: string, status = 409): never {
  throw Object.assign(new Error(message), { status });
}
function version(r: any): FinancialCloseVersion {
  return {
    id: r.id,
    period: r.period,
    version: r.version,
    fingerprint: r.fingerprint,
    note: r.note,
    reason: r.reason,
    createdBy: r.created_by,
    createdAt:
      r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
    requestId: r.request_id,
    payload: r.payload,
  };
}
async function getVersion(id: string) {
  const [r] = await rows(
    sql`SELECT * FROM monthly_financial_closes WHERE id=${id}`,
  );
  if (!r) fail("Versión mensual no encontrada", 404);
  return version(r);
}
export async function monthlyCloseWorkbook(v: FinancialCloseVersion) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "PMS · revisión mensual";
  workbook.created = new Date(v.createdAt);
  const summary = workbook.addWorksheet("Revisión");
  summary.addRows([
    ["Revisión administrativa mensual · ARS"],
    ["Período", v.period],
    ["Versión", v.version],
    ["Responsable", v.createdBy],
    ["Aprobada", formatArgentinaDateTime(v.createdAt)],
    [
      "Tipo",
      v.payload.provisional
        ? "Provisoria: mes en curso o futuro"
        : "Mes finalizado",
    ],
    ["Observaciones", v.note],
    ["Motivo de nueva versión", v.reason],
    ["Huella de datos", v.fingerprint],
    [],
    ["Sección", "Indicador", "Valor", "Unidad"],
  ]);
  for (const s of v.payload.sections)
    for (const m of s.metrics)
      summary.addRow([
        s.label,
        m.label,
        Number(m.value),
        m.unit === "money" ? "ARS" : m.unit === "count" ? "Cantidad" : "%",
      ]);
  summary.columns = [
    { width: 42 },
    { width: 65 },
    { width: 26 },
    { width: 22 },
  ];
  for (const [i, s] of v.payload.sections.entries()) {
    const sheet = workbook.addWorksheet(`${i + 1} ${s.id}`.slice(0, 31));
    sheet.addRow([s.label]);
    sheet.addRow(["Criterio", s.criterion]);
    for (const w of s.warnings) sheet.addRow(["Observación del informe", w]);
    sheet.addRow([]);
    const header = sheet.addRow([
      "ID de origen",
      "Referencia",
      "Fecha de origen",
      "Importe de referencia (ARS)",
      "Estado",
      "Huella del registro",
    ]);
    header.font = { bold: true };
    for (const r of s.evidence)
      sheet.addRow([
        r.id,
        r.label,
        r.date,
        Number(r.amount),
        r.status,
        r.fingerprint,
      ]);
    sheet.columns = [
      { width: 44 },
      { width: 65 },
      { width: 26 },
      { width: 28 },
      { width: 24 },
      { width: 68 },
    ];
    sheet.getColumn(4).numFmt = "#,##0.00";
    sheet.views = [{ state: "frozen", ySplit: header.number }];
    sheet.autoFilter = {
      from: { row: header.number, column: 1 },
      to: { row: Math.max(header.number, sheet.rowCount), column: 6 },
    };
    sheet.getRow(2).height = Math.max(
      60,
      Math.ceil(s.criterion.length / 60) * 15,
    );
    sheet.getCell("B2").alignment = { wrapText: true, vertical: "top" };
  }

  summary.getRow(1).font={bold:true,size:16,color:{argb:"FF17324D"}};
  summary.getRow(11).font={bold:true,color:{argb:"FFFFFFFF"}};
  summary.getRow(11).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF17324D"}};
  summary.views=[{state:"frozen",ySplit:11}];
  summary.pageSetup={paperSize:9,orientation:"landscape",fitToPage:true,fitToWidth:1,fitToHeight:0};
  const overview=workbook.addWorksheet("Resumen del hotel");
  overview.addRows([["El mes de un vistazo"],["Período",v.period],["Versión",v.version],
    ["Responsable",v.createdBy],["Criterio","Lecturas distintas: facturación, cobros, compras y deuda no se suman entre sí."],
    [],["Indicador","Valor","Unidad"]]);
  for(const m of monthlyCloseOverview(v.payload))overview.addRow([m.label,Number(m.value),m.unit==="money"?"ARS":m.unit==="percent"?"%":"Cantidad"]);
  overview.addRow([]);overview.addRow(["Observaciones",v.note]);
  if(v.payload.comparison){
   overview.addRow(["Comparación",v.payload.comparison.period+" · versión "+v.payload.comparison.version]);
   overview.addRow(["Indicador","Anterior","Actual","Unidad"]);
   for(const m of v.payload.comparison.metrics)overview.addRow([m.label,Number(m.previous),Number(m.value),m.unit]);
  }
  overview.columns=[{width:42},{width:55},{width:24},{width:20}];
  overview.getColumn(2).alignment={wrapText:true,vertical:"top"};
  overview.getRow(1).font={bold:true,size:16,color:{argb:"FF17324D"}};
  for(const [si,s] of v.payload.sections.entries())for(const [ri,r] of (s.rankings??[]).entries()){
   const sheet=workbook.addWorksheet(("R"+(si+1)+"-"+(ri+1)+" "+r.id).slice(0,31));
   sheet.addRows([[s.label+" · "+r.label],["Criterio",r.criterion],["Período",v.period],["Versión",v.version],[],
    ["ID","Concepto",r.quantityLabel,r.amountLabel??"Sin importe independiente"]]);
   for(const row of r.rows)sheet.addRow([row.id,row.label,Number(row.quantity),row.amount===null?null:Number(row.amount)]);
   sheet.columns=[{width:32},{width:65},{width:25},{width:28}];
   sheet.getColumn(2).alignment={wrapText:true,vertical:"top"};
   sheet.getColumn(4).numFmt="#,##0.00";sheet.getRow(2).height=Math.ceil(r.criterion.length/70)*15;
   sheet.getRow(6).font={bold:true,color:{argb:"FFFFFFFF"}};
   sheet.getRow(6).fill={type:"pattern",pattern:"solid",fgColor:{argb:"FF17324D"}};
   sheet.views=[{state:"frozen",ySplit:6}];sheet.autoFilter={from:"A6",to:"D"+Math.max(6,sheet.rowCount)};
   sheet.pageSetup={paperSize:9,orientation:"landscape",fitToPage:true,fitToWidth:1,fitToHeight:0,printTitlesRow:"1:6"};
  }

  return workbook.xlsx.writeBuffer();
}
export function registerMonthlyFinancialClose(app: Express) {
  const root = "/api/monthly-financial-close";
  app.use(
    root,
    requireAuth,
    requirePermission(MONTHLY_CLOSE_PERMISSION),
    (_req, res, next) => {
      res.setHeader("Cache-Control", "private, no-store");
      next();
    },
  );
  const route = (
    method: "get" | "post",
    path: string,
    run: (req: Request, res: Response) => Promise<unknown>,
  ) =>
    app[method](root + path, async (req, res) => {
      try {
        await run(req, res);
      } catch (e: any) {
        const code = e.code ?? e.cause?.code;
        res
          .status(
            e.status ??
              (e instanceof ZodError
                ? 400
                : code === "23505" || code === "40001"
                  ? 409
                  : 500),
          )
          .json({
            message: e.status
              ? e.message
              : e instanceof ZodError
                ? "Revisá el mes y los datos de la revisión"
                : code === "23505" || code === "40001"
                  ? "Otra revisión se guardó al mismo tiempo. Actualizá antes de aprobar"
                  : "No se pudo completar la revisión mensual. Las operaciones originales siguen disponibles",
          });
      }
    });
  route("get", "/preview", async (req, res) => {
    const period = closePeriod.parse(req.query.period);
    res.json(
      await withReadOnlyDatabaseTransaction(async () => {
        const data = await financialCloseData(period),
          [last] = await rows(
            sql`SELECT id,version,fingerprint,created_at,created_by,note,reason FROM monthly_financial_closes WHERE period=${period} ORDER BY version DESC LIMIT 1`,
          );
        const fingerprint = closeHash(data);
        return {
          data,
          fingerprint,
          latest: last
            ? {
                id: last.id,
                version: last.version,
                fingerprint: last.fingerprint,
                createdAt: last.created_at,
                createdBy: last.created_by,
                note: last.note,
                reason: last.reason,
              }
            : null,
          changed: !!last && last.fingerprint !== fingerprint,
          observedAt: new Date().toISOString(),
        };
      }),
    );
  });
  route("get", "/versions", async (req, res) => {
    const period = closePeriod.parse(req.query.period);
    res.json(
      await rows(
        sql`SELECT id,period,version,fingerprint,note,reason,created_by AS "createdBy",created_at AS "createdAt",request_id AS "requestId" FROM monthly_financial_closes WHERE period=${period} ORDER BY version DESC`,
      ),
    );
  });
  route("get", "/versions/:id", async (req, res) =>
    res.json(await getVersion(z.string().uuid().parse(req.params.id))),
  );
  route("get", "/versions/:id/compare", async (req, res) => {
    const id = z.string().uuid().parse(req.params.id);
    res.json(
      await withReadOnlyDatabaseTransaction(async () => {
        const saved = await getVersion(id),
          data = await financialCloseData(saved.period);
        return {
          id,
          version: saved.version,
          changed: saved.fingerprint !== closeHash(data),
          differences: compareFinancialClose(saved.payload, data),
          currentFingerprint: closeHash(data),
          provisionalChanged: saved.payload.provisional !== data.provisional,
        };
      }),
    );
  });
  route("get", "/versions/:id/export.pdf", async (req,res)=>{
    const v=await getVersion(z.string().uuid().parse(req.params.id));
    const bytes=await monthlyClosePdf(v);
    res.setHeader("Content-Type","application/pdf");
    res.setHeader("Content-Disposition",`attachment; filename="cierre-${v.period}-v${v.version}.pdf"`);
    res.send(bytes);
  });
  route("get", "/versions/:id/export.xlsx", async (req, res) => {
    const v = await getVersion(z.string().uuid().parse(req.params.id));
    const bytes = await monthlyCloseWorkbook(v);
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="cierre-${v.period}-v${v.version}.xlsx"`,
    );
    res.send(Buffer.from(bytes));
  });
  route("get", "/versions/:id/export.json", async (req, res) => {
    const v = await getVersion(z.string().uuid().parse(req.params.id));
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="cierre-${v.period}-v${v.version}.json"`,
    );
    res.json(v);
  });
  route("post", "/approve", async (req, res) => {
    const input = approveCloseInput.parse(req.body),
      requestHash = closeHash(input);
    const result = await withRepeatableReadDatabaseTransaction(async () => {
      const [{ locked }] = await rows(
        sql`SELECT pg_try_advisory_xact_lock(hashtext(${"monthly-financial-close:" + input.period})) AS locked`,
      );
      if (!locked)
        fail(
          "Hay otra revisión de este mes en curso. Reintentá el mismo envío en un momento",
          423,
        );
      const [previous] = await rows(
        sql`SELECT * FROM monthly_financial_closes WHERE request_id=${input.requestId}`,
      );
      if (previous) {
        if (previous.request_hash !== requestHash)
          fail("El identificador del envío ya se usó con otros datos");
        return version(previous);
      }
      const [last] = await rows(
        sql`SELECT * FROM monthly_financial_closes WHERE period=${input.period} ORDER BY version DESC LIMIT 1`,
      );
      if ((last?.version ?? 0) !== input.expectedVersion)
        fail(
          "Se aprobó otra versión del mes. Actualizá el informe y revisá los cambios",
        );
      const data = await financialCloseData(input.period),
        fingerprint = closeHash(data);
      if (fingerprint !== input.fingerprint)
        fail(
          "El informe cambió desde que lo consultaste. Actualizá y revisá las diferencias antes de aprobar",
        );
      if (last && input.reason.length < 3)
        fail(
          "Indicá el motivo de la nueva versión (al menos tres caracteres)",
          400,
        );
      const id = randomUUID(),
        nextVersion = (last?.version ?? 0) + 1,
        actor = req.user!.fullName || req.user!.username;
      await db.execute(
        sql`INSERT INTO monthly_financial_closes(id,period,version,fingerprint,payload,note,reason,created_by,created_by_id,request_id,request_hash)VALUES(${id},${input.period},${nextVersion},${fingerprint},${JSON.stringify(data)}::jsonb,${input.note},${input.reason},${actor},${req.user!.id},${input.requestId},${requestHash})`,
      );
      await db.execute(
        sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,ip_address,timestamp)VALUES(${req.user!.id},${actor},'create','monthly_financial_close','monthly_review',${id},'Versión mensual aprobada sin bloquear la operación',${JSON.stringify({ period: input.period, version: nextVersion, fingerprint, note: input.note, reason: input.reason, provisional: data.provisional })},${req.ip ?? null},now())`,
      );
      return getVersion(id);
    });
    res.json(result);
  });
}
