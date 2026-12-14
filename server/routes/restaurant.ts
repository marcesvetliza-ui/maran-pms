import {registerRestaurantDirectStock} from "../restaurantDirectStock";
import { advanceKitchenCourse, confirmKitchen, cancelPrintedItems, queueBarDocument, queueSettlementReceipt, notifyPrintedChange, notifyPrintedTransfer, rows as printRows, printLock, printingEnabled } from '../printing/queue';
import {restaurantEventOrderContext,applyRestaurantEventCredit,prepareRestaurantEventFinalDocument,completeRestaurantEventFinalDocument} from '../restaurantEvents';
import {validatePhysicalTableCreation,validateLegacyTablePatch,retiredEventPreloadError,retiredEventPreloadMessage} from '../restaurantLegacyEvents';
import {hasLegacyEventPreload} from '@shared/restaurant-event-legacy';
import { registerRestaurantAreaSettingsRoutes } from './restaurantAreaSettings';
import {registerRestaurantLayoutRoutes} from './restaurantLayout';
import {copyDishRecipe} from "../copyDishRecipe";
import { recipeLoadingReview } from "@shared/recipeLoadingReview";
import { recipeLoadingIssues } from "../recipeLoadingReview";
import {selectRestaurantItemQuantities} from "../restaurantItemQuantities";
import { restaurantCashPosting } from "@shared/restaurant-settlement";
import { nonFiscalCollectionError } from "@shared/cash-document-classification";
import type { Express } from "express";
import { storage } from "../db-storage";
import { requireAuth, requirePermission } from "../auth";
import { hasPermission } from "../permissions";
import { advanceCourseRequest, PRINT_PERMISSION } from "@shared/restaurantPrinting";
import { emitirFactura } from "../billing/invoiceService";
import { restaurantPaymentTransaction, afterRestaurantPaymentCommit } from "../restaurantPaymentTransaction";
import { requestRestaurantInvoiceReconciliation } from "../billing/restaurantInvoiceReconciliation";
import { db, pool, withDatabaseTransaction } from "../db";
import { restaurantTables, restaurantAreas, restaurantOrders, orderItems, orderSplits, menuItems, menuCategories, recipes, recipeIngredients, inventoryItems, stockMovements, cashMovements } from "@shared/schema";
import { eq, and, not, inArray, gte, lte, sql } from "drizzle-orm";
import { sendEmailWithPdfAttachment } from "../email-service";
import { generateRestaurantOrderReceiptPdf, getRestaurantReceiptTypeLabel } from "../restaurantPdfs";
import { assertFinancialSchemaReady } from "../migrate";
import { withFinancialScopeLock } from "../nightlyPricingGuard";
import { getArgentinaOperationalDate, getArgentinaOperationalParts } from "../utils/argentinaDateTime";

async function registerRestaurantCashMovement(...args: Parameters<typeof storage.registerCashMovement>) {
  const posting = restaurantCashPosting(args[4]);
  const originalMethod = args[4];
  const methodLabel = ({ consumo_interno: "Consumo Interno", pedidos_ya: "Pedidos Ya", room_charge: "Cargo a Habitación", cuenta_habitacion: "Cargo a Habitación", gift_voucher: "Voucher de Regalo" } as Record<string, string>)[originalMethod] || originalMethod;
  args[3] += ` · ${getRestaurantReceiptTypeLabel(args[8])} · ${methodLabel}`;
  args[4] = posting.paymentMethod;
  args[6] = posting.movementType;
  const movement=await storage.registerCashMovement(...args);
  return movement;
}

function settlementMethods(methods: {method: string; amount: string; roomReservationId?: string}[]) {
  const labels: Record<string, string> = {
    cash: "Efectivo", efectivo: "Efectivo", tarjeta_credito: "Tarjeta de crédito",
    tarjeta_debito: "Tarjeta de débito", transferencia: "Transferencia", mercadopago: "Mercado Pago", mercado_pago: "Mercado Pago",
    cuenta_corriente: "Cuenta corriente", consumo_interno: "Consumo interno", pedidos_ya: "Pedidos Ya",
    cuenta_habitacion: "Cargo a habitación", room_charge: "Cargo a habitación", gift_voucher: "Voucher de regalo",
  };
  return methods.map(row => ({method: labels[row.method] || row.method, amount: row.amount,...(row.roomReservationId?{roomReservationId:row.roomReservationId}:{})}));
}

async function restaurantReceiptTotal(order: { id: string; status: string; total: string | null }) {
  if (order.status !== "closed") return order.total || "0";
  const [settlement] = await db.select({ total: sql<string>`sum(${cashMovements.amount}::numeric)` })
    .from(cashMovements).where(and(eq(cashMovements.sourceId, order.id), eq(cashMovements.anulado, false),
      inArray(cashMovements.sourceType, ["restaurant_order", "restaurant_partial", "restaurant_split"])));
  return settlement?.total ?? order.total ?? "0";
}

// Serializa la apertura de mesa: el chequeo de "¿hay una orden activa para
// esta mesa?" y el insert de la orden nueva no son atómicos entre sí, así que
// dos requests concurrentes (doble tap, dos mozos) podían pasar el chequeo
// antes de que cualquiera de los dos insertara, dejando dos órdenes activas
// para la misma mesa. El lock serializa ambos pasos por mesa.
async function withTableOpenLock<T>(tableId: string, action: () => Promise<T>): Promise<T> {
  const client = await pool.connect();
  const lockKey = `restaurant-table-open:${tableId}`;
  try {
    await client.query("SELECT pg_advisory_lock(hashtext($1))", [lockKey]);
    return await action();
  } finally {
    await client.query("SELECT pg_advisory_unlock(hashtext($1))", [lockKey]).catch(() => undefined);
    client.release();
  }
}

// Registra el cargo a la reserva (tabla `charges`, para el saldo que ve
// recepción) Y el movimiento en el folio de la reserva (tabla `folios` /
// `folio_movements`, lo que efectivamente imprime "Imprimir Folio"). Antes
// solo se hacía lo primero, así que un consumo de Restaurant cargado a la
// habitación quedaba bien reflejado en el saldo pero ausente del folio
// impreso que se le entrega al huésped.
async function chargeReservationForRestaurant(
  reservationId: string,
  description: string,
  amount: string,
  date: string,
  registeredBy?: string,
) {
  const charge = await storage.createCharge({
    reservationId,
    description,
    amount,
    category: "restaurant",
    date,
  });
  try {
    await storage.addFolioCharge(
      "reservation", reservationId, parseFloat(amount), description,
      "charge", charge.id, registeredBy,
    );
  } catch (e) {
    console.error("[Folio] Error registrando cargo a habitación (restaurant):", e);
    throw e;
  }
  return charge;
}

function paymentCents(value: unknown): number | null {
  if ((typeof value !== "string" && typeof value !== "number") || value === "") return null;
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0) return null;
  // Match the two-decimal amounts actually persisted by the payment routes.
  const cents = Math.round(Number(amount.toFixed(2)) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

async function validRestaurantRoomReservation(id: unknown): Promise<boolean> {
  if (typeof id !== "string" || !id.trim()) return false;
  const reservation = await storage.getReservation(id);
  return !!reservation && reservation.status === "checked_in";
}

async function queueRestaurantInvoice(data: Parameters<typeof emitirFactura>[0]): Promise<void> {
  if(data.restaurantOrderId&&await prepareRestaurantEventFinalDocument(data.restaurantOrderId,data)){
    const id=data.restaurantOrderId;
    afterRestaurantPaymentCommit(()=>completeRestaurantEventFinalDocument(id));return;
  }
  afterRestaurantPaymentCommit(async () => {
    try {
      const invoice = await withFinancialScopeLock(`restaurant-invoice:${data.restaurantOrderId}`, () => emitirFactura(data));
      try { requestRestaurantInvoiceReconciliation(Number(invoice.id)); }
      catch { console.warn('[Restaurant] Verificación administrativa pendiente; se conserva el cierre y su comprobante.'); }
      return { invoiceId: invoice.id };
    } catch (error) {
      console.error("[Billing] Error emitiendo factura restaurant:", error);
      return {};
    }
  });
}

export function registerRestaurantRoutes(app: Express) {
  registerRestaurantDirectStock(app);
  registerRestaurantLayoutRoutes(app);
  registerRestaurantAreaSettingsRoutes(app);
  // Restaurant Areas
  app.get("/api/restaurant/areas", async (req, res) => {
    try {
      const areas = await storage.getRestaurantAreas();
      res.json(areas);
    } catch (error) {
      res.status(500).json({ error: "Error fetching areas" });
    }
  });

  app.post("/api/restaurant/areas", async (req, res) => {
    try {
      const area = await storage.createRestaurantArea(req.body);
      res.status(201).json(area);
    } catch (error) {
      res.status(500).json({ error: "Error creating area" });
    }
  });

  app.patch("/api/restaurant/areas/:id", async (req, res) => {
    try {
      const area = await storage.updateRestaurantArea(req.params.id, req.body);
      if (!area) return res.status(404).json({ error: "Area not found" });
      res.json(area);
    } catch (error) {
      res.status(500).json({ error: "Error updating area" });
    }
  });

  app.delete("/api/restaurant/areas/:id", async (req, res) => {
    try {
      await storage.deleteRestaurantArea(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: "Error deleting area" });
    }
  });

  // Restaurant Tables
  app.get("/api/restaurant/tables", async (req, res) => {
    try {
      // Sincronizar tabla de mesas con el estado real de órdenes antes de devolver.
      // Esto elimina la race condition donde el cliente fetchea tables y orders en paralelo
      // pero closeStaleOrders() solo corre dentro del handler de orders.
      await storage.closeStaleOrders().catch(e => console.error("[closeStaleOrders en tables]", e));
      const tables = await storage.getRestaurantTables();
      res.json(tables);
    } catch (error) {
      res.status(500).json({ error: "Error fetching tables" });
    }
  });

  app.post("/api/restaurant/tables", async (req, res) => {
    try {
      validatePhysicalTableCreation(req.body);
      const table = await storage.createRestaurantTable(req.body);
      res.status(201).json(table);
    } catch (error: any) {
      res.status(error?.statusCode || 500).json({ error: error?.statusCode ? error.message : "No se pudo crear la mesa." });
    }
  });

  app.patch("/api/restaurant/tables/:id", async (req, res) => {
    try {
      const table = await withDatabaseTransaction(async () => {
        const [current] = await db.select().from(restaurantTables).where(eq(restaurantTables.id,req.params.id)).for('update');
        if (!current) return undefined;
        validateLegacyTablePatch(current,req.body);
        return storage.updateRestaurantTable(req.params.id,req.body);
      });
      if (!table) return res.status(404).json({ error: "Table not found" });
      res.json(table);
    } catch (error: any) {
      res.status(error?.statusCode || 500).json({ error: error?.statusCode ? error.message : "Error updating table" });
    }
  });

  app.delete("/api/restaurant/tables/:id", async (req, res) => {
    try {
      await withDatabaseTransaction(async () => {
        const [current] = await db.select().from(restaurantTables).where(eq(restaurantTables.id,req.params.id)).for('update');
        if (!current) return;
        if (hasLegacyEventPreload(current)) throw retiredEventPreloadError('La mesa conserva una precarga o datos anteriores. Revisalos antes de eliminarla; sus anticipos se conservan.');
        await storage.deleteRestaurantTable(req.params.id);
      });
      res.status(204).send();
    } catch (error: any) {
      res.status(error?.statusCode || 500).json({ error: error?.statusCode ? error.message : "Error deleting table" });
    }
  });

  // Menu Categories
  app.get("/api/restaurant/menu/categories", async (req, res) => {
    try {
      const categories = await storage.getMenuCategories();
      res.json(categories);
    } catch (error) {
      res.status(500).json({ error: "Error fetching menu categories" });
    }
  });

  app.post("/api/restaurant/menu/categories", async (req, res) => {
    try {
      const category = await storage.createMenuCategory(req.body);
      res.status(201).json(category);
    } catch (error) {
      res.status(500).json({ error: "Error creating category" });
    }
  });

  app.patch("/api/restaurant/menu/categories/:id", async (req, res) => {
    try {
      const category = await storage.updateMenuCategory(req.params.id, req.body);
      if (!category) return res.status(404).json({ error: "Category not found" });
      res.json(category);
    } catch (error) {
      res.status((error as any).statusCode || 500).json({ error: (error as any).message || "Error updating category" });
    }
  });

  app.delete("/api/restaurant/menu/categories/:id", async (req, res) => {
    try {
      await storage.deleteMenuCategory(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status((error as any).statusCode || 500).json({ error: (error as any).message || "Error deleting category" });
    }
  });

  // Menu Items
  app.get("/api/restaurant/menu/items", async (req, res) => {
    try {
      const items = await storage.getMenuItems();
      res.json(items);
    } catch (error) {
      res.status(500).json({ error: "Error fetching menu items" });
    }
  });

  app.post("/api/restaurant/menu/items", async (req, res) => {
    try {
      const item = await storage.createMenuItem(req.body);
      res.status(201).json(item);
    } catch (error) {
      const known = error as {statusCode?:number;message?:string};
      res.status(known.statusCode || 500).json({ error: known.statusCode ? known.message : "Error creating menu item" });
    }
  });

  app.patch("/api/restaurant/menu/items/:id", async (req, res) => {
    try {
      const item = await storage.updateMenuItem(req.params.id, req.body);
      if (!item) return res.status(404).json({ error: "Item not found" });
      res.json(item);
    } catch (error) {
      res.status((error as any).statusCode || 500).json({ error: (error as any).message || "Error updating menu item" });
    }
  });

  app.delete("/api/restaurant/menu/items/:id", async (req, res) => {
    try {
      const result = await storage.deleteMenuItem(req.params.id);
      if (!result.deleted && !result.deactivated) {
        return res.status(404).json({ error: "Item not found" });
      }
      if (result.deactivated) {
        return res.status(200).json({ deleted: false, deactivated: true, message: "Plato desactivado. Se conservan su receta y su historial." });
      }
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: "Error deleting menu item" });
    }
  });

  // Mozos eventuales — personal ocasional sin usuario del sistema (sin login
  // ni email), para poder sumarlos al selector de mozo sin pasar por el ABM
  // de usuarios. restaurant_orders.waiter_name es un snapshot de texto libre
  // (no una FK), así que solo hace falta alimentar el nombre.
  app.get("/api/restaurant/eventual-waiters", async (req, res) => {
    try {
      const activeOnly = req.query.activeOnly !== "false";
      const waiters = await storage.getEventualWaiters(activeOnly);
      res.json(waiters);
    } catch (error) {
      res.status(500).json({ error: "Error fetching eventual waiters" });
    }
  });

  app.post("/api/restaurant/eventual-waiters", async (req, res) => {
    try {
      const fullName = String(req.body?.fullName || "").trim();
      if (!fullName) return res.status(400).json({ error: "El nombre es requerido" });
      const waiter = await storage.createEventualWaiter({ fullName, isActive: "true" });
      res.status(201).json(waiter);
    } catch (error) {
      res.status((error as any)?.statusCode === 409 ? 409 : 500).json({ error: (error as any)?.statusCode === 409 ? (error as Error).message : "Error creating eventual waiter" });
    }
  });

  app.patch("/api/restaurant/eventual-waiters/:id", async (req, res) => {
    try {
      const isActive = req.body?.isActive === "false" ? "false" : "true";
      const waiter = await storage.updateEventualWaiter(req.params.id, { isActive });
      if (!waiter) return res.status(404).json({ error: "Eventual waiter not found" });
      res.json(waiter);
    } catch (error) {
      res.status((error as any)?.statusCode === 409 ? 409 : 500).json({ error: (error as any)?.statusCode === 409 ? (error as Error).message : "Error updating eventual waiter" });
    }
  });

  // Restaurant Orders
  app.get("/api/restaurant/orders", async (req, res) => {
    try {
      const status = req.query.status as string | undefined;
      const from = req.query.from as string | undefined;
      const to = req.query.to as string | undefined;
      // Auto-close stale orders (sin filtros = plano de mesas): cierra viejas y libera mesas
      if (!status && !from && !to) {
        await storage.closeStaleOrders().catch(e => console.error("[closeStaleOrders]", e));
      }
      const orders = await storage.getRestaurantOrders(status as any, from, to);
      const ordersWithSplits = await Promise.all(
        orders.map(async (order: any) => {
          const splits = await storage.getOrderSplits(order.id);
          return { ...order, splits };
        })
      );
      res.json(ordersWithSplits);
    } catch (error: any) {
      console.error("[GET /api/restaurant/orders] ERROR:", error?.message || error);
      res.status(500).json({ error: "Error fetching orders", detail: error?.message });
    }
  });

  app.get("/api/restaurant/orders/:id", async (req, res) => {
    try {
      const order = await storage.getRestaurantOrder(req.params.id);
      if (!order) return res.status(404).json({ error: "Order not found" });
      res.json(order);
    } catch (error) {
      res.status(500).json({ error: "Error fetching order" });
    }
  });

  // Get order detail by order number (for room folio voucher view)
  app.get("/api/restaurant/orders/by-number/:num", async (req, res) => {
    try {
      const [order] = await db
        .select()
        .from(restaurantOrders)
        .where(eq(restaurantOrders.orderNumber, req.params.num))
        .limit(1);
      if (!order) return res.status(404).json({ error: "Order not found" });

      const items = await db
        .select({
          id: orderItems.id,
          quantity: orderItems.quantity,
          unitPrice: orderItems.unitPrice,
          subtotal: orderItems.subtotal,
          notes: orderItems.notes,
          status: orderItems.status,
          menuItemName: menuItems.name,
        })
        .from(orderItems)
        .leftJoin(menuItems, eq(orderItems.menuItemId, menuItems.id))
        .where(and(eq(orderItems.orderId, order.id), not(inArray(orderItems.status, ["cancelled"]))));

      res.json({ ...order, items });
    } catch (error) {
      res.status(500).json({ error: "Error fetching order detail" });
    }
  });

  app.post("/api/restaurant/orders", async (req, res) => {
    try {
      const { waiterName, tableId, areaId, orderLabel } = req.body;
      const {legacyReservationId,...orderInput} = req.body;
      let legacyOrderData: {covers:number;orderLabel:string;notes?:string|null} | undefined;
      if (!tableId && !areaId) {
        return res.status(400).json({ error: "Se requiere mesa o area" });
      }
      if (!tableId && (!orderLabel || !orderLabel.trim())) {
        return res.status(400).json({ error: "Etiqueta de orden es requerida para areas sin mesas" });
      }
      const createOrder = async () => {
        const orderNumber = storage.generateOrderNumber();
        const order = await storage.createRestaurantOrder({
          ...orderInput,
          ...legacyOrderData,
          orderNumber,
          openedAt: new Date(),
        });
        if (order.tableId) {
          await storage.updateRestaurantTable(order.tableId, { status: "occupied" });
        }
        return order;
      };

      // Auto-cerrar solo órdenes VIEJAS (de días anteriores) de la misma mesa.
      // NO cerrar órdenes activas de HOY — si una orden de hoy existe para esta mesa,
      // devolver error para evitar destruir accidentalmente una comanda en curso.
      if (tableId) {
        // El chequeo de "¿hay una orden activa de hoy?" y el insert de la orden
        // nueva se serializan por mesa: sin el lock, dos requests concurrentes
        // podían pasar el chequeo antes de que cualquiera insertara, y la mesa
        // terminaba con dos órdenes activas en simultáneo.
        // Rejecting a waiter from an expired shift must also roll back the
        // existing stale-order cleanup; no previous order is lost on failure.
        const result = await withTableOpenLock(tableId, () => withDatabaseTransaction(async () => {
          const [openingTable] = await db.select().from(restaurantTables).where(eq(restaurantTables.id,tableId)).for('update');
          const eventOrder=await db.execute(sql`SELECT o.id,o.order_number AS "orderNumber" FROM restaurant_event_services s JOIN restaurant_event_assignments a ON a.reservation_id=s.reservation_id JOIN restaurant_orders o ON o.id=s.order_id WHERE a.table_id=${tableId} AND o.status NOT IN ('closed','cancelled')`);
          if(eventOrder.rows.length)return {conflict:eventOrder.rows[0] as {id:string;orderNumber:string}};
          // Verificar si hay una orden activa de HOY para esta mesa
          const activeToday = await db
            .select({ id: restaurantOrders.id, orderNumber: restaurantOrders.orderNumber })
            .from(restaurantOrders)
            .where(
              and(
                eq(restaurantOrders.tableId, tableId),
                not(inArray(restaurantOrders.status, ["closed", "cancelled"] as any[])),
                sql`DATE(${restaurantOrders.openedAt} AT TIME ZONE 'America/Argentina/Buenos_Aires') >= (NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`
              )
            )
            .limit(1);
          if (activeToday.length > 0) {
            return { conflict: activeToday[0] };
          }
          const openingArea = openingTable ? await storage.getRestaurantArea(openingTable.areaId) : null;
          if (openingTable?.status === 'preloaded') {
            legacyOrderData={covers:openingTable.eventSeats || openingTable.capacity,orderLabel:openingTable.eventClientName || `Mesa ${openingTable.tableNumber}`,notes:openingTable.eventNotes};
          } else if (openingArea?.areaType === 'event') {
            const pending = await db.execute(sql`SELECT r.guest_name,r.party_size,r.notes FROM table_reservations r WHERE r.table_id=${tableId}
              AND r.status IN ('pending','confirmed','check_in','seated')
              AND (r.reservation_date=${getArgentinaOperationalDate()} OR r.id=${legacyReservationId || ''})
              AND NOT EXISTS(SELECT 1 FROM restaurant_event_bookings eb WHERE eb.reservation_id=r.id)
              ORDER BY r.reservation_date,r.reservation_time,r.id LIMIT 1`);
            const reservation=pending.rows[0] as any;
            if (!reservation) throw retiredEventPreloadError();
            legacyOrderData={covers:reservation.party_size,orderLabel:reservation.guest_name,notes:reservation.notes};
          }
          // Cerrar órdenes viejas (de días anteriores) antes de crear la nueva
          const staleForTable = await db
            .select({ id: restaurantOrders.id })
            .from(restaurantOrders)
            .where(
              and(
                eq(restaurantOrders.tableId, tableId),
                not(inArray(restaurantOrders.status, ["closed", "cancelled"] as any[])),
                sql`DATE(${restaurantOrders.openedAt} AT TIME ZONE 'America/Argentina/Buenos_Aires') < (NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`
              )
            );
          if (staleForTable.length > 0) {
            const staleIds = staleForTable.map(o => o.id);
            await db
              .update(restaurantOrders)
              .set({ status: "closed" as any })
              .where(inArray(restaurantOrders.id, staleIds));
          }
          return { order: await createOrder() };
        }));
        if (result.conflict) {
          return res.status(409).json({
            error: "ORDEN_ACTIVA_EXISTENTE",
            message: `La mesa ya tiene una orden activa (${result.conflict.orderNumber}). Retomá desde la pantalla de mesas.`,
            orderId: result.conflict.id,
          });
        }
        return res.status(201).json(result.order);
      }

      if (areaId && (await storage.getRestaurantArea(areaId))?.areaType === 'event') throw retiredEventPreloadError();
      const order = await createOrder();
      res.status(201).json(order);
    } catch (error) {
      res.status((error as any)?.statusCode === 409 ? 409 : 500).json({ error: (error as any)?.statusCode === 409 ? (error as Error).message : "Error creating order" });
    }
  });

  app.patch("/api/restaurant/orders/:id", requireAuth, async(req,res)=>{
    try{
      const updated=await withDatabaseTransaction(async()=>{
        const [before]=await printRows(sql`SELECT id,table_id,area_id,order_label FROM restaurant_orders WHERE id=${req.params.id} FOR UPDATE`);
        if(!before)throw Object.assign(Error('Order not found'),{statusCode:404});
        const items=await storage.getOrderItems(req.params.id);
        const order=await storage.updateRestaurantOrder(req.params.id,req.body);
        if((req.body.tableId!==undefined&&req.body.tableId!==before.table_id)||(req.body.areaId!==undefined&&req.body.areaId!==before.area_id)||(req.body.orderLabel!==undefined&&req.body.orderLabel!==before.order_label))await notifyPrintedTransfer(req.params.id,req.params.id,items,req.user!.id);
        return order;
      });res.json(updated);
    }catch(error:any){res.status(error.statusCode||500).json({error:error.statusCode?error.message:'Error updating order'});}
  });

  // Close order and optionally charge to room
  app.post("/api/restaurant/orders/:id/close", restaurantPaymentTransaction(async (req, res) => {
    try {
      const order = await storage.getRestaurantOrder(req.params.id);
      if (!order) return res.status(404).json({ error: "Order not found" });
      // Evita re-ejecutar todos los efectos de cierre (caja, folio, factura,
      // descuento de stock) ante un doble click o un reintento sobre un pedido
      // que ya fue cerrado. El guard atómico más abajo (closeRestaurantOrderIfOpen)
      // cubre además la carrera entre dos requests simultáneos para el mismo pedido.
      if (order.status === "closed" || order.status === "cancelled") {
        return res.status(409).json({ error: "El pedido ya fue cerrado" });
      }

      const { chargeToRoom, roomNumber, reservationId, roomReservationId, receiptType, paymentMethod, discount, discountType, ccEntityType, ccEntityId, emitInvoice, vatCondition, customerRazonSocial, customerCuit, customerDni, puntoVenta: pvOverride, reservationAdvanceCredit, paymentSplits, voucherCode, voucherId, itemDescriptions, comments } = req.body;


      if (comments !== undefined && (typeof comments !== "string" || comments.length > 2000)) {
        return res.status(400).json({ error: "Los comentarios deben tener hasta 2000 caracteres" });
      }
      const collectionError = nonFiscalCollectionError(receiptType, Array.isArray(paymentSplits) && paymentSplits.length ? paymentSplits.map((row:any)=>row.method) : [chargeToRoom ? "room_charge" : (paymentMethod || "cash")], { restaurant: true });
      if (collectionError) return res.status(400).json({error:collectionError});
      // CUIT is mandatory when actually emitting Factura A / Factura C
      if (emitInvoice && ["factura_a", "factura_c"].includes(receiptType || "") && !(customerCuit || "").trim()) {
        return res.status(400).json({ error: "CUIT es requerido para emitir Factura A o Factura C" });
      }

      const effectiveReservationId = reservationId || roomReservationId;
      const primarySplit = Array.isArray(paymentSplits) && paymentSplits.length > 0 ? paymentSplits[0] : null;
      const effectivePrimaryMethod = primarySplit ? primarySplit.method : (paymentMethod || "cash");
      const hasRoomChargeSplits = Array.isArray(paymentSplits) && paymentSplits.some((s: any) => s?.method === "cuenta_habitacion");
      const isRoomCharge = chargeToRoom || receiptType === "cuenta_habitacion" || effectivePrimaryMethod === "cuenta_habitacion" || hasRoomChargeSplits;
      const effectivePaymentMethod = isRoomCharge && effectivePrimaryMethod === "cuenta_habitacion" ? "room_charge" : effectivePrimaryMethod;
      if (effectivePrimaryMethod === "cuenta_corriente") assertFinancialSchemaReady();

      const originalCents = paymentCents(order.total || "0");
      const discountValue = Number(discount ?? 0);
      if (originalCents === null || !Number.isFinite(discountValue) || discountValue < 0
        || (discountType === "percent" && discountValue > 100)) {
        return res.status(400).json({ error: "Revisá el total y el descuento del pedido; el porcentaje debe estar entre 0 y 100" });
      }
      const discountCents = discountType === "percent"
        ? Math.round(originalCents * discountValue / 100) : paymentCents(discountValue);
      if (discountCents === null || !Number.isSafeInteger(discountCents) || discountCents > originalCents) {
        return res.status(400).json({ error: "El descuento no puede superar el importe del pedido" });
      }
      // Validate before closing or spending an advance. Clamping only the
      // collection to zero left the invoice's original deductions negative.
      const advanceCents = paymentCents(reservationAdvanceCredit ?? 0);
      if (advanceCents === null || advanceCents > originalCents - discountCents) {
        return res.status(400).json({ error: "El anticipo aplicado no puede superar el saldo del pedido después del descuento" });
      }
      const discountAmount = discountCents / 100;
      const advanceCredit = advanceCents / 100;
      const finalTotal = (originalCents - discountCents - advanceCents) / 100;

      const eventContext=await restaurantEventOrderContext(order.id);
      if(eventContext&&advanceCents!==Math.min(Math.round(Number(eventContext.availableCredit)*100),originalCents-discountCents))return res.status(409).json({error:'Los anticipos disponibles cambiaron. Actualizá la cuenta.'});
      // Validate all tenders before closing the order, consuming a voucher or
      // writing any cash/room movement. Compare persisted amounts in cents.
      const totalCents = paymentCents(finalTotal);
      if (totalCents === null) return res.status(400).json({ error: "Total a cobrar inválido" });
      if (paymentSplits !== undefined) {
        if (!Array.isArray(paymentSplits) || paymentSplits.length === 0) {
          return res.status(400).json({ error: "Formas de pago inválidas" });
        }
        const amounts = paymentSplits.map((split: any) => split && paymentCents(split.amount));
        if (amounts.some((amount: any) => amount === null || amount === undefined)
          || paymentSplits.some((split: any) => typeof split?.method !== "string" || !split.method.trim())
          || amounts.reduce((sum: number, amount: number) => sum + amount, 0) !== totalCents) {
          return res.status(400).json({ error: "Las formas de pago deben sumar exactamente el total a cobrar" });
        }
        for (const split of paymentSplits) {
          if (split.method === "cuenta_habitacion" && !await validRestaurantRoomReservation(split.roomReservationId || effectiveReservationId)) {
            return res.status(400).json({ error: "Seleccioná una reserva alojada válida para el cargo a habitación" });
          }
        }
      }
      if (isRoomCharge && (!Array.isArray(paymentSplits) || paymentSplits.length <= 1)
        && !await validRestaurantRoomReservation(primarySplit?.roomReservationId || effectiveReservationId)) {
        return res.status(400).json({ error: "Seleccioná una reserva alojada válida para el cargo a habitación" });
      }

      const singleRoomReservationId = primarySplit?.roomReservationId || effectiveReservationId;
      const folioChargeTotal = (originalCents - discountCents) / 100;

      // Aplicar y consumir el voucher de regalo ANTES de cerrar el pedido: si
      // no está disponible (ya usado, vencido, área equivocada), el pedido no
      // debe quedar cerrado con un pago que en realidad no se cubrió.
      let giftVoucherApplicationId: string | null = null;
      if (voucherId) {
        const giftVoucherSplit = Array.isArray(paymentSplits) ? paymentSplits.find((s: any) => s.method === "gift_voucher") : null;
        const giftVoucherAmount = giftVoucherSplit
          ? parseFloat(giftVoucherSplit.amount || "0")
          : (effectivePrimaryMethod === "gift_voucher" ? finalTotal : 0);
        if (giftVoucherAmount > 0) {
          try {
            const actor = (req as any).user?.username || "sistema";
            const { application } = await storage.applyGiftVoucher(
              voucherId, "restaurant_order", req.params.id, giftVoucherAmount, actor,
            );
            giftVoucherApplicationId = application.id;
          } catch (e: any) {
            return res.status(400).json({ error: e?.message || "Error al aplicar el voucher de regalo" });
          }
        }
      }

      const updatedOrder = await storage.closeRestaurantOrderIfOpen(req.params.id, {
        status: "closed",
        closedAt: new Date(),
        chargedToRoom: isRoomCharge ? "true" : "false",
        roomNumber: roomNumber || null,
        receiptType: receiptType || null,
        paymentMethod: effectivePaymentMethod,
        total: String(finalTotal.toFixed(2)),
        notes: [comments !== undefined ? comments.trim() : order.notes, discountAmount > 0 ? `Descuento: $${discountAmount.toFixed(2)}` : null].filter(Boolean).join("\n") || null,
      });
      if (!updatedOrder) {
        return res.status(409).json({ error: "El pedido ya fue cerrado" });
      }

      if(eventContext)await applyRestaurantEventCredit(order.id,advanceCredit.toFixed(2),(folioChargeTotal).toFixed(2),(req as any).user?.id || (req as any).user?.username || 'sistema');

      // Room charges — support multiple cuenta_habitacion splits
      const today = getArgentinaOperationalDate();
      const orderLabel = `Restaurante - Pedido ${order.orderNumber}${discountAmount > 0 ? ` (Desc: $${discountAmount.toFixed(2)})` : ""}`;
      if (Array.isArray(paymentSplits) && paymentSplits.length > 1) {
        // Multi-split: handle room charges per split
        for (const split of paymentSplits) {
          if (split.method === "cuenta_habitacion") {
            await chargeReservationForRestaurant(
              split.roomReservationId || effectiveReservationId,
              `${orderLabel} — $${parseFloat(split.amount || "0").toFixed(2)}`,
              String(parseFloat(split.amount || "0").toFixed(2)),
              today,
              (req as any).user?.username,
            );
          }
        }
      } else if (isRoomCharge && singleRoomReservationId) {
        await chargeReservationForRestaurant(
          singleRoomReservationId,
          orderLabel,
          String(finalTotal.toFixed(2)),
          today,
          (req as any).user?.username,
        );
      }

      if (order.tableId) {
        await storage.updateRestaurantTable(order.tableId, { status: "available" });
      }

      if(!eventContext || finalTotal>0){
      const cashLabel = `Pedido ${order.orderNumber}${order.tableId ? "" : " (sin mesa)"}${discountAmount > 0 ? ` (Desc: $${discountAmount.toFixed(2)})` : ""}`;
      if (Array.isArray(paymentSplits) && paymentSplits.length > 1) {
        // Multi-split: one cash register entry per split
        for (const split of paymentSplits) {
          const splitAmt = parseFloat(split.amount || "0");
          if (splitAmt <= 0) continue;
          try {
            await registerRestaurantCashMovement(
              "restaurant", "restaurant_order", req.params.id,
              `${cashLabel} (${split.method})`,
              split.method, String(splitAmt.toFixed(2)),
              "income",
              undefined, receiptType
            );
          } catch (e) {
            console.error("Error registrando movimiento de caja (split):", e);
            throw e;
          }
        }
      } else {
        try {
          await registerRestaurantCashMovement(
            "restaurant", "restaurant_order", req.params.id, cashLabel,
            effectivePaymentMethod,
            String(finalTotal.toFixed(2)),
            "income",
            undefined, receiptType
          );
        } catch (e) {
          console.error("Error registrando movimiento de caja:", e);
          throw e;
        }
      }

      }

      // Motor financiero: escribir al folio del pedido (no aplica a consumos internos)
      if (effectivePaymentMethod !== "consumo_interno") {
        const ordLabel = `Pedido ${order.orderNumber}${discountAmount > 0 ? ` (Desc: $${discountAmount.toFixed(2)})` : ""}`;
        if (Array.isArray(paymentSplits) && paymentSplits.length > 1) {
          // Multi-split: one charge + one payment per split
          await storage.addFolioCharge(
            "restaurant_order", req.params.id,
            folioChargeTotal,
            ordLabel,
            "restaurant_order", req.params.id,
            (req as any).user?.username,
          );
          for (const [index, split] of paymentSplits.entries()) {
            const splitAmt = parseFloat(split.amount || "0");
            if (splitAmt <= 0) continue;
            await storage.addFolioPayment(
              "restaurant_order", req.params.id,
              splitAmt,
              `Cobro ${index + 1} — ${split.method}`,
              split.method, "restaurant_payment", req.params.id,
              undefined, (req as any).user?.username, receiptType,
            );
          }
        } else {
          await storage.addFolioCharge(
            "restaurant_order", req.params.id,
            folioChargeTotal,
            ordLabel,
            "restaurant_order", req.params.id,
            (req as any).user?.username,
          );
          await storage.addFolioPayment(
            "restaurant_order", req.params.id,
            finalTotal,
            `Cobro — ${effectivePaymentMethod}`,
            effectivePaymentMethod, "restaurant_payment", req.params.id,
            undefined, (req as any).user?.username, receiptType,
          );
        }
      }

      // Si es cuenta corriente y hay entidad especificada, crear movimiento CC
      if (effectivePrimaryMethod === "cuenta_corriente" && ccEntityType && ccEntityId) {
        const today = getArgentinaOperationalDate();
        const label = `Restaurante - Pedido ${order.orderNumber}${discountAmount > 0 ? ` (Desc: $${discountAmount.toFixed(2)})` : ""}`;
        await storage.createAccountMovement({
          entityType: ccEntityType as "company" | "agency",
          entityId: ccEntityId,
          date: today,
          type: "cargo",
          description: label,
          amount: String(finalTotal.toFixed(2)),
          area: "restaurant",
        });
      }

      // Mark reservation advances as applied to this order
      // Use the order's openedAt date (not today) to correctly find advances for multi-day orders.
      if (advanceCredit > 0 && order.tableId && !eventContext) {
        try {
          const orderDate = order.openedAt
            ? getArgentinaOperationalDate(order.openedAt)
            : getArgentinaOperationalDate();
          const tableAdvances = await storage.getReservationAdvancesByTable(order.tableId, orderDate);
          for (const adv of tableAdvances.filter(a => !a.appliedToOrderId)) {
            await (storage as any).applyReservationAdvancesToOrder(adv.reservationId, req.params.id);
          }
          // Clear event table advance after applying (prevents double-application on next event)
          const tableForAdv = await storage.getRestaurantTable(order.tableId);
          if (tableForAdv && (tableForAdv as any).eventAdvanceAmount) {
            await storage.updateRestaurantTable(order.tableId, {
              eventAdvanceAmount: null,
              eventAdvanceMethod: null,
              eventAdvanceDate: null,
            } as any);
          }
        } catch (e) {
          console.error("[Advances] Error aplicando adelantos al cierre:", e);
          throw e;
        }
      }

      // Obtener ítems del pedido (necesario tanto para la factura como para el stock)
      const orderItemsList = await storage.getOrderItems(req.params.id);

      // Find-or-create CF guest for auditability (Factura B — CF identificado con DNI)
      // This ensures the CF always exists as a traceable system record, enabling future NC-B issuance.
      let cfGuestId: string | undefined;
      if (emitInvoice && receiptType === "factura_b" && customerDni && customerRazonSocial) {
        try {
          const cleanDni = customerDni.replace(/\D/g, "");
          const matching = await storage.searchGuests(cleanDni);
          const existing = matching.find(g =>
            (g.documentNumber || "").replace(/\D/g, "") === cleanDni &&
            (!g.vatCondition || g.vatCondition === "consumidor_final")
          );
          if (existing) {
            cfGuestId = existing.id;
          } else {
            // Parse name: "JUAN PEREZ" → firstName = "JUAN", lastName = "PEREZ"
            const parts = customerRazonSocial.trim().split(/\s+/);
            const firstName = parts[0] || customerRazonSocial;
            const lastName = parts.slice(1).join(" ") || "-";
            const newCf = await storage.createGuest({
              firstName,
              lastName,
              documentType: "DNI",
              documentNumber: cleanDni,
              vatCondition: "consumidor_final",
              tipoPersona: "fisica",
            } as any);
            cfGuestId = newCf.id;
          }
        } catch (e) {
          console.error("[CF Guest] Error en find-or-create para Factura B:", e);
        }
      }

      // Emitir factura AFIP si se solicitó — nunca cuando el pago va a habitación
      let invoiceId: number | undefined;
      if (emitInvoice && !isRoomCharge && ["factura_a", "factura_b", "factura_c"].includes(receiptType || "")) {
        try {
          const tipo = receiptType === "factura_a" ? "FA" : receiptType === "factura_b" ? "FB" : "FC";
          const condicion = vatCondition || (receiptType === "factura_a" ? "responsable_inscripto" : "consumidor_final");

          // Construir ítems de factura: precio real por ítem + líneas negativas por descuento/seña
          const invoiceItems: { descripcion: string; cantidad: number; precioUnitario: number; alicuotaIva: "21"; subtotalNeto: number; subtotal: number }[] = [];

          for (const item of orderItemsList) {
            const menuItem = await storage.getMenuItem(item.menuItemId);
            // Nombre: override editado al cerrar (itemDescriptions) > customName
            // en notes (entre corchetes) > nombre del ítem de menú > fallback
            let itemName = menuItem?.name || "Ítem";
            const notesMatch = (item.notes || "").match(/^\[(.+?)\]/);
            if (notesMatch) itemName = notesMatch[1];
            const override = itemDescriptions?.[item.id];
            if (typeof override === "string" && override.trim()) itemName = override.trim();

            const grossItem = parseFloat(item.subtotal || "0");
            if (grossItem <= 0.001) continue;

            const qty = item.quantity || 1;
            const grossUnit = parseFloat((grossItem / qty).toFixed(2));
            const netUnit = parseFloat((grossUnit / 1.21).toFixed(4));
            // The stored line total is authoritative; rounding a divided unit
            // price first can lose a cent and turn a full discount negative.
            const grossTotal = parseFloat(grossItem.toFixed(2));
            const netTotal = parseFloat((netUnit * qty).toFixed(4));

            invoiceItems.push({ descripcion: itemName, cantidad: qty, precioUnitario: netUnit, alicuotaIva: "21" as const, subtotalNeto: netTotal, subtotal: grossTotal });
          }

          // Fallback: línea única si no hay ítems válidos
          if (invoiceItems.length === 0) {
            const gross = parseFloat((parseFloat(order.total || "0")).toFixed(2));
            const net = parseFloat((gross / 1.21).toFixed(4));
            invoiceItems.push({ descripcion: `Consumiciones Restaurante — Pedido ${order.orderNumber}`, cantidad: 1, precioUnitario: net, alicuotaIva: "21" as const, subtotalNeto: net, subtotal: gross });
          }

          // Línea negativa por descuento (si aplica)
          if (discountAmount > 0) {
            const netDisc = parseFloat((discountAmount / 1.21).toFixed(4));
            invoiceItems.push({ descripcion: `Descuento`, cantidad: 1, precioUnitario: -netDisc, alicuotaIva: "21" as const, subtotalNeto: -netDisc, subtotal: -parseFloat(discountAmount.toFixed(2)) });
          }

          // Línea negativa por seña/anticipo de reserva (si aplica)
          if (advanceCredit > 0) {
            const netAdv = parseFloat((advanceCredit / 1.21).toFixed(4));
            invoiceItems.push({ descripcion: eventContext ? `Anticipos aplicados` : `Seña / Anticipo reserva`, cantidad: 1, precioUnitario: -netAdv, alicuotaIva: "21" as const, subtotalNeto: -netAdv, subtotal: -parseFloat(advanceCredit.toFixed(2)) });
          }

          await queueRestaurantInvoice({
            tipoComprobante: tipo as "FA" | "FB" | "FC",
            cliente: {
              razonSocial: customerRazonSocial || "CONSUMIDOR FINAL",
              cuit: customerCuit || undefined,
              dni: customerDni || undefined,
              condicionIva: condicion,
            },
            items: invoiceItems,
            restaurantOrderId: req.params.id,
            operador: (req as any).user?.fullName || (req as any).user?.username,
            puntoVentaOverride: pvOverride ? parseInt(pvOverride) : undefined,
          });
        } catch (e) {
          if(eventContext)throw e;
          console.error("[Billing] Error emitiendo factura restaurant:", e);
        }
      }

      // Consumir la aplicación del voucher — el pedido de restaurant se paga
      // y se cierra en el mismo momento, así que reservado→utilizado ocurre
      // sin un estado intermedio visible.
      if (giftVoucherApplicationId) {
        try {
          await storage.consumeGiftVoucherApplication(giftVoucherApplicationId, (req as any).user?.username || "sistema");
        } catch (e) {
          console.error("[GiftVoucher] Error al consumir la aplicación del voucher:", e);
          throw e;
        }
      }

      try {
        const stockResult = await storage.deductStockFromOrder(
          req.params.id,
          orderItemsList.map(i => ({ menuItemId: i.menuItemId, quantity: i.quantity })), req.user!.id
        );
        if (stockResult.warnings.length > 0) {
          console.warn(`[Stock] Advertencias en orden ${req.params.id}:`, stockResult.warnings);
        }
        await queueSettlementReceipt(order.id, {
          key: "close:" + order.id,
          scope: "Cierre de mesa",
          document: getRestaurantReceiptTypeLabel(receiptType),
          amount: finalTotal.toFixed(2),
          methods: settlementMethods(Array.isArray(paymentSplits) && paymentSplits.length > 1
            ? paymentSplits.map((part: any) => ({method: part.method, amount: Number(part.amount).toFixed(2),roomReservationId:part.method === "cuenta_habitacion" ? part.roomReservationId || effectiveReservationId : undefined}))
            : [{method: effectivePaymentMethod, amount: finalTotal.toFixed(2),roomReservationId:isRoomCharge ? singleRoomReservationId : undefined}]),
          unpaidOnly: true,
          discount: discountAmount.toFixed(2),
          advance: advanceCredit.toFixed(2),
          comments: comments !== undefined ? comments.trim() : order.notes,
          customer: customerRazonSocial,
          itemDescriptions,
        }, req.user!.id);
        return res.json({ ...updatedOrder, stockDeducted: stockResult.deducted, stockWarnings: stockResult.warnings, invoiceId, cfGuestId });
      } catch (stockError) {
        console.error("[Stock] Error en descuento automático:", stockError);
        throw stockError;
      }
    } catch (error) {
      res.status((error as { statusCode?: number })?.statusCode || 500).json({
        error: (error as Error)?.message || "Error closing order",
      });
    }
  }));

  // Order Items
  app.post("/api/restaurant/orders/:orderId/items", async (req, res) => {
    try {
      const { menuItemId, quantity, notes, course, customPrice, customName } = req.body;
      const menuItem = await storage.getMenuItem(menuItemId);
      if (!menuItem) return res.status(404).json({ error: "Menu item not found" });
      if (menuItem.isActive === "false" || menuItem.isAvailable === "false" || menuItem.category?.isActive === "false") return res.status(409).json({error:"El plato está inactivo o no disponible"});

      const order = await storage.getRestaurantOrder(req.params.orderId);
      if (!order) return res.status(404).json({ error: "Order not found" });

      let finalCustomPrice = undefined;
      let finalCustomName = undefined;
      if (customPrice || customName) {
        if ((menuItem as any).isEditable !== "true") {
          return res.status(400).json({ error: "Este ítem no permite precio personalizado" });
        }
        if (customPrice) {
          const parsed = parseFloat(customPrice);
          if (isNaN(parsed) || parsed <= 0) {
            return res.status(400).json({ error: "El precio personalizado debe ser un número positivo" });
          }
          finalCustomPrice = parsed.toFixed(2);
        }
        finalCustomName = customName;
      }

      const unitPrice = finalCustomPrice || menuItem.price;
      const subtotal = (parseFloat(unitPrice) * (quantity || 1)).toFixed(2);
      const itemCourse = course || 1;
      const activeCourse = order.activeCourse || 1;
      const itemStatus = itemCourse <= activeCourse ? "pending" : "waiting_course";
      const itemNotes = customName ? `[${customName}] ${notes || ""}`.trim() : notes;

      const item = await storage.createOrderItem({
        orderId: req.params.orderId,
        menuItemId,
        quantity: quantity || 1,
        unitPrice,
        subtotal,
        notes: itemNotes,
        course: itemCourse,
        status: itemStatus,
      });

      const orderItems = await storage.getOrderItems(req.params.orderId);
      const total = orderItems.reduce((sum: number, i: any) => sum + parseFloat(i.subtotal), 0);
      const neto = parseFloat((total / 1.21).toFixed(2));
      const tax = parseFloat((total - neto).toFixed(2));
      await storage.updateRestaurantOrder(req.params.orderId, {
        subtotal: neto.toFixed(2),
        tax: tax.toFixed(2),
        total: total.toFixed(2),
        status: "in_progress",
      });

      res.status(201).json(item);
    } catch (error: any) {
      console.error("[add-item] Error al agregar ítem:", error?.message, error?.code, error?.detail);
      res.status(500).json({ error: "Error adding item to order", detail: error?.message });
    }
  });

  // A repeat is a new, unpaid unit. Read its price/notes from the original
  // row rather than trusting client amounts or copying preparation/payment state.
  app.post("/api/restaurant/orders/:orderId/items/:itemId/repeat", requireAuth, async (req, res) => {
    try {
      const result = await withDatabaseTransaction(async () => {
        const [order] = await db.select().from(restaurantOrders)
          .where(eq(restaurantOrders.id, req.params.orderId)).for("update");
        if (!order) return { status: 404, body: { error: "Pedido no encontrado" } };
        if (order.status === "closed" || order.status === "cancelled") {
          return { status: 409, body: { error: "El pedido ya está cerrado o anulado" } };
        }
        const [source] = await db.select().from(orderItems).where(and(
          eq(orderItems.id, req.params.itemId), eq(orderItems.orderId, order.id)));
        if (!source || source.status === "cancelled") {
          return { status: 409, body: { error: "El ítem ya no está disponible para repetir" } };
        }
        const menuItem = await storage.getMenuItem(source.menuItemId);
        if (!menuItem || menuItem.isActive === "false" || menuItem.isAvailable === "false" || menuItem.category?.isActive === "false") {
          return { status: 409, body: { error: "El plato está inactivo o no disponible" } };
        }
        const item = await storage.createOrderItem({
          orderId: order.id, menuItemId: source.menuItemId, quantity: 1,
          unitPrice: source.unitPrice, subtotal: source.unitPrice,
          notes: source.notes, course: source.course,
          status: (source.course || 1) <= (order.activeCourse || 1) ? "pending" : "waiting_course",
          createdAt: new Date(),
        });
        const [totals] = await db.select({ total: sql<string>`coalesce(sum(${orderItems.subtotal}), 0)::text` })
          .from(orderItems).where(and(eq(orderItems.orderId, order.id), eq(orderItems.paid, false), not(eq(orderItems.status, "cancelled"))));
        const total = Number(totals.total);
        const net = Number((total / 1.21).toFixed(2));
        await storage.updateRestaurantOrder(order.id, {
          subtotal: net.toFixed(2), tax: (total - net).toFixed(2),
          total: total.toFixed(2), status: "in_progress",
        });
        return { status: 201, body: { ...item, menuItem } };
      });
      res.status(result.status).json(result.body);
    } catch (error) {
      console.error("[repeat-item] Error al repetir ítem:", error);
      res.status(500).json({ error: "No se pudo repetir el ítem. Actualizá la comanda antes de reintentar." });
    }
  });

  // A complete comanda precedes a separate SALE notice; never print dishes again.
  app.post("/api/restaurant/orders/:id/advance-course", requireAuth, requirePermission(PRINT_PERMISSION), async (req, res) => {
    const input = advanceCourseRequest.safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Actualizá la página y elegí el paso que querés dar SALE." });
    try {
      res.json(await advanceKitchenCourse(req.params.id, req.user!.id, input.data.requestId, input.data.course));
    } catch (error: any) {
      res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : "Error al dar SALE" });
    }
  });

  app.patch("/api/restaurant/orders/:orderId/items/:itemId", requireAuth, async(req,res)=>{
    try{
      const updated=await withDatabaseTransaction(async()=>{
        await db.execute(sql`SELECT id FROM restaurant_orders WHERE id=${req.params.orderId} FOR UPDATE`);
        const [before]=await printRows(sql`SELECT id,course FROM order_items WHERE id=${req.params.itemId} AND order_id=${req.params.orderId} FOR UPDATE`);
        if(!before)throw Object.assign(Error('Ítem no encontrado'),{statusCode:404});
        const {course}=req.body;
        if(course!==undefined&&(!Number.isInteger(course)||course<1||course>3))throw Object.assign(Error('Paso de servicio inválido'),{statusCode:400});
        const result=await storage.updateOrderItem(req.params.itemId,{course:course!==undefined?course:undefined});
        if(course!==undefined&&course!==before.course)await notifyPrintedChange(req.params.orderId,req.params.itemId,req.user!.id);
        return result;
      });res.json(updated);
    }catch(error:any){res.status(error.statusCode||500).json({error:error.statusCode?error.message:'Error actualizando ítem'});}
  });

  app.delete("/api/restaurant/orders/:orderId/items/:itemId", requireAuth, async (req,res)=>{
    try {
      const automatic=await withDatabaseTransaction(async()=>{
        await db.execute(sql`SELECT id FROM restaurant_orders WHERE id=${req.params.orderId} FOR UPDATE`);
        const [item]=await printRows(sql`SELECT id,paid FROM order_items WHERE id=${req.params.itemId} AND order_id=${req.params.orderId} FOR UPDATE`);
        if(!item)throw Object.assign(Error('Ítem no encontrado en esta comanda'),{statusCode:404});
        if(item.paid)throw Object.assign(Error('El ítem ya fue cobrado. Corregilo mediante el circuito de cobros.'),{statusCode:409});
        const reason=String(req.body?.reason||'').trim();
        const sent=await printRows(sql`SELECT id FROM kitchen_print_jobs WHERE order_id=${req.params.orderId} AND item_ids ? ${req.params.itemId} LIMIT 1`);
        if(sent.length&&reason.length<3)throw Object.assign(Error('Indicá el motivo de anulación del ítem enviado a cocina'),{statusCode:400});
        await cancelPrintedItems(req.params.orderId,[req.params.itemId],reason||'Ítem retirado antes del envío',req.user!.id);
        await storage.deleteOrderItem(req.params.itemId);
        const items=await storage.getOrderItems(req.params.orderId);
        const total=items.reduce((sum:number,i:any)=>sum+parseFloat(i.subtotal),0),neto=Number((total/1.21).toFixed(2));
        await storage.updateRestaurantOrder(req.params.orderId,{subtotal:neto.toFixed(2),tax:(total-neto).toFixed(2),total:total.toFixed(2)});
        return printingEnabled();
      });
      res.setHeader('X-Maran-Automatic-Printing',String(automatic));
      res.status(204).send();
    }catch(error:any){res.status(error.statusCode||500).json({error:error.statusCode?error.message:'Error removing item from order'});}
  });

  // Table Reservations
  app.get("/api/restaurant/table-reservations", async (req, res) => {
    try {
      const { date } = req.query;
      if (date && typeof date === "string") {
        const tableReservations = await storage.getTableReservationsByDate(date);
        return res.json(tableReservations);
      }
      const tableReservations = await storage.getTableReservations();
      res.json(tableReservations);
    } catch (error) {
      res.status(500).json({ error: "Error fetching table reservations" });
    }
  });

  app.get("/api/restaurant/table-reservations/:id", async (req, res) => {
    try {
      const tableReservation = await storage.getTableReservation(req.params.id);
      if (!tableReservation) return res.status(404).json({ error: "Reservation not found" });
      res.json(tableReservation);
    } catch (error) {
      res.status(500).json({ error: "Error fetching table reservation" });
    }
  });

  app.post("/api/restaurant/table-reservations", async (req, res) => {
    try {
      const table = req.body.tableId ? await storage.getRestaurantTable(req.body.tableId) : null;
      const areas = await Promise.all([table?.areaId,req.body.areaId].filter(Boolean).map(id=>storage.getRestaurantArea(id)));
      if (areas.some(area=>area?.areaType==='event')) return res.status(409).json({error:retiredEventPreloadMessage});
      const tableReservation = await storage.createTableReservation({
        ...req.body,
        createdAt: new Date(),
      });
      res.status(201).json(tableReservation);
    } catch (error) {
      res.status(500).json({ error: "Error creating table reservation" });
    }
  });

  app.patch("/api/restaurant/table-reservations/:id", async (req, res) => {
    try {
      const current = await storage.getTableReservation(req.params.id);
      if (!current) return res.status(404).json({error:'Reservation not found'});
      const currentTable = current.tableId ? await storage.getRestaurantTable(current.tableId) : null;
      const currentArea = await storage.getRestaurantArea(currentTable?.areaId || current.areaId || '');
      const targetTable = req.body.tableId ? await storage.getRestaurantTable(req.body.tableId) : null;
      const targetAreas = await Promise.all([targetTable?.areaId,req.body.areaId].filter(Boolean).map(id=>storage.getRestaurantArea(id)));
      if (currentArea?.areaType !== 'event' && targetAreas.some(area=>area?.areaType==='event')) return res.status(409).json({error:retiredEventPreloadMessage});
      const tableReservation = await storage.updateTableReservation(req.params.id, req.body);
      if (!tableReservation) return res.status(404).json({ error: "Reservation not found" });
      res.json(tableReservation);
    } catch (error) {
      res.status(500).json({ error: "Error updating table reservation" });
    }
  });

  app.delete("/api/restaurant/table-reservations/:id", async (req, res) => {
    try {
      await storage.deleteTableReservation(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: "Error deleting table reservation" });
    }
  });

  // Restaurant Time Slots
  app.get("/api/restaurant/time-slots", async (req, res) => {
    try {
      const slots = await storage.getRestaurantTimeSlots();
      res.json(slots);
    } catch (error) {
      res.status(500).json({ error: "Error fetching time slots" });
    }
  });

  app.post("/api/restaurant/time-slots", async (req, res) => {
    try {
      const slot = await storage.createRestaurantTimeSlot(req.body);
      res.status(201).json(slot);
    } catch (error) {
      res.status(500).json({ error: "Error creating time slot" });
    }
  });

  app.patch("/api/restaurant/time-slots/:id", async (req, res) => {
    try {
      const slot = await storage.updateRestaurantTimeSlot(req.params.id, req.body);
      if (!slot) return res.status(404).json({ error: "Time slot not found" });
      res.json(slot);
    } catch (error) {
      res.status(500).json({ error: "Error updating time slot" });
    }
  });

  app.delete("/api/restaurant/time-slots/:id", async (req, res) => {
    try {
      await storage.deleteRestaurantTimeSlot(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: "Error deleting time slot" });
    }
  });

  // Order Splits
  app.post("/api/restaurant/orders/:id/split", async (req, res) => {
    try {
      const order = await storage.getRestaurantOrder(req.params.id);
      if (!order) return res.status(404).json({ error: "Order not found" });
      if (order.status === "closed") return res.status(400).json({ error: "La orden ya está cerrada" });

      const existingSplits = await storage.getOrderSplits(req.params.id);
      if (existingSplits.length > 0) return res.status(400).json({ error: "La orden ya tiene una división activa" });

      const { parts } = req.body;
      if (!parts || parts < 2) return res.status(400).json({ error: "Se requieren al menos 2 partes" });

      const total = parseFloat(order.total || "0");
      const baseAmount = Math.floor(total / parts * 100) / 100;
      const remainder = total - baseAmount * parts;

      const splits = [];
      for (let i = 1; i <= parts; i++) {
        const amount = i === parts ? (baseAmount + remainder).toFixed(2) : baseAmount.toFixed(2);
        const split = await storage.createOrderSplit({
          orderId: req.params.id,
          splitNumber: i,
          amount,
          createdAt: new Date(),
        });
        splits.push(split);
      }

      res.status(201).json(splits);
    } catch (error) {
      res.status(500).json({ error: "Error splitting order" });
    }
  });

  app.get("/api/restaurant/orders/:id/split", async (req, res) => {
    try {
      const splits = await storage.getOrderSplits(req.params.id);
      res.json(splits);
    } catch (error) {
      res.status(500).json({ error: "Error fetching splits" });
    }
  });

  app.patch("/api/restaurant/orders/:id/split/:splitId", restaurantPaymentTransaction(async (req, res) => {
    try {
      const { method, receiptType, roomReservationId, amount, emitInvoice, vatCondition, customerRazonSocial, customerCuit, puntoVenta: pvOverride } = req.body;
      if (req.body.comments !== undefined && (typeof req.body.comments !== "string" || req.body.comments.length > 2000)) {
        return res.status(400).json({ error: "Los comentarios deben tener hasta 2000 caracteres" });
      }
      const collectionError = nonFiscalCollectionError(receiptType, [method], { restaurant: true });
      if (collectionError) return res.status(400).json({error:collectionError});


      const order = await storage.getRestaurantOrder(req.params.id);
      if (!order) return res.status(404).json({ error: "Order not found" });
      if (["closed", "cancelled"].includes(order.status)) return res.status(409).json({ error: "El pedido ya fue cerrado" });
      const currentSplits = await storage.getOrderSplits(req.params.id);
      const currentSplit = currentSplits.find((split) => split.id === req.params.splitId);
      if (!currentSplit) return res.status(404).json({ error: "Split not found" });
      if (currentSplit.isPaid === "true") return res.status(409).json({ error: "Esta parte ya fue cobrada" });

      // Allow updating just the amount (without paying)
      if (amount !== undefined && !method) {
        if (paymentCents(amount) === null) return res.status(400).json({ error: "Importe inválido" });
        const split = await storage.updateOrderSplit(req.params.splitId, { amount: parseFloat(amount).toFixed(2) });
        return res.json(split);
      }

      if (!method) return res.status(400).json({ error: "Método de pago requerido" });

      if (currentSplits.some((split) => paymentCents(split.amount) === null)
        || currentSplits.reduce((sum, split) => sum + paymentCents(split.amount)!, 0) !== paymentCents(order.total)) {
        return res.status(400).json({ error: "Las partes deben sumar exactamente el total del pedido" });
      }
      if (method === "cuenta_habitacion" && !await validRestaurantRoomReservation(roomReservationId)) {
        return res.status(400).json({ error: "Seleccioná una reserva alojada válida para el cargo a habitación" });
      }

      const [split] = await db.update(orderSplits).set({
        method,
        receiptType: receiptType || null,
        isPaid: "true",
        paidAt: new Date(),
      }).where(and(eq(orderSplits.id, req.params.splitId), eq(orderSplits.orderId, req.params.id), eq(orderSplits.isPaid, "false"))).returning();
      if (!split) return res.status(409).json({ error: "Esta parte ya fue cobrada" });
      if (req.body.comments !== undefined) await storage.updateRestaurantOrder(req.params.id, { notes: req.body.comments.trim() });

      if (method === "cuenta_habitacion") {
        await registerRestaurantCashMovement("restaurant", "restaurant_split", req.params.id,
          `Pedido ${order?.orderNumber || req.params.id} (Parte ${split.splitNumber})`,
          method, split.amount, "informational", (req as any).user?.username, receiptType || undefined);
      }
      // If charging to room, create the charge on the reservation (+ folio)
      if (method === "cuenta_habitacion" && roomReservationId) {
        try {
          await chargeReservationForRestaurant(
            roomReservationId,
            `Restaurante - Pedido ${order?.orderNumber || req.params.id} (Parte ${split.splitNumber})`,
            split.amount,
            getArgentinaOperationalDate(),
            (req as any).user?.username,
          );
        } catch (e) {
          console.error("Error creando cargo a habitación en split:", e);
          throw e;
        }
      } else {
        // Antes ningún split pagado en efectivo/tarjeta/etc. generaba
        // movimiento de caja — el dinero cobrado quedaba fuera de Caja.
        try {
          await registerRestaurantCashMovement(
            "restaurant", "restaurant_split", req.params.id,
            `Pedido ${order?.orderNumber || req.params.id} (Parte ${split.splitNumber})`,
            method, split.amount,
            "income",
            (req as any).user?.username, receiptType || undefined,
          );
        } catch (e) {
          console.error("[split] Error registrando movimiento de caja:", e);
          throw e;
        }
      }

      if (method !== "consumo_interno") {
        await storage.recordRestaurantPartialPayment(
          req.params.id, `split:${split.id}`, Number(split.amount),
          `Pedido ${order.orderNumber} — Parte ${split.splitNumber}`, method,
          (req as any).user?.username, receiptType,
        );
      }

      // Emitir factura AFIP si se solicitó — nunca cuando el pago va a habitación
      let invoiceId: number | undefined;
      if (emitInvoice && method !== "cuenta_habitacion" && ["factura_a", "factura_b", "factura_c"].includes(receiptType || "")) {
        try {
          const tipo = receiptType === "factura_a" ? "FA" : receiptType === "factura_b" ? "FB" : "FC";
          const condicion = vatCondition || (receiptType === "factura_a" ? "responsable_inscripto" : "consumidor_final");
          // A split divides an amount, not product quantities. Keep its one
          // financial line and describe the actual consumption on that line.
          const splitItems = await storage.getOrderItems(order.id);
          const conceptNames = await Promise.all(splitItems
            .filter((item) => item.status !== "cancelled" && Number(item.subtotal) > 0)
            .map(async (item) => {
              const customName = (item.notes || "").match(/^\[(.+?)\]/)?.[1]?.trim();
              if (customName) return customName;
              return (await storage.getMenuItem(item.menuItemId))?.name?.trim() || "Consumos de restaurante";
            }));
          const description = [...new Set(conceptNames)].join("; ") || "Consumos de restaurante";
          await queueRestaurantInvoice({
            tipoComprobante: tipo as "FA" | "FB" | "FC",
            // Preserve the existing order/part reference as metadata, outside
            // the printed consumption description.
            observaciones: `Restaurante — Pedido ${order.orderNumber} (Parte ${split.splitNumber})`,
            cliente: {
              razonSocial: customerRazonSocial || "CONSUMIDOR FINAL",
              cuit: customerCuit || undefined,
              condicionIva: condicion,
            },
            items: [{
              descripcion: description,
              cantidad: 1,
              precioUnitario: parseFloat((parseFloat(split.amount) / 1.21).toFixed(4)),
              alicuotaIva: "21" as const,
              subtotalNeto: parseFloat((parseFloat(split.amount) / 1.21).toFixed(4)),
              subtotal: parseFloat(split.amount),
            }],
            operador: (req as any).user?.fullName || (req as any).user?.username,
            puntoVentaOverride: pvOverride ? parseInt(pvOverride) : undefined,
          });
        } catch (e) {
          console.error("[Billing] Error emitiendo factura split restaurant:", e);
        }
      }

      const allSplits = await storage.getOrderSplits(req.params.id);
      const allPaid = allSplits.every((s: any) => s.isPaid === "true");

      if (allPaid) {
        // Guard atómico: si dos splits se pagan casi en simultáneo (o la
        // misma orden ya fue cerrada por otra vía), que cierre y descuente
        // stock una sola vez.
        const closedOrder = await storage.closeRestaurantOrderIfOpen(req.params.id, {
          status: "closed",
          closedAt: new Date(),
          paymentMethod: method,
          receiptType: receiptType || null,
          chargedToRoom: method === "cuenta_habitacion" ? "true" : "false",
        });
        if (closedOrder) {
          if (closedOrder.tableId) {
            await storage.updateRestaurantTable(closedOrder.tableId, { status: "available" });
          }
          // El cierre por /close descuenta stock al cerrar; el cierre por
          // splits lo omitía por completo, dejando el stock sin consumir.
          try {
            const orderItemsList = await storage.getOrderItems(req.params.id);
            const stockResult = await storage.deductStockFromOrder(
              req.params.id,
              orderItemsList.map(i => ({ menuItemId: i.menuItemId, quantity: i.quantity })), req.user!.id,
            );
            if (stockResult.warnings.length > 0) {
              console.warn(`[Stock] Advertencias en orden ${req.params.id} (split):`, stockResult.warnings);
            }
          } catch (stockError) {
            console.error("[Stock] Error en descuento automático (split):", stockError);
            throw stockError;
          }
        }
      }

      await queueSettlementReceipt(order.id, {
        key: "split:" + split.id,
        scope: `Parte ${split.splitNumber}. Detalle de la mesa como referencia, sin prorratear.`,
        document: getRestaurantReceiptTypeLabel(receiptType),
        amount: split.amount,
        methods: settlementMethods([{method, amount: split.amount,roomReservationId:method === "cuenta_habitacion" ? roomReservationId : undefined}]),
        comments: req.body.comments !== undefined ? req.body.comments.trim() : order.notes,
        customer: customerRazonSocial,
      }, req.user!.id);
      res.json({ split, allPaid, invoiceId });
    } catch (error) {
      res.status(500).json({ error: "Error paying split" });
    }
  }));

  app.delete("/api/restaurant/orders/:id/split", async (req, res) => {
    try {
      await storage.deleteOrderSplitsByOrder(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: "Error cancelling split" });
    }
  });

  // Cancel order
  app.post("/api/restaurant/orders/:id/cancel", requireAuth, async (req,res)=>{
    try {
      const reason=String(req.body?.reason||'').trim();
      if(!reason)return res.status(400).json({error:'El motivo de cancelación es requerido'});
      const automatic=await withDatabaseTransaction(async()=>{
        await db.execute(sql`SELECT id FROM restaurant_orders WHERE id=${req.params.id} FOR UPDATE`);
        const order=await storage.getRestaurantOrder(req.params.id);
        if(!order)throw Object.assign(Error('Orden no encontrada'),{statusCode:404});
        if(['closed','cancelled'].includes(order.status))throw Object.assign(Error('La orden ya está cerrada o cancelada'),{statusCode:400});
        await cancelPrintedItems(req.params.id,null,reason,req.user!.id);
        await storage.updateRestaurantOrder(req.params.id,{status:'cancelled',cancellationReason:reason,closedAt:new Date()});
        if(order.tableId)await storage.updateRestaurantTable(order.tableId,{status:'available'});
        return printingEnabled();
      });
      res.setHeader('X-Maran-Automatic-Printing',String(automatic));
      res.json({ok:true});
    }catch(error:any){res.status(error.statusCode||500).json({error:error.statusCode?error.message:'Error al cancelar la orden'});}
  });

  // Pay selected items (partial payment)
  app.post("/api/restaurant/orders/:id/pay-items", restaurantPaymentTransaction(async (req, res) => {
    try {
      const {
        itemIds, method, receiptType, roomReservationId,
        emitInvoice, vatCondition, customerRazonSocial, customerCuit,
        ccEntityType, ccEntityId, discount, discountType, puntoVenta: pvOverride,
        itemDescriptions,
      } = req.body;


      if (req.body.comments !== undefined && (typeof req.body.comments !== "string" || req.body.comments.length > 2000)) {
        return res.status(400).json({ error: "Los comentarios deben tener hasta 2000 caracteres" });
      }
      const collectionError = nonFiscalCollectionError(receiptType, [method], { restaurant: true });
      if (collectionError) return res.status(400).json({error:collectionError});
      if (!itemIds || !Array.isArray(itemIds) || itemIds.length === 0) {
        return res.status(400).json({ error: "Seleccioná al menos un ítem" });
      }
      if (!method) return res.status(400).json({ error: "Método de pago requerido" });
      if (method === "cuenta_corriente") assertFinancialSchemaReady();

      const order = await storage.getRestaurantOrder(req.params.id);
      if (!order) return res.status(404).json({ error: "Orden no encontrada" });
      if (["closed","cancelled"].includes(order.status)) return res.status(400).json({ error: "La orden ya está cerrada" });

      const allItems = await storage.getOrderItems(req.params.id);
      const selectedItems = await selectRestaurantItemQuantities(req.params.id,itemIds,req.body.itemQuantities);
      // Preserve custom descriptions when a partial row receives a new ID.
      if(itemDescriptions && req.body.itemQuantities){
        for(const item of selectedItems){
          if(itemDescriptions[item.sourceItemId]!==undefined)itemDescriptions[item.id]=itemDescriptions[item.sourceItemId];
        }
      }
      if (selectedItems.length === 0) {
        return res.status(400).json({ error: "Los ítems seleccionados ya fueron cobrados o no existen" });
      }

      if (method === "cuenta_habitacion" && !await validRestaurantRoomReservation(roomReservationId)) {
        return res.status(400).json({ error: "Seleccioná una reserva alojada válida para el cargo a habitación" });
      }

      // Calculate amount with optional discount
      let subtotal = selectedItems.reduce((s: number, i: any) => s + parseFloat(i.subtotal || "0"), 0);
      if (discount) {
        const discNum = parseFloat(discount) || 0;
        const discAmount = discountType === "percent" ? subtotal * discNum / 100 : discNum;
        subtotal = Math.max(0, subtotal - discAmount);
      }
      const amount = subtotal.toFixed(2);
      if (paymentCents(amount) === null) return res.status(400).json({ error: "Importe a cobrar inválido" });

      if (req.body.comments !== undefined) await storage.updateRestaurantOrder(req.params.id, { notes: req.body.comments.trim() });

      // Mark selected items as paid
      for (const item of selectedItems) {
        await storage.updateOrderItem(item.id, { paid: true } as any);
      }

      // Every settlement remains visible in caja; room charges are informational.
      {
        try {
          await registerRestaurantCashMovement(
            "restaurant", "restaurant_partial", req.params.id,
            `Restaurante — Pedido ${order.orderNumber} (ítems ${selectedItems.map(item => item.id).join(",")})`,
            method, amount, "income",
            (req as any).user?.username, receiptType || "cierre_mesa"
          );
        } catch (e) {
          console.error("[pay-items] caja:", e);
          throw e;
        }
      }

      // If CC: account movement
      if (method === "cuenta_corriente" && ccEntityType && ccEntityId) {
        await storage.createAccountMovement({
          entityType: ccEntityType,
          entityId: ccEntityId,
          date: getArgentinaOperationalDate(),
          type: "cargo",
          description: `Restaurante — Pedido ${order.orderNumber} (pago parcial)`,
          amount,
          reference: `Orden: ${order.orderNumber}`,
          createdBy: (req as any).user?.id || null,
          area: "restaurant",
        } as any);
      }

      // If room charge
      if (method === "cuenta_habitacion" && roomReservationId) {
        try {
          await chargeReservationForRestaurant(
            roomReservationId,
            `Restaurante — Pedido ${order.orderNumber} (${selectedItems.length} ítem${selectedItems.length !== 1 ? "s" : ""})`,
            amount,
            getArgentinaOperationalDate(),
            (req as any).user?.username,
          );
        } catch (e) {
          console.error("[pay-items] room charge:", e);
          throw e;
        }
      }

      if (method !== "consumo_interno") {
        await storage.recordRestaurantPartialPayment(
          req.params.id, `items:${selectedItems.map((item) => item.id).sort().join(",")}`, Number(amount),
          `Pedido ${order.orderNumber} — ${selectedItems.length} ítem(s)`, method,
          (req as any).user?.username, receiptType,
        );
      }

      // Emit AFIP invoice if requested
      let invoiceId: number | undefined;
      if (emitInvoice && ["factura_a", "factura_b", "factura_c"].includes(receiptType || "")) {
        try {
          const tipo = receiptType === "factura_a" ? "FA" : receiptType === "factura_b" ? "FB" : "FC";
          const condicion = vatCondition || (receiptType === "factura_a" ? "responsable_inscripto" : "consumidor_final");
          const invoiceItems = await Promise.all(selectedItems.map(async (i: any) => {
            // Nombre: override editado al cobrar (itemDescriptions) > customName
            // en notes (entre corchetes) > nombre del ítem de menú > fallback.
            // selectedItems viene de storage.getOrderItems (sin join), así que
            // el nombre real del menú se busca acá, no en i.menuItem.
            const menuItem = await storage.getMenuItem(i.menuItemId);
            let itemName = menuItem?.name || "Ítem restaurante";
            const notesMatch = (i.notes || "").match(/^\[(.+?)\]/);
            if (notesMatch) itemName = notesMatch[1];
            const override = itemDescriptions?.[i.id];
            if (typeof override === "string" && override.trim()) itemName = override.trim();
            return {
              descripcion: itemName,
              cantidad: i.quantity || 1,
              precioUnitario: parseFloat((parseFloat(i.subtotal) / 1.21 / (i.quantity || 1)).toFixed(4)),
              alicuotaIva: "21" as const,
              subtotalNeto: parseFloat((parseFloat(i.subtotal) / 1.21).toFixed(4)),
              subtotal: parseFloat(i.subtotal),
            };
          }));
          await queueRestaurantInvoice({
            tipoComprobante: tipo as "FA" | "FB" | "FC",
            cliente: {
              razonSocial: customerRazonSocial || "CONSUMIDOR FINAL",
              cuit: customerCuit || undefined,
              condicionIva: condicion,
            },
            items: invoiceItems,
            operador: (req as any).user?.fullName || (req as any).user?.username,
            puntoVentaOverride: pvOverride ? parseInt(pvOverride) : undefined,
          });
        } catch (e) {
          console.error("[pay-items] AFIP invoice:", e);
        }
      }

      // Recalculate order total from fresh data
      const freshItems = await storage.getOrderItems(req.params.id);
      const unpaidItems = freshItems.filter((i: any) => !i.paid);
      const newTotal = unpaidItems.reduce((s: number, i: any) => s + parseFloat(i.subtotal || "0"), 0);
      const newNeto = parseFloat((newTotal / 1.21).toFixed(2));
      const newTax = parseFloat((newTotal - newNeto).toFixed(2));
      const allPaid = unpaidItems.length === 0;

      if (allPaid) {
        const closedOrder = await storage.closeRestaurantOrderIfOpen(req.params.id, {
          status: "closed",
          closedAt: new Date(),
          paymentMethod: method,
          receiptType: receiptType || null,
          chargedToRoom: method === "cuenta_habitacion" ? "true" : "false",
          subtotal: "0",
          tax: "0",
          total: "0",
        });
        if (closedOrder) {
          if (closedOrder.tableId) {
            await storage.updateRestaurantTable(closedOrder.tableId, { status: "available" });
          }
          // /close y /split descuentan stock al cerrar; esta rama (completar
          // el pago ítem por ítem) cerraba la orden sin pasar por ahí, así
          // que una venta cobrada por pay-items nunca consumía materia prima.
          try {
            const stockResult = await storage.deductStockFromOrder(
              req.params.id,
              freshItems.map((i: any) => ({ menuItemId: i.menuItemId, quantity: i.quantity })), req.user!.id,
            );
            if (stockResult.warnings.length > 0) {
              console.warn(`[Stock] Advertencias en orden ${req.params.id} (pay-items):`, stockResult.warnings);
            }
          } catch (stockError) {
            console.error("[Stock] Error en descuento automático (pay-items):", stockError);
            throw stockError;
          }
        }
      } else {
        await storage.updateRestaurantOrder(req.params.id, {
          subtotal: newNeto.toFixed(2),
          tax: newTax.toFixed(2),
          total: newTotal.toFixed(2),
        });
      }

      await queueSettlementReceipt(order.id, {
        key: "items:" + selectedItems.map(item => item.id).sort().join(","),
        scope: allPaid ? "Cierre por artículos: última operación de la mesa" : "Cierre parcial por artículos",
        document: getRestaurantReceiptTypeLabel(receiptType),
        amount,
        methods: settlementMethods([{method, amount,roomReservationId:method === "cuenta_habitacion" ? roomReservationId : undefined}]),
        itemIds: selectedItems.map(item => item.id),
        discount: (selectedItems.reduce((sum, item) => sum + Number(item.subtotal), 0) - Number(amount)).toFixed(2),
        comments: req.body.comments !== undefined ? req.body.comments.trim() : order.notes,
        customer: customerRazonSocial,
        itemDescriptions,
      }, req.user!.id);
      res.json({ allPaid, invoiceId, amount, remainingTotal: newTotal.toFixed(2) });
    } catch (error) {
      console.error("[pay-items] Error:", error);
      res.status((error as { statusCode?: number })?.statusCode || 500).json({
        error: (error as Error)?.message || "Error al procesar pago por ítems",
      });
    }
  }));

  // Transfer items between orders
  app.post("/api/restaurant/orders/:id/transfer-items", restaurantPaymentTransaction(async (req, res) => {
    try {
      const sourceOrder = await storage.getRestaurantOrder(req.params.id);
      if (!sourceOrder) return res.status(404).json({ error: "Orden origen no encontrada" });
      if (["closed","cancelled"].includes(sourceOrder.status)) return res.status(400).json({ error: "La orden origen está cerrada" });

      const { itemIds, targetOrderId, newOrderData } = req.body;
      if (!itemIds || itemIds.length === 0) return res.status(400).json({ error: "Seleccioná al menos un ítem" });

      if(targetOrderId===req.params.id)return res.status(400).json({error:"Elegí otra comanda de destino"});
      const requestedItems = await selectRestaurantItemQuantities(req.params.id,itemIds,req.body.itemQuantities);
      if (requestedItems.some((i: any) => i.paid)) {
        return res.status(400).json({ error: "No se pueden transferir ítems ya cobrados" });
      }

      let finalTargetOrderId = targetOrderId;

      // If "new", create a new order first
      const newTableId=typeof targetOrderId==='string'&&targetOrderId.startsWith('table:')?targetOrderId.slice(6):null;
      if (targetOrderId === "new" || newTableId!==null) {
        if(typeof newOrderData?.waiterName!=='string'||!newOrderData.waiterName.trim())return res.status(400).json({error:'Seleccioná el mozo de la mesa destino'});
        let tableDestination:any=null;
        const tableId=newTableId||newOrderData?.tableId;
        if(newTableId!==null&&!newTableId)return res.status(400).json({error:'Elegí una mesa disponible'});
        if(tableId){
          // Same key as normal table opening, held until this transfer commits.
          await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`restaurant-table-open:${tableId}`}))`);
          const [table]=await db.select().from(restaurantTables).where(eq(restaurantTables.id,tableId)).for('update');
          if(!table||table.isActive!=='true'||table.status!=='available')return res.status(409).json({error:'La mesa ya no está disponible. Actualizá y elegí otra.'});
          const [area]=await db.select().from(restaurantAreas).where(eq(restaurantAreas.id,table.areaId));
          if(!area||area.isActive!=='true')return res.status(409).json({error:'El área de la mesa no está activa'});
          const occupied=await db.select({id:restaurantOrders.id}).from(restaurantOrders).where(and(eq(restaurantOrders.tableId,tableId),not(inArray(restaurantOrders.status,['closed','cancelled'])))).limit(1);
          if(occupied.length)return res.status(409).json({error:'La mesa ya tiene una comanda abierta. Actualizá y seleccioná esa comanda.'});
          tableDestination=table;
        }
        if (!newOrderData?.waiterName) return res.status(400).json({ error: "Mozo requerido para nuevo ticket" });
        const orderNumber = storage.generateOrderNumber();
        const newOrder = await storage.createRestaurantOrder({
          ...(tableDestination?{tableId:tableDestination.id,areaId:tableDestination.areaId,orderType:'dine_in',orderLabel:null,covers:1,waiterName:newOrderData.waiterName.trim()}:newOrderData),
          orderNumber,
          openedAt: new Date(),
          status: "open",
        });
        if (newOrder.tableId) {
          await storage.updateRestaurantTable(newOrder.tableId, { status: "occupied" });
        }
        finalTargetOrderId = newOrder.id;
      } else {
        const target = await storage.getRestaurantOrder(finalTargetOrderId);
        if (!target) return res.status(404).json({ error: "Orden destino no encontrada" });
        if (["closed","cancelled"].includes(target.status)) return res.status(400).json({ error: "La orden destino está cerrada" });
        const assigned=await db.select({id:orderSplits.id}).from(orderSplits).where(eq(orderSplits.orderId,finalTargetOrderId));
        if(assigned.length)return res.status(409).json({error:"La comanda destino ya tiene partes asignadas"});
      }

      // Move items
      await storage.moveOrderItems(requestedItems.map(item=>item.id), finalTargetOrderId);
      await notifyPrintedTransfer(req.params.id,finalTargetOrderId,requestedItems,req.user!.id);

      // Recalculate source order total — solo ítems pendientes: los ya
      // cobrados (vía pay-items) no deben volver a sumarse al total, o la
      // orden queda con un saldo "pendiente" que en realidad ya se cobró y
      // se vuelve a cobrar al cerrarla.
      const sourceItems = await storage.getOrderItems(req.params.id);
      const sourceUnpaid = sourceItems.filter((i: any) => !i.paid);
      const sourceTotal = sourceUnpaid.reduce((s: number, i: any) => s + parseFloat(i.subtotal || "0"), 0);
      const sourceNeto = parseFloat((sourceTotal / 1.21).toFixed(2));
      const sourceTax = parseFloat((sourceTotal - sourceNeto).toFixed(2));
      await storage.updateRestaurantOrder(req.params.id, {
        subtotal: sourceNeto.toFixed(2),
        tax: sourceTax.toFixed(2),
        total: sourceTotal.toFixed(2),
      });

      // Recalculate target order total — mismo criterio: solo ítems pendientes.
      const targetItems = await storage.getOrderItems(finalTargetOrderId);
      const targetUnpaid = targetItems.filter((i: any) => !i.paid);
      const targetTotal = targetUnpaid.reduce((s: number, i: any) => s + parseFloat(i.subtotal || "0"), 0);
      const targetNeto = parseFloat((targetTotal / 1.21).toFixed(2));
      const targetTax = parseFloat((targetTotal - targetNeto).toFixed(2));
      const updatedTarget = await storage.updateRestaurantOrder(finalTargetOrderId, {
        subtotal: targetNeto.toFixed(2),
        tax: targetTax.toFixed(2),
        total: targetTotal.toFixed(2),
      });

      res.json({ targetOrderId: finalTargetOrderId, targetOrder: updatedTarget });
    } catch (error) {
      console.error("Error transferring items:", error);
      res.status((error as any)?.statusCode || 500).json({ error: (error as Error).message || "Error al transferir ítems" });
    }
  }, req=>[req.params.id,...(typeof req.body.targetOrderId==='string' && req.body.targetOrderId!=='new'&&!req.body.targetOrderId.startsWith('table:')?[req.body.targetOrderId]:[])]));

  // Recipes
  app.get("/api/restaurant/recipes", async (req, res) => {
    try {
      const recipes = await storage.getRecipes();
      if (!recipeLoadingReview.enabled) return res.json(recipes);
      const issues = await recipeLoadingIssues();
      res.json(recipes.map(recipe => ({ ...recipe, ingredients: recipe.ingredients.map(ingredient => ({ ...ingredient, costReviewIssues: issues.filter(issue => issue.ingredientId === ingredient.id && issue.reason !== "Ingrediente sin vínculo").map(issue => issue.reason) })) })));
    } catch (error) {
      res.status(500).json({ error: "Error fetching recipes" });
    }
  });

  app.get("/api/restaurant/recipes/:id", async (req, res) => {
    try {
      const recipe = await storage.getRecipe(req.params.id);
      if (!recipe) return res.status(404).json({ error: "Recipe not found" });
      res.json(recipe);
    } catch (error) {
      res.status(500).json({ error: "Error fetching recipe" });
    }
  });

  app.get("/api/restaurant/recipes/by-menu-item/:menuItemId", async (req, res) => {
    try {
      const recipe = await storage.getRecipeByMenuItem(req.params.menuItemId);
      res.json(recipe || null);
    } catch (error) {
      res.status(500).json({ error: "Error fetching recipe" });
    }
  });

  app.post('/api/restaurant/recipes/:id/copy-dish',requireAuth,async(req,res)=>{
    try{res.status(201).json(await copyDishRecipe(req.params.id,req.body));}
    catch(error:any){res.status(error.statusCode||500).json({error:error.message||'No se pudo copiar la receta'});}
  });

  app.post("/api/restaurant/recipes", async (req, res) => {
    try {
      const recipe = await storage.createRecipe(req.body);
      res.status(201).json({ ...recipe, ingredients: [] });
    } catch (error) {
      res.status(500).json({ error: "Error creating recipe" });
    }
  });

  app.patch("/api/restaurant/recipes/:id", async (req, res) => {
    try {
      const recipe = await storage.updateRecipe(req.params.id, req.body);
      if (!recipe) return res.status(404).json({ error: "Recipe not found" });
      res.json(recipe);
    } catch (error) {
      res.status((error as any).statusCode || 500).json({ error: (error as any).message || "Error updating recipe" });
    }
  });

  app.delete("/api/restaurant/recipes/:id", async (req, res) => {
    try {
      await storage.deleteRecipe(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status((error as any).statusCode || 500).json({ error: (error as any).message || "Error deleting recipe" });
    }
  });

  // Recipe Ingredients
  app.get("/api/restaurant/recipes/:recipeId/ingredients", async (req, res) => {
    try {
      const ingredients = await storage.getRecipeIngredients(req.params.recipeId);
      res.json(ingredients);
    } catch (error) {
      res.status(500).json({ error: "Error fetching ingredients" });
    }
  });

  app.post("/api/restaurant/recipes/:recipeId/ingredients", async (req, res) => {
    try {
      const { allowPendingCost, ...body } = req.body;
      const ingredient = await storage.createRecipeIngredient({
        ...body,
        recipeId: req.params.recipeId,
      }, { allowPendingCost: allowPendingCost === true && hasPermission(req.user?.role || '', 'api:inventory:catalog') && hasPermission(req.user?.role || '', 'api:inventory:cost') });
      res.status(201).json(ingredient);
    } catch (error) {
      res.status((error as any)?.statusCode || 500).json({ error: (error as Error).message || "Error creating ingredient" });
    }
  });

  app.patch("/api/restaurant/recipe-ingredients/:id", async (req, res) => {
    try {
      const { allowPendingCost, ...body } = req.body;
      const ingredient = await storage.updateRecipeIngredient(req.params.id, body, { allowPendingCost: allowPendingCost === true && hasPermission(req.user?.role || '', 'api:inventory:catalog') && hasPermission(req.user?.role || '', 'api:inventory:cost') });
      if (!ingredient) return res.status(404).json({ error: "Ingredient not found" });
      res.json(ingredient);
    } catch (error) {
      res.status((error as any)?.statusCode || 500).json({ error: (error as Error).message || "Error updating ingredient" });
    }
  });

  app.delete("/api/restaurant/recipe-ingredients/:id", async (req, res) => {
    try {
      await storage.deleteRecipeIngredient(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: "Error deleting ingredient" });
    }
  });

  // ── Mozo / Cocina ────────────────────────────────────────────────────────

  // Enviar items pendientes a cocina (sentAt = now, status → preparing)
  app.post("/api/restaurant/orders/:id/send-kitchen", requireAuth, async (req, res) => {
    try {
      const dispatch = await confirmKitchen(req.params.id,req.user!.id);
      const updated = await storage.getRestaurantOrder(req.params.id);
      res.json(updated);
    } catch (error) {
      res.status((error as any)?.statusCode||500).json({ error: (error as any)?.statusCode?(error as Error).message:"Error enviando a cocina" });
    }
  });

  // Pedir cuenta (cuentaPedida = true)
  app.post("/api/restaurant/orders/:id/pedir-cuenta", async (req, res) => {
    try {
      const order = await storage.getRestaurantOrder(req.params.id);
      if (!order) return res.status(404).json({ error: "Orden no encontrada" });

      const updated = await storage.updateRestaurantOrder(req.params.id, {
        cuentaPedida: true,
      } as any);
      res.json(updated);
    } catch (error) {
      res.status(500).json({ error: "Error al pedir cuenta" });
    }
  });

  // Feed de cocina — órdenes activas con ítems enviados (KDS)
  app.get("/api/restaurant/kitchen", async (req, res) => {
    try {
      const [openOrders, inProgressOrders, tables] = await Promise.all([
        storage.getRestaurantOrders("open" as any),
        storage.getRestaurantOrders("in_progress" as any),
        storage.getRestaurantTables(),
      ]);

      const allActive = [...openOrders, ...inProgressOrders];

      const results = await Promise.all(
        allActive.map(async (order: any) => {
          const items = await storage.getOrderItems(order.id);
          const kitchenItems = (items as any[]).filter(
            (i) => i.sentAt !== null && !["served", "cancelled"].includes(i.status)
          );
          if (kitchenItems.length === 0) return null;

          const table = (tables as any[]).find((t) => t.id === order.tableId);
          const oldestSentAt = kitchenItems.reduce(
            (oldest: Date | null, i: any) => {
              const d = i.sentAt ? new Date(i.sentAt) : null;
              return d && (!oldest || d < oldest) ? d : oldest;
            },
            null as Date | null
          );

          return {
            ...order,
            tableNumber: table?.tableNumber || order.orderLabel || order.orderNumber,
            areaName: table?.area?.name || "",
            kitchenItems,
            oldestSentAt,
          };
        })
      );

      const filtered = results
        .filter(Boolean)
        .sort(
          (a: any, b: any) =>
            (a.oldestSentAt ? new Date(a.oldestSentAt).getTime() : 0) -
            (b.oldestSentAt ? new Date(b.oldestSentAt).getTime() : 0)
        );

      res.json(filtered);
    } catch (error) {
      res.status(500).json({ error: "Error fetching kitchen orders" });
    }
  });

  // Reservation Advances
  app.get("/api/restaurant/table-reservations/:id/advances", requireAuth, async (req, res) => {
    try {
      const advances = await storage.getReservationAdvances(req.params.id);
      res.json(advances);
    } catch (error) {
      res.status(500).json({ error: "Error fetching advances" });
    }
  });

  app.post("/api/restaurant/table-reservations/:id/advances", requireAuth, async (req, res) => {
    try {
      const { amount, paymentMethod, notes, receiptType, vatCondition, customerRazonSocial, customerCuit, puntoVenta: pvOverride } = req.body;
      const collectionError = nonFiscalCollectionError(receiptType, [paymentMethod]);
      if (collectionError) return res.status(400).json({error:collectionError});

      // Generate voucher number ADV-YYYY-NNNN
      const year = new Date().getFullYear();
      const allAdvances = await storage.getReservationAdvances(req.params.id);
      const seq = String(allAdvances.length + 1).padStart(4, "0");
      const voucherNumber = `ADV-${year}-${seq}`;

      // Emit AFIP invoice if receipt type is factura
      let invoiceId: number | null = null;
      if (receiptType && ["factura_a", "factura_b", "factura_c"].includes(receiptType)) {
        try {
          const tipo = receiptType === "factura_a" ? "FA" : receiptType === "factura_b" ? "FB" : "FC";
          const condicion = vatCondition || (receiptType === "factura_a" ? "responsable_inscripto" : "consumidor_final");
          const amountNum = parseFloat(String(amount));
          const neto = parseFloat((amountNum / 1.21).toFixed(4));
          const invoice = await emitirFactura({
            tipoComprobante: tipo as "FA" | "FB" | "FC",
            cliente: {
              razonSocial: customerRazonSocial || "CONSUMIDOR FINAL",
              cuit: customerCuit || undefined,
              condicionIva: condicion,
            },
            items: [{
              descripcion: `Seña / Anticipo Reserva Restaurante — ${voucherNumber}`,
              cantidad: 1,
              precioUnitario: neto,
              alicuotaIva: "21" as const,
              subtotalNeto: neto,
              subtotal: amountNum,
            }],
            operador: (req as any).user?.fullName || (req as any).user?.username,
            puntoVentaOverride: pvOverride ? parseInt(pvOverride) : undefined,
          });
          invoiceId = invoice.id;
        } catch (e) {
          console.error("[Billing] Error emitiendo factura adelanto reserva:", e);
        }
      }

      const advance = await storage.createReservationAdvance({
        reservationId: req.params.id,
        amount: String(amount),
        paymentMethod: paymentMethod || "efectivo",
        voucherNumber,
        notes: notes || null,
        appliedToOrderId: null,
        invoiceId,
      });
      res.status(201).json({ ...advance, invoiceId });
    } catch (error) {
      res.status(500).json({ error: "Error creating advance" });
    }
  });

  app.delete("/api/restaurant/reservation-advances/:id", requireAuth, async (req, res) => {
    try {
      await storage.deleteReservationAdvance(req.params.id);
      res.status(204).send();
    } catch (error) {
      res.status(500).json({ error: "Error deleting advance" });
    }
  });

  app.post("/api/restaurant/table-reservations/:id/apply-advances", requireAuth, async (req, res) => {
    try {
      const { orderId } = req.body;
      if (!orderId) return res.status(400).json({ error: "orderId requerido" });
      await (storage as any).applyReservationAdvancesToOrder(req.params.id, orderId);
      res.json({ success: true });
    } catch (error) {
      res.status(500).json({ error: "Error applying advances" });
    }
  });

  // ── Sales Statistics Report ───────────────────────────────────────────────────
  app.get("/api/restaurant/reports/sales-stats", requireAuth, async (req, res) => {
    try {
      const { periodo } = req.query as { periodo?: string };
      let from: Date, to: Date;
      if (periodo) {
        const [mm, yyyy] = periodo.split("/");
        from = new Date(parseInt(yyyy), parseInt(mm) - 1, 1);
        to   = new Date(parseInt(yyyy), parseInt(mm), 0, 23, 59, 59);
      } else {
        const now = new Date();
        from = new Date(now.getFullYear(), now.getMonth(), 1);
        to   = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
      }

      // Closed orders in period
      const orders = await db.select().from(restaurantOrders).where(and(
        eq(restaurantOrders.status, "closed"),
        gte(restaurantOrders.closedAt, from),
        lte(restaurantOrders.closedAt, to),
      ));

      const empty = {
        periodo, resumen: { totalOrdenes: 0, totalVentas: 0, totalCubiertos: 0, ticketPromedio: 0, cubiertosPromedio: 0 },
        topPlatos: [], porCategoria: [], tendenciaDiaria: [], porMetodoPago: [], porHora: [], porMozo: [],
      };
      if (orders.length === 0) return res.json(empty);

      const orderIds = orders.map(o => o.id);

      // Items + menu data
      const items = await db.select({
        orderId:    orderItems.orderId,
        menuItemId: orderItems.menuItemId,
        quantity:   orderItems.quantity,
        subtotal:   orderItems.subtotal,
        status:     orderItems.status,
      }).from(orderItems).where(and(
        inArray(orderItems.orderId, orderIds),
        not(inArray(orderItems.status, ["cancelled"])),
      ));

      const allMenuItems = await db.select({
        id: menuItems.id, name: menuItems.name, categoryId: menuItems.categoryId,
      }).from(menuItems);

      const allCategories = await db.select({
        id: menuCategories.id, name: menuCategories.name,
      }).from(menuCategories);

      const menuMap   = new Map(allMenuItems.map(m => [m.id, m]));
      const catMap    = new Map(allCategories.map(c => [c.id, c.name]));

      // ── aggregations ──────────────────────────────────────────────────────────

      // by dish
      const dishMap = new Map<string, { nombre: string; cantidad: number; revenue: number }>();
      // by category
      const catAgg  = new Map<string, { nombre: string; cantidad: number; revenue: number }>();
      // daily trend
      const dayAgg  = new Map<string, { revenue: number; ordenes: number; cubiertos: number }>();
      // by payment method
      const pmAgg   = new Map<string, { revenue: number; cantidad: number }>();
      // by hour
      const hrAgg   = new Map<number, number>();

      // by waiter
      const waiterAgg = new Map<string, { revenue: number; ordenes: number; cubiertos: number }>();

      let totalVentas = 0;
      let totalCubiertos = 0;

      for (const o of orders) {
        const orderTotal = parseFloat(String(o.total ?? 0));
        totalVentas    += orderTotal;
        totalCubiertos += o.covers ?? 0;

        // daily
        const day = o.closedAt ? o.closedAt.toISOString().slice(0, 10) : "sin-fecha";
        if (!dayAgg.has(day)) dayAgg.set(day, { revenue: 0, ordenes: 0, cubiertos: 0 });
        const da = dayAgg.get(day)!;
        da.revenue  += orderTotal;
        da.ordenes  += 1;
        da.cubiertos += o.covers ?? 0;

        // hour
        if (o.closedAt) {
          const hr = getArgentinaOperationalParts(o.closedAt).hour;
          hrAgg.set(hr, (hrAgg.get(hr) ?? 0) + 1);
        }

        // payment method
        const pm = o.paymentMethod ?? "no_especificado";
        if (!pmAgg.has(pm)) pmAgg.set(pm, { revenue: 0, cantidad: 0 });
        pmAgg.get(pm)!.revenue  += orderTotal;
        pmAgg.get(pm)!.cantidad += 1;

        // waiter
        const waiter = o.waiterName?.trim() || "Sin asignar";
        if (!waiterAgg.has(waiter)) waiterAgg.set(waiter, { revenue: 0, ordenes: 0, cubiertos: 0 });
        const wa = waiterAgg.get(waiter)!;
        wa.revenue  += orderTotal;
        wa.ordenes  += 1;
        wa.cubiertos += o.covers ?? 0;
      }

      // dish & category from items
      for (const item of items) {
        const mid     = item.menuItemId ?? "";
        const mi      = menuMap.get(mid);
        const nombre  = mi?.name ?? "Desconocido";
        const catId   = mi?.categoryId ?? "";
        const catName = catMap.get(catId) ?? "Sin categoría";
        const qty     = parseFloat(String(item.quantity));
        const sub     = parseFloat(String(item.subtotal ?? 0));

        if (!dishMap.has(mid)) dishMap.set(mid, { nombre, cantidad: 0, revenue: 0 });
        dishMap.get(mid)!.cantidad += qty;
        dishMap.get(mid)!.revenue  += sub;

        if (!catAgg.has(catId)) catAgg.set(catId, { nombre: catName, cantidad: 0, revenue: 0 });
        catAgg.get(catId)!.cantidad += qty;
        catAgg.get(catId)!.revenue  += sub;
      }

      const totalVentasItems = Array.from(dishMap.values()).reduce((s, d) => s + d.revenue, 0) || 1;

      const topPlatos = Array.from(dishMap.values())
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 15)
        .map(d => ({ ...d, revenue: Math.round(d.revenue), pctRevenue: parseFloat((d.revenue / totalVentasItems * 100).toFixed(1)) }));

      const porCategoria = Array.from(catAgg.values())
        .sort((a, b) => b.revenue - a.revenue)
        .map(d => ({ ...d, revenue: Math.round(d.revenue), pctRevenue: parseFloat((d.revenue / totalVentasItems * 100).toFixed(1)) }));

      const tendenciaDiaria = Array.from(dayAgg.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([fecha, d]) => ({
          fecha,
          fechaLabel: new Date(fecha + "T12:00:00Z").toLocaleDateString("es-AR", { day: "2-digit", month: "2-digit" }),
          revenue: Math.round(d.revenue),
          ordenes: d.ordenes,
          cubiertos: d.cubiertos,
        }));

      const PM_LABELS: Record<string, string> = {
        cash: "Efectivo", card: "Tarjeta", transfer: "Transferencia",
        cuenta_corriente: "Cta. Corriente", voucher: "Voucher",
        cuenta_habitacion: "Hab.", no_especificado: "No esp.",
      };
      const porMetodoPago = Array.from(pmAgg.entries())
        .sort(([, a], [, b]) => b.revenue - a.revenue)
        .map(([metodo, d]) => ({
          metodo: PM_LABELS[metodo] ?? metodo,
          revenue: Math.round(d.revenue),
          cantidad: d.cantidad,
          pct: parseFloat((d.revenue / totalVentas * 100).toFixed(1)),
        }));

      const porHora = Array.from({ length: 24 }, (_, h) => ({
        hora: `${String(h).padStart(2, "0")}:00`,
        ordenes: hrAgg.get(h) ?? 0,
      })).filter(h => h.ordenes > 0);

      const porMozo = Array.from(waiterAgg.entries())
        .sort(([, a], [, b]) => b.revenue - a.revenue)
        .map(([mozo, d]) => ({
          mozo,
          revenue:         Math.round(d.revenue),
          ordenes:         d.ordenes,
          cubiertos:       d.cubiertos,
          ticketPromedio:  d.ordenes > 0 ? Math.round(d.revenue / d.ordenes) : 0,
          pct:             parseFloat((d.revenue / totalVentas * 100).toFixed(1)),
        }));

      res.json({
        periodo,
        resumen: {
          totalOrdenes: orders.length,
          totalVentas:  Math.round(totalVentas),
          totalCubiertos,
          ticketPromedio: orders.length > 0 ? Math.round(totalVentas / orders.length) : 0,
          cubiertosPromedio: orders.length > 0 ? parseFloat((totalCubiertos / orders.length).toFixed(1)) : 0,
        },
        topPlatos,
        porCategoria,
        tendenciaDiaria,
        porMetodoPago,
        porHora,
        porMozo,
      });
    } catch (error: any) {
      res.status(500).json({ error: "Error generando estadísticas de ventas", detail: error?.message });
    }
  });

  // ── Control de Desvíos ───────────────────────────────────────────────────────
  app.get("/api/restaurant/reports/desvios", requireAuth, async (req, res) => {
    try {
      const { periodo } = req.query as { periodo?: string };
      let from: Date, to: Date;
      if (periodo) {
        const [mm, yyyy] = periodo.split("/");
        from = new Date(parseInt(yyyy), parseInt(mm) - 1, 1);
        to   = new Date(parseInt(yyyy), parseInt(mm), 0, 23, 59, 59);
      } else {
        const now = new Date();
        from = new Date(now.getFullYear(), now.getMonth(), 1);
        to   = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
      }

      const empty = { periodo, resumen: { totalIngredientes: 0, conDesvio: 0, costoTeoricoTotal: 0, costoRealTotal: 0, desvioTotal: 0 }, desvios: [] };

      // ── 1. Órdenes cerradas en el período ────────────────────────────────────
      const orders = await db.select({
        id: restaurantOrders.id,
      }).from(restaurantOrders).where(and(
        eq(restaurantOrders.status, "closed"),
        gte(restaurantOrders.closedAt, from),
        lte(restaurantOrders.closedAt, to),
      ));
      if (orders.length === 0) return res.json(empty);
      const orderIds = orders.map(o => o.id);

      // ── 2. Items vendidos ────────────────────────────────────────────────────
      const items = await db.select({
        orderId:    orderItems.orderId,
        menuItemId: orderItems.menuItemId,
        quantity:   orderItems.quantity,
        status:     orderItems.status,
      }).from(orderItems).where(and(
        inArray(orderItems.orderId, orderIds),
        not(inArray(orderItems.status, ["cancelled"])),
      ));

      // ── 3. Recetas e ingredientes ────────────────────────────────────────────
      const allRecipes     = await db.select({ id: recipes.id, menuItemId: recipes.menuItemId }).from(recipes);
      const allIngredients = await db.select().from(recipeIngredients);
      const allInvItems    = await db.select({ id: inventoryItems.id, name: inventoryItems.name, unit: inventoryItems.unit }).from(inventoryItems);

      const recipeByMenuId = new Map(allRecipes.map(r => [r.menuItemId, r.id]));
      const ingByRecipe    = new Map<string, typeof allIngredients>();
      for (const ing of allIngredients) {
        if (!ingByRecipe.has(ing.recipeId)) ingByRecipe.set(ing.recipeId, []);
        ingByRecipe.get(ing.recipeId)!.push(ing);
      }
      const invMap = new Map(allInvItems.map(i => [i.id, i]));

      // ── 4. Consumo teórico por inventoryItemId ───────────────────────────────
      // Map: inventoryItemId → { nombre, unit, qtyTeorica, costoTeorico }
      const teoricoMap = new Map<string, { nombre: string; unit: string; qtyTeorica: number; costoTeorico: number }>();

      for (const item of items) {
        const recipeId = recipeByMenuId.get(item.menuItemId ?? "");
        if (!recipeId) continue;
        const ings = ingByRecipe.get(recipeId) ?? [];
        const soldQty = parseFloat(String(item.quantity));

        for (const ing of ings) {
          if (!ing.inventoryItemId) continue; // ingrediente sin vínculo a inventario
          const invItem  = invMap.get(ing.inventoryItemId);
          const nombre   = invItem?.name ?? ing.ingredientName;
          const unit     = invItem?.unit ?? ing.unit;
          const netQty   = parseFloat(String(ing.quantity));
          const merma    = parseFloat(String(ing.merma ?? 0));
          const grossQty = merma > 0 ? netQty / (1 - merma / 100) : netQty;
          const costUnit = parseFloat(String(ing.unitCost ?? 0));

          const key = ing.inventoryItemId;
          if (!teoricoMap.has(key)) teoricoMap.set(key, { nombre, unit, qtyTeorica: 0, costoTeorico: 0 });
          const t = teoricoMap.get(key)!;
          t.qtyTeorica  += grossQty * soldQty;
          t.costoTeorico += grossQty * soldQty * costUnit;
        }
      }

      if (teoricoMap.size === 0) return res.json(empty);

      // ── 5. Consumo real (stock_movements) en el período ──────────────────────
      const realMovements = await db.select({
        itemId:   stockMovements.itemId,
        quantity: stockMovements.quantity,
      }).from(stockMovements).where(and(
        eq(stockMovements.movementType, "consumo"),
        eq(stockMovements.sourceType,   "restaurant_order"),
        gte(stockMovements.createdAt, from),
        lte(stockMovements.createdAt, to),
      ));

      const realMap = new Map<string, number>();
      for (const mv of realMovements) {
        realMap.set(mv.itemId, (realMap.get(mv.itemId) ?? 0) + parseFloat(String(mv.quantity)));
      }

      // ── 6. Calcular desvíos ──────────────────────────────────────────────────
      const desvios = Array.from(teoricoMap.entries()).map(([invItemId, t]) => {
        const qtyReal    = realMap.get(invItemId) ?? 0;
        const desvioQty  = qtyReal - t.qtyTeorica;
        const desvioPct  = t.qtyTeorica > 0 ? (desvioQty / t.qtyTeorica) * 100 : 0;
        const costUnit   = t.qtyTeorica > 0 ? t.costoTeorico / t.qtyTeorica : 0;
        const costoReal  = qtyReal * costUnit;
        const desvioARS  = costoReal - t.costoTeorico;

        const estado =
          Math.abs(desvioPct) <= 5  ? "ok" :
          Math.abs(desvioPct) <= 15 ? "alerta" : "critico";

        return {
          invItemId,
          nombre:       t.nombre,
          unit:         t.unit,
          qtyTeorica:   parseFloat(t.qtyTeorica.toFixed(3)),
          qtyReal:      parseFloat(qtyReal.toFixed(3)),
          desvioQty:    parseFloat(desvioQty.toFixed(3)),
          desvioPct:    parseFloat(desvioPct.toFixed(1)),
          costoTeorico: Math.round(t.costoTeorico),
          costoReal:    Math.round(costoReal),
          desvioARS:    Math.round(desvioARS),
          estado,
          tieneReal:    qtyReal > 0,
        };
      }).sort((a, b) => Math.abs(b.desvioARS) - Math.abs(a.desvioARS));

      const costoTeoricoTotal = desvios.reduce((s, d) => s + d.costoTeorico, 0);
      const costoRealTotal    = desvios.reduce((s, d) => s + d.costoReal,    0);
      const conDesvio         = desvios.filter(d => d.estado !== "ok").length;

      res.json({
        periodo,
        resumen: {
          totalIngredientes: desvios.length,
          conDesvio,
          costoTeoricoTotal,
          costoRealTotal,
          desvioTotal: costoRealTotal - costoTeoricoTotal,
        },
        desvios,
      });
    } catch (error: any) {
      res.status(500).json({ error: "Error generando control de desvíos", detail: error?.message });
    }
  });

  // ── Food Cost Report ─────────────────────────────────────────────────────────
  app.get("/api/restaurant/reports/food-cost", requireAuth, async (req, res) => {
    try {
      const { periodo } = req.query as { periodo?: string };
      let from: Date, to: Date;
      if (periodo) {
        const [mm, yyyy] = periodo.split("/");
        from = new Date(parseInt(yyyy), parseInt(mm) - 1, 1);
        to   = new Date(parseInt(yyyy), parseInt(mm), 0, 23, 59, 59);
      } else {
        const now = new Date();
        from = new Date(now.getFullYear(), now.getMonth(), 1);
        to   = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
      }

      // 1. Órdenes cerradas en el período
      const orders = await db.select({
        id: restaurantOrders.id,
        total: restaurantOrders.total,
        covers: restaurantOrders.covers,
        closedAt: restaurantOrders.closedAt,
      }).from(restaurantOrders).where(and(
        eq(restaurantOrders.status, "closed"),
        gte(restaurantOrders.closedAt, from),
        lte(restaurantOrders.closedAt, to),
      ));

      if (orders.length === 0) {
        return res.json({ periodo, resumen: { totalVentas: 0, costoTeorico: 0, foodCostPct: 0, totalCovers: 0, totalItems: 0 }, porPlato: [] });
      }

      const orderIds = orders.map(o => o.id);

      // 2. Items de esas órdenes
      const items = await db.select({
        orderId: orderItems.orderId,
        menuItemId: orderItems.menuItemId,
        quantity: orderItems.quantity,
        unitPrice: orderItems.unitPrice,
        subtotal: orderItems.subtotal,
        status: orderItems.status,
      }).from(orderItems).where(and(
        inArray(orderItems.orderId, orderIds),
        not(inArray(orderItems.status, ["cancelled"])),
      ));

      // 3. Todos los menú items (con categoryId)
      const allMenuItems = await db.select({
        id: menuItems.id, name: menuItems.name, categoryId: menuItems.categoryId,
      }).from(menuItems);
      const menuMap = new Map(allMenuItems.map(m => [m.id, m]));

      // 3b. Categorías → isBeverage
      const allCats = await db.select({ id: menuCategories.id, isBeverage: menuCategories.isBeverage }).from(menuCategories);
      const catBevMap = new Map(allCats.map(c => [c.id, c.isBeverage ?? false]));

      // 4. Todas las recetas con ingredientes
      const allRecipes = await db.select({ id: recipes.id, menuItemId: recipes.menuItemId }).from(recipes);
      const recipeMap = new Map(allRecipes.map(r => [r.menuItemId, r.id]));

      const allIngredients = await db.select({
        recipeId: recipeIngredients.recipeId,
        quantity: recipeIngredients.quantity,
        unitCost: recipeIngredients.unitCost,
        merma: recipeIngredients.merma,
      }).from(recipeIngredients);

      // ingredientsByRecipe: recipeId → ingredientes
      const ingByRecipe = new Map<string, typeof allIngredients>();
      for (const ing of allIngredients) {
        if (!ingByRecipe.has(ing.recipeId)) ingByRecipe.set(ing.recipeId, []);
        ingByRecipe.get(ing.recipeId)!.push(ing);
      }

      // Costo unitario de una receta (con merma)
      const recipeCostPerUnit = (recipeId: string): number => {
        const ings = ingByRecipe.get(recipeId) ?? [];
        return ings.reduce((sum, ing) => {
          const qty  = parseFloat(String(ing.quantity));
          const cost = parseFloat(String(ing.unitCost ?? 0));
          const merma = parseFloat(String(ing.merma ?? 0));
          const gross = merma > 0 ? qty / (1 - merma / 100) : qty;
          return sum + gross * cost;
        }, 0);
      };

      // 5. Agregar por plato
      const byDish = new Map<string, { nombre: string; cantidadVendida: number; totalVenta: number; costoTotal: number; tieneReceta: boolean; isBeverage: boolean }>();

      for (const item of items) {
        const mid      = item.menuItemId ?? "";
        const mi       = menuMap.get(mid);
        const nombre   = mi?.name ?? "Desconocido";
        const catId    = mi?.categoryId ?? "";
        const isBev    = catBevMap.get(catId) ?? false;
        const qty      = parseFloat(String(item.quantity));
        const subtotal = parseFloat(String(item.subtotal ?? 0));
        const recipeId = recipeMap.get(mid);
        const costUnit = recipeId ? recipeCostPerUnit(recipeId) : 0;

        if (!byDish.has(mid)) byDish.set(mid, { nombre, cantidadVendida: 0, totalVenta: 0, costoTotal: 0, tieneReceta: !!recipeId, isBeverage: isBev });
        const d = byDish.get(mid)!;
        d.cantidadVendida += qty;
        d.totalVenta      += subtotal;
        d.costoTotal      += costUnit * qty;
      }

      const porPlato = Array.from(byDish.entries()).map(([menuItemId, d]) => ({
        menuItemId,
        nombre:          d.nombre,
        isBeverage:      d.isBeverage,
        cantidadVendida: d.cantidadVendida,
        totalVenta:      Math.round(d.totalVenta),
        costoTotal:      Math.round(d.costoTotal),
        foodCostPct:     d.totalVenta > 0 ? (d.costoTotal / d.totalVenta) * 100 : 0,
        tieneReceta:     d.tieneReceta,
      })).sort((a, b) => b.totalVenta - a.totalVenta);

      const food    = porPlato.filter(d => !d.isBeverage);
      const bev     = porPlato.filter(d =>  d.isBeverage);

      const totalVentas       = porPlato.reduce((s, d) => s + d.totalVenta, 0);
      const costoTeorico      = porPlato.reduce((s, d) => s + d.costoTotal, 0);
      const ventasFood        = food.reduce((s, d) => s + d.totalVenta, 0);
      const costoFood         = food.reduce((s, d) => s + d.costoTotal, 0);
      const ventasBeverage    = bev.reduce((s, d) => s + d.totalVenta, 0);
      const costoBeverage     = bev.reduce((s, d) => s + d.costoTotal, 0);
      const totalCovers       = orders.reduce((s, o) => s + (o.covers ?? 0), 0);
      const totalItems        = items.reduce((s, i) => s + parseFloat(String(i.quantity)), 0);

      res.json({
        periodo,
        desde: from.toISOString().split("T")[0],
        hasta: to.toISOString().split("T")[0],
        resumen: {
          totalVentas,
          costoTeorico,
          foodCostPct:     totalVentas  > 0 ? (costoTeorico   / totalVentas)   * 100 : 0,
          ventasFood,      costoFood,
          foodOnlyCostPct: ventasFood   > 0 ? (costoFood      / ventasFood)    * 100 : 0,
          ventasBeverage,  costoBeverage,
          beverageCostPct: ventasBeverage > 0 ? (costoBeverage / ventasBeverage) * 100 : 0,
          totalCovers,
          totalItems: Math.round(totalItems),
          totalOrdenes: orders.length,
        },
        porPlato,
      });
    } catch (error: any) {
      res.status(500).json({ error: "Error generando reporte food cost", detail: error?.message });
    }
  });

  // ── Mermas totalizadas ─────────────────────────────────────────────────────
  app.get("/api/restaurant/reports/mermas", requireAuth, async (req, res) => {
    try {
      const { periodo } = req.query as { periodo?: string };
      let from: Date, to: Date;
      if (periodo) {
        const [mm, yyyy] = periodo.split("/");
        from = new Date(parseInt(yyyy), parseInt(mm) - 1, 1);
        to   = new Date(parseInt(yyyy), parseInt(mm), 0, 23, 59, 59);
      } else {
        const now = new Date();
        from = new Date(now.getFullYear(), now.getMonth(), 1);
        to   = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
      }

      // 1. Órdenes cerradas en el período
      const orders = await db.select({ id: restaurantOrders.id })
        .from(restaurantOrders)
        .where(and(
          eq(restaurantOrders.status, "closed"),
          gte(restaurantOrders.closedAt, from),
          lte(restaurantOrders.closedAt, to),
        ));

      if (orders.length === 0) {
        return res.json({ periodo, items: [], totalMermaCosto: 0 });
      }

      const orderIds = orders.map(o => o.id);

      // 2. Items de esas órdenes (no cancelados)
      const soldItems = await db.select({
        menuItemId: orderItems.menuItemId,
        quantity:   orderItems.quantity,
      }).from(orderItems).where(and(
        inArray(orderItems.orderId, orderIds),
        not(inArray(orderItems.status, ["cancelled"])),
      ));

      // 3. Recetas
      const allRecipes = await db.select({ id: recipes.id, menuItemId: recipes.menuItemId }).from(recipes);
      const recipeMap  = new Map(allRecipes.map(r => [r.menuItemId, r.id]));

      // 4. Ingredientes con merma
      const allIngredients = await db.select({
        recipeId:      recipeIngredients.recipeId,
        ingredientName: recipeIngredients.ingredientName,
        inventoryItemId: recipeIngredients.inventoryItemId,
        quantity:      recipeIngredients.quantity,
        unit:          recipeIngredients.unit,
        unitCost:      recipeIngredients.unitCost,
        merma:         recipeIngredients.merma,
      }).from(recipeIngredients);

      // Agrupar por ingrediente → { merma%, total_neto, total_merma, costo_merma, platos }
      type MermaRow = {
        ingredientName: string;
        unit: string;
        mermaPct: number;
        totalNeto: number;   // qty que entra limpia al plato
        totalMerma: number;  // qty desperdiciada
        costoMerma: number;
        platosCount: number;
      };
      const mermaMap = new Map<string, MermaRow>();

      for (const soldItem of soldItems) {
        const mid      = soldItem.menuItemId ?? "";
        const recipeId = recipeMap.get(mid);
        if (!recipeId) continue;

        const qtySold = parseFloat(String(soldItem.quantity));
        const ings    = allIngredients.filter(i => i.recipeId === recipeId && parseFloat(String(i.merma ?? 0)) > 0);

        for (const ing of ings) {
          const mermaPct = parseFloat(String(ing.merma ?? 0));
          const netUnit  = parseFloat(String(ing.quantity));
          const grossUnit = mermaPct > 0 ? netUnit / (1 - mermaPct / 100) : netUnit;
          const mermaUnit = grossUnit - netUnit;
          const costUnit  = parseFloat(String(ing.unitCost ?? 0));

          const key = ing.inventoryItemId || ing.ingredientName;
          if (!mermaMap.has(key)) {
            mermaMap.set(key, {
              ingredientName: ing.ingredientName,
              unit:           ing.unit,
              mermaPct,
              totalNeto:   0,
              totalMerma:  0,
              costoMerma:  0,
              platosCount: 0,
            });
          }
          const row = mermaMap.get(key)!;
          row.totalNeto   += netUnit  * qtySold;
          row.totalMerma  += mermaUnit * qtySold;
          row.costoMerma  += mermaUnit * qtySold * costUnit;
          row.platosCount += qtySold;
        }
      }

      const items = Array.from(mermaMap.values())
        .sort((a, b) => b.costoMerma - a.costoMerma);

      const totalMermaCosto = items.reduce((s, r) => s + r.costoMerma, 0);

      res.json({ periodo, items, totalMermaCosto });
    } catch (error: any) {
      res.status(500).json({ error: "Error generando reporte de mermas", detail: error?.message });
    }
  });

  // GET /api/restaurant/orders/:orderId/folio-payments — active payment folio_movements for NC void selection
  app.get("/api/restaurant/orders/:orderId/folio-payments", requireAuth, async (req, res) => {
    try {
      const { orderId } = req.params;
      // Find the folio for this order
      const folioRow = await db.execute(sql`
        SELECT id FROM folios
        WHERE entity_type = 'restaurant_order' AND entity_id = ${orderId}
        LIMIT 1
      `);
      const folio = (folioRow.rows?.[0] as any);
      if (!folio) return res.json([]);

      // Return active payment movements — exclude those already voided
      const movements = await db.execute(sql`
        SELECT fm.*
        FROM folio_movements fm
        WHERE fm.folio_id = ${folio.id}
          AND fm.type = 'payment'
          AND NOT EXISTS (
            SELECT 1 FROM folio_movements void_m
            WHERE void_m.voided_movement_id = fm.id
          )
        ORDER BY fm.created_at ASC
      `);
      res.json(movements.rows);
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Advances for a table (used by close dialog to auto-apply credit)
  app.get("/api/restaurant/tables/:tableId/advances", requireAuth, async (req, res) => {
    try {
      const { date } = req.query;
      const advances = await storage.getReservationAdvancesByTable(req.params.tableId, date as string);
      res.json(advances);
    } catch (error) {
      res.status(500).json({ error: "Error fetching table advances" });
    }
  });

  // ── Email: Enviar comprobante de pedido por email ─────────────────────────
  app.get("/api/restaurant/orders/:id/receipt-pdf", requireAuth, async (req, res) => {
    try {
      const order = await storage.getRestaurantOrder(req.params.id);
      if (!order) return res.status(404).json({ error: "Pedido no encontrado" });
      const items = await Promise.all((await storage.getOrderItems(order.id)).map(async item => {
        const menu = await storage.getMenuItem(item.menuItemId);
        return { name: (item.notes || "").match(/^\[(.+?)\]/)?.[1] || menu?.name || "Ítem",
          quantity: item.quantity, unitPrice: item.unitPrice, subtotal: item.subtotal };
      }));
      const pdf = await generateRestaurantOrderReceiptPdf({ orderNumber: order.orderNumber,
        orderLabel: order.orderLabel, waiterName: order.waiterName, receiptType: order.receiptType,
        closedAt: order.closedAt ? String(order.closedAt) : null, total: await restaurantReceiptTotal(order), advanceApplied:(await restaurantEventOrderContext(order.id))?.advance_applied, items, comments: order.notes });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", 'inline; filename="Ticket_Restaurante.pdf"');
      res.send(pdf);
    } catch (error) {
      res.status(500).json({ error: "No se pudo generar el ticket" });
    }
  });

  app.post("/api/restaurant/orders/:id/receipt-email", requireAuth, async (req, res) => {
    try {
      const { to } = req.body;
      if (!to?.trim()) return res.status(400).json({ error: "El destinatario (to) es requerido" });

      const order = await storage.getRestaurantOrder(req.params.id);
      if (!order) return res.status(404).json({ error: "Pedido no encontrado" });

      const orderItemsList = await storage.getOrderItems(req.params.id);

      const enrichedItems = await Promise.all(
        orderItemsList
          .filter((item: any) => !["cancelled", "voided"].includes(item.status || ""))
          .map(async (item: any) => {
            const [mi] = await db
              .select({ name: menuItems.name })
              .from(menuItems)
              .where(eq(menuItems.id, item.menuItemId))
              .limit(1);
            // Nombre: customName en notes (entre corchetes, ej. "Fuera de
            // Menú") > nombre del ítem de menú > fallback.
            let itemName = mi?.name || "Ítem";
            const notesMatch = (item.notes || "").match(/^\[(.+?)\]/);
            if (notesMatch) itemName = notesMatch[1];
            return {
              name: itemName,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              subtotal: item.subtotal,
            };
          })
      );

      const pdfBuffer = await generateRestaurantOrderReceiptPdf({
        orderNumber: order.orderNumber,
        orderLabel: order.orderLabel,
        waiterName: order.waiterName,
        receiptType: order.receiptType,
        closedAt: (order as any).closedAt ? String((order as any).closedAt) : null,
        total: await restaurantReceiptTotal(order),
        advanceApplied:(await restaurantEventOrderContext(order.id))?.advance_applied,
        items: enrichedItems,
        comments: order.notes,
      });

      const orderSlug = (order.orderLabel || `pedido-${order.orderNumber}`).replace(/\s+/g, "_");
      const subject = `Comprobante Restaurante — ${order.orderLabel || `Pedido ${order.orderNumber}`}`;
      const body = `Estimado/a,\n\nAdjunto encontrará el comprobante de su consumo en el Restaurante de Maran Suites & Towers.\n\nGracias por elegirnos.\n\nMaran Suites & Towers\nRestaurante — Paraná, Entre Ríos`;

      const result = await sendEmailWithPdfAttachment({
        to: to.trim(),
        subject,
        body,
        attachmentFilename: `Comprobante_Restaurante_${orderSlug}.pdf`,
        attachmentBuffer: pdfBuffer,
      });

      if (!result.ok) {
        return res.status(502).json({ error: result.error || "Error al enviar el email" });
      }

      res.json({ ok: true });
    } catch (error: any) {
      console.error("Error sending restaurant receipt email:", error);
      res.status(500).json({ error: "Error al enviar el email" });
    }
  });
}
