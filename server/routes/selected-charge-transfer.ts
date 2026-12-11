import type { Express } from "express";
import type { PoolClient } from "pg";
import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { pool } from "../db";
import { requireAuth, requireRole } from "../auth";

import { invoiceSourceConflict } from "../billing/chargeFiscalHistory";
import {
  chargeUnits,
  unitParent,
  type ChargeBillingTransfer,
} from "@shared/chargeUnits";
import { getArgentinaOperationalDate } from "../utils/argentinaDateTime";
const inputSchema = z
  .object({
    requestId: z.string().uuid(),
    targetReservationId: z.string().min(1).max(200),
    sources: z
      .array(
        z
          .object({
            id: z.string().min(1).max(300),
            amountCents: z.number().int().positive().max(9_999_999_999),
          })
          .strict(),
      )
      .min(1)
      .max(1000),
    note: z.string().trim().max(500).default(""),
  })
  .strict();
const fail = (message: string, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode });
const money = (cents: number) => (cents / 100).toFixed(2);
async function folio(c: PoolClient, id: string) {
  let row = (
    await c.query(
      "SELECT * FROM folios WHERE entity_type='reservation' AND entity_id=$1 FOR UPDATE",
      [id],
    )
  ).rows[0];
  if (!row) {
    await c.query(
      "INSERT INTO folios(id,codigo,entity_type,entity_id,status) VALUES($1,'RS-'||lpad(nextval('folio_seq_reservation')::text,6,'0'),'reservation',$2,'open') ON CONFLICT DO NOTHING",
      [randomUUID(), id],
    );
    row = (
      await c.query(
        "SELECT * FROM folios WHERE entity_type='reservation' AND entity_id=$1 FOR UPDATE",
        [id],
      )
    ).rows[0];
  }
  if (!row || row.status !== "open" || row.closed_at)
    throw fail(
      "La cuenta de origen o destino está cerrada. Actualizá la reserva.",
    );
  return row;
}
async function recalculate(c: PoolClient, id: string) {
  await c.query(
    "UPDATE folios SET total_charges=(SELECT COALESCE(sum(amount),0) FROM folio_movements WHERE folio_id=$1 AND type IN('charge','transfer_in')),total_payments=(SELECT COALESCE(sum(amount),0) FROM folio_movements WHERE folio_id=$1 AND type IN('payment','advance','discount','transfer_out','void')) WHERE id=$1",
    [id],
  );
  await c.query(
    "UPDATE folios SET balance=total_charges-total_payments WHERE id=$1",
    [id],
  );
}
async function transferTransaction<T>(
  sourceId: string,
  targetId: string,
  operation: string,
  action: (c: PoolClient, links: any[], groups: string[]) => Promise<T>,
): Promise<T> {
  const c = await pool.connect();
  let begun = false;
  try {
    await c.query("BEGIN");
    begun = true;
    const lock = async (key: string) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [key]);
    };
    await lock(operation);
    const links = (
      await c.query(
        "SELECT reservation_id,group_id FROM group_reservation_links WHERE reservation_id=ANY($1::varchar[]) ORDER BY group_id,reservation_id",
        [[sourceId, targetId]],
      )
    ).rows;
    if (
      [sourceId, targetId].some(
        (id) => links.filter((link) => link.reservation_id === id).length > 1,
      )
    )
      throw fail(
        "Una reserva tiene más de un vínculo grupal y requiere revisión.",
      );
    const groups = [
      ...new Set<string>(links.map((link) => link.group_id)),
    ].sort();
    for (const group of groups) await lock("group-invoice:" + group);
    for (const id of [sourceId, targetId].sort())
      await lock("folio-invoice:" + id);
    const result = await action(c, links, groups);
    await c.query("COMMIT");
    begun = false;
    return result;
  } catch (error) {
    if (begun) await c.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    c.release();
  }
}
export function registerSelectedChargeTransferRoutes(app: Express) {
  app.post(
    "/api/reservations/:id/transfer-selected-charges",
    requireAuth,
    requireRole([
      "admin",
      "manager",
      "reception",
      "jefe_recepcion",
      "comercial",
    ]),
    async (req, res) => {
      try {
        const input = inputSchema.parse(req.body),
          sourceId = req.params.id,
          targetId = input.targetReservationId;
        if (sourceId === targetId)
          throw fail(
            "Origen y destino deben ser habitaciones diferentes.",
            400,
          );
        if (
          new Set(input.sources.map((s) => s.id)).size !==
            input.sources.length ||
          input.sources.some(
            (s) =>
              s.id === "accommodation" ||
              s.id.startsWith("accommodation:") ||
              s.id.startsWith("payment:"),
          )
        )
          throw fail(
            "Seleccioná sólo cargos extra, sin alojamiento ni cobros.",
            400,
          );
        const normalized = {
          sourceId,
          targetId,
          note: input.note,
          sources: [...input.sources].sort((a, b) => a.id.localeCompare(b.id)),
        };
        const hash = createHash("sha256")
          .update(JSON.stringify(normalized))
          .digest("hex");
        const auditId = "selected-charge-transfer:" + input.requestId;
        const result = await transferTransaction(
          sourceId,
          targetId,
          auditId,
          async (c, links, groups) => {
            const prior = (
              await c.query(
                "SELECT details FROM audit_logs WHERE id=$1 AND module='reservation_charge_transfer'",
                [auditId],
              )
            ).rows[0];
            if (prior) {
              const saved = JSON.parse(prior.details);
              if (saved.hash !== hash)
                throw fail(
                  "La solicitud de transferencia cambió. Actualizá la selección.",
                );
              return saved.result;
            }
            if (groups.length)
              await c.query(
                "SELECT id FROM groups WHERE id=ANY($1::varchar[]) ORDER BY id FOR UPDATE",
                [groups],
              );
            const stays = (
              await c.query(
                "SELECT r.id,r.status,rm.room_number FROM reservations r LEFT JOIN rooms rm ON rm.id=r.room_id WHERE r.id=ANY($1::varchar[]) ORDER BY r.id FOR UPDATE OF r",
                [[sourceId, targetId]],
              )
            ).rows;
            if (
              stays.length !== 2 ||
              stays.some((r) => r.status !== "checked_in")
            )
              throw fail(
                "Las dos habitaciones deben tener una reserva alojada activa.",
              );
            const currentLinks = (
              await c.query(
                "SELECT reservation_id,group_id FROM group_reservation_links WHERE reservation_id=ANY($1::varchar[]) ORDER BY group_id,reservation_id",
                [[sourceId, targetId]],
              )
            ).rows;
            if (JSON.stringify(currentLinks) !== JSON.stringify(links))
              throw fail(
                "Cambió la vinculación grupal. Actualizá antes de transferir.",
              );
            const parentIds = [
              ...new Set(input.sources.map((s) => unitParent(s.id) || s.id)),
            ].sort();
            const rows = (
              await c.query(
                "SELECT * FROM charges WHERE id=ANY($1::varchar[]) ORDER BY id FOR UPDATE",
                [parentIds],
              )
            ).rows;
            if (rows.length !== parentIds.length)
              throw fail(
                "Los cargos seleccionados cambiaron. Actualizá la Prefactura.",
              );
            const sourceGroup = links.find(
              (r) => r.reservation_id === sourceId,
            )?.group_id;
            const plans = [];
            for (const row of rows) {
              if (
                row.reservation_id !== sourceId ||
                row.status !== "active" ||
                !["otros", "minibar"].includes(row.category) ||
                Number(row.amount) <= 0 ||
                String(row.id).startsWith("checkout-discount:")
              )
                throw fail(
                  "Uno de los cargos no pertenece a esta habitación o no es transferible.",
                );
              const selected = input.sources.filter(
                (s) => (unitParent(s.id) || s.id) === row.id,
              );
              const conflict = await invoiceSourceConflict(
                c,
                sourceId,
                row.id,
                undefined,
                false,
                sourceGroup,
                selected.every((s) => !!unitParent(s.id))
                  ? selected.map((s) => s.id)
                  : undefined,
              );
              if (conflict) throw fail(conflict);
              const oldTransfers: ChargeBillingTransfer[] =
                row.billing_transfers || [];
              const available = chargeUnits({
                id: row.id,
                description: row.description,
                amount: row.amount,
                category: row.category,
                hospitalityUnits: row.hospitality_units,
                billingTransfers: oldTransfers,
              });

              if (
                selected.some(
                  (s) =>
                    !available.some(
                      (u) =>
                        u.id === s.id &&
                        Math.round(Number(u.amount) * 100) === s.amountCents,
                    ),
                )
              )
                throw fail(
                  "Cambió el importe o alguna unidad ya fue transferida. Actualizá la Prefactura.",
                );
              // Do not mix legacy amount-only transfers with unit ownership.
              const legacy = (
                await c.query(
                  "SELECT id FROM charges WHERE reservation_id=$1 AND status='active' AND amount<0 AND description LIKE $2 AND description NOT LIKE '%[selected-transfer:%'",
                  [sourceId, "%[xfer:" + row.id + "]%"],
                )
              ).rows;
              if (legacy.length)
                throw fail(
                  "El cargo tiene una transferencia anterior por importe; requiere revisar su saldo.",
                );
              const mirrors = (
                await c.query(
                  "SELECT fm.* FROM folio_movements fm WHERE fm.source_type='charge' AND fm.source_id=$1 AND fm.type='charge' FOR UPDATE",
                  [row.id],
                )
              ).rows;
              if (
                mirrors.length > 1 ||
                mirrors.some(
                  (m) =>
                    Math.round(Number(m.amount) * 100) !==
                    Math.round(Number(row.amount) * 100),
                )
              )
                throw fail(
                  "El cargo requiere conciliar su registro de origen antes de transferir.",
                );
              plans.push({ row, selected, oldTransfers, mirrors });
            }
            const source = await folio(c, sourceId),
              target = await folio(c, targetId);
            const sourceRoom =
                stays.find((r) => r.id === sourceId)?.room_number || "origen",
              targetRoom =
                stays.find((r) => r.id === targetId)?.room_number || "destino";
            const created: string[] = [];
            let totalCents = 0;
            for (const plan of plans) {
              const { row, selected, oldTransfers, mirrors } = plan;
              if (mirrors.length && mirrors[0].folio_id !== source.id)
                throw fail(
                  "El cargo está registrado en otro folio. Actualizá la cuenta.",
                );
              if (!mirrors.length)
                await c.query(
                  "INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id,registered_by) VALUES($1,$2,'charge',$3,$4,'charge',$5,$6)",
                  [
                    randomUUID(),
                    source.id,
                    row.amount,
                    row.description,
                    row.id,
                    req.user!.id,
                  ],
                );
              const amount = selected.reduce(
                (sum, s) => sum + s.amountCents,
                0,
              );
              totalCents += amount;
              const offsetCharge = randomUUID();
              const originDescription =
                "Cargo transferido a Hab. " +
                targetRoom +
                " [xfer:" +
                row.id +
                "] [selected-transfer:" +
                input.requestId +
                "]";
              const available = chargeUnits({
                id: row.id,
                description: row.description,
                amount: row.amount,
                hospitalityUnits: row.hospitality_units,
                billingTransfers: oldTransfers,
              });
              const transfers: ChargeBillingTransfer[] = [];
              for (const selectedUnit of selected) {
                const targetCharge = randomUUID();
                created.push(targetCharge);
                const description =
                  available.find((u) => u.id === selectedUnit.id)!.description +
                  " [Transferido desde Hab. " +
                  sourceRoom +
                  "]";
                transfers.push({
                  unit: unitParent(selectedUnit.id)
                    ? Number(
                        selectedUnit.id.slice(
                          selectedUnit.id.lastIndexOf(":") + 1,
                        ),
                      )
                    : 1,
                  amountCents: selectedUnit.amountCents,
                  requestId: input.requestId,
                  targetChargeId: targetCharge,
                });
                await c.query(
                  "INSERT INTO charges(id,reservation_id,description,amount,date,category,status,created_by) VALUES($1,$2,$3,$4,$5,$6,'active',$7)",
                  [
                    targetCharge,
                    targetId,
                    description,
                    money(selectedUnit.amountCents),
                    getArgentinaOperationalDate(),
                    row.category,
                    req.user!.id,
                  ],
                );
                await c.query(
                  "INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id,related_folio_id,registered_by) VALUES($1,$2,'charge',$3,$4,'charge',$5,$6,$7)",
                  [
                    randomUUID(),
                    target.id,
                    money(selectedUnit.amountCents),
                    description,
                    targetCharge,
                    source.id,
                    req.user!.id,
                  ],
                );
              }
              // Allocation changes billing ownership without changing the original
              // amount, units, recurring price or included-service provenance.
              await c.query(
                "UPDATE charges SET billing_transfers=$1::jsonb WHERE id=$2",
                [JSON.stringify([...oldTransfers, ...transfers]), row.id],
              );
              await c.query(
                "INSERT INTO charges(id,reservation_id,description,amount,date,category,status,created_by) VALUES($1,$2,$3,$4,$5,'transfer_out','active',$6)",
                [
                  offsetCharge,
                  sourceId,
                  originDescription,
                  money(-amount),
                  getArgentinaOperationalDate(),
                  req.user!.id,
                ],
              );
              await c.query(
                "INSERT INTO folio_movements(id,folio_id,type,amount,description,source_type,source_id,related_folio_id,registered_by) VALUES($1,$2,'charge',$3,$4,'selected_charge_transfer',$5,$6,$7)",
                [
                  randomUUID(),
                  source.id,
                  money(-amount),
                  originDescription,
                  row.id,
                  target.id,
                  req.user!.id,
                ],
              );
            }
            if (!Number.isSafeInteger(totalCents))
              throw fail("Importe inválido.", 400);
            await recalculate(c, source.id);
            await recalculate(c, target.id);
            const result = {
              success: true,
              chargesTransferred: input.sources.length,
              amount: money(totalCents),
              targetReservationId: targetId,
              targetChargeIds: created,
              accommodationTransferred: false,
              paymentsTransferred: 0,
            };
            await c.query(
              "INSERT INTO audit_logs(id,user_id,user_name,action,module,entity_type,entity_id,description,details,timestamp) VALUES($1,$2,$3,'update','reservation_charge_transfer','reservation',$4,'Transferencia de cargos seleccionados entre habitaciones',$5,now())",
              [
                auditId,
                req.user!.id,
                req.user!.username,
                sourceId,
                JSON.stringify({
                  hash,
                  selection: normalized,
                  result,
                  originalCharges: plans.map((p) => ({
                    id: p.row.id,
                    amount: p.row.amount,
                    description: p.row.description,
                  })),
                }),
              ],
            );
            return result;
          },
        );
        res.json(result);
      } catch (error: any) {
        res
          .status(error instanceof z.ZodError ? 400 : error.statusCode || 500)
          .json({
            error:
              error instanceof z.ZodError
                ? "Selección de cargos inválida."
                : error.statusCode
                  ? error.message
                  : "No se pudo confirmar la transferencia. Reintentá la misma operación.",
          });
      }
    },
  );
}
