import { monthlyAreaSections } from "./monthlyFinancialCloseAreas";
import { createHash } from "node:crypto";
import { sql, type SQL } from "drizzle-orm";
import { db } from "./db";
import { loadManagementResults } from "./reports/routes";
import { loadLodging } from "./reports/lodging";
import { getCashPeriodReport } from "./cash-day-report";
import { bankReconciliationPeriod } from "./bankReconciliation";
import { activeSalesRecord } from "./salesArchive";
import { isSupplierPayableDocument } from "@shared/purchaseInvoiceTotals";
import { purchaseReportTotals } from "@shared/purchase-invoice-report";
import { CASH_DOCUMENT_LABELS } from "@shared/cash-document-classification";
import {
  canonicalClose,
  monthlyCloseOverview,
  closeRange,
  type CloseEvidence,
  type CloseMetric,
  type ClosePayload,
  type CloseSection,
} from "@shared/monthlyFinancialClose";
import { getArgentinaToday } from "./db-storage";
export const closeHash = (value: unknown) =>
  createHash("sha256").update(canonicalClose(value)).digest("hex");
const rows = async (q: SQL) => (await db.execute(q)).rows as any[];
const date = (v: any) =>
  v instanceof Date ? v.toISOString() : String(v ?? "");
export const closeAmount = (v: any) => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n)) throw Error("Importe de origen inválido");
  return (Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2);
};
const sum = (data: any[], fn: (row: any) => unknown) =>
  closeAmount(
    data.reduce((n, r) => n + Math.round(Number(fn(r) ?? 0) * 100), 0) / 100,
  );
const metric = (
  key: string,
  label: string,
  value: unknown,
  unit: CloseMetric["unit"] = "money",
): CloseMetric => ({
  key,
  label,
  value: unit === "money" ? closeAmount(value) : String(value ?? 0),
  unit,
});
function evidence(
  id: string,
  label: string,
  occurred: string,
  amount: unknown,
  status: string,
  details: Record<string, unknown>,
): CloseEvidence {
  const base = {
    id,
    label,
    date: occurred,
    amount: closeAmount(amount),
    status,
    details,
  };
  return { ...base, fingerprint: closeHash(base) };
}
function section(s: CloseSection): CloseSection {
  return {
    ...s,
    evidence: s.evidence.sort((a, b) => a.id.localeCompare(b.id)),
    warnings: [...new Set(s.warnings)].sort(),
  };
}
export function assignedPurchasePeriod(r: any): string {
  const raw = String(r.periodo || r.special_details?.period || "").trim();
  if (/^20\d{2}-(0[1-9]|1[0-2])$/.test(raw)) return raw;
  const match = /^(0?[1-9]|1[0-2])[/-](20\d{2})$/.exec(raw);
  if (match) return match[2] + "-" + match[1].padStart(2, "0");
  return date(r.fecha_emision).slice(0, 7);
}
export function normalizeClosePurchase(r: any) {
  if (!String(r.tipo_comprobante).startsWith("NC-")) return r;
  const copy = { ...r };
  for (const field of [
    "monto_total",
    "monto_neto",
    "monto_iva21",
    "monto_iva105",
    "monto_iva27",
    "monto_iva5",
    "monto_iva25",
  ])
    copy[field] = Math.abs(Number(copy[field] ?? 0));
  return copy;
}
export function fiscalDocumentIncluded(r: any): boolean {
  return (
    /^(F|NC|ND)(A|B|C|T|M|MB)$/.test(r.tipo_comprobante) &&
    Number(r.numero) > 0 &&
    ([
      "emitida",
      "autorizada",
      "parcialmente_acreditada",
      "acreditada",
    ].includes(r.estado) ||
      (r.estado === "anulada" && !!(r.cae || r.nota_credito_id)))
  );
}
export const signedFiscalAmount = (r: any) =>
  r.tipo_comprobante.startsWith("NC")
    ? -Math.abs(Number(r.monto_total))
    : Number(r.monto_total);

/** Only projections of existing records. Caller owns a repeatable-read snapshot. */
export async function financialCloseData(
  period: string,
): Promise<ClosePayload> {
  const { from, to, reportPeriod } = closeRange(period),
    today = getArgentinaToday();
  const management = await loadManagementResults(reportPeriod);
  const lodging = await loadLodging(from, to);
  const cash = await getCashPeriodReport(
    from,
    to,
    undefined,
    activeSalesRecord("cash_movement", sql`cm.id`),
  );
  const invoices = await rows(
    sql`SELECT id,tipo_comprobante,punto_venta,numero,fecha_emision::text,cliente_razon_social,monto_neto::text,monto_total::text,monto_iva21::text,monto_iva105::text,monto_exento::text,monto_no_gravado::text,estado,cae,modo_ficticio,nota_credito_id,reserva_id,group_payment_id,restaurant_order_id,spa_account_id FROM sales_invoices si WHERE fecha_emision BETWEEN ${from}::date AND ${to}::date AND ${activeSalesRecord("invoice", sql`si.id`)} ORDER BY id`,
  );
  // Reuse the current report's original recognition windows; these reads only
  // retain provenance and expose offsetting changes, never generate sales.
  const operational =
    await rows(sql`SELECT 'restaurant'::text AS kind,id::text,closed_at::text AS date,total::text AS amount,status,
    jsonb_build_object('total',total,'advanceApplied',COALESCE((SELECT s.advance_applied FROM restaurant_event_services s WHERE s.order_id=o.id),0),'status',status,'closedAt',closed_at) AS detail
    FROM restaurant_orders o WHERE status='closed' AND DATE(closed_at) BETWEEN ${from}::date AND ${to}::date
    UNION ALL SELECT 'spa_payment',id::text,created_at::text,amount::text,status,jsonb_build_object('amount',amount,'account',account_id,'status',status,'date',created_at) FROM spa_payments WHERE status='active' AND DATE(created_at) BETWEEN ${from}::date AND ${to}::date
    UNION ALL SELECT 'event_payment',id::text,created_at::text,amount::text,status,jsonb_build_object('amount',amount,'event',event_id,'status',status,'date',created_at) FROM event_payments WHERE DATE(created_at) BETWEEN ${from}::date AND ${to}::date
    UNION ALL SELECT 'other_charge',id::text,date::text,amount::text,status,jsonb_build_object('amount',amount,'reservation',reservation_id,'category',category,'status',status,'date',date) FROM charges WHERE category IN('otros','minibar') AND (status IS NULL OR status='active') AND date BETWEEN ${from}::date AND ${to}::date`);
  const emittedPurchases = await rows(
    sql`SELECT p.*,a.codigo AS account_code,a.nombre AS account_name FROM purchase_invoices p LEFT JOIN accounting_accounts a ON a.id=p.cuenta_contable_id WHERE p.fecha_emision BETWEEN ${from}::date AND ${to}::date ORDER BY p.id`,
  );
  const assignedCandidates = await rows(
    sql`SELECT p.*,a.codigo AS account_code,a.nombre AS account_name FROM purchase_invoices p LEFT JOIN accounting_accounts a ON a.id=p.cuenta_contable_id WHERE p.fecha_emision BETWEEN ${from}::date AND ${to}::date OR regexp_replace(COALESCE(NULLIF(p.periodo,''),p.special_details->>'period',''),'[[:space:]]','','g') IN(${period},${reportPeriod},${reportPeriod.replace("/", "-")},${String(Number(period.slice(5))) + "/" + period.slice(0, 4)}) ORDER BY p.id`,
  );
  const purchases = assignedCandidates.filter(
      (r) => assignedPurchasePeriod(r) === period,
    ),
    activePurchases = purchases.filter((r) => r.estado !== "anulado");
  const pettyCash = await rows(
    sql`SELECT id,fecha::text,tipo,importe::text,concepto,signo,anulado FROM admin_cash_movements WHERE signo='-' AND anulado=false AND tipo NOT IN('arqueo') AND fecha BETWEEN ${from}::date AND ${to}::date ORDER BY id`,
  );
  const iibb = await rows(
    sql`SELECT id,fecha_retencion::text,importe_retenido::text,anulacion FROM iibb_retentions WHERE fecha_retencion BETWEEN ${from}::date AND ${to}::date AND anulacion=false ORDER BY id`,
  );
  const accounts = await rows(
    sql`SELECT id,codigo,nombre,area FROM accounting_accounts WHERE tipo='ingreso' AND activo=true AND area IS NOT NULL ORDER BY id`,
  );
  const cc =
    await rows(sql`SELECT m.entity_type,m.entity_id,COALESCE(c.razon_social,a.razon_social,NULLIF(concat_ws(' ',g.last_name,g.first_name),''),m.entity_id) AS name,SUM(m.amount)::text AS balance,COUNT(*)::int AS count,
    jsonb_agg(jsonb_build_array(m.id,m.date,m.type,m.amount,m.voided,m.reversal_movement_id,m.reversal_of_movement_id,m.area,m.description,m.reference,m.payment_method,m.retentions,m.payment_id,m.group_payment_id) ORDER BY m.id) AS provenance
    FROM account_movements m LEFT JOIN companies c ON m.entity_type='company' AND c.id=m.entity_id LEFT JOIN agencies a ON m.entity_type='agency' AND a.id=m.entity_id LEFT JOIN guests g ON m.entity_type='guest' AND g.id=m.entity_id
    WHERE m.date<=${to}::date AND ${activeSalesRecord("account_movement", sql`m.id`)} GROUP BY m.entity_type,m.entity_id,c.razon_social,a.razon_social,g.last_name,g.first_name ORDER BY m.entity_type,m.entity_id`);
  const payableCandidates = await rows(
    sql`SELECT p.id,p.tipo_comprobante,p.numero_comprobante,p.fecha_emision::text,p.periodo,p.estado,p.monto_total::text,p.saldo_pendiente::text,COALESCE(s.razon_social,p.proveedor_nombre,'Sin proveedor') AS name FROM purchase_invoices p LEFT JOIN accounting_suppliers s ON s.id=p.supplier_id WHERE p.fecha_emision<=${to}::date AND p.estado IN('pendiente','parcial') AND p.saldo_pendiente<>0 ORDER BY p.id`,
  );
  const payables = payableCandidates.filter((r) =>
    isSupplierPayableDocument(r.tipo_comprobante),
  );
  const bank = await bankReconciliationPeriod(from, to);
  const gerencialEvidence = [
    evidence(
      "report:aggregate",
      "Informe completo de Estado de Resultados",
      to,
      management.ingresos.totalIngresos,
      "referencia",
      { report: management },
    ),
    ...lodging.nights.map((n) =>
      evidence(
        "night:" + n.reservationId + ":" + n.date + ":" + n.roomId,
        `Noche ${n.date} · ${n.reservationId}`,
        n.date,
        n.amount ?? 0,
        n.phase,
        { ...n },
      ),
    ),
    ...operational.map((r) =>
      evidence(
        r.kind + ":" + r.id,
        `${({ restaurant: "Restaurante", spa_payment: "Cobro SPA", event_payment: "Cobro Eventos", other_charge: "Otros cargos" } as Record<string, string>)[r.kind] ?? r.kind} · ${r.id}`,
        date(r.date),
        r.amount,
        r.status ?? "",
        r.detail,
      ),
    ),
    ...emittedPurchases.map((r) =>
      evidence(
        "purchase:" + r.id,
        `${r.tipo_comprobante} ${r.numero_comprobante}`,
        date(r.fecha_emision),
        r.monto_total,
        r.estado ?? "",
        r,
      ),
    ),
    ...pettyCash.map((r) =>
      evidence(
        "admin_cash:" + r.id,
        String(r.concepto ?? r.tipo),
        date(r.fecha),
        r.importe,
        r.tipo,
        r,
      ),
    ),
    ...iibb.map((r) =>
      evidence(
        "iibb:" + r.id,
        "Retención IIBB",
        date(r.fecha_retencion),
        r.importe_retenido,
        "vigente",
        r,
      ),
    ),
    ...accounts.map((r) =>
      evidence("account:" + r.id, `${r.codigo} ${r.nombre}`, "", 0, r.area, r),
    ),
  ];
  const saleRows = invoices.filter(fiscalDocumentIncluded),
    credits = saleRows.filter((r) => r.tipo_comprobante.startsWith("NC"));
  const purchasingTotals = purchaseReportTotals(
    activePurchases
      .filter((r) => r.tipo_comprobante !== "RETENCION")
      .map((r) => normalizeClosePurchase(r)),
  );
  const sections: CloseSection[] = [
    section({
      id: "management",
      label: "Reporte gerencial existente",
      criterion:
        "Se conserva el Estado de Resultados actual: alojamiento por noche; Restaurante al cierre; SPA y Eventos por cobro; otros cargos por fecha. Costos de compras y Caja administrativa según fecha usada por ese reporte. Fechas tal como las usa el reporte gerencial original. No es un resultado devengado uniforme ni una liquidación impositiva.",
      metrics: [
        metric("lodging", "Alojamiento", management.ingresos.alojamiento),
        metric("restaurant", "Restaurant", management.ingresos.restaurant),
        metric("spa", "SPA · cobros según reporte", management.ingresos.spa),
        metric(
          "events",
          "Eventos · cobros según reporte",
          management.ingresos.eventos,
        ),
        metric("other", "Otros servicios", management.ingresos.otrosServicios),
        metric(
          "total",
          "Ingresos del reporte",
          management.ingresos.totalIngresos,
        ),
        metric(
          "costs",
          "Costos de mercadería del reporte",
          management.costosMercaderia.totalCostos,
        ),
        metric(
          "expenses",
          "Gastos operativos del reporte",
          management.gastosOperativos.totalGastosOperativos,
        ),
        metric("result", "Resultado del reporte", management.resultadoNeto),
      ],
      evidence: gerencialEvidence,
      warnings: [
        "El reporte combina criterios de producción y cobro. Sus importes no se suman con Facturación ni Caja.",
        ...Object.entries(lodging.warnings)
          .filter(([, n]) => Number(n) > 0)
          .map(
            ([key, n]) =>
              `Alojamiento: ${({ estimatedNights: "noches con importe distribuido de reservas antiguas", missingRateNights: "noches sin tarifa guardada confiable", unassignedReservations: "reservas sin habitación asignada", invalidStays: "estadías con fechas inválidas", overlappingRoomNights: "noches con asignaciones superpuestas", occupiedBlockedNights: "noches ocupadas con bloqueo de Mantenimiento" } as Record<string, string>)[key] ?? key} · ${n}`,
          ),
        "Los costos del reporte conservan las reglas y signos históricos; no equivalen automáticamente al consumo económico del mes.",
      ],
    }),
    section({
      id: "collections",
      label: "Cobros registrados en Caja",
      criterion:
        "Mismos ingresos activos del informe diario de Caja. Fecha local de Argentina, sin aperturas ni movimientos informativos. La emisión de documentos y las distribuciones de grupos no se vuelven a sumar. La clasificación documental es la disponible al preparar esta versión.",
      metrics: [
        metric("total", "Cobros registrados", cash.totalGeneral),
        ...Object.entries(CASH_DOCUMENT_LABELS).map(([key, label]) =>
          metric(
            key,
            label,
            sum(cash.movimientos, (r) =>
              r.documentClass === key ? r.amount : 0,
            ),
          ),
        ),
        ...Object.entries(cash.totalPorMetodo).map(([key, n]) =>
          metric("method:" + key, `Medio: ${key}`, n),
        ),
      ],
      evidence: cash.movimientos.map((r) =>
        evidence(
          String(r.id),
          r.referencia || r.descripcion || String(r.id),
          String((r as any).date ?? ""),
          r.amount,
          r.documentClass ?? "unclassified",
          r,
        ),
      ),
      warnings: cash.movimientos.some((r) =>
        ["pending", "unclassified"].includes(r.documentClass ?? ""),
      )
        ? [
            "Hay cobros pendientes de facturación o clasificación. Se puede aprobar dejando observaciones.",
          ]
        : [],
    }),
    section({
      id: "sales",
      label: "Facturación emitida",
      criterion:
        "Facturas y notas de débito confirmadas menos notas de crédito, por fecha de emisión. Se conserva la factura original y se resta su NC una sola vez, en el mes de la NC. Documentos internos y borradores no integran el total fiscal. No representa otro ingreso ni otro cobro.",
      metrics: [
        metric(
          "count",
          "Documentos fiscales confirmados",
          saleRows.length,
          "count",
        ),
        metric(
          "total",
          "Facturación fiscal neta de NC",
          sum(saleRows, signedFiscalAmount),
        ),
        metric(
          "credits",
          "Notas de crédito",
          sum(credits, (r) => Math.abs(Number(r.monto_total))),
        ),
        metric(
          "pending",
          "Documentos pendientes o internos",
          invoices.length - saleRows.length,
          "count",
        ),
        metric(
          "simulated",
          "Documentos fiscales en modo de prueba",
          saleRows.filter((r) => r.modo_ficticio).length,
          "count",
        ),
      ],
      evidence: invoices.map((r) =>
        evidence(
          String(r.id),
          `${r.tipo_comprobante} ${r.punto_venta}-${r.numero} · ${r.cliente_razon_social}`,
          r.fecha_emision,
          fiscalDocumentIncluded(r) ? signedFiscalAmount(r) : 0,
          r.estado,
          { ...r, included: fiscalDocumentIncluded(r) },
        ),
      ),
      warnings: invoices.some(
        (r) =>
          !fiscalDocumentIncluded(r) && /^(F|NC|ND)/.test(r.tipo_comprobante),
      )
        ? [
            "Hay documentos fiscales sin confirmar; no están incluidos en el total.",
          ]
        : [],
    }),
    section({
      id: "purchases",
      label: "Compras y documentos administrativos del período",
      criterion:
        "Período asignado al documento (MM/AAAA o AAAA-MM); si está vacío o no se reconoce, fecha de emisión con observación. Se usa el resumen existente de comprobantes de compra: NC restan una sola vez, aunque el original ya guarde un negativo; los anulados se conservan en detalle sin sumar. IVA y certificados de retención se distinguen de gastos. Es un total documental, no otro egreso de Caja ni un costo devengado uniforme.",
      metrics: [
        metric("net", "Neto documental de compras", purchasingTotals.neto),
        metric("vat", "IVA documental", purchasingTotals.iva),
        metric(
          "total",
          "Total de documentos sin certificados",
          purchasingTotals.total,
        ),
        metric(
          "retentions",
          "Certificados de retención recibidos",
          sum(
            activePurchases.filter((r) => r.tipo_comprobante === "RETENCION"),
            (r) => r.monto_total,
          ),
        ),
        metric("count", "Documentos del período", purchases.length, "count"),
      ],
      evidence: purchases.map((r) =>
        evidence(
          String(r.id),
          `${r.tipo_comprobante} ${r.numero_comprobante} · ${r.proveedor_nombre || "Proveedor"}`,
          date(r.fecha_emision),
          r.monto_total,
          r.estado ?? "",
          { ...r, assignedPeriod: assignedPurchasePeriod(r) },
        ),
      ),
      warnings: [
        ...(purchases.some((r) => !r.periodo && !r.special_details?.period)
          ? ["Hay documentos sin período asignado: se usó la fecha de emisión."]
          : []),
        ...(purchases.some((r) => {
          const raw = String(
            r.periodo || r.special_details?.period || "",
          ).trim();
          return (
            raw &&
            !/^(20\d{2}-(0[1-9]|1[0-2])|(0?[1-9]|1[0-2])[/-]20\d{2})$/.test(raw)
          );
        })
          ? [
              "Hay períodos de documento no reconocibles: se usó la fecha de emisión.",
            ]
          : []),
        "El reporte gerencial usa emisión, por lo que puede diferir de este detalle por período asignado.",
      ],
    }),
    section({
      id: "receivables",
      label: "Cuenta corriente al corte del mes",
      criterion:
        "Suma firmada de los movimientos originales de C.C. con fecha hasta el último día del mes, igual criterio del saldo de la cuenta. Incluye originales anulados y sus contraasientos; excluye el archivo de control. No suma saldos de Folio ni estima deudas por tarifas actuales. Refleja los registros que existen al revisar; una carga retroactiva aparecerá como diferencia.",
      metrics: [
        metric(
          "debt",
          "Saldos deudores de C.C.",
          sum(cc, (r) => Math.max(0, Number(r.balance))),
        ),
        metric(
          "credit",
          "Saldos a favor de C.C.",
          sum(cc, (r) => Math.max(0, -Number(r.balance))),
        ),
        metric(
          "net",
          "Saldo neto de C.C.",
          sum(cc, (r) => r.balance),
        ),
        metric(
          "accounts",
          "Cuentas con movimientos al corte",
          cc.length,
          "count",
        ),
      ],
      evidence: cc.map((r) =>
        evidence(
          r.entity_type + ":" + r.entity_id,
          r.name,
          to,
          r.balance,
          r.entity_type,
          {
            entityType: r.entity_type,
            entityId: r.entity_id,
            movementCount: r.count,
            ledgerFingerprint: closeHash(r.provenance),
          },
        ),
      ),
      warnings: [],
    }),
    section({
      id: "payables",
      label: "Pendientes de proveedores al preparar la revisión",
      criterion:
        "Saldo pendiente actual guardado en comprobantes de proveedores emitidos hasta el fin del mes. Es una consulta al momento de preparar la versión, no una reconstrucción del saldo histórico al último día. Los pagos posteriores al mes pueden modificar este panel; no se registran pagos nuevos.",
      metrics: [
        metric(
          "pending",
          "Pendiente actual de esos documentos",
          sum(payables, (r) => r.saldo_pendiente),
        ),
        metric(
          "count",
          "Documentos pendientes consultados",
          payables.length,
          "count",
        ),
      ],
      evidence: payables.map((r) =>
        evidence(
          String(r.id),
          `${r.tipo_comprobante} ${r.numero_comprobante} · ${r.name}`,
          r.fecha_emision,
          r.saldo_pendiente,
          r.estado,
          r,
        ),
      ),
      warnings: [
        "El saldo de proveedores es actual al revisar, no el saldo histórico del mes.",
      ],
    }),
    section({
      id: "reconciliation",
      label: "Conciliación bancaria y de tarjetas",
      criterion:
        "Misma bandeja y estados de conciliación, por fecha del movimiento del extracto. Se conservan vinculaciones, observaciones y revisiones por cambios de origen. Son evidencias bancarias: no se agregan a ingresos, cobros ni gastos. Los pendientes no impiden aprobar esta revisión.",
      metrics: ["pending", "partial", "reconciled", "review", "excluded"].map(
        (status) =>
          metric(
            status,
            {
              pending: "Pendientes",
              partial: "Parciales",
              reconciled: "Conciliados",
              review: "Origen para revisar",
              excluded: "Excluidos",
            }[status]!,
            bank.filter((r) => r.line.status === status).length,
            "count",
          ),
      ),
      evidence: bank.map((r) =>
        evidence(
          r.line.id,
          r.line.account + " · " + r.line.description,
          r.line.date,
          r.line.amount,
          r.line.status,
          { ...r },
        ),
      ),
      warnings: bank.some((r) =>
        ["pending", "partial", "review"].includes(r.line.status),
      )
        ? [
            "Hay movimientos bancarios pendientes o con diferencias para revisar.",
          ]
        : [],
    }),
  ];
  if (bank.length === 0)
    sections
      .find((s) => s.id === "reconciliation")!
      .warnings.push(
        "No hay extractos importados para este mes; el estado bancario todavía no fue verificado.",
      );
  if (
    operational.some((r) => r.kind === "event_payment" && r.status !== "active")
  )
    sections
      .find((s) => s.id === "management")!
      .warnings.push(
        "El gerencial incluye pagos de Eventos no vigentes según su criterio actual; revisar antes de usar ese resultado.",
      );
  sections.push(...await monthlyAreaSections(from, to, lodging, activePurchases.map(normalizeClosePurchase)));
  const payload: ClosePayload = {
    schemaVersion: 2,
    period,
    from,
    to,
    currency: "ARS",
    provisional: period >= today.slice(0, 7),
    sections,
    managementReport: management,
  };
  // Compare only closed months and the approved snapshot of the preceding month.
  // The baseline and its values become part of this immutable payload.
  if(!payload.provisional){
    const [year,month]=period.split("-").map(Number);
    const previousPeriod=new Date(Date.UTC(year,month-2,1)).toISOString().slice(0,7);
    const [previous]=await rows(sql`SELECT period,version,payload FROM monthly_financial_closes WHERE period=${previousPeriod} ORDER BY version DESC LIMIT 1`);
    if(previous && previous.payload.schemaVersion===2 && !previous.payload.provisional){
      const before=monthlyCloseOverview(previous.payload), metrics=monthlyCloseOverview(payload).flatMap(m=>{
        const old=before.find(b=>b.key===m.key);
        const sectionId=m.key.split(":")[0];
        const a=previous.payload.sections.find((s:CloseSection)=>s.id===sectionId);
        const b=sections.find(s=>s.id===sectionId);
        return old && a?.criterion===b?.criterion ? [{label:m.label,value:m.value,previous:old.value,unit:m.unit}]:[];
      });
      if(metrics.length)payload.comparison={period:previous.period,version:previous.version,metrics};
    }
  }
  return payload;
}
