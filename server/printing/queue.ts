import { isBeverageForKitchen } from "@shared/menuBeverages";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { db, withDatabaseTransaction } from "../db";
import {
  readKitchenPrinting,
  kitchenPrintingKey,
} from "@shared/kitchen-printing";
import type {
  PrintDestination,
  PrintKind,
  TicketSnapshot,
  TicketLine,
} from "@shared/restaurantPrinting";
export const printLock = () =>
  db.execute(
    sql`SELECT pg_advisory_xact_lock(hashtext('restaurant-printing'),0)`,
  );
export const rows = async (q: any) => (await db.execute(q)).rows as any[];
export async function printingEnabled() {
  const [r] = await rows(
    sql`SELECT value FROM system_settings WHERE key=${kitchenPrintingKey}`,
  );
  const [c] = await rows(
    sql`SELECT enabled FROM kitchen_print_control WHERE id=true`,
  );
  return !!c?.enabled && readKitchenPrinting(r?.value).restaurant;
}
export async function orderSnapshot(orderId: string): Promise<TicketSnapshot> {
  const [r] = await rows(
    sql`SELECT o.*,COALESCE(t.table_number::text,o.order_label,'Sin mesa') AS mesa,COALESCE(a.name,oa.name,'Restaurant') AS sector FROM restaurant_orders o LEFT JOIN restaurant_tables t ON t.id=o.table_id LEFT JOIN restaurant_areas a ON a.id=t.area_id LEFT JOIN restaurant_areas oa ON oa.id=o.area_id WHERE o.id=${orderId}`,
  );
  if (!r)
    throw Object.assign(Error("Comanda no encontrada"), { statusCode: 404 });
  return {
    number: r.order_number,
    table: r.mesa,
    area: r.sector,
    waiter: r.waiter_name || "Sin mozo",
    at: new Date().toISOString(),
    lines: [],
    total: r.total,
    activeCourse: r.active_course || 1,
  };
}
export async function itemSnapshots(
  orderId: string,
  ids?: string[],
): Promise<TicketLine[]> {
  const found = await rows(
    sql`SELECT i.id,i.quantity,i.notes,i.course,i.paid,i.subtotal::text AS amount,m.name,m.print_in_kitchen,c.name AS category_name,c.is_beverage FROM order_items i JOIN menu_items m ON m.id=i.menu_item_id JOIN menu_categories c ON c.id=m.category_id WHERE i.order_id=${orderId} AND i.status<>'cancelled' ${
      ids
        ? sql`AND i.id IN (${sql.join(
            ids.map((id) => sql`${id}`),
            sql`,`,
          )})`
        : sql``
    } ORDER BY i.created_at,i.id`,
  );
  return found.map((r) => {
    const isBeverage = isBeverageForKitchen({
      name: r.name,
      categoryName: r.category_name,
      isBeverage: r.is_beverage,
      printInKitchen: r.print_in_kitchen,
    });
    return {
      ...r,
      name: r.name,
      categoryName: r.category_name,
      printInKitchen: r.print_in_kitchen,
      isBeverage,
      is_beverage: isBeverage,
    };
  });
}
export async function enqueuePrint(
  orderId: string,
  eventKey: string,
  kind: PrintKind,
  snapshot: TicketSnapshot,
  actor: string,
  destinations: PrintDestination[],
  copyOf?: string,
) {
  if (kind !== "test" && !(await printingEnabled())) return [];
  const result = [];
  let kitchenLines = snapshot.lines;
  if (
    kind !== "test" &&
    destinations.some((destination) => destination !== "bar") &&
    snapshot.lines.length
  ) {
    const categories = await rows(
      sql`SELECT i.id,m.name AS item_name,m.print_in_kitchen,c.name,c.is_beverage FROM order_items i JOIN menu_items m ON m.id=i.menu_item_id JOIN menu_categories c ON c.id=m.category_id WHERE i.id IN (${sql.join(
        snapshot.lines.map((line) => sql`${line.id}`),
        sql`,`,
      )})`,
    );
    const current = new Map(
      categories.map((category) => [
        category.id,
        isBeverageForKitchen({
          name: category.item_name,
          categoryName: category.name,
          isBeverage: category.is_beverage,
          printInKitchen: category.print_in_kitchen,
        }),
      ]),
    );
    kitchenLines = snapshot.lines.filter(
      (line) =>
        !(
          current.get(line.id) ??
          isBeverageForKitchen({
            name: line.name,
            categoryName: line.categoryName,
            isBeverage: line.isBeverage,
            printInKitchen: line.printInKitchen,
          })
        ),
    );
  }
  for (const destination of destinations) {
    const filtered =
      destination === "bar" || kind === "test"
        ? snapshot
        : { ...snapshot, lines: kitchenLines };
    if (
      kind !== "test" &&
      destination !== "bar" &&
      !filtered.lines.length &&
      !(kind === "sale" && copyOf)
    )
      continue;
    // SALE is a service notice. Keep no dishes to prepare, including on copies.
    const ticket = kind === "sale" ? { ...filtered, lines: [] } : filtered;
    const id = randomUUID();
    const [job] = await rows(
      sql`INSERT INTO kitchen_print_jobs(id,order_id,event_key,destination,kind,snapshot,item_ids,created_by,copy_of)VALUES(${id},${orderId},${eventKey},${destination},${kind},${JSON.stringify(ticket)}::jsonb,${JSON.stringify(ticket.lines.map((l) => l.id))}::jsonb,${actor},${copyOf || null}::uuid) ON CONFLICT(event_key,destination) DO NOTHING RETURNING id`,
    );
    if (job) result.push(job.id);
  }
  return result;
}
export async function confirmKitchen(orderId: string, actor: string) {
  return withDatabaseTransaction(async () => {
    const [order] = await rows(
      sql`SELECT id,status,active_course FROM restaurant_orders WHERE id=${orderId} FOR UPDATE`,
    );
    await printLock();
    if (!order)
      throw Object.assign(Error("Orden no encontrada"), { statusCode: 404 });
    if (["closed", "cancelled"].includes(order.status))
      throw Object.assign(Error("La comanda está cerrada o anulada"), {
        statusCode: 409,
      });
    const pending = await rows(
      sql`SELECT id FROM order_items WHERE order_id=${orderId} AND sent_at IS NULL AND status IN('pending','waiting_course') ORDER BY id FOR UPDATE`,
    );
    if (!pending.length) return { count: 0, jobs: [] };
    const enabled = await printingEnabled();
    const snapshot = await orderSnapshot(orderId);
    delete snapshot.total;
    const items = await itemSnapshots(
      orderId,
      pending.map((i) => i.id),
    );
    snapshot.lines = items
      .filter((i: any) => !i.is_beverage)
      .map(({ amount, ...i }) => i);
    const previous = await rows(
      sql`SELECT id FROM kitchen_print_jobs WHERE order_id=${orderId} AND kind IN('order','addition') LIMIT 1`,
    );
    const [epoch] = await rows(
      sql`SELECT enabled_at FROM kitchen_print_control WHERE id=true`,
    );
    const currentIds = new Set(
      (
        await rows(
          sql`SELECT id FROM order_items WHERE order_id=${orderId} AND (created_at AT TIME ZONE 'UTC')>=${epoch?.enabled_at || new Date()}::timestamptz`,
        )
      ).map((r) => r.id),
    );
    snapshot.lines = snapshot.lines.filter((l) => currentIds.has(l.id));
    const jobs =
      enabled && snapshot.lines.length
        ? await enqueuePrint(
            orderId,
            "confirm:" + randomUUID(),
            previous.length ? "addition" : "order",
            snapshot,
            actor,
            ["cold", "hot"],
          )
        : [];
    await db.execute(
      sql`UPDATE order_items SET sent_at=now(),status=CASE WHEN COALESCE(course,1)<=${order.active_course || 1} THEN 'preparing' ELSE 'waiting_course' END WHERE id IN(${sql.join(
        pending.map((i) => sql`${i.id}`),
        sql`,`,
      )})`,
    );
    return { count: pending.length, jobs };
  });
}
/** Called while holding the order and dispatch locks. Queue sequence keeps the
 * complete comanda ahead of its SALE even when the connector has not claimed it. */
export async function queueKitchenSale(
  orderId: string,
  actor: string,
  requestId: string,
  course?: number,
) {
  const existing = await rows(
    sql`SELECT id FROM kitchen_print_jobs WHERE order_id=${orderId} AND event_key=${"sale:" + orderId + ":" + requestId}`,
  );
  if (existing.length) return existing.map((job) => job.id);
  if (!(await printingEnabled())) return [];
  const sent = await rows(
    sql`SELECT DISTINCT jsonb_array_elements_text(item_ids) AS id FROM kitchen_print_jobs WHERE order_id=${orderId} AND destination='hot' AND copy_of IS NULL AND kind IN('order','addition','change') AND status IN('queued','claimed','sending','spooled','uncertain','confirmed')`,
  );
  const lines = sent.length
    ? (
        await itemSnapshots(
          orderId,
          sent.map((row) => row.id),
        )
      ).filter(
        (line) =>
          !line.isBeverage &&
          (course === undefined || (line.course || 1) === course),
      )
    : [];
  if (course !== undefined && !lines.length) {
    // Beverage-only steps and confirmations made without capture still advance.
    // Never recover an old preparation or its notice on a later activation.
    return [];
  }
  if (!lines.length)
    throw Object.assign(
      Error(
        "Primero confirmá la comanda completa para enviar este paso a cocina.",
      ),
      { statusCode: 409 },
    );
  const snapshot = await orderSnapshot(orderId);
  delete snapshot.total;
  const [count] = await rows(
    sql`SELECT count(*)::int AS n FROM kitchen_print_jobs WHERE order_id=${orderId} AND kind='sale'`,
  );
  snapshot.reference = "Aviso SALE #" + (Number(count.n) + 1);
  snapshot.saleCourse = course;
  snapshot.lines = lines;
  return enqueuePrint(
    orderId,
    "sale:" + orderId + ":" + requestId,
    "sale",
    snapshot,
    actor,
    ["hot"],
  );
}

export async function advanceKitchenCourse(
  orderId: string,
  actor: string,
  requestId: string,
  course: number,
) {
  return withDatabaseTransaction(async () => {
    const [order] = await rows(
      sql`SELECT id,status,active_course FROM restaurant_orders WHERE id=${orderId} FOR UPDATE`,
    );
    if (!order || ["closed", "cancelled"].includes(order.status))
      throw Object.assign(Error("La comanda no está abierta."), {
        statusCode: 409,
      });
    await printLock();
    const currentCourse = order.active_course || 1;
    // An exact retry or another waiter clicking the same step cannot fire the next.
    if (currentCourse >= course)
      return { activeCourse: currentCourse, activatedItems: 0, jobs: [] };
    const [next] = await rows(
      sql`SELECT min(course)::int AS course FROM order_items WHERE order_id=${orderId} AND course>${currentCourse} AND status NOT IN('cancelled','served')`,
    );
    if (course !== next?.course)
      throw Object.assign(
        Error("Actualizá la comanda antes de dar SALE al siguiente paso."),
        { statusCode: 409 },
      );
    const pending = await rows(
      sql`SELECT id,sent_at FROM order_items WHERE order_id=${orderId} AND course=${course} AND status='waiting_course' FOR UPDATE`,
    );
    if (!pending.length || pending.some((item) => !item.sent_at))
      throw Object.assign(
        Error("Confirmá la comanda completa antes de dar SALE."),
        { statusCode: 409 },
      );
    const jobs = await queueKitchenSale(orderId, actor, requestId, course);
    await db.execute(
      sql`UPDATE restaurant_orders SET active_course=${course} WHERE id=${orderId}`,
    );
    await db.execute(
      sql`UPDATE order_items SET status='preparing' WHERE order_id=${orderId} AND course=${course} AND status='waiting_course'`,
    );
    return { activeCourse: course, activatedItems: pending.length, jobs };
  });
}
/** Capture before deletion; cancel only work that has never been claimed. */
export async function cancelPrintedItems(
  orderId: string,
  itemIds: string[] | null,
  reason: string,
  actor: string,
) {
  await printLock();
  const previous = await rows(
    sql`SELECT * FROM kitchen_print_jobs WHERE order_id=${orderId} AND kind IN('order','addition','change') ${
      itemIds
        ? sql`AND item_ids ?| ARRAY[${sql.join(
            itemIds.map((id) => sql`${id}`),
            sql`,`,
          )}]`
        : sql``
    } ORDER BY sequence FOR UPDATE`,
  );
  if (!previous.length) return;
  const snapshot = await orderSnapshot(orderId);
  delete snapshot.total;
  snapshot.reason = reason;
  const current = new Map(
    (await itemSnapshots(orderId, itemIds || undefined)).map((l) => [l.id, l]),
  );
  const byId = new Map<string, TicketLine>();
  const destinations = new Set<PrintDestination>();
  for (const job of previous) {
    const relevant = (job.snapshot as TicketSnapshot).lines.filter(
      (l) => !itemIds || itemIds.includes(l.id),
    );
    if (!relevant.length) continue;
    if (
      ["queued", "claimed"].includes(job.status) &&
      !job.snapshot.preparationSent
    ) {
      const keep = (job.snapshot as TicketSnapshot).lines.filter(
        (l) => itemIds && !itemIds.includes(l.id),
      );
      await db.execute(
        sql`UPDATE kitchen_print_jobs SET status='cancelled',detail='Anulado antes del envío',finished_at=clock_timestamp() WHERE id=${job.id}`,
      );
      if (keep.length)
        await enqueuePrint(
          orderId,
          "replace:" + job.id + ":" + randomUUID(),
          job.kind,
          { ...job.snapshot, lines: keep },
          actor,
          [job.destination],
        );
    } else if (!["cancelled"].includes(job.status)) {
      if (["queued", "claimed"].includes(job.status))
        await db.execute(
          sql`UPDATE kitchen_print_jobs SET status='cancelled',finished_at=clock_timestamp(),detail='Reasignación anulada' WHERE id=${job.id}::uuid`,
        );
      destinations.add(job.destination);
      for (const line of relevant) {
        const actual = current.get(line.id);
        byId.set(
          line.id,
          actual ? { ...line, quantity: actual.quantity } : line,
        );
      }
    }
  }
  snapshot.lines = [...byId.values()];
  snapshot.reference = [
    ...new Set(
      previous
        .filter(
          (j) =>
            !["queued", "claimed", "cancelled"].includes(j.status) ||
            j.snapshot.preparationSent,
        )
        .map(
          (j) =>
            `Preparación original: ${j.snapshot.number}, mesa ${j.snapshot.table}`,
        ),
    ),
  ].join(" / ");
  if (snapshot.lines.length && destinations.size)
    await enqueuePrint(
      orderId,
      "cancel:" + randomUUID(),
      "cancel",
      snapshot,
      actor,
      [...destinations],
    );
}
export async function queueBarDocument(
  orderId: string,
  eventKey: string,
  kind: "bill" | "payment",
  actor: string,
  reference?: string,
) {
  await printLock();
  if (!(await printingEnabled())) return [];
  const snapshot = await orderSnapshot(orderId);
  snapshot.lines = (await itemSnapshots(orderId)).filter(
    (line: any) => !line.paid,
  );
  snapshot.reference = reference;
  return enqueuePrint(orderId, eventKey, kind, snapshot, actor, ["bar"]);
}
export async function queuePaymentReceipt(
  orderId: string,
  payment: {
    id: string;
    amount: string;
    sourceLabel: string | null;
    paymentMethod: string;
  },
  actor: string,
) {
  await printLock();
  if (!(await printingEnabled())) return;
  const snapshot = await orderSnapshot(orderId);
  snapshot.lines = [];
  snapshot.total = payment.amount;
  snapshot.reference =
    "Pago registrado: " +
    payment.sourceLabel +
    " / Medio: " +
    payment.paymentMethod;
  await enqueuePrint(
    orderId,
    "payment:" + payment.id,
    "payment",
    snapshot,
    actor,
    ["bar"],
  );
}
/** Called inside the operation's transaction, independently of its cash classification. */
export async function queueSettlementReceipt(
  orderId: string,
  operation: {
    key: string;
    scope: string;
    document: string;
    amount: string;
    methods: { method: string; amount: string; roomReservationId?: string }[];
    itemIds?: string[];
    unpaidOnly?: boolean;
    discount?: string;
    advance?: string;
    comments?: string | null;
    customer?: string;
    itemDescriptions?: Record<string, unknown>;
  },
  actor: string,
) {
  await printLock();
  if (!(await printingEnabled())) return [];
  const snapshot = await orderSnapshot(orderId);
  snapshot.lines = (await itemSnapshots(orderId, operation.itemIds))
    .filter((line: any) => !operation.unpaidOnly || !line.paid)
    .map((line) => {
      const override = operation.itemDescriptions?.[line.id];
      const custom = line.notes?.match(/^\[(.+?)\]/)?.[1];
      return {
        ...line,
        name:
          typeof override === "string" && override.trim()
            ? override.trim()
            : custom || line.name,
      };
    });
  snapshot.total = operation.amount;
  // Freeze the actual destination of THIS settlement in its print snapshot.
  // Split/item payments may charge a different reservation from the order;
  // the client-supplied room label must never decide what gets printed.
  const methods: NonNullable<TicketSnapshot["settlement"]>["methods"] = [];
  const roomNumbers = new Map<string, string>();
  for (const method of operation.methods) {
    let roomNumber: string | undefined;
    if (method.roomReservationId) {
      if (!roomNumbers.has(method.roomReservationId)) {
        const [room] = await rows(
          sql`SELECT rm.room_number FROM reservations r LEFT JOIN rooms rm ON rm.id=r.room_id WHERE r.id=${method.roomReservationId}`,
        );
        roomNumbers.set(
          method.roomReservationId,
          room?.room_number || "Sin numero registrado",
        );
      }
      roomNumber = roomNumbers.get(method.roomReservationId);
    }
    methods.push({
      method: method.method,
      amount: method.amount,
      ...(roomNumber ? { roomNumber } : {}),
    });
  }
  snapshot.settlement = {
    scope: operation.scope,
    document: operation.document,
    methods,
    subtotal: (
      snapshot.lines.reduce(
        (sum, line) => sum + Math.round(Number(line.amount || 0) * 100),
        0,
      ) / 100
    ).toFixed(2),
    discount: operation.discount,
    advance: operation.advance,
    comments: operation.comments || undefined,
    customer: operation.customer,
  };
  return enqueuePrint(
    orderId,
    "settlement:" + operation.key,
    "payment",
    snapshot,
    actor,
    ["bar"],
  );
}
export async function notifyPrintedChange(
  orderId: string,
  itemId: string,
  actor: string,
) {
  await printLock();
  if (!(await printingEnabled())) return;
  const previous = await rows(
    sql`SELECT * FROM kitchen_print_jobs WHERE order_id=${orderId} AND item_ids ? ${itemId} AND kind IN('order','addition','change') AND status<>'cancelled' FOR UPDATE`,
  );
  if (!previous.length) return;
  const snapshot = await orderSnapshot(orderId);
  delete snapshot.total;
  snapshot.lines = (await itemSnapshots(orderId, [itemId])).map(
    ({ amount, ...line }) => line,
  );
  snapshot.reason = "Actualización del paso de servicio";
  snapshot.preparationSent = true;
  const attempted = new Set<PrintDestination>();
  for (const job of previous) {
    if (["queued", "claimed"].includes(job.status)) {
      await db.execute(
        sql`UPDATE kitchen_print_jobs SET status='cancelled',detail='Reemplazado por una corrección antes del envío',finished_at=clock_timestamp() WHERE id=${job.id}::uuid`,
      );
      await enqueuePrint(
        orderId,
        "replace:" + job.id + ":" + randomUUID(),
        job.kind,
        {
          ...job.snapshot,
          lines: job.snapshot.lines.map((l: TicketLine) =>
            l.id === itemId ? snapshot.lines[0] : l,
          ),
        },
        actor,
        [job.destination],
      );
    } else attempted.add(job.destination);
  }
  if (attempted.size)
    await enqueuePrint(
      orderId,
      "change:" + randomUUID(),
      "change",
      snapshot,
      actor,
      [...attempted],
    );
}
/** A move changes service location, never the number of dishes to prepare.
 * Claimed-but-not-started work can still be revoked under the dispatch lock. */
export async function notifyPrintedTransfer(
  sourceId: string,
  targetId: string,
  items: Array<{ id: string; sourceItemId?: string; quantity: number }>,
  actor: string,
) {
  await printLock();
  if (!(await printingEnabled()) || !items.length) return;
  const sourceIds = items.map((i) => i.sourceItemId || i.id);
  const history = await rows(
    sql`SELECT * FROM kitchen_print_jobs WHERE order_id=${sourceId} AND kind IN('order','addition','change') AND status<>'cancelled' AND item_ids ?| ARRAY[${sql.join(
      sourceIds.map((id) => sql`${id}`),
      sql`,`,
    )}] ORDER BY sequence DESC FOR UPDATE`,
  );
  const target = await orderSnapshot(targetId);
  delete target.total;
  const targetLines = new Map(
    (
      await itemSnapshots(
        targetId,
        items.map((i) => i.id),
      )
    ).map((i) => [i.id, i]),
  );
  const selected = new Set<string>();
  const plans = new Map<
    string,
    {
      destination: PrintDestination;
      attempted: boolean;
      lines: TicketLine[];
      reference: string;
    }
  >();
  const touched = new Map<string, Map<string, number>>();
  for (const job of history) {
    for (const item of items) {
      const original = item.sourceItemId || item.id,
        key = job.destination + ":" + original;
      if (selected.has(key) || !job.item_ids.includes(original)) continue;
      selected.add(key);
      const line = targetLines.get(item.id);
      if (!line) continue;
      const attempted =
        !!job.snapshot.preparationSent ||
        !["queued", "claimed"].includes(job.status);
      const planKey = job.destination + ":" + attempted;
      if (!plans.has(planKey))
        plans.set(planKey, {
          destination: job.destination,
          attempted,
          lines: [],
          reference: `Origen: comanda ${job.snapshot.number}, mesa ${job.snapshot.table}. ${attempted ? "YA ENVIADO: NO DUPLICAR PREPARACION." : ""}`,
        });
      const { amount, ...ticketLine } = line;
      plans
        .get(planKey)!
        .lines.push({ ...ticketLine, quantity: item.quantity });
      if (["queued", "claimed"].includes(job.status)) {
        if (!touched.has(job.id)) touched.set(job.id, new Map());
        touched.get(job.id)!.set(original, item.quantity);
      }
    }
  }
  for (const [jobId, quantities] of touched) {
    const job = history.find((j) => j.id === jobId)!;
    await db.execute(
      sql`UPDATE kitchen_print_jobs SET status='cancelled',finished_at=clock_timestamp(),detail='Reubicado antes del envío' WHERE id=${jobId}::uuid`,
    );
    const keep = job.snapshot.lines
      .map((l: TicketLine) => ({
        ...l,
        quantity: l.quantity - (quantities.get(l.id) || 0),
      }))
      .filter((l: TicketLine) => l.quantity > 0);
    if (keep.length)
      await enqueuePrint(
        sourceId,
        "move-remaining:" + jobId + ":" + randomUUID(),
        job.kind,
        { ...job.snapshot, lines: keep },
        actor,
        [job.destination],
      );
  }
  for (const plan of plans.values()) {
    const snapshot = {
      ...target,
      lines: plan.lines,
      reason: plan.attempted
        ? "Cambio de mesa / sector. No volver a preparar."
        : undefined,
      reference: plan.reference,
      preparationSent: plan.attempted,
    };
    await enqueuePrint(
      targetId,
      "move:" + randomUUID(),
      plan.attempted ? "change" : "order",
      snapshot,
      actor,
      [plan.destination],
    );
  }
}
