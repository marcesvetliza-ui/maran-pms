import { eventPlanningColumns, eventRoomPlanningColumns, saveEventRoomIds, saveEventRoomComponents } from "./eventPlanningColumns";
import { prepareEventSchedule, assertEventScheduleAvailable } from "./eventScheduling";
import { calendarDay, eventOccupiesDay, eventRoomResources, selectedEventRoomIds, isParqueUrquiza, parqueUrquizaParts } from "@shared/eventPlanning";
import { generateShortReservationCode } from "./reservationCodes";
import { summarizeGroupBlocks } from "@shared/groupBlockAssignments";
import { assertGroupRestoreReviewed } from "./groupReservationRestoreGuard";
import { normalizeGroupPaymentRows, groupRetentionSummary, splitGroupRetentions, type GroupRetention, type GroupRetentionSummary } from "@shared/groupRetentions";
import { assertRoomBatchPayment } from './groupRoomInvoiceBatch';
import { voidReservationPaymentWithLedger } from "./reservationPaymentVoid";
import { restaurantTablePlacement } from '@shared/restaurant-layout';
import { lodgingOccupancy } from '@shared/lodgingOccupancy';
import { guardGroupGuestReplacement, lockGroupAssignmentFinancialWriter } from './groupGuestReplacement';
import { planLateCheckoutExtension, recordLateCheckoutExtension } from './lateCheckoutExtension';
import { planEarlyCheckinCharge, recordEarlyCheckinCharge } from './earlyCheckinCharge';
import {hospitalityNotificationVisibility,applyHospitalityNotificationStatus,requestHospitalityNotificationRefresh,closeHospitalityBellItem,lockHospitalityNotifications} from './hospitalityNotifications';
import { normalizeToSpanishPaymentMethod } from "./payment-method";
import { GROUP_CREDIT_ADVANCE_PERMISSION, parseGroupCreditAdvanceConfirmation, supportsGroupCreditAdvance, groupCreditAdvanceSummary } from "@shared/groupCreditAdvance";
import {roomAssignments, historyAfterMove} from "@shared/roomAssignments";
import { planningAssignmentOn } from "@shared/planning-room-occupancy";
import {getGroupPaymentRequest} from './groupPaymentRequest';
import {lockRoomInvoiceCollection,finishRoomInvoiceCollection} from './billing/reservationInvoiceCollection';
import { lockPostCheckoutInvoicePayment } from "./billing/postCheckoutInvoicePayment";
import {loadLodging,lodgingChannels,lodgingByRoomType,previousYearDate} from "./reports/lodging";
import {withLodgingInventoryMutationLock} from './inventoryMutationLock';
import { lockAccountTransferGroup, assertGroupAccountTransferBalance } from "./reservationAccountTransfer";
import { nonFiscalCollectionError } from "@shared/cash-document-classification";
import { activeSalesRecord } from "./salesArchive";
import { inventoryUnitCorrectionWindow } from './inventoryUnitCorrection';
import { recipeLoadingCost } from './recipeLoadingReview';
import type { RecipeSaveOptions } from '@shared/recipeLoadingReview';
import { validateInventoryConversions } from './inventoryConversionValidation';
import { INVENTORY_UNITS } from '@shared/inventoryUnits';
import {breakfastEligibility,inHouseEligibility} from "./stayEligibility";
import {preparationMoveWarning} from "./housekeepingPreparation";
import { protectInventoryItemDeactivation, requireActiveInventoryReferences } from "./inventoryLifecycle";
import { stockUnits } from "./inventorySafety";
import { randomUUID } from "crypto";
import { cascadeRecipeCostsFromInventoryItem } from "./recipeCostCascade";
import {applyRecurringRoomCharges} from './recurringRoomCharges';
import { planIngredientsWithActualQuantities, grossQuantityFor } from "./recipeStockDeduction";
import { queueAutomaticConsumption, unitFactor } from "./inventoryStockEngine";
import { convertInventoryQuantity } from "./inventoryUnits";
import { assertPaymentRequestMatches, type ReservationPaymentRequest } from "./reservationPaymentRequest";
import { getArgentinaOperationalParts, daysBetweenCalendarDates } from "./utils/argentinaDateTime";
import { classifyReservationPaymentMethod, normalizeReservationPaymentMethod } from "./payment-method";
import { isOperationalInventoryRoom } from "@shared/room-availability";
import { evaluateGroupInventory, type GroupInventoryConflict } from "@shared/group-inventory";
import {
  loadReservationOperationalSummaries,
  projectReservationOperationalReportRows,
} from "./reservation-operational-balances";
import { visibleGuestCondition } from "./guest-visibility";
import { getCashShiftAreaVariants, normalizeCashShiftArea, isEventCashArea, assertOperationalCashArea } from "./cashArea";

export function getArgentinaToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Argentina/Buenos_Aires" });
}

const giftVoucherAreas = ["alojamiento", "restaurant", "spa", "otro"] as const;
const giftVoucherStatuses = ["activo", "activo_facturado", "reservado", "utilizado", "vencido", "cancelado"] as const;
const giftVoucherValueTypes = ["monetario", "descriptivo"] as const;

function parseGiftVoucherArea(value: string): GiftVoucher["area"] {
  if (giftVoucherAreas.includes(value as GiftVoucher["area"])) {
    return value as GiftVoucher["area"];
  }
  throw new Error(`Área de voucher inválida: ${value}`);
}

function parseGiftVoucherStatus(value: string): GiftVoucher["status"] {
  if (giftVoucherStatuses.includes(value as GiftVoucher["status"])) {
    return value as GiftVoucher["status"];
  }
  throw new Error(`Estado de voucher inválido: ${value}`);
}

function parseGiftVoucherValueType(value: string): GiftVoucher["valueType"] {
  if (giftVoucherValueTypes.includes(value as GiftVoucher["valueType"])) {
    return value as GiftVoucher["valueType"];
  }
  throw new Error(`Tipo de valor de voucher inválido: ${value}`);
}

import { eq, and, or, desc, asc, sql, ilike, count, ne, lt, gt, lte, gte, inArray, not, isNull, isNotNull, getTableColumns } from "drizzle-orm";
import { db, pool, withDatabaseTransaction, withReadOnlyDatabaseTransaction } from "./db";
import { initializeNightlyPricing, guardPricingUpdate, mayChangePricing, withReservationFinancialLock, withFinancialScopeLock, withReservationFinancialLocks, hasFinancialScopeLock } from "./nightlyPricingGuard";
import { groupStayTarget } from "@shared/groupStayDates";
import { planGroupStayDates } from "./groupStayDates";
import { archiveCancelledReservationFolio } from "./reservation-folio-lifecycle";
import { IStorage, type AtomicGroupUpdateInput, type AtomicGroupUpdateResult } from "./storage";
import {
  type User, type InsertUser,
  type Room, type InsertRoom,
  type RoomType, type InsertRoomType, type RoomTypeReference, type RoomTypeReferencePreview, type RoomTypeReferenceExportPage, type OrphanedRoomTypeReference, type RoomTypeReassignmentResult,
  type RatePlan, type InsertRatePlan, type RatePlanWithRoomType,
  type Company, type InsertCompany,
  type Agency, type InsertAgency,
  type Guest, type InsertGuest,
  type BedType, type InsertBedType,
  type Reservation, type InsertReservation,
  type Charge, type InsertCharge,
  type ChargeType, type InsertChargeType, chargeTypes,
  type LoanItem, type InsertLoanItem, loanItems,
  type ItemLoan, type InsertItemLoan, type ItemLoanWithItem, itemLoans,
  type Payment, type InsertPayment,
  type CancelledReservationLog, type InsertCancelledReservationLog,
  type OTAChannel, type InsertOTAChannel, type OTAChannelWithStats,
  type OTAReservationLog, type InsertOTAReservationLog, type OTAReservationLogWithChannel,
  type RoomWithType, type ReservationWithDetails,
  type RoomStatus, type ReservationStatus, type ReservationSource,
  type PlanningData, type PlanningCellStatus,
  type Group, type InsertGroup,
  type GroupRoomBlock, type InsertGroupRoomBlock,
  type GroupReservationLink, type InsertGroupReservationLink,
  type GroupWithDetails, type GroupRoomBlockWithDetails,
  type GroupCharge, type InsertGroupCharge,
  type GroupPayment, type InsertGroupPayment,
  type GroupPaymentDestination,
  type GroupFolioData,
  type GroupReservationLedgerLine,
  type GuestReview, type InsertGuestReview, type GuestReviewWithDetails, type SentimentType,
  type HousekeepingTask, type InsertHousekeepingTask, type HousekeepingTaskWithRoom,
  type RestaurantArea, type InsertRestaurantArea,
  type RestaurantTable, type InsertRestaurantTable, type RestaurantTableWithArea,
  type MenuCategory, type InsertMenuCategory,
  type MenuItem, type InsertMenuItem, type MenuItemWithCategory,
  type RestaurantOrder, type InsertRestaurantOrder, type RestaurantOrderWithDetails,
  type OrderItem, type InsertOrderItem,
  type TableReservation, type InsertTableReservation, type TableReservationWithTable,
  type RestaurantTimeSlot, type InsertRestaurantTimeSlot,
  type OrderSplit, type InsertOrderSplit,
  type Recipe, type InsertRecipe,
  type RecipeIngredient, type InsertRecipeIngredient, type RecipeWithIngredients,
  type ItemCategory, type InsertItemCategory,
  type Brand, type InsertBrand,
  type AccountingSupplier,
  type InventoryItem, type InsertInventoryItem, type InventoryItemWithDetails,
  type StockMovement, type InsertStockMovement, type StockMovementWithItem,
  type SpaCabin, type InsertSpaCabin,
  type SpaTreatmentCategory, type InsertSpaTreatmentCategory,
  type SpaTreatment, type InsertSpaTreatment,
  type SpaAppointment, type InsertSpaAppointment, type SpaAppointmentWithDetails, type SpaAppointmentStatus,
  type SpaAccount, type InsertSpaAccount, type SpaAccountStatus, type SpaAccountWithItems,
  type SpaAccountItem, type InsertSpaAccountItem,
  type SpaPayment, type InsertSpaPayment,
  type TreatmentSupply, type InsertTreatmentSupply,
  type EventRoom, type InsertEventRoom, type EventRoomStatus,
  type Event as HotelEvent, type InsertEvent, type EventStatus, type EventType,
  type EventChargeType, type InsertEventChargeType,
  type EventCharge, type InsertEventCharge, type EventChargeWithType,
  type EventWithDetails,
  type EventPlanningData, type EventPlanningCellStatus,
  type EventPayment, type InsertEventPayment,
  type EventTable, type InsertEventTable, type EventTableWithDetails,
  type EventTableCharge, type InsertEventTableCharge,
  type EventTablePayment, type InsertEventTablePayment,
  type MaintenanceStaff, type InsertMaintenanceStaff,
  type WorkOrder, type InsertWorkOrder, type WorkOrderWithDetails, type WorkOrderStatus,
  type SystemUser, type InsertSystemUser,
  type SystemSetting, type InsertSystemSetting,
  type AuditLog, type InsertAuditLog,
  type Package, type InsertPackage, type PackageWithDetails, type PackageStatus,
  type PackageItem, type InsertPackageItem,
  type PackageRoomPrice, type InsertPackageRoomPrice, type PackageRoomPriceWithType,
  type SystemNotification, type InsertSystemNotification, type NotificationArea,
  type WebCheckin, type InsertWebCheckin,
  type GuestPreference, type InsertGuestPreference,
  type StayNote, type InsertStayNote,
  type HospitalityAlert, type InsertHospitalityAlert,
  type CashRegisterConfig, type InsertCashRegisterConfig,
  type CashShift, type InsertCashShift,
  type CashMovement, type InsertCashMovement, type OrphanedCashPaymentLink,
  type DuplicateCashPaymentLinkGroup, type DuplicateCashPaymentLinkMovement,
  type CashClosingSummary, type InsertCashClosingSummary,
  type AccountMovement, type InsertAccountMovement, type AccountEntityType,
  type OrderStatus,
  type SpaPaymentMethod,
  type Folio, type InsertFolio, type FolioStatus, type FolioEntityType,
  type FolioMovement, type InsertFolioMovement, type FolioMovementType, type FolioWithMovements,
  users, rooms, roomTypes, ratePlans, companies, agencies, guests, bedTypes,
  reservations, charges, payments, cancelledReservationLogs,
  otaChannels, otaReservationLogs,
  groups, groupRoomBlocks, groupReservationLinks, groupCharges, groupPayments,
  guestReviews, housekeepingTasks, reservationChangelog,
  restaurantAreas, restaurantTables, menuCategories, menuItems,
  restaurantOrders, orderItems, tableReservations, restaurantTimeSlots,
  restaurantReservationAdvances, eventualWaiters,
  type EventualWaiter, type InsertEventualWaiter,
  type RestaurantReservationAdvance, type InsertRestaurantReservationAdvance,
  orderSplits, recipes, recipeIngredients,
  itemCategories, brands, inventoryItems, inventoryItemSuppliers, accountingSuppliers, stockMovements, warehouseStock,
  spaCabins, spaTreatmentCategories, spaTreatments, spaAppointments,
  spaTreatmentResources, spaAppointmentResources,
  spaAccounts, spaAccountItems, spaPayments, treatmentSupplies,
  eventRooms, events, eventChargeTypes, eventCharges, eventPayments,
  eventTables, eventTableCharges, eventTablePayments,
  maintenanceStaff, workOrders, maintenanceBlocks,
  type MaintenanceBlock, type InsertMaintenanceBlock,
  systemUsers, systemSettings, auditLogs,
  packages, packageItems, packageRoomPrices,
  systemNotifications, webCheckins,
  guestPreferences, stayNotes, hospitalityAlerts,
  cashRegisterConfigs, cashShifts, cashMovements, cashClosingSummaries,
  accountMovements, accountMovementAllocations,
  type AccountRetention, type AccountMovementAllocation, type InsertAccountMovementAllocation,
  folios, folioMovements,
  salesInvoices,
  reservationCompanions,
  type ReservationCompanion, type InsertReservationCompanion,
  giftVouchers,
  type GiftVoucher, type InsertGiftVoucher,
  giftVoucherApplications,
  type GiftVoucherApplication, type InsertGiftVoucherApplication, type GiftVoucherApplicationTargetType,
  giftVoucherEvents,
  type GiftVoucherEvent, type InsertGiftVoucherEvent,
  inventoryCounts,
  inventoryCountItems,
} from "@shared/schema";
import { assertFinancialSchemaReady } from "./migrate";
import { getGroupInvoiceSnapshot } from "./billing/groupInvoiceScope";
import { buildGroupRoomFinancialSnapshot } from "@shared/groupFinancial";
import { computeGroupOperationalLedger } from "./billing/groupOperationalLedger";

export type GroupIntentSettlement = {
  documentTotal: number;
  appliedAdvances: number;
  newCollection: number;
};

/**
 * Validates the immutable fiscal intent, with one deliberately narrow recovery
 * for intents written by the legacy client that copied documentTotal into
 * newCollection despite applying an advance.
 */
export function reconcileGroupPaymentIntentSettlement(
  intended: GroupIntentSettlement,
  requested: GroupIntentSettlement,
  received: number,
): GroupIntentSettlement {
  const cents = (value: unknown) => Math.round((Number(value) || 0) * 100);
  const intendedDocument = cents(intended.documentTotal);
  const intendedAdvance = cents(intended.appliedAdvances);
  const intendedCollection = cents(intended.newCollection);
  const requestedDocument = cents(requested.documentTotal);
  const requestedAdvance = cents(requested.appliedAdvances);
  const requestedCollection = cents(requested.newCollection);
  const receivedCollection = cents(received);
  const normalMatch =
    intendedDocument === requestedDocument
    && intendedAdvance === requestedAdvance
    && intendedCollection === requestedCollection
    && requestedCollection === receivedCollection;
  const legacyMatch =
    intendedDocument === requestedDocument
    && intendedAdvance === requestedAdvance
    && intendedCollection === intendedDocument
    && intendedAdvance > 0
    && requestedCollection === intendedDocument - intendedAdvance
    && requestedCollection === receivedCollection;
  if (!normalMatch && !legacyMatch) {
    throw Object.assign(
      new Error("El desglose del cobro no coincide con la intención fiscal confirmada."),
      { statusCode: 409 },
    );
  }
  return {
    documentTotal: intendedDocument / 100,
    appliedAdvances: intendedAdvance / 100,
    newCollection: receivedCollection / 100,
  };
}

export class DatabaseStorage implements IStorage {
  private async withInventoryMutationLock<T>(operation: () => Promise<T>): Promise<T> {
    return withLodgingInventoryMutationLock(operation);
  }

  // Reservation Companions
  async getReservationCompanions(reservationId: string): Promise<ReservationCompanion[]> {
    return db.select().from(reservationCompanions)
      .where(eq(reservationCompanions.reservationId, reservationId))
      .orderBy(asc(reservationCompanions.createdAt));
  }

  async addReservationCompanion(data: InsertReservationCompanion): Promise<ReservationCompanion> {
    const [created] = await db.insert(reservationCompanions).values({ ...data, id: randomUUID() } as any).returning();
    return created;
  }

  async updateReservationCompanion(id: string, data: Partial<InsertReservationCompanion>): Promise<ReservationCompanion> {
    const updateData: any = { ...data };
    if (!updateData.dateOfBirth) delete updateData.dateOfBirth;
    const [updated] = await db.update(reservationCompanions).set(updateData).where(eq(reservationCompanions.id, id)).returning();
    return updated;
  }

  async deleteReservationCompanion(id: string): Promise<void> {
    await db.delete(reservationCompanions).where(eq(reservationCompanions.id, id));
  }

  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.username, username));
    return user;
  }

  async createUser(user: InsertUser): Promise<User> {
    const [created] = await db.insert(users).values(user as any).returning();
    return created;
  }

  async getRoomTypes(): Promise<RoomType[]> {
    // This is the canonical catalog consumed by room-type selectors. It must
    // not depend on room inventory: a valid type can exist before its first
    // room is created or while all its rooms are inactive.
    return db.select().from(roomTypes).orderBy(
      sql`coalesce(${roomTypes.sortOrder}, 0)`,
      asc(roomTypes.name),
      asc(roomTypes.code),
    );
  }

  async getRoomType(id: string): Promise<RoomType | undefined> {
    const [rt] = await db.select().from(roomTypes).where(eq(roomTypes.id, id));
    return rt;
  }

  async createRoomType(roomType: InsertRoomType): Promise<RoomType> {
    const [created] = await db.insert(roomTypes).values(roomType as any).returning();
    return created;
  }

  async updateRoomType(id: string, roomType: Partial<InsertRoomType>): Promise<RoomType | undefined> {
    const [updated] = await db.update(roomTypes).set(roomType as any).where(eq(roomTypes.id, id)).returning();
    return updated;
  }

  private async getRoomTypeReferenceRows(database: any = db) {
    const [
      roomRows,
      ratePlanRows,
      reservationRows,
      reservationHistoryRows,
      groupBlockRows,
      packageRows,
      packageRoomPriceRows,
    ] = await Promise.all([
      database.select({ roomTypeId: rooms.roomTypeId }).from(rooms),
      database.select({ roomTypeId: ratePlans.roomTypeId }).from(ratePlans),
      database.select({ roomTypeId: reservations.roomTypeId }).from(reservations),
      database.select({ roomTypeId: reservations.originalRoomTypeId }).from(reservations).where(isNotNull(reservations.originalRoomTypeId)),
      database.select({ roomTypeId: groupRoomBlocks.roomTypeId }).from(groupRoomBlocks),
      database.select({ roomTypeId: packages.roomTypeId }).from(packages).where(isNotNull(packages.roomTypeId)),
      database.select({ roomTypeId: packageRoomPrices.roomTypeId }).from(packageRoomPrices),
    ]);

    return [
      { source: "rooms" as const, rows: roomRows },
      { source: "rate_plans" as const, rows: ratePlanRows },
      { source: "reservations" as const, rows: reservationRows },
      { source: "reservation_history" as const, rows: reservationHistoryRows },
      { source: "group_room_blocks" as const, rows: groupBlockRows },
      { source: "packages" as const, rows: packageRows },
      { source: "package_room_prices" as const, rows: packageRoomPriceRows },
    ];
  }

  private async getRoomTypeReferencesWith(database: any, id: string): Promise<RoomTypeReference[]> {
    const sources = await this.getRoomTypeReferenceRows(database);
    return sources
      .map(({ source, rows }) => ({
        source,
        count: rows.filter((row: { roomTypeId: string | null }) => row.roomTypeId === id).length,
      }))
      .filter(reference => reference.count > 0);
  }

  async getRoomTypeReferences(id: string): Promise<RoomTypeReference[]> {
    return this.getRoomTypeReferencesWith(db, id);
  }

  async getOrphanedRoomTypeReferences(): Promise<OrphanedRoomTypeReference[]> {
    const [types, sources] = await Promise.all([
      db.select({ id: roomTypes.id }).from(roomTypes),
      this.getRoomTypeReferenceRows(),
    ]);
    const knownIds = new Set(types.map(type => type.id));
    const orphaned = new Map<string, RoomTypeReference[]>();

    for (const { source, rows } of sources) {
      const counts = new Map<string, number>();
      for (const row of rows) {
        if (!row.roomTypeId || knownIds.has(row.roomTypeId)) continue;
        counts.set(row.roomTypeId, (counts.get(row.roomTypeId) ?? 0) + 1);
      }
      for (const [roomTypeId, count] of counts) {
        const references = orphaned.get(roomTypeId) ?? [];
        references.push({ source, count });
        orphaned.set(roomTypeId, references);
      }
    }

    return Array.from(orphaned, ([roomTypeId, references]) => ({ roomTypeId, references }))
      .sort((a, b) => a.roomTypeId.localeCompare(b.roomTypeId));
  }

  async getRoomTypeReferencePreview(
    roomTypeId: string,
    source: RoomTypeReference["source"],
    limit = 50,
  ): Promise<RoomTypeReferencePreview> {
    const previewLimit = Math.min(Math.max(Math.trunc(limit) || 50, 1), 100);
    let totalQuery: Promise<any[]>;
    let recordsQuery: Promise<any[]>;

    switch (source) {
      case "rooms":
        totalQuery = db.select({ count: count() }).from(rooms).where(eq(rooms.roomTypeId, roomTypeId));
        recordsQuery = db
          .select({ id: rooms.id, label: rooms.roomNumber })
          .from(rooms)
          .where(eq(rooms.roomTypeId, roomTypeId))
          .orderBy(asc(rooms.roomNumber), asc(rooms.id))
          .limit(previewLimit);
        break;
      case "rate_plans":
        totalQuery = db.select({ count: count() }).from(ratePlans).where(eq(ratePlans.roomTypeId, roomTypeId));
        recordsQuery = db
          .select({ id: ratePlans.id, label: ratePlans.name })
          .from(ratePlans)
          .where(eq(ratePlans.roomTypeId, roomTypeId))
          .orderBy(asc(ratePlans.name), asc(ratePlans.id))
          .limit(previewLimit);
        break;
      case "reservations":
        totalQuery = db.select({ count: count() }).from(reservations).where(eq(reservations.roomTypeId, roomTypeId));
        recordsQuery = db
          .select({ id: reservations.id, label: reservations.reservationCode })
          .from(reservations)
          .where(eq(reservations.roomTypeId, roomTypeId))
          .orderBy(asc(reservations.reservationCode), asc(reservations.id))
          .limit(previewLimit);
        break;
      case "reservation_history":
        totalQuery = db.select({ count: count() }).from(reservations).where(eq(reservations.originalRoomTypeId, roomTypeId));
        recordsQuery = db
          .select({ id: reservations.id, label: reservations.reservationCode })
          .from(reservations)
          .where(eq(reservations.originalRoomTypeId, roomTypeId))
          .orderBy(asc(reservations.reservationCode), asc(reservations.id))
          .limit(previewLimit);
        break;
      case "group_room_blocks":
        totalQuery = db.select({ count: count() }).from(groupRoomBlocks).where(eq(groupRoomBlocks.roomTypeId, roomTypeId));
        recordsQuery = db
          .select({ id: groupRoomBlocks.id, label: groupRoomBlocks.id })
          .from(groupRoomBlocks)
          .where(eq(groupRoomBlocks.roomTypeId, roomTypeId))
          .orderBy(asc(groupRoomBlocks.id))
          .limit(previewLimit);
        break;
      case "packages":
        totalQuery = db.select({ count: count() }).from(packages).where(eq(packages.roomTypeId, roomTypeId));
        recordsQuery = db
          .select({ id: packages.id, label: packages.code })
          .from(packages)
          .where(eq(packages.roomTypeId, roomTypeId))
          .orderBy(asc(packages.code), asc(packages.id))
          .limit(previewLimit);
        break;
      case "package_room_prices":
        totalQuery = db.select({ count: count() }).from(packageRoomPrices).where(eq(packageRoomPrices.roomTypeId, roomTypeId));
        recordsQuery = db
          .select({ id: packageRoomPrices.id, label: packageRoomPrices.id })
          .from(packageRoomPrices)
          .where(eq(packageRoomPrices.roomTypeId, roomTypeId))
          .orderBy(asc(packageRoomPrices.id))
          .limit(previewLimit);
        break;
      default:
        throw new Error(`Origen de referencia no soportado: ${source}`);
    }

    const [totalRows, records] = await Promise.all([totalQuery, recordsQuery]);
    const total = Number(totalRows[0]?.count ?? 0);
    return {
      roomTypeId,
      source,
      records,
      total,
      limit: previewLimit,
      hasMore: total > records.length,
    };
  }

  async getRoomTypeReferenceExportPage(
    roomTypeId: string,
    source: RoomTypeReference["source"],
    offset: number,
    limit: number,
  ): Promise<RoomTypeReferenceExportPage> {
    const pageOffset = Math.max(Math.trunc(offset) || 0, 0);
    const pageLimit = Math.min(Math.max(Math.trunc(limit) || 1, 1), 500);
    let recordsQuery: any;

    switch (source) {
      case "rooms":
        recordsQuery = db
          .select({ id: rooms.id, label: rooms.roomNumber })
          .from(rooms)
          .where(eq(rooms.roomTypeId, roomTypeId))
          .orderBy(asc(rooms.roomNumber), asc(rooms.id));
        break;
      case "rate_plans":
        recordsQuery = db
          .select({ id: ratePlans.id, label: ratePlans.name })
          .from(ratePlans)
          .where(eq(ratePlans.roomTypeId, roomTypeId))
          .orderBy(asc(ratePlans.name), asc(ratePlans.id));
        break;
      case "reservations":
        recordsQuery = db
          .select({ id: reservations.id, label: reservations.reservationCode })
          .from(reservations)
          .where(eq(reservations.roomTypeId, roomTypeId))
          .orderBy(asc(reservations.reservationCode), asc(reservations.id));
        break;
      case "reservation_history":
        recordsQuery = db
          .select({ id: reservations.id, label: reservations.reservationCode })
          .from(reservations)
          .where(eq(reservations.originalRoomTypeId, roomTypeId))
          .orderBy(asc(reservations.reservationCode), asc(reservations.id));
        break;
      case "group_room_blocks":
        recordsQuery = db
          .select({ id: groupRoomBlocks.id, label: groupRoomBlocks.id })
          .from(groupRoomBlocks)
          .where(eq(groupRoomBlocks.roomTypeId, roomTypeId))
          .orderBy(asc(groupRoomBlocks.id));
        break;
      case "packages":
        recordsQuery = db
          .select({ id: packages.id, label: packages.code })
          .from(packages)
          .where(eq(packages.roomTypeId, roomTypeId))
          .orderBy(asc(packages.code), asc(packages.id));
        break;
      case "package_room_prices":
        recordsQuery = db
          .select({ id: packageRoomPrices.id, label: packageRoomPrices.id })
          .from(packageRoomPrices)
          .where(eq(packageRoomPrices.roomTypeId, roomTypeId))
          .orderBy(asc(packageRoomPrices.id));
        break;
      default:
        throw new Error(`Origen de referencia no soportado: ${source}`);
    }

    const records = await recordsQuery.limit(pageLimit).offset(pageOffset);
    return {
      records,
      hasMore: records.length === pageLimit,
    };
  }

  async reassignRoomTypeReferences(fromRoomTypeId: string, toRoomTypeId: string): Promise<RoomTypeReassignmentResult> {
    if (fromRoomTypeId === toRoomTypeId) {
      throw new Error("El tipo de origen y destino deben ser diferentes");
    }

    const updated: RoomTypeReference[] = [];
    await db.transaction(async (tx) => {
      const [source] = await tx
        .select({ id: roomTypes.id })
        .from(roomTypes)
        .where(eq(roomTypes.id, fromRoomTypeId))
        .for("key share");
      if (source) {
        throw new Error("El tipo de habitación de origen ya existe en el catálogo; actualice el diagnóstico");
      }

      // Keep the destination row locked until every reference has been
      // updated. deleteRoomType acquires the same lock before checking usage,
      // so a concurrent deletion must observe the newly committed references.
      const [target] = await tx
        .select({ id: roomTypes.id })
        .from(roomTypes)
        .where(eq(roomTypes.id, toRoomTypeId))
        .for("update");
      if (!target) {
        throw new Error("El tipo de habitación destino no existe; actualice el diagnóstico");
      }

      const replacements: Array<{
        source: RoomTypeReference["source"];
        count: number;
        update: () => Promise<unknown[]>;
      }> = [
        {
          source: "rooms",
          count: 0,
          update: async () => tx.update(rooms).set({ roomTypeId: toRoomTypeId }).where(eq(rooms.roomTypeId, fromRoomTypeId)).returning({ id: rooms.id }),
        },
        {
          source: "rate_plans",
          count: 0,
          update: async () => tx.update(ratePlans).set({ roomTypeId: toRoomTypeId }).where(eq(ratePlans.roomTypeId, fromRoomTypeId)).returning({ id: ratePlans.id }),
        },
        {
          source: "reservations",
          count: 0,
          update: async () => tx.update(reservations).set({ roomTypeId: toRoomTypeId }).where(eq(reservations.roomTypeId, fromRoomTypeId)).returning({ id: reservations.id }),
        },
        {
          source: "reservation_history",
          count: 0,
          update: async () => tx.update(reservations).set({ originalRoomTypeId: toRoomTypeId }).where(eq(reservations.originalRoomTypeId, fromRoomTypeId)).returning({ id: reservations.id }),
        },
        {
          source: "group_room_blocks",
          count: 0,
          update: async () => tx.update(groupRoomBlocks).set({ roomTypeId: toRoomTypeId }).where(eq(groupRoomBlocks.roomTypeId, fromRoomTypeId)).returning({ id: groupRoomBlocks.id }),
        },
        {
          source: "packages",
          count: 0,
          update: async () => tx.update(packages).set({ roomTypeId: toRoomTypeId }).where(eq(packages.roomTypeId, fromRoomTypeId)).returning({ id: packages.id }),
        },
        {
          source: "package_room_prices",
          count: 0,
          update: async () => tx.update(packageRoomPrices).set({ roomTypeId: toRoomTypeId }).where(eq(packageRoomPrices.roomTypeId, fromRoomTypeId)).returning({ id: packageRoomPrices.id }),
        },
      ];

      for (const replacement of replacements) {
        const rows = await replacement.update();
        replacement.count = rows.length;
        if (replacement.count > 0) {
          updated.push({ source: replacement.source, count: replacement.count });
        }
      }
    }, { isolationLevel: "serializable" });

    return { fromRoomTypeId, toRoomTypeId, updated };
  }

  async deleteRoomType(id: string): Promise<{ deleted: boolean; references: RoomTypeReference[] }> {
    return db.transaction(async (tx) => {
      const [roomType] = await tx
        .select({ id: roomTypes.id })
        .from(roomTypes)
        .where(eq(roomTypes.id, id))
        .for("update");
      if (!roomType) return { deleted: false, references: [] };

      const references = await this.getRoomTypeReferencesWith(tx, id);
      if (references.length > 0) return { deleted: false, references };

      const result = await tx.delete(roomTypes).where(eq(roomTypes.id, id));
      return { deleted: (result.rowCount ?? 0) > 0, references: [] };
    });
  }

  async getRatePlans(): Promise<RatePlanWithRoomType[]> {
    const plans = await db.select().from(ratePlans);
    const types = await db.select().from(roomTypes);
    const typesMap = new Map(types.map(t => [t.id, t]));
    return plans.map(p => ({ ...p, roomType: typesMap.get(p.roomTypeId)! }));
  }

  async getRatePlan(id: string): Promise<RatePlanWithRoomType | undefined> {
    const [plan] = await db.select().from(ratePlans).where(eq(ratePlans.id, id));
    if (!plan) return undefined;
    const [rt] = await db.select().from(roomTypes).where(eq(roomTypes.id, plan.roomTypeId));
    return { ...plan, roomType: rt };
  }

  async getRatePlansByRoomType(roomTypeId: string): Promise<RatePlan[]> {
    return db.select().from(ratePlans).where(eq(ratePlans.roomTypeId, roomTypeId));
  }

  async createRatePlan(ratePlan: InsertRatePlan): Promise<RatePlan> {
    const [created] = await db.insert(ratePlans).values(ratePlan as any).returning();
    return created;
  }

  async updateRatePlan(id: string, ratePlan: Partial<InsertRatePlan>): Promise<RatePlan | undefined> {
    const [updated] = await db.update(ratePlans).set(ratePlan as any).where(eq(ratePlans.id, id)).returning();
    return updated;
  }

  async deleteRatePlan(id: string): Promise<boolean> {
    const result = await db.delete(ratePlans).where(eq(ratePlans.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getRooms(): Promise<RoomWithType[]> {
    const allRooms = await db.select().from(rooms);
    const types = await db.select().from(roomTypes);
    const typesMap = new Map(types.map(t => [t.id, t]));
    return allRooms
      .filter(r => typesMap.has(r.roomTypeId))
      .map(r => ({ ...r, roomType: typesMap.get(r.roomTypeId)! }));
  }

  async getRoomsActive(): Promise<RoomWithType[]> {
    const allRooms = await this.getRooms();
    return allRooms.filter(r => r.isActive !== false);
  }

  async getRoom(id: string): Promise<RoomWithType | undefined> {
    const [room] = await db.select().from(rooms).where(eq(rooms.id, id));
    if (!room) return undefined;
    const [rt] = await db.select().from(roomTypes).where(eq(roomTypes.id, room.roomTypeId));
    return { ...room, roomType: rt };
  }

  async getRoomByNumber(roomNumber: string): Promise<Room | undefined> {
    const [room] = await db.select().from(rooms).where(eq(rooms.roomNumber, roomNumber));
    return room;
  }

  async createRoom(room: InsertRoom): Promise<Room> {
    const [created] = await db.insert(rooms).values({...room,bedConfigRevision:0,housekeepingServiceDate:room.status==="limpia_ocupada"?getArgentinaToday():null} as any).returning();
    return created;
  }

  async updateRoom(id: string, room: Partial<InsertRoom>): Promise<Room | undefined> {
    const safeUpdates: Record<string, any> = {};
    for (const [key, val] of Object.entries(room)) {
      if (key !== "bedConfigRevision" && key !== "housekeepingServiceDate" && val !== undefined) safeUpdates[key] = val;
    }
    if (safeUpdates.status) safeUpdates.housekeepingServiceDate = safeUpdates.status === "limpia_ocupada" ? getArgentinaToday() : null;
    if (Object.prototype.hasOwnProperty.call(safeUpdates,"bedConfig")) {
      safeUpdates.bedConfigRevision=sql`CASE WHEN ${rooms.bedConfig} IS DISTINCT FROM ${safeUpdates.bedConfig} THEN ${rooms.bedConfigRevision}+1 ELSE ${rooms.bedConfigRevision} END`;
    }
    if (Object.keys(safeUpdates).length === 0) {
      const [existing] = await db.select().from(rooms).where(eq(rooms.id, id));
      return existing;
    }
    const [updated] = await db.update(rooms).set(safeUpdates as any).where(eq(rooms.id, id)).returning();
    return updated;
  }

  async deleteRoom(id: string): Promise<boolean> {
    const result = await db.delete(rooms).where(eq(rooms.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getCompanies(): Promise<Company[]> {
    return db.select().from(companies).orderBy(asc(companies.razonSocial));
  }

  async getCompany(id: string): Promise<Company | undefined> {
    const [company] = await db.select().from(companies).where(eq(companies.id, id));
    return company;
  }

  async searchCompanies(query: string): Promise<Company[]> {
    return db.select().from(companies).where(
      or(
        ilike(companies.razonSocial, `%${query}%`),
        ilike(companies.nombreFantasia, `%${query}%`),
        ilike(companies.cuilCuit, `%${query}%`)
      )
    );
  }

  async createCompany(company: InsertCompany): Promise<Company> {
    const [created] = await db.insert(companies).values(company as any).returning();
    return created;
  }

  async updateCompany(id: string, company: Partial<InsertCompany>): Promise<Company | undefined> {
    const safeData: Record<string, any> = {};
    for (const [key, value] of Object.entries(company)) {
      if (["id", "createdAt"].includes(key) || value === undefined) continue;
      safeData[key] = value;
    }
    if (Object.keys(safeData).length === 0) return undefined;
    const [updated] = await db.update(companies).set(safeData).where(eq(companies.id, id)).returning();
    return updated;
  }

  async deleteCompany(id: string): Promise<boolean> {
    const result = await db.delete(companies).where(eq(companies.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getAgencies(): Promise<Agency[]> {
    return db.select().from(agencies).orderBy(asc(agencies.razonSocial));
  }

  async getAgency(id: string): Promise<Agency | undefined> {
    const [agency] = await db.select().from(agencies).where(eq(agencies.id, id));
    return agency;
  }

  async searchAgencies(query: string): Promise<Agency[]> {
    return db.select().from(agencies).where(
      or(
        ilike(agencies.razonSocial, `%${query}%`),
        ilike(agencies.nombreFantasia, `%${query}%`),
        ilike(agencies.cuilCuit, `%${query}%`)
      )
    );
  }

  async createAgency(agency: InsertAgency): Promise<Agency> {
    const [created] = await db.insert(agencies).values(agency as any).returning();
    return created;
  }

  async updateAgency(id: string, agency: Partial<InsertAgency>): Promise<Agency | undefined> {
    const safeData: Record<string, any> = {};
    for (const [key, value] of Object.entries(agency)) {
      if (["id", "createdAt"].includes(key) || value === undefined) continue;
      safeData[key] = value;
    }
    if (Object.keys(safeData).length === 0) return undefined;
    const [updated] = await db.update(agencies).set(safeData).where(eq(agencies.id, id)).returning();
    return updated;
  }

  async deleteAgency(id: string): Promise<boolean> {
    const result = await db.delete(agencies).where(eq(agencies.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  // Includes inactive records for existing reservation/account references.
  // New selections must use searchGuests() or filter with isSelectableGuest().
  async getGuests(): Promise<Guest[]> {
    return db.select().from(guests).where(visibleGuestCondition());
  }

  async getGuest(id: string): Promise<Guest | undefined> {
    const [guest] = await db.select().from(guests).where(eq(guests.id, id));
    return guest;
  }

  async searchGuests(query: string): Promise<Guest[]> {
    // Matched the whole query as one string against each field, so "Ojeda"
    // (found in lastName alone) worked but "Ojeda R" (lastName + first letter
    // of firstName, a natural way to disambiguate several same-surname guests)
    // matched nothing — no single field contains "Ojeda R". Split into words
    // and require each word to appear in some field of the row (still allowing
    // different words to match different fields), so "Ojeda R" needs "Ojeda"
    // in lastName/etc. AND "R" in firstName/etc., independent of word order.
    const words = query.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const wordConditions = words.map(word => or(
      ilike(guests.firstName, `%${word}%`),
      ilike(guests.lastName, `%${word}%`),
      ilike(guests.email, `%${word}%`),
      ilike(guests.documentNumber, `%${word}%`),
      ilike(guests.phone, `%${word}%`),
      ilike(guests.cuilCuit, `%${word}%`)
    ));
    return db.select().from(guests).where(
      and(
        visibleGuestCondition(),
        eq(guests.active, true),
        ...wordConditions
      )
    ).limit(20);
  }

  async createGuest(guest: InsertGuest): Promise<Guest> {
    const [created] = await db.insert(guests).values(guest as any).returning();
    return created;
  }

  async updateGuest(id: string, guest: Partial<InsertGuest>): Promise<Guest | undefined> {
    const [updated] = await db.update(guests).set(guest as any).where(eq(guests.id, id)).returning();
    return updated;
  }

  async deleteGuest(id: string): Promise<boolean> {
    const result = await db.delete(guests).where(eq(guests.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getBedTypes(): Promise<BedType[]> {
    return db.select().from(bedTypes);
  }

  async getBedType(id: string): Promise<BedType | undefined> {
    const [bt] = await db.select().from(bedTypes).where(eq(bedTypes.id, id));
    return bt;
  }

  async createBedType(bedType: InsertBedType): Promise<BedType> {
    const [created] = await db.insert(bedTypes).values(bedType as any).returning();
    return created;
  }

  async updateBedType(id: string, bedType: Partial<InsertBedType>): Promise<BedType | undefined> {
    const [updated] = await db.update(bedTypes).set(bedType as any).where(eq(bedTypes.id, id)).returning();
    return updated;
  }

  async deleteBedType(id: string): Promise<boolean> {
    const [existing] = await db.select().from(bedTypes).where(eq(bedTypes.id, id));
    if (!existing) return false;
    await db.update(bedTypes).set({ isActive: false }).where(eq(bedTypes.id, id));
    return true;
  }

  // Single reservation enrichment — uses Promise.all to parallelize all sub-queries
  private async enrichReservation(reservation: Reservation): Promise<ReservationWithDetails> {
    const [
      [guest],
      [room],
      chargesList,
      paymentsList,
      ratePlanResult,
      companyResult,
      agencyResult,
      groupLinkResult,
    ] = await Promise.all([
      db.select().from(guests).where(eq(guests.id, reservation.guestId)),
      db.select().from(rooms).where(eq(rooms.id, reservation.roomId)),
      db.select().from(charges).where(eq(charges.reservationId, reservation.id)),
      db.select().from(payments).where(eq(payments.reservationId, reservation.id)),
      reservation.ratePlanId ? db.select().from(ratePlans).where(eq(ratePlans.id, reservation.ratePlanId)) : Promise.resolve([]),
      reservation.companyId ? db.select().from(companies).where(eq(companies.id, reservation.companyId)) : Promise.resolve([]),
      reservation.agencyId ? db.select().from(agencies).where(eq(agencies.id, reservation.agencyId)) : Promise.resolve([]),
      db.select().from(groupReservationLinks).where(eq(groupReservationLinks.reservationId, reservation.id)),
    ]);
    const [roomType] = room ? await db.select().from(roomTypes).where(eq(roomTypes.id, room.roomTypeId)) : [undefined];
    const groupLink = groupLinkResult[0];
    const [groupRow] = groupLink ? await db.select({ id: groups.id, name: groups.name, groupCode: groups.groupCode, notes: groups.notes, masterFolioConfig: groups.masterFolioConfig }).from(groups).where(eq(groups.id, groupLink.groupId)) : [undefined];
    return {
      ...reservation,
      guest: guest!,
      company: companyResult[0],
      agency: agencyResult[0],
      room: room ? { ...room, roomType } : undefined as any,
      ratePlan: ratePlanResult[0],
      charges: chargesList,
      payments: paymentsList,
      groupId: groupRow?.id,
      groupName: groupRow?.name,
      groupCode: groupRow?.groupCode,
      groupNotes: groupRow?.notes,
      groupMasterFolioConfig: groupRow ? groupRow.masterFolioConfig || "accommodation" : undefined,
    } as any;
  }

  // Bulk enrichment — loads all related data in 8 parallel queries for the entire list (no N+1)
  private async enrichReservations(reservationList: Reservation[]): Promise<ReservationWithDetails[]> {
    if (reservationList.length === 0) return [];

    const reservationIds = reservationList.map(r => r.id);
    const guestIds = [...new Set(reservationList.map(r => r.guestId).filter(Boolean))] as string[];
    const roomIds = [...new Set(reservationList.map(r => r.roomId).filter(Boolean))] as string[];
    const ratePlanIds = [...new Set(reservationList.map(r => r.ratePlanId).filter(Boolean))] as string[];
    const companyIds = [...new Set(reservationList.map(r => r.companyId).filter(Boolean))] as string[];
    const agencyIds = [...new Set(reservationList.map(r => r.agencyId).filter(Boolean))] as string[];

    const [guestList, roomList, allRoomTypes, ratePlanList, chargesList, paymentsList, companyList, agencyList, groupLinkList] = await Promise.all([
      guestIds.length ? db.select().from(guests).where(inArray(guests.id, guestIds)) : Promise.resolve([]),
      roomIds.length ? db.select().from(rooms).where(inArray(rooms.id, roomIds)) : Promise.resolve([]),
      db.select().from(roomTypes),
      ratePlanIds.length ? db.select().from(ratePlans).where(inArray(ratePlans.id, ratePlanIds)) : Promise.resolve([]),
      db.select().from(charges).where(inArray(charges.reservationId, reservationIds)),
      db.select().from(payments).where(inArray(payments.reservationId, reservationIds)),
      companyIds.length ? db.select().from(companies).where(inArray(companies.id, companyIds)) : Promise.resolve([]),
      agencyIds.length ? db.select().from(agencies).where(inArray(agencies.id, agencyIds)) : Promise.resolve([]),
      db.select().from(groupReservationLinks).where(inArray(groupReservationLinks.reservationId, reservationIds)),
    ]);

    // Build group map: reservationId → {groupId, groupName, groupCode}
    const groupLinkMap = new Map<string, string>((groupLinkList as any[]).map((l: any) => [l.reservationId, l.groupId]));
    const groupIds = [...new Set((groupLinkList as any[]).map((l: any) => l.groupId))];
    const groupList = groupIds.length ? await db.select({ id: groups.id, name: groups.name, groupCode: groups.groupCode, notes: groups.notes, masterFolioConfig: groups.masterFolioConfig }).from(groups).where(inArray(groups.id, groupIds)) : [];
    const groupMap = new Map(groupList.map((g: any) => [g.id, g]));

    const guestMap = new Map(guestList.map((g: any) => [g.id, g]));
    const roomMap = new Map(roomList.map((r: any) => [r.id, r]));
    const roomTypeMap = new Map(allRoomTypes.map((t: any) => [t.id, t]));
    const ratePlanMap = new Map(ratePlanList.map((p: any) => [p.id, p]));
    const chargesMap = new Map<string, any[]>();
    for (const c of chargesList as any[]) {
      if (!chargesMap.has(c.reservationId)) chargesMap.set(c.reservationId, []);
      chargesMap.get(c.reservationId)!.push(c);
    }
    const paymentsMap = new Map<string, any[]>();
    for (const p of paymentsList as any[]) {
      if (!paymentsMap.has(p.reservationId)) paymentsMap.set(p.reservationId, []);
      paymentsMap.get(p.reservationId)!.push(p);
    }
    const companyMap = new Map(companyList.map((c: any) => [c.id, c]));
    const agencyMap = new Map(agencyList.map((a: any) => [a.id, a]));

    return reservationList.map(reservation => {
      const room: any = roomMap.get(reservation.roomId);
      const roomType = room ? roomTypeMap.get(room.roomTypeId) : undefined;
      const groupId = groupLinkMap.get(reservation.id);
      const group: any = groupId ? groupMap.get(groupId) : undefined;
      return {
        ...reservation,
        guest: guestMap.get(reservation.guestId) as any,
        company: reservation.companyId ? companyMap.get(reservation.companyId) : undefined,
        agency: reservation.agencyId ? agencyMap.get(reservation.agencyId) : undefined,
        room: room ? { ...room, roomType } : undefined as any,
        ratePlan: reservation.ratePlanId ? ratePlanMap.get(reservation.ratePlanId) : undefined,
        charges: chargesMap.get(reservation.id) || [],
        payments: paymentsMap.get(reservation.id) || [],
        groupId: group?.id,
        groupName: group?.name,
        groupCode: group?.groupCode,
        groupNotes: group?.notes,
        groupMasterFolioConfig: group ? group.masterFolioConfig || "accommodation" : undefined,
      };
    });
  }

  async getReservations(options?: {
    /** Exact holder identity for guest history; does not infer identity from names. */
    guestId?: string;
    dateFrom?: string;
    dateTo?: string;
    dateMode?: string;
    dateField?: string;
    /** Filter to only these statuses at DB level */
    statuses?: string[];
    /** Server-side text search: guest name, room number, or reservation ID — applied via SQL JOIN + ILIKE */
    search?: string;
    /** SQL-level LIMIT applied before enrichment (default: unlimited) */
    limit?: number;
  }): Promise<ReservationWithDetails[]> {
    const conditions = [];
    if (options?.guestId) conditions.push(eq(reservations.guestId, options.guestId));

    if (options?.dateMode === "all") {
      // no date filter
    } else if (options?.dateField === "createdAt" && (options?.dateFrom || options?.dateTo)) {
      if (options.dateFrom) {
        conditions.push(sql`DATE(${reservations.createdAt}) >= ${options.dateFrom}`);
      }
      if (options.dateTo) {
        conditions.push(sql`DATE(${reservations.createdAt}) <= ${options.dateTo}`);
      }
    } else if (options?.dateFrom || options?.dateTo) {
      if (options.dateFrom) {
        conditions.push(gte(reservations.checkInDate, options.dateFrom));
      }
      if (options.dateTo) {
        conditions.push(lte(reservations.checkInDate, options.dateTo));
      }
    } else {
      const today = getArgentinaToday();
      conditions.push(
        or(
          inArray(reservations.status, ["pending", "confirmed", "checked_in"]),
          and(
            gte(reservations.checkInDate, today),
            ne(reservations.status, "cancelled")
          )
        )
      );
    }

    // Status filter at DB level
    if (options?.statuses && options.statuses.length > 0) {
      conditions.push(inArray(reservations.status, options.statuses as ReservationStatus[]));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const limitVal = options?.limit && options.limit > 0 ? options.limit : undefined;

    let rawRows: any[];

    if (options?.search && options.search.trim()) {
      // Push search into SQL via LEFT JOIN on guests + rooms, with ILIKE conditions.
      // Use getTableColumns(reservations) so the result set contains only reservation
      // columns, keeping the shape compatible with enrichReservations.
      const q = `%${options.search.trim()}%`;
      const searchCondition = or(
        sql`CAST(${reservations.id} AS TEXT) ILIKE ${q}`,
        sql`CONCAT(COALESCE(${guests.firstName}, ''), ' ', COALESCE(${guests.lastName}, '')) ILIKE ${q}`,
        ilike(rooms.roomNumber, q)
      );
      const combinedWhere = whereClause ? and(whereClause, searchCondition) : searchCondition;

      const joinQuery = db
        .select(getTableColumns(reservations))
        .from(reservations)
        .leftJoin(guests, eq(reservations.guestId, guests.id))
        .leftJoin(rooms, eq(reservations.roomId, rooms.id))
        .where(combinedWhere)
        .orderBy(desc(reservations.checkInDate));

      rawRows = limitVal ? await joinQuery.limit(limitVal) : await joinQuery;
    } else {
      // No text search: simple query with optional LIMIT.
      const simpleQuery = db
        .select()
        .from(reservations)
        .where(whereClause)
        .orderBy(asc(reservations.checkInDate));

      rawRows = limitVal ? await (simpleQuery as any).limit(limitVal) : await simpleQuery;
    }

    return this.enrichReservations(rawRows);
  }

  async getReservation(id: string): Promise<ReservationWithDetails | undefined> {
    const [res] = await db.select().from(reservations).where(eq(reservations.id, id));
    if (!res) return undefined;
    return this.enrichReservation(res);
  }

  async getReservationByCode(code: string): Promise<ReservationWithDetails | undefined> {
    const [res] = await db.select().from(reservations).where(eq(reservations.reservationCode, code));
    if (!res) return undefined;
    return this.enrichReservation(res);
  }

  async getRecentReservations(limit: number): Promise<ReservationWithDetails[]> {
    const allRes = await db.select().from(reservations).orderBy(desc(reservations.createdAt)).limit(limit);
    return this.enrichReservations(allRes);
  }

  async getReservationsForCheckIn(): Promise<ReservationWithDetails[]> {
    const todayStr = getArgentinaToday();
    const allRes = await db.select().from(reservations).where(
      and(
        inArray(reservations.status, ["confirmed", "pending", "tentative", "web_checkin"] as any),
        eq(reservations.checkInDate, todayStr)
      )
    );
    return this.enrichReservations(allRes);
  }

  async getReservationsForCheckOut(): Promise<ReservationWithDetails[]> {
    // A scheduled departure is a checkout only after actual check-in.
    // Keep future departures available to callers that offer early checkout.
    const allRes = await db.select().from(reservations).where(eq(reservations.status, "checked_in"));
    return this.enrichReservations(allRes);
  }

  async getReservationsForNoShow(): Promise<ReservationWithDetails[]> {
    const today = getArgentinaToday();
    const allRes = await db.select().from(reservations).where(and(
      inArray(reservations.status, ["confirmed", "pending", "tentative", "web_checkin"]),
      lt(reservations.checkInDate, today),
    )).orderBy(asc(reservations.checkInDate), asc(reservations.id));
    // Use the same canonical guest, room, rate and group fields as other lists.
    // This is a pending-work view: reading it never closes or reprices a stay.
    return this.enrichReservations(allRes);
  }

  async getCheckInsByDate(date: string): Promise<ReservationWithDetails[]> {
    const allRes = await db.select().from(reservations).where(
      and(eq(reservations.checkInDate, date), eq(reservations.status, "checked_in"))
    );
    return this.enrichReservations(allRes);
  }

  async getReservationsByGuest(guestId: string): Promise<ReservationWithDetails[]> {
    const allRes = await db.select().from(reservations).where(eq(reservations.guestId, guestId));
    return this.enrichReservations(allRes);
  }

  async createReservation(reservation: InsertReservation, beforeCommit?: (created: Reservation) => Promise<void>): Promise<Reservation> {
    return this.withInventoryMutationLock(() => withDatabaseTransaction(async () => {
      const insertData = { ...(reservation as any) };
      delete insertData.housekeepingPreparation;
      delete insertData.housekeepingBedPreparation;
      delete insertData.roomHistory;
      const contextGroupId = insertData._inventoryContextGroupId as string | undefined;
      const overrideSoft = insertData._inventoryOverrideTentativeGroupWarning === true;
      delete insertData._inventoryContextGroupId;
      delete insertData._inventoryOverrideTentativeGroupWarning;
      if (insertData.roomId && insertData.checkInDate && insertData.checkOutDate) {
        const hasPhysicalConflict = await this.checkOverbooking(
          insertData.roomId,
          insertData.checkInDate,
          insertData.checkOutDate,
        );
        if (hasPhysicalConflict) {
          throw Object.assign(new Error("La habitación ya tiene una reserva en esas fechas."), {
            statusCode: 409,
            response: { error: "La habitación ya tiene una reserva en esas fechas.", code: "PHYSICAL_ROOM_OVERLAP", canOverride: false },
          });
        }
      }
      if (insertData.roomTypeId && insertData.checkInDate && insertData.checkOutDate &&
          !["cancelled", "checked_out", "no_show"].includes(insertData.status)) {
        const chosenRoom = insertData.roomId ? await this.getRoom(insertData.roomId) : null;
        const inventoryConflict = await this.evaluateReservationInventory({
          hasSpecificRoom: !!chosenRoom && chosenRoom.roomTypeId === insertData.roomTypeId && isOperationalInventoryRoom(chosenRoom) && !["maintenance", "oos"].includes(chosenRoom.status),
          override: overrideSoft,
          roomTypeId: insertData.roomTypeId,
          checkInDate: insertData.checkInDate,
          checkOutDate: insertData.checkOutDate,
          contextGroupId,
        });
        if (inventoryConflict && !(inventoryConflict.code === "GROUP_BLOCK_WARNING" && overrideSoft)) {
          const message = inventoryConflict.unassignedConfirmedGroupUnits
            ? `Hay ${inventoryConflict.unassignedConfirmedGroupUnits} habitación(es) comprometidas para grupos confirmados pendientes de asignar el ${inventoryConflict.date}. El movimiento excede el inventario operativo.`
            : "La demanda de habitaciones excede el inventario disponible.";
          throw Object.assign(new Error(message), {
            statusCode: 409,
            response: { error: message, code: inventoryConflict.code, warning: inventoryConflict, canOverride: inventoryConflict.code === "GROUP_BLOCK_WARNING" },
          });
        }
      }
    // El voucher se aplica ANTES de insertar la reserva (usando un id
    // generado acá, no el default de la columna) para que una reserva nunca
    // quede creada con un descuento que en realidad no se pudo reservar
    // (voucher ya usado, vencido, etc.) — si applyGiftVoucher falla, no se
    // crea nada.
    const id = randomUUID();
    await initializeNightlyPricing(insertData);
    const voucherId = insertData.voucherId as string | null | undefined;
    if (voucherId) {
      const amount = parseFloat((reservation as any).voucherAppliedAmount || "0");
      if (amount > 0) {
        await this.applyGiftVoucher(voucherId, "reservation", id, amount, insertData.lastModifiedBy || "sistema");
      }
    }
    const [created] = await db.insert(reservations).values({ ...insertData, id } as any).returning();
    await db.insert(auditLogs).values({ userId: created.lastModifiedBy || null, userName: created.lastModifiedBy || "Sistema",
      action: "create", module: "reservations", entityType: "reservation", entityId: created.id,
      description: `Reserva creada: ${created.reservationCode}`, details: JSON.stringify({ after: created }), timestamp: new Date() });
    const earlyPlan = await planEarlyCheckinCharge(created, insertData);
    if (earlyPlan) await recordEarlyCheckinCharge(earlyPlan, getArgentinaToday(), {
      createCharge: charge => this.createCharge(charge),
      addFolioCharge: (amount, description, sourceType, sourceId, actor) => this.addFolioCharge('reservation', created.id, amount, description, sourceType, sourceId, actor),
    });
    await beforeCommit?.(created);
    return created;
    }));
  }

  async evaluateReservationInventory(input: {
    roomTypeId: string;
    checkInDate: string;
    checkOutDate: string;
    excludeReservationId?: string;
    contextGroupId?: string;
    hasSpecificRoom?: boolean;
    operationalInventoryByDate?: Record<string, number>;
    override?: boolean;
  }): Promise<GroupInventoryConflict | null> {
    const [roomRows, groupRows, blockRows, linkRows, reservationRows] = await Promise.all([
      db.select({ id: rooms.id, roomTypeId: rooms.roomTypeId, roomNumber: rooms.roomNumber, isActive: rooms.isActive, isVirtual: rooms.isVirtual, status: rooms.status }).from(rooms),
      db.select({ id: groups.id, name: groups.name, status: groups.status, checkInDate: groups.checkInDate, checkOutDate: groups.checkOutDate }).from(groups),
      db.select().from(groupRoomBlocks).where(eq(groupRoomBlocks.roomTypeId, input.roomTypeId)),
      db.select().from(groupReservationLinks),
      db.select({
        id: reservations.id, roomId: reservations.roomId, roomTypeId: reservations.roomTypeId, roomHistory:reservations.roomHistory,
        checkInDate: reservations.checkInDate, checkOutDate: reservations.checkOutDate,
        status: reservations.status, checkedOutAt:reservations.checkedOutAt,
      }).from(reservations).where(and(
        lt(reservations.checkInDate, input.checkOutDate),
        gt(reservations.checkOutDate, input.checkInDate),
      )),
    ]);
    const physicalTypes=new Map(roomRows.map(room=>[room.id,room.roomTypeId]));
    const linkByReservation = new Map(linkRows.map(link => [link.reservationId, link.groupId]));
    // Departures before the requested night still fulfill their group's block.
    // Fetch only assignments belonging to overlapping active groups, not the
    // entire history of this category. The shared policy verifies block dates.
    const groupById=new Map(groupRows.map(group=>[group.id,group]));
    const relevantGroups=new Set(blockRows.filter(block=>{
      const group=groupById.get(block.groupId);
      return group&&['confirmed','inhouse','tentative','blocked'].includes(group.status)
        &&(block.blockCheckInDate||group.checkInDate)<input.checkOutDate
        &&(block.blockCheckOutDate||group.checkOutDate)>input.checkInDate;
    }).map(block=>block.groupId));
    const departedIds=linkRows.filter(link=>relevantGroups.has(link.groupId)).map(link=>link.reservationId);
    const departed=departedIds.length?await db.select({id:reservations.id,roomId:reservations.roomId,roomTypeId:reservations.roomTypeId,checkInDate:reservations.checkInDate,checkOutDate:reservations.checkOutDate,status:reservations.status,checkedOutAt:reservations.checkedOutAt}).from(reservations).where(and(inArray(reservations.id,departedIds),eq(reservations.roomTypeId,input.roomTypeId),eq(reservations.status,'checked_out'))):[];
    const inventoryReservations=[...new Map([...reservationRows,...departed].map(row=>[row.id,row])).values()];
    return evaluateGroupInventory({
      roomTypeId: input.roomTypeId,
      operationalInventoryByDate: input.operationalInventoryByDate,
      checkIn: input.checkInDate,
      checkOut: input.checkOutDate,
      operationalInventory: roomRows.filter(room => room.roomTypeId===input.roomTypeId && isOperationalInventoryRoom(room) && room.status !== "maintenance" && room.status !== "oos").length,
      groups: groupRows,
      blocks: blockRows,
      reservations: inventoryReservations.flatMap(row => roomAssignments(row).map(span=>({ ...row, roomId:span.roomId,physicalRoomTypeId:physicalTypes.get(span.roomId)||span.roomTypeId,checkInDate:span.from,checkOutDate:span.to,groupId:linkByReservation.get(row.id)??null }))),
      excludeReservationId: input.excludeReservationId,
      contextGroupId: input.contextGroupId,
      hasSpecificRoom: input.hasSpecificRoom,
      override: input.override,
    });
  }

  async validateGroupInventory(groupId: string, proposedStatus?: string, blockOverride?: { id?: string; roomTypeId?: string; quantity?: number; blockCheckInDate?: string | null; blockCheckOutDate?: string | null }, proposedDates?: { checkInDate?: string; checkOutDate?: string }): Promise<GroupInventoryConflict | null> {
    const [group] = await db.select().from(groups).where(eq(groups.id, groupId));
    if (!group) return null;
    const [allGroups, blocks] = await Promise.all([
      db.select({ id: groups.id, name: groups.name, status: groups.status, checkInDate: groups.checkInDate, checkOutDate: groups.checkOutDate }).from(groups),
      db.select().from(groupRoomBlocks),
    ]);
    const effectiveBlocks = blockOverride?.id
      ? blocks.map(block => block.id === blockOverride.id ? { ...block, ...blockOverride } : block)
      : blocks;
    const allLinks = await db.select().from(groupReservationLinks);
    const relevantReservationIds = new Set(allLinks.map(link => link.reservationId));
    const linkedReservations = relevantReservationIds.size
      ? await db.select({ id: reservations.id, roomId:reservations.roomId, roomHistory:reservations.roomHistory, roomTypeId: reservations.roomTypeId, checkInDate: reservations.checkInDate, checkOutDate: reservations.checkOutDate, status: reservations.status, checkedOutAt:reservations.checkedOutAt }).from(reservations).where(inArray(reservations.id, [...relevantReservationIds]))
      : [];
    const groupRows = allGroups.map(row => row.id === groupId ? {
      ...row,
      status: proposedStatus || row.status,
      checkInDate: proposedDates?.checkInDate || row.checkInDate,
      checkOutDate: proposedDates?.checkOutDate || row.checkOutDate,
    } : row);
    const targetBlocks = effectiveBlocks.filter(block => block.groupId === groupId);
    const roomTypeIds = [...new Set(targetBlocks.map(block => block.roomTypeId))];
    const linksByReservation = new Map(allLinks.map(link => [link.reservationId, link.groupId]));
    for (const roomTypeId of roomTypeIds) {
      const inventory = await this.evaluateGroupInventoryForType({
        roomTypeId, groupRows, effectiveBlocks, linkedReservations, linksByReservation, groupId,
      });
      if (inventory) return inventory;
    }
    return null;
  }

  private async evaluateGroupInventoryForType(input: any): Promise<GroupInventoryConflict | null> {
    const [inventoryRooms, [roomType]] = await Promise.all([
      db.select({ id:rooms.id, roomTypeId: rooms.roomTypeId, roomNumber: rooms.roomNumber, isActive: rooms.isActive, isVirtual: rooms.isVirtual, status: rooms.status }).from(rooms),
      db.select({ id: roomTypes.id, name: roomTypes.name }).from(roomTypes).where(eq(roomTypes.id, input.roomTypeId)).limit(1),
    ]);
    const conflict = evaluateGroupInventory({
      roomTypeId: input.roomTypeId,
      checkIn: input.groupRows.find((group: any) => group.id === input.groupId).checkInDate,
      checkOut: input.groupRows.find((group: any) => group.id === input.groupId).checkOutDate,
      operationalInventory: inventoryRooms.filter((room: any) => room.roomTypeId===input.roomTypeId && isOperationalInventoryRoom(room) && room.status !== "maintenance" && room.status !== "oos").length,
      groups: input.groupRows,
      blocks: input.effectiveBlocks,
      reservations: input.linkedReservations.flatMap((row:any)=>roomAssignments(row).map(span=>({...row,roomId:span.roomId,physicalRoomTypeId:inventoryRooms.find(room=>room.id===span.roomId)?.roomTypeId||span.roomTypeId,checkInDate:span.from,checkOutDate:span.to,groupId:input.linksByReservation.get(row.id)}))),
      contextGroupId: input.groupId,
      candidateUnits: 0,
    });
    return conflict ? { ...conflict, roomTypeName: roomType?.name || input.roomTypeId } : null;
  }

  async updateReservation(id: string, reservation: Partial<InsertReservation>): Promise<Reservation | undefined> {
    if (mayChangePricing(reservation)) {
      return withReservationFinancialLock(id, () => this.updateReservationPricingLocked(id, reservation));
    }
    return this.updateReservationPricingLocked(id, reservation);
  }

  private async updateReservationPricingLocked(id: string, reservation: Partial<InsertReservation>): Promise<Reservation | undefined> {
    return this.withInventoryMutationLock(() => withDatabaseTransaction(async () => {
      if (reservation.status === 'checked_in' || ["earlyCheckIn","earlyCheckInTime","earlyCheckInCharge","lateCheckOut","lateCheckOutTime","lateCheckOutCharge"].some(key => (reservation as any)[key] !== undefined)) await lockGroupAssignmentFinancialWriter(id);
      await db.execute(sql`SELECT id FROM reservations WHERE id=${id} FOR UPDATE`);
      const existing = await this.getReservation(id);
      if (!existing) return undefined;
      if (existing.status === 'cancelled' && reservation.status && reservation.status !== 'cancelled') {
        const released = await db.execute(sql`SELECT replacement_id FROM group_assignment_releases WHERE reservation_id=${id}`);
        if (released.rows.length) throw Object.assign(new Error('Esta asignación ya fue liberada y tiene un cupo de reemplazo en el grupo. Asigná el pasajero en ese cupo; el historial cancelado se conserva.'), { statusCode: 409 });
        await assertGroupRestoreReviewed(id);
      }
      await guardGroupGuestReplacement(existing, reservation.guestId);
      delete (reservation as any).roomHistory;
      if (reservation.status === 'checked_in' && existing.status !== 'checked_in' && existing.earlyCheckIn && reservation.earlyCheckInCharge === undefined) {
        reservation = { ...reservation, earlyCheckInCharge: existing.earlyCheckInCharge };
      }
      const earlyPlan = await planEarlyCheckinCharge(existing, reservation);
      const latePlan = await planLateCheckoutExtension(existing, reservation);
      await guardPricingUpdate(existing, reservation, !!latePlan, !!earlyPlan);
      if(existing.roomHistory?.length && reservation.checkInDate && reservation.checkInDate!==existing.checkInDate)
        throw Object.assign(new Error("La estadía tiene cambios de habitación. No se puede alterar su ingreso histórico."),{statusCode:409});
      if(existing.roomHistory?.length && reservation.checkOutDate && reservation.checkOutDate<=existing.roomHistory.at(-1)!.to)
        throw Object.assign(new Error("La salida no puede borrar un tramo de habitación ya realizado."),{statusCode:409});
      if(reservation.roomId && reservation.roomId!==existing.roomId){
        if(existing.status==='checked_in' && existing.checkInDate<=getArgentinaToday() && existing.checkOutDate>getArgentinaToday()) {
          const origin=await this.getRoom(existing.roomId);
          reservation={...reservation,roomHistory:historyAfterMove(existing,getArgentinaToday(),origin?.roomTypeId||existing.roomTypeId)};
        } else if(existing.roomHistory?.length) throw Object.assign(new Error("Usá Reubicar para conservar el historial de habitaciones."),{statusCode:409});
      }
      if (reservation.guestId && reservation.guestId !== existing.guestId) {
        reservation = { ...reservation, stayDetails: null };
        await db.delete(reservationCompanions).where(and(eq(reservationCompanions.reservationId, id), isNotNull(reservationCompanions.profileMemberId)));
      }
      const preparationAck=(reservation as any)._housekeepingPreparationAck;
      const warning=preparationMoveWarning(existing.housekeepingPreparation??null,existing.roomId,(reservation as any).roomId,preparationAck);
      if(warning)throw Object.assign(new Error(warning.error),{statusCode:409,response:warning});
      if((reservation as any).roomId && (reservation as any).roomId!==existing.roomId && existing.housekeepingPreparation){
        const actor=(reservation as any)._housekeepingPreparationActor||'Sistema';
        reservation={...reservation,housekeepingPreparation:{...existing.housekeepingPreparation,state:'review',roomId:(reservation as any).roomId,previousRoomId:existing.roomId,movedAt:new Date().toISOString(),movedBy:actor}};
        await db.execute(sql`INSERT INTO reservation_changelog(reservation_id,operador,tipo,descripcion)VALUES(${id},${actor},'housekeeping',${`Cambio de habitación con preparación especial: revisar en destino. ${existing.housekeepingPreparation.note}`})`);
      }
      const finalRoomId = (reservation as any).roomId || existing.roomId;
      const finalRoomTypeId = (reservation as any).roomTypeId || existing.roomTypeId;
      const finalCheckIn = (reservation as any).checkInDate || existing.checkInDate;
      const finalCheckOut = (reservation as any).checkOutDate || existing.checkOutDate;
      const finalStatus = (reservation as any).status || existing.status;
      const contextGroupId = (reservation as any)._inventoryContextGroupId as string | undefined;
      const overrideSoft = (reservation as any)._inventoryOverrideTentativeGroupWarning === true;
      const safeReservation = { ...(reservation as any) };
      delete safeReservation._housekeepingPreparationAck;
      delete safeReservation._housekeepingPreparationActor;
      delete safeReservation._inventoryContextGroupId;
      delete safeReservation._inventoryOverrideTentativeGroupWarning;
      const inventoryRelevant = ["roomId", "roomTypeId", "checkInDate", "checkOutDate", "status"]
        .some(key => Object.prototype.hasOwnProperty.call(safeReservation, key));
      // Departure releases occupancy; it does not require availability through the contracted departure.
      if (inventoryRelevant && finalStatus !== "checked_out" && finalRoomId && finalCheckIn && finalCheckOut) {
        const physicalFrom = (reservation as any).roomHistory?.at(-1)?.to || existing.roomHistory?.at(-1)?.to || finalCheckIn;
        const physicalConflict = await this.checkOverbooking(finalRoomId, physicalFrom, finalCheckOut, id);
        if (physicalConflict) {
          throw Object.assign(new Error("La habitación ya tiene una reserva en esas fechas."), {
            statusCode: 409,
            response: { error: "La habitación ya tiene una reserva en esas fechas.", code: "PHYSICAL_ROOM_OVERLAP", canOverride: false },
          });
        }
      }
      // Confirmed/pending/checked-in stays already consume the same inventory.
      // A status-only check-in must not request that capacity a second time.
      const inactiveStatuses = ["cancelled", "checked_out", "no_show"];
      const changesInventoryDemand = finalRoomId !== existing.roomId || finalRoomTypeId !== existing.roomTypeId ||
        finalCheckIn !== existing.checkInDate || finalCheckOut !== existing.checkOutDate ||
        inactiveStatuses.includes(existing.status);
      if (inventoryRelevant && changesInventoryDemand && finalRoomTypeId && finalCheckIn && finalCheckOut &&
          !inactiveStatuses.includes(finalStatus)) {
        const chosenRoom = finalRoomId ? await this.getRoom(finalRoomId) : null;
        const inventoryConflict = await this.evaluateReservationInventory({
          hasSpecificRoom: !!chosenRoom && chosenRoom.roomTypeId === finalRoomTypeId && isOperationalInventoryRoom(chosenRoom) && !["maintenance", "oos"].includes(chosenRoom.status),
          override: overrideSoft,
          roomTypeId: finalRoomTypeId,
          checkInDate: finalCheckIn,
          checkOutDate: finalCheckOut,
          excludeReservationId: id,
          contextGroupId,
        });
        if (inventoryConflict && !(inventoryConflict.code === "GROUP_BLOCK_WARNING" && overrideSoft)) {
          const message = inventoryConflict.unassignedConfirmedGroupUnits
            ? `Hay ${inventoryConflict.unassignedConfirmedGroupUnits} habitación(es) comprometidas para grupos confirmados pendientes de asignar el ${inventoryConflict.date}. El movimiento excede el inventario operativo.`
            : "La demanda de habitaciones excede el inventario disponible.";
          throw Object.assign(new Error(message), {
            statusCode: 409,
            response: { error: message, code: inventoryConflict.code, warning: inventoryConflict, canOverride: inventoryConflict.code === "GROUP_BLOCK_WARNING" },
          });
        }
      }
      const updated = await this.updateReservationUnlocked(id, safeReservation);
      if(updated && updated.nights!==existing.nights && !['checked_out','cancelled','no_show'].includes(updated.status)) {
        await applyRecurringRoomCharges(id,Number(updated.nights),{id:reservation.lastModifiedBy||'Sistema',name:(await this.getSystemUser(reservation.lastModifiedBy||''))?.fullName||'Sistema'});
      }
      if (updated && latePlan) await recordLateCheckoutExtension(latePlan, getArgentinaToday(), {
        createCharge: charge => this.createCharge(charge),
        addFolioCharge: (amount, description, sourceType, sourceId, actor) => this.addFolioCharge("reservation", id, amount, description, sourceType, sourceId, actor),
      });
      if (updated && earlyPlan) await recordEarlyCheckinCharge(earlyPlan, getArgentinaToday(), {
        createCharge: charge => this.createCharge(charge),
        addFolioCharge: (amount, description, sourceType, sourceId, actor) => this.addFolioCharge('reservation', id, amount, description, sourceType, sourceId, actor),
      });
      return updated;
    }));
  }

  private async updateReservationUnlocked(id: string, reservation: Partial<InsertReservation>): Promise<Reservation | undefined> {
    const safeData: Record<string, any> = {};
    const protectedFields = ["id", "createdAt", "reservationCode", "housekeepingBedPreparation"];
    const fkFields = ["guestId", "roomId", "roomTypeId"];
    const validStatuses = ["tentative", "pending", "confirmed", "web_checkin", "checked_in", "checked_out", "cancelled", "no_show"];
    for (const [key, value] of Object.entries(reservation)) {
      if (protectedFields.includes(key)) continue;
      if (value === undefined) continue;
      if (fkFields.includes(key) && value === "") continue;
      if (key === "status" && (value === "" || value === null || !validStatuses.includes(value as string))) continue;
      safeData[key] = value;
    }
    if (Object.keys(safeData).length === 0) return undefined;

    const before = (await db.select().from(reservations).where(eq(reservations.id, id)))[0];
    if (before && ["roomId","bedTypeId","bedTypeNotes"].some(key=>safeData[key]!==undefined&&String(safeData[key]??"")!==String((before as any)[key]??""))) {
      safeData.housekeepingBedPreparation=null;
    }

    // Igual que en createReservation: aplicar ANTES de commitear el update.
    // Si el voucher ya no está disponible, el PATCH entero falla en vez de
    // guardar una reserva con un descuento que en realidad no se reservó.
    if (before && "voucherId" in safeData) {
      const newVoucherId = safeData.voucherId || null;
      const actor = safeData.lastModifiedBy || before.lastModifiedBy || "sistema";
      if (newVoucherId && newVoucherId !== before.voucherId) {
        const amount = parseFloat(safeData.voucherAppliedAmount ?? before.voucherAppliedAmount ?? "0");
        if (amount > 0) {
          await this.applyGiftVoucher(newVoucherId, "reservation", id, amount, actor);
        }
      } else if (!newVoucherId && before.voucherId) {
        // Se sacó el voucher de la reserva — liberar la aplicación viva si
        // todavía no se consumió (si ya se consumió no hay nada que hacer).
        const applications = await this.getGiftVoucherApplicationsForTarget("reservation", id);
        for (const application of applications) {
          await this.releaseGiftVoucherApplication(application.id, actor, "Se quitó el voucher de la reserva");
        }
      }
    }

    const [updated] = await db.update(reservations).set(safeData).where(eq(reservations.id, id)).returning();
    if (!updated) return updated;

    if (updated.status === "cancelled") await archiveCancelledReservationFolio(id, updated.lastModifiedBy || "Sistema");
    if (before) await this.syncGiftVoucherStatusTransition(before, updated);
    await db.insert(auditLogs).values({ userId: updated.lastModifiedBy || null, userName: updated.lastModifiedBy || "Sistema",
      action: "update", module: "reservations", entityType: "reservation", entityId: id,
      description: `Reserva actualizada: ${updated.reservationCode}`, details: JSON.stringify({ before, after: updated }), timestamp: new Date() });
    return updated;
  }

  private async syncGiftVoucherStatusTransition(before: Reservation, after: Reservation): Promise<void> {
    const isRelease = ["cancelled", "no_show"].includes(after.status) && !["cancelled", "no_show"].includes(before.status);
    const isConsume = after.status === "checked_out" && before.status !== "checked_out";
    if (!isRelease && !isConsume) return;
    const voucherId = after.voucherId || before.voucherId;
    if (!voucherId) return;
    const applications = await this.getGiftVoucherApplicationsForTarget("reservation", after.id);
    if (applications.length === 0) return;
    const actor = after.lastModifiedBy || "sistema";
    if (isRelease) {
      for (const application of applications) {
        await this.releaseGiftVoucherApplication(application.id, actor, `La reserva pasó a estado "${after.status}"`);
      }
      // El voucher vuelve a estar disponible para cualquier otra operación —
      // si se restaura esta reserva más adelante, no debe quedar mostrando
      // un vínculo que ya no representa nada reservado.
      await db.update(reservations)
        .set({ voucherId: null, voucherCode: null, voucherAppliedAmount: null })
        .where(eq(reservations.id, after.id));
    } else {
      for (const application of applications) {
        await this.consumeGiftVoucherApplication(application.id, actor);
      }
    }
  }

  async deleteReservation(_id: string): Promise<boolean> {
    throw Object.assign(new Error("Las reservas no se borran: deben anularse con historial"), { statusCode: 405 });
  }

  async cancelReservationWithHistory(id: string, reason: string, actor: { id?: string; name?: string; ip?: string }): Promise<Reservation> {
    if (!reason.trim()) throw Object.assign(new Error("Debe indicar un motivo de anulación"), { statusCode: 400 });
    return this.withInventoryMutationLock(() => withDatabaseTransaction(async () => {
      const [locked] = await db.select().from(reservations).where(eq(reservations.id, id)).for("update");
      if (!locked) throw Object.assign(new Error("Reserva no encontrada"), { statusCode: 404 });
      if (["cancelled", "checked_out"].includes(locked.status)) throw Object.assign(new Error("La reserva ya está anulada o finalizada"), { statusCode: 409 });
      const before = await this.getReservation(id);
      const [after] = await db.update(reservations).set({ status: "cancelled", lastModifiedBy: actor.id || "Sistema" }).where(eq(reservations.id, id)).returning();
      await archiveCancelledReservationFolio(id, actor.name || actor.id || "Sistema");
      await this.syncGiftVoucherStatusTransition(locked, after);
      await db.insert(cancelledReservationLogs).values({ reservationId: id, reservationCode: locked.reservationCode,
        guestName: before?.guest ? `${before.guest.firstName} ${before.guest.lastName}` : "Sin huésped",
        roomNumber: before?.room?.roomNumber || locked.roomId, checkInDate: locked.checkInDate, checkOutDate: locked.checkOutDate,
        cancellationDate: new Date(), cancelledBy: actor.name || actor.id || "Sistema", reason: reason.trim(), totalAmount: String(locked.totalRoomAmount || "0") });
      const [link] = await db.select().from(groupReservationLinks).where(eq(groupReservationLinks.reservationId, id));
      if (link) {
        const [block] = await db.select().from(groupRoomBlocks).where(and(eq(groupRoomBlocks.groupId, link.groupId), eq(groupRoomBlocks.roomTypeId, locked.roomTypeId || before?.room?.roomTypeId || ""))).for("update");
        if (block?.quantity && block.quantity > 1) await db.update(groupRoomBlocks).set({ quantity: block.quantity - 1 }).where(eq(groupRoomBlocks.id, block.id));
        else if (block) await db.delete(groupRoomBlocks).where(eq(groupRoomBlocks.id, block.id));
        await db.delete(groupReservationLinks).where(eq(groupReservationLinks.reservationId, id));
      }
      if (locked.status === "checked_in" && before?.room?.status === "occupied") await db.update(rooms).set({ status: "dirty" }).where(eq(rooms.id, locked.roomId));
      await db.insert(reservationChangelog).values({ reservationId: id, operador: actor.name || actor.id || "Sistema", tipo: "anulacion", descripcion: reason.trim() });
      await db.insert(auditLogs).values({ userId: actor.id || null, userName: actor.name || actor.id || "Sistema", action: "update", module: "reservations",
        entityType: "reservation", entityId: id, description: `Anulación: ${locked.reservationCode} — Motivo: ${reason.trim()}`,
        details: JSON.stringify({ before, after, reason: reason.trim() }), ipAddress: actor.ip || null, timestamp: new Date() });
      return after;
    }));
  }

  generateReservationCode(): Promise<string> {
    return generateShortReservationCode();
  }

  async getCharges(reservationId: string): Promise<Charge[]> {
    return db.select().from(charges).where(
      and(eq(charges.reservationId, reservationId), or(isNull(charges.status), eq(charges.status, "active")))
    );
  }

  async getAllChargesIncludingAnulados(reservationId: string): Promise<Charge[]> {
    return db.select().from(charges).where(eq(charges.reservationId, reservationId));
  }

  async getCharge(id: string): Promise<Charge | undefined> {
    const [charge] = await db.select().from(charges).where(eq(charges.id, id));
    return charge;
  }

  async createCharge(charge: InsertCharge): Promise<Charge> {
    const {billingTransfers: _billingTransfers, billing_transfers: _billingTransfersSql, ...safeCharge}=charge as any;
    return withDatabaseTransaction(async () => {
      await lockGroupAssignmentFinancialWriter(charge.reservationId);
      const [created] = await db.insert(charges).values(safeCharge).returning();
      return created;
    });
  }

  async updateCharge(id: string, charge: Partial<InsertCharge>): Promise<Charge | undefined> {
    const {billingTransfers: _billingTransfers, billing_transfers: _billingTransfersSql, ...safeCharge}=charge as any;
    const [updated] = await db.update(charges).set(safeCharge).where(eq(charges.id, id)).returning();
    return updated;
  }

  async deleteCharge(id: string): Promise<boolean> {
    const result = await db.delete(charges).where(eq(charges.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getChargesTotal(reservationId: string): Promise<number> {
    const result = await db.select({ total: sql<string>`COALESCE(SUM(${charges.amount}::numeric), 0)` }).from(charges).where(
      and(eq(charges.reservationId, reservationId), or(isNull(charges.status), eq(charges.status, "active")))
    );
    return parseFloat(result[0]?.total || "0");
  }

  async getChargeTypes(): Promise<ChargeType[]> {
    return db.select().from(chargeTypes).where(eq(chargeTypes.active, true)).orderBy(chargeTypes.sortOrder);
  }

  async getChargeTypesAll(): Promise<ChargeType[]> {
    return db.select().from(chargeTypes).orderBy(chargeTypes.sortOrder, chargeTypes.label);
  }

  async createChargeType(ct: InsertChargeType): Promise<ChargeType> {
    const [created] = await db.insert(chargeTypes).values(ct as any).returning();
    return created;
  }

  async updateChargeType(id: string, ct: Partial<InsertChargeType>): Promise<ChargeType | undefined> {
    const [updated] = await db.update(chargeTypes).set(ct as any).where(eq(chargeTypes.id, id)).returning();
    return updated;
  }

  async deleteChargeType(id: string): Promise<boolean> {
    const result = await db.delete(chargeTypes).where(eq(chargeTypes.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getLoanItems(): Promise<LoanItem[]> {
    return db.select().from(loanItems).where(eq(loanItems.active, true)).orderBy(loanItems.sortOrder);
  }

  async createLoanItem(item: InsertLoanItem): Promise<LoanItem> {
    const [created] = await db.insert(loanItems).values(item as any).returning();
    return created;
  }

  async updateLoanItem(id: string, item: Partial<InsertLoanItem>): Promise<LoanItem | undefined> {
    const [updated] = await db.update(loanItems).set(item as any).where(eq(loanItems.id, id)).returning();
    return updated;
  }

  async deleteLoanItem(id: string): Promise<boolean> {
    const result = await db.delete(loanItems).where(eq(loanItems.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getActiveItemLoans(): Promise<ItemLoanWithItem[]> {
    const loans = await db.select().from(itemLoans)
      .where(isNull(itemLoans.returnedAt))
      .orderBy(desc(itemLoans.lentAt));
    const items = await db.select().from(loanItems);
    const itemsMap = new Map(items.map(i => [i.id, i]));
    return loans.map(l => ({ ...l, loanItem: itemsMap.get(l.loanItemId)! }));
  }

  async createItemLoan(loan: InsertItemLoan): Promise<ItemLoan> {
    const [created] = await db.insert(itemLoans).values(loan as any).returning();
    return created;
  }

  async returnItemLoan(id: string): Promise<ItemLoan | undefined> {
    const [updated] = await db.update(itemLoans)
      .set({ returnedAt: new Date() })
      .where(eq(itemLoans.id, id))
      .returning();
    return updated;
  }

  async getPayments(reservationId: string): Promise<Payment[]> {
    return db.select().from(payments).where(
      and(eq(payments.reservationId, reservationId), or(isNull(payments.status), eq(payments.status, "active")))
    );
  }

  async getAllPaymentsIncludingAnulados(reservationId: string): Promise<Payment[]> {
    return db.select().from(payments).where(eq(payments.reservationId, reservationId));
  }

  async createPayment(payment: InsertPayment): Promise<Payment> {
    return withDatabaseTransaction(async () => {
      await lockGroupAssignmentFinancialWriter(payment.reservationId);
      const [created] = await db.insert(payments).values(payment as any).returning();
      return created;
    });
  }

  async getReservationPaymentRequest(request: ReservationPaymentRequest): Promise<Payment | undefined> {
    const [existing] = await db.select().from(payments)
      .where(eq(payments.paymentRequestId, request.id)).limit(1);
    if (existing) assertPaymentRequestMatches(existing, request);
    return existing;
  }

  /**
   * Atomically void a reservation payment and every financial projection it
   * owns. Routes must use this instead of independently changing payments or
   * cash movements: the payment advisory lock is the cross-endpoint
   * idempotency gate.
   */
  async voidReservationPaymentAtomic(paymentId: string, operator: string, reason: string): Promise<{ alreadyVoided: boolean; paymentId: string }> {
    return db.transaction(tx => voidReservationPaymentWithLedger(tx, paymentId, operator, reason));
  }

  async createReservationPaymentWithLedger(input: {
    paymentRequest?: ReservationPaymentRequest;
    expectedCashShift?: {id:string;openedBy:string};
    expectedReservationStatus?: string;
    postCheckoutInvoiceId?: number;
    invoiceCollection?: {invoiceId:number;acknowledgeUnassignedAdvance:boolean;userId?:string};
    payment: Omit<InsertPayment, "method"> & { method: string };
    sourceLabel: string;
    registeredBy?: string;
    receiptType?: string;
    accountSettlement?: {
      entityType: "company" | "agency" | "guest";
      entityId: string;
      description: string;
      reference?: string;
      createdBy?: string | null;
      invoiceId?: number;
      existingCargoId?: string;
      advancePaymentIds?: string[];
      adoptedCanonicalReference?: string;
      advanceInvoiceRef?: string;
    };
  }): Promise<Payment & { paymentRequestReplayed?: boolean }> {
    const collectionError = nonFiscalCollectionError(input.receiptType, [input.payment.method]);
    if (collectionError) throw Object.assign(new Error(collectionError), {statusCode:400});
    const methodMap: Record<string, string> = {
      efectivo: "cash",
      cash: "cash",
      tarjeta_debito: "debit_card",
      debit_card: "debit_card",
      tarjeta_credito: "credit_card",
      credit_card: "credit_card",
      transferencia: "transfer",
      transfer: "transfer",
      mercadopago: "mercadopago",
      cuenta_corriente: "current_account",
      current_account: "current_account",
      cargo_habitacion: "room_charge",
      room_charge: "room_charge",
      voucher: "voucher",
      gift_voucher: "voucher",
      gift_voucher_room: "voucher",
      voucher_regalo: "voucher",
      room_charge_voucher: "voucher",
      voucher_habitacion: "voucher",
    };
    const paymentMethod = classifyReservationPaymentMethod(input.payment.method).method;
    if (!paymentMethod || !["cash", "debit_card", "credit_card", "transfer", "mercadopago", "current_account", "voucher", "room_charge", "retencion_iibb", "retencion_ganancias", "retencion_iva"].includes(paymentMethod)) {
      throw Object.assign(new Error("Método de pago no admitido."), { statusCode: 400 });
    }
    const rawAmount = typeof input.payment.amount === "string"
      ? input.payment.amount.trim()
      : typeof input.payment.amount === "number" && Number.isFinite(input.payment.amount)
        ? String(input.payment.amount)
        : "";
    const amountMatch = /^(\d+)(?:\.(\d{1,2}))?$/.exec(rawAmount);
    if (!amountMatch) {
      throw Object.assign(
        new Error("El importe del pago debe ser un número positivo con hasta dos decimales."),
        { statusCode: 400 },
      );
    }
    const integerPart = amountMatch[1].replace(/^0+(?=\d)/, "");
    const decimalPart = (amountMatch[2] || "").padEnd(2, "0");
    // payments.amount is numeric(10,2), leaving eight digits to the left of
    // the decimal point. Work from strings so large values cannot lose cents.
    if (integerPart.length > 8 || (integerPart === "0" && decimalPart === "00")) {
      throw Object.assign(
        new Error("El importe del pago debe ser mayor a cero y no exceder 99999999.99."),
        { statusCode: 400 },
      );
    }
    const canonicalAmount = `${integerPart}.${decimalPart}`;
    if (!input.payment.reservationId) {
      throw Object.assign(new Error("El pago debe estar asociado a una reserva."), { statusCode: 400 });
    }

    const cashBearingMethods = new Set(["cash", "debit_card", "credit_card", "transfer", "mercadopago"]);
    const informationalMethods = new Set(["current_account", "voucher", "retencion_iibb", "retencion_ganancias", "retencion_iva"]);
    return db.transaction(async (tx) => {
      if (input.paymentRequest) {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`payment-request:${input.paymentRequest.id}`}))`);
        const [existing] = await tx.select().from(payments)
          .where(eq(payments.paymentRequestId, input.paymentRequest.id)).limit(1);
        if (existing) {
          assertPaymentRequestMatches(existing, input.paymentRequest);
          return { ...existing, paymentRequestReplayed: true };
        }
      }
      let collectionInvoice:any;
      if(input.invoiceCollection){
        if(!input.paymentRequest||input.accountSettlement||!cashBearingMethods.has(paymentMethod))throw Object.assign(new Error('El cobro de factura requiere un medio directo y una clave de operación.'),{statusCode:400});
        collectionInvoice=await lockRoomInvoiceCollection(tx,input.payment.reservationId,input.invoiceCollection.invoiceId,canonicalAmount,input.invoiceCollection.acknowledgeUnassignedAdvance);
      }
      const collectionLabel=collectionInvoice ? `Cobro ${collectionInvoice.tipo_comprobante} ${String(collectionInvoice.punto_venta).padStart(4,'0')}-${String(collectionInvoice.numero).padStart(8,'0')}` : input.sourceLabel;
      const accountTransferGroup = input.accountSettlement && paymentMethod === "current_account"
        ? await lockAccountTransferGroup(tx, input.payment.reservationId)
        : null;
      if (input.expectedReservationStatus) {
        const current = await tx.execute(sql`SELECT status FROM reservations WHERE id=${input.payment.reservationId} FOR UPDATE`);
        if ((current.rows[0] as any)?.status !== input.expectedReservationStatus) {
          throw Object.assign(new Error("La estadía cambió mientras se preparaba el pago. Actualizá el folio antes de continuar."), { statusCode: 409 });
        }
      }
      if(input.expectedCashShift) {
        const shift=await tx.execute(sql`SELECT status,opened_by,auto_creado FROM cash_shifts WHERE id=${input.expectedCashShift.id} FOR UPDATE`);
        const row=shift.rows[0] as any;
        if(!row||row.status!=='open'||row.auto_creado||row.opened_by!==input.expectedCashShift.openedBy)
          throw Object.assign(new Error('El turno de Caja cambió durante el cobro. Revisá el folio y tomá el turno vigente antes de continuar.'),{statusCode:409});
      }
      if (input.postCheckoutInvoiceId !== undefined) {
        if (!input.paymentRequest) throw Object.assign(new Error("El cobro necesita una clave de operación."), { statusCode: 400 });
        await lockPostCheckoutInvoicePayment(tx, input.payment.reservationId, input.postCheckoutInvoiceId, canonicalAmount);
      }
      // A payment can be retried after the payment/folio/account transaction
      // committed but before its Caja event was observed. Serialize this
      // repair by payment identity and make the event explicitly idempotent.
      const ensureInformationalMovement = async (
        paymentId: string,
        method: string,
        amount: string,
        reservationId: string,
        label: string,
        operator?: string,
      ) => {
        if (!informationalMethods.has(method)) return;
        const existing = await tx.execute(sql`
          SELECT id FROM cash_movements
          WHERE payment_id = ${paymentId} AND movement_type = 'informational'
          LIMIT 1
        `);
        if (existing.rows.length) return;
        const openShift = await tx.execute(sql`
          SELECT id FROM cash_shifts
          WHERE ${inArray(cashShifts.area, getCashShiftAreaVariants("reception"))} AND status = 'open'
          ORDER BY opened_at DESC, id ASC
          LIMIT 1 FOR UPDATE
        `);
        const shiftId = (openShift.rows[0] as any)?.id;
        if (!shiftId) {
          throw Object.assign(
            new Error("No hay un turno de recepción abierto para registrar la liquidación no monetaria."),
            { statusCode: 409 },
          );
        }
        await tx.execute(sql`
          SELECT pg_advisory_xact_lock(hashtext(${`reservation-informational-movement:${paymentId}`}))
        `);
        const afterLock = await tx.execute(sql`
          SELECT id FROM cash_movements
          WHERE payment_id = ${paymentId} AND movement_type = 'informational'
          LIMIT 1
        `);
        if (afterLock.rows.length) return;
        const stillOpen = await tx.execute(sql`
          SELECT id FROM cash_shifts WHERE id = ${shiftId} AND status = 'open' FOR UPDATE
        `);
        if (!stillOpen.rows.length) {
          throw Object.assign(new Error("El turno de recepción se cerró durante la liquidación."), { statusCode: 409 });
        }
        await tx.insert(cashMovements).values({
          id: randomUUID(),
          shiftId,
          area: "reception",
          sourceType: "reservation",
          sourceId: reservationId,
          sourceLabel: label,
          paymentMethod: method,
          amount,
          movementType: "informational",
          registeredBy: operator || null,
          paymentId,
        } as any);
      };
      // Invoice references are the durable idempotency key for a settlement.
      // Recovery after an ARCA/local failure must not create another folio
      // payment or another CC cargo.
      if (input.accountSettlement && input.payment.invoiceRef) {
        await tx.execute(sql`
          SELECT pg_advisory_xact_lock(hashtext(${`reservation-cc-settlement:${input.payment.reservationId}:${String(input.payment.invoiceRef)}`}))
        `);
        const [existing] = await tx.select().from(payments).where(and(
          eq(payments.reservationId, input.payment.reservationId),
          eq(payments.method, "cuenta_corriente"),
          eq(payments.invoiceRef, String(input.payment.invoiceRef)),
          or(isNull(payments.status), eq(payments.status, "active")),
        )).limit(1);
        if (existing) {
          await ensureInformationalMovement(
            existing.id,
            "current_account",
            String(existing.amount),
            existing.reservationId,
            input.sourceLabel,
            input.registeredBy,
          );
          if (input.accountSettlement.invoiceId) {
            await tx.execute(sql`
              UPDATE sales_invoices
              SET payment_id = ${existing.id}
              WHERE id = ${input.accountSettlement.invoiceId}
                AND (payment_id IS NULL OR payment_id = ${existing.id})
            `);
          }
          return existing;
        }
      }
      if (accountTransferGroup) {
        await assertGroupAccountTransferBalance(tx, accountTransferGroup, input.payment.reservationId, canonicalAmount);
      }
      const [payment] = await tx.insert(payments).values({
        ...input.payment,
        ...(collectionInvoice ? {notes:collectionLabel,invoiceRef:JSON.stringify({id:collectionInvoice.id,tipoComprobante:collectionInvoice.tipo_comprobante,puntoVenta:collectionInvoice.punto_venta,numero:collectionInvoice.numero,cae:collectionInvoice.cae,total:collectionInvoice.monto_total}),invoiceLinkFailed:false} : {}),
        amount: canonicalAmount,
        paymentRequestId: input.paymentRequest?.id ?? null,
        paymentRequestFingerprint: input.paymentRequest?.fingerprint ?? null,
      } as any).returning();
      let cashMovementId: string | undefined;

      await ensureInformationalMovement(
        payment.id,
        paymentMethod,
        canonicalAmount,
        payment.reservationId,
        input.sourceLabel,
        input.registeredBy,
      );

      if (cashBearingMethods.has(paymentMethod)) {
        // Payments recorded at reception must use the canonical area. Historic
        // rows using another spelling remain untouched.
        const openShift = await tx.execute(sql`
          SELECT id FROM cash_shifts
          WHERE ${inArray(cashShifts.area, getCashShiftAreaVariants("reception"))} AND status = 'open'
          ORDER BY opened_at DESC, id ASC
          LIMIT 1
          FOR UPDATE
        `);
        const shiftId = (openShift.rows[0] as any)?.id;
        if (!shiftId) {
          throw Object.assign(
            new Error("No hay un turno de recepción abierto para registrar el cobro."),
            { statusCode: 409 },
          );
        }
        cashMovementId = randomUUID();
        await tx.insert(cashMovements).values({
          id: cashMovementId,
          shiftId,
          area: "reception",
          sourceType: "reservation",
          sourceId: payment.reservationId,
          sourceLabel: collectionLabel,
          paymentMethod,
          amount: canonicalAmount,
          movementType: "income",
          registeredBy: input.registeredBy || null,
          receiptType: collectionInvoice?.tipo_comprobante || input.receiptType || null,
          paymentId: payment.id,
          receiptNumber: sql<string>`nextval('cash_movements_receipt_number_seq'::regclass)::text`,
        } as any);
      }

      let [folio] = await tx.select().from(folios).where(and(
        eq(folios.entityType, "reservation"),
        eq(folios.entityId, payment.reservationId),
      )).limit(1);
      if (!folio) {
        // Antes este bloque generaba el código contando filas existentes
        // (COUNT(*)+1) bajo un advisory lock propio, divorciado del sequence
        // atómico (folio_seq_reservation) que generateFolioCodigo()/
        // getOrCreateFolio() usan en el resto del código para el mismo
        // entityType. Cualquier gap entre ambos esquemas — un folio borrado
        // por limpieza de test, o uno creado por el otro camino — hacía que
        // COUNT(*)+1 recalculara un código ya ocupado y chocara contra
        // folios_codigo_unique. Reusa el mismo sequence (atómico, sin lock
        // propio necesario) y el mismo patrón ON CONFLICT DO NOTHING que
        // getOrCreateFolio() para la carrera de "dos pagos simultáneos sin
        // folio todavía" sobre folios_entity_type_entity_id_unique.
        const codigo = await this.generateFolioCodigo("reservation");
        const inserted = await tx.insert(folios).values({
          codigo, entityType: "reservation", entityId: payment.reservationId,
          status: "open", totalCharges: "0", totalPayments: "0", balance: "0",
        }).onConflictDoNothing({ target: [folios.entityType, folios.entityId] }).returning();
        if (inserted[0]) {
          folio = inserted[0];
        } else {
          [folio] = await tx.select().from(folios).where(and(
            eq(folios.entityType, "reservation"),
            eq(folios.entityId, payment.reservationId),
          )).limit(1);
        }
      }
      // A payment movement and its aggregate update must serialize with every
      // other writer for this folio; otherwise two concurrent recalculations
      // can both overwrite totals based on an incomplete movement set.
      await tx.execute(sql`SELECT id FROM folios WHERE id = ${folio.id} FOR UPDATE`);

      await tx.insert(folioMovements).values({
        folioId: folio.id,
        type: "payment",
        amount: canonicalAmount,
        description: payment.notes || `Pago — ${input.payment.method}`,
        paymentMethod: input.payment.method,
        sourceType: "payment",
        sourceId: payment.id,
        cashMovementId: cashMovementId ?? null,
        registeredBy: input.registeredBy ?? null,
        receiptType: collectionInvoice?.tipo_comprobante ?? input.receiptType ?? null,
      });
      const [totals] = await tx.select({
        charges: sql<string>`COALESCE(SUM(CASE WHEN ${folioMovements.type} IN ('charge', 'transfer_in') THEN ${folioMovements.amount}::numeric ELSE 0 END), 0)`,
        payments: sql<string>`COALESCE(SUM(CASE WHEN ${folioMovements.type} IN ('payment', 'advance', 'discount', 'transfer_out', 'void') THEN ${folioMovements.amount}::numeric ELSE 0 END), 0)`,
      }).from(folioMovements).where(eq(folioMovements.folioId, folio.id));
      const charges = Number(totals?.charges ?? 0);
      const totalPayments = Number(totals?.payments ?? 0);
      await tx.update(folios).set({
        totalCharges: charges.toFixed(2),
        totalPayments: totalPayments.toFixed(2),
        balance: (charges - totalPayments).toFixed(2),
      }).where(eq(folios.id, folio.id));

      if (input.accountSettlement) {
        const existingCargo = input.accountSettlement.existingCargoId
          ? await tx.execute(sql`
              SELECT id, reservation_id, reference, description FROM account_movements
              WHERE id = ${input.accountSettlement.existingCargoId}
                AND entity_type = ${input.accountSettlement.entityType}
                AND entity_id = ${input.accountSettlement.entityId}
                AND type = 'cargo'
                AND amount::numeric = ${canonicalAmount}
              LIMIT 1 FOR UPDATE
            `)
          : input.accountSettlement.reference
          ? await tx.execute(sql`
              SELECT id FROM account_movements
              WHERE entity_type = ${input.accountSettlement.entityType}
                AND entity_id = ${input.accountSettlement.entityId}
                AND reference = ${input.accountSettlement.reference}
                AND type = 'cargo'
              LIMIT 1 FOR UPDATE
            `)
          : { rows: [] };
        if (input.accountSettlement.existingCargoId && !existingCargo.rows.length) {
          throw Object.assign(new Error("El cargo CC histórico ya no coincide con la liquidación"), { statusCode: 409 });
        }
        if (input.accountSettlement.existingCargoId) {
          const cargo = existingCargo.rows[0] as any;
          if (cargo.reservation_id && cargo.reservation_id !== payment.reservationId) {
            throw Object.assign(new Error("El cargo CC histórico ya pertenece a otra reserva"), { statusCode: 409 });
          }
          const canonical = input.accountSettlement.adoptedCanonicalReference;
          if (canonical && cargo.reference !== input.accountSettlement.reference && cargo.reference !== canonical) {
            throw Object.assign(new Error("El cargo CC histórico referencia otro comprobante"), { statusCode: 409 });
          }
          if (canonical) {
            await tx.execute(sql`
              UPDATE account_movements
              SET reservation_id = ${payment.reservationId},
                  reference = ${canonical},
                  description = CASE
                    WHEN reference = ${canonical} THEN description
                    ELSE description || ' [referencia histórica: ' || COALESCE(reference, '') || ']'
                  END
              WHERE id = ${input.accountSettlement.existingCargoId}
            `);
          }
        }
        if (!existingCargo.rows.length) await tx.insert(accountMovements).values({
          entityType: input.accountSettlement.entityType,
          entityId: input.accountSettlement.entityId,
          date: input.payment.date,
          type: "cargo",
          description: input.accountSettlement.description,
          amount: canonicalAmount,
          reservationId: payment.reservationId,
          reference: input.accountSettlement.reference ?? payment.reference ?? payment.invoiceRef ?? null,
          paymentId: payment.id,
          createdBy: input.accountSettlement.createdBy ?? null,
          // Esta función solo liquida CC de una reserva (reservationId es
          // obligatorio más arriba), así que el área es siempre recepción.
          area: "recepcion",
        } as any);
        if (input.accountSettlement.invoiceId) {
          for (const advanceId of input.accountSettlement.advancePaymentIds || []) {
            const lockedAdvance = await tx.execute(sql`
              SELECT * FROM payments
              WHERE id = ${advanceId}
                AND reservation_id = ${payment.reservationId}
                AND (status IS NULL OR status = 'active')
                AND method NOT IN ('cuenta_corriente','current_account')
              FOR UPDATE
            `);
            const advance = lockedAdvance.rows[0] as any;
            let existingInvoiceId: number | null = null;
            if (advance?.invoice_ref) {
              try { existingInvoiceId = Number(JSON.parse(advance.invoice_ref).id); } catch { existingInvoiceId = NaN; }
            }
            if (!advance || (advance.invoice_ref && existingInvoiceId !== input.accountSettlement.invoiceId)) {
              throw Object.assign(new Error("Un anticipo histórico ya no coincide con la factura"), { statusCode: 409 });
            }
            await tx.execute(sql`
              UPDATE payments
              SET invoice_link_failed = false,
                  invoice_ref = COALESCE(invoice_ref, ${input.accountSettlement.advanceInvoiceRef ?? null})
              WHERE id = ${advanceId}
            `);
          }
          await tx.execute(sql`
            UPDATE sales_invoices
            SET payment_id = ${payment.id}
            WHERE id = ${input.accountSettlement.invoiceId}
              AND (payment_id IS NULL OR payment_id = ${payment.id})
          `);
        }
      }

      if(collectionInvoice)await finishRoomInvoiceCollection(tx,collectionInvoice,payment.id,cashMovementId!,String(input.payment.method),input.registeredBy,input.invoiceCollection?.userId);
      return payment;
    });
  }

  async updatePayment(id: string, payment: Partial<InsertPayment>): Promise<Payment | undefined> {
    const { paymentRequestId, paymentRequestFingerprint, ...editable } = payment as Partial<Payment>;
    if (!Object.values(editable).some(value => value !== undefined)) {
      const [existing] = await db.select().from(payments).where(eq(payments.id, id)).limit(1);
      return existing;
    }
    const [updated] = await db.update(payments).set(editable as any).where(eq(payments.id, id)).returning();
    return updated;
  }

  async deletePayment(id: string): Promise<boolean> {
    const result = await db.delete(payments).where(eq(payments.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getPaymentsTotal(reservationId: string): Promise<number> {
    const result = await db.select({ total: sql<string>`COALESCE(SUM(${payments.amount}::numeric), 0)` }).from(payments).where(
      and(eq(payments.reservationId, reservationId), or(isNull(payments.status), eq(payments.status, "active")))
    );
    return parseFloat(result[0]?.total || "0");
  }

  async getCancelledReservationLogs(): Promise<CancelledReservationLog[]> {
    return db.select().from(cancelledReservationLogs);
  }

  async createCancelledReservationLog(log: InsertCancelledReservationLog): Promise<CancelledReservationLog> {
    const [created] = await db.insert(cancelledReservationLogs).values(log as any).returning();
    return created;
  }

  async checkOverbooking(roomId: string, checkInDate: string, checkOutDate: string, excludeReservationId?: string): Promise<boolean> {
    const rows = await db.select().from(reservations).where(and(
      inArray(reservations.status,["tentative","pending","reserved","confirmed","web_checkin","checked_in"] as any),
      lt(reservations.checkInDate,checkOutDate),gt(reservations.checkOutDate,checkInDate),
      or(eq(reservations.roomId,roomId),sql`${reservations.roomHistory} @> ${JSON.stringify([{roomId}])}::jsonb`),
      ...(excludeReservationId?[ne(reservations.id,excludeReservationId)]:[]),
    ));
    return rows.some(stay=>roomAssignments(stay).some(span=>span.roomId===roomId&&span.from<checkOutDate&&span.to>checkInDate));
  }

  async getDashboardStats() {
    const allRooms = await db.select().from(rooms);
    const today = getArgentinaToday();

    // Excluir habitaciones virtuales e inactivas de todas las estadísticas
    const realRooms = allRooms.filter(r => !r.isVirtual && r.isActive !== false);
    const totalRooms = realRooms.length;

    // Estadísticas de habitaciones por status housekeeping (solo para referencia interna)
    const dirtyRooms = realRooms.filter(r => r.status === "dirty").length;
    const cleaningRooms = realRooms.filter(r => r.status === "cleaning").length;
    const oosRooms = realRooms.filter(r => r.status === "oos").length;

    // Ocupación basada en reservas: habitaciones con reserva activa hoy
    // (checkIn <= hoy AND checkOut > hoy AND status != cancelled/checked_out)
    const occupiedRoomsRows = await db.execute(sql`
      SELECT COUNT(DISTINCT r.room_id) AS cnt
      FROM reservations r
      JOIN rooms rm ON rm.id = r.room_id
      WHERE r.check_in_date <= ${today}
        AND r.check_out_date > ${today}
        AND r.status NOT IN ('cancelled', 'checked_out')
        AND (rm.is_virtual IS NULL OR rm.is_virtual = false)
    `);
    const occupiedRooms = Number((occupiedRoomsRows.rows[0] as any)?.cnt ?? 0);

    // Habitaciones en mantenimiento hoy (bloqueadas por maintenance_blocks)
    const maintenanceRoomsRows = await db.execute(sql`
      SELECT COUNT(DISTINCT mb.room_id) AS cnt
      FROM maintenance_blocks mb
      JOIN rooms rm ON rm.id = mb.room_id
      WHERE mb.block_from <= ${today}
        AND mb.block_to >= ${today}
        AND (rm.is_virtual IS NULL OR rm.is_virtual = false)
    `);
    const maintenanceRooms = Number((maintenanceRoomsRows.rows[0] as any)?.cnt ?? 0);

    // Detalles de bloques de mantenimiento activos hoy (para alertas)
    const maintenanceBlockDetailRows = await db.execute(sql`
      SELECT rm.room_number, mb.block_from, mb.block_to, mb.notes
      FROM maintenance_blocks mb
      JOIN rooms rm ON rm.id = mb.room_id
      WHERE mb.block_from <= ${today}
        AND mb.block_to >= ${today}
        AND (rm.is_virtual IS NULL OR rm.is_virtual = false)
      ORDER BY rm.room_number
    `);
    const maintenanceBlockDetails = maintenanceBlockDetailRows.rows.map((r: any) => ({
      roomNumber: r.room_number as string,
      blockFrom: r.block_from as string,
      blockTo: r.block_to as string,
      notes: (r.notes as string) || null,
    }));

    // Disponibles = total - ocupadas (por reserva) - en mantenimiento (por bloque)
    const availableRooms = Math.max(0, totalRooms - occupiedRooms - maintenanceRooms);

    // Check-ins hoy: todas las reservas con check-in = hoy, sin importar status excepto canceladas/checked_out
    const todayCheckInsResult = await db.execute(sql`
      SELECT COUNT(*) AS cnt
      FROM reservations r
      JOIN rooms rm ON rm.id = r.room_id
      WHERE r.check_in_date = ${today}
        AND r.status NOT IN ('cancelled', 'checked_out')
        AND (rm.is_virtual IS NULL OR rm.is_virtual = false)
    `);
    const todayCheckIns = Number((todayCheckInsResult.rows[0] as any)?.cnt ?? 0);

    const todayCheckOutsResult = await db.select({ cnt: count() }).from(reservations).where(
      and(eq(reservations.checkOutDate, today), eq(reservations.status, "checked_in"))
    );
    const todayCheckOuts = todayCheckOutsResult[0]?.cnt ?? 0;

    const occupancyRate = totalRooms > 0 ? Math.round((occupiedRooms / totalRooms) * 100) : 0;

    const totalGuestsResult = await db.select({ cnt: count() }).from(guests).where(visibleGuestCondition());
    const totalGuests = totalGuestsResult[0]?.cnt ?? 0;

    const pendingResult = await db.select({ cnt: count() }).from(reservations).where(
      inArray(reservations.status, ["pending", "tentative"] as any)
    );
    const pendingReservations = pendingResult[0]?.cnt ?? 0;

    // Desayunos mañana = pax que pasarán la noche de hoy:
    // huéspedes ya alojados que continúan + llegadas operativas previstas para hoy.
    const tonightRows = await db.execute(sql`
      SELECT
        COALESCE(SUM(r.number_of_guests), 0) AS pax,
        COUNT(*) AS rooms_count
      FROM reservations r
      JOIN rooms rm ON rm.id = r.room_id
      WHERE ${breakfastEligibility(new Date(Date.parse(today+"T12:00:00Z")+86400000).toISOString().slice(0,10))}
        AND (rm.is_virtual IS NULL OR rm.is_virtual = false)
    `);
    const breakfastsTomorrow = Number((tonightRows.rows[0] as any)?.pax ?? 0);
    const roomsTonight = Number((tonightRows.rows[0] as any)?.rooms_count ?? 0);

    // Presence lasts until actual check-out, including today's/overdue departures.
    // Companions are already part of declared pax; use the greater known count.
    const inHouseRows = await db.execute(sql`
      SELECT COALESCE(SUM(GREATEST(COALESCE(r.number_of_guests,1),1+
        (SELECT COUNT(*)::int FROM reservation_companions c WHERE c.reservation_id=r.id))),0) AS pax
      FROM reservations r
      JOIN rooms rm ON rm.id = r.room_id
      WHERE ${inHouseEligibility(today,today)}
        AND (rm.is_virtual IS NULL OR rm.is_virtual = false)
    `);
    const inHouseGuests = Number((inHouseRows.rows[0] as any)?.pax ?? 0);

    return {
      totalRooms,
      availableRooms,
      occupiedRooms,
      inHouseGuests,
      dirtyRooms,
      cleaningRooms,
      maintenanceRooms,
      oosRooms,
      todayCheckIns,
      todayCheckOuts: Number(todayCheckOuts),
      occupancyRate,
      totalGuests: Number(totalGuests),
      pendingReservations: Number(pendingReservations),
      breakfastsTomorrow,
      roomsTonight,
      maintenanceBlockDetails,
    };
  }

  async getPlanningData(startDate: string, endDate: string): Promise<PlanningData> {
    const allRooms = await this.getRooms();
    const [allReservations, allBedTypes] = await Promise.all([
      db.select().from(reservations).where(
        and(
          ne(reservations.status, "cancelled"),
          sql`${reservations.checkInDate} <= ${endDate}`,
          sql`${reservations.checkOutDate} >= ${startDate}`
        )
      ),
      db.select().from(bedTypes),
    ]);
    const bedTypeMap = new Map(allBedTypes.map(bt => [bt.id, bt.name]));
    const allGroupLinks = await db.select().from(groupReservationLinks);
    const allGuests = await db.select().from(guests);
    const allGroups = await db.select().from(groups);

    const guestsMap = new Map(allGuests.map(g => [g.id, g]));
    const groupsMap = new Map(allGroups.map(g => [g.id, g]));
    const groupReservationIds = new Set(allGroupLinks.map(l => l.reservationId));

    const days: string[] = [];
    const start = new Date(startDate);
    const end = new Date(endDate);
    for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      days.push(d.toISOString().split("T")[0]);
    }

    const occupancy: Record<string, PlanningCellStatus[]> = {};
    const cellReservations: Record<string, Record<string, string>> = {};
    const cellGroupBlocks: Record<string, Record<string, string>> = {};
    const reservationsMap: Record<string, any> = {};
    const groupBlocksMap: Record<string, any> = {};

    const guestIdsWithRes = allReservations.map(r => r.guestId).filter(Boolean) as string[];
    const allActivePrefs = guestIdsWithRes.length > 0
      ? await db.select().from(guestPreferences).where(
          and(eq(guestPreferences.isActive, true), inArray(guestPreferences.guestId, guestIdsWithRes))
        )
      : [];
    const prefsByGuest = new Map<string, typeof allActivePrefs>();
    for (const p of allActivePrefs) {
      if (!prefsByGuest.has(p.guestId)) prefsByGuest.set(p.guestId, []);
      prefsByGuest.get(p.guestId)!.push(p);
    }

    for (const res of allReservations) {
      const guest = res.guestId ? guestsMap.get(res.guestId) : null;
      // Always add to reservationsMap, even without a guest (use fallback name)
      {
        const isGroupReservation = groupReservationIds.has(res.id);
        let groupName: string | undefined;
        let groupId: string | undefined;
        let groupColor: string | undefined;
        if (isGroupReservation) {
          const link = allGroupLinks.find(l => l.reservationId === res.id);
          if (link) {
            const group = groupsMap.get(link.groupId);
            if (group) {
              groupName = group.name;
              groupId = group.id;
              groupColor = group.color || "#6366f1";
            }
          }
        }
        const guestPrefs = prefsByGuest.get(res.guestId) || [];
        const prefSummary = guestPrefs.length > 0 ? {
          hasCritical: guestPrefs.some(p => p.priority === "critical"),
          hasHigh: guestPrefs.some(p => p.priority === "high"),
          hasSpecialDate: guestPrefs.some(p => p.category === "fecha_especial"),
          hasDiet: guestPrefs.some(p => p.category === "alimentacion"),
          count: guestPrefs.length,
        } : null;

        reservationsMap[res.id] = {
          id: res.id,
          guestName: guest ? `${guest.lastName} ${guest.firstName}`.trim() : "(Sin huésped)",
          housekeepingPreparation: res.housekeepingPreparation,
          hasRoomHistory: !!res.roomHistory?.length,
          checkIn: res.checkInDate,
          checkOut: res.checkOutDate,
          status: res.status as ReservationStatus,
          source: res.source as ReservationSource,
          isGroup: isGroupReservation,
          groupName,
          groupId,
          groupColor,
          earlyCheckIn: res.earlyCheckIn ?? false,
          earlyCheckInTime: res.earlyCheckInTime ?? null,
          lateCheckOut: res.lateCheckOut ?? false,
          lateCheckOutTime: res.lateCheckOutTime ?? null,
          prefSummary,
          isUpgrade: res.isUpgrade ?? false,
          movedFromRoomNumber: (res as any).movedFromRoomNumber ?? null,
          color: (res as any).color ?? null,
          numberOfGuests: res.numberOfGuests ?? null,
          bedTypeName: res.bedTypeId ? (bedTypeMap.get(res.bedTypeId) ?? null) : res.otaRoomDetails?.bedRequest ? "Pedido de camas del canal: confirmar preparación" : null,
        };
      }
    }

    // Load maintenance blocks for the period
    const allMaintenanceBlocks = await this.getMaintenanceBlocks({ from: startDate, to: endDate });
    // Index by roomId for fast lookup
    const maintenanceBlocksByRoom = new Map<string, Array<{ blockFrom: string; blockTo: string; id: string }>>();
    for (const blk of allMaintenanceBlocks) {
      if (!maintenanceBlocksByRoom.has(blk.roomId)) maintenanceBlocksByRoom.set(blk.roomId, []);
      maintenanceBlocksByRoom.get(blk.roomId)!.push({ blockFrom: blk.blockFrom, blockTo: blk.blockTo, id: blk.id });
    }

    const todayStr = getArgentinaToday();
    const planningAssignments = new Map<string, Map<string, typeof allReservations>>();
    for (const reservation of allReservations) {
      for (const day of days) {
        const span = planningAssignmentOn(reservation, day, todayStr);
        if (!span) continue;
        let byDay = planningAssignments.get(span.roomId);
        if (!byDay) planningAssignments.set(span.roomId, byDay = new Map());
        const rows = byDay.get(day) || [];
        rows.push(reservation);
        byDay.set(day, rows);
      }
    }
    for (const room of allRooms) {
      occupancy[room.id] = [];
      cellReservations[room.id] = {};
      cellGroupBlocks[room.id] = {};

      const roomBlocks = maintenanceBlocksByRoom.get(room.id) || [];

      for (const day of days) {
        // Only block cells when there is a date-range maintenance block (created from Maintenance module)
        // Rooms with status "maintenance" from Housekeeping show the wrench icon but are NOT blocked
        const matchingReservations = planningAssignments.get(room.id)?.get(day) || [];
        const reservation = matchingReservations.find(r => !["checked_out", "no_show"].includes(r.status)) || matchingReservations[0];
        const isBlockedForDay = roomBlocks.some(b => day >= b.blockFrom && day <= b.blockTo);
        // A later maintenance block must not hide a reservation already stored.
        if (isBlockedForDay && !reservation) {
          occupancy[room.id].push("maintenance");
          continue;
        }
        // Room condition badges do not hide the reservation occupying a cell.

        if (reservation) {
          cellReservations[room.id][day] = reservation.id;
          const isGroupRes = groupReservationIds.has(reservation.id);
          if (reservation.status === "checked_out") {
            occupancy[room.id].push("checked_out");
          } else if (isGroupRes) {
            occupancy[room.id].push("group_blocked");
          } else if (reservation.status === "checked_in") {
            if (reservation.checkOutDate === todayStr) {
              occupancy[room.id].push("checkout_today");
            } else {
              occupancy[room.id].push("checked_in");
            }
          } else if (day === reservation.checkInDate && day === todayStr) {
            occupancy[room.id].push("checkin_today");
          } else if (reservation.status === "web_checkin") {
            occupancy[room.id].push("web_checkin");
          } else {
            occupancy[room.id].push("booked");
          }
        } else {
          occupancy[room.id].push("available");
        }
      }

      for (let dayIndex = 0; dayIndex < days.length; dayIndex++) {
        const day = days[dayIndex];
        const currentStatus = occupancy[room.id][dayIndex];
        if (currentStatus !== "available") continue;

        const nextDay = days[dayIndex + 1];
        if (nextDay) {
          const earlyRes = allReservations.find(r =>
            r.roomId === room.id &&
            !["checked_out", "cancelled", "no_show"].includes(r.status) &&
            r.checkInDate === nextDay &&
            !!r.earlyCheckIn
          );
          if (earlyRes) {
            occupancy[room.id][dayIndex] = "early_blocked";
            cellReservations[room.id][day] = earlyRes.id;
            continue;
          }
        }

        const lateRes = allReservations.find(r =>
          r.roomId === room.id &&
          !["checked_out", "cancelled", "no_show"].includes(r.status) &&
          r.checkOutDate === day &&
          !!r.lateCheckOut
        );
        if (lateRes) {
          occupancy[room.id][dayIndex] = "late_blocked";
          cellReservations[room.id][day] = lateRes.id;
        }
      }
    }

    const allBlocks = await db.select().from(groupRoomBlocks);
    const allRoomTypes = await db.select().from(roomTypes);
    const roomTypesMap = new Map(allRoomTypes.map(rt => [rt.id, rt]));
    const allReservationsFull = await db.select().from(reservations).where(
      ne(reservations.status, "cancelled")
    );
    
    const unassignedGroupBlocks: NonNullable<PlanningData["unassignedGroupBlocks"]> = [];
    const pendingRoomsById = new Map(allRooms.map(room => [room.id, room]));

    for (const group of allGroups) {
      if (group.status === "cancelled" || group.status === "finished") continue;
      const groupBlocks = allBlocks.filter(b => b.groupId === group.id);
      const groupLinks = allGroupLinks.filter(l => l.groupId === group.id);
      const linkedIds = new Set(groupLinks.map(link => link.reservationId));
      const reservationBlockIds: Record<string, string | null> = {};
      const conflictingReservationBlockIds: string[] = [];
      for (const link of groupLinks) {
        if (link.reservationId in reservationBlockIds &&
            reservationBlockIds[link.reservationId] !== (link.blockId || null)) {
          conflictingReservationBlockIds.push(link.reservationId);
        } else {
          reservationBlockIds[link.reservationId] = link.blockId || null;
        }
      }
      const allocation = summarizeGroupBlocks({
        ...group,
        blocks: groupBlocks,
        reservations: allReservationsFull.filter(row => linkedIds.has(row.id)).map(row => ({
          ...row,
          room: row.roomId ? pendingRoomsById.get(row.roomId) : undefined,
        })),
        reservationBlockIds,
        conflictingReservationBlockIds,
      });
      for (const block of groupBlocks) {
        const blockCheckIn = block.blockCheckInDate || group.checkInDate;
        const blockCheckOut = block.blockCheckOutDate || group.checkOutDate;
        
        if (blockCheckOut <= startDate || blockCheckIn >= endDate) continue;
        
        const assignedCount = block.quantity - allocation.byBlock[block.id].pendingRooms;
        
        if (assignedCount < block.quantity) {
          const rt = roomTypesMap.get(block.roomTypeId);
          unassignedGroupBlocks.push({
            blockId: block.id,
            groupId: group.id,
            groupName: group.name,
            groupCode: group.groupCode,
            groupColor: group.color || "#6366f1",
            roomTypeId: block.roomTypeId,
            roomTypeName: rt?.name || `Tipo no encontrado (${block.roomTypeId})`,
            roomTypeCode: rt?.code ?? null,
            quantity: block.quantity,
            assigned: assignedCount,
            checkIn: blockCheckIn,
            checkOut: blockCheckOut,
          });
        }
      }
    }

    const planningRooms = new Map(allRooms.map(room => [room.id, room]));
    const visibilityWarnings: NonNullable<PlanningData["visibilityWarnings"]> = [];
    for (const reservation of allReservations) {
      if (["checked_out", "no_show"].includes(reservation.status)) continue;
      const room = planningRooms.get(reservation.roomId);
      if (!room || room.isActive === false) visibilityWarnings.push({ reservationId: reservation.id, reservationCode: reservation.reservationCode,
        reason: room ? "inactive_room" : "missing_room" });
    }

    return {
      visibilityWarnings,
      rooms: allRooms,
      days,
      occupancy,
      groupBlocks: groupBlocksMap,
      cellGroupBlocks,
      reservations: reservationsMap,
      cellReservations,
      unassignedGroupBlocks,
    };
  }

  async getOTAChannels(): Promise<OTAChannelWithStats[]> {
    const channels = await db.select().from(otaChannels);
    const logs = await db.select().from(otaReservationLogs);

    return channels.map(channel => {
      const channelLogs = logs.filter(l => l.channelId === channel.id);
      return {
        ...channel,
        totalReservations: channelLogs.length,
        pendingSync: channelLogs.filter(l => l.status === "pending").length,
        totalRevenue: channelLogs.reduce((sum, l) => sum + parseFloat(l.totalAmount || "0"), 0),
        totalCommission: channelLogs.reduce((sum, l) => sum + parseFloat(l.commission || "0"), 0),
      };
    });
  }

  async getOTAChannel(id: string): Promise<OTAChannel | undefined> {
    const [channel] = await db.select().from(otaChannels).where(eq(otaChannels.id, id));
    return channel;
  }

  async createOTAChannel(channel: InsertOTAChannel): Promise<OTAChannel> {
    const [created] = await db.insert(otaChannels).values(channel as any).returning();
    return created;
  }

  async updateOTAChannel(id: string, channel: Partial<InsertOTAChannel>): Promise<OTAChannel | undefined> {
    const [updated] = await db.update(otaChannels).set(channel as any).where(eq(otaChannels.id, id)).returning();
    return updated;
  }

  async deleteOTAChannel(id: string): Promise<boolean> {
    const result = await db.delete(otaChannels).where(eq(otaChannels.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getOTAReservationLogs(channelId?: string): Promise<OTAReservationLogWithChannel[]> {
    let logs: OTAReservationLog[];
    if (channelId) {
      logs = await db.select().from(otaReservationLogs).where(eq(otaReservationLogs.channelId, channelId)).orderBy(desc(otaReservationLogs.createdAt));
    } else {
      logs = await db.select().from(otaReservationLogs).orderBy(desc(otaReservationLogs.createdAt));
    }
    const channels = await db.select().from(otaChannels);
    const channelsMap = new Map(channels.map(c => [c.id, c]));
    return logs.map(log => ({ ...log, channel: channelsMap.get(log.channelId)! }));
  }

  async getOTAReservationLog(id: string): Promise<OTAReservationLogWithChannel | undefined> {
    const [log] = await db.select().from(otaReservationLogs).where(eq(otaReservationLogs.id, id));
    if (!log) return undefined;
    const [channel] = await db.select().from(otaChannels).where(eq(otaChannels.id, log.channelId));
    return { ...log, channel };
  }

  async createOTAReservationLog(log: InsertOTAReservationLog): Promise<OTAReservationLog> {
    const [created] = await db.insert(otaReservationLogs).values(log as any).returning();
    return created;
  }

  async updateOTAReservationLog(id: string, log: Partial<InsertOTAReservationLog>): Promise<OTAReservationLog | undefined> {
    const [updated] = await db.update(otaReservationLogs).set(log as any).where(eq(otaReservationLogs.id, id)).returning();
    return updated;
  }

  async syncOTAReservation(logId: string, overrideTentativeGroupWarning = false): Promise<Reservation | undefined> {
    const [log] = await db.select().from(otaReservationLogs).where(eq(otaReservationLogs.id, logId));
    if (!log || log.status === "synced") return undefined;

    const [channel] = await db.select().from(otaChannels).where(eq(otaChannels.id, log.channelId));
    if (!channel) return undefined;

    const nameParts = log.guestName.split(" ");
    const firstName = nameParts[0] || "OTA";
    const lastName = nameParts.slice(1).join(" ") || "Guest";

    let [guest] = await db.select().from(guests).where(
      and(eq(guests.firstName, firstName), eq(guests.lastName, lastName))
    );
    if (!guest) {
      guest = await this.createGuest({ firstName, lastName });
    }

    let roomType: RoomType | undefined;
    if (log.roomTypeName) {
      [roomType] = await db.select().from(roomTypes).where(eq(roomTypes.name, log.roomTypeName));
    }
    if (!roomType) {
      [roomType] = await db.select().from(roomTypes).limit(1);
    }
    if (!roomType) return undefined;

    const candidateRooms = await db.select().from(rooms).where(eq(rooms.roomTypeId, roomType.id));
    let availableRoom: Room | undefined;
    for (const candidate of candidateRooms) {
      if (!isOperationalInventoryRoom(candidate) || candidate.status === "maintenance" || candidate.status === "oos") continue;
      if (!await this.checkOverbooking(candidate.id, log.checkInDate, log.checkOutDate)) {
        availableRoom = candidate;
        break;
      }
    }
    if (!availableRoom) return undefined;

    const checkIn = new Date(log.checkInDate);
    const checkOut = new Date(log.checkOutDate);
    const nights = Math.ceil((checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60 * 24));
    const inventoryConflict = await this.evaluateReservationInventory({
      roomTypeId: roomType.id,
      checkInDate: log.checkInDate,
      checkOutDate: log.checkOutDate,
      hasSpecificRoom: true,
      override: overrideTentativeGroupWarning,
    });
    if (inventoryConflict?.code === "GROUP_BLOCK_SHORTAGE" ||
        (inventoryConflict?.code === "GROUP_BLOCK_WARNING" && !overrideTentativeGroupWarning)) {
      const canOverride = inventoryConflict.code === "GROUP_BLOCK_WARNING";
      const error = canOverride
        ? "La reserva OTA consume cupos de grupos pendientes de asignar."
        : "La reserva OTA excede el inventario comprometido para grupos confirmados.";
      throw Object.assign(new Error(error), {
        statusCode: 409,
        response: { error, code: inventoryConflict.code, warning: inventoryConflict, canOverride },
      });
    }

    const reservation = await this.createReservation({
      _inventoryOverrideTentativeGroupWarning: overrideTentativeGroupWarning,
      reservationCode: await this.generateReservationCode(),
      guestId: guest.id,
      roomTypeId: roomType.id,
      roomId: availableRoom.id,
      ratePlanId: null,
      checkInDate: log.checkInDate,
      checkOutDate: log.checkOutDate,
      nights,
      baseRatePerNight: log.netAmount ? (parseFloat(log.netAmount) / nights).toFixed(2) : null,
      discountType: "none",
      discountValue: "0",
      finalRatePerNight: log.netAmount ? (parseFloat(log.netAmount) / nights).toFixed(2) : null,
      totalRoomAmount: log.netAmount,
      status: "confirmed",
      source: channel.channelType as any,
      otaChannelId: channel.id,
      externalReservationId: log.externalReservationId,
      numberOfGuests: 1,
      notes: `Reserva importada de ${channel.name}`,
      createdAt: new Date(),
      lastModifiedBy: null,
    } as any);

    await this.updateOTAReservationLog(logId, {
      status: "synced",
      internalReservationId: reservation.id,
      syncedAt: new Date(),
    });

    return reservation;
  }

  async getGroups(): Promise<GroupWithDetails[]> {
    const allGroups = await db.select().from(groups).orderBy(desc(groups.createdAt));
    if (allGroups.length === 0) return [];

    const allGroupIds = allGroups.map(g => g.id);

    // Bulk-fetch all blocks and links in 2 queries (instead of 2×N)
    const [allBlocks, allLinks, allRoomTypesList, allRatePlansList] = await Promise.all([
      db.select().from(groupRoomBlocks).where(inArray(groupRoomBlocks.groupId, allGroupIds)),
      db.select().from(groupReservationLinks).where(inArray(groupReservationLinks.groupId, allGroupIds)),
      db.select().from(roomTypes),
      db.select().from(ratePlans),
    ]);

    const roomTypeMap = new Map(allRoomTypesList.map(t => [t.id, t]));
    const ratePlanMap = new Map(allRatePlansList.map(p => [p.id, p]));

    // Bulk-fetch all linked reservations by status in 1 query (for assigned count + delete confirm)
    const allResIds = [...new Set(allLinks.map(l => l.reservationId))];
    const allResRows = allResIds.length > 0
      ? await db.select({ id: reservations.id, status: reservations.status, groupId: groupReservationLinks.groupId })
          .from(reservations)
          .innerJoin(groupReservationLinks, eq(groupReservationLinks.reservationId, reservations.id))
          .where(inArray(reservations.id, allResIds))
      : [];

    // Group-level maps
    const blocksByGroup = new Map<string, any[]>();
    const resByGroup = new Map<string, any[]>();
    for (const b of allBlocks) {
      if (!blocksByGroup.has(b.groupId)) blocksByGroup.set(b.groupId, []);
      blocksByGroup.get(b.groupId)!.push({
        ...b,
        roomType: roomTypeMap.get(b.roomTypeId),
        ratePlan: b.ratePlanId ? ratePlanMap.get(b.ratePlanId) : undefined,
      });
    }
    for (const r of allResRows) {
      if (!resByGroup.has(r.groupId)) resByGroup.set(r.groupId, []);
      resByGroup.get(r.groupId)!.push(r);
    }

    return allGroups.map(group => {
      const blocks = blocksByGroup.get(group.id) || [];
      const resRows = resByGroup.get(group.id) || [];
      const totalRooms = blocks.reduce((sum: number, b: any) => sum + b.quantity, 0);
      const assignedRooms = resRows.filter((r: any) => r.status !== "cancelled" && r.status !== "checked_out").length;
      // reservations array in list view only needs status (for delete confirm count)
      return { ...group, blocks, reservations: resRows as any[], totalRooms, assignedRooms };
    });
  }

  async getGroup(id: string): Promise<GroupWithDetails | undefined> {
    const [group] = await db.select().from(groups).where(eq(groups.id, id));
    if (!group) return undefined;
    return this.buildGroupWithDetails(group);
  }

  private async buildGroupWithDetails(group: Group): Promise<GroupWithDetails> {
    // Parallel: fetch blocks and reservation links
    const [blocks, links] = await Promise.all([
      this.getGroupBlocks(group.id),
      this.getGroupReservationLinks(group.id),
    ]);

    // Batch-fetch all linked reservations in one call (uses enrichReservations internally)
    // Deduplicate resIds to guard against duplicate groupReservationLinks entries
    const resIds = [...new Set(links.map(l => l.reservationId))];
    let reservationsList: ReservationWithDetails[] = [];
    if (resIds.length > 0) {
      const rawReservations = await db.select().from(reservations).where(inArray(reservations.id, resIds));
      reservationsList = await this.enrichReservations(rawReservations);

      // Rooming list needs named companions per room (see group-detail.tsx
      // printRoomingList / Rooming List dialog). reservation_companions is
      // the one real source — scoped by reservationId, so rooms/reservations
      // never mix. Excludes any row whose guestId matches the reservation's
      // own titular, guarding against the titular also appearing as its own
      // companion through a data inconsistency.
      const companionRows = await db.select().from(reservationCompanions)
        .where(inArray(reservationCompanions.reservationId, resIds))
        .orderBy(asc(reservationCompanions.createdAt));
      const companionsByReservation = new Map<string, typeof companionRows>();
      for (const c of companionRows) {
        if (!companionsByReservation.has(c.reservationId)) companionsByReservation.set(c.reservationId, []);
        companionsByReservation.get(c.reservationId)!.push(c);
      }
      reservationsList = reservationsList.map(r => ({
        ...r,
        companions: (companionsByReservation.get(r.id) ?? []).filter(c => !c.guestId || c.guestId !== r.guestId),
      }));
    }

    const totalRooms = blocks.reduce((sum, b) => sum + b.quantity, 0);
    const assignedRooms = reservationsList.filter(r => r.status !== "cancelled" && r.status !== "checked_out").length;
    const reservationBlockIds: Record<string,string|null> = {};
    const conflictingReservationBlockIds: string[] = [];
    for (const link of links) {
      if (link.reservationId in reservationBlockIds && reservationBlockIds[link.reservationId] !== (link.blockId || null)) conflictingReservationBlockIds.push(link.reservationId);
      else reservationBlockIds[link.reservationId] = link.blockId || null;
    }
    return { ...group, blocks, reservations: reservationsList, totalRooms, assignedRooms, reservationBlockIds, conflictingReservationBlockIds };
  }

  async createGroup(group: InsertGroup): Promise<Group> {
    const [created] = await db.insert(groups).values(group as any).returning();
    return created;
  }

  async updateGroupAtomic(id: string, input: AtomicGroupUpdateInput): Promise<AtomicGroupUpdateResult | undefined> {
    const reassignment = input.roomReassignments || {};
    const override = input.overrideTentativeGroupWarning === true;
    return withFinancialScopeLock(`group-invoice:${id}`, async () => {
      const owners = await db.select().from(groupReservationLinks).where(eq(groupReservationLinks.groupId, id));
      const unlocked = owners.map(l => l.reservationId).filter(id => !hasFinancialScopeLock(`folio-invoice:${id}`));
      return withReservationFinancialLocks(unlocked, () => db.transaction(async (tx) => {
      // This lock is deliberately transaction-scoped: every inventory mutation
      // (including room moves made by the group editor) serializes here.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('lodging-inventory-mutations'))`);
      const [before] = await tx.select().from(groups).where(eq(groups.id, id)).for("update");
      if (!before) return undefined;
      const date = (value: unknown) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value || "").slice(0, 10);
      const nextCheckIn = (input.patch.checkInDate as string | undefined) || date(before.checkInDate);
      const nextCheckOut = (input.patch.checkOutDate as string | undefined) || date(before.checkOutDate);
      if (nextCheckOut <= nextCheckIn) throw Object.assign(new Error("La fecha de check-out debe ser posterior al check-in."), { statusCode: 400 });

      const links = await tx.select().from(groupReservationLinks).where(eq(groupReservationLinks.groupId, id));
      const reservationIds = links.map(link => link.reservationId);
      const linked = reservationIds.length
        ? await tx.select().from(reservations).where(inArray(reservations.id, reservationIds)).for("update")
        : [];
      const datesChanged = nextCheckIn !== date(before.checkInDate) || nextCheckOut !== date(before.checkOutDate);
      if (datesChanged && linked.some(row => row.status === "checked_in")) {
        throw Object.assign(new Error("No se pueden cambiar las fechas mientras hay huéspedes en casa."), { statusCode: 409 });
      }
      const ownBlocks = await tx.select().from(groupRoomBlocks).where(eq(groupRoomBlocks.groupId, id));
      const stayDates = new Map(linked.map(row => {
        const link = links.find(l => l.reservationId === row.id);
        const block = ownBlocks.find(b => b.id === link?.blockId);
        return [row.id, datesChanged ? groupStayTarget(before, { checkInDate: nextCheckIn, checkOutDate: nextCheckOut }, row, block).dates
          : { checkInDate: row.checkInDate, checkOutDate: row.checkOutDate }];
      }));

      const targets = Object.entries(reassignment).filter(([, roomId]) => !!roomId) as Array<[string, string]>;
      if (new Set(targets.map(([, roomId]) => roomId)).size !== targets.length) {
        throw Object.assign(new Error("Dos reservas no pueden asignarse a la misma habitación."), { statusCode: 400 });
      }
      const roomsById = new Map((targets.length ? await tx.select().from(rooms).where(inArray(rooms.id, targets.map(([, roomId]) => roomId))) : []).map(room => [room.id, room]));
      const linkedById = new Map(linked.map(row => [row.id, row]));
      for (const [reservationId, roomId] of targets) {
        const row = linkedById.get(reservationId);
        if (!row) throw Object.assign(new Error(`Reserva ${reservationId} no pertenece a este grupo.`), { statusCode: 403 });
        if (row.status === "checked_in") throw Object.assign(new Error("No se puede reasignar una reserva en check-in."), { statusCode: 409 });
        const room = roomsById.get(roomId);
        if (!room) throw Object.assign(new Error(`Habitación destino ${roomId} no encontrada.`), { statusCode: 404 });
        if (room.roomTypeId !== row.roomTypeId) throw Object.assign(new Error(`La habitación ${room.roomNumber} no es del mismo tipo que la reserva.`), { statusCode: 400 });
        if (!isOperationalInventoryRoom(room) || room.status === "maintenance" || room.status === "oos") {
          throw Object.assign(new Error(`La habitación ${room.roomNumber} no está habilitada para asignaciones.`), {
            statusCode: 409,
            response: {
              error: `La habitación ${room.roomNumber} no está habilitada para asignaciones.`,
              code: "PHYSICAL_ROOM_UNAVAILABLE",
              canOverride: false,
            },
          });
        }
      }
      // Physical overlap is checked against the final room assignment, before
      // the first write. Group reservations are allowed to move together.
      const finalRoomByReservation = new Map(linked.map(row => [row.id, reassignment[row.id] || row.roomId]));
      const active = linked.filter(row => !["cancelled", "checked_out", "no_show"].includes(row.status));
      const finalRooms = active.map(row => finalRoomByReservation.get(row.id)).filter(Boolean);
      if (new Set(finalRooms).size !== finalRooms.length) {
        throw Object.assign(new Error("Dos reservas no pueden ocupar la misma habitación."), { statusCode: 409 });
      }
      const allOnRooms = active.length
        ? await tx.select().from(reservations).where(inArray(reservations.roomId, [...new Set(active.map(row => finalRoomByReservation.get(row.id)).filter(Boolean) as string[])]))
        : [];
      for (const row of active) {
        const roomId = finalRoomByReservation.get(row.id);
        if (!roomId) continue;
        const dates = stayDates.get(row.id)!;
        const conflict = allOnRooms.some(other => other.id !== row.id
          && other.roomId === roomId && !reservationIds.includes(other.id)
          && !["cancelled", "checked_out", "no_show"].includes(other.status)
          && other.checkInDate < dates.checkOutDate && other.checkOutDate > dates.checkInDate);
        if (conflict) throw Object.assign(new Error(`La habitación destino ya no está disponible en esas fechas.`), { statusCode: 409 });
      }
      const finalRoomIds = [...new Set(finalRooms as string[])];
      if (datesChanged && finalRoomIds.length) {
        const assignedRooms = await tx.select().from(rooms).where(inArray(rooms.id, finalRoomIds));
        if (assignedRooms.some(room => !isOperationalInventoryRoom(room) || ["maintenance", "oos"].includes(room.status)))
          throw Object.assign(new Error("Una habitación asignada ya no está habilitada. Elegí una alternativa antes de cambiar fechas."), { statusCode: 409 });
      }
      const unavailable = finalRoomIds.length ? await tx.select().from(maintenanceBlocks).where(inArray(maintenanceBlocks.roomId, finalRoomIds)) : [];
      for (const row of active) {
        const dates = stayDates.get(row.id)!;
        if (unavailable.some(block => block.roomId === finalRoomByReservation.get(row.id) && block.blockFrom < dates.checkOutDate && block.blockTo > dates.checkInDate))
          throw Object.assign(new Error("La habitación tiene un bloqueo de mantenimiento en las nuevas fechas."), { statusCode: 409 });
      }

      // Validate group inventory from the same transaction snapshot.
      const allGroups = await tx.select().from(groups);
      const blocks = await tx.select().from(groupRoomBlocks);
      const allReservations = await tx.select().from(reservations);
      const allGroupLinks = await tx.select().from(groupReservationLinks);
      const groupByReservation = new Map(allGroupLinks.map(link => [link.reservationId, link.groupId]));
      const targetRoomTypeIds = [...new Set(blocks.filter(block => block.groupId === id).map(block => block.roomTypeId))];
      const targetRoomTypes = targetRoomTypeIds.length
        ? await tx.select({ id: roomTypes.id, name: roomTypes.name }).from(roomTypes).where(inArray(roomTypes.id, targetRoomTypeIds))
        : [];
      const roomTypeNameById = new Map(targetRoomTypes.map(roomType => [roomType.id, roomType.name]));
      for (const roomTypeId of targetRoomTypeIds) {
        const inventoryRooms = await tx.select({
          id: rooms.id,
          roomNumber: rooms.roomNumber,
          isActive: rooms.isActive,
          isVirtual: rooms.isVirtual,
          status: rooms.status,
        }).from(rooms).where(eq(rooms.roomTypeId, roomTypeId));
        const roomCount = inventoryRooms.filter(room =>
          isOperationalInventoryRoom(room) &&
          room.status !== "maintenance" &&
          room.status !== "oos"
        ).length;
        const isCancellingGroup = String(input.patch.status || "") === "cancelled";
        const conflict = evaluateGroupInventory({
          roomTypeId, checkIn: nextCheckIn, checkOut: nextCheckOut, operationalInventory: roomCount,
          groups: allGroups.map(group => group.id === id ? { ...group, checkInDate: nextCheckIn, checkOutDate: nextCheckOut, status: String(input.patch.status || group.status) } : group) as any,
          blocks,
          reservations: allReservations.map(row => ({
            ...row, ...(stayDates.get(row.id) || {}), roomId: finalRoomByReservation.get(row.id) || row.roomId,
            status: isCancellingGroup && reservationIds.includes(row.id) ? "cancelled" : row.status,
            groupId: groupByReservation.get(row.id),
          })) as any,
          contextGroupId: id,
          // This validates the group's existing commitments, not a new reservation.
          candidateUnits: 0,
        });
        if (conflict && (!conflict.canOverride || !override)) {
          const detailedConflict = { ...conflict, roomTypeName: roomTypeNameById.get(roomTypeId) || roomTypeId };
          throw Object.assign(new Error("El compromiso del grupo excede el inventario operativo."), { statusCode: 409, response: { error: "El compromiso del grupo excede el inventario operativo.", code: conflict.code, warning: detailedConflict, canOverride: conflict.canOverride } });
        }
      }

      let datePlan: Awaited<ReturnType<typeof planGroupStayDates>> | undefined;
      if (datesChanged) {
        if (!input.dateChangeConfirmation || !/^[a-f0-9]{64}$/.test(input.dateChangeConfirmation.fingerprint))
          throw Object.assign(new Error("Revisá y confirmá la vista previa de noches e importes antes de cambiar fechas."), { statusCode: 409, response: { error: "Revisá y confirmá la vista previa de noches e importes antes de cambiar fechas.", code: "GROUP_DATE_PREVIEW_REQUIRED" } });
        datePlan = await planGroupStayDates(tx, { group: before, linked, links, blocks: ownBlocks }, {
          checkInDate: nextCheckIn, checkOutDate: nextCheckOut, status: input.patch.status || before.status,
          roomReassignments: reassignment, addedRates: input.dateChangeConfirmation.addedRates,
        });
        if (!datePlan.preview.canConfirm || datePlan.preview.fingerprint !== input.dateChangeConfirmation.fingerprint)
          throw Object.assign(new Error("La cuenta, las fechas o las tarifas cambiaron. Volvé a revisar la vista previa antes de guardar."), { statusCode: 409, response: { error: "La cuenta, las fechas o las tarifas cambiaron. Volvé a revisar la vista previa antes de guardar.", code: "GROUP_DATE_PREVIEW_STALE" } });
      }

      const safePatch: Record<string, unknown> = { ...input.patch };
      delete (safePatch as any)._inventoryOverrideTentativeGroupWarning;
      delete (safePatch as any).id;
      delete (safePatch as any).createdAt;
      const [updated] = await tx.update(groups).set(safePatch as any).where(eq(groups.id, id)).returning();
      if (!updated) return undefined;
      let writes = 1;
      if (input.failAfterFirstWrite) throw new Error("test-only atomic group failure");
      let propagatedCount = 0;
      for (const row of linked) {
        if (["cancelled", "checked_out", "no_show"].includes(row.status)) continue;
        const patch: Record<string, unknown> = {};
        if (datePlan?.patches.has(row.id)) Object.assign(patch, datePlan.patches.get(row.id), { lastModifiedBy: input.actor?.id || row.lastModifiedBy });
        if (reassignment[row.id]) {
          patch.roomId = reassignment[row.id]; patch.roomTypeId = roomsById.get(reassignment[row.id]!)!.roomTypeId;
        }
        if (String(input.patch.status) === "cancelled") patch.status = "cancelled";
        if (Object.keys(patch).length) {
          await tx.update(reservations).set(patch as any).where(eq(reservations.id, row.id));
          if (datePlan?.patches.has(row.id)) await tx.execute(sql`INSERT INTO reservation_changelog(reservation_id,operador,tipo,descripcion)
            VALUES(${row.id},${input.actor?.name || 'Sistema'},'fechas',${`Reprogramación grupal confirmada: ${row.checkInDate} → ${row.checkOutDate} ($${row.totalRoomAmount}) a ${patch.checkInDate} → ${patch.checkOutDate} ($${patch.totalRoomAmount}). Noches y precios actualizados juntos; cobros conservados.`})`);
          if (patch.status === "cancelled") await archiveCancelledReservationFolio(row.id, "Cancelación de grupo", tx);
          propagatedCount++; writes++;
        }
      }
      const affectedRooms = new Set<string>();
      for (const row of linked) { if (row.roomId) affectedRooms.add(row.roomId); const next = reassignment[row.id]; if (next) affectedRooms.add(next); }
      for (const roomId of affectedRooms) {
        const [room] = await tx.select().from(rooms).where(eq(rooms.id, roomId)).for("update");
        if (!room || ["maintenance", "oos"].includes(room.status)) continue;
        const occupants = await tx.select({ id: reservations.id }).from(reservations)
          .where(and(eq(reservations.roomId, roomId), not(inArray(reservations.status, ["cancelled", "checked_out", "no_show"]))));
        const today = getArgentinaOperationalParts().date;
        const inHouse = occupants.length > 0 && (await tx.select({ id: reservations.id }).from(reservations)
          .where(and(eq(reservations.roomId, roomId), lte(reservations.checkInDate, today), gt(reservations.checkOutDate, today), not(inArray(reservations.status, ["cancelled", "checked_out", "no_show"]))))).length > 0;
        await tx.update(rooms).set({ status: inHouse ? "occupied" : "available" }).where(eq(rooms.id, roomId));
      }
      if (input.patch.name !== undefined) {
        await tx.update(guests).set({ firstName: String(input.patch.name), lastName: "" }).where(eq(guests.codigo, `GROUP-${id}`));
      }
      if (datePlan) await tx.execute(sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,timestamp)
        VALUES(${input.actor?.id || null},${input.actor?.name || 'Sistema'},'update','groups','group',${id},'Fechas, noches y precios grupales actualizados tras confirmar vista previa',
        ${JSON.stringify({ fingerprint: datePlan.preview.fingerprint, before: { checkInDate: before.checkInDate, checkOutDate: before.checkOutDate }, preview: datePlan.preview,
          reservations: linked.filter(r => datePlan!.patches.has(r.id)).map(r => ({ id: r.id, before: { checkInDate: r.checkInDate, checkOutDate: r.checkOutDate, nights: r.nights, totalRoomAmount: r.totalRoomAmount, baseRatePerNight: r.baseRatePerNight, finalRatePerNight: r.finalRatePerNight, discountType: r.discountType, discountValue: r.discountValue, pricingScheme: r.pricingScheme, nightlyPricing: r.nightlyPricing, pricingRevision: r.pricingRevision }, after: datePlan!.patches.get(r.id) })) })},now())`);
      return { ...updated, propagatedCount };
      }));
    });
  }

  async updateGroup(id: string, group: Partial<InsertGroup>): Promise<Group | undefined> {
    const overrideSoft = (group as any)._inventoryOverrideTentativeGroupWarning === true;
    const safeData: Record<string, any> = {};
    for (const [key, value] of Object.entries(group)) {
      if (["id", "createdAt", "groupCode", "_inventoryOverrideTentativeGroupWarning"].includes(key) || value === undefined) continue;
      safeData[key] = value;
    }
    if (Object.keys(safeData).length === 0) return undefined;
    const current = await this.getGroup(id);
    if (current && ((safeData.checkInDate !== undefined && safeData.checkInDate !== current.checkInDate) || (safeData.checkOutDate !== undefined && safeData.checkOutDate !== current.checkOutDate)))
      throw Object.assign(new Error("Usá Editar grupo y confirmá la vista previa de noches e importes para cambiar fechas."), { statusCode: 409 });
    if (current && (safeData.status !== undefined || safeData.checkInDate !== undefined || safeData.checkOutDate !== undefined)) {
      const nextStatus = safeData.status || current.status;
      if (["confirmed", "inhouse"].includes(nextStatus)) {
        const conflict = await this.validateGroupInventory(id, nextStatus, undefined, {
          checkInDate: safeData.checkInDate || current.checkInDate,
          checkOutDate: safeData.checkOutDate || current.checkOutDate,
        });
        if (conflict) {
          const canOverride = conflict.code === "GROUP_BLOCK_WARNING";
          if (!(canOverride && overrideSoft)) {
            throw Object.assign(new Error("El compromiso del grupo excede el inventario operativo"), { statusCode: 409, response: { error: "El compromiso del grupo excede el inventario operativo", code: conflict.code, warning: conflict, canOverride } });
          }
        }
      }
    }
    const [updated] = await db.update(groups).set(safeData).where(eq(groups.id, id)).returning();
    return updated;
  }

  async deleteGroup(id: string): Promise<boolean> {
    // 1. Get all linked reservations
    const links = await db.select().from(groupReservationLinks).where(eq(groupReservationLinks.groupId, id));

    // 2. Cancel each linked reservation and free its room
    for (const link of links) {
      const [res] = await db.select().from(reservations).where(eq(reservations.id, link.reservationId));
      if (res) {
        // Only cancel if not already checked_out
        if (res.status !== "checked_out") {
          await db.update(reservations)
            .set({ status: "cancelled" })
            .where(eq(reservations.id, res.id));
          await archiveCancelledReservationFolio(res.id, "Cancelación de grupo");
        }
        // Free the room (set to available) if it was held/occupied by this reservation
        if (res.roomId) {
          await db.update(rooms)
            .set({ status: "available" })
            .where(eq(rooms.id, res.roomId));
        }
      }
    }

    // 3. Delete group sub-records (charges, payments, blocks, links)
    await db.delete(groupCharges).where(eq(groupCharges.groupId, id));
    await db.delete(groupPayments).where(eq(groupPayments.groupId, id));
    await db.delete(groupRoomBlocks).where(eq(groupRoomBlocks.groupId, id));
    await db.delete(groupReservationLinks).where(eq(groupReservationLinks.groupId, id));

    // 4. Delete the group itself
    const result = await db.delete(groups).where(eq(groups.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  generateGroupCode(): string {
    const now = Date.now();
    const random = Math.floor(Math.random() * 1000);
    return `GRP-${now}-${random}`;
  }

  async getGroupBlocks(groupId: string): Promise<GroupRoomBlockWithDetails[]> {
    const blocks = await db.select().from(groupRoomBlocks).where(eq(groupRoomBlocks.groupId, groupId));
    const types = await db.select().from(roomTypes);
    const plans = await db.select().from(ratePlans);
    const typesMap = new Map(types.map(t => [t.id, t]));
    const plansMap = new Map(plans.map(p => [p.id, p]));
    return blocks.map(b => ({
      ...b,
      roomType: typesMap.get(b.roomTypeId)!,
      ratePlan: b.ratePlanId ? plansMap.get(b.ratePlanId) : undefined,
    }));
  }

  async createGroupBlock(block: InsertGroupRoomBlock, options?: { overrideTentativeGroupWarning?: boolean }): Promise<GroupRoomBlock> {
    return this.withInventoryMutationLock(async () => {
      const [created] = await db.insert(groupRoomBlocks).values(block as any).returning();
      const group = await this.getGroup(created.groupId);
      if (group && ["tentative", "blocked", "confirmed", "inhouse"].includes(group.status)) {
        const conflict = await this.validateGroupInventory(created.groupId, group.status, created);
        if (conflict && !(conflict.code === "GROUP_BLOCK_WARNING" && options?.overrideTentativeGroupWarning)) {
          await db.delete(groupRoomBlocks).where(eq(groupRoomBlocks.id, created.id));
          throw Object.assign(new Error("El bloque grupal excede el inventario operativo"), { statusCode: 409, response: { error: "El bloque grupal excede el inventario operativo", code: conflict.code, warning: conflict, canOverride: conflict.code === "GROUP_BLOCK_WARNING" } });
        }
      }
      return created;
    });
  }

  async updateGroupBlock(id: string, block: Partial<InsertGroupRoomBlock>, options?: { overrideTentativeGroupWarning?: boolean }): Promise<GroupRoomBlock | undefined> {
    return this.withInventoryMutationLock(async () => {
      const [before] = await db.select().from(groupRoomBlocks).where(eq(groupRoomBlocks.id, id));
      const [updated] = await db.update(groupRoomBlocks).set(block as any).where(eq(groupRoomBlocks.id, id)).returning();
      if (updated) {
        const group = await this.getGroup(updated.groupId);
        if (group && ["tentative", "blocked", "confirmed", "inhouse"].includes(group.status)) {
          const conflict = await this.validateGroupInventory(updated.groupId, group.status, updated);
          if (conflict && !(conflict.code === "GROUP_BLOCK_WARNING" && options?.overrideTentativeGroupWarning)) {
            await db.update(groupRoomBlocks).set(before as any).where(eq(groupRoomBlocks.id, id));
            throw Object.assign(new Error("El bloque grupal excede el inventario operativo"), { statusCode: 409, response: { error: "El bloque grupal excede el inventario operativo", code: conflict.code, warning: conflict, canOverride: conflict.code === "GROUP_BLOCK_WARNING" } });
          }
        }
      }
      return updated;
    });
  }

  async deleteGroupBlock(id: string): Promise<boolean> {
    return db.transaction(async (tx) => {
      const block = await tx.execute(sql`
        SELECT group_id
        FROM group_room_blocks
        WHERE id = ${id}
        FOR UPDATE
      `);
      const groupId = (block.rows[0] as any)?.group_id;
      if (!groupId) return false;
      // recordGroupPayment locks this same row before it writes a parent
      // receipt. Holding it makes the activity check and block deletion one
      // decision relative to incoming group collections.
      await tx.execute(sql`
        SELECT id FROM groups
        WHERE id = ${groupId}
        FOR UPDATE
      `);
      const activity = await tx.execute(sql`
        SELECT (
          EXISTS (SELECT 1 FROM group_payments WHERE group_id = ${groupId})
          OR EXISTS (SELECT 1 FROM sales_invoices WHERE group_id = ${groupId})
        ) AS has_financial_activity
      `);
      if ((activity.rows[0] as any)?.has_financial_activity) {
        throw Object.assign(
          new Error("No se puede eliminar el bloqueo: el grupo ya tiene cobros o comprobantes fiscales registrados."),
          { statusCode: 409 },
        );
      }
      const result = await tx.delete(groupRoomBlocks).where(eq(groupRoomBlocks.id, id));
      return (result.rowCount ?? 0) > 0;
    });
  }

  async getGroupReservationLinks(groupId: string): Promise<GroupReservationLink[]> {
    return db.select().from(groupReservationLinks).where(eq(groupReservationLinks.groupId, groupId));
  }

  async createGroupReservationLink(link: InsertGroupReservationLink): Promise<GroupReservationLink> {
    const [created] = await db.insert(groupReservationLinks).values(link as any).returning();
    return created;
  }

  async assignRoomToGroup(
    groupId: string,
    roomId: string,
    guestFirstName: string,
    guestLastName: string,
    options?: {
      checkInDate?: string;
      checkOutDate?: string;
      agreedRate?: string;
      ratePlanId?: string | null;
      guestId?: string | null;
      canonicalRoomTypeId?: string;
      blockId?: string;
      overrideTentativeGroupWarning?: boolean;
    }
  ): Promise<Reservation | undefined> {
    const [group] = await db.select().from(groups).where(eq(groups.id, groupId));
    if (!group) return undefined;

    const [room] = await db.select().from(rooms).where(eq(rooms.id, roomId));
    if (!room) return undefined;
    if (!isOperationalInventoryRoom(room) || ["maintenance", "oos"].includes(room.status)) {
      const error = "La habitación no está habilitada para asignaciones.";
      throw Object.assign(new Error(error), { statusCode: 409, response: { error, code: "PHYSICAL_ROOM_UNAVAILABLE", canOverride: false } });
    }
    if (options?.canonicalRoomTypeId && room.roomTypeId !== options.canonicalRoomTypeId) {
      throw new Error("La habitación no corresponde al tipo del bloque");
    }

    const blocks = await this.getGroupBlocks(groupId);
    const canonicalRoomTypeId = options?.canonicalRoomTypeId || room.roomTypeId;
    const sameTypeBlocks=blocks.filter(b=>b.roomTypeId===canonicalRoomTypeId);
    const datedMatches=sameTypeBlocks.filter(b=>(!options?.checkInDate || (b.blockCheckInDate||group.checkInDate)<=options.checkInDate) && (!options?.checkOutDate || (b.blockCheckOutDate||group.checkOutDate)>=options.checkOutDate));
    const matchingBlock = options?.blockId ? sameTypeBlocks.find(b=>b.id===options.blockId) : datedMatches[0];
    if(options?.blockId && !matchingBlock)throw new Error('El bloque no pertenece a este grupo y categoría.');

    const checkInDate = options?.checkInDate || matchingBlock?.blockCheckInDate || group.checkInDate;
    const checkOutDate = options?.checkOutDate || matchingBlock?.blockCheckOutDate || group.checkOutDate;
    if(options?.blockId && matchingBlock) {
      const {summarizeGroupBlocks,compatibleGroupBlocks}=await import('@shared/groupBlockAssignments');
      const detail=(await this.getGroup(groupId))!;
      const candidate={id:'new',status:'confirmed',roomTypeId:canonicalRoomTypeId,checkInDate,checkOutDate};
      if(!compatibleGroupBlocks(detail,candidate,false).some(b=>b.id===matchingBlock.id))throw new Error('Las fechas no corresponden al bloque elegido.');
      const summary=summarizeGroupBlocks(detail).byBlock[matchingBlock.id];
      if(summary.reviewReservationIds.length)throw new Error('Hay asignaciones por revisar en este bloque antes de agregar otra habitación.');
      if(summary.reservations.length>=matchingBlock.quantity)throw new Error('El bloque elegido ya tiene todos sus cupos asignados.');
    }
    const agreedRate = options?.agreedRate || matchingBlock?.agreedRate || "0";
    const ratePlanId = options?.ratePlanId !== undefined ? options.ratePlanId : (matchingBlock?.ratePlanId || null);

    const checkIn = new Date(checkInDate);
    const checkOut = new Date(checkOutDate);
    const nights = Math.ceil((checkOut.getTime() - checkIn.getTime()) / (1000 * 60 * 60 * 24));

    // Verify no overbooking conflict before creating reservation
    const hasConflict = await this.checkOverbooking(roomId, checkInDate, checkOutDate, undefined);
    if (hasConflict) {
      throw new Error(`La habitación ${room.roomNumber} ya tiene una reserva en esas fechas`);
    }
    const inventoryConflict = await this.evaluateReservationInventory({
      roomTypeId: canonicalRoomTypeId,
      checkInDate,
      checkOutDate,
      contextGroupId: groupId,
      hasSpecificRoom: true,
      override: options?.overrideTentativeGroupWarning === true,
    });
    if (inventoryConflict && !(inventoryConflict.code === "GROUP_BLOCK_WARNING" && options?.overrideTentativeGroupWarning)) {
      const error = "La asignación consume cupos de grupos pendientes de asignar.";
      throw Object.assign(new Error(error), { statusCode: 409, response: { error, code: inventoryConflict.code, warning: inventoryConflict, canOverride: inventoryConflict.canOverride } });
    }

    let guest: Guest | undefined;
    if (options?.guestId) {
      guest = await this.getGuest(options.guestId);
      if (!guest || guest.codigo?.startsWith("GROUP-")) {
        throw new Error("El huésped seleccionado no es válido");
      }
    } else {
      // A new guest is created only when the caller explicitly omits guestId.
      guest = await this.createGuest({ firstName: guestFirstName, lastName: guestLastName });
    }

    const reservation = await this.createReservation({
      _inventoryContextGroupId: groupId,
      _inventoryOverrideTentativeGroupWarning: options?.overrideTentativeGroupWarning === true,
      reservationCode: `G${group.groupCode}-${room.roomNumber}`,
      guestId: guest.id,
      roomTypeId: canonicalRoomTypeId,
      roomId: room.id,
      ratePlanId,
      checkInDate,
      checkOutDate,
      nights,
      baseRatePerNight: agreedRate,
      discountType: "none",
      discountValue: "0",
      finalRatePerNight: agreedRate,
      totalRoomAmount: (parseFloat(agreedRate) * nights).toFixed(2),
      status: "confirmed",
      source: "empresa",
      otaChannelId: null,
      externalReservationId: null,
      numberOfGuests: 1,
      notes: `Grupo: ${group.name}`,
      createdAt: new Date(),
      lastModifiedBy: null,
    } as any);

    await this.createGroupReservationLink({
      groupId,
      reservationId: reservation.id,
      blockId: options?.blockId || (datedMatches.length===1 ? matchingBlock?.id : null) || null,
    });

    return reservation;
  }

  // ─── Group Folio (Cargos y Pagos Grupales) ───────────────────────────────

  async createGroupCharge(charge: InsertGroupCharge): Promise<GroupCharge> {
    const [created] = await db.insert(groupCharges).values(charge as any).returning();
    return created;
  }

  async getGroupCharges(groupId: string): Promise<GroupCharge[]> {
    return db.select().from(groupCharges).where(eq(groupCharges.groupId, groupId)).orderBy(desc(groupCharges.createdAt));
  }

  async deleteGroupCharge(id: string): Promise<boolean> {
    const result = await db.delete(groupCharges).where(eq(groupCharges.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async createGroupPayment(payment: InsertGroupPayment): Promise<GroupPayment> {
    const [created] = await db.insert(groupPayments).values(payment as any).returning();
    return created;
  }

  /**
   * Records one received group payment and its room-level allocations atomically.
   * The parent row in group_payments is the only financial movement; rows in
   * payments are traceable allocations and must never be added again to a total.
   */
  async recordGroupPayment(input: {
    roomInvoiceBatchId?: string;
    expectedCashShift?: {id:string;openedBy:string};
    creditAdvanceAuthorization?: import("@shared/groupCreditAdvance").GroupCreditAdvanceConfirmation & { userId: string };
    paymentRequest?: import("./reservationPaymentRequest").ReservationPaymentRequest;
    groupId: string;
    destination: GroupPaymentDestination;
    paymentRows: Array<{ method: string; amount: string; reference?: string; retention?: GroupRetentionSummary | null; retentions?: GroupRetention[] }>;
    date: string;
    reference?: string | null;
    distribution: string;
    distributionDetail: Record<string, number>;
    receivedBy?: string | null;
    notes?: string | null;
    cashLabel?: string | null;
    receiptType?: string | null;
    billingEntityType?: "company" | "agency" | null;
    billingEntityId?: string | null;
    receiverDetails?: Record<string, string | undefined> | null;
    concepts?: Array<{ description: string; amount: number }> | null;
    invoiceData?: Record<string, any> | null;
    invoiceTotal?: number | null;
    settlementBreakdown?: {
      documentTotal: number;
      appliedAdvances: number;
      newCollection: number;
    } | null;
    closeReservationIds?: string[];
  }): Promise<{ groupPayment: GroupPayment; reservationPayments: Payment[]; closedReservations?: { processed: number; checkedIn: number; confirmed: number } }> {
    assertFinancialSchemaReady();
    input = { ...input, paymentRows: normalizeGroupPaymentRows(input.paymentRows) };
    const invalid = (message: string) => Object.assign(new Error(message), { statusCode: 400 });
    const cents = (value: number | string) => Math.round((parseFloat(String(value)) || 0) * 100);
    const splitAcrossCapacities = (total: number, capacities: number[]) => {
      let remainingTotal = total;
      let remainingCapacity = capacities.reduce((sum, amount) => sum + amount, 0);
      return capacities.map((capacity, index) => {
        const amount = index === capacities.length - 1
          ? remainingTotal
          : Math.min(capacity, Math.round((remainingTotal * capacity) / remainingCapacity));
        remainingTotal -= amount;
        remainingCapacity -= capacity;
        return amount;
      });
    };

    return db.transaction(async (tx) => {
      if(input.paymentRequest){
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`group-account-request:${input.paymentRequest.id}`}))`);
        const previous=await getGroupPaymentRequest(input.paymentRequest,input.groupId,tx);
        if(previous)return previous;
      }
      if(input.expectedCashShift) {
        const shift=(await tx.execute(sql`SELECT status,opened_by,auto_creado FROM cash_shifts WHERE id=${input.expectedCashShift.id} FOR UPDATE`)).rows[0] as any;
        if(!shift||shift.status!=='open'||shift.auto_creado||shift.opened_by!==input.expectedCashShift.openedBy)
          throw Object.assign(new Error('El turno de Caja cambió. Actualizá su estado antes de registrar el cobro grupal.'),{statusCode:409});
      }
      // Serialize all collection attempts for the same group before validating
      // balances. This is what prevents two open dialogs from accepting the
      // same remaining saldo.
      const lock = await tx.execute(sql`
        SELECT id, name FROM groups WHERE id = ${input.groupId} FOR UPDATE
      `);
      if (!lock.rows[0]) throw Object.assign(new Error("Grupo no encontrado"), { statusCode: 404 });
      await assertRoomBatchPayment(tx,input.roomInvoiceBatchId,input.groupId,input.paymentRequest);

      let creditAdvanceAudit: Record<string, unknown> | undefined;
      let creditAdvanceActor: { id: string; username: string } | undefined;
      if (input.creditAdvanceAuthorization) {
        const confirmation = parseGroupCreditAdvanceConfirmation(input.creditAdvanceAuthorization);
        const actor = await tx.execute(sql`
          SELECT u.id, u.username FROM system_users u
          JOIN role_permissions rp ON rp.role = u.role AND rp.resource_key = ${GROUP_CREDIT_ADVANCE_PERMISSION}
          WHERE u.id = ${input.creditAdvanceAuthorization.userId} AND u.is_active = 'true'
          FOR SHARE OF u
        `);
        creditAdvanceActor = actor.rows[0] as any;
        if (!creditAdvanceActor) throw Object.assign(new Error("No tenés permiso para aceptar anticipos superiores al saldo del grupo."), { statusCode: 403 });
        if (input.destination !== "master_folio" || !["none", "sin_comprobante"].includes(input.receiptType || "")
          || input.invoiceData || input.closeReservationIds?.length
          || !supportsGroupCreditAdvance(input.paymentRows.map(row => ({ ...row, method: normalizeToSpanishPaymentMethod(row.method) })))) {
          throw invalid("El saldo a favor requiere un Anticipo al Folio Maestro, sin cierre de habitaciones ni retenciones, con efectivo, transferencia o tarjeta.");
        }
        // Never reserve some instruments for group charges while declaring the
        // rest reusable. The whole receipt remains explicitly unassigned.
        if (Object.keys(input.distributionDetail || {}).some(key => key !== "__unassigned__")) {
          throw invalid("El anticipo con saldo a favor debe quedar sin asignar a habitaciones.");
        }
        input = { ...input, creditAdvanceAuthorization: { ...confirmation, userId: creditAdvanceActor!.id } };
      }

      let linkedInvoice: any = null;
      if (input.invoiceData) {
        const invoiceId = Number(input.invoiceData.id);
        if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
          throw invalid("La factura confirmada no tiene un identificador válido.");
        }
        const invoiceRows = await tx.execute(sql`
          SELECT id, group_id, group_payment_id, estado, tipo_comprobante, monto_total, items,
                 group_payment_intent, reconciliation_status, reconciliation_error,
                 reconciliation_updated_at,
                 cliente_razon_social, cliente_cuit, cliente_dni
          FROM sales_invoices
          WHERE id = ${invoiceId}
          FOR UPDATE
        `);
        linkedInvoice = invoiceRows.rows[0] as any;
        if (!linkedInvoice || linkedInvoice.group_id !== input.groupId || linkedInvoice.estado !== "emitida") {
          throw Object.assign(new Error("La factura confirmada no pertenece a este grupo o todavía no fue emitida."), { statusCode: 409 });
        }
        const receiptToInvoiceType: Record<string, string> = {
          factura_a: "FA",
          factura_b: "FB",
          factura_mipyme_a: "FM",
          factura_mipyme_b: "FMB",
          factura_t: "FT",
        };
        const expectedInvoiceType = receiptToInvoiceType[String(input.receiptType || "").toLowerCase()];
        if (!expectedInvoiceType || linkedInvoice.tipo_comprobante !== expectedInvoiceType) {
          throw invalid("El tipo de la factura confirmada no coincide con el comprobante elegido.");
        }
        if (input.invoiceTotal != null
          && cents(linkedInvoice.monto_total || 0) !== cents(input.invoiceTotal || 0)) {
          throw invalid("El total de la factura confirmada no coincide con los conceptos del cobro.");
        }
        const normalizeDocument = (value: unknown) => String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const normalizeName = (value: unknown) => String(value || "").trim().replace(/\s+/g, " ").toUpperCase();
        const receiver = input.receiverDetails || {};
        if (receiver.cuit && normalizeDocument(linkedInvoice.cliente_cuit) !== normalizeDocument(receiver.cuit)) {
          throw invalid("El CUIT de la factura no coincide con el receptor del cobro.");
        }
        if (!receiver.cuit && receiver.dni && normalizeDocument(linkedInvoice.cliente_dni) !== normalizeDocument(receiver.dni)) {
          throw invalid("El DNI de la factura no coincide con el receptor del cobro.");
        }
        if (!receiver.cuit && !receiver.dni && receiver.razonSocial
          && normalizeName(linkedInvoice.cliente_razon_social) !== normalizeName(receiver.razonSocial)) {
          throw invalid("El receptor de la factura no coincide con el receptor del cobro.");
        }
        if (linkedInvoice.group_payment_id) {
          const [existingPayment] = await tx.select()
            .from(groupPayments)
            .where(and(
              eq(groupPayments.id, String(linkedInvoice.group_payment_id)),
              eq(groupPayments.groupId, input.groupId),
              eq(groupPayments.invoiceId, invoiceId),
            ))
            .limit(1);
          if (!existingPayment) {
            throw Object.assign(new Error("La factura ya fue reclamada por otro cobro grupal."), { statusCode: 409 });
          }
          if (linkedInvoice.reconciliation_status === "pendiente" && linkedInvoice.group_payment_intent) {
            await tx.update(salesInvoices)
              .set({
                reconciliationStatus: "conciliada",
                reconciliationError: null,
                reconciliationUpdatedAt: new Date(),
              })
              .where(eq(salesInvoices.id, Number(linkedInvoice.id)));
          }
          const reservationPayments = await tx.select()
            .from(payments)
            .where(eq(payments.groupPaymentId, existingPayment.id));
          return { groupPayment: existingPayment, reservationPayments };
        }
      }

      const rows = input.paymentRows.filter((row) => cents(row.amount) + cents(row.retention?.monto || 0) > 0);
      if (input.concepts != null && !Array.isArray(input.concepts)) {
        throw invalid("Los conceptos del cobro deben ser una lista válida.");
      }
      const receiptConcepts = input.concepts || [];
      // A retención (IIBB/Ganancias) withheld by the payer settles part of the
      // debt without moving cash, so — like the single-reservation Prefactura
      // flow — every balance/allocation check below must treat the row's
      // *gross* value (cash + retención) as what the payer is crediting; the
      // cash-only amount would leave the retained portion permanently
      // unsettled and desync from the route-level allocation, which is
      // already computed on the gross total.
      const grossRowCents = rows.map((row) => {
        const retentionCents = row.retention && row.method !== "cuenta_corriente"
          ? Math.round((row.retention.monto || 0) * 100)
          : 0;
        return cents(row.amount) + retentionCents;
      });
      const receivedCents = grossRowCents.reduce((sum, value) => sum + value, 0);
      if (receivedCents <= 0) throw invalid("El monto debe ser positivo");
      const rawBreakdown = input.settlementBreakdown;
      let settlementBreakdown = rawBreakdown ? {
        documentTotal: cents(rawBreakdown.documentTotal) / 100,
        appliedAdvances: cents(rawBreakdown.appliedAdvances) / 100,
        newCollection: cents(rawBreakdown.newCollection) / 100,
      } : {
        documentTotal: linkedInvoice ? cents(linkedInvoice.monto_total || 0) / 100 : receivedCents / 100,
        appliedAdvances: linkedInvoice
          ? Math.max(0, cents(linkedInvoice.monto_total || 0) - receivedCents) / 100
          : 0,
        newCollection: receivedCents / 100,
      };
      const documentCents = cents(settlementBreakdown.documentTotal);
      const advanceCents = cents(settlementBreakdown.appliedAdvances);
      const newCollectionCents = cents(settlementBreakdown.newCollection);
      if (documentCents <= 0 || advanceCents < 0 || advanceCents > documentCents
        || newCollectionCents !== receivedCents
        || (!linkedInvoice && (documentCents !== receivedCents || advanceCents !== 0))
        || (linkedInvoice && documentCents !== cents(linkedInvoice.monto_total || 0))
        || (linkedInvoice && newCollectionCents < documentCents - advanceCents)) {
        throw invalid("El desglose del comprobante, anticipos y cobro nuevo no coincide con el cobro registrado.");
      }
      let hasAuthoritativeIntent = false;
      if (linkedInvoice?.group_payment_intent) {
        let intent = linkedInvoice.group_payment_intent;
        if (typeof intent === "string") {
          try {
            intent = JSON.parse(intent);
          } catch {
            throw Object.assign(new Error("La intención fiscal confirmada no contiene un desglose válido."), { statusCode: 409 });
          }
        }
        const intended = intent?.body?.settlementBreakdown;
        if (intended) {
          hasAuthoritativeIntent = true;
          settlementBreakdown = reconcileGroupPaymentIntentSettlement(
            intended,
            settlementBreakdown,
            receivedCents / 100,
          );
        }
      }
      if (linkedInvoice && !hasAuthoritativeIntent) {
        const priorLedger = await tx.execute(sql`
          SELECT
            COALESCE((
              SELECT SUM(gp.amount::numeric)
              FROM group_payments gp
              WHERE gp.group_id = ${input.groupId}
            ), 0) AS collected,
            COALESCE((
              SELECT SUM(GREATEST(
                si.monto_total::numeric - COALESCE(si.monto_acreditado::numeric, 0),
                0
              ))
              FROM sales_invoices si
              WHERE si.group_id = ${input.groupId}
                AND si.id <> ${Number(linkedInvoice.id)}
                AND si.tipo_comprobante IN ('FA', 'FB', 'FC', 'FM', 'FMB', 'FT')
                AND si.estado IN ('emitida', 'autorizacion_pendiente')
            ), 0) AS invoiced
        `);
        const prior = priorLedger.rows[0] as any;
        const authoritativeAdvanceCents = Math.min(
          documentCents,
          Math.max(0, cents(prior?.collected) - cents(prior?.invoiced)),
        );
        if (rawBreakdown && advanceCents !== authoritativeAdvanceCents) {
          throw Object.assign(new Error("El anticipo informado no coincide con el ledger financiero del grupo."), { statusCode: 409 });
        }
        settlementBreakdown = {
          documentTotal: documentCents / 100,
          appliedAdvances: authoritativeAdvanceCents / 100,
          newCollection: receivedCents / 100,
        };
      }
      const hasCuentaCorriente = rows.some((row) => row.method === "cuenta_corriente");
      if (hasCuentaCorriente && (!input.billingEntityType || !input.billingEntityId)) {
        throw invalid("Seleccione la empresa o agencia para el pago por cuenta corriente.");
      }

      if (input.destination === "group_distribution") {
        // Recheck the aggregate operational debt while holding the group lock.
        // Parent group payments are receipts; their room rows are allocations,
        // so only direct/unparented room payments are added separately.
        const operational = await tx.execute(sql`
          SELECT
            COALESCE((
              SELECT SUM(r.total_room_amount::numeric)
              FROM reservations r
              JOIN group_reservation_links l ON l.reservation_id = r.id
              WHERE l.group_id = ${input.groupId} AND r.status <> 'cancelled'
            ), 0) AS accommodation,
            COALESCE((
              SELECT SUM(c.amount::numeric)
              FROM charges c
              JOIN reservations r ON r.id = c.reservation_id
              JOIN group_reservation_links l ON l.reservation_id = r.id
              WHERE l.group_id = ${input.groupId}
                AND r.status <> 'cancelled'
                AND c.status <> 'anulado'
            ), 0) AS extras,
            COALESCE((
              SELECT SUM(c.amount::numeric)
              FROM group_charges c
              WHERE c.group_id = ${input.groupId}
            ), 0) AS group_charges,
            COALESCE((
              SELECT SUM(gp.amount::numeric)
              FROM group_payments gp
              WHERE gp.group_id = ${input.groupId}
            ), 0) AS parent_paid,
            COALESCE((
              SELECT SUM(p.amount::numeric)
              FROM payments p
              JOIN reservations r ON r.id = p.reservation_id
              JOIN group_reservation_links l ON l.reservation_id = r.id
              LEFT JOIN group_payments gp
                ON gp.id = p.group_payment_id AND gp.group_id = ${input.groupId}
              WHERE l.group_id = ${input.groupId}
                AND r.status <> 'cancelled'
                AND p.status <> 'anulado'
                AND gp.id IS NULL
            ), 0) AS direct_paid
        `);
        const totals = operational.rows[0] as any;
        const debtCents = cents(totals.accommodation) + cents(totals.extras) + cents(totals.group_charges)
          - cents(totals.parent_paid) - cents(totals.direct_paid);
        if (receivedCents > debtCents) {
          throw invalid(`El cobro supera el saldo grupal disponible de $${Math.max(0, debtCents) / 100}.`);
        }
      }

      if (input.destination === "master_folio") {
        // This calculation must live under the group row lock. Route-level
        // previews are helpful for the UI but cannot safely decide whether a
        // second, simultaneous collection still fits the balance.
        const master = await tx.execute(sql`
          SELECT
            COALESCE((
              SELECT SUM(r.total_room_amount::numeric)
              FROM reservations r
              JOIN group_reservation_links l ON l.reservation_id = r.id
              WHERE l.group_id = ${input.groupId}
                AND r.status <> 'cancelled'
            ), 0) AS accommodation,
            COALESCE((
              SELECT SUM(c.amount::numeric)
              FROM group_charges c
              WHERE c.group_id = ${input.groupId}
            ), 0) AS group_charges,
            COALESCE((
              SELECT SUM(c.amount::numeric)
              FROM charges c
              JOIN reservations r ON r.id = c.reservation_id
              JOIN group_reservation_links l ON l.reservation_id = r.id
              WHERE l.group_id = ${input.groupId}
                AND r.status <> 'cancelled'
                AND c.status <> 'anulado'
            ), 0) AS extras,
            COALESCE((
              SELECT SUM(p.amount::numeric)
              FROM group_payments p
              WHERE p.group_id = ${input.groupId}
                AND (p.destination = 'master_folio' OR p.distribution = 'master_folio')
            ), 0) AS master_parent_paid,
            COALESCE((
              SELECT SUM(value) FROM (
                SELECT p.amount::numeric AS value
                FROM payments p
                JOIN group_reservation_links l ON l.reservation_id = p.reservation_id
                WHERE l.group_id = ${input.groupId}
                  AND p.group_payment_id IS NULL
                  AND p.status <> 'anulado'
                UNION ALL
                SELECT gp.amount::numeric AS value
                FROM group_payments gp
                WHERE gp.group_id = ${input.groupId}
                  AND gp.destination IS DISTINCT FROM 'master_folio'
                  AND gp.distribution IS DISTINCT FROM 'master_folio'
              ) financial_receipts
            ), 0) AS direct_all_paid,
            COALESCE((
              SELECT SUM(LEAST(r.total_room_amount::numeric, GREATEST(0,
                COALESCE((
                  SELECT SUM(p.amount::numeric)
                  FROM payments p
                  WHERE p.reservation_id = r.id
                    AND p.status <> 'anulado'
                    AND p.group_payment_id IS NULL
                ), 0) + COALESCE((
                  SELECT SUM(
                    CASE WHEN gp.distribution_detail ? r.id
                      THEN (gp.distribution_detail ->> r.id)::numeric
                      ELSE 0
                    END
                  )
                  FROM group_payments gp
                  WHERE gp.group_id = ${input.groupId}
                    AND gp.destination IS DISTINCT FROM 'master_folio'
                    AND gp.distribution IS DISTINCT FROM 'master_folio'
                ), 0) - COALESCE((
                  SELECT SUM(c.amount::numeric)
                  FROM charges c
                  WHERE c.reservation_id = r.id AND c.status <> 'anulado'
                ), 0)
              )))
              FROM reservations r
              JOIN group_reservation_links l ON l.reservation_id = r.id
              WHERE l.group_id = ${input.groupId} AND r.status <> 'cancelled'
            ), 0) AS direct_accommodation_paid,
            COALESCE((
              SELECT master_folio_config FROM groups WHERE id = ${input.groupId}
            ), 'accommodation') AS config
        `);
        const totals = master.rows[0] as any;
        const masterTotalCents = cents(totals.accommodation) + cents(totals.group_charges)
          + cents(totals.extras);
        // Parent receipts and independent room payments each reduce the
        // consolidated account once; their room allocations are not new money.
        const scopedDirectCents = cents(totals.direct_all_paid);
        const totalReceivedCents = cents(totals.master_parent_paid) + scopedDirectCents;
        const availableCents = masterTotalCents - totalReceivedCents;
        if (input.creditAdvanceAuthorization) {
          if (input.creditAdvanceAuthorization.expectedBalanceCents !== availableCents) {
            throw Object.assign(new Error("El saldo del grupo cambió. Actualizá el Folio Maestro y volvé a confirmar el anticipo y su saldo a favor."), { statusCode: 409 });
          }
          if (receivedCents <= availableCents) throw invalid("Este cobro no supera el saldo; registralo como un anticipo habitual.");
          if (cents(input.distributionDetail.__unassigned__ || 0) !== receivedCents) {
            throw invalid("El anticipo completo debe quedar sin asignar a habitaciones.");
          }
          creditAdvanceAudit = {
            reason: input.creditAdvanceAuthorization.reason,
            balanceBeforeCents: availableCents, receivedCents,
            balanceAfterCents: availableCents - receivedCents,
            ...groupCreditAdvanceSummary(availableCents, receivedCents),
            unassignedCents: receivedCents,
          };
        } else if (receivedCents > availableCents) {
          throw invalid(`El cobro supera el saldo disponible del Folio Maestro de $${Math.max(0, availableCents) / 100}. Para registrar saldo a favor se requiere permiso y confirmación explícita.`);
        }
      }

      const allocations = Object.entries(input.distributionDetail || {})
        .map(([reservationId, amount]) => ({ reservationId, cents: cents(amount) }))
        .filter((allocation) => allocation.cents > 0);
      const allocatedCents = allocations.reduce((sum, allocation) => sum + allocation.cents, 0);
      if (allocatedCents !== receivedCents) {
        throw invalid("La distribución debe coincidir exactamente con el importe recibido.");
      }
      if (input.destination === "group_distribution" && allocations.some((allocation) => allocation.reservationId.startsWith("__"))) {
        throw invalid("Un Pago Grupal solo puede distribuirse entre habitaciones activas del grupo.");
      }
      if (receiptConcepts.length > 0) {
        const conceptCents = receiptConcepts.map((concept) => {
          const amountCents = cents((concept as any)?.amount);
          if (!String((concept as any)?.description || "").trim() || amountCents <= 0) {
            throw invalid("Cada concepto del cobro debe incluir una descripción e importe positivo.");
          }
          return amountCents;
        });
        const conceptsTotalCents = conceptCents.reduce((sum, amount) => sum + amount, 0);
        if (!linkedInvoice && conceptsTotalCents !== receivedCents) {
          throw invalid("Los conceptos del cobro deben coincidir exactamente con el importe recibido.");
        }
        if (input.destination === "master_folio" && receiptConcepts.length !== 1) {
          throw invalid("El Folio Maestro debe persistir un único concepto global.");
        }
        if (input.destination === "group_distribution") {
          if (receiptConcepts.length !== allocations.length) {
            throw invalid("Un Pago Grupal debe persistir un concepto por cada habitación distribuida.");
          }
          if (!linkedInvoice && conceptCents.some((amount, index) => amount !== allocations[index].cents)) {
            throw invalid("Los importes de los conceptos deben coincidir con la distribución por habitación.");
          }
        }
      }
      // Build one rounded matrix for methods × destinations. Splitting every
      // destination independently can turn a one-cent card amount into two
      // cents across two rooms. This preserves both row (method) and column
      // (destination) totals exactly. grossRowCents (cash + retención per
      // row) was computed above, alongside receivedCents.
      const allocationByMethod = new Map<string, number[]>();
      let remainingAllocationCents = allocations.map((allocation) => allocation.cents);
      rows.forEach((row, methodIndex) => {
        const rowCents = grossRowCents[methodIndex];
        const split = methodIndex === rows.length - 1
          ? [...remainingAllocationCents]
          : splitAcrossCapacities(rowCents, remainingAllocationCents);
        allocationByMethod.set(`${methodIndex}`, split);
        remainingAllocationCents = remainingAllocationCents.map((amount, index) => amount - split[index]);
      });

      // When a row's gross amount is split across several rooms (group
      // distribution), the retención must be split in the same proportion so
      // each room payment's note reflects its own neto/retención share
      // instead of the row's full retención.
      const retentionByMethod = new Map<string, GroupRetention[][]>();
      rows.forEach((row, methodIndex) => {
        if (!row.retention || row.method === "cuenta_corriente") return;
        const grossSplit = allocationByMethod.get(`${methodIndex}`) || [];
        retentionByMethod.set(`${methodIndex}`, splitGroupRetentions(row.retention, grossSplit));
      });

      // A retención withheld on the portion of the payment allocated to a
      // "__"-prefixed target (Folio Maestro balance, group charges) has no
      // room-level payments.notes to live on. Without capturing it here it
      // is silently dropped instead of just being recorded elsewhere, so
      // accumulate it per tipo and persist it directly on the group_payments
      // row below.
      const unassignedRetentionCents = new Map<string, number>();
      allocations.forEach((allocation, allocationIndex) => {
        if (!allocation.reservationId.startsWith("__")) return;
        rows.forEach((row, methodIndex) => {
          if (!row.retention || row.method === "cuenta_corriente") return;
          for (const item of retentionByMethod.get(`${methodIndex}`)?.[allocationIndex] || []) {
            const shareCents = cents(item.monto);
            unassignedRetentionCents.set(item.tipo, (unassignedRetentionCents.get(item.tipo) || 0) + shareCents);
          }
        });
      });
      const retentionDetail = Array.from(unassignedRetentionCents.entries())
        .map(([tipo, centsAmount]) => ({ tipo, monto: centsAmount / 100 }))
        .filter((entry) => entry.monto > 0);

      const closeReservationIds = Array.from(new Set((input.closeReservationIds || []).filter(Boolean)));
      const reservationIds = Array.from(new Set([
        ...allocations
          .map((allocation) => allocation.reservationId)
          .filter((reservationId) => !reservationId.startsWith("__")),
        ...closeReservationIds,
      ]));

      const reservationDetails = new Map<string, {
        reservationCode: string | null;
        guestName: string;
        roomNumber: string | null;
        status: string;
        roomId: string | null;
        balanceCents: number;
      }>();
      if (reservationIds.length > 0) {
        const activeReservations = await tx.execute(sql`
          SELECT r.id, r.reservation_code, r.status, r.room_id,
                 r.total_room_amount::numeric AS accommodation,
                 rm.room_number,
                 COALESCE(NULLIF(TRIM(CONCAT_WS(' ', g.first_name, g.last_name)), ''), 'Huésped') AS guest_name,
                 COALESCE((
                   SELECT SUM(c.amount::numeric)
                   FROM charges c
                   WHERE c.reservation_id = r.id
                     AND c.status <> 'anulado'
                 ), 0) AS extras,
                 COALESCE((
                   SELECT SUM(p.amount::numeric)
                   FROM payments p
                   WHERE p.reservation_id = r.id
                     AND p.status <> 'anulado'
                 ), 0) AS paid
          FROM reservations r
          JOIN group_reservation_links l ON l.reservation_id = r.id
          LEFT JOIN guests g ON g.id = r.guest_id
          LEFT JOIN rooms rm ON rm.id = r.room_id
          WHERE l.group_id = ${input.groupId}
            AND r.id IN (${sql.join(reservationIds.map((id) => sql`${id}`), sql`, `)})
            AND r.status IN ('confirmed', 'checked_in')
          ORDER BY r.id
          FOR UPDATE OF r
        `);
        const balances = new Map((activeReservations.rows as any[]).map((row) => [
          row.id,
          cents(Number(row.accommodation || 0) + Number(row.extras || 0) - Number(row.paid || 0)),
        ]));
        for (const row of activeReservations.rows as any[]) {
          reservationDetails.set(row.id, {
            reservationCode: row.reservation_code || null,
            guestName: row.guest_name || "Huésped",
            roomNumber: row.room_number || null,
            status: row.status,
            roomId: row.room_id || null,
            balanceCents: balances.get(row.id) || 0,
          });
        }

        if (balances.size !== reservationIds.length) {
          throw invalid("Una de las habitaciones ya no está activa para recibir este cobro.");
        }
        // Every room allocation, regardless of collection destination, must
        // fit the current room balance. This also closes the race where a
        // direct group collection lands after a master dialog was opened.
        for (const allocation of allocations) {
          if (allocation.reservationId.startsWith("__")) continue;
          const available = balances.get(allocation.reservationId) ?? 0;
          if (allocation.cents > available) {
            throw invalid("La distribución supera el saldo pendiente de una habitación. Actualice el folio e inténtelo nuevamente.");
          }
        }
      }

      const confirmedInvoiceConcepts = linkedInvoice
        ? (Array.isArray(linkedInvoice.items) ? linkedInvoice.items : [])
            .map((item: any) => ({
              description: String(item?.descripcion || item?.description || "").trim(),
              amount: cents(item?.subtotal ?? (Number(item?.precioUnitario || 0) * Number(item?.cantidad || 1))) / 100,
            }))
            .filter((item: any) => item.description && cents(item.amount) > 0)
        : [];
      if (linkedInvoice) {
        const inputConceptCents = receiptConcepts.reduce((sum, concept) => sum + cents(concept.amount), 0);
        const confirmedConceptCents = confirmedInvoiceConcepts.reduce((sum: number, concept: any) => sum + cents(concept.amount), 0);
        if (inputConceptCents !== confirmedConceptCents || confirmedConceptCents !== cents(linkedInvoice.monto_total || 0)) {
          throw invalid("Los conceptos del cobro no coinciden con el snapshot confirmado de la factura.");
        }
      }
      // sales_invoices.items remains the immutable fiscal snapshot. The
      // group-payment receipt has a separate presentation contract: its
      // concepts were normalized by the API according to the payment
      // destination and must not be replaced by the invoice's breakdown.

      const [groupPayment] = await tx.insert(groupPayments).values({
        groupId: input.groupId,
        amount: (receivedCents / 100).toFixed(2),
        method: rows.length === 1 ? rows[0].method : "varios",
        date: input.date,
        reference: input.reference || null,
        distribution: input.distribution,
        distributionDetail: Object.fromEntries(allocations.map((allocation) => [allocation.reservationId, allocation.cents / 100])),
        receivedBy: input.receivedBy || null,
        notes: input.notes || null,
        receiptType: input.receiptType || null,
        billingEntityType: input.billingEntityType || null,
        billingEntityId: input.billingEntityId || null,
        paymentMethodDetail: rows,
        concepts: receiptConcepts.length > 0 ? receiptConcepts : null,
        destination: input.destination,
        receiverDetails: input.receiverDetails || null,
        retentionDetail: retentionDetail.length > 0 ? retentionDetail : null,
        settlementBreakdown,
        settlementBreakdownStatus: "captured_at_settlement",
        settlementBreakdownNote: "Desglose capturado al confirmar el cobro.",
        invoiceId: linkedInvoice ? Number(linkedInvoice.id) : null,
        invoiceRef: linkedInvoice ? JSON.stringify(input.invoiceData) : null,
      } as any).returning();

      if(input.paymentRequest)await tx.execute(sql`INSERT INTO group_account_operations(id,fingerprint,group_id,group_payment_id) VALUES(${input.paymentRequest.id},${input.paymentRequest.fingerprint},${input.groupId},${groupPayment.id})`);

      if (linkedInvoice) {
        const reconciliationUpdate = linkedInvoice.group_payment_intent
          ? {
              reconciliationStatus: "conciliada",
              reconciliationError: null,
              reconciliationUpdatedAt: new Date(),
            }
          : {};
        const [claimedInvoice] = await tx.update(salesInvoices)
          .set({
            groupPaymentId: groupPayment.id,
            ...reconciliationUpdate,
          })
          .where(and(
            eq(salesInvoices.id, Number(linkedInvoice.id)),
            eq(salesInvoices.groupId, input.groupId),
            sql`${salesInvoices.groupPaymentId} IS NULL`,
          ))
          .returning({ id: salesInvoices.id });
        if (!claimedInvoice) {
          throw Object.assign(new Error("La factura fue reclamada por otra operación. Actualice la pantalla."), { statusCode: 409 });
        }
      }

      // Caja is part of the same economic event as the parent receipt. Do not
      // commit a group payment and attempt this later: a failed movement would
      // otherwise leave an invisible collection. Retentions are not cash and
      // Cuenta Corriente is represented by account_movements, so neither gets
      // a cash_movements row.
      const cashRows = rows.filter((row) => row.method !== "cuenta_corriente" && cents(row.amount) > 0);
      if (cashRows.length > 0) {
        const openShift = await tx.execute(sql`
          SELECT id FROM cash_shifts
          WHERE ${inArray(cashShifts.area, getCashShiftAreaVariants("reception"))} AND status = 'open'
          ORDER BY opened_at DESC, id ASC
          LIMIT 1
          FOR UPDATE
        `);
        const shiftId = (openShift.rows[0] as any)?.id;
        if (!shiftId) {
          throw Object.assign(new Error("No hay un turno de recepción abierto para registrar el cobro."), { statusCode: 409 });
        }
        // Each tender row is a distinct Caja movement so cash, cards and
        // transfers remain reconcilable. They all link to the one parent
        // receipt; room-level payment rows below are allocations only.
        for (const row of cashRows) {
          await tx.insert(cashMovements).values({
            id: randomUUID(),
            shiftId,
            area: "reception",
            sourceType: "group_payment",
            sourceId: input.groupId,
            sourceLabel: input.cashLabel || input.reference || "Pago grupal",
            paymentMethod: row.method,
            amount: (cents(row.amount) / 100).toFixed(2),
            movementType: "income",
            registeredBy: input.receivedBy || null,
            receiptType: input.receiptType || null,
            paymentId: groupPayment.id,
            receiptNumber: sql<string>`nextval('cash_movements_receipt_number_seq'::regclass)::text`,
          } as any).returning();
        }
      }

      const reservationPayments: Payment[] = [];
      for (const [allocationIndex, allocation] of allocations.entries()) {
        for (const [methodIndex, row] of rows.entries()) {
          const appliedCents = allocationByMethod.get(`${methodIndex}`)?.[allocationIndex] || 0;
          if (appliedCents <= 0) continue;
          const amount = (appliedCents / 100).toFixed(2);
          const isRoomAllocation = !allocation.reservationId.startsWith("__");
          const reservation = reservationDetails.get(allocation.reservationId);
          if (!isRoomAllocation) {
            // Master-folio group charges have no room payment to create, but
            // a credit-account portion still needs a receivable ledger entry.
            if (row.method === "cuenta_corriente") {
              await tx.insert(accountMovements).values({
                entityType: input.billingEntityType!,
                entityId: input.billingEntityId!,
                date: input.date,
                type: "cargo",
                description: `Pago Folio Maestro — ${input.reference || "Cargo grupal"}`,
                amount,
                groupPaymentId: groupPayment.id,
                reference: row.reference || input.reference || "Pago Folio Maestro",
                paymentMethod: row.method,
                area: "grupos",
              } as any);
            }
            continue;
          }
          // A retención withheld by the payer (e.g. a company deducting IIBB
          // or Ganancias when paying by transfer) settles this room's balance
          // even though the cash received is smaller than the applied amount.
          // Stored in the same { retencion: { tipo, monto, neto } } shape the
          // single-reservation billing flow already writes, so any future
          // reader of payments.notes keeps working unchanged.
          const retained = groupRetentionSummary(retentionByMethod.get(`${methodIndex}`)?.[allocationIndex] || []);
          const retentionShareCents = cents(retained?.monto || 0);
          const notes = retentionShareCents > 0
            ? JSON.stringify({ retencion: { ...retained, neto: (appliedCents - retentionShareCents) / 100 } })
            : null;
          const [created] = await tx.insert(payments).values({
            reservationId: allocation.reservationId,
            amount,
            method: row.method,
            reference: row.reference || input.reference || "Pago grupal",
            date: input.date,
            billingTarget: row.method === "cuenta_corriente" ? input.billingEntityType : "guest",
            groupPaymentId: groupPayment.id,
            notes,
          } as any).returning();
          reservationPayments.push(created);
          if (row.method === "cuenta_corriente") {
            await tx.insert(accountMovements).values({
              entityType: input.billingEntityType!,
              entityId: input.billingEntityId!,
              date: input.date,
              type: "cargo",
              description: `${input.destination === "master_folio" ? "Pago Folio Maestro" : "Pago grupal"} — Hab. ${reservation?.roomNumber || allocation.reservationId}`,
              amount,
              groupPaymentId: groupPayment.id,
              reservationId: allocation.reservationId,
              reservationCode: reservation?.reservationCode || null,
              guestName: reservation?.guestName || "Huésped",
              reference: row.reference || input.reference || "Pago grupal",
              paymentMethod: row.method,
              area: "grupos",
            } as any);
          }
        }
      }

      let closedReservations: { processed: number; checkedIn: number; confirmed: number } | undefined;
      if (closeReservationIds.length > 0) {
        const allocationCentsById = new Map(allocations.map((allocation) => [allocation.reservationId, allocation.cents]));
        for (const reservationId of closeReservationIds) {
          const reservation = reservationDetails.get(reservationId);
          if (!reservation) {
            throw invalid("Una de las habitaciones elegidas ya no está activa en este grupo.");
          }
          if ((allocationCentsById.get(reservationId) || 0) !== reservation.balanceCents) {
            throw invalid("Para cerrar una habitación, su asignación debe cubrir exactamente el saldo pendiente.");
          }
        }

        let checkedIn = 0;
        let confirmed = 0;
        const groupName = String((lock.rows[0] as any).name || input.groupId);
        for (const reservationId of closeReservationIds) {
          const reservation = reservationDetails.get(reservationId)!;
          const wasCheckedIn = reservation.status === "checked_in";
          await tx.update(reservations).set({ status: "checked_out" }).where(eq(reservations.id, reservationId));
          await tx.insert(reservationChangelog).values({
            reservationId,
            fecha: new Date(),
            operador: input.receivedBy || "sistema",
            tipo: wasCheckedIn ? "checkout_grupal_dirigido" : "cierre_confirmada_grupal",
            descripcion: wasCheckedIn
              ? `Check-out dirigido con pago centralizado. Grupo: ${groupName}.`
              : `Cierre dirigido sin check-in con pago centralizado. Grupo: ${groupName}.`,
          });
          if (wasCheckedIn && reservation.roomId) {
            await tx.update(rooms).set({ status: "dirty" }).where(eq(rooms.id, reservation.roomId));
            await tx.insert(housekeepingTasks).values({
              id: randomUUID(),
              roomId: reservation.roomId,
              taskType: "checkout_clean",
              priority: "high",
              status: "pending",
              notes: `Check-out grupal dirigido (pago centralizado) — ${groupName}`,
              scheduledDate: getArgentinaToday(),
              createdAt: new Date(),
            } as any);
            checkedIn++;
          } else {
            confirmed++;
          }
        }
        const active = await tx.execute(sql`
          SELECT 1
          FROM reservations r
          JOIN group_reservation_links l ON l.reservation_id = r.id
          WHERE l.group_id = ${input.groupId}
            AND r.status IN ('confirmed', 'checked_in')
          LIMIT 1
        `);
        if (!active.rows[0]) {
          await tx.update(groups).set({ status: "finished" as any }).where(eq(groups.id, input.groupId));
        }
        closedReservations = { processed: closeReservationIds.length, checkedIn, confirmed };
      }

      if (creditAdvanceAudit && creditAdvanceActor) {
        await tx.insert(auditLogs).values({
          userId: creditAdvanceActor.id, userName: creditAdvanceActor.username,
          action: "create", module: "groups", entityType: "group_payment", entityId: groupPayment.id,
          description: "Anticipo de grupo con saldo a favor autorizado",
          details: JSON.stringify({ groupId: input.groupId, ...creditAdvanceAudit }), timestamp: new Date(),
        });
      }
      return { groupPayment, reservationPayments, closedReservations };
    });
  }

  async getGroupPayments(groupId: string): Promise<GroupPayment[]> {
    return db.select().from(groupPayments).where(eq(groupPayments.groupId, groupId)).orderBy(desc(groupPayments.createdAt));
  }

  async transferChargeToGroup(chargeId: string, groupId: string): Promise<GroupCharge> {
    const [srcCharge] = await db.select().from(charges).where(eq(charges.id, chargeId));
    if (!srcCharge) throw new Error("Cargo no encontrado");
    if (srcCharge.billingTransfers?.length || srcCharge.description.includes("[selected-transfer:")) {
      throw Object.assign(new Error("El cargo tiene unidades transferidas. Revisá su distribución desde Prefactura."), { statusCode: 409 });
    }
    const [created] = await db.insert(groupCharges).values({
      groupId,
      description: `[Transferido] ${srcCharge.description}`,
      amount: srcCharge.amount,
      date: srcCharge.date,
      category: srcCharge.category,
      billingTarget: "group",
      reservationId: srcCharge.reservationId,
      createdBy: srcCharge.createdBy,
    } as any).returning();
    return created;
  }

  // Single, batched read of the per-reservation facts (accommodation, active
  // charges, active payments) that back the group folio, the master folio and
  // the group invoice summary. Every one of those views must derive its
  // totals from this same filtered data set (active reservations only,
  // non-"anulado" charges/payments, totalRoomAmount as the accommodation
  // source) so they can never disagree about what is actually owed.
  async getGroupReservationLedger(groupId: string): Promise<GroupReservationLedgerLine[]> {
    const group = await this.getGroup(groupId);
    if (!group) throw new Error("Grupo no encontrado");

    const activeReservations = group.reservations.filter((r: any) => r.status !== "cancelled");
    const resIds = activeReservations.map((r: any) => r.id).filter(Boolean);

    const [allResCharges, allResPayments] = await Promise.all([
      resIds.length > 0
        ? db.select().from(charges).where(inArray(charges.reservationId, resIds))
        : Promise.resolve([]),
      resIds.length > 0
        ? db.select().from(payments).where(inArray(payments.reservationId, resIds))
        : Promise.resolve([]),
    ]);

    const chargesMap = new Map<string, Charge[]>();
    for (const c of allResCharges) {
      if (!chargesMap.has(c.reservationId!)) chargesMap.set(c.reservationId!, []);
      chargesMap.get(c.reservationId!)!.push(c);
    }
    const paymentsMap = new Map<string, Payment[]>();
    for (const p of allResPayments) {
      if (!paymentsMap.has(p.reservationId!)) paymentsMap.set(p.reservationId!, []);
      paymentsMap.get(p.reservationId!)!.push(p);
    }

    return activeReservations.map((res: any) => {
      const resCharges = (chargesMap.get(res.id) || []).filter((c: any) => c.status !== "anulado");
      const resPayments = (paymentsMap.get(res.id) || []).filter((p: any) => p.status !== "anulado");
      const accommodationTotal = parseFloat(res.totalRoomAmount || "0");
      const extrasTotal = resCharges.reduce((s: number, c: any) => s + parseFloat(c.amount), 0);
      const paymentsTotal = resPayments.reduce((s: number, p: any) => s + parseFloat(p.amount), 0);
      return {
        reservationId: res.id,
        reservationCode: res.reservationCode || "",
        guestName: (res.guest as any)?.tipoPersona === "juridica"
          ? (res.guest?.firstName || "")
          : `${res.guest?.lastName || ""} ${res.guest?.firstName || ""}`.trim(),
        roomNumber: res.room?.roomNumber || "-",
        status: res.status,
        nights: res.nights || 0,
        accommodationTotal,
        charges: resCharges,
        extrasTotal,
        payments: resPayments,
        paymentsTotal,
      };
    });
  }

  async getGroupFolio(groupId: string): Promise<GroupFolioData> {
    return withReadOnlyDatabaseTransaction(async () => {
    const group = await this.getGroup(groupId);
    if (!group) throw new Error("Grupo no encontrado");

    const activeReservations = group.reservations.filter((r: any) => r.status !== "cancelled");
    const resIds = activeReservations.map((r: any) => r.id).filter(Boolean);

    // Batch-fetch everything in parallel — no per-reservation queries
    const [gCharges, gPayments, ledgerLines, billing] = await Promise.all([
      this.getGroupCharges(groupId),
      this.getGroupPayments(groupId),
      this.getGroupReservationLedger(groupId),
      getGroupInvoiceSnapshot(groupId),
    ]);

    // Fetch void folio_movements for all reservation folios in this group
    let voidMovementsWithContext: GroupFolioData["voidMovements"] = [];
    if (resIds.length > 0) {
      const resFolioRows = await db.select({ id: folios.id, entityId: folios.entityId })
        .from(folios)
        .where(and(eq(folios.entityType, "reservation"), inArray(folios.entityId, resIds)));
      const resFolioIds = resFolioRows.map((r) => r.id);
      if (resFolioIds.length > 0) {
        const voidRows = await db.select().from(folioMovements).where(
          and(
            inArray(folioMovements.folioId, resFolioIds),
            eq(folioMovements.type, "void")
          )
        );
        // Build folio → reservationId map for context lookup
        const folioToResId = new Map<string, string>(
          resFolioRows.map((r) => [r.id, r.entityId])
        );
        // Build reservationId → context map
        const resContextMap = new Map<string, { guestName: string; roomNumber: string }>(
          activeReservations.map((r: any) => [
            r.id,
            {
              guestName: `${r.guest?.lastName || ""} ${r.guest?.firstName || ""}`.trim(),
              roomNumber: r.room?.roomNumber || "-",
            },
          ])
        );
        voidMovementsWithContext = voidRows.map((vm) => {
          const resId = folioToResId.get(vm.folioId) ?? "";
          const ctx = resContextMap.get(resId) ?? { guestName: "", roomNumber: "-" };
          return {
            id: vm.id,
            amount: vm.amount,
            description: vm.description,
            voidReason: vm.voidReason,
            registeredBy: vm.registeredBy,
            createdAt: vm.createdAt,
            reservationId: resId,
            guestName: ctx.guestName,
            roomNumber: ctx.roomNumber,
          };
        });
      }
    }
    const voidMovementsTotal = voidMovementsWithContext.reduce((s, vm) => s + parseFloat(vm.amount), 0);

    const operational = computeGroupOperationalLedger(ledgerLines, gCharges, gPayments);
    const groupChargesTotal = operational.groupCharges;
    const groupPaymentsTotal = gPayments.reduce((s, p) => s + Math.round(Number(p.amount) * 100), 0) / 100;

    const resRows = ledgerLines.map((line) => {
      const roomSourcePrefix = `reservation:${line.reservationId}:`;
      const roomSources = billing.sources.filter((source) => source.id.startsWith(roomSourcePrefix));
      const financial = buildGroupRoomFinancialSnapshot({
        accommodation: line.accommodationTotal,
        extras: line.extrasTotal,
        collected: line.paymentsTotal,
        invoiced: roomSources.reduce((sum, source) => sum + source.invoiced, 0),
        fiscalAvailable: roomSources.reduce((sum, source) => sum + source.available, 0),
      });
      return {
        reservationId: line.reservationId,
        guestName: line.guestName,
        roomNumber: line.roomNumber,
        nights: line.nights,
        accommodationTotal: line.accommodationTotal,
        extrasTotal: line.extrasTotal,
        paymentsTotal: line.paymentsTotal,
        balance: financial.operationalBalance,
        financial,
      };
    });

    return {
      group,
      groupCharges: gCharges,
      groupChargesTotal,
      reservations: resRows,
      groupPayments: gPayments,
      groupPaymentsTotal,
      voidMovements: voidMovementsWithContext,
      voidMovementsTotal,
      totals: {
        accommodation: operational.accommodation,
        groupCharges: groupChargesTotal,
        extras: operational.extras,
        payments: operational.payments,
        voids: voidMovementsTotal,
        balance: Math.max(0, operational.balance),
      },
      billing,
    };
    });
  }

  async distributeGroupPayment(
    groupId: string,
    totalAmount: number,
    distribution: string,
    manualDetail?: Record<string, number>
  ): Promise<Record<string, number>> {
    const group = await this.getGroup(groupId);
    if (!group) return {};
    const activeRes = group.reservations.filter(r =>
      r.status === "confirmed" || r.status === "checked_in"
    );
    if (activeRes.length === 0) return {};

    const totalCents = Math.round(totalAmount * 100);
    const distributeByWeights = (weights: number[]) => {
      const normalized = weights.some((weight) => weight > 0)
        ? weights
        : activeRes.map(() => 1);
      const totalWeight = normalized.reduce((sum, weight) => sum + weight, 0);
      let assigned = 0;
      return Object.fromEntries(activeRes.map((reservation, index) => {
        const cents = index === activeRes.length - 1
          ? totalCents - assigned
          : Math.round((totalCents * normalized[index]) / totalWeight);
        assigned += cents;
        return [reservation.id, cents / 100];
      }));
    };

    if (distribution === "equal") {
      return distributeByWeights(activeRes.map(() => 1));
    }
    if (distribution === "proportional_nights") {
      return distributeByWeights(activeRes.map((reservation) => reservation.nights || 1));
    }
    if (distribution === "proportional_rate") {
      return distributeByWeights(activeRes.map((reservation) => parseFloat(reservation.totalRoomAmount || "0")));
    }
    if (distribution === "manual" && manualDetail) {
      return Object.fromEntries(Object.entries(manualDetail).map(([reservationId, amount]) => [
        reservationId,
        Math.round((parseFloat(String(amount)) || 0) * 100) / 100,
      ]));
    }
    return distributeByWeights(activeRes.map(() => 1));
  }

  async getGuestReviews(): Promise<GuestReviewWithDetails[]> {
    const reviews = await db.select().from(guestReviews).orderBy(desc(guestReviews.reviewDate));
    const allGuests = await db.select().from(guests);
    const allRooms = await db.select().from(rooms);
    const allRes = await db.select().from(reservations);
    const guestsMap = new Map(allGuests.map(g => [g.id, g]));
    const roomsMap = new Map(allRooms.map(r => [r.id, r]));
    const resMap = new Map(allRes.map(r => [r.id, r]));

    return reviews.map(r => ({
      ...r,
      guest: guestsMap.get(r.guestId)!,
      room: r.roomId ? roomsMap.get(r.roomId) : undefined,
      reservation: r.reservationId ? resMap.get(r.reservationId) : undefined,
    }));
  }

  async getGuestReview(id: string): Promise<GuestReviewWithDetails | undefined> {
    const [review] = await db.select().from(guestReviews).where(eq(guestReviews.id, id));
    if (!review) return undefined;
    const [guest] = await db.select().from(guests).where(eq(guests.id, review.guestId));
    const room = review.roomId ? (await db.select().from(rooms).where(eq(rooms.id, review.roomId)))[0] : undefined;
    const reservation = review.reservationId ? (await db.select().from(reservations).where(eq(reservations.id, review.reservationId)))[0] : undefined;
    return { ...review, guest, room, reservation };
  }

  async getGuestReviewsByGuest(guestId: string): Promise<GuestReviewWithDetails[]> {
    const reviews = await db.select().from(guestReviews).where(eq(guestReviews.guestId, guestId)).orderBy(desc(guestReviews.reviewDate));
    const [guest] = await db.select().from(guests).where(eq(guests.id, guestId));
    const allRooms = await db.select().from(rooms);
    const allRes = await db.select().from(reservations);
    const roomsMap = new Map(allRooms.map(r => [r.id, r]));
    const resMap = new Map(allRes.map(r => [r.id, r]));

    return reviews.map(r => ({
      ...r,
      guest,
      room: r.roomId ? roomsMap.get(r.roomId) : undefined,
      reservation: r.reservationId ? resMap.get(r.reservationId) : undefined,
    }));
  }

  async createGuestReview(review: InsertGuestReview): Promise<GuestReview> {
    const [created] = await db.insert(guestReviews).values(review as any).returning();
    return created;
  }

  async updateGuestReview(id: string, review: Partial<InsertGuestReview>): Promise<GuestReview | undefined> {
    const [updated] = await db.update(guestReviews).set(review as any).where(eq(guestReviews.id, id)).returning();
    return updated;
  }

  async deleteGuestReview(id: string): Promise<boolean> {
    const result = await db.delete(guestReviews).where(eq(guestReviews.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getReviewAnalyticsSummary() {
    const reviews = await db.select().from(guestReviews);
    const totalReviews = reviews.length;
    const averageRating = totalReviews > 0
      ? reviews.reduce((sum, r) => sum + r.rating, 0) / totalReviews
      : 0;

    const sentimentBreakdown = {
      positive: reviews.filter(r => r.sentiment === "positive").length,
      neutral: reviews.filter(r => r.sentiment === "neutral").length,
      negative: reviews.filter(r => r.sentiment === "negative").length,
    };

    const categoryMap = new Map<string, { count: number; totalScore: number }>();
    reviews.forEach(r => {
      if (r.categories) {
        r.categories.forEach(cat => {
          const existing = categoryMap.get(cat) || { count: 0, totalScore: 0 };
          const score = r.sentimentScore ? parseFloat(r.sentimentScore) : 0.5;
          categoryMap.set(cat, { count: existing.count + 1, totalScore: existing.totalScore + score });
        });
      }
    });

    const topCategories = Array.from(categoryMap.entries())
      .map(([category, data]) => ({
        category,
        count: data.count,
        avgSentiment: data.totalScore / data.count,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    const dateMap = new Map<string, { total: number; count: number }>();
    reviews.forEach(r => {
      const date = r.reviewDate.split("T")[0];
      const existing = dateMap.get(date) || { total: 0, count: 0 };
      dateMap.set(date, { total: existing.total + r.rating, count: existing.count + 1 });
    });

    const recentTrend = Array.from(dateMap.entries())
      .map(([date, data]) => ({
        date,
        avgRating: data.total / data.count,
        count: data.count,
      }))
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-7);

    const improvementAreas: string[] = [];
    reviews
      .filter(r => r.sentiment === "negative" && r.improvementSuggestions)
      .forEach(r => {
        if (r.improvementSuggestions) {
          improvementAreas.push(...r.improvementSuggestions);
        }
      });

    return {
      totalReviews,
      averageRating: Math.round(averageRating * 10) / 10,
      sentimentBreakdown,
      topCategories,
      recentTrend,
      improvementAreas: Array.from(new Set(improvementAreas)).slice(0, 10),
    };
  }

  async getHousekeepingTasks(date?: string, assignedTo?: string): Promise<HousekeepingTaskWithRoom[]> {
    let tasks: HousekeepingTask[];
    if (date && assignedTo) {
      tasks = await db.select().from(housekeepingTasks).where(
        and(eq(housekeepingTasks.scheduledDate, date), eq(housekeepingTasks.assignedTo, assignedTo))
      );
    } else if (date) {
      tasks = await db.select().from(housekeepingTasks).where(eq(housekeepingTasks.scheduledDate, date));
    } else if (assignedTo) {
      tasks = await db.select().from(housekeepingTasks).where(eq(housekeepingTasks.assignedTo, assignedTo));
    } else {
      tasks = await db.select().from(housekeepingTasks);
    }

    const allRooms = await db.select().from(rooms);
    const allRoomTypes = await db.select().from(roomTypes);
    const roomsMap = new Map(allRooms.map(r => [r.id, r]));
    const typesMap = new Map(allRoomTypes.map(t => [t.id, t]));

    return tasks.map(task => {
      const room = roomsMap.get(task.roomId);
      const roomType = room ? typesMap.get(room.roomTypeId) : undefined;
      return { ...task, room: { ...room!, roomType } };
    }).sort((a, b) => {
      const priorityOrder: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
      return (priorityOrder[a.priority] ?? 2) - (priorityOrder[b.priority] ?? 2);
    });
  }

  async getHousekeepingTask(id: string): Promise<HousekeepingTaskWithRoom | undefined> {
    const [task] = await db.select().from(housekeepingTasks).where(eq(housekeepingTasks.id, id));
    if (!task) return undefined;
    const [room] = await db.select().from(rooms).where(eq(rooms.id, task.roomId));
    const roomType = room ? (await db.select().from(roomTypes).where(eq(roomTypes.id, room.roomTypeId)))[0] : undefined;
    return { ...task, room: { ...room!, roomType } };
  }

  async getHousekeepingTasksByRoom(roomId: string): Promise<HousekeepingTask[]> {
    return db.select().from(housekeepingTasks).where(eq(housekeepingTasks.roomId, roomId));
  }

  async createHousekeepingTask(task: InsertHousekeepingTask): Promise<HousekeepingTask> {
    const [created] = await db.insert(housekeepingTasks).values(task as any).returning();
    return created;
  }

  async updateHousekeepingTask(id: string, task: Partial<InsertHousekeepingTask>): Promise<HousekeepingTask | undefined> {
    const [updated] = await db.update(housekeepingTasks).set(task as any).where(eq(housekeepingTasks.id, id)).returning();
    return updated;
  }

  async deleteHousekeepingTask(id: string): Promise<boolean> {
    const result = await db.delete(housekeepingTasks).where(eq(housekeepingTasks.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async createCheckoutCleaningTask(roomId: string): Promise<HousekeepingTask> {
    const today = getArgentinaToday();
    return this.createHousekeepingTask({
      roomId,
      taskType: "checkout_clean",
      status: "pending",
      priority: "high",
      scheduledDate: today,
      createdAt: new Date(),
    });
  }

  async getRestaurantAreas(): Promise<RestaurantArea[]> {
    return db.select().from(restaurantAreas).where(eq(restaurantAreas.isActive, "true")).orderBy(sql`COALESCE(${restaurantAreas.displayOrder},0)`,asc(restaurantAreas.id));
  }

  async getRestaurantArea(id: string): Promise<RestaurantArea | undefined> {
    const [area] = await db.select().from(restaurantAreas).where(eq(restaurantAreas.id, id));
    return area;
  }

  async createRestaurantArea(area: InsertRestaurantArea): Promise<RestaurantArea> {
    const [created] = await db.insert(restaurantAreas).values(area as any).returning();
    return created;
  }

  async updateRestaurantArea(id: string, area: Partial<InsertRestaurantArea>): Promise<RestaurantArea | undefined> {
    const [updated] = await db.update(restaurantAreas).set(area as any).where(eq(restaurantAreas.id, id)).returning();
    return updated;
  }

  async deleteRestaurantArea(id: string): Promise<boolean> {
    const result = await db.delete(restaurantAreas).where(eq(restaurantAreas.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getRestaurantTables(): Promise<RestaurantTableWithArea[]> {
    const tables = await db.select().from(restaurantTables).where(eq(restaurantTables.isActive, "true"));
    const areas = await db.select().from(restaurantAreas);
    const areasMap = new Map(areas.map(a => [a.id, a]));
    const eventLinks=await db.execute(sql`SELECT a.table_id,s.order_id FROM restaurant_event_assignments a JOIN restaurant_event_services s ON s.reservation_id=a.reservation_id JOIN restaurant_orders o ON o.id=s.order_id WHERE o.status NOT IN ('closed','cancelled')`);
    const eventOrderByTable=new Map(eventLinks.rows.map((r:any)=>[r.table_id,r.order_id]));
    return tables.map(t => ({ ...t, area: areasMap.get(t.areaId)!, eventServiceOrderId:eventOrderByTable.get(t.id)||null }));
  }

  async getRestaurantTable(id: string): Promise<RestaurantTableWithArea | undefined> {
    const [table] = await db.select().from(restaurantTables).where(eq(restaurantTables.id, id));
    if (!table) return undefined;
    const [area] = await db.select().from(restaurantAreas).where(eq(restaurantAreas.id, table.areaId));
    return { ...table, area };
  }

  async getTablesByArea(areaId: string): Promise<RestaurantTable[]> {
    return db.select().from(restaurantTables).where(eq(restaurantTables.areaId, areaId));
  }

  async createRestaurantTable(table: InsertRestaurantTable): Promise<RestaurantTable> {
    return withDatabaseTransaction(async () => {
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('restaurant-layout'))`);
      const [area] = await db.select().from(restaurantAreas).where(eq(restaurantAreas.id, table.areaId));
      if (!area || area.isActive !== 'true' || area.hasTables !== 'true') {
        throw Object.assign(new Error('Elegí un sector activo que admita mesas.'), { statusCode: 400 });
      }
      const active = await db.select().from(restaurantTables).where(and(eq(restaurantTables.areaId, area.id), eq(restaurantTables.isActive, 'true')));
      const position = restaurantTablePlacement(active, area.areaType).firstFree;
      if (!position) throw Object.assign(new Error('El plano de este sector está completo. Liberá una posición o elegí otro sector; la mesa no fue creada.'), { statusCode: 409 });
      // The server allocates a cell under the same lock as layout saves. Old
      // clients may still send a stale, occupied or out-of-bounds position.
      const [created] = await db.insert(restaurantTables).values({ ...table, ...position } as any).returning();
      return created;
    });
  }

  async updateRestaurantTable(id: string, table: Partial<InsertRestaurantTable>): Promise<RestaurantTable | undefined> {
    const [updated] = await db.update(restaurantTables).set(table as any).where(eq(restaurantTables.id, id)).returning();
    return updated;
  }

  async deleteRestaurantTable(id: string): Promise<boolean> {
    const result = await db.delete(restaurantTables).where(eq(restaurantTables.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getMenuCategories(): Promise<MenuCategory[]> {
    return db.select().from(menuCategories);
  }

  async getMenuCategory(id: string): Promise<MenuCategory | undefined> {
    const [cat] = await db.select().from(menuCategories).where(eq(menuCategories.id, id));
    return cat;
  }

  async createMenuCategory(category: InsertMenuCategory): Promise<MenuCategory> {
    const [created] = await db.insert(menuCategories).values(category as any).returning();
    return created;
  }

  async updateMenuCategory(id: string, category: Partial<InsertMenuCategory>): Promise<MenuCategory | undefined> {
    return withDatabaseTransaction(async () => {
      await db.execute(sql`SELECT pg_advisory_xact_lock(173410, 4)`);
      if(category.isActive !== undefined && !["true","false"].includes(category.isActive as string)) throw Object.assign(new Error("Estado inválido"),{statusCode:400});
      if (category.isActive === "false") {
        const [used] = await db.select({id:menuItems.id}).from(menuItems).where(and(eq(menuItems.categoryId,id),eq(menuItems.isActive,"true"))).limit(1);
        if (used) throw Object.assign(new Error("La categoría tiene platos activos; reasignalos o desactivalos primero"), {statusCode:409});
      }
      const [updated] = await db.update(menuCategories).set(category as any).where(eq(menuCategories.id, id)).returning();
      return updated;
    });
  }


  async deleteMenuCategory(id: string): Promise<boolean> {
    const updated = await this.updateMenuCategory(id, { isActive: "false" });
    return !!updated;
  }

  async getMenuItems(): Promise<MenuItemWithCategory[]> {
    const items = await db.select().from(menuItems);
    const cats = await db.select().from(menuCategories);
    const catsMap = new Map(cats.map(c => [c.id, c]));
    return items.map(i => ({ ...i, category: catsMap.get(i.categoryId)! }));
  }

  async getMenuItem(id: string): Promise<MenuItemWithCategory | undefined> {
    const [item] = await db.select().from(menuItems).where(eq(menuItems.id, id));
    if (!item) return undefined;
    const [cat] = await db.select().from(menuCategories).where(eq(menuCategories.id, item.categoryId));
    return { ...item, category: cat };
  }

  async getMenuItemsByCategory(categoryId: string): Promise<MenuItem[]> {
    return db.select().from(menuItems).where(eq(menuItems.categoryId, categoryId));
  }

  // Platos e Inventario están unificados: todo plato tiene un artículo espejo en
  // inventory_items (item_kind = "plato", area Restaurant) para que sea visible desde
  // Inventario, aunque solo se pueda vender desde el módulo Restaurant.
  private async ensurePlatoCategory(): Promise<string> {
    const [existing] = await db.select().from(itemCategories).where(
      and(eq(itemCategories.area, "restaurant" as any), eq(itemCategories.name, "Platos"))
    );
    if (existing) return existing.id;
    const [created] = await db.insert(itemCategories).values({
      name: "Platos",
      description: "Platos del restaurante (generado automáticamente)",
      area: "restaurant" as any,
      isActive: "true",
    } as any).returning();
    return created.id;
  }

  private async syncMenuItemInventoryMirror(item: MenuItem): Promise<MenuItem> {
    if (item.inventoryItemId) {
      await db.update(inventoryItems).set({
        name: item.name,
        isActive: item.isActive,
      } as any).where(eq(inventoryItems.id, item.inventoryItemId));
      return item;
    }
    const categoryId = await this.ensurePlatoCategory();
    const [mirror] = await db.insert(inventoryItems).values({
      name: item.name,
      categoryId,
      unit: "unidad",
      itemKind: "plato",
      isActive: item.isActive ?? "true",
    } as any).returning();
    const [updated] = await db.update(menuItems).set({ inventoryItemId: mirror.id } as any)
      .where(eq(menuItems.id, item.id)).returning();
    return updated;
  }

  async createMenuItem(item: InsertMenuItem): Promise<MenuItem> {
    if (item.printInKitchen !== undefined && item.printInKitchen !== null && typeof item.printInKitchen !== "boolean") throw Object.assign(new Error("Elegí Automático, Enviar o No enviar a cocina"), {statusCode:400});
    return withDatabaseTransaction(async () => {
      await db.execute(sql`SELECT pg_advisory_xact_lock(173410, 4)`);
      const category = await this.getMenuCategory(item.categoryId);
      if (!category || category.isActive === "false") throw Object.assign(new Error("La categoría está inactiva o no existe"), { statusCode: 409 });
      const [created] = await db.insert(menuItems).values(item as any).returning();
      return this.syncMenuItemInventoryMirror(created);
    });
  }


  async updateMenuItem(id: string, item: Partial<InsertMenuItem>): Promise<MenuItem | undefined> {
    if (item.printInKitchen !== undefined && item.printInKitchen !== null && typeof item.printInKitchen !== "boolean") throw Object.assign(new Error("Elegí Automático, Enviar o No enviar a cocina"), {statusCode:400});
    return withDatabaseTransaction(async () => {
      await db.execute(sql`SELECT pg_advisory_xact_lock(173410, 4)`);
      if (item.isActive !== undefined && !["true","false"].includes(item.isActive as string)) throw Object.assign(new Error("Estado inválido"),{statusCode:400});
      if (item.isActive === "true" || item.categoryId) {
        const [existing] = await db.select().from(menuItems).where(eq(menuItems.id,id));
        if(!existing) return undefined;
        const [category] = await db.select().from(menuCategories).where(eq(menuCategories.id,item.categoryId || existing.categoryId));
        if(!category || category.isActive === "false") throw Object.assign(new Error("La categoría está inactiva o no existe"), {statusCode:409});
        const missing = await db.execute(sql`WITH RECURSIVE deps(id) AS (
          SELECT id FROM recipes WHERE menu_item_id=${id}
          UNION SELECT ri.sub_recipe_id FROM recipe_ingredients ri JOIN deps d ON d.id=ri.recipe_id WHERE ri.sub_recipe_id IS NOT NULL
        ) SELECT 1 FROM recipes r JOIN deps d ON d.id=r.id WHERE r.is_active='false' LIMIT 1`);
        if(missing.rows.length) throw Object.assign(new Error("Primero reactivá las elaboraciones de la receta"), {statusCode:409});
      }
      const [updated] = await db.update(menuItems).set(item as any).where(eq(menuItems.id, id)).returning();
      if (!updated) return undefined;
      return this.syncMenuItemInventoryMirror(updated);
    });
  }


  async menuItemHasMovement(id: string): Promise<boolean> {
    const [row] = await db.select({ id: orderItems.id }).from(orderItems).where(eq(orderItems.menuItemId, id)).limit(1);
    return !!row;
  }

  async deleteMenuItem(id: string): Promise<{ deleted: boolean; deactivated: boolean }> {
    const [item] = await db.select().from(menuItems).where(eq(menuItems.id, id));
    if (!item) return { deleted: false, deactivated: false };

    await this.updateMenuItem(id, { isActive: "false", isAvailable: "false" });
    return { deleted: false, deactivated: true };
  }

  async closeStaleOrders(): Promise<number> {
    // 1. Cierra órdenes activas de días anteriores (Argentina) y libera sus mesas.
    const staleOrders = await db.select({ id: restaurantOrders.id, tableId: restaurantOrders.tableId })
      .from(restaurantOrders)
      .where(
        and(
          not(inArray(restaurantOrders.status, ["closed", "cancelled"])),
          sql`DATE(${restaurantOrders.openedAt} AT TIME ZONE 'America/Argentina/Buenos_Aires') < (NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`,
          sql`NOT EXISTS(SELECT 1 FROM restaurant_event_services es WHERE es.order_id=${restaurantOrders.id})`
        )
      );

    if (staleOrders.length > 0) {
      const staleIds = staleOrders.map(o => o.id);
      await db.update(restaurantOrders)
        .set({ status: "closed" as any })
        .where(inArray(restaurantOrders.id, staleIds));

      // Liberar mesas cuyo único pedido activo era el stale
      const staleTableIds = [...new Set(staleOrders.filter(o => o.tableId).map(o => o.tableId!))];
      for (const tableId of staleTableIds) {
        const remaining = await db.select({ id: restaurantOrders.id })
          .from(restaurantOrders)
          .where(
            and(
              eq(restaurantOrders.tableId, tableId),
              not(inArray(restaurantOrders.status, ["closed", "cancelled"]))
            )
          )
          .limit(1);
        if (remaining.length === 0) {
          await db.update(restaurantTables)
            .set({ status: "available" as any })
            .where(eq(restaurantTables.id, tableId));
        }
      }
      console.log(`[closeStaleOrders] Cerradas ${staleOrders.length} órdenes viejas, ${staleTableIds.length} mesas liberadas.`);
    }

    // 2. Reparar mesas "occupied" que NO tienen ninguna orden activa (dejadas por bug anterior).
    //    Esto es idempotente y safe — solo libera mesas genuinamente huérfanas.
    const occupiedTables = await db.select({ id: restaurantTables.id })
      .from(restaurantTables)
      .where(eq(restaurantTables.status, "occupied" as any));

    let repairedCount = 0;
    for (const table of occupiedTables) {
      const eventActive=await db.execute(sql`SELECT 1 FROM restaurant_event_assignments a JOIN restaurant_event_services s ON s.reservation_id=a.reservation_id JOIN restaurant_orders o ON o.id=s.order_id WHERE a.table_id=${table.id} AND o.status NOT IN ('closed','cancelled')`);
      if(eventActive.rows.length)continue;
      const activeOrder = await db.select({ id: restaurantOrders.id })
        .from(restaurantOrders)
        .where(
          and(
            eq(restaurantOrders.tableId, table.id),
            not(inArray(restaurantOrders.status, ["closed", "cancelled"]))
          )
        )
        .limit(1);
      if (activeOrder.length === 0) {
        await db.update(restaurantTables)
          .set({ status: "available" as any })
          .where(eq(restaurantTables.id, table.id));
        repairedCount++;
      }
    }
    if (repairedCount > 0) {
      console.log(`[closeStaleOrders] Reparadas ${repairedCount} mesas "occupied" sin orden activa.`);
    }

    return staleOrders.length;
  }

  // Single round-trip: correlated subquery aggregates order items (with menu item details)
  // as a JSON array; table + table area, direct area, and guest are resolved via LEFT JOINs.
  private async enrichRestaurantOrder(order: RestaurantOrder): Promise<RestaurantOrderWithDetails> {
    const result = await db.execute(sql`
      SELECT
        (
          SELECT COALESCE(json_agg(jsonb_build_object(
            'id',         oi.id,
            'orderId',    oi.order_id,
            'menuItemId', oi.menu_item_id,
            'quantity',   oi.quantity,
            'unitPrice',  oi.unit_price::text,
            'subtotal',   oi.subtotal::text,
            'status',     oi.status,
            'course',     oi.course,
            'notes',      oi.notes,
            'sentAt',     oi.sent_at,
            'paid',       oi.paid,
            'menuItem', jsonb_build_object(
              'id',              mi.id,
              'categoryId',      mi.category_id,
              'name',            mi.name,
              'description',     mi.description,
              'price',           mi.price,
              'preparationTime', mi.preparation_time,
              'isAvailable',     mi.is_available,
              'isActive',        mi.is_active,
              'isEditable',      mi.is_editable,
              'allergens',       mi.allergens,
              'displayOrder',    mi.display_order,
              'defaultCourse',   mi.default_course,
              'inventoryItemId', mi.inventory_item_id
            )
          )), '[]'::json)
          FROM order_items oi
          JOIN menu_items mi ON mi.id = oi.menu_item_id
          WHERE oi.order_id = ${order.id}
        ) AS items,
        CASE WHEN rt.id IS NOT NULL
          THEN jsonb_build_object(
            'id',                 rt.id,
            'tableNumber',        rt.table_number,
            'areaId',             rt.area_id,
            'capacity',           rt.capacity,
            'shape',              rt.shape,
            'status',             rt.status,
            'positionX',          rt.position_x,
            'positionY',          rt.position_y,
            'hasWindow',          rt.has_window,
            'isActive',           rt.is_active,
            'eventClientName',    rt.event_client_name,
            'eventClientPhone',   rt.event_client_phone,
            'eventClientEmail',   rt.event_client_email,
            'eventSeats',         rt.event_seats,
            'eventNotes',         rt.event_notes,
            'eventAdvanceAmount', rt.event_advance_amount,
            'eventAdvanceMethod', rt.event_advance_method,
            'eventAdvanceDate',   rt.event_advance_date,
            'area', jsonb_build_object(
              'id',        ta.id,
              'name',      ta.name,
              'areaType',  ta.area_type,
              'capacity',  ta.capacity,
              'hasTables', ta.has_tables,
              'isActive',  ta.is_active,
              'notes',     ta.notes
            )
          )
          ELSE NULL
        END AS "table",
        CASE
          WHEN oa.id IS NOT NULL THEN jsonb_build_object(
            'id',        oa.id,
            'name',      oa.name,
            'areaType',  oa.area_type,
            'capacity',  oa.capacity,
            'hasTables', oa.has_tables,
            'isActive',  oa.is_active,
            'notes',     oa.notes
          )
          WHEN ta.id IS NOT NULL THEN jsonb_build_object(
            'id',        ta.id,
            'name',      ta.name,
            'areaType',  ta.area_type,
            'capacity',  ta.capacity,
            'hasTables', ta.has_tables,
            'isActive',  ta.is_active,
            'notes',     ta.notes
          )
          ELSE NULL
        END AS area,
        CASE WHEN g.id IS NOT NULL
          THEN jsonb_build_object(
            'id',                          g.id,
            'codigo',                      g.codigo,
            'firstName',                   g.first_name,
            'lastName',                    g.last_name,
            'email',                       g.email,
            'phone',                       g.phone,
            'documentType',                g.document_type,
            'documentNumber',              g.document_number,
            'nationality',                 g.nationality,
            'direccion',                   g.direccion,
            'localidad',                   g.localidad,
            'codigoPostal',                g.codigo_postal,
            'fechaNacimiento',             g.fecha_nacimiento,
            'sexo',                        g.sexo,
            'segment',                     g.segment,
            'cuilCuit',                    g.cuil_cuit,
            'companyId',                   g.company_id,
            'agencyId',                    g.agency_id,
            'fechaAlta',                   g.fecha_alta,
            'vehiculoPatente',             g.vehiculo_patente,
            'vehiculoMarca',               g.vehiculo_marca,
            'vehiculoModelo',              g.vehiculo_modelo,
            'vehiculoColor',               g.vehiculo_color,
            'active',                      g.active,
            'vatCondition',                g.vat_condition,
            'provincia',                   g.provincia,
            'estadoCivil',                 g.estado_civil,
            'procedencia',                 g.procedencia,
            'nationalityCode',             g.nationality_code,
            'fechaIngresoArgentina',       g.fecha_ingreso_argentina,
            'fechaSalidaArgentina',        g.fecha_salida_argentina,
            'esEmpresaGrande',             g.es_empresa_grande,
            'montoBaseFce',                g.monto_base_fce,
            'tipoPersona',                 g.tipo_persona,
            'condicionVentaPredeterminada',g.condicion_venta_predeterminada
          )
          ELSE NULL
        END AS guest
      FROM restaurant_orders ro
      LEFT JOIN restaurant_tables rt ON rt.id = ro.table_id
      LEFT JOIN restaurant_areas  ta ON ta.id = rt.area_id
      LEFT JOIN restaurant_areas  oa ON oa.id = ro.area_id
      LEFT JOIN guests             g  ON g.id  = ro.guest_id
      WHERE ro.id = ${order.id}
    `);
    const row = result.rows[0] as any;
    return {
      ...order,
      items:  (row?.items  as any[]) ?? [],
      table:  (row?.table  as any)   ?? undefined,
      area:   (row?.area   as any)   ?? undefined,
      guest:  (row?.guest  as any)   ?? undefined,
    };
  }

  // Bulk enrichment — a single SQL query that aggregates all orders with their items,
  // tables, areas and guests at once using json_agg + GROUP BY, regardless of order count.
  private async enrichRestaurantOrdersBulk(orders: RestaurantOrder[]): Promise<RestaurantOrderWithDetails[]> {
    if (orders.length === 0) return [];

    const orderIds = orders.map(o => o.id);
    const idsSql = sql.join(orderIds.map(id => sql`${id}`), sql`, `);

    const result = await db.execute(sql`
      SELECT
        ro.id AS "orderId",
        COALESCE(
          json_agg(
            jsonb_build_object(
              'id',         oi.id,
              'orderId',    oi.order_id,
              'menuItemId', oi.menu_item_id,
              'quantity',   oi.quantity,
              'unitPrice',  oi.unit_price::text,
              'subtotal',   oi.subtotal::text,
              'status',     oi.status,
              'course',     oi.course,
              'notes',      oi.notes,
              'sentAt',     oi.sent_at,
              'paid',       oi.paid,
              'createdAt',  oi.created_at,
              'menuItem', jsonb_build_object(
                'id',              mi.id,
                'categoryId',      mi.category_id,
                'name',            mi.name,
                'description',     mi.description,
                'price',           mi.price,
                'preparationTime', mi.preparation_time,
                'isAvailable',     mi.is_available,
                'isActive',        mi.is_active,
                'isEditable',      mi.is_editable,
                'allergens',       mi.allergens,
                'displayOrder',    mi.display_order,
                'defaultCourse',   mi.default_course,
                'inventoryItemId', mi.inventory_item_id
              )
            ) ORDER BY oi.created_at, oi.id
          ) FILTER (WHERE oi.id IS NOT NULL),
          '[]'::json
        ) AS items,
        -- MAX(jsonb) no existe en PostgreSQL; se castea a text para el agregado y se vuelve a jsonb.
        -- Cada orden tiene como máximo 1 mesa, 1 área y 1 huésped, así que MAX sobre text es correcto.
        MAX(CASE WHEN rt.id IS NOT NULL THEN jsonb_build_object(
          'id',                 rt.id,
          'tableNumber',        rt.table_number,
          'areaId',             rt.area_id,
          'capacity',           rt.capacity,
          'shape',              rt.shape,
          'status',             rt.status,
          'positionX',          rt.position_x,
          'positionY',          rt.position_y,
          'hasWindow',          rt.has_window,
          'isActive',           rt.is_active,
          'eventClientName',    rt.event_client_name,
          'eventClientPhone',   rt.event_client_phone,
          'eventClientEmail',   rt.event_client_email,
          'eventSeats',         rt.event_seats,
          'eventNotes',         rt.event_notes,
          'eventAdvanceAmount', rt.event_advance_amount,
          'eventAdvanceMethod', rt.event_advance_method,
          'eventAdvanceDate',   rt.event_advance_date,
          'area', jsonb_build_object(
            'id',        ta.id,
            'name',      ta.name,
            'areaType',  ta.area_type,
            'capacity',  ta.capacity,
            'hasTables', ta.has_tables,
            'isActive',  ta.is_active,
            'notes',     ta.notes
          )
        )::text END)::jsonb AS "table",
        MAX(CASE
          WHEN oa.id IS NOT NULL THEN jsonb_build_object(
            'id',        oa.id,
            'name',      oa.name,
            'areaType',  oa.area_type,
            'capacity',  oa.capacity,
            'hasTables', oa.has_tables,
            'isActive',  oa.is_active,
            'notes',     oa.notes
          )::text
          WHEN ta.id IS NOT NULL THEN jsonb_build_object(
            'id',        ta.id,
            'name',      ta.name,
            'areaType',  ta.area_type,
            'capacity',  ta.capacity,
            'hasTables', ta.has_tables,
            'isActive',  ta.is_active,
            'notes',     ta.notes
          )::text
          ELSE NULL
        END)::jsonb AS area,
        MAX(CASE WHEN g.id IS NOT NULL THEN jsonb_build_object(
          'id',                          g.id,
          'codigo',                      g.codigo,
          'firstName',                   g.first_name,
          'lastName',                    g.last_name,
          'email',                       g.email,
          'phone',                       g.phone,
          'documentType',                g.document_type,
          'documentNumber',              g.document_number,
          'nationality',                 g.nationality,
          'direccion',                   g.direccion,
          'localidad',                   g.localidad,
          'codigoPostal',                g.codigo_postal,
          'fechaNacimiento',             g.fecha_nacimiento,
          'sexo',                        g.sexo,
          'segment',                     g.segment,
          'cuilCuit',                    g.cuil_cuit,
          'companyId',                   g.company_id,
          'agencyId',                    g.agency_id,
          'fechaAlta',                   g.fecha_alta,
          'vehiculoPatente',             g.vehiculo_patente,
          'vehiculoMarca',               g.vehiculo_marca,
          'vehiculoModelo',              g.vehiculo_modelo,
          'vehiculoColor',               g.vehiculo_color,
          'active',                      g.active,
          'vatCondition',                g.vat_condition,
          'provincia',                   g.provincia,
          'estadoCivil',                 g.estado_civil,
          'procedencia',                 g.procedencia,
          'nationalityCode',             g.nationality_code,
          'fechaIngresoArgentina',       g.fecha_ingreso_argentina,
          'fechaSalidaArgentina',        g.fecha_salida_argentina,
          'esEmpresaGrande',             g.es_empresa_grande,
          'montoBaseFce',                g.monto_base_fce,
          'tipoPersona',                 g.tipo_persona,
          'condicionVentaPredeterminada',g.condicion_venta_predeterminada
        )::text END)::jsonb AS guest
      FROM restaurant_orders ro
      LEFT JOIN restaurant_tables rt ON rt.id = ro.table_id
      LEFT JOIN restaurant_areas  ta ON ta.id = rt.area_id
      LEFT JOIN restaurant_areas  oa ON oa.id = ro.area_id
      LEFT JOIN guests             g  ON g.id  = ro.guest_id
      LEFT JOIN order_items        oi ON oi.order_id = ro.id
      LEFT JOIN menu_items         mi ON mi.id = oi.menu_item_id
      WHERE ro.id IN (${idsSql})
      GROUP BY ro.id
    `);

    const rowMap = new Map((result.rows as any[]).map(r => [r.orderId, r]));

    return orders.map(order => {
      const row = rowMap.get(order.id) as any;
      return {
        ...order,
        items:  (row?.items  as any[]) ?? [],
        table:  (row?.table  as any)   ?? undefined,
        area:   (row?.area   as any)   ?? undefined,
        guest:  (row?.guest  as any)   ?? undefined,
      };
    });
  }

  async getRestaurantOrders(status?: OrderStatus, from?: string, to?: string): Promise<RestaurantOrderWithDetails[]> {
    const conditions = [];
    if (status) {
      conditions.push(eq(restaurantOrders.status, status));
    } else if (!from && !to) {
      // Sin filtros explícitos: solo pedidos activos de HOY (Argentina).
      // Usa SQL nativo para evitar problemas de timezone entre Node y PostgreSQL.
      conditions.push(not(inArray(restaurantOrders.status, ["closed", "cancelled"])));
      conditions.push(
        sql`(DATE(${restaurantOrders.openedAt} AT TIME ZONE 'America/Argentina/Buenos_Aires') >= (NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date OR EXISTS(SELECT 1 FROM restaurant_event_services es WHERE es.order_id=${restaurantOrders.id}))`
      );
    }
    // Cancelled orders belong to the shift in which they were cancelled,
    // not necessarily the shift in which they were opened.
    const periodTimestamp = status === "cancelled" ? restaurantOrders.closedAt : restaurantOrders.openedAt;
    if (from) conditions.push(gte(periodTimestamp, new Date(from)));
    if (to) conditions.push(lte(periodTimestamp, new Date(to)));

    let orderList: RestaurantOrder[];
    if (conditions.length > 0) {
      orderList = await db.select().from(restaurantOrders).where(and(...conditions));
    } else {
      orderList = await db.select().from(restaurantOrders);
    }

    let enriched: RestaurantOrderWithDetails[];
    try {
      enriched = await this.enrichRestaurantOrdersBulk(orderList);
    } catch (enrichErr: any) {
      // Si el enriquecimiento falla (p.ej. columnas aún en migración), devolvemos
      // los pedidos básicos sin items/table/area/guest para que el endpoint NUNCA haga 500.
      console.warn("[getRestaurantOrders] enrichment failed, returning basic orders:", enrichErr?.message);
      enriched = orderList.map(o => ({ ...o, items: [], table: undefined, area: undefined, guest: undefined }));
    }
    return enriched.sort((a, b) => new Date(b.openedAt).getTime() - new Date(a.openedAt).getTime());
  }

  async getRestaurantOrder(id: string): Promise<RestaurantOrderWithDetails | undefined> {
    const [order] = await db.select().from(restaurantOrders).where(eq(restaurantOrders.id, id));
    if (!order) return undefined;
    try {
      return await this.enrichRestaurantOrder(order);
    } catch (e: any) {
      console.warn("[getRestaurantOrder] enrichment failed:", e?.message);
      return { ...order, items: [], table: undefined, area: undefined, guest: undefined };
    }
  }

  async getOrdersByTable(tableId: string): Promise<RestaurantOrder[]> {
    return db.select().from(restaurantOrders).where(eq(restaurantOrders.tableId, tableId));
  }

  async createRestaurantOrder(order: InsertRestaurantOrder): Promise<RestaurantOrder> {
    return db.transaction(async tx => {
      const name = order.waiterName?.trim();
      if (name) {
        const [knownEventual] = await tx.select({ id: eventualWaiters.id }).from(eventualWaiters)
          .where(sql`lower(btrim(${eventualWaiters.fullName}))=lower(${name})`).limit(1);
        if (knownEventual) {
          const [permanent] = await tx.select({ id: systemUsers.id }).from(systemUsers).where(and(eq(systemUsers.esMozo, "true"),
            sql`(lower(btrim(${systemUsers.fullName}))=lower(${name}) OR lower(${systemUsers.username})=lower(${name}))`)).limit(1);
          if (!permanent) {
            const [shift] = await tx.select().from(cashShifts).where(and(eq(cashShifts.status, "open"), inArray(cashShifts.area, getCashShiftAreaVariants("restaurant"))))
              .orderBy(desc(cashShifts.openedAt), asc(cashShifts.id)).limit(1).for("share");
            const [available] = shift ? await tx.select({ id: eventualWaiters.id }).from(eventualWaiters).where(and(
              eq(eventualWaiters.cashShiftId, shift.id), eq(eventualWaiters.isActive, "true"), sql`lower(btrim(${eventualWaiters.fullName}))=lower(${name})`
            )).limit(1) : [];
            if (!available) throw Object.assign(new Error("Este mozo eventual ya no está disponible. Registralo para el turno actual de Restaurante."), { statusCode: 409 });
          }
        }
      }
      const [created] = await tx.insert(restaurantOrders).values(order as any).returning();
      return created;
    });
  }

  async updateRestaurantOrder(id: string, order: Partial<InsertRestaurantOrder>): Promise<RestaurantOrder | undefined> {
    const [updated] = await db.update(restaurantOrders).set(order as any).where(eq(restaurantOrders.id, id)).returning();
    return updated;
  }

  async closeRestaurantOrderIfOpen(id: string, order: Partial<InsertRestaurantOrder>): Promise<RestaurantOrder | undefined> {
    const [updated] = await db.update(restaurantOrders)
      .set(order as any)
      .where(and(eq(restaurantOrders.id, id), not(inArray(restaurantOrders.status, ["closed", "cancelled"] as any[]))))
      .returning();
    return updated;
  }

  async deleteRestaurantOrder(id: string): Promise<boolean> {
    const result = await db.delete(restaurantOrders).where(eq(restaurantOrders.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getEventualWaiters(activeOnly = false): Promise<EventualWaiter[]> {
    return activeOnly
      ? db.select().from(eventualWaiters).where(and(eq(eventualWaiters.isActive, "true"), sql`${eventualWaiters.cashShiftId} = (
          SELECT id FROM cash_shifts WHERE ${inArray(cashShifts.area, getCashShiftAreaVariants("restaurant"))} AND status='open'
          ORDER BY opened_at DESC,id ASC LIMIT 1
        )`))
      : db.select().from(eventualWaiters);
  }

  async createEventualWaiter(waiter: InsertEventualWaiter): Promise<EventualWaiter> {
    return db.transaction(async tx => {
      // Same shift row lock used by closeShift: creation either precedes its
      // closure or is rejected after the shift closes. Never delete history.
      const [shift] = await tx.select().from(cashShifts).where(and(eq(cashShifts.status, "open"), inArray(cashShifts.area, getCashShiftAreaVariants("restaurant"))))
        .orderBy(desc(cashShifts.openedAt), asc(cashShifts.id)).limit(1).for("update");
      if (!shift) throw Object.assign(new Error("Abrí un turno de Restaurante antes de registrar un mozo eventual."), { statusCode: 409 });
      const fullName = waiter.fullName.trim().replace(/\s+/g, " ");
      const [existing] = await tx.select().from(eventualWaiters).where(and(eq(eventualWaiters.cashShiftId, shift.id), eq(eventualWaiters.isActive, "true"), sql`lower(btrim(${eventualWaiters.fullName}))=lower(${fullName})`));
      if (existing) return existing;
      const [created] = await tx.insert(eventualWaiters).values({ fullName, isActive: "true", cashShiftId: shift.id }).returning();
      return created;
    });
  }

  async updateEventualWaiter(id: string, waiter: Partial<InsertEventualWaiter>): Promise<EventualWaiter | undefined> {
    return db.transaction(async tx => {
      if (waiter.isActive === "true") {
        const [shift] = await tx.select().from(cashShifts).where(and(eq(cashShifts.status, "open"), inArray(cashShifts.area, getCashShiftAreaVariants("restaurant"))))
          .orderBy(desc(cashShifts.openedAt), asc(cashShifts.id)).limit(1).for("update");
        const [current] = await tx.select().from(eventualWaiters).where(eq(eventualWaiters.id, id));
        if (!current) return undefined;
        if (!shift || current.cashShiftId !== shift.id) throw Object.assign(new Error("El mozo pertenece a otro turno. Registralo nuevamente para el turno actual."), { statusCode: 409 });
      }
      const { cashShiftId: _ignored, ...patch } = waiter;
      const [updated] = await tx.update(eventualWaiters).set(patch).where(eq(eventualWaiters.id, id)).returning();
      return updated;
    });
  }

  generateOrderNumber(): string {
    const today = new Date();
    const dateStr = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, "0")}${String(today.getDate()).padStart(2, "0")}`;
    const random = Math.floor(Math.random() * 10000);
    return `ORD-${dateStr}-${random}`;
  }

  async getOrderItems(orderId: string): Promise<OrderItem[]> {
    return db.select().from(orderItems).where(eq(orderItems.orderId, orderId));
  }

  async createOrderItem(item: InsertOrderItem): Promise<OrderItem> {
    const [created] = await db.insert(orderItems).values(item as any).returning();
    return created;
  }

  async updateOrderItem(id: string, item: Partial<InsertOrderItem>): Promise<OrderItem | undefined> {
    const [updated] = await db.update(orderItems).set(item as any).where(eq(orderItems.id, id)).returning();
    return updated;
  }

  async deleteOrderItem(id: string): Promise<boolean> {
    const result = await db.delete(orderItems).where(eq(orderItems.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async moveOrderItems(itemIds: string[], targetOrderId: string): Promise<void> {
    if (itemIds.length === 0) return;
    await db.update(orderItems).set({ orderId: targetOrderId }).where(inArray(orderItems.id, itemIds));
  }

  private async _enrichReservationsWithAdvances(res: any[]): Promise<any[]> {
    if (res.length === 0) return res;
    const ids = res.map(r => r.id);
    const advances = await db.select().from(restaurantReservationAdvances)
      .where(inArray(restaurantReservationAdvances.reservationId, ids));
    const totals = new Map<string, number>();
    for (const a of advances) {
      totals.set(a.reservationId, (totals.get(a.reservationId) || 0) + parseFloat(String(a.amount || "0")));
    }
    return res.map(r => ({
      ...r,
      advanceAmount: totals.has(r.id) ? String(totals.get(r.id)) : (r.advanceAmount ?? "0"),
    }));
  }

  async getTableReservations(): Promise<TableReservationWithTable[]> {
    const res = await db.select().from(tableReservations).where(sql`NOT EXISTS(SELECT 1 FROM restaurant_event_bookings eb WHERE eb.reservation_id=${tableReservations.id})`);
    const tables = await db.select().from(restaurantTables);
    const tablesMap = new Map(tables.map(t => [t.id, t]));
    const enriched = await this._enrichReservationsWithAdvances(res);
    return enriched.map(r => ({ ...r, table: r.tableId ? (tablesMap.get(r.tableId) ?? null) : null }));
  }

  async getTableReservation(id: string): Promise<TableReservationWithTable | undefined> {
    const [res] = await db.select().from(tableReservations).where(eq(tableReservations.id, id));
    if (!res) return undefined;
    let table = null;
    if (res.tableId) {
      const [t] = await db.select().from(restaurantTables).where(eq(restaurantTables.id, res.tableId));
      table = t ?? null;
    }
    const [enriched] = await this._enrichReservationsWithAdvances([res]);
    return { ...enriched, table };
  }

  async getTableReservationsByDate(date: string): Promise<TableReservationWithTable[]> {
    const res = await db.select().from(tableReservations).where(and(eq(tableReservations.reservationDate, date),sql`NOT EXISTS(SELECT 1 FROM restaurant_event_bookings eb WHERE eb.reservation_id=${tableReservations.id})`));
    const tables = await db.select().from(restaurantTables);
    const tablesMap = new Map(tables.map(t => [t.id, t]));
    const enriched = await this._enrichReservationsWithAdvances(res);
    return enriched.map(r => ({ ...r, table: r.tableId ? (tablesMap.get(r.tableId) ?? null) : null }));
  }

  async getTableReservationsByTable(tableId: string): Promise<TableReservation[]> {
    return db.select().from(tableReservations).where(eq(tableReservations.tableId, tableId));
  }

  async createTableReservation(reservation: InsertTableReservation): Promise<TableReservation> {
    const [created] = await db.insert(tableReservations).values(reservation as any).returning();
    return created;
  }

  async updateTableReservation(id: string, reservation: Partial<InsertTableReservation>): Promise<TableReservation | undefined> {
    const [updated] = await db.update(tableReservations).set(reservation as any).where(eq(tableReservations.id, id)).returning();
    return updated;
  }

  async deleteTableReservation(id: string): Promise<boolean> {
    const result = await db.delete(tableReservations).where(eq(tableReservations.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  // Reservation Advances
  async getReservationAdvances(reservationId: string): Promise<RestaurantReservationAdvance[]> {
    return db.select().from(restaurantReservationAdvances)
      .where(eq(restaurantReservationAdvances.reservationId, reservationId))
      .orderBy(restaurantReservationAdvances.createdAt);
  }

  async getReservationAdvancesByTable(tableId: string, date: string): Promise<RestaurantReservationAdvance[]> {
    const reservs = await db.select().from(tableReservations).where(
      and(eq(tableReservations.tableId, tableId), eq(tableReservations.reservationDate, date),sql`NOT EXISTS(SELECT 1 FROM restaurant_event_bookings eb WHERE eb.reservation_id=${tableReservations.id})`)
    );
    if (reservs.length === 0) return [];
    const ids = reservs.map(r => r.id);
    return db.select().from(restaurantReservationAdvances).where(
      inArray(restaurantReservationAdvances.reservationId, ids)
    );
  }

  async createReservationAdvance(data: InsertRestaurantReservationAdvance): Promise<RestaurantReservationAdvance> {
    const [created] = await db.insert(restaurantReservationAdvances).values(data as any).returning();
    // Recalculate total advance amount on the reservation
    if (data.reservationId) {
      const all = await db.select().from(restaurantReservationAdvances)
        .where(eq(restaurantReservationAdvances.reservationId, data.reservationId));
      const total = all.reduce((sum, a) => sum + parseFloat(String(a.amount || "0")), 0);
      await db.update(tableReservations)
        .set({ advanceAmount: String(total) })
        .where(eq(tableReservations.id, data.reservationId));
    }
    return created;
  }

  async deleteReservationAdvance(id: string): Promise<boolean> {
    // Fetch the advance first to know which reservation to recalculate
    const [advance] = await db.select().from(restaurantReservationAdvances)
      .where(eq(restaurantReservationAdvances.id, id));
    const result = await db.delete(restaurantReservationAdvances).where(eq(restaurantReservationAdvances.id, id));
    // Recalculate total advance amount on the reservation
    if (advance?.reservationId) {
      const all = await db.select().from(restaurantReservationAdvances)
        .where(eq(restaurantReservationAdvances.reservationId, advance.reservationId));
      const total = all.reduce((sum, a) => sum + parseFloat(String(a.amount || "0")), 0);
      await db.update(tableReservations)
        .set({ advanceAmount: String(total) })
        .where(eq(tableReservations.id, advance.reservationId));
    }
    return (result.rowCount ?? 0) > 0;
  }

  async applyReservationAdvancesToOrder(reservationId: string, orderId: string): Promise<void> {
    await db.update(restaurantReservationAdvances)
      .set({ appliedToOrderId: orderId })
      .where(
        and(
          eq(restaurantReservationAdvances.reservationId, reservationId),
          isNull(restaurantReservationAdvances.appliedToOrderId)
        )
      );
  }

  async getRestaurantTimeSlots(): Promise<RestaurantTimeSlot[]> {
    return db.select().from(restaurantTimeSlots);
  }

  async createRestaurantTimeSlot(slot: InsertRestaurantTimeSlot): Promise<RestaurantTimeSlot> {
    const [created] = await db.insert(restaurantTimeSlots).values(slot as any).returning();
    return created;
  }

  async updateRestaurantTimeSlot(id: string, slot: Partial<InsertRestaurantTimeSlot>): Promise<RestaurantTimeSlot | undefined> {
    const [updated] = await db.update(restaurantTimeSlots).set(slot as any).where(eq(restaurantTimeSlots.id, id)).returning();
    return updated;
  }

  async deleteRestaurantTimeSlot(id: string): Promise<boolean> {
    const result = await db.delete(restaurantTimeSlots).where(eq(restaurantTimeSlots.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getRecipes(): Promise<RecipeWithIngredients[]> {
    const allRecipes = await db.select().from(recipes);
    const allIngredients = await db.select().from(recipeIngredients);
    const allMenuItemsList = await db.select().from(menuItems);
    const menuItemsMap = new Map(allMenuItemsList.map(m => [m.id, m]));

    return allRecipes.map(recipe => ({
      ...recipe,
      menuItem: recipe.menuItemId ? menuItemsMap.get(recipe.menuItemId) : undefined,
      ingredients: allIngredients.filter(i => i.recipeId === recipe.id),
    }));
  }

  async getRecipe(id: string): Promise<RecipeWithIngredients | undefined> {
    const [recipe] = await db.select().from(recipes).where(eq(recipes.id, id));
    if (!recipe) return undefined;
    const ingredients = await db.select().from(recipeIngredients).where(eq(recipeIngredients.recipeId, id));
    const menuItem = recipe.menuItemId
      ? (await db.select().from(menuItems).where(eq(menuItems.id, recipe.menuItemId)))[0]
      : undefined;
    return { ...recipe, menuItem, ingredients };
  }

  async getRecipeByMenuItem(menuItemId: string): Promise<RecipeWithIngredients | undefined> {
    const [recipe] = await db.select().from(recipes).where(
      and(eq(recipes.menuItemId, menuItemId), or(eq(recipes.isBase as any, false), isNull(recipes.isBase)), eq(recipes.isActive, "true"))
    );
    if (!recipe) return undefined;
    const ingredients = await db.select().from(recipeIngredients).where(eq(recipeIngredients.recipeId, recipe.id));
    const menuItem = recipe.menuItemId
      ? (await db.select().from(menuItems).where(eq(menuItems.id, recipe.menuItemId)))[0]
      : undefined;
    return { ...recipe, menuItem, ingredients };
  }

  async createRecipe(recipe: InsertRecipe): Promise<Recipe> {
    return db.transaction(async tx => {
      await requireActiveInventoryReferences(tx, recipe.outputInventoryItemId);
      const [created] = await tx.insert(recipes).values(recipe as any).returning();
      return created;
    });
  }

  async updateRecipe(id: string, recipe: Partial<InsertRecipe>): Promise<Recipe | undefined> {
    if (recipe.isActive !== undefined && !["true","false"].includes(recipe.isActive as string)) throw Object.assign(new Error("Estado inválido"),{statusCode:400});
    return db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(173410, 4)`);
      await requireActiveInventoryReferences(tx, recipe.outputInventoryItemId);
      if (recipe.isActive === "false") {
        const used = await tx.execute(sql`SELECT 1 FROM recipe_ingredients ri JOIN recipes r ON r.id=ri.recipe_id LEFT JOIN menu_items m ON m.id=r.menu_item_id
          WHERE ri.sub_recipe_id=${id} AND r.is_active='true' AND (r.menu_item_id IS NULL OR m.is_active IS DISTINCT FROM 'false') LIMIT 1`);
        if (used.rows.length) throw Object.assign(new Error("La elaboración está usada por una receta activa; quitá o reemplazá esa referencia antes de desactivarla"), {statusCode:409});
        const breakfast = await tx.execute(sql`SELECT 1 FROM breakfast_catalog_items WHERE recipe_id=${id} AND is_active='true' LIMIT 1`);
        if (breakfast.rows.length) throw Object.assign(new Error("Desactivá primero esta elaboración en el catálogo de Desayunos"),{statusCode:409});
        const pending = await tx.execute(sql`SELECT 1 FROM inventory_pending_productions WHERE status='pending' AND payload->>'recipeId'=${id} LIMIT 1`);
        if (pending.rows.length) throw Object.assign(new Error("La elaboración tiene una producción pendiente; resolvela antes de desactivar"), {statusCode:409});
      }
      if (recipe.isActive === "true") {
        const inactive = await tx.execute(sql`WITH RECURSIVE deps(id) AS (
          SELECT sub_recipe_id FROM recipe_ingredients WHERE recipe_id=${id} AND sub_recipe_id IS NOT NULL
          UNION SELECT ri.sub_recipe_id FROM recipe_ingredients ri JOIN deps d ON d.id=ri.recipe_id WHERE ri.sub_recipe_id IS NOT NULL
        ) SELECT 1 FROM recipes r JOIN deps d ON d.id=r.id WHERE r.is_active='false' LIMIT 1`);
        if (inactive.rows.length) throw Object.assign(new Error("Primero reactivá las elaboraciones usadas como ingredientes"), {statusCode:409});
      }
      const [updated] = await tx.update(recipes).set(recipe as any).where(eq(recipes.id, id)).returning();
      return updated;
    });
  }

  async deleteRecipe(id: string): Promise<boolean> {
    const updated = await this.updateRecipe(id, { isActive: "false" });
    return !!updated;
  }

  async getRecipeIngredients(recipeId: string): Promise<RecipeIngredient[]> {
    return db.select().from(recipeIngredients).where(eq(recipeIngredients.recipeId, recipeId));
  }

  async createRecipeIngredient(ingredient: InsertRecipeIngredient, options: RecipeSaveOptions = {}): Promise<RecipeIngredient> {
    return db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(173410, 4)`);
      if (ingredient.subRecipeId) {
        const sub = await tx.execute(sql`SELECT id FROM recipes WHERE id=${ingredient.subRecipeId} AND is_active='true' FOR SHARE`);
        if (!sub.rows.length) throw Object.assign(new Error("La elaboración seleccionada está inactiva o no existe"), {statusCode:409});
      }
      await requireActiveInventoryReferences(tx, ingredient.inventoryItemId, ingredient.warehouseId);
      ingredient = await recipeLoadingCost(tx, ingredient, options);
      const [created] = await tx.insert(recipeIngredients).values(ingredient as any).returning();
      return created;
    });
  }

  async updateRecipeIngredient(id: string, ingredient: Partial<InsertRecipeIngredient>, options: RecipeSaveOptions = {}): Promise<RecipeIngredient | undefined> {
    return db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(173410, 4)`);
      const [existing] = await tx.select().from(recipeIngredients).where(eq(recipeIngredients.id, id)).for("update");
      if (!existing) return undefined;
      const effective = { ...existing, ...ingredient };
      if (ingredient.subRecipeId) {
        const sub = await tx.execute(sql`SELECT id FROM recipes WHERE id=${ingredient.subRecipeId} AND is_active='true' FOR SHARE`);
        if (!sub.rows.length) throw Object.assign(new Error("La elaboración seleccionada está inactiva o no existe"), { statusCode: 409 });
      }
      await requireActiveInventoryReferences(tx, effective.inventoryItemId, effective.warehouseId);
      const resolved = await recipeLoadingCost(tx, effective, options);
      ingredient = { ...ingredient, unitCost: resolved.unitCost };
      const [updated] = await tx.update(recipeIngredients).set(ingredient as any).where(eq(recipeIngredients.id, id)).returning();
      return updated;
    });
  }

  async deleteRecipeIngredient(id: string): Promise<boolean> {
    const result = await db.delete(recipeIngredients).where(eq(recipeIngredients.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getOrderSplits(orderId: string): Promise<OrderSplit[]> {
    return db.select().from(orderSplits).where(eq(orderSplits.orderId, orderId));
  }

  async createOrderSplit(split: InsertOrderSplit): Promise<OrderSplit> {
    const [created] = await db.insert(orderSplits).values(split as any).returning();
    return created;
  }

  async updateOrderSplit(id: string, split: Partial<InsertOrderSplit>): Promise<OrderSplit | undefined> {
    const [updated] = await db.update(orderSplits).set(split as any).where(eq(orderSplits.id, id)).returning();
    return updated;
  }

  async deleteOrderSplitsByOrder(orderId: string): Promise<boolean> {
    const result = await db.delete(orderSplits).where(eq(orderSplits.orderId, orderId));
    return (result.rowCount ?? 0) >= 0;
  }

  async getItemCategories(): Promise<ItemCategory[]> {
    return db.select().from(itemCategories);
  }

  async getItemCategory(id: string): Promise<ItemCategory | undefined> {
    const [cat] = await db.select().from(itemCategories).where(eq(itemCategories.id, id));
    return cat;
  }

  async createItemCategory(category: InsertItemCategory): Promise<ItemCategory> {
    const [created] = await db.insert(itemCategories).values(category as any).returning();
    return created;
  }

  async updateItemCategory(id: string, category: Partial<InsertItemCategory>): Promise<ItemCategory | undefined> {
    const [updated] = await db.update(itemCategories).set(category as any).where(eq(itemCategories.id, id)).returning();
    return updated;
  }

  async deleteItemCategory(id: string): Promise<boolean> {
    const result = await db.delete(itemCategories).where(eq(itemCategories.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getBrands(): Promise<Brand[]> {
    return db.select().from(brands);
  }

  async createBrand(brand: InsertBrand): Promise<Brand> {
    const [created] = await db.insert(brands).values(brand as any).returning();
    return created;
  }

  async updateBrand(id: string, brand: Partial<InsertBrand>): Promise<Brand | undefined> {
    const [updated] = await db.update(brands).set(brand as any).where(eq(brands.id, id)).returning();
    return updated;
  }

  async deleteBrand(id: string): Promise<boolean> {
    const result = await db.delete(brands).where(eq(brands.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getInventoryItems(): Promise<InventoryItemWithDetails[]> {
    const items = await db.select().from(inventoryItems);
    const cats = await db.select().from(itemCategories);
    const brandRows = await db.select().from(brands);
    const links = await db.select().from(inventoryItemSuppliers);
    const supplierIds = [...new Set(links.map(link => link.accountingSupplierId))];
    const sups = supplierIds.length
      ? await db.select().from(accountingSuppliers).where(inArray(accountingSuppliers.id, supplierIds))
      : [];
    const catsMap = new Map(cats.map(c => [c.id, c]));
    const brandsMap = new Map(brandRows.map(b => [b.id, b]));
    const supsMap = new Map(sups.map(s => [s.id, s]));
    const linksMap = new Map<string, typeof links>();
    for (const link of links) linksMap.set(link.itemId, [...(linksMap.get(link.itemId) ?? []), link]);
    return items.map(i => ({
      ...i,
      category: i.categoryId ? catsMap.get(i.categoryId) : undefined,
      brand: i.brandId ? brandsMap.get(i.brandId) : undefined,
      suppliers: (linksMap.get(i.id) ?? []).flatMap(link => {
        const supplier = supsMap.get(link.accountingSupplierId);
        return supplier ? [{
          id: supplier.id,
          razonSocial: supplier.razonSocial,
          cuit: supplier.cuit,
          isPreferred: link.isPreferred,
        }] : [];
      }),
    }));
  }

  async getInventoryItem(id: string): Promise<InventoryItemWithDetails | undefined> {
    const [item] = await db.select().from(inventoryItems).where(eq(inventoryItems.id, id));
    if (!item) return undefined;
    const category = item.categoryId ? (await db.select().from(itemCategories).where(eq(itemCategories.id, item.categoryId)))[0] : undefined;
    const brand = item.brandId ? (await db.select().from(brands).where(eq(brands.id, item.brandId)))[0] : undefined;
    const links = await db.select().from(inventoryItemSuppliers).where(eq(inventoryItemSuppliers.itemId, id));
    const supplierIds = links.map(link => link.accountingSupplierId);
    const sups = supplierIds.length
      ? await db.select().from(accountingSuppliers).where(inArray(accountingSuppliers.id, supplierIds))
      : [];
    const supsMap = new Map(sups.map(s => [s.id, s]));
    return {
      ...item,
      category,
      brand,
      suppliers: links.flatMap(link => {
        const supplier = supsMap.get(link.accountingSupplierId);
        return supplier ? [{
          id: supplier.id,
          razonSocial: supplier.razonSocial,
          cuit: supplier.cuit,
          isPreferred: link.isPreferred,
        }] : [];
      }),
    };
  }

  async getInventoryItemsBelowMinStock(): Promise<InventoryItem[]> {
    return db.select().from(inventoryItems).where(
      sql`${inventoryItems.currentStock} < ${inventoryItems.minStock}`
    );
  }

  async createInventoryItem(item: InsertInventoryItem & { accountingSupplierIds?: number[]; preferredAccountingSupplierId?: number | null }): Promise<InventoryItem> {
    const { accountingSupplierIds = [], preferredAccountingSupplierId = null, ...itemValues } = item;
    if (!Array.isArray(accountingSupplierIds)) throw new Error("La lista de proveedores contables es inválida");
    const uniqueIds = [...new Set(accountingSupplierIds.map(Number))].filter(Number.isInteger);
    if (preferredAccountingSupplierId !== null && !uniqueIds.includes(Number(preferredAccountingSupplierId))) {
      throw new Error("El proveedor preferido debe estar asociado al artículo");
    }
    const [created] = await db.transaction(async (tx) => {
      if (uniqueIds.length) {
        const existingSuppliers = await tx
          .select({ id: accountingSuppliers.id })
          .from(accountingSuppliers)
          .where(inArray(accountingSuppliers.id, uniqueIds));
        if (uniqueIds.length !== existingSuppliers.length) {
          throw new Error("Uno o más proveedores contables no existen");
        }
      }
      const [newItem] = await tx.insert(inventoryItems).values(itemValues as any).returning();
      if (uniqueIds.length) {
        await tx.insert(inventoryItemSuppliers).values(uniqueIds.map(accountingSupplierId => ({
          itemId: newItem.id,
          accountingSupplierId,
          isPreferred: accountingSupplierId === Number(preferredAccountingSupplierId),
        })));
      }
      return [newItem];
    });
    return created;
  }

  async updateInventoryItem(id: string, item: Partial<InsertInventoryItem> & { accountingSupplierIds?: number[]; preferredAccountingSupplierId?: number | null; conversions?:unknown }, options?:{allowUnitCorrection?:boolean;allowReferencedDeactivation?:boolean}): Promise<InventoryItem | undefined> {
    if ('unitCorrectionPending' in item || 'unitCorrectionNote' in item) throw Object.assign(new Error('El estado de revisión de recetas lo administra el sistema'),{statusCode:400});
    const { accountingSupplierIds, preferredAccountingSupplierId, conversions, ...itemValues } = item;
    if (accountingSupplierIds !== undefined && !Array.isArray(accountingSupplierIds)) {
      throw new Error("La lista de proveedores contables es inválida");
    }
    if(itemValues.isActive !== undefined && !["true","false"].includes(itemValues.isActive as string)) throw Object.assign(new Error("Estado de artículo inválido"),{statusCode:400});
    if(itemValues.currentStock!==undefined)throw Object.assign(new Error('El stock se modifica mediante movimientos por depósito'),{statusCode:409});
    const [updated] = await db.transaction(async (tx) => {
      const current=await tx.execute(sql`SELECT unit, is_active FROM inventory_items WHERE id=${id} FOR UPDATE`);
      const unitChanged=itemValues.unit!==undefined && current.rows.length>0 && itemValues.unit!==current.rows[0].unit;
      if (itemValues.isActive === "false" && current.rows[0]?.is_active !== "false" && !options?.allowReferencedDeactivation) await protectInventoryItemDeactivation(tx, id);
      const correction=unitChanged && inventoryUnitCorrectionWindow.enabled && options?.allowUnitCorrection===true;
      if(unitChanged){
        if(!INVENTORY_UNITS.includes(itemValues.unit as any))throw Object.assign(new Error('Unidad de inventario inválida'),{statusCode:400});
        const references=await tx.execute(sql`SELECT 1 WHERE EXISTS(SELECT 1 FROM stock_movements WHERE item_id=${id}) OR EXISTS(SELECT 1 FROM warehouse_stock WHERE item_id=${id} AND current_stock<>0) OR EXISTS(SELECT 1 FROM recipe_ingredients WHERE inventory_item_id=${id}) OR EXISTS(SELECT 1 FROM recipes WHERE output_inventory_item_id=${id}) OR EXISTS(SELECT 1 FROM treatment_supplies WHERE inventory_item_id=${id}) OR EXISTS(SELECT 1 FROM inventory_consumption_jobs WHERE status='pending' AND lines @> ${JSON.stringify([{itemId:id}])}::jsonb)`);
        if(references.rows.length&&!correction)throw Object.assign(new Error('El artículo tiene stock o historial: conservá su unidad y configurá equivalencias.'),{statusCode:409});
        if(correction){
          // Keep the original quantities/units, but require deliberate review before
          // a queued consumption can use the corrected catalogue basis.
          await tx.execute(sql`UPDATE inventory_consumption_jobs j SET
            lines=(SELECT jsonb_agg(CASE WHEN line->>'itemId'=${id} THEN
              line || jsonb_build_object('unitCorrectionReview',true,'originalBaseUnit',COALESCE(line->>'originalBaseUnit',${String(current.rows[0].unit)}))
              ELSE line END ORDER BY ordinal)
              FROM jsonb_array_elements(j.lines) WITH ORDINALITY AS entries(line,ordinal)),
            error='Unidad base corregida: revisá la receta y actualizá el consumo pendiente antes de reintentar.'
            WHERE status='pending' AND lines @> ${JSON.stringify([{itemId:id}])}::jsonb`);
        }
        validateInventoryConversions(conversions??[],String(itemValues.unit));
        await tx.execute(sql`DELETE FROM inventory_unit_conversions WHERE item_id=${id}`);
        for(const line of (conversions??[]) as Array<{fromUnit:string;factor:string}>)await tx.execute(sql`INSERT INTO inventory_unit_conversions(item_id,from_unit,factor) VALUES(${id},${line.fromUnit},${line.factor})`);
      }
      const [result] = await tx.update(inventoryItems).set(itemValues as any).where(eq(inventoryItems.id, id)).returning();
      if (!result) return [];
      if (itemValues.costPrice !== undefined || unitChanged) {
        try {
          // A savepoint rolls back the ENTIRE cost cascade, including recipes
          // visited before the incompatible legacy ingredient was encountered.
          await tx.transaction(inner=>cascadeRecipeCostsFromInventoryItem(inner, id, parseFloat(String(result.costPrice ?? 0))));
          result.unitCorrectionPending=false; result.unitCorrectionNote=null;
        } catch(error:any) {
          if(!inventoryUnitCorrectionWindow.enabled || error?.code!=="INVENTORY_UNIT_EQUIVALENCE_REQUIRED") throw error;
          const note=String(error.message);
          await tx.update(inventoryItems).set({unitCorrectionPending:true,unitCorrectionNote:note}).where(eq(inventoryItems.id,id));
          result.unitCorrectionPending=true;result.unitCorrectionNote=note;
        }
      }
      if (accountingSupplierIds !== undefined) {
        const uniqueIds = [...new Set(accountingSupplierIds.map(Number))].filter(Number.isInteger);
        if (preferredAccountingSupplierId !== null && preferredAccountingSupplierId !== undefined && !uniqueIds.includes(Number(preferredAccountingSupplierId))) {
          throw new Error("El proveedor preferido debe estar asociado al artículo");
        }
        const existing = uniqueIds.length
          ? await tx.select({ id: accountingSuppliers.id }).from(accountingSuppliers).where(inArray(accountingSuppliers.id, uniqueIds))
          : [];
        if (existing.length !== uniqueIds.length) throw new Error("Uno o más proveedores contables no existen");
        await tx.delete(inventoryItemSuppliers).where(eq(inventoryItemSuppliers.itemId, id));
        if (uniqueIds.length) {
          await tx.insert(inventoryItemSuppliers).values(uniqueIds.map(accountingSupplierId => ({
            itemId: id,
            accountingSupplierId,
            isPreferred: accountingSupplierId === Number(preferredAccountingSupplierId),
          })));
        }
      }
      return [result];
    });
    return updated;
  }

  async inventoryItemHasMovement(id: string): Promise<boolean> {
    const [mv] = await db.select({ id: stockMovements.id }).from(stockMovements).where(eq(stockMovements.itemId, id)).limit(1);
    if (mv) return true;
    const [ing] = await db.select({ id: recipeIngredients.id }).from(recipeIngredients).where(eq(recipeIngredients.inventoryItemId, id)).limit(1);
    if (ing) return true;
    const [ws] = await db.select({ id: warehouseStock.id }).from(warehouseStock).where(
      and(eq(warehouseStock.itemId, id), sql`${warehouseStock.currentStock} <> 0`)
    ).limit(1);
    if (ws) return true;
    const [item] = await db.select({ currentStock: inventoryItems.currentStock }).from(inventoryItems).where(eq(inventoryItems.id, id));
    return !!item && parseFloat(item.currentStock ?? "0") !== 0;
  }

  async deleteInventoryItem(id: string): Promise<{ deleted: boolean; deactivated: boolean }> {
    const updated = await this.updateInventoryItem(id, {isActive:"false"});
    return {deleted:false, deactivated:!!updated};
  }

  async getStockMovements(itemId?: string): Promise<StockMovementWithItem[]> {
    let movements: StockMovement[];
    if (itemId) {
      movements = await db.select().from(stockMovements).where(eq(stockMovements.itemId, itemId)).orderBy(desc(stockMovements.createdAt));
    } else {
      movements = await db.select().from(stockMovements).orderBy(desc(stockMovements.createdAt));
    }
    const items = await db.select().from(inventoryItems);
    const itemsMap = new Map(items.map(i => [i.id, i]));
    const reversals = await db.select({sourceId: stockMovements.sourceId}).from(stockMovements).where(eq(stockMovements.sourceType,"movement_reversal"));
    const cancelledIds = new Set(reversals.map(r => r.sourceId));
    return movements.map(m => ({ ...m, annulled: cancelledIds.has(m.id), item: itemsMap.get(m.itemId)! }));
  }

  async createStockMovement(movement: InsertStockMovement): Promise<StockMovement> {
    const [created] = await db.insert(stockMovements).values(movement as any).returning();
    return created;
  }

  async planStockFromOrder(orderItems: Array<{menuItemId:string;quantity:number}>) {
    const planned: import('./inventoryStockEngine').ConsumptionLine[]=[];
    for (const line of orderItems) {
      const recipe=await this.getRecipeByMenuItem(line.menuItemId);
      if(!recipe || !recipe.ingredients.length){
        const menu=await this.getMenuItem(line.menuItemId);
        const product=menu?.inventoryItemId ? await this.getInventoryItem(menu.inventoryItemId) : undefined;
        if(product && product.itemKind!=='plato')planned.push({itemId:product.id,quantity:line.quantity,name:product.name});
        else planned.push({itemId:null,quantity:line.quantity,name:'Plato sin receta: '+(menu?.name || line.menuItemId)});
        continue;
      }
      try {planned.push(...await planIngredientsWithActualQuantities(id=>this.getRecipe(id),recipe.ingredients.map(ingredient=>({ingredient,actualGrossQuantity:grossQuantityFor(ingredient,line.quantity)}))));}
      catch(e:any){planned.push({itemId:null,quantity:line.quantity,name:e.message});}
    }
    // An automatic sale uses the last transfer destination, never a stale recipe warehouse setting.
    return planned.map(l=>({...l,warehouseId:null}));
  }
  async deductStockFromOrder(orderId:string,orderItems:Array<{menuItemId:string;quantity:number}>,actor?:string){
    return queueAutomaticConsumption('restaurant_order',orderId,await this.planStockFromOrder(orderItems),actor);
  }

  async getSpaCabins(): Promise<SpaCabin[]> {
    return db.select().from(spaCabins);
  }

  async getSpaCabin(id: string): Promise<SpaCabin | undefined> {
    const [cabin] = await db.select().from(spaCabins).where(eq(spaCabins.id, id));
    return cabin;
  }

  async createSpaCabin(cabin: InsertSpaCabin): Promise<SpaCabin> {
    const [created] = await db.insert(spaCabins).values(cabin as any).returning();
    return created;
  }

  async updateSpaCabin(id: string, cabin: Partial<InsertSpaCabin>): Promise<SpaCabin | undefined> {
    const [updated] = await db.update(spaCabins).set(cabin as any).where(eq(spaCabins.id, id)).returning();
    return updated;
  }

  async deleteSpaCabin(id: string): Promise<boolean> {
    const result = await db.delete(spaCabins).where(eq(spaCabins.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getSpaTreatmentCategories(): Promise<SpaTreatmentCategory[]> {
    return db.select().from(spaTreatmentCategories);
  }

  async getSpaTreatmentCategory(id: string): Promise<SpaTreatmentCategory | undefined> {
    const [cat] = await db.select().from(spaTreatmentCategories).where(eq(spaTreatmentCategories.id, id));
    return cat;
  }

  async createSpaTreatmentCategory(category: InsertSpaTreatmentCategory): Promise<SpaTreatmentCategory> {
    const [created] = await db.insert(spaTreatmentCategories).values(category as any).returning();
    return created;
  }

  async updateSpaTreatmentCategory(id: string, category: Partial<InsertSpaTreatmentCategory>): Promise<SpaTreatmentCategory | undefined> {
    const [updated] = await db.update(spaTreatmentCategories).set(category as any).where(eq(spaTreatmentCategories.id, id)).returning();
    return updated;
  }

  async deleteSpaTreatmentCategory(id: string): Promise<boolean> {
    const result = await db.delete(spaTreatmentCategories).where(eq(spaTreatmentCategories.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getSpaTreatments(): Promise<SpaTreatment[]> {
    return db.select().from(spaTreatments).where(eq(spaTreatments.isActive, "true"));
  }

  async getSpaTreatment(id: string): Promise<SpaTreatment | undefined> {
    const [treatment] = await db.select().from(spaTreatments).where(eq(spaTreatments.id, id));
    return treatment;
  }

  async getSpaTreatmentsByCategory(categoryId: string): Promise<SpaTreatment[]> {
    return db.select().from(spaTreatments).where(
      and(eq(spaTreatments.categoryId, categoryId), eq(spaTreatments.isActive, "true"))
    );
  }

  async createSpaTreatment(treatment: InsertSpaTreatment): Promise<SpaTreatment> {
    const [created] = await db.insert(spaTreatments).values(treatment as any).returning();
    return created;
  }

  async updateSpaTreatment(id: string, treatment: Partial<InsertSpaTreatment>): Promise<SpaTreatment | undefined> {
    const [updated] = await db.update(spaTreatments).set(treatment as any).where(eq(spaTreatments.id, id)).returning();
    return updated;
  }

  async deleteSpaTreatment(id: string): Promise<boolean> {
    const result = await db.delete(spaTreatments).where(eq(spaTreatments.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  private async enrichSpaAppointmentsBulk(appointments: SpaAppointment[]): Promise<SpaAppointmentWithDetails[]> {
    if (appointments.length === 0) return [];

    const apptIds = appointments.map(a => a.id);
    const idsSql = sql.join(apptIds.map(id => sql`${id}`), sql`, `);

    const [result, resourceRows] = await Promise.all([
      db.execute(sql`
      SELECT
        sa.id AS "appointmentId",
        -- MAX(jsonb) no existe en PostgreSQL; castear a text para el agregado y volver a jsonb.
        MAX(CASE WHEN sc.id IS NOT NULL THEN jsonb_build_object(
          'id',          sc.id,
          'name',        sc.name,
          'description', sc.description,
          'isActive',    sc.is_active
        )::text END)::jsonb AS cabin,
        MAX(CASE WHEN st.id IS NOT NULL THEN jsonb_build_object(
          'id',              st.id,
          'categoryId',      st.category_id,
          'name',            st.name,
          'description',     st.description,
          'durationMinutes', st.duration_minutes,
          'price',           st.price,
          'isActive',        st.is_active,
          'isCircuit',       st.is_circuit
        )::text END)::jsonb AS treatment
      FROM spa_appointments sa
      LEFT JOIN spa_cabins     sc ON sc.id = sa.cabin_id
      LEFT JOIN spa_treatments st ON st.id = sa.treatment_id
      WHERE sa.id IN (${idsSql})
      GROUP BY sa.id
      `),
      db
        .select({
          id: spaAppointmentResources.id,
          appointmentId: spaAppointmentResources.appointmentId,
          cabinId: spaAppointmentResources.cabinId,
          resourceTreatmentId: spaAppointmentResources.resourceTreatmentId,
          startTime: spaAppointmentResources.startTime,
          endTime: spaAppointmentResources.endTime,
          durationMinutes: spaAppointmentResources.durationMinutes,
          sortOrder: spaAppointmentResources.sortOrder,
          createdAt: spaAppointmentResources.createdAt,
          cabinName: spaCabins.name,
          cabinDescription: spaCabins.description,
          cabinIsActive: spaCabins.isActive,
        })
        .from(spaAppointmentResources)
        .leftJoin(spaCabins, eq(spaCabins.id, spaAppointmentResources.cabinId))
        .where(inArray(spaAppointmentResources.appointmentId, apptIds)),
    ]);

    // Plain follow-up lookup rather than a second (aliased) join to
    // spa_treatments — a resource that's a treatment (e.g. a massage bundled
    // into a circuit) is the rare case, so this keeps the main query simple.
    const resourceTreatmentIds = [...new Set(resourceRows.map(r => r.resourceTreatmentId).filter((id): id is string => !!id))];
    const resourceTreatmentById = resourceTreatmentIds.length > 0
      ? new Map((await db.select({ id: spaTreatments.id, name: spaTreatments.name, description: spaTreatments.description })
          .from(spaTreatments)
          .where(inArray(spaTreatments.id, resourceTreatmentIds))
        ).map(t => [t.id, t]))
      : new Map<string, { id: string; name: string; description: string | null }>();

    const rowMap = new Map((result.rows as any[]).map(r => [r.appointmentId, r]));
    const resourcesMap = new Map<string, any[]>();
    for (const resource of resourceRows) {
      if (!resourcesMap.has(resource.appointmentId)) resourcesMap.set(resource.appointmentId, []);
      const resourceTreatment = resource.resourceTreatmentId ? resourceTreatmentById.get(resource.resourceTreatmentId) : undefined;
      resourcesMap.get(resource.appointmentId)!.push({
        id: resource.id,
        appointmentId: resource.appointmentId,
        cabinId: resource.cabinId,
        resourceTreatmentId: resource.resourceTreatmentId,
        startTime: resource.startTime,
        endTime: resource.endTime,
        durationMinutes: resource.durationMinutes,
        sortOrder: resource.sortOrder,
        createdAt: resource.createdAt,
        cabin: resource.cabinName ? {
          id: resource.cabinId,
          name: resource.cabinName,
          description: resource.cabinDescription,
          isActive: resource.cabinIsActive,
        } : undefined,
        resourceTreatment: resourceTreatment ? {
          id: resourceTreatment.id,
          name: resourceTreatment.name,
          description: resourceTreatment.description,
        } : undefined,
      });
    }
    for (const resources of resourcesMap.values()) {
      resources.sort((a, b) => a.sortOrder - b.sortOrder || a.startTime.localeCompare(b.startTime));
    }

    return appointments.map(a => {
      const row = rowMap.get(a.id) as any;
      return {
        ...a,
        cabin:     (row?.cabin     as any) ?? undefined,
        treatment: (row?.treatment as any) ?? undefined,
        resourceReservations: resourcesMap.get(a.id) ?? [],
      };
    });
  }

  async getSpaAppointments(date?: string): Promise<SpaAppointmentWithDetails[]> {
    let appointments: SpaAppointment[];
    if (date) {
      appointments = await db.select().from(spaAppointments).where(eq(spaAppointments.appointmentDate, date));
    } else {
      appointments = await db.select().from(spaAppointments);
    }

    const enriched = await this.enrichSpaAppointmentsBulk(appointments);
    return enriched.sort((a, b) => a.startTime.localeCompare(b.startTime));
  }

  async getSpaAppointment(id: string): Promise<SpaAppointmentWithDetails | undefined> {
    const [appt] = await db.select().from(spaAppointments).where(eq(spaAppointments.id, id));
    if (!appt) return undefined;
    const [enriched] = await this.enrichSpaAppointmentsBulk([appt]);
    return enriched;
  }

  async getSpaAppointmentsByCabin(cabinId: string, date: string): Promise<SpaAppointment[]> {
    return db.select().from(spaAppointments).where(
      and(eq(spaAppointments.cabinId, cabinId), eq(spaAppointments.appointmentDate, date))
    );
  }

  async getSpaAppointmentsByDateRange(startDate: string, endDate: string): Promise<SpaAppointmentWithDetails[]> {
    const appointments = await db.select().from(spaAppointments).where(
      and(
        sql`${spaAppointments.appointmentDate} >= ${startDate}`,
        sql`${spaAppointments.appointmentDate} <= ${endDate}`
      )
    );

    const enriched = await this.enrichSpaAppointmentsBulk(appointments);
    return enriched.sort((a, b) => {
      if (a.appointmentDate !== b.appointmentDate) {
        return a.appointmentDate.localeCompare(b.appointmentDate);
      }
      return a.startTime.localeCompare(b.startTime);
    });
  }

  async createSpaAppointment(appointment: InsertSpaAppointment): Promise<SpaAppointment> {
    const [created] = await db.insert(spaAppointments).values(appointment as any).returning();
    return created;
  }

  async updateSpaAppointment(id: string, appointment: Partial<InsertSpaAppointment>): Promise<SpaAppointment | undefined> {
    const [updated] = await db.update(spaAppointments).set(appointment as any).where(eq(spaAppointments.id, id)).returning();
    return updated;
  }

  async deleteSpaAppointment(_id: string): Promise<boolean> {
    throw Object.assign(new Error("Los turnos SPA no se borran: deben cancelarse con motivo"), { statusCode: 409 });
  }

  async getSpaAccounts(status?: SpaAccountStatus): Promise<SpaAccountWithItems[]> {
    const accounts = await (status
      ? db.select().from(spaAccounts).where(eq(spaAccounts.status, status))
      : db.select().from(spaAccounts));

    if (accounts.length === 0) return [];

    const accountIds = accounts.map(a => a.id);
    const appointmentIds = [...new Set(accounts.map(a => a.appointmentId).filter(Boolean))];

    // Three parallel queries instead of five sequential full-table scans
    const [allItems, allPayments, appointmentRows] = await Promise.all([
      db.select().from(spaAccountItems).where(inArray(spaAccountItems.accountId, accountIds)),
      db.select().from(spaPayments).where(inArray(spaPayments.accountId, accountIds)),
      appointmentIds.length
        ? db.select({
            id: spaAppointments.id,
            cabinId: spaAppointments.cabinId,
            treatmentId: spaAppointments.treatmentId,
            professionalId: spaAppointments.professionalId,
            guestId: spaAppointments.guestId,
            guestName: spaAppointments.guestName,
            guestLastName: spaAppointments.guestLastName,
            guestPhone: spaAppointments.guestPhone,
            guestEmail: spaAppointments.guestEmail,
            reservationId: spaAppointments.reservationId,
            appointmentDate: spaAppointments.appointmentDate,
            startTime: spaAppointments.startTime,
            endTime: spaAppointments.endTime,
            status: spaAppointments.status,
            notes: spaAppointments.notes,
            createdAt: spaAppointments.createdAt,
            cabinName: spaCabins.name,
            cabinDescription: spaCabins.description,
            cabinIsActive: spaCabins.isActive,
            treatmentCategoryId: spaTreatments.categoryId,
            treatmentName: spaTreatments.name,
            treatmentDescription: spaTreatments.description,
            treatmentDurationMinutes: spaTreatments.durationMinutes,
            treatmentPrice: spaTreatments.price,
            treatmentIsActive: spaTreatments.isActive,
          })
          .from(spaAppointments)
          .leftJoin(spaCabins, eq(spaCabins.id, spaAppointments.cabinId))
          .leftJoin(spaTreatments, eq(spaTreatments.id, spaAppointments.treatmentId))
          .where(inArray(spaAppointments.id, appointmentIds))
        : Promise.resolve([]),
    ]);

    const itemsMap = new Map<string, typeof allItems>();
    for (const item of allItems) {
      if (!itemsMap.has(item.accountId)) itemsMap.set(item.accountId, []);
      itemsMap.get(item.accountId)!.push(item);
    }
    const paymentsMap = new Map<string, typeof allPayments>();
    for (const pmt of allPayments) {
      if (!paymentsMap.has(pmt.accountId)) paymentsMap.set(pmt.accountId, []);
      paymentsMap.get(pmt.accountId)!.push(pmt);
    }
    const appointmentMap = new Map(
      appointmentRows.map(row => [
        row.id,
        {
          id: row.id,
          cabinId: row.cabinId,
          treatmentId: row.treatmentId,
          professionalId: row.professionalId,
          guestId: row.guestId,
          guestName: row.guestName,
          guestLastName: row.guestLastName,
          guestPhone: row.guestPhone,
          guestEmail: row.guestEmail,
          reservationId: row.reservationId,
          appointmentDate: row.appointmentDate,
          startTime: row.startTime,
          endTime: row.endTime,
          status: row.status,
          notes: row.notes,
          createdAt: row.createdAt,
          cabin: {
            id: row.cabinId,
            name: row.cabinName!,
            description: row.cabinDescription ?? null,
            isActive: row.cabinIsActive ?? null,
          } as SpaCabin,
          treatment: {
            id: row.treatmentId,
            categoryId: row.treatmentCategoryId ?? null,
            name: row.treatmentName!,
            description: row.treatmentDescription ?? null,
            durationMinutes: row.treatmentDurationMinutes!,
            price: row.treatmentPrice!,
            isActive: row.treatmentIsActive ?? null,
          } as SpaTreatment,
        } as SpaAppointmentWithDetails,
      ])
    );

    return accounts.map(account => ({
      ...account,
      items: itemsMap.get(account.id) ?? [],
      payments: paymentsMap.get(account.id) ?? [],
      appointment: appointmentMap.get(account.appointmentId),
    }));
  }

  async getSpaAccount(id: string): Promise<SpaAccountWithItems | undefined> {
    const [account] = await db.select().from(spaAccounts).where(eq(spaAccounts.id, id));
    if (!account) return undefined;
    return this.enrichSpaAccount(account);
  }

  private async enrichSpaAccount(account: SpaAccount): Promise<SpaAccountWithItems> {
    // Single round-trip: correlated subqueries aggregate items and payments as JSON arrays;
    // appointment with cabin and treatment details resolved via LEFT JOINs.
    const result = await db.execute(sql`
      SELECT
        (
          SELECT COALESCE(json_agg(jsonb_build_object(
            'id',          i.id,
            'accountId',   i.account_id,
            'description', i.description,
            'quantity',    i.quantity,
            'unitPrice',   i.unit_price,
            'subtotal',    i.subtotal,
            'itemType',    i.item_type,
            'notes',       i.notes,
            'createdAt',   i.created_at
          )), '[]'::json)
          FROM spa_account_items i
          WHERE i.account_id = ${account.id}
        ) AS items,
        (
          SELECT COALESCE(json_agg(jsonb_build_object(
            'id',              p.id,
            'accountId',       p.account_id,
            'amount',          p.amount,
            'method',          p.method,
            'isAdvance',       p.is_advance,
            'appointmentId',   p.appointment_id,
            'reservationId',   p.reservation_id,
            'notes',           p.notes,
            'createdAt',       p.created_at,
            'status',          p.status,
            'motivoAnulacion', p.motivo_anulacion,
            'anuladoAt',       p.anulado_at
          )), '[]'::json)
          FROM spa_payments p
          WHERE p.account_id = ${account.id}
        ) AS payments,
        CASE WHEN appt.id IS NOT NULL
          THEN jsonb_build_object(
            'id',              appt.id,
            'cabinId',         appt.cabin_id,
            'treatmentId',     appt.treatment_id,
            'professionalId',  appt.professional_id,
            'guestId',         appt.guest_id,
            'guestName',       appt.guest_name,
            'guestLastName',   appt.guest_last_name,
            'guestPhone',      appt.guest_phone,
            'guestEmail',      appt.guest_email,
            'reservationId',   appt.reservation_id,
            'appointmentDate', appt.appointment_date,
            'startTime',       appt.start_time,
            'endTime',         appt.end_time,
            'status',          appt.status,
            'notes',           appt.notes,
            'createdAt',       appt.created_at,
            'cabin', jsonb_build_object(
              'id',          cab.id,
              'name',        cab.name,
              'description', cab.description,
              'isActive',    cab.is_active
            ),
            'treatment', jsonb_build_object(
              'id',              tr.id,
              'categoryId',      tr.category_id,
              'name',            tr.name,
              'description',     tr.description,
              'durationMinutes', tr.duration_minutes,
              'price',           tr.price,
              'isActive',        tr.is_active
            )
          )
          ELSE NULL
        END AS appointment
      FROM spa_accounts a
      LEFT JOIN spa_appointments appt ON appt.id = a.appointment_id
      LEFT JOIN spa_cabins cab ON cab.id = appt.cabin_id
      LEFT JOIN spa_treatments tr ON tr.id = appt.treatment_id
      WHERE a.id = ${account.id}
    `);
    const row = result.rows[0] as any;
    return {
      ...account,
      items: (row?.items as SpaAccountItem[]) ?? [],
      payments: (row?.payments as SpaPayment[]) ?? [],
      appointment: (row?.appointment as SpaAppointmentWithDetails | null) ?? undefined,
    };
  }

  async getSpaAccountByAppointment(appointmentId: string): Promise<SpaAccountWithItems | undefined> {
    const [account] = await db.select().from(spaAccounts).where(eq(spaAccounts.appointmentId, appointmentId));
    if (!account) return undefined;
    return this.enrichSpaAccount(account);
  }

  async createSpaAccount(account: InsertSpaAccount): Promise<SpaAccount> {
    const [created] = await db.insert(spaAccounts).values(account as any).returning();
    return created;
  }

  async updateSpaAccount(id: string, account: Partial<InsertSpaAccount>): Promise<SpaAccount | undefined> {
    const [updated] = await db.update(spaAccounts).set(account as any).where(eq(spaAccounts.id, id)).returning();
    return updated;
  }

  async closeSpaAccount(id: string, chargedTo: string, receiptType?: string): Promise<SpaAccount | undefined> {
    const [account] = await db.select().from(spaAccounts).where(eq(spaAccounts.id, id));
    if (!account) return undefined;

    const items = await db.select().from(spaAccountItems).where(eq(spaAccountItems.accountId, id));
    const total = items.reduce((sum, item) => sum + parseFloat(item.subtotal), 0);
    const pmts = await db.select().from(spaPayments).where(eq(spaPayments.accountId, id));
    const totalPaid = pmts.filter(p => p.status !== "anulado").reduce((sum, p) => sum + parseFloat(p.amount), 0);

    const [updated] = await db.update(spaAccounts).set({
      status: "closed",
      subtotal: total.toFixed(2),
      total: total.toFixed(2),
      totalPaid: totalPaid.toFixed(2),
      receiptType: receiptType ?? null,
      closedAt: new Date(),
      chargedTo,
    }).where(eq(spaAccounts.id, id)).returning();

    if (chargedTo.startsWith("room:")) {
      const reservationId = chargedTo.replace("room:", "");
      const [reservation] = await db.select().from(reservations).where(eq(reservations.id, reservationId));
      if (reservation) {
        await db.insert(charges).values({
          reservationId,
          category: "spa",
          description: "Servicios SPA",
          amount: total.toFixed(2),
          date: new Date().toISOString().split("T")[0],
          createdBy: null,
        } as any);
      }
    }

    return updated;
  }

  async getSpaAccountItems(accountId: string): Promise<SpaAccountItem[]> {
    return db.select().from(spaAccountItems).where(eq(spaAccountItems.accountId, accountId));
  }

  async createSpaAccountItem(item: InsertSpaAccountItem): Promise<SpaAccountItem> {
    const [created] = await db.insert(spaAccountItems).values(item as any).returning();
    return created;
  }

  async updateSpaAccountItem(id: string, item: Partial<InsertSpaAccountItem>,actor?:string): Promise<SpaAccountItem | undefined> {
    return withDatabaseTransaction(async()=>{
      const record=await db.execute(sql`SELECT * FROM spa_account_items WHERE id=${id} FOR UPDATE`);const before:any=record.rows[0];if(!before)return undefined;
      const account=await db.execute(sql`SELECT status FROM spa_accounts WHERE id=${before.account_id} FOR UPDATE`);
      if(!account.rows.length || account.rows[0].status!=='open')throw Object.assign(new Error('La cuenta debe estar abierta para modificar sus cargos'),{statusCode:409});
      if(item.accountId!==undefined && item.accountId!==before.account_id)throw Object.assign(new Error('No se puede mover un cargo a otra cuenta'),{statusCode:409});
      if((item.quantity!==undefined && Number(item.quantity)!==Number(before.quantity)) || (item.inventoryItemId!==undefined && item.inventoryItemId!==before.inventory_item_id)){
        const job=await db.execute(sql`SELECT status FROM inventory_consumption_jobs WHERE source_type='spa_account_item' AND source_id=${id} FOR UPDATE`);
        const moves=await db.execute(sql`SELECT id FROM stock_movements WHERE source_type='spa_account_item' AND source_id=${id} LIMIT 1`);
        if(job.rows.some((j:any)=>j.status!=='cancelled') || moves.rows.length)throw Object.assign(new Error('El producto ya tiene un consumo asociado. Revertí el consumo desde Inventario y cargá un nuevo renglón.'),{statusCode:409});
      }
      const quantity=Number(item.quantity ?? before.quantity),price=Number(item.unitPrice ?? before.unit_price);
      if(!Number.isSafeInteger(quantity)||quantity<=0||!Number.isFinite(price)||price<0)throw Object.assign(new Error('Cantidad o precio inválidos'),{statusCode:400});
      const [updated]=await db.update(spaAccountItems).set({...item,subtotal:(quantity*price).toFixed(2)} as any).where(eq(spaAccountItems.id,id)).returning();
      if(updated)await this.updateFolioMovementBySource('spa_item',id,{amount:Number(updated.subtotal),description:updated.description});
      if(actor)await db.execute(sql`INSERT INTO audit_logs(user_id,action,module,entity_type,entity_id,description,details,timestamp) VALUES(${actor},'update','spa','spa_account_item',${id},'Cargo SPA editado',${JSON.stringify({before,after:updated})},now())`);
      return updated;
    });
  }

  async deleteSpaAccountItem(id: string,actor?:string): Promise<boolean> {
    return withDatabaseTransaction(async()=>{
      const record=await db.execute(sql`SELECT * FROM spa_account_items WHERE id=${id} FOR UPDATE`);const before:any=record.rows[0];if(!before)return false;
      const account=await db.execute(sql`SELECT status FROM spa_accounts WHERE id=${before.account_id} FOR UPDATE`);
      if(!account.rows.length || account.rows[0].status!=='open')throw Object.assign(new Error('La cuenta debe estar abierta para eliminar un cargo'),{statusCode:409});
      const job=await db.execute(sql`SELECT status FROM inventory_consumption_jobs WHERE source_type='spa_account_item' AND source_id=${id} FOR UPDATE`);
      const moves=await db.execute(sql`SELECT id FROM stock_movements WHERE source_type='spa_account_item' AND source_id=${id} LIMIT 1`);
      const reversed=await db.execute(sql`SELECT id FROM inventory_source_reversals WHERE source_type='spa_account_item' AND source_id=${id} AND completed_at IS NOT NULL`);
      if(job.rows.some((j:any)=>j.status!=='cancelled') || (moves.rows.length&&!reversed.rows.length))throw Object.assign(new Error('Revertí o cancelá primero el consumo desde Inventario; borrar el renglón no devuelve mercadería automáticamente.'),{statusCode:409});
      const ledger=await db.select().from(folioMovements).where(and(eq(folioMovements.sourceType,'spa_item'),eq(folioMovements.sourceId,id)));
      for(const movement of ledger)await this.addFolioAdjustment(movement.folioId,'void',Number(movement.amount),'Cargo SPA eliminado: '+before.description,actor,movement.id,'Cargo eliminado de una cuenta abierta');
      if(actor)await db.execute(sql`INSERT INTO audit_logs(user_id,action,module,entity_type,entity_id,description,details,timestamp) VALUES(${actor},'delete','spa','spa_account_item',${id},'Cargo SPA eliminado',${JSON.stringify({before})},now())`);
      const result=await db.delete(spaAccountItems).where(eq(spaAccountItems.id,id));return (result.rowCount ?? 0)>0;
    });
  }

  async getSpaPayments(accountId: string): Promise<SpaPayment[]> {
    return db.select().from(spaPayments).where(eq(spaPayments.accountId, accountId));
  }

  async createSpaPayment(payment: InsertSpaPayment): Promise<SpaPayment> {
    const [created] = await db.insert(spaPayments).values(payment as any).returning();
    return created;
  }

  async deleteSpaPayment(_id: string): Promise<boolean> {
    throw Object.assign(new Error("Los pagos SPA no se borran: deben anularse con motivo"), { statusCode: 409 });
  }

  // Treatment Supplies
  async getTreatmentSupplies(treatmentId: string): Promise<TreatmentSupply[]> {
    return db.select().from(treatmentSupplies).where(eq(treatmentSupplies.treatmentId, treatmentId));
  }

  async createTreatmentSupply(supply: InsertTreatmentSupply): Promise<TreatmentSupply> {
    return db.transaction(async tx => {
      await requireActiveInventoryReferences(tx, supply.inventoryItemId);
      const [created] = await tx.insert(treatmentSupplies).values(supply as any).returning();
      return created;
    });
  }

  async deleteTreatmentSupply(id: string): Promise<boolean> {
    const result = await db.delete(treatmentSupplies).where(eq(treatmentSupplies.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async deductStockFromSpaAccount(accountId:string,actor?:string):Promise<void>{
    const account=await this.getSpaAccount(accountId);if(!account?.appointmentId)return;
    const [appointment]=await db.select().from(spaAppointments).where(eq(spaAppointments.id,account.appointmentId));
    if(!appointment?.treatmentId)return;
    const supplies=await this.getTreatmentSupplies(appointment.treatmentId);if(!supplies.length)return;
    await queueAutomaticConsumption('spa_account',accountId,supplies.map(s=>({itemId:s.inventoryItemId,quantity:Number(s.quantity),unit:s.unit})),actor);
  }
  async deductStockForSoldSpaProduct(inventoryItemId:string,quantity:number,accountItemId:string,actor?:string):Promise<void>{
    await queueAutomaticConsumption('spa_account_item',accountItemId,[{itemId:inventoryItemId,quantity}],actor);
  }

  async getEventRooms(): Promise<EventRoom[]> {
    return db.select(eventRoomPlanningColumns()).from(eventRooms).where(sql`${eventRooms.id} NOT LIKE 'restaurant-event-area-%' AND NOT EXISTS(SELECT 1 FROM events e JOIN restaurant_events re ON re.event_id=e.id WHERE e.event_room_id=${eventRooms.id})`);
  }

  async getEventRoom(id: string): Promise<EventRoom | undefined> {
    const [room] = await db.select(eventRoomPlanningColumns()).from(eventRooms).where(eq(eventRooms.id, id));
    return room;
  }

  async createEventRoom(room: InsertEventRoom): Promise<EventRoom> {
    return withDatabaseTransaction(async () => {
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('events:room-bookings'))`);
      const catalog = await db.select(eventRoomPlanningColumns()).from(eventRooms);
      const candidate = { ...room, id: randomUUID() };
      if (isParqueUrquiza(candidate) && !candidate.componentRoomIds?.length) candidate.componentRoomIds = parqueUrquizaParts(catalog);
      try { eventRoomResources([candidate.id], [...catalog, candidate]); } catch (e: any) { throw Object.assign(e, { statusCode: 400 }); }
      const { componentRoomIds, ...core } = candidate;
      const [created] = await db.insert(eventRooms).values(core as any).returning();
      await saveEventRoomComponents(created.id, componentRoomIds);
      return { ...created, componentRoomIds };
    });
  }

  async updateEventRoom(id: string, room: Partial<InsertEventRoom>): Promise<EventRoom | undefined> {
    return withDatabaseTransaction(async () => {
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('events:room-bookings'))`);
      const catalog = await db.select(eventRoomPlanningColumns()).from(eventRooms), current = catalog.find(r => r.id === id);
      if (!current) return undefined;
      const candidate = { ...current, ...room, id };
      if (isParqueUrquiza(candidate) && !candidate.componentRoomIds?.length) candidate.componentRoomIds = parqueUrquizaParts(catalog);
      try { for (const entry of catalog.map(r => r.id === id ? candidate : r)) eventRoomResources([entry.id], catalog.map(r => r.id === id ? candidate : r)); } catch (e: any) { throw Object.assign(e, { statusCode: 400 }); }
      if (JSON.stringify(current.componentRoomIds) !== JSON.stringify(candidate.componentRoomIds)) {
        const used = await db.execute(sql`SELECT 1 FROM events WHERE event_room_id=${id} OR ${id}=ANY(event_room_ids) LIMIT 1`);
        const parent = await db.execute(sql`SELECT 1 FROM event_rooms WHERE ${id}=ANY(component_room_ids) LIMIT 1`);
        if (used.rows.length || parent.rows.length) throw Object.assign(new Error('El espacio combinado ya tiene historial. Conservamos sus salones integrantes.'), { statusCode: 409 });
      }
      const { componentRoomIds: _components, ...core } = room;
      const [updated] = Object.keys(core).length ? await db.update(eventRooms).set(core as Partial<EventRoom>).where(eq(eventRooms.id, id)).returning() : [current];
      await saveEventRoomComponents(id, candidate.componentRoomIds);
      return { ...updated, componentRoomIds: candidate.componentRoomIds };
    });
  }

  async deleteEventRoom(id: string): Promise<boolean> {
    return withDatabaseTransaction(async () => {
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('events:room-bookings'))`);
      const used = await db.execute(sql`SELECT 1 FROM events WHERE event_room_id=${id} OR ${id}=ANY(event_room_ids) LIMIT 1`);
      const part = await db.execute(sql`SELECT 1 FROM event_rooms WHERE ${id}=ANY(component_room_ids) LIMIT 1`);
      if (used.rows.length || part.rows.length) throw Object.assign(new Error('El salón tiene eventos o integra un espacio combinado. Podés desactivarlo para conservar el historial.'), { statusCode: 409 });
      const result = await db.delete(eventRooms).where(eq(eventRooms.id, id));
      return (result.rowCount ?? 0) > 0;
    });
  }

  private async enrichEvent(event: HotelEvent): Promise<EventWithDetails> {
    const roomCatalog = await db.select(eventRoomPlanningColumns()).from(eventRooms);
    const includedIds = selectedEventRoomIds(event).some(id => id.startsWith("restaurant-event-area-")) ? selectedEventRoomIds(event) : [...selectedEventRoomIds(event), ...eventRoomResources(selectedEventRoomIds(event), roomCatalog.filter(room => !room.id.startsWith("restaurant-event-area-")))];
    const selectedRooms = roomCatalog.filter(room => includedIds.includes(room.id));
    const eventRoom = selectedRooms.find(room => room.id === event.eventRoomId);
    const company = event.companyId ? (await db.select().from(companies).where(eq(companies.id, event.companyId)))[0] : undefined;
    const chargesList = await db.select().from(eventCharges).where(eq(eventCharges.eventId, event.id));
    const allChargeTypes = await db.select().from(eventChargeTypes);
    const chargeTypesMap = new Map(allChargeTypes.map(ct => [ct.id, ct]));
    const chargesWithType: EventChargeWithType[] = chargesList.map(c => ({
      ...c,
      chargeType: c.chargeTypeId ? chargeTypesMap.get(c.chargeTypeId) : undefined,
    }));
    const paymentsList = await db.select().from(eventPayments).where(eq(eventPayments.eventId, event.id));
    return { ...event, eventRoom, eventRooms: selectedRooms, company, charges: chargesWithType, payments: paymentsList };
  }

  async getEvents(): Promise<EventWithDetails[]> {
    const allEvents = await db.select(eventPlanningColumns()).from(events).where(sql`NOT EXISTS(SELECT 1 FROM restaurant_events re WHERE re.event_id=${events.id})`);
    const results: EventWithDetails[] = [];
    for (const event of allEvents) {
      results.push(await this.enrichEvent(event));
    }
    return results;
  }

  async getEvent(id: string): Promise<EventWithDetails | undefined> {
    const [event] = await db.select(eventPlanningColumns()).from(events).where(eq(events.id, id));
    if (!event) return undefined;
    return this.enrichEvent(event);
  }

  async getEventsByDateRange(startDate: string, endDate: string): Promise<EventWithDetails[]> {
    const eventsInRange = await db.select(eventPlanningColumns()).from(events).where(
      and(
        sql`${events.startDate} <= ${endDate}`,
        sql`${events.endDate} >= ${startDate}`,
        sql`NOT EXISTS(SELECT 1 FROM restaurant_events re WHERE re.event_id=${events.id})`
      )
    );
    const results: EventWithDetails[] = [];
    for (const event of eventsInRange) {
      results.push(await this.enrichEvent(event));
    }
    return results;
  }

  private async validateEventSchedule(input: any, current?: HotelEvent) {
    const candidate = prepareEventSchedule(input, current);
    const rooms = await this.getEventRooms();
    // All writers serialize before reading conflicts, so two simultaneous
    // bookings cannot both see a free Mitre / Rivadavia / Parque Urquiza.
    const existing = await db.select(eventPlanningColumns()).from(events).where(and(
      sql`${events.startDate} <= (${candidate.endDate}::date + 1)::date`,
      sql`${events.endDate} >= (${candidate.startDate}::date - 1)::date`,
      ne(events.status, 'cancelled'),
      sql`NOT EXISTS(SELECT 1 FROM restaurant_events re WHERE re.event_id=${events.id})`
    ));
    assertEventScheduleAvailable(candidate, rooms, existing);
    return candidate;
  }

  async createEvent(event: InsertEvent, source?: "restaurant"): Promise<HotelEvent> {
    return withDatabaseTransaction(async () => {
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('events:room-bookings'))`);
      const candidate = source === "restaurant" ? event : await this.validateEventSchedule(event);
      const { eventRoomIds, ...core } = candidate;
      const [created] = await db.insert(events).values(core).returning();
      await saveEventRoomIds(created.id, eventRoomIds);
      return { ...created, eventRoomIds };
    });
  }

  async updateEvent(id: string, event: Partial<InsertEvent>, source?: "restaurant"): Promise<HotelEvent | undefined> {
    return withDatabaseTransaction(async () => {
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext('events:room-bookings'))`);
      const [current] = await db.select(eventPlanningColumns()).from(events).where(eq(events.id, id)).for('update');
      if (!current) return undefined;
      const scheduling = ['eventRoomId', 'eventRoomIds', 'startDate', 'endDate', 'startTime', 'endTime'].some(key => key in event) || (current.status === 'cancelled' && event.status && event.status !== 'cancelled');
      const update = scheduling && source !== "restaurant" ? { ...event, ...await this.validateEventSchedule({ ...event, id }, current) } : event;
      const { eventRoomIds, ...core } = update;
      const [updated] = await db.update(events).set(core).where(eq(events.id, id)).returning();
      await saveEventRoomIds(id, eventRoomIds);
      return { ...updated, eventRoomIds: eventRoomIds === undefined ? current.eventRoomIds : eventRoomIds };
    });
  }

  async deleteEvent(id: string): Promise<boolean> {
    // Must delete in FK order: table sub-records → tables → charges/payments → event
    const tables = await db.select({ id: eventTables.id }).from(eventTables).where(eq(eventTables.eventId, id));
    if (tables.length > 0) {
      const tableIds = tables.map(t => t.id);
      await db.delete(eventTableCharges).where(inArray(eventTableCharges.eventTableId, tableIds));
      await db.delete(eventTablePayments).where(inArray(eventTablePayments.eventTableId, tableIds));
      await db.delete(eventTables).where(eq(eventTables.eventId, id));
    }
    await db.delete(eventCharges).where(eq(eventCharges.eventId, id));
    await db.delete(eventPayments).where(eq(eventPayments.eventId, id));
    const result = await db.delete(events).where(eq(events.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  generateEventCode(): string {
    const year = new Date().getFullYear();
    const random = Math.floor(Math.random() * 10000);
    return `EVT-${year}-${random.toString().padStart(4, "0")}`;
  }

  async getEventChargeTypes(): Promise<EventChargeType[]> {
    return db.select().from(eventChargeTypes);
  }

  async getEventChargeType(id: string): Promise<EventChargeType | undefined> {
    const [ct] = await db.select().from(eventChargeTypes).where(eq(eventChargeTypes.id, id));
    return ct;
  }

  async createEventChargeType(chargeType: InsertEventChargeType): Promise<EventChargeType> {
    const [created] = await db.insert(eventChargeTypes).values(chargeType as any).returning();
    return created;
  }

  async updateEventChargeType(id: string, chargeType: Partial<InsertEventChargeType>): Promise<EventChargeType | undefined> {
    const [updated] = await db.update(eventChargeTypes).set(chargeType as any).where(eq(eventChargeTypes.id, id)).returning();
    return updated;
  }

  async deleteEventChargeType(id: string): Promise<boolean> {
    const result = await db.delete(eventChargeTypes).where(eq(eventChargeTypes.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getEventCharges(eventId: string): Promise<EventChargeWithType[]> {
    const chargesList = await db.select().from(eventCharges).where(eq(eventCharges.eventId, eventId));
    const allChargeTypes = await db.select().from(eventChargeTypes);
    const chargeTypesMap = new Map(allChargeTypes.map(ct => [ct.id, ct]));
    return chargesList.map(c => ({
      ...c,
      chargeType: c.chargeTypeId ? chargeTypesMap.get(c.chargeTypeId) : undefined,
    }));
  }

  async getEventCharge(id: string): Promise<EventCharge | undefined> {
    const [row] = await db.select().from(eventCharges).where(eq(eventCharges.id, id));
    return row;
  }

  async createEventCharge(charge: InsertEventCharge): Promise<EventCharge> {
    const [created] = await db.insert(eventCharges).values(charge as any).returning();
    return created;
  }

  async updateEventCharge(id: string, charge: Partial<InsertEventCharge>): Promise<EventCharge | undefined> {
    const [updated] = await db.update(eventCharges).set(charge as any).where(eq(eventCharges.id, id)).returning();
    return updated;
  }

  async deleteEventCharge(id: string): Promise<boolean> {
    const result = await db.delete(eventCharges).where(eq(eventCharges.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getEventPayments(eventId: string): Promise<EventPayment[]> {
    return db.select().from(eventPayments).where(eq(eventPayments.eventId, eventId));
  }

  async createEventPayment(payment: InsertEventPayment): Promise<EventPayment> {
    const [created] = await db.insert(eventPayments).values(payment as any).returning();
    return created;
  }

  async deleteEventPayment(id: string): Promise<boolean> {
    const result = await db.delete(eventPayments).where(eq(eventPayments.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getEventTables(eventId: string): Promise<EventTableWithDetails[]> {
    const tables = await db.select().from(eventTables).where(eq(eventTables.eventId, eventId));
    if (tables.length === 0) return [];

    const tableIds = tables.map(t => t.id);
    const invoiceIds = [...new Set(tables.map(t => t.invoiceId).filter((id): id is number => id !== null))];

    const [allCharges, allPayments, allInvoices] = await Promise.all([
      db.select().from(eventTableCharges).where(inArray(eventTableCharges.eventTableId, tableIds)),
      db.select().from(eventTablePayments).where(inArray(eventTablePayments.eventTableId, tableIds)),
      invoiceIds.length
        ? db.select({ id: salesInvoices.id, puntoVenta: salesInvoices.puntoVenta, numero: salesInvoices.numero })
            .from(salesInvoices)
            .where(inArray(salesInvoices.id, invoiceIds))
        : Promise.resolve([]),
    ]);

    const chargesMap = new Map<string, typeof allCharges>();
    for (const c of allCharges) {
      if (!chargesMap.has(c.eventTableId)) chargesMap.set(c.eventTableId, []);
      chargesMap.get(c.eventTableId)!.push(c);
    }
    const paymentsMap = new Map<string, typeof allPayments>();
    for (const p of allPayments) {
      if (!paymentsMap.has(p.eventTableId)) paymentsMap.set(p.eventTableId, []);
      paymentsMap.get(p.eventTableId)!.push(p);
    }
    const invoiceMap = new Map(
      allInvoices.map(inv => [
        inv.id,
        String(inv.puntoVenta).padStart(4, "0") + "-" + String(inv.numero).padStart(8, "0"),
      ])
    );

    return tables.map(table => ({
      ...table,
      charges: chargesMap.get(table.id) ?? [],
      payments: paymentsMap.get(table.id) ?? [],
      invoiceRef: table.invoiceId ? (invoiceMap.get(table.invoiceId) ?? null) : null,
    }));
  }

  async getEventTable(id: string): Promise<EventTableWithDetails | undefined> {
    const [table] = await db.select().from(eventTables).where(eq(eventTables.id, id));
    if (!table) return undefined;
    return this.enrichEventTable(table);
  }

  private async enrichEventTable(table: EventTable): Promise<EventTableWithDetails> {
    // Single round-trip: correlated subqueries aggregate charges and payments as JSON arrays;
    // the invoice is resolved via a LEFT JOIN on the same query.
    const result = await db.execute(sql`
      SELECT
        (
          SELECT COALESCE(json_agg(jsonb_build_object(
            'id',           c.id,
            'eventTableId', c.event_table_id,
            'description',  c.description,
            'quantity',     c.quantity,
            'unitPrice',    c.unit_price,
            'total',        c.total,
            'createdAt',    c.created_at
          )), '[]'::json)
          FROM event_table_charges c
          WHERE c.event_table_id = ${table.id}
        ) AS charges,
        (
          SELECT COALESCE(json_agg(jsonb_build_object(
            'id',            p.id,
            'eventTableId',  p.event_table_id,
            'amount',        p.amount,
            'method',        p.method,
            'isAdvance',     p.is_advance,
            'reservationId', p.reservation_id,
            'receiptType',   p.receipt_type,
            'paidAt',        p.paid_at,
            'createdAt',     p.created_at
          )), '[]'::json)
          FROM event_table_payments p
          WHERE p.event_table_id = ${table.id}
        ) AS payments,
        CASE WHEN inv.id IS NOT NULL
          THEN lpad(inv.punto_venta::text, 4, '0') || '-' || lpad(inv.numero::text, 8, '0')
          ELSE NULL
        END AS invoice_ref
      FROM event_tables t
      LEFT JOIN sales_invoices inv ON inv.id = t.invoice_id
      WHERE t.id = ${table.id}
    `);
    const row = result.rows[0] as any;
    return {
      ...table,
      charges: (row?.charges as EventTableCharge[]) ?? [],
      payments: (row?.payments as EventTablePayment[]) ?? [],
      invoiceRef: (row?.invoice_ref as string | null) ?? null,
    };
  }

  async createEventTable(table: InsertEventTable): Promise<EventTable> {
    const [created] = await db.insert(eventTables).values(table as any).returning();
    return created;
  }

  async updateEventTable(id: string, table: Partial<InsertEventTable>): Promise<EventTable | undefined> {
    const [updated] = await db.update(eventTables).set(table as any).where(eq(eventTables.id, id)).returning();
    return updated;
  }

  async deleteEventTable(id: string): Promise<boolean> {
    await db.delete(eventTableCharges).where(eq(eventTableCharges.eventTableId, id));
    await db.delete(eventTablePayments).where(eq(eventTablePayments.eventTableId, id));
    const result = await db.delete(eventTables).where(eq(eventTables.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getEventTableCharges(tableId: string): Promise<EventTableCharge[]> {
    return db.select().from(eventTableCharges).where(eq(eventTableCharges.eventTableId, tableId));
  }

  async createEventTableCharge(charge: InsertEventTableCharge): Promise<EventTableCharge> {
    const [created] = await db.insert(eventTableCharges).values(charge as any).returning();
    return created;
  }

  async deleteEventTableCharge(id: string): Promise<boolean> {
    const result = await db.delete(eventTableCharges).where(eq(eventTableCharges.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getEventTablePayments(tableId: string): Promise<EventTablePayment[]> {
    return db.select().from(eventTablePayments).where(eq(eventTablePayments.eventTableId, tableId));
  }

  async createEventTablePayment(payment: InsertEventTablePayment): Promise<EventTablePayment> {
    const [created] = await db.insert(eventTablePayments).values(payment as any).returning();
    return created;
  }

  async deleteEventTablePayment(id: string): Promise<boolean> {
    const result = await db.delete(eventTablePayments).where(eq(eventTablePayments.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getEventPlanningData(startDate: string, endDate: string): Promise<EventPlanningData> {
    let first: number, last: number;
    try { first = calendarDay(startDate); last = calendarDay(endDate); } catch (error) { throw Object.assign(error as Error, { statusCode: 400 }); }
    if (last < first || last - first > 92 * 86400000) throw Object.assign(new Error('Consultá un período de hasta 93 días.'), { statusCode: 400 });
    const allEventRooms = await this.getEventRooms();
    const visibleRooms = allEventRooms.filter(room => room.isActive === 'true');
    const days = Array.from({ length: Math.round((last - first) / 86400000) + 1 }, (_, i) => new Date(first + i * 86400000).toISOString().slice(0, 10));
    const eventsInRange = await db.select(eventPlanningColumns()).from(events).where(and(
      sql`${events.startDate} <= ${endDate}`,
      sql`${events.endDate} >= (${startDate}::date - 1)::date`,
      ne(events.status, 'cancelled'),
      sql`NOT EXISTS(SELECT 1 FROM restaurant_events re WHERE re.event_id=${events.id})`
    ));
    const occupancy: Record<string, EventPlanningCellStatus[]> = {};
    const eventsMap: Record<string, any> = {};
    const cellEvents: Record<string, Record<string, string[]>> = {};
    const resourceMap = new Map(eventsInRange.map(event => [event.id, eventRoomResources(selectedEventRoomIds(event), allEventRooms)]));
    for (const room of visibleRooms) {
      occupancy[room.id] = []; cellEvents[room.id] = {};
      const resources = eventRoomResources([room.id], allEventRooms);
      for (const day of days) {
        const dayEvents = eventsInRange.filter(event => resources.some(id => resourceMap.get(event.id)!.includes(id)) && eventOccupiesDay(event, day));
        occupancy[room.id].push(dayEvents.length ? 'event' : room.status === 'maintenance' ? 'maintenance' : 'available');
        if (!dayEvents.length) continue;
        cellEvents[room.id][day] = dayEvents.map(event => event.id);
        for (const event of dayEvents) if (!eventsMap[event.id]) eventsMap[event.id] = {
          id: event.id, name: event.name, contactName: event.contactName,
          startDate: event.startDate, endDate: event.endDate, startTime: event.startTime, endTime: event.endTime,
          attendees: event.attendees, status: event.status, eventType: event.eventType, ncId: event.ncId,
          eventRoomId: event.eventRoomId, eventRoomIds: selectedEventRoomIds(event),
        };
      }
    }
    return { rooms: visibleRooms, days, occupancy, events: eventsMap, cellEvents };
  }

  async getMaintenanceStaff(): Promise<MaintenanceStaff[]> {
    return db.select().from(maintenanceStaff);
  }

  async getMaintenanceStaffMember(id: string): Promise<MaintenanceStaff | undefined> {
    const [staff] = await db.select().from(maintenanceStaff).where(eq(maintenanceStaff.id, id));
    return staff;
  }

  async createMaintenanceStaff(staff: InsertMaintenanceStaff): Promise<MaintenanceStaff> {
    const [created] = await db.insert(maintenanceStaff).values(staff as any).returning();
    return created;
  }

  async updateMaintenanceStaff(id: string, staff: Partial<InsertMaintenanceStaff>): Promise<MaintenanceStaff | undefined> {
    const [updated] = await db.update(maintenanceStaff).set(staff as any).where(eq(maintenanceStaff.id, id)).returning();
    return updated;
  }

  async deleteMaintenanceStaff(id: string): Promise<boolean> {
    const result = await db.delete(maintenanceStaff).where(eq(maintenanceStaff.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  private async enrichWorkOrder(wo: WorkOrder): Promise<WorkOrderWithDetails> {
    const room = wo.roomId ? (await db.select().from(rooms).where(eq(rooms.id, wo.roomId)))[0] : undefined;
    let assignedTo: { id: string; name: string } | undefined;
    if (wo.assignedToId && wo.assignedToId !== "externo") {
      // Try system users first (maintenance role), then legacy maintenance_staff
      const sysUser = (await db.select().from(systemUsers).where(eq(systemUsers.id, wo.assignedToId)))[0];
      if (sysUser) {
        assignedTo = {
          id: sysUser.id,
          name: sysUser.fullName || sysUser.username,
        };
      } else {
        const staffMember = (await db.select().from(maintenanceStaff).where(eq(maintenanceStaff.id, wo.assignedToId)))[0];
        if (staffMember) assignedTo = { id: staffMember.id, name: staffMember.name };
      }
    }
    return { ...wo, room, assignedTo };
  }

  async getWorkOrders(): Promise<WorkOrderWithDetails[]> {
    const allOrders = await db.select().from(workOrders);
    const results: WorkOrderWithDetails[] = [];
    for (const wo of allOrders) {
      results.push(await this.enrichWorkOrder(wo));
    }
    return results;
  }

  async getWorkOrder(id: string): Promise<WorkOrderWithDetails | undefined> {
    const [wo] = await db.select().from(workOrders).where(eq(workOrders.id, id));
    if (!wo) return undefined;
    return this.enrichWorkOrder(wo);
  }

  async getWorkOrdersByRoom(roomId: string): Promise<WorkOrderWithDetails[]> {
    const allOrders = await db.select().from(workOrders).where(or(
      eq(workOrders.roomId, roomId),
      sql`EXISTS (SELECT 1 FROM ${maintenanceBlocks} mb WHERE mb.work_order_id = ${workOrders.id} AND mb.room_id = ${roomId})`,
    ));
    const results: WorkOrderWithDetails[] = [];
    for (const wo of allOrders) {
      results.push(await this.enrichWorkOrder(wo));
    }
    return results;
  }

  async getWorkOrdersByStatus(status: WorkOrderStatus): Promise<WorkOrderWithDetails[]> {
    const allOrders = await db.select().from(workOrders).where(eq(workOrders.status, status));
    const results: WorkOrderWithDetails[] = [];
    for (const wo of allOrders) {
      results.push(await this.enrichWorkOrder(wo));
    }
    return results;
  }

  async createWorkOrder(order: InsertWorkOrder): Promise<WorkOrder> {
    const [created] = await db.insert(workOrders).values(order as any).returning();
    return created;
  }

  async updateWorkOrder(id: string, order: Partial<InsertWorkOrder>): Promise<WorkOrder | undefined> {
    const [updated] = await db.update(workOrders).set(order as any).where(eq(workOrders.id, id)).returning();
    return updated;
  }

  async deleteWorkOrder(id: string): Promise<boolean> {
    const result = await db.delete(workOrders).where(eq(workOrders.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  // Maintenance Blocks
  async getMaintenanceBlocks(filters?: { roomId?: string; from?: string; to?: string }): Promise<MaintenanceBlock[]> {
    let q = db.select().from(maintenanceBlocks).$dynamic();
    if (filters?.roomId) q = q.where(eq(maintenanceBlocks.roomId, filters.roomId)) as any;
    const blocks = await q.orderBy(asc(maintenanceBlocks.blockFrom));
    if (!filters?.from && !filters?.to) return blocks;
    return blocks.filter(b => {
      if (filters?.to && b.blockFrom > filters.to) return false;
      if (filters?.from && b.blockTo < filters.from) return false;
      return true;
    });
  }

  async checkMaintenanceBlockConflicts(roomId: string, blockFrom: string, blockTo: string) {
    // Use the same physical-room spans as availability and Planning. roomId alone
    // loses stays that occupied this room before a move, and can warn on the
    // current room for nights spent elsewhere. Checkout remains exclusive.
    const candidates = await db.select({
      id: reservations.id,
      guestName: sql<string>`TRIM(CONCAT(COALESCE(${guests.firstName}, ''), ' ', COALESCE(${guests.lastName}, '')))`,
      checkInDate: reservations.checkInDate,
      checkOutDate: reservations.checkOutDate,
      status: reservations.status,
      roomId: reservations.roomId,
      roomTypeId: reservations.roomTypeId,
      roomHistory: reservations.roomHistory,
    }).from(reservations).leftJoin(guests, eq(reservations.guestId, guests.id)).where(
      and(
        or(eq(reservations.roomId, roomId), sql`${reservations.roomHistory} @> ${JSON.stringify([{roomId}])}::jsonb`),
        lt(reservations.checkInDate, blockTo),
        gt(reservations.checkOutDate, blockFrom),
        not(inArray(reservations.status, ["cancelled", "checked_out"] as any))
      )
    );
    return candidates.filter(stay => roomAssignments(stay).some(span =>
      span.roomId === roomId && span.from < blockTo && span.to > blockFrom
    )).map(({ roomId: _roomId, roomTypeId: _roomType, roomHistory: _history, ...conflict }) => conflict);
  }

  async createMaintenanceBlock(block: InsertMaintenanceBlock): Promise<MaintenanceBlock> {
    const [created] = await db.insert(maintenanceBlocks).values(block as any).returning();
    return created;
  }

  async updateMaintenanceBlock(
    id: string,
    updates: Partial<Pick<InsertMaintenanceBlock, "blockFrom" | "blockTo" | "notes">>,
  ): Promise<MaintenanceBlock | undefined> {
    const [updated] = await db.update(maintenanceBlocks).set(updates).where(eq(maintenanceBlocks.id, id)).returning();
    return updated;
  }

  async deleteMaintenanceBlock(id: string): Promise<boolean> {
    const result = await db.delete(maintenanceBlocks).where(eq(maintenanceBlocks.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async deleteMaintenanceBlockByWorkOrder(workOrderId: string): Promise<void> {
    await db.delete(maintenanceBlocks).where(eq(maintenanceBlocks.workOrderId, workOrderId));
  }

  generateWorkOrderCode(): string {
    const random = Math.floor(Math.random() * 10000);
    return `OT-${random}`;
  }

  async getSystemUsers(): Promise<SystemUser[]> {
    return db.select().from(systemUsers);
  }

  async getSystemUser(id: string): Promise<SystemUser | undefined> {
    const [user] = await db.select().from(systemUsers).where(eq(systemUsers.id, id));
    return user;
  }

  async getSystemUserByUsername(username: string): Promise<SystemUser | undefined> {
    const [user] = await db.select().from(systemUsers).where(eq(systemUsers.username, username));
    return user;
  }

  async createSystemUser(user: InsertSystemUser): Promise<SystemUser> {
    const [created] = await db.insert(systemUsers).values(user as any).returning();
    return created;
  }

  async updateSystemUser(id: string, user: Partial<InsertSystemUser>): Promise<SystemUser | undefined> {
    const [updated] = await db.update(systemUsers).set(user as any).where(eq(systemUsers.id, id)).returning();
    return updated;
  }

  async deleteSystemUser(id: string): Promise<boolean> {
    const result = await db.delete(systemUsers).where(eq(systemUsers.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getSystemSettings(): Promise<SystemSetting[]> {
    return db.select().from(systemSettings);
  }

  async getSystemSetting(key: string): Promise<SystemSetting | undefined> {
    const [setting] = await db.select().from(systemSettings).where(eq(systemSettings.key, key));
    return setting;
  }

  async getSystemSettingsByCategory(category: string): Promise<SystemSetting[]> {
    return db.select().from(systemSettings).where(eq(systemSettings.category, category));
  }

  async upsertSystemSetting(setting: InsertSystemSetting): Promise<SystemSetting> {
    const existing = await this.getSystemSetting(setting.key);
    if (existing) {
      const [updated] = await db.update(systemSettings).set(setting as any).where(eq(systemSettings.key, setting.key)).returning();
      return updated;
    }
    const [created] = await db.insert(systemSettings).values(setting as any).returning();
    return created;
  }

  async deleteSystemSetting(key: string): Promise<boolean> {
    const result = await db.delete(systemSettings).where(eq(systemSettings.key, key));
    return (result.rowCount ?? 0) > 0;
  }

  async getAuditLogs(): Promise<AuditLog[]> {
    return db.select().from(auditLogs).orderBy(desc(auditLogs.timestamp));
  }

  async getAuditLogsByModule(module: string): Promise<AuditLog[]> {
    return db.select().from(auditLogs).where(eq(auditLogs.module, module)).orderBy(desc(auditLogs.timestamp));
  }

  async getAuditLogsByUser(userId: string): Promise<AuditLog[]> {
    return db.select().from(auditLogs).where(eq(auditLogs.userId, userId)).orderBy(desc(auditLogs.timestamp));
  }

  async createAuditLog(log: InsertAuditLog): Promise<AuditLog> {
    const [created] = await db.insert(auditLogs).values(log as any).returning();
    return created;
  }

  async getAdminDashboardStats(): Promise<{
    totalUsers: number;
    activeUsers: number;
    recentLogins: number;
    totalSettings: number;
    recentAuditLogs: AuditLog[];
  }> {
    const allUsers = await db.select().from(systemUsers);
    const today = getArgentinaToday();

    const recentLogins = allUsers.filter(u => {
      if (!u.lastLogin) return false;
      return u.lastLogin.toISOString().startsWith(today);
    }).length;

    const settingsCount = await db.select({ cnt: count() }).from(systemSettings);
    const recentLogs = await db.select().from(auditLogs).orderBy(desc(auditLogs.timestamp)).limit(10);

    return {
      totalUsers: allUsers.length,
      activeUsers: allUsers.filter(u => u.isActive === "true").length,
      recentLogins,
      totalSettings: Number(settingsCount[0]?.cnt ?? 0),
      recentAuditLogs: recentLogs,
    };
  }

  private async enrichPackage(pkg: Package): Promise<PackageWithDetails> {
    const roomType = pkg.roomTypeId ? (await db.select().from(roomTypes).where(eq(roomTypes.id, pkg.roomTypeId)))[0] : undefined;
    const items = await db.select().from(packageItems).where(eq(packageItems.packageId, pkg.id));
    const priceRows = await db.select().from(packageRoomPrices).where(eq(packageRoomPrices.packageId, pkg.id));
    const roomPrices: PackageRoomPriceWithType[] = await Promise.all(
      priceRows.map(async (p) => {
        const [rt] = await db.select().from(roomTypes).where(eq(roomTypes.id, p.roomTypeId));
        return { ...p, roomType: rt };
      })
    );
    return { ...pkg, roomType, items, roomPrices };
  }

  async getPackages(): Promise<PackageWithDetails[]> {
    const allPkgs = await db.select().from(packages);
    const results: PackageWithDetails[] = [];
    for (const pkg of allPkgs) {
      results.push(await this.enrichPackage(pkg));
    }
    return results;
  }

  async getPackage(id: string): Promise<PackageWithDetails | undefined> {
    const [pkg] = await db.select().from(packages).where(eq(packages.id, id));
    if (!pkg) return undefined;
    return this.enrichPackage(pkg);
  }

  async getActivePackages(): Promise<PackageWithDetails[]> {
    const today = getArgentinaToday();
    const allPkgs = await db.select().from(packages).where(eq(packages.status, "active"));
    const filtered = allPkgs.filter(p => {
      if (p.validFrom && p.validFrom > today) return false;
      if (p.validUntil && p.validUntil < today) return false;
      return true;
    });
    const results: PackageWithDetails[] = [];
    for (const pkg of filtered) {
      results.push(await this.enrichPackage(pkg));
    }
    return results;
  }

  async createPackage(pkg: InsertPackage): Promise<Package> {
    const [created] = await db.insert(packages).values(pkg as any).returning();
    return created;
  }

  async updatePackage(id: string, pkg: Partial<InsertPackage>): Promise<Package | undefined> {
    const [updated] = await db.update(packages).set(pkg as any).where(eq(packages.id, id)).returning();
    return updated;
  }

  async deletePackage(id: string): Promise<boolean> {
    await db.delete(packageItems).where(eq(packageItems.packageId, id));
    await db.delete(packageRoomPrices).where(eq(packageRoomPrices.packageId, id));
    const result = await db.delete(packages).where(eq(packages.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getPackageRoomPrices(packageId: string): Promise<PackageRoomPriceWithType[]> {
    const rows = await db.select().from(packageRoomPrices).where(eq(packageRoomPrices.packageId, packageId));
    return Promise.all(rows.map(async (p) => {
      const [rt] = await db.select().from(roomTypes).where(eq(roomTypes.id, p.roomTypeId));
      return { ...p, roomType: rt };
    }));
  }

  async createPackageRoomPrice(data: InsertPackageRoomPrice): Promise<PackageRoomPrice> {
    const [created] = await db.insert(packageRoomPrices).values(data as any).returning();
    return created;
  }

  async updatePackageRoomPrice(id: string, data: Partial<InsertPackageRoomPrice>): Promise<PackageRoomPrice | undefined> {
    const [updated] = await db.update(packageRoomPrices).set(data as any).where(eq(packageRoomPrices.id, id)).returning();
    return updated;
  }

  async deletePackageRoomPrice(id: string): Promise<boolean> {
    const result = await db.delete(packageRoomPrices).where(eq(packageRoomPrices.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async deletePackageRoomPricesByPackage(packageId: string): Promise<void> {
    await db.delete(packageRoomPrices).where(eq(packageRoomPrices.packageId, packageId));
  }

  generatePackageCode(): string {
    const random = Math.floor(Math.random() * 10000);
    return `PKG-${random.toString().padStart(4, "0")}`;
  }

  async getPackageItems(packageId: string): Promise<PackageItem[]> {
    return db.select().from(packageItems).where(eq(packageItems.packageId, packageId));
  }

  async createPackageItem(item: InsertPackageItem): Promise<PackageItem> {
    const [created] = await db.insert(packageItems).values(item as any).returning();
    return created;
  }

  async updatePackageItem(id: string, item: Partial<InsertPackageItem>): Promise<PackageItem | undefined> {
    const [updated] = await db.update(packageItems).set(item as any).where(eq(packageItems.id, id)).returning();
    return updated;
  }

  async deletePackageItem(id: string): Promise<boolean> {
    const result = await db.delete(packageItems).where(eq(packageItems.id, id));
    return (result.rowCount ?? 0) > 0;
  }

  async getNotifications(area?: NotificationArea, limit?: number, hospitalityAreas:string[]|null=null): Promise<SystemNotification[]> {
    // Hide historical audit summaries before LIMIT so they cannot crowd out alerts.
    const visible = sql`NOT (${systemNotifications.type} = 'hospitality_alert' AND ${systemNotifications.title} LIKE 'Night Audit %')`;
    const query = db.select().from(systemNotifications).where(and(
      visible,hospitalityNotificationVisibility(hospitalityAreas),
      area ? or(eq(systemNotifications.targetArea, area), eq(systemNotifications.targetArea, "all")) : undefined,
    )).orderBy(asc(systemNotifications.isRead), desc(systemNotifications.createdAt));
    return limit ? query.limit(limit) : query;
  }

  async createNotification(notification: InsertSystemNotification): Promise<SystemNotification> {
    const [created] = await db.insert(systemNotifications).values(notification as any).returning();
    return created;
  }

  async markNotificationRead(id: string, hospitalityAreas:string[]|null=null): Promise<SystemNotification | undefined> {
    const [updated] = await db.update(systemNotifications).set({ isRead: true, readAt: new Date() }).where(and(eq(systemNotifications.id, id),hospitalityNotificationVisibility(hospitalityAreas))).returning();
    return updated;
  }

  async updateNotificationStatus(id: string, status: string, staffNote?: string, resolvedBy?: string, hospitalityAreas:string[]|null=null): Promise<SystemNotification | undefined> {
    return withDatabaseTransaction(async()=>{
    const isResolved = status === "completado" || status === "rechazado";
    if(id.startsWith('hosp-'))await lockHospitalityNotifications();
    const [before]=await db.select().from(systemNotifications).where(and(eq(systemNotifications.id,id),hospitalityNotificationVisibility(hospitalityAreas))).for('update');
    if(!before)return undefined;
    if(!['pendiente','en_proceso','completado','rechazado'].includes(status))throw Error('Estado de notificación inválido');
    await applyHospitalityNotificationStatus(before,status,resolvedBy||'Sistema');
    const [updated] = await db.update(systemNotifications).set({
      status: status as any,
      isRead: true,
      readAt: new Date(),
      ...(staffNote !== undefined ? { staffNote } : {}),
      ...(isResolved ? { resolvedAt: new Date(), resolvedBy: resolvedBy ?? null } : {}),
    }).where(eq(systemNotifications.id, id)).returning();
    return updated;
    });
  }

  async markAllNotificationsRead(area?: NotificationArea, hospitalityAreas:string[]|null=null): Promise<number> {
    return withDatabaseTransaction(async()=>{
    await lockHospitalityNotifications();
    let condition;
    if (area) {
      condition = and(
        eq(systemNotifications.isRead, false),
        or(eq(systemNotifications.targetArea, area), eq(systemNotifications.targetArea, "all"))
      );
    } else {
      condition = eq(systemNotifications.isRead, false);
    }
    const result = await db.update(systemNotifications).set({ isRead: true, readAt: new Date() }).where(and(condition!,hospitalityNotificationVisibility(hospitalityAreas)));
    return result.rowCount ?? 0;
    });
  }

  async getUnreadNotificationCount(area?: NotificationArea, hospitalityAreas:string[]|null=null): Promise<number> {
    let condition;
    if (area) {
      condition = and(
        eq(systemNotifications.isRead, false),
        or(eq(systemNotifications.targetArea, area), eq(systemNotifications.targetArea, "all"))
      );
    } else {
      condition = eq(systemNotifications.isRead, false);
    }
    const result = await db.select({ cnt: count() }).from(systemNotifications).where(and(condition,hospitalityNotificationVisibility(hospitalityAreas), sql`NOT (${systemNotifications.type} = 'hospitality_alert' AND ${systemNotifications.title} LIKE 'Night Audit %')`));
    return Number(result[0]?.cnt ?? 0);
  }

  async createWebCheckin(data: InsertWebCheckin): Promise<WebCheckin> {
    const [created] = await db.insert(webCheckins).values(data as any).returning();
    return created;
  }

  async getWebCheckinByToken(token: string): Promise<WebCheckin | undefined> {
    const [checkin] = await db.select().from(webCheckins).where(eq(webCheckins.token, token));
    return checkin;
  }

  async getWebCheckinByReservation(reservationId: string): Promise<WebCheckin | undefined> {
    const [checkin] = await db.select().from(webCheckins).where(eq(webCheckins.reservationId, reservationId))
      .orderBy(sql`CASE WHEN ${webCheckins.status} = 'completed' THEN 0 ELSE 1 END`, desc(webCheckins.createdAt), desc(webCheckins.id)).limit(1);
    return checkin;
  }

  async updateWebCheckin(id: string, data: Partial<InsertWebCheckin>): Promise<WebCheckin | undefined> {
    const [updated] = await db.update(webCheckins).set(data as any).where(eq(webCheckins.id, id)).returning();
    return updated;
  }

  async listWebCheckins(): Promise<WebCheckin[]> {
    return db.select().from(webCheckins).orderBy(desc(webCheckins.createdAt));
  }

  async getGuestPreferences(guestId: string): Promise<GuestPreference[]> {
    return db.select().from(guestPreferences).where(eq(guestPreferences.guestId, guestId)).orderBy(desc(guestPreferences.createdAt));
  }

  async getActiveGuestPreferences(guestId: string): Promise<GuestPreference[]> {
    return db.select().from(guestPreferences).where(
      and(eq(guestPreferences.guestId, guestId), eq(guestPreferences.isActive, true))
    ).orderBy(asc(guestPreferences.priority));
  }

  async getGuestPreference(id: string): Promise<GuestPreference | undefined> {
    const [pref] = await db.select().from(guestPreferences).where(eq(guestPreferences.id, id));
    return pref;
  }

  async createGuestPreference(pref: InsertGuestPreference): Promise<GuestPreference> {
    const [created] = await db.insert(guestPreferences).values(pref as any).returning();
    requestHospitalityNotificationRefresh();
    return created;
  }

  async updateGuestPreference(id: string, pref: Partial<InsertGuestPreference>): Promise<GuestPreference | undefined> {
    const [updated] = await db.update(guestPreferences).set({ ...pref as any, updatedAt: new Date() }).where(eq(guestPreferences.id, id)).returning();
    requestHospitalityNotificationRefresh();
    return updated;
  }

  async toggleGuestPreference(id: string): Promise<GuestPreference | undefined> {
    const [existing] = await db.select().from(guestPreferences).where(eq(guestPreferences.id, id));
    if (!existing) return undefined;
    const [updated] = await db.update(guestPreferences).set({ isActive: !existing.isActive, updatedAt: new Date() }).where(eq(guestPreferences.id, id)).returning();
    requestHospitalityNotificationRefresh();
    return updated;
  }

  async deleteGuestPreference(id: string): Promise<boolean> {
    const result = await db.delete(guestPreferences).where(eq(guestPreferences.id, id));
    requestHospitalityNotificationRefresh();
    return (result.rowCount ?? 0) > 0;
  }

  async getStayNotes(reservationId: string): Promise<StayNote[]> {
    return db.select().from(stayNotes).where(eq(stayNotes.reservationId, reservationId)).orderBy(desc(stayNotes.createdAt));
  }

  async getActiveStayNotes(): Promise<StayNote[]> {
    return db.select().from(stayNotes).where(eq(stayNotes.isResolved, false)).orderBy(desc(stayNotes.createdAt));
  }

  async createStayNote(note: InsertStayNote): Promise<StayNote> {
    const [created] = await db.insert(stayNotes).values(note as any).returning();
    requestHospitalityNotificationRefresh();
    return created;
  }

  async updateStayNote(id: string, note: Partial<InsertStayNote>): Promise<StayNote | undefined> {
    const [updated] = await db.update(stayNotes).set(note as any).where(eq(stayNotes.id, id)).returning();
    requestHospitalityNotificationRefresh();
    return updated;
  }

  async resolveStayNote(id: string, resolvedBy: string): Promise<StayNote | undefined> {
    return withDatabaseTransaction(async()=>{
    await lockHospitalityNotifications();
    const [updated] = await db.update(stayNotes).set({ isResolved: true, resolvedAt: new Date(), resolvedBy }).where(eq(stayNotes.id, id)).returning();
    if(updated)await closeHospitalityBellItem('hospitality_stay_note',id,resolvedBy);
    requestHospitalityNotificationRefresh();
    return updated;
    });
  }

  async deleteStayNote(id: string): Promise<boolean> {
    const result = await db.delete(stayNotes).where(eq(stayNotes.id, id));
    requestHospitalityNotificationRefresh();
    return (result.rowCount ?? 0) > 0;
  }

  async getHospitalityAlerts(area?: string): Promise<HospitalityAlert[]> {
    if (area && area !== "all") {
      return db.select().from(hospitalityAlerts).where(
        or(eq(hospitalityAlerts.targetArea, area), eq(hospitalityAlerts.targetArea, "all"))
      ).orderBy(desc(hospitalityAlerts.createdAt));
    }
    return db.select().from(hospitalityAlerts).orderBy(desc(hospitalityAlerts.createdAt));
  }

  async getHospitalityAlertsByReservation(reservationId: string): Promise<HospitalityAlert[]> {
    return db.select().from(hospitalityAlerts).where(eq(hospitalityAlerts.reservationId, reservationId)).orderBy(desc(hospitalityAlerts.createdAt));
  }

  async createHospitalityAlert(alert: InsertHospitalityAlert): Promise<HospitalityAlert> {
    const [created] = await db.insert(hospitalityAlerts).values(alert as any).returning();
    requestHospitalityNotificationRefresh();
    return created;
  }

  async acknowledgeHospitalityAlert(id: string, acknowledgedBy: string): Promise<HospitalityAlert | undefined> {
    const [updated] = await db.update(hospitalityAlerts).set({
      isAcknowledged: true,
      acknowledgedAt: new Date(),
      acknowledgedBy,
      status: "in_progress",
    }).where(eq(hospitalityAlerts.id, id)).returning();
    requestHospitalityNotificationRefresh();
    return updated;
  }

  async getExecutiveStats(from: string, to: string): Promise<any> {
    const allRooms = await db.select().from(rooms);
    const realRooms = allRooms.filter(isOperationalInventoryRoom);
    const totalRooms = realRooms.length;

    const roomsByStatus: Record<string, number> = { available: 0, occupied: 0, dirty: 0, cleaning: 0, maintenance: 0, oos: 0 };
    for (const r of realRooms) {
      const s = r.status || "available";
      if (s in roomsByStatus) roomsByStatus[s]++;
      else roomsByStatus[s] = (roomsByStatus[s] || 0) + 1;
    }

    const prevFrom = previousYearDate(from), prevTo = previousYearDate(to);
    const [lodging,previous] = await Promise.all([loadLodging(from,to),loadLodging(prevFrom,prevTo)]);
    const accommodationRevenue = lodging.summary.revenue;
    const periodCharges = await db.select().from(charges).where(and(gte(charges.date,from),lte(charges.date,to)));
    const extrasRevenue = periodCharges.filter(c=>(c.status??'active')==='active'&&['restaurant','spa','minibar'].includes(c.category??'')).reduce((sum,c)=>sum+parseFloat(c.amount||'0'),0);
    const totalRevenue = accommodationRevenue+extrasRevenue;
    const occupiedRooms = roomsByStatus.occupied||0,availableRooms=roomsByStatus.available||0;
    const occupancySummary = lodgingOccupancy(lodging.asOf, lodging.daily).summary;
    const occupancyRate = occupancySummary.occupancy,adr=lodging.summary.adr,revpar=lodging.summary.revpar;
    const byChannel = lodgingChannels(lodging).map(row=>({...row,percentage:accommodationRevenue?row.revenue/accommodationRevenue*100:0}));
    const prevCharges = await db.select().from(charges).where(and(gte(charges.date,prevFrom),lte(charges.date,prevTo)));
    const prevExtrasRevenue = prevCharges.filter(c=>(c.status??'active')==='active'&&['restaurant','spa','minibar'].includes(c.category??'')).reduce((sum,c)=>sum+parseFloat(c.amount||'0'),0);
    const prevTotalRevenue = previous.summary.revenue+prevExtrasRevenue;
    const prevAdr = previous.summary.adr,prevOccupancyRate=lodgingOccupancy(previous.asOf, previous.daily).summary.occupancy,prevRevpar=previous.summary.revpar;

    const today = getArgentinaToday();
    const todayReservations = await db.select().from(reservations)
      .where(eq(reservations.checkInDate, today));
    const todayCheckIns = todayReservations.filter(r => r.status === "confirmed" || r.status === "checked_in").length;
    const todayCheckOutReservations = await db.select().from(reservations)
      .where(eq(reservations.checkOutDate, today));
    const todayCheckOuts = todayCheckOutReservations.filter(r => r.status === "checked_in").length;
    const pendingCheckIns = todayReservations.filter(r => r.status === "confirmed").length;

    return {
      alojamiento: {resumen:lodging.summary,proyeccion:lodging.forecast,advertencias:lodging.warnings,criterio:lodging.methodology},
      occupancyRate, occupancySummary, occupiedRooms, availableRooms, totalRooms,
      totalRevenue: Math.round(totalRevenue*100)/100, accommodationRevenue, extrasRevenue: Math.round(extrasRevenue*100)/100,
      adr, revpar, byChannel,
      previousYear: { occupancyRate: prevOccupancyRate, totalRevenue: Math.round(prevTotalRevenue*100)/100, adr: prevAdr, revpar: prevRevpar },
      todayCheckIns, todayCheckOuts, pendingCheckIns,
      roomsByStatus,
    };
  }

  async getReportOccupancy(from: string, to: string): Promise<any[]> {
    const lodging=await loadLodging(from,to);
    return lodgingOccupancy(lodging.asOf, lodging.daily).daily.map(day=>({date:day.date,available:day.freeRooms,occupied:day.actualNights,occupancy:day.occupancy,totalRooms:day.capacity,forecast:day.forecastNights,counted:day.countedNights,basis:day.basis,lodgingWarnings:lodging.warnings}));
  }

  async getReportRevenueByRoomType(from: string, to: string): Promise<any[]> {
    const lodging=await loadLodging(from,to),types=await lodgingByRoomType(lodging);
    return types.map(row=>({type:row.tipo,rooms:row.rooms,nightsSold:row.nochesOcupadas,revenue:row.ingresos,adr:row.tarifaMedia,percentage:lodging.summary.revenue?row.ingresos/lodging.summary.revenue*100:0,missingRateNights:lodging.summary.missingRateNights,estimatedNights:lodging.summary.estimatedNights,lodgingWarnings:lodging.warnings}));
  }

  async getReportByChannel(from: string, to: string): Promise<any[]> {
    const lodging=await loadLodging(from,to);
    const channels=lodgingChannels(lodging);
    const map=new Map(channels.map(row=>[row.source,{reservations:row.reservations,nights:row.nights,revenue:row.revenue}]));
    const total = Array.from(map.values()).reduce((s, v) => s + v.revenue, 0);
    const commissionRates: Record<string, number> = { booking: 15, airbnb: 14, expedia: 18, despegar: 17 };
    return Array.from(map.entries()).map(([source, d]) => {
      const commRate = commissionRates[source] || 0;
      const commission = Math.round(d.revenue * commRate) / 100;
      return { lodgingWarnings:lodging.warnings, source, reservations: d.reservations, nights: d.nights, revenue: d.revenue, commission, net: Math.round((d.revenue - commission)*100)/100, percentage: total > 0 ? Math.round((d.revenue / total) * 100) : 0 };
    }).sort((a, b) => b.revenue - a.revenue);
  }

  async getReportReservations(from: string, to: string, status?: string): Promise<any[]> {
    let query = db.select().from(reservations)
      .where(and(lte(reservations.checkInDate, to), gte(reservations.checkOutDate, from)));

    let allRes = await query;
    if (status && status !== "all") {
      allRes = allRes.filter(r => r.status === status);
    }

    const guestIds = allRes.map(r => r.guestId).filter(Boolean) as string[];
    const roomIds = allRes.map(r => r.roomId).filter(Boolean) as string[];
    const roomTypeIds = allRes.map(r => r.roomTypeId).filter(Boolean) as string[];
    const companyIds = allRes.map(r => r.companyId).filter(Boolean) as string[];
    const [guestRows, roomRows, typeRows, companyRows, summaries] = await Promise.all([
      guestIds.length ? db.select().from(guests).where(inArray(guests.id, guestIds)) : [],
      roomIds.length ? db.select().from(rooms).where(inArray(rooms.id, roomIds)) : [],
      roomTypeIds.length ? db.select().from(roomTypes).where(inArray(roomTypes.id, roomTypeIds)) : [],
      companyIds.length ? db.select().from(companies).where(inArray(companies.id, companyIds)) : [],
      loadReservationOperationalSummaries(allRes),
    ]);
    const guestMap = new Map(guestRows.map(row => [row.id, row]));
    const roomMap = new Map(roomRows.map(row => [row.id, row]));
    const typeMap = new Map(typeRows.map(row => [row.id, row]));
    const companyMap = new Map(companyRows.map(row => [row.id, row]));

    const reportRows = allRes.map(r => {
      const guest = r.guestId ? guestMap.get(r.guestId) : null;
      const room = r.roomId ? roomMap.get(r.roomId) : null;
      const type = r.roomTypeId ? typeMap.get(r.roomTypeId) : null;
      const company = r.companyId ? companyMap.get(r.companyId) : null;
      return {
        id: r.id,
        code: r.reservationCode, guest: guest ? `${guest.lastName} ${guest.firstName}` : "-",
        company: company?.razonSocial || "-", room: room?.roomNumber || "-", type: type?.name || "-",
        checkIn: r.checkInDate, checkOut: r.checkOutDate, nights: r.nights,
        source: r.source,
        status: r.status,
      };
    });
    return projectReservationOperationalReportRows(reportRows, summaries)
      .map(({ id, ...row }) => row);
  }

  async getReportPayments(from: string, to: string): Promise<any> {
    const allPayments = await db.select().from(payments)
      .where(and(gte(payments.date, from), lte(payments.date, to)));

    const methodMap = new Map<string, { count: number; total: number }>();
    for (const p of allPayments) {
      const m = p.method || "efectivo";
      if (!methodMap.has(m)) methodMap.set(m, { count: 0, total: 0 });
      const e = methodMap.get(m)!;
      e.count++;
      e.total += parseFloat(p.amount || "0");
    }
    const grandTotal = Array.from(methodMap.values()).reduce((s, v) => s + v.total, 0);
    const byMethod = Array.from(methodMap.entries()).map(([method, d]) => ({
      method, count: d.count, total: Math.round(d.total),
      percentage: grandTotal > 0 ? Math.round((d.total / grandTotal) * 100) : 0,
    })).sort((a, b) => b.total - a.total);

    return { byMethod, grandTotal: Math.round(grandTotal) };
  }

  // Group payments across ALL groups for a date range — the Reportes ›
  // Grupos view. Returns the same raw fields GroupPaymentHistoryRow already
  // renders per-group (client/src/components/group-payment-history-row.tsx),
  // plus groupName/groupCode so a mixed list of payments from many groups
  // stays attributable without a second round-trip per row.
  // status mirrors the client's getGroupPaymentStatus: "anulado" (NC issued)
  // takes priority over "facturado" (invoice emitted), otherwise "pendiente".
  // Keep this in sync with client/src/pages/reports.tsx.
  // Mirrors the client's getGroupPaymentStatus (client/src/pages/reports.tsx):
  // both treat a NULL *and* an empty-string invoice_ref/invoice_nc_ref as "no
  // comprobante", since these text columns technically permit '' even though
  // every write path only ever stores NULL or a non-empty JSON string. Without
  // the `ne(col, "")` guards, an empty string would be non-NULL in SQL and
  // silently read as facturado/anulado here while the UI still showed
  // Pendiente for the same row.
  private groupPaymentStatusCondition(status?: string) {
    const hasNcRef = and(isNotNull(groupPayments.invoiceNcRef), ne(groupPayments.invoiceNcRef, ""));
    const hasInvoiceRef = and(isNotNull(groupPayments.invoiceRef), ne(groupPayments.invoiceRef, ""));
    if (status === "anulado") return hasNcRef;
    if (status === "facturado") return and(hasInvoiceRef, not(hasNcRef!));
    if (status === "pendiente") return and(not(hasInvoiceRef!), not(hasNcRef!));
    return undefined;
  }

  async getReportGroupPayments(from: string, to: string, groupId?: string, status?: string): Promise<any[]> {
    const conditions = [gte(groupPayments.date, from), lte(groupPayments.date, to)];
    if (groupId) conditions.push(eq(groupPayments.groupId, groupId));
    const statusCondition = this.groupPaymentStatusCondition(status);
    if (statusCondition) conditions.push(statusCondition);

    const rows = await db.select({
      id: groupPayments.id,
      receiptNumber: groupPayments.receiptNumber,
      groupId: groupPayments.groupId,
      groupName: groups.name,
      groupCode: groups.groupCode,
      date: groupPayments.date,
      amount: groupPayments.amount,
      method: groupPayments.method,
      reference: groupPayments.reference,
      distribution: groupPayments.distribution,
      paymentMethodDetail: groupPayments.paymentMethodDetail,
      concepts: groupPayments.concepts,
      destination: groupPayments.destination,
      receiptType: groupPayments.receiptType,
      billingEntityType: groupPayments.billingEntityType,
      billingEntityId: groupPayments.billingEntityId,
      invoiceRef: groupPayments.invoiceRef,
      invoiceNcRef: groupPayments.invoiceNcRef,
      receiverDetails: groupPayments.receiverDetails,
      retentionDetail: groupPayments.retentionDetail,
      settlementBreakdown: groupPayments.settlementBreakdown,
      settlementBreakdownStatus: groupPayments.settlementBreakdownStatus,
      settlementBreakdownNote: groupPayments.settlementBreakdownNote,
    })
      .from(groupPayments)
      .leftJoin(groups, eq(groups.id, groupPayments.groupId))
      .where(and(...conditions))
      .orderBy(desc(groupPayments.date), desc(groupPayments.createdAt));
    return rows;
  }

  // Distinct groups with at least one payment in the date range, for the
  // Reportes › Grupos "Grupo" filter dropdown. Independent of the
  // groupId/status filters above so narrowing by status never shrinks the
  // list of selectable groups, and cheap regardless of how many payments
  // exist in the range (grouped down to one row per group).
  async getReportGroupPaymentsGroupOptions(from: string, to: string): Promise<{ id: string; label: string }[]> {
    const rows = await db.select({
      id: groupPayments.groupId,
      name: groups.name,
      code: groups.groupCode,
    })
      .from(groupPayments)
      .leftJoin(groups, eq(groups.id, groupPayments.groupId))
      .where(and(gte(groupPayments.date, from), lte(groupPayments.date, to)))
      .groupBy(groupPayments.groupId, groups.name, groups.groupCode);

    return rows
      .map((r) => ({ id: r.id, label: r.name || r.code || r.id }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  async getReportTopGuests(from: string, to: string, limit: number = 50): Promise<any[]> {
    const periodRes = await db.select().from(reservations)
      .where(and(lte(reservations.checkInDate, to), gte(reservations.checkOutDate, from)));

    const guestMap = new Map<string, { stays: number; nights: number; revenue: number; lastVisit: string }>();
    for (const r of periodRes) {
      if (!r.guestId) continue;
      if (!guestMap.has(r.guestId)) guestMap.set(r.guestId, { stays: 0, nights: 0, revenue: 0, lastVisit: "" });
      const e = guestMap.get(r.guestId)!;
      e.stays++;
      e.nights += r.nights || 0;
      e.revenue += parseFloat(r.totalRoomAmount || "0");
      if (r.checkOutDate > e.lastVisit) e.lastVisit = r.checkOutDate as string;
    }

    const entries = Array.from(guestMap.entries()).sort((a, b) => b[1].revenue - a[1].revenue).slice(0, limit);
    const result: any[] = [];
    let rank = 0;
    for (const [guestId, data] of entries) {
      rank++;
      const guest = await db.select().from(guests).where(eq(guests.id, guestId)).then(g => g[0]);
      result.push({
        rank, guest: guest ? `${guest.lastName} ${guest.firstName}` : "-",
        code: guest?.codigo || "-", stays: data.stays, nights: data.nights,
        revenue: Math.round(data.revenue), lastVisit: data.lastVisit, segment: guest?.segment || "-",
      });
    }
    return result;
  }

  async getReportHousekeeping(from: string, to: string): Promise<any> {
    const tasks = await db.select().from(housekeepingTasks)
      .where(and(gte(housekeepingTasks.scheduledDate, from), lte(housekeepingTasks.scheduledDate, to)));

    const allTasks = tasks.length > 0 ? tasks : await db.select().from(housekeepingTasks);

    const byDate = new Map<string, { completed: number; pending: number; urgent: number }>();
    const byType = new Map<string, number>();

    for (const t of allTasks) {
      const dateStr = t.scheduledDate || new Date().toISOString().split("T")[0];
      if (!byDate.has(dateStr as string)) byDate.set(dateStr as string, { completed: 0, pending: 0, urgent: 0 });
      const e = byDate.get(dateStr as string)!;
      if (t.status === "completed" || t.status === "inspected") e.completed++;
      else e.pending++;
      if (t.priority === "urgent" || t.priority === "high") e.urgent++;

      const type = t.taskType || "other";
      byType.set(type, (byType.get(type) || 0) + 1);
    }

    return {
      daily: Array.from(byDate.entries()).map(([date, d]) => ({ date, ...d })).sort((a, b) => a.date.localeCompare(b.date)),
      byType: Array.from(byType.entries()).map(([type, count]) => ({ type, count })),
      totalCompleted: allTasks.filter(t => t.status === "completed" || t.status === "inspected").length,
      totalPending: allTasks.filter(t => t.status === "pending" || (t.status as string) === "assigned").length,
    };
  }

  async getReportRestaurant(from: string, to: string): Promise<any> {
    const orders = await db.select().from(restaurantOrders)
      .where(and(
        eq(restaurantOrders.status, "closed"),
        sql`DATE(${restaurantOrders.closedAt}) >= ${from}`,
        sql`DATE(${restaurantOrders.closedAt}) <= ${to}`
      ));
    const orderIds = orders.map(o => o.id);
    const items = orderIds.length > 0
      ? await db.select().from(orderItems).where(inArray(orderItems.orderId, orderIds))
      : [];
    const menuItemsList = await db.select().from(menuItems);
    const areas = await db.select().from(restaurantAreas);

    const menuMap = new Map(menuItemsList.map(m => [m.id, m]));
    const areaMap = new Map(areas.map(a => [a.id, a]));

    let totalRevenue = 0;
    let totalCovers = 0;
    const itemSales = new Map<string, { name: string; count: number; revenue: number }>();
    const areaRevenue = new Map<string, { name: string; orders: number; revenue: number; covers: number }>();

    for (const o of orders) {
      const orderTotal = items.filter(i => i.orderId === o.id).reduce((s, i) => s + parseFloat(i.subtotal || "0"), 0);
      totalRevenue += orderTotal;
      totalCovers += o.covers || 0;

      const table = o.tableId ? await db.select().from(restaurantTables).where(eq(restaurantTables.id, o.tableId)).then(t => t[0]) : null;
      const areaId = table?.areaId || "unknown";
      const area = areaMap.get(areaId);
      if (!areaRevenue.has(areaId)) areaRevenue.set(areaId, { name: area?.name || "Otro", orders: 0, revenue: 0, covers: 0 });
      const ae = areaRevenue.get(areaId)!;
      ae.orders++;
      ae.revenue += orderTotal;
      ae.covers += o.covers || 0;

      for (const i of items.filter(it => it.orderId === o.id)) {
        const mi = menuMap.get(i.menuItemId);
        const name = mi?.name || "Desconocido";
        if (!itemSales.has(i.menuItemId)) itemSales.set(i.menuItemId, { name, count: 0, revenue: 0 });
        const ie = itemSales.get(i.menuItemId)!;
        ie.count += i.quantity;
        ie.revenue += parseFloat(i.subtotal || "0");
      }
    }

    const topItems = Array.from(itemSales.values()).sort((a, b) => b.count - a.count).slice(0, 10);
    const byArea = Array.from(areaRevenue.values()).sort((a, b) => b.revenue - a.revenue);

    return {
      totalOrders: orders.length, totalRevenue: Math.round(totalRevenue), totalCovers,
      avgTicket: orders.length > 0 ? Math.round(totalRevenue / orders.length) : 0,
      topItems, byArea,
    };
  }

  async bulkCheckIn(groupId: string): Promise<{ processed: number; skipped: number; skippedRooms: string[] }> {
    const links = await db.select().from(groupReservationLinks)
      .where(eq(groupReservationLinks.groupId, groupId));

    let processed = 0;
    let skipped = 0;
    const skippedRooms: string[] = [];

    for (const link of links) {
      const [reservation] = await db.select().from(reservations)
        .where(eq(reservations.id, link.reservationId));

      if (!reservation || (reservation.status !== "confirmed" && reservation.status !== "web_checkin" && reservation.status !== "pending")) continue;

      const todayStr = getArgentinaToday();
      if (reservation.checkInDate > todayStr) {
        skipped++;
        continue;
      }

      const [room] = await db.select().from(rooms)
        .where(eq(rooms.id, reservation.roomId));

      if (!room) {
        skipped++;
        continue;
      }

      await db.update(reservations)
        .set({ status: "checked_in" })
        .where(eq(reservations.id, reservation.id));

      await db.update(rooms)
        .set({ status: "occupied" })
        .where(eq(rooms.id, room.id));

      processed++;
    }

    if (processed > 0) {
      await db.update(groups)
        .set({ status: "inhouse" as any })
        .where(eq(groups.id, groupId));
    }

    return { processed, skipped, skippedRooms };
  }

  async bulkCheckOut(groupId: string): Promise<{ processed: number; skipped: number; unresolvedBalance: number; pendingBalance: Array<{ room: string; guestName: string; balance: number }> }> {
    return db.transaction(async (tx) => {
      // Same group-row lock used by recordGroupPayment. Once acquired, the
      // operational snapshot below cannot race a new collection.
      const lock = await tx.execute(sql`SELECT id FROM groups WHERE id = ${groupId} FOR UPDATE`);
      if (!lock.rows[0]) throw Object.assign(new Error("Grupo no encontrado"), { statusCode: 404 });
    // Keep this snapshot on the locked transaction connection. Calling the
    // storage helpers here would issue reads through the global DB client
    // while the group lock is held, which can see a different snapshot (and
    // caused checkout failures with real parent/child group payments).
    const totalsResult = await tx.execute(sql`
      SELECT
        COALESCE((
          SELECT SUM(r.total_room_amount::numeric)
          FROM reservations r
          JOIN group_reservation_links l ON l.reservation_id = r.id
          WHERE l.group_id = ${groupId} AND r.status <> 'cancelled'
        ), 0) AS accommodation,
        COALESCE((
          SELECT SUM(c.amount::numeric)
          FROM charges c
          JOIN reservations r ON r.id = c.reservation_id
          JOIN group_reservation_links l ON l.reservation_id = r.id
          WHERE l.group_id = ${groupId}
            AND r.status <> 'cancelled' AND c.status <> 'anulado'
        ), 0) AS extras,
        COALESCE((SELECT SUM(c.amount::numeric) FROM group_charges c WHERE c.group_id = ${groupId}), 0) AS group_charges,
        COALESCE((SELECT SUM(gp.amount::numeric) FROM group_payments gp WHERE gp.group_id = ${groupId}), 0) AS parent_paid,
        COALESCE((
          SELECT SUM(p.amount::numeric)
          FROM payments p
          JOIN reservations r ON r.id = p.reservation_id
          JOIN group_reservation_links l ON l.reservation_id = r.id
          LEFT JOIN group_payments gp ON gp.id = p.group_payment_id AND gp.group_id = ${groupId}
          WHERE l.group_id = ${groupId}
            AND r.status <> 'cancelled' AND p.status <> 'anulado' AND gp.id IS NULL
        ), 0) AS direct_paid
    `);
    const totals = totalsResult.rows[0] as any;
    const operationalBalance = (
      Math.round(Number(totals?.accommodation || 0) * 100)
      + Math.round(Number(totals?.extras || 0) * 100)
      + Math.round(Number(totals?.group_charges || 0) * 100)
      - Math.round(Number(totals?.parent_paid || 0) * 100)
      - Math.round(Number(totals?.direct_paid || 0) * 100)
    ) / 100;
    const links = await tx.select().from(groupReservationLinks)
      .where(eq(groupReservationLinks.groupId, groupId));

    let processed = 0;
    let skipped = 0;
    const pendingBalance: Array<{ room: string; guestName: string; balance: number }> = [];

    const [group] = await tx.select().from(groups).where(eq(groups.id, groupId));

    for (const link of links) {
      const [reservation] = await tx.select().from(reservations)
        .where(eq(reservations.id, link.reservationId));

      if (!reservation || reservation.status !== "checked_in") continue;

      await tx.update(reservations)
        .set({ status: "checked_out" })
        .where(eq(reservations.id, reservation.id));

      await tx.update(rooms)
        .set({ status: "dirty" })
        .where(eq(rooms.id, reservation.roomId));

      try {
        await tx.insert(housekeepingTasks).values({
          id: randomUUID(),
          roomId: reservation.roomId,
          taskType: "checkout_clean",
          priority: "high",
          status: "pending",
          notes: `Check-out grupal — ${group?.name || groupId}`,
          scheduledDate: getArgentinaToday(),
          createdAt: new Date(),
        } as any);
      } catch {}

      processed++;
    }

    const allLinks = await tx.select().from(groupReservationLinks)
      .where(eq(groupReservationLinks.groupId, groupId));
    let allDone = true;
    for (const l of allLinks) {
      const [r] = await tx.select().from(reservations).where(eq(reservations.id, l.reservationId));
      if (r && r.status !== "checked_out" && r.status !== "cancelled") {
        allDone = false;
        break;
      }
    }
    if (allDone && allLinks.length > 0) {
      await tx.update(groups).set({ status: "finished" as any }).where(eq(groups.id, groupId));
    }

    return {
      processed,
      skipped,
      unresolvedBalance: Math.max(0, operationalBalance),
      pendingBalance,
    };
    });
  }

  async closeGroupReservations(
    groupId: string,
    reservationIds: string[],
    operator: string,
  ): Promise<{ processed: number; checkedIn: number; confirmed: number }> {
    const uniqueIds = Array.from(new Set(reservationIds.filter(Boolean)));
    if (uniqueIds.length === 0) {
      throw Object.assign(new Error("Seleccione al menos una habitación para cerrar."), { statusCode: 400 });
    }

    return db.transaction(async (tx) => {
      const lock = await tx.execute(sql`SELECT id, name FROM groups WHERE id = ${groupId} FOR UPDATE`);
      if (!lock.rows[0]) throw Object.assign(new Error("Grupo no encontrado"), { statusCode: 404 });
      const groupName = String((lock.rows[0] as any).name || groupId);

      const selected = await tx.execute(sql`
        SELECT r.id, r.status, r.room_id, rm.room_number,
          (
            COALESCE(r.total_room_amount::numeric, 0)
            + COALESCE((
              SELECT SUM(c.amount::numeric)
              FROM charges c
              WHERE c.reservation_id = r.id AND c.status <> 'anulado'
            ), 0)
            - COALESCE((
              SELECT SUM(p.amount::numeric)
              FROM payments p
              WHERE p.reservation_id = r.id AND p.status <> 'anulado'
            ), 0)
          ) AS balance
        FROM reservations r
        JOIN group_reservation_links l ON l.reservation_id = r.id
        LEFT JOIN rooms rm ON rm.id = r.room_id
        WHERE l.group_id = ${groupId}
          AND r.id IN (${sql.join(uniqueIds.map((id) => sql`${id}`), sql`, `)})
          AND r.status IN ('confirmed', 'checked_in')
        ORDER BY r.id
        FOR UPDATE OF r
      `);
      if (selected.rows.length !== uniqueIds.length) {
        throw Object.assign(new Error("Una de las habitaciones elegidas ya no está activa en este grupo."), { statusCode: 409 });
      }
      const pending = (selected.rows as any[]).filter((row) => Math.round(Number(row.balance || 0) * 100) !== 0);
      if (pending.length > 0) {
        const rooms = pending.map((row) => `Hab. ${row.room_number || "—"} ($${Number(row.balance).toFixed(2)})`).join(", ");
        throw Object.assign(new Error(`No se pueden cerrar habitaciones con saldo pendiente: ${rooms}.`), { statusCode: 409 });
      }

      let checkedIn = 0;
      let confirmed = 0;
      for (const row of selected.rows as any[]) {
        const wasCheckedIn = row.status === "checked_in";
        await tx.update(reservations).set({ status: "checked_out" }).where(eq(reservations.id, row.id));
        await tx.insert(reservationChangelog).values({
          reservationId: row.id,
          fecha: new Date(),
          operador: operator || "sistema",
          tipo: wasCheckedIn ? "checkout_grupal_dirigido" : "cierre_confirmada_grupal",
          descripcion: wasCheckedIn
            ? `Check-out dirigido con pago centralizado. Grupo: ${groupName}.`
            : `Cierre dirigido sin check-in con pago centralizado. Grupo: ${groupName}.`,
        });

        if (wasCheckedIn) {
          await tx.update(rooms).set({ status: "dirty" }).where(eq(rooms.id, row.room_id));
          try {
            await tx.insert(housekeepingTasks).values({
              id: randomUUID(),
              roomId: row.room_id,
              taskType: "checkout_clean",
              priority: "high",
              status: "pending",
              notes: `Check-out grupal dirigido (pago centralizado) — ${groupName}`,
              scheduledDate: getArgentinaToday(),
              createdAt: new Date(),
            } as any);
          } catch {}
          checkedIn++;
        } else {
          confirmed++;
        }
      }

      const active = await tx.execute(sql`
        SELECT 1
        FROM reservations r
        JOIN group_reservation_links l ON l.reservation_id = r.id
        WHERE l.group_id = ${groupId}
          AND r.status IN ('confirmed', 'checked_in')
        LIMIT 1
      `);
      if (!active.rows[0]) {
        await tx.update(groups).set({ status: "finished" as any }).where(eq(groups.id, groupId));
      }

      return { processed: selected.rows.length, checkedIn, confirmed };
    });
  }
  // ==================== Cash Register Module ====================

  async getCashConfigs(): Promise<CashRegisterConfig[]> {
    const configs = await db.select().from(cashRegisterConfigs).orderBy(asc(cashRegisterConfigs.area));
    return configs.map(config => isEventCashArea(config.area) ? { ...config, isActive: false } : config);
  }

  async updateCashConfig(area: string, data: Partial<InsertCashRegisterConfig>): Promise<CashRegisterConfig | undefined> {
    if (isEventCashArea(area) || isEventCashArea(data.area)) data = { ...data, isActive: false };
    const [updated] = await db.update(cashRegisterConfigs)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(cashRegisterConfigs.area, area))
      .returning();
    return updated;
  }

  async getCashShifts(area?: string, status?: string): Promise<CashShift[]> {
    const conditions: any[] = [];
    if (area) conditions.push(inArray(cashShifts.area, getCashShiftAreaVariants(area)));
    if (status) conditions.push(eq(cashShifts.status, status));
    if (status === "open" && !area) conditions.push(not(inArray(cashShifts.area, getCashShiftAreaVariants("events"))));
    return db.select().from(cashShifts)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(cashShifts.openedAt), asc(cashShifts.id));
  }

  async getCurrentShift(area: string): Promise<CashShift | undefined> {
    if (isEventCashArea(area)) return undefined;
    const [shift] = await db.select().from(cashShifts)
      .where(and(inArray(cashShifts.area, getCashShiftAreaVariants(area)), eq(cashShifts.status, "open")))
      .orderBy(desc(cashShifts.openedAt), asc(cashShifts.id))
      .limit(1);
    return shift;
  }

  private async _nextShiftNumber(area: string): Promise<number> {
    // Argentina is always UTC-3 (no DST). We need "today midnight" in Argentina time.
    // e.g. 23:00 Argentina = 02:00 UTC next day — so we must NOT use server local midnight (UTC).
    const nowUTC = new Date();
    // Shift the timestamp 3 hours back to get the "Argentina date"
    const argDate = new Date(nowUTC.getTime() - 3 * 60 * 60 * 1000);
    // Argentina midnight expressed in UTC = that date at 03:00 UTC
    const todayArgMidnightUTC = new Date(
      Date.UTC(argDate.getUTCFullYear(), argDate.getUTCMonth(), argDate.getUTCDate(), 3, 0, 0, 0)
    );
    const rows = await db.select({ cnt: count() }).from(cashShifts)
      .where(and(eq(cashShifts.area, area), gte(cashShifts.openedAt, todayArgMidnightUTC)));
    return (rows[0]?.cnt || 0) + 1;
  }

  async openShift(data: InsertCashShift): Promise<CashShift> {
    assertOperationalCashArea(data.area);
    const existing = await this.getCurrentShift(data.area);
    if (existing) throw new Error("Ya hay un turno abierto para esta área");
    const shiftNumber = await this._nextShiftNumber(data.area);
    const [shift] = await db.insert(cashShifts).values({
      id: randomUUID(),
      area: data.area,
      shiftNumber,
      openedBy: data.openedBy || null,
      notes: data.notes || null,
      openedAt: new Date(),
      status: "open",
      autoCreado: (data as any).autoCreado ?? false,
      turnoAnteriorId: (data as any).turnoAnteriorId ?? null,
      turnoTipo: (data as any).turnoTipo ?? null,
    }).returning();
    return shift;
  }

  async closeShift(
    shiftId: string,
    closedBy: string,
    efectivoContado: number = 0,
    operadorSiguiente: string | null = null,
    enviarAAdministracion: boolean = false,
    notes?: string,
    turnoTipo?: string | null,
  ): Promise<{ shift: CashShift; summary: CashClosingSummary; turnoNuevo: CashShift }> {
    return db.transaction(async (tx) => {
    const [shift] = await tx.select().from(cashShifts).where(eq(cashShifts.id, shiftId)).for("update");
    if (!shift) throw new Error("Turno no encontrado");
    assertOperationalCashArea(shift.area);
    if (shift.status !== "open") throw new Error("El turno ya está cerrado");

    // Update turnoTipo if provided and not already set
    if (turnoTipo && !shift.turnoTipo) {
      await tx.update(cashShifts).set({ turnoTipo }).where(eq(cashShifts.id, shiftId));
      shift.turnoTipo = turnoTipo;
    }

    const movements = await tx.select().from(cashMovements).where(
      and(eq(cashMovements.shiftId, shiftId), eq(cashMovements.anulado, false), activeSalesRecord("cash_movement", cashMovements.id))
    );

    // Normaliza tanto valores en español como en inglés almacenados históricamente
    const methodNorm: Record<string, string> = {
      efectivo: "cash", cash: "cash",
      tarjeta_debito: "debit_card", debit_card: "debit_card",
      tarjeta_credito: "credit_card", credit_card: "credit_card",
      transferencia: "transfer", transfer: "transfer",
      mercadopago: "mercadopago",
      cuenta_corriente: "current_account", current_account: "current_account",
      cargo_habitacion: "room_charge", room_charge: "room_charge",
      voucher: "voucher", gift_voucher: "voucher", voucher_regalo: "voucher",
      room_charge_voucher: "voucher", voucher_habitacion: "voucher",
    };
    const totals: Record<string, number> = {
      cash: 0, debit_card: 0, credit_card: 0, transfer: 0,
      mercadopago: 0, current_account: 0, room_charge: 0, voucher: 0,
    };
    let nonCashSettlementsTotal = 0;
    let nonCashSettlementsCount = 0;
    let totalGeneral = 0;
    let transactionCount = 0;
    for (const m of movements) {
      const amt = parseFloat(m.amount);
      const method = methodNorm[m.paymentMethod] ?? m.paymentMethod;
      if (m.movementType === "informational") {
        if (method === "current_account" || method === "voucher" || method === "room_charge") {
          totals[method] += amt;
          nonCashSettlementsTotal += amt;
          nonCashSettlementsCount++;
        } else if (method.startsWith("retencion_") || method === "compensacion") {
          // Retención practicada por quien nos paga, o compensación contable
          // (recibos de Cuenta Corriente): no hay bucket propio en
          // cash_closing_summaries, pero igual deben contar como liquidación
          // no monetaria para que el cierre de turno no las deje afuera.
          nonCashSettlementsTotal += amt;
          nonCashSettlementsCount++;
        }
        continue; // solo registro, no impacta saldo físico ni totalGeneral
      }
      const sign = m.movementType === "expense" ? -1 : 1;
      if (totals[method] !== undefined) totals[method] += amt * sign;
      totalGeneral += amt * sign;
      transactionCount++;
    }

    const diferencia = efectivoContado - totals.cash;

    const [summary] = await tx.insert(cashClosingSummaries).values({
      id: randomUUID(),
      shiftId,
      area: shift.area,
      totalCash: efectivoContado > 0 ? efectivoContado.toFixed(2) : totals.cash.toFixed(2),
      totalDebitCard: totals.debit_card.toFixed(2),
      totalCreditCard: totals.credit_card.toFixed(2),
      totalTransfer: totals.transfer.toFixed(2),
      totalMercadopago: totals.mercadopago.toFixed(2),
      totalCurrentAccount: totals.current_account.toFixed(2),
      totalRoomCharge: totals.room_charge.toFixed(2),
      totalVoucher: totals.voucher.toFixed(2),
      nonCashSettlementsTotal: nonCashSettlementsTotal.toFixed(2),
      nonCashSettlementsCount,
      totalGeneral: totalGeneral.toFixed(2),
      transactionCount,
      closedBy,
      notes: notes || (diferencia !== 0 ? `Diferencia efectivo: $${diferencia.toFixed(2)}` : null),
    }).returning();

    const [updatedShift] = await tx.update(cashShifts)
      .set({ status: "closed", closedAt: new Date(), closedBy })
      .where(eq(cashShifts.id, shiftId))
      .returning();

    // Enviar efectivo a Caja de Administración si corresponde
    if (enviarAAdministracion && efectivoContado > 0) {
      try {
        const { date: fecha, time: hora } = getArgentinaOperationalParts();
        await tx.execute(sql`
          INSERT INTO admin_cash_movements (fecha, hora, tipo, concepto, importe, signo, area_origen, operador, anulado)
          VALUES (${fecha}, ${hora},
            ${"ingreso_" + shift.area},
            ${"Rendición " + shift.area.charAt(0).toUpperCase() + shift.area.slice(1) + " — Turno #" + updatedShift.shiftNumber + " (" + closedBy + ")"},
            ${efectivoContado.toFixed(2)}, '+', ${shift.area}, ${closedBy}, false)
        `);
      } catch (e) {
        console.warn("[CashShift] No se pudo registrar en Caja Admin:", (e as any).message);
      }
    }

    // Crear automáticamente el siguiente turno.
    // Usamos shiftNumber + 1 del turno que se cierra para evitar el bug de
    // medianoche: si el turno se cierra después de las 00:00 Argentina,
    // _nextShiftNumber contaría 0 turnos del "nuevo día" y volvería a 1.
    const nextNum = updatedShift.shiftNumber + 1;
    const [turnoNuevo] = await tx.insert(cashShifts).values({
      id: randomUUID(),
      area: shift.area,
      shiftNumber: nextNum,
      openedBy: operadorSiguiente || null,
      openedAt: new Date(),
      status: "open",
      autoCreado: !operadorSiguiente,
      turnoAnteriorId: shiftId,
    }).returning();

    return { shift: updatedShift, summary, turnoNuevo };
    });
  }

  async getOrCreateActiveTurno(area: string): Promise<CashShift> {
    assertOperationalCashArea(area);
    const turnoActivo = await this.getCurrentShift(area);

    if (turnoActivo) return turnoActivo;

    console.warn(`[CashShift] No había turno abierto para ${area}. Autocreando.`);
    const areaNormalizada = normalizeCashShiftArea(area);
    const nextNum = await this._nextShiftNumber(areaNormalizada);
    const [turnoNuevo] = await db.insert(cashShifts).values({
      id: randomUUID(),
      area: areaNormalizada,
      shiftNumber: nextNum,
      openedBy: null,
      openedAt: new Date(),
      status: "open",
      autoCreado: true,
    }).returning();
    return turnoNuevo;
  }

  async initCashShifts(): Promise<void> {
    // Retire the configuration only. Never close or rewrite historical shifts/money.
    await db.update(cashRegisterConfigs).set({ isActive: false })
      .where(and(inArray(cashRegisterConfigs.area, getCashShiftAreaVariants("events")), eq(cashRegisterConfigs.isActive, true)));
    const areas = ["recepcion", "restaurant", "spa"];
    for (const area of areas) {
      const existing = await this.getCurrentShift(area);
      if (!existing) {
        const nextNum = await this._nextShiftNumber(area);
        await db.insert(cashShifts).values({
          id: randomUUID(),
          area,
          shiftNumber: nextNum,
          openedBy: null,
          openedAt: new Date(),
          status: "open",
          autoCreado: true,
        });
        console.log(`[Init] Turno inicial creado para área: ${area}`);
      }
    }
  }

  async tomarTurno(shiftId: string, operador: string, turnoTipo?: string | null): Promise<CashShift> {
    const [existing] = await db.select({ area: cashShifts.area }).from(cashShifts).where(eq(cashShifts.id, shiftId));
    if (existing) assertOperationalCashArea(existing.area);
    const setValues: Record<string, any> = { openedBy: operador, autoCreado: false };
    if (turnoTipo) setValues.turnoTipo = turnoTipo;
    const [shift] = await db.update(cashShifts)
      .set(setValues)
      .where(and(eq(cashShifts.id, shiftId), eq(cashShifts.status, "open")))
      .returning();
    if (!shift) throw new Error("Turno no encontrado o ya cerrado");
    return shift;
  }

  async getAutocreadoShifts(): Promise<CashShift[]> {
    return db.select().from(cashShifts)
      .where(and(eq(cashShifts.status, "open"), eq(cashShifts.autoCreado, true), not(inArray(cashShifts.area, getCashShiftAreaVariants("events")))))
      .orderBy(desc(cashShifts.openedAt));
  }

  async getShiftDetail(shiftId: string): Promise<{ shift: CashShift; movements: CashMovement[]; summary: CashClosingSummary | null }> {
    const [shift] = await db.select().from(cashShifts).where(eq(cashShifts.id, shiftId));
    if (!shift) throw new Error("Turno no encontrado");
    const movements = await db.select().from(cashMovements)
      .where(and(eq(cashMovements.shiftId, shiftId), activeSalesRecord("cash_movement", cashMovements.id)))
      .orderBy(asc(cashMovements.createdAt));
    const [summary] = await db.select().from(cashClosingSummaries)
      .where(and(eq(cashClosingSummaries.shiftId, shiftId), activeSalesRecord("cash_closing", cashClosingSummaries.id)))
      .limit(1);
    return { shift, movements, summary: summary || null };
  }

  async getCashMovements(shiftId: string): Promise<CashMovement[]> {
    return db.select().from(cashMovements)
      .where(and(eq(cashMovements.shiftId, shiftId), activeSalesRecord("cash_movement", cashMovements.id)))
      .orderBy(desc(cashMovements.createdAt));
  }

  async getOrphanedCashPaymentLinks(): Promise<OrphanedCashPaymentLink[]> {
    const result = await db.execute(sql`
      SELECT
        cm.id AS "movementId",
        cm.payment_id AS "paymentId",
        CASE
          WHEN cm.source_type = 'reservation' THEN 'reservation'
          WHEN cm.source_type = 'group_payment' THEN 'group'
          WHEN cm.source_type IN ('spa_account', 'comprobante') AND cm.area = 'spa' THEN 'spa'
        END AS "paymentType",
        cm.source_type AS "sourceType",
        cm.source_id AS "sourceId",
        cm.source_label AS "sourceLabel",
        cm.shift_id AS "shiftId",
        cm.area,
        cm.amount,
        cm.payment_method AS "paymentMethod",
        cm.movement_type AS "movementType",
        cm.anulado,
        cm.created_at AS "createdAt"
      FROM cash_movements cm
      WHERE cm.payment_id IS NOT NULL
        AND (
          (
            cm.source_type = 'reservation'
            AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.id = cm.payment_id)
          )
          OR
          (
            cm.source_type = 'group_payment'
            AND NOT EXISTS (SELECT 1 FROM group_payments gp WHERE gp.id = cm.payment_id)
          )
          OR
          (
            cm.area = 'spa'
            AND cm.source_type IN ('spa_account', 'comprobante')
            AND NOT EXISTS (SELECT 1 FROM spa_payments sp WHERE sp.id = cm.payment_id)
          )
        )
      ORDER BY cm.created_at ASC NULLS FIRST, cm.id ASC
    `);
    return result.rows as OrphanedCashPaymentLink[];
  }

  // Mismo criterio de duplicado que CASH_MOVEMENTS_PAYMENT_ID_UNIQUE_MIGRATION_SQL
  // (server/migrate.ts): más de un cash_movements con source_type='reservation'
  // apuntando al mismo payment_id. La migración se limita a saltear la creación
  // del índice único mientras esto exista; esta consulta es lo que le permite a
  // un admin encontrar y revisar esos casos en vez de necesitar acceso directo
  // a la base.
  async getDuplicateCashPaymentLinks(): Promise<DuplicateCashPaymentLinkGroup[]> {
    const result = await db.execute(sql`
      WITH duplicated_payment_ids AS (
        SELECT payment_id
        FROM cash_movements
        WHERE payment_id IS NOT NULL AND source_type = 'reservation'
        GROUP BY payment_id
        HAVING COUNT(*) > 1
      )
      SELECT
        cm.payment_id AS "paymentId",
        cm.id AS "movementId",
        cm.area,
        cm.amount,
        cm.payment_method AS "paymentMethod",
        cm.movement_type AS "movementType",
        cm.shift_id AS "shiftId",
        cm.registered_by AS "registeredBy",
        cm.anulado,
        cm.motivo_anulacion AS "motivoAnulacion",
        cm.anulado_por AS "anuladoPor",
        cm.created_at AS "createdAt",
        p.amount AS "paymentAmount",
        p.date AS "paymentDate",
        r.reservation_code AS "reservationCode",
        g.first_name AS "guestFirstName",
        g.last_name AS "guestLastName"
      FROM cash_movements cm
      JOIN duplicated_payment_ids dpi ON dpi.payment_id = cm.payment_id
      LEFT JOIN payments p ON p.id = cm.payment_id
      LEFT JOIN reservations r ON r.id = p.reservation_id
      LEFT JOIN guests g ON g.id = r.guest_id
      WHERE cm.payment_id IS NOT NULL AND cm.source_type = 'reservation'
      ORDER BY cm.payment_id, cm.created_at ASC NULLS FIRST, cm.id ASC
    `);

    const groups = new Map<string, DuplicateCashPaymentLinkGroup>();
    for (const row of result.rows as any[]) {
      let group = groups.get(row.paymentId);
      if (!group) {
        const guestName = row.guestFirstName || row.guestLastName
          ? `${row.guestLastName || ""} ${row.guestFirstName || ""}`.trim()
          : null;
        group = {
          paymentId: row.paymentId,
          reservationCode: row.reservationCode ?? null,
          guestName,
          paymentAmount: row.paymentAmount ?? null,
          paymentDate: row.paymentDate ?? null,
          movements: [],
        };
        groups.set(row.paymentId, group);
      }
      const movement: DuplicateCashPaymentLinkMovement = {
        movementId: row.movementId,
        area: row.area,
        amount: row.amount,
        paymentMethod: row.paymentMethod,
        movementType: row.movementType,
        shiftId: row.shiftId ?? null,
        registeredBy: row.registeredBy ?? null,
        anulado: row.anulado,
        motivoAnulacion: row.motivoAnulacion ?? null,
        anuladoPor: row.anuladoPor ?? null,
        createdAt: row.createdAt ?? null,
      };
      group.movements.push(movement);
    }
    return Array.from(groups.values());
  }

  // Desvincula puntualmente UN movimiento de caja duplicado: lo marca anulado
  // (con motivo/operador/fecha, igual que el resto del sistema) y borra su
  // payment_id para que deje de contar como duplicado ante la migración que
  // crea el índice único. Deliberadamente NO usa la misma ruta que
  // PATCH /api/cash/movements/:id/anular — esa además reversa el pago real de
  // la reserva (folio, saldo del huésped), que acá sería incorrecto: el pago
  // es válido, lo único erróneo es que quedó anotado dos veces en la caja.
  async resolveDuplicateCashPaymentLink(movementId: string, motivo: string, operator: string): Promise<CashMovement> {
    const [mov] = await db.select().from(cashMovements).where(eq(cashMovements.id, movementId));
    if (!mov) throw new Error("Movimiento no encontrado");
    if (mov.anulado) throw new Error("Ya está anulado");
    if (!mov.paymentId || mov.sourceType !== "reservation") {
      throw new Error("Este movimiento no tiene un vínculo de pago de reserva para desvincular");
    }

    const dupCheck = await db.execute(sql`
      SELECT COUNT(*)::int AS count FROM cash_movements
      WHERE payment_id = ${mov.paymentId} AND source_type = 'reservation'
    `);
    if (((dupCheck.rows[0] as any)?.count ?? 0) < 2) {
      throw new Error("Este pago ya no tiene vínculos duplicados");
    }

    const [updated] = await db.update(cashMovements)
      .set({
        anulado: true,
        motivoAnulacion: motivo,
        anuladoPor: operator,
        anuladoAt: new Date(),
        paymentId: null,
      })
      .where(eq(cashMovements.id, movementId))
      .returning();
    return updated;
  }

  async createCashMovement(data: InsertCashMovement): Promise<CashMovement> {
    assertOperationalCashArea(data.area);
    if (data.shiftId) {
      const [shift] = await db.select({ area: cashShifts.area }).from(cashShifts).where(eq(cashShifts.id, data.shiftId));
      if (shift) assertOperationalCashArea(shift.area);
    }
    // Generic/manual creation is deliberately unable to link a cash movement
    // to a payment. Only registerCashMovement and transactional internal flows
    // may set paymentId.
    const { paymentId: _untrustedPaymentId, ...safeData } = data as InsertCashMovement & {
      paymentId?: unknown;
    };
    const [movement] = await db.insert(cashMovements).values({
      id: randomUUID(),
      ...safeData,
      receiptNumber: sql<string>`nextval('cash_movements_receipt_number_seq'::regclass)::text`,
    }).returning();
    return movement;
  }

  async registerCashMovement(area: string, sourceType: string, sourceId: string | null, sourceLabel: string, paymentMethod: string, amount: string, movementType: string = "income", registeredBy?: string, receiptType?: string, paymentId?: string | null): Promise<CashMovement> {
    // Resolver ambos alias y conservar el área del turno elegido.
    assertOperationalCashArea(area);
    area = normalizeCashShiftArea(area);
    for (;;) {
      const turno = await this.getOrCreateActiveTurno(area);
      const movement = await db.transaction(async (tx) => {
        // Use the same row lock as closeShift and keep it until the movement
        // commits. A closing shift must include this receipt in its summary.
        const [lockedShift] = await tx.select().from(cashShifts)
          .where(eq(cashShifts.id, turno.id)).for("update");
        // Closure may have won between selecting the shift and locking it.
        // Retry outside the transaction to resolve its committed successor.
        if (!lockedShift || lockedShift.status !== "open") return undefined;
        const [created] = await tx.insert(cashMovements).values({
          id: randomUUID(),
          shiftId: lockedShift.id,
          area: lockedShift.area,
          sourceType,
          sourceId,
          sourceLabel,
          paymentMethod,
          amount,
          movementType,
          registeredBy: registeredBy || null,
          receiptType: receiptType || null,
          paymentId: paymentId || null,
          receiptNumber: sql<string>`nextval('cash_movements_receipt_number_seq'::regclass)::text`,
        }).returning();
        return created;
      });
      if (movement) return movement;
    }
  }

  async getCashSummary(area?: string, from?: string, to?: string): Promise<any[]> {
    const conditions: any[] = [activeSalesRecord("cash_closing", cashClosingSummaries.id)];
    if (area) conditions.push(eq(cashShifts.area, area));
    // The filter and the primary date shown in Historial both refer to
    // the closing day in Argentina, even when the shift opened before midnight.
    const closingDate = sql`(${cashClosingSummaries.closedAt} AT TIME ZONE 'UTC' AT TIME ZONE 'America/Argentina/Buenos_Aires')::date`;
    if (from) conditions.push(sql`${closingDate} >= ${from}::date`);
    if (to) conditions.push(sql`${closingDate} <= ${to}::date`);

    const rows = await db.select({ summary: cashClosingSummaries, shift: cashShifts })
      .from(cashClosingSummaries)
      .innerJoin(cashShifts, eq(cashShifts.id, cashClosingSummaries.shiftId))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(cashClosingSummaries.closedAt));
    return rows.map(({ summary, shift }) => ({ ...summary, shift }));
  }
  async getAccountMovements(entityType: AccountEntityType, entityId: string): Promise<(AccountMovement & { saldoPendiente?: number })[]> {
    const rows = await db.select()
      .from(accountMovements)
      .where(
        and(
          activeSalesRecord("account_movement", accountMovements.id),
          eq(accountMovements.entityType, entityType),
          eq(accountMovements.entityId, entityId)
        )
      )
      .orderBy(desc(accountMovements.date), desc(accountMovements.createdAt));

    // Enrich cargo rows with their pending balance (amount - allocated)
    const cargoIds = rows.filter(r => r.type === "cargo").map(r => r.id);
    if (cargoIds.length === 0) return rows;

    const allocs = await db.select()
      .from(accountMovementAllocations)
      .where(and(
        inArray(accountMovementAllocations.cargoId, cargoIds),
        eq(accountMovementAllocations.voided, false),
      ));

    const allocatedByCargo = new Map<string, number>();
    for (const a of allocs) {
      allocatedByCargo.set(a.cargoId, (allocatedByCargo.get(a.cargoId) || 0) + parseFloat(a.amount));
    }

    return rows.map(r => {
      if (r.type !== "cargo") return r;
      const allocated = allocatedByCargo.get(r.id) || 0;
      const saldoPendiente = Math.round((parseFloat(r.amount) - allocated) * 100) / 100;
      return { ...r, saldoPendiente };
    });
  }

  async getAccountBalance(entityType: AccountEntityType, entityId: string): Promise<number> {
    const movements = await this.getAccountMovements(entityType, entityId);
    return movements.reduce((sum, m) => sum + parseFloat(m.amount), 0);
  }

  async getAccountMovementsByReservation(reservationId: string): Promise<AccountMovement[]> {
    return await db.select()
      .from(accountMovements)
      .where(and(eq(accountMovements.reservationId, reservationId), activeSalesRecord("account_movement", accountMovements.id)))
      .orderBy(desc(accountMovements.createdAt));
  }

  async createAccountMovement(data: InsertAccountMovement): Promise<AccountMovement> {
    assertFinancialSchemaReady();
    const [created] = await db.insert(accountMovements).values(data as any).returning();
    return created;
  }

  async getPendingCharges(entityType: AccountEntityType, entityId: string): Promise<(AccountMovement & { saldoPendiente: number })[]> {
    const movements = await db.select()
      .from(accountMovements)
      .where(
        and(
          activeSalesRecord("account_movement", accountMovements.id),
          eq(accountMovements.entityType, entityType),
          eq(accountMovements.entityId, entityId),
          eq(accountMovements.type, "cargo")
        )
      )
      .orderBy(asc(accountMovements.date), asc(accountMovements.createdAt));

    if (movements.length === 0) return [];

    const cargoIds = movements.map(m => m.id);
    const allocations = await db.select()
      .from(accountMovementAllocations)
      .where(and(
        inArray(accountMovementAllocations.cargoId, cargoIds),
        eq(accountMovementAllocations.voided, false),
      ));

    const allocatedByCargo = new Map<string, number>();
    for (const a of allocations) {
      allocatedByCargo.set(a.cargoId, (allocatedByCargo.get(a.cargoId) || 0) + parseFloat(a.amount));
    }

    return movements
      .map(m => {
        const cargoAmount = parseFloat(m.amount);
        const allocated = allocatedByCargo.get(m.id) || 0;
        const saldoPendiente = Math.round((cargoAmount - allocated) * 100) / 100;
        return { ...m, saldoPendiente };
      })
      .filter(m => m.saldoPendiente > 0.009);
  }

  async createPaymentWithAllocations(
    entityType: AccountEntityType,
    entityId: string,
    data: { date: string; description: string; amount: string; reference: string | null; paymentMethod?: string | null; retentions: AccountRetention[] | null; createdBy: string | null; guestName?: string | null },
    allocations: { cargoId: string; amount: string }[]
  ): Promise<{ movement: AccountMovement; allocations: AccountMovementAllocation[] }> {
    assertFinancialSchemaReady();
    return await db.transaction(async (tx) => {
      const validationError = (message: string) => Object.assign(new Error(message), { statusCode: 400 });
      const paymentAmount = Math.abs(parseFloat(data.amount));
      const normalizedAllocations = allocations.map((allocation) => ({
        cargoId: String(allocation.cargoId || ""),
        amount: parseFloat(allocation.amount),
      }));
      const allocationsTotal = normalizedAllocations.reduce((sum, allocation) => sum + allocation.amount, 0);

      if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
        throw validationError("Monto inválido");
      }
      if (normalizedAllocations.some((allocation) => !allocation.cargoId || !Number.isFinite(allocation.amount) || allocation.amount <= 0)) {
        throw validationError("Hay una asignación con datos inválidos");
      }
      // El pago puede superar lo asignado a comprobantes: el excedente queda
      // como saldo a favor (pago a cuenta sin cargo asociado). Lo que nunca
      // puede pasar es asignar más de lo que efectivamente se está pagando.
      if (normalizedAllocations.length > 0 && allocationsTotal - paymentAmount > 0.01) {
        throw validationError("El total aplicado a comprobantes no puede superar el monto pagado");
      }

      if (normalizedAllocations.length > 0) {
        const cargoIds = Array.from(new Set(normalizedAllocations.map((allocation) => allocation.cargoId)));
        if (cargoIds.length !== normalizedAllocations.length) {
          throw validationError("Un comprobante no puede asignarse más de una vez en el mismo pago");
        }
        const idsSql = sql.join(cargoIds.map((id) => sql`${id}`), sql`, `);

        // Lock selected cargos before calculating their remaining balance. A
        // concurrent payment waits here, then sees the first payment's
        // allocations and is rejected instead of overpaying the cargo.
        const lockedCargosResult = await tx.execute(sql`
          SELECT id, amount::numeric AS amount
          FROM account_movements
          WHERE id IN (${idsSql})
            AND ${activeSalesRecord('account_movement', sql`id`)}
            AND entity_type = ${entityType}
            AND entity_id = ${entityId}
            AND type = 'cargo'
          ORDER BY id
          FOR UPDATE
        `);
        const lockedCargos = lockedCargosResult.rows as { id: string; amount: string }[];
        if (lockedCargos.length !== cargoIds.length) {
          throw validationError("Uno de los comprobantes seleccionados ya no está pendiente");
        }

        const allocatedResult = await tx.execute(sql`
          SELECT cargo_id, COALESCE(SUM(amount::numeric), 0) AS allocated
          FROM account_movement_allocations
          WHERE cargo_id IN (${idsSql}) AND voided = false
          GROUP BY cargo_id
        `);
        const cargoById = new Map(lockedCargos.map((cargo) => [cargo.id, parseFloat(cargo.amount)]));
        const allocatedByCargo = new Map(
          (allocatedResult.rows as { cargo_id: string; allocated: string }[])
            .map((row) => [row.cargo_id, parseFloat(row.allocated)])
        );

        for (const allocation of normalizedAllocations) {
          const remaining = (cargoById.get(allocation.cargoId) ?? 0) - (allocatedByCargo.get(allocation.cargoId) ?? 0);
          if (allocation.amount > remaining + 0.01) {
            throw validationError("El importe aplicado supera el saldo pendiente del comprobante");
          }
        }
      }

      const [movement] = await tx.insert(accountMovements).values({
        entityType,
        entityId,
        date: data.date,
        type: "pago",
        description: data.description,
        amount: data.amount,
        reference: data.reference,
        paymentMethod: data.paymentMethod ?? null,
        retentions: data.retentions,
        createdBy: data.createdBy,
        guestName: data.guestName ?? null,
        receiptNumber: sql`'REC-' || EXTRACT(YEAR FROM CURRENT_TIMESTAMP)::text || '-' || LPAD(nextval('account_movement_receipt_number_seq'::regclass)::text, 4, '0')`,
      } as any).returning();

      const createdAllocations: AccountMovementAllocation[] = [];
      for (const alloc of allocations) {
        const [created] = await tx.insert(accountMovementAllocations).values({
          pagoId: movement.id,
          cargoId: alloc.cargoId,
          amount: alloc.amount,
        } as any).returning();
        createdAllocations.push(created);
      }

      return { movement, allocations: createdAllocations };
    });
  }

  async getAccountMovementAllocations(pagoId: string): Promise<AccountMovementAllocation[]> {
    return await db.select()
      .from(accountMovementAllocations)
      .where(eq(accountMovementAllocations.pagoId, pagoId));
  }

  async voidDirectAccountPayment(
    movementId: string,
    reason: string,
    voidedBy: string,
  ): Promise<{ original: AccountMovement; reversal: AccountMovement; releasedAllocations: number }> {
    assertFinancialSchemaReady();
    return await db.transaction(async (tx) => {
      const originalResult = await tx.execute(sql`
        SELECT * FROM account_movements WHERE id = ${movementId} AND ${activeSalesRecord('account_movement',sql`id`)} FOR UPDATE
      `);
      const original = originalResult.rows[0] as any;
      if (!original) throw Object.assign(new Error("Recibo no encontrado"), { statusCode: 404 });
      const mapMovement = (row: any): AccountMovement => ({
        ...row,
        entityType: row.entity_type,
        entityId: row.entity_id,
        reservationId: row.reservation_id,
        reservationCode: row.reservation_code,
        guestName: row.guest_name,
        paymentMethod: row.payment_method,
        paymentId: row.payment_id,
        groupPaymentId: row.group_payment_id,
        createdBy: row.created_by,
        createdAt: row.created_at,
        receiptNumber: row.receipt_number,
        voided: row.voided,
        voidedAt: row.voided_at,
        voidedBy: row.voided_by,
        voidReason: row.void_reason,
        reversalMovementId: row.reversal_movement_id,
        reversalOfMovementId: row.reversal_of_movement_id,
      });

      if (original.voided) {
        const existing = original.reversal_movement_id
          ? await tx.execute(sql`SELECT * FROM account_movements WHERE id = ${original.reversal_movement_id}`)
          : await tx.execute(sql`SELECT * FROM account_movements WHERE reversal_of_movement_id = ${movementId}`);
        const reversal = existing.rows[0] as any;
        if (!reversal) throw Object.assign(new Error("El recibo figura anulado pero no tiene contraasiento"), { statusCode: 409 });
        return { original: mapMovement(original), reversal: mapMovement(reversal), releasedAllocations: 0 };
      }

      if (!["company", "agency", "guest"].includes(String(original.entity_type))
        || original.type !== "pago"
        || original.reservation_id
        || original.payment_id
        || original.group_payment_id
        || original.reversal_of_movement_id) {
        throw Object.assign(new Error("Solo se pueden anular recibos directos de Cuenta Corriente"), { statusCode: 409 });
      }

      const allocationResult = await tx.execute(sql`
        SELECT id, cargo_id FROM account_movement_allocations
        WHERE pago_id = ${movementId} AND voided = false
        FOR UPDATE
      `);
      const allocations = allocationResult.rows as { id: string; cargo_id: string }[];
      const cargoIds = Array.from(new Set(allocations.map((allocation) => allocation.cargo_id))).sort();
      // Match the payment path's deterministic cargo lock order. Two voids
      // releasing allocations from the same cargos must wait, not deadlock.
      for (const cargoId of cargoIds) {
        await tx.execute(sql`
          SELECT id FROM account_movements WHERE id = ${cargoId} FOR UPDATE
        `);
      }

      const reversalResult = await tx.execute(sql`
        INSERT INTO account_movements (
          entity_type, entity_id, date, type, description, amount,
          reference, payment_method, retentions, area, created_by,
          reversal_of_movement_id
        ) VALUES (
          ${original.entity_type}, ${original.entity_id}, CURRENT_DATE, 'ajuste',
          ${`Anulación de recibo ${original.receipt_number || original.id}`},
          ${Math.abs(Number(original.amount)).toFixed(2)},
          ${`reversal:${movementId}`}, ${original.payment_method || null},
          NULL, ${original.area || null}, ${voidedBy},
          ${movementId}
        )
        RETURNING *
      `);
      const reversal = reversalResult.rows[0] as any;

      await tx.execute(sql`
        UPDATE account_movement_allocations
        SET voided = true, voided_at = NOW(), voided_by = ${voidedBy}, void_reason = ${reason}
        WHERE pago_id = ${movementId} AND voided = false
      `);
      const updated = await tx.execute(sql`
        UPDATE account_movements
        SET voided = true, voided_at = NOW(), voided_by = ${voidedBy},
            void_reason = ${reason}, reversal_movement_id = ${reversal.id}
        WHERE id = ${movementId} AND voided = false
        RETURNING *
      `);
      if (updated.rows.length !== 1) {
        throw Object.assign(new Error("El recibo fue anulado por otra operación"), { statusCode: 409 });
      }
      // Anular también lo que este recibo reflejó en Caja (real o
      // informativo) — mismo patrón "anulado in place" que ya usan las
      // ediciones de forma de pago, en vez de un contraasiento.
      await tx.execute(sql`
        UPDATE cash_movements
        SET anulado = true, motivo_anulacion = ${reason}, anulado_por = ${voidedBy}, anulado_at = NOW()
        WHERE source_type = 'recibo_cta_cte' AND source_id = ${movementId} AND anulado = false
      `);
      return {
        original: mapMovement(updated.rows[0]),
        reversal: mapMovement(reversal),
        releasedAllocations: allocations.length,
      };
    });
  }

  async getAccountSummary(area?: string | null): Promise<{
    companies: { id: string; name: string; balance: number; lastMovement: string | null; oldestUnpaidDate: string | null; daysOverdue: number | null }[];
    agencies: { id: string; name: string; balance: number; lastMovement: string | null; oldestUnpaidDate: string | null; daysOverdue: number | null }[];
    guests: { id: string; name: string; balance: number; lastMovement: string | null; oldestUnpaidDate: string | null; daysOverdue: number | null }[];
  }> {
    // Balance de empresas: usamos account_movements como fuente de verdad (igual que agencias),
    // porque el listado de movimientos muestra account_movements y el saldo debe coincidir.
    // La fórmula anterior (basada en reservations.company_id) divergía de los movimientos reales
    // en producción cuando los cargos se creaban sin company_id seteado en la reserva.
    const companiesRes = await db.execute(sql`
      SELECT c.id,
             COALESCE(NULLIF(c.nombre_fantasia, ''), c.razon_social) AS name,
             COALESCE(SUM(m.amount::numeric), 0)                     AS balance,
             MAX(m.date::text)                                        AS last_movement
      FROM companies c
      LEFT JOIN account_movements m ON m.entity_id = c.id AND m.entity_type = 'company' AND ${activeSalesRecord('account_movement', sql`m.id`)}
      GROUP BY c.id, c.nombre_fantasia, c.razon_social
      HAVING COALESCE(SUM(m.amount::numeric), 0) <> 0
      ORDER BY balance DESC
    `);

    const agenciesRes = await db.execute(sql`
      SELECT a.id,
             COALESCE(NULLIF(a.nombre_fantasia, ''), a.razon_social) AS name,
             COALESCE(SUM(m.amount::numeric), 0)                     AS balance,
             MAX(m.date::text)                                        AS last_movement
      FROM agencies a
      LEFT JOIN account_movements m ON m.entity_id = a.id AND m.entity_type = 'agency' AND ${activeSalesRecord('account_movement', sql`m.id`)}
      GROUP BY a.id, a.nombre_fantasia, a.razon_social
      HAVING COALESCE(SUM(m.amount::numeric), 0) <> 0
      ORDER BY balance DESC
    `);

    const guestsRes = await db.execute(sql`
      SELECT g.id,
             g.last_name || ' ' || g.first_name AS name,
             SUM(m.amount::numeric)              AS balance,
             MAX(m.date::text)                   AS last_movement
      FROM account_movements m
      JOIN guests g ON g.id = m.entity_id
      WHERE m.entity_type = 'guest' AND ${activeSalesRecord('account_movement', sql`m.id`)}
      GROUP BY g.id, g.last_name, g.first_name
      HAVING SUM(m.amount::numeric) <> 0
      ORDER BY balance DESC
    `);

    const today = getArgentinaToday();

    const withAging = async (rows: any[], entityType: AccountEntityType) => {
      return Promise.all(rows.map(async (r) => {
        const balance = parseFloat(r.balance);
        let oldestUnpaidDate: string | null = null;
        let daysOverdue: number | null = null;
        if (balance > 0.009) {
          const pending = await this.getPendingCharges(entityType, r.id);
          if (pending.length > 0) {
            oldestUnpaidDate = pending[0].date;
            daysOverdue = daysBetweenCalendarDates(oldestUnpaidDate, today);
          }
        }
        return { id: r.id, name: r.name, balance, lastMovement: r.last_movement, oldestUnpaidDate, daysOverdue };
      }));
    };

    if (!area) {
      const [companies, agencies, guests] = await Promise.all([
        withAging(companiesRes.rows as any[], "company"),
        withAging(agenciesRes.rows as any[], "agency"),
        withAging(guestsRes.rows as any[], "guest"),
      ]);
      return { companies, agencies, guests };
    }

    // Filtrado por área: el saldo de cada entidad pasa a ser la suma de sus
    // cargos pendientes (amount - asignado, ver account_movement_allocations)
    // que pertenecen a esa área — reusa getPendingCharges en vez de sumar
    // movimientos por separado, para no divergir del cálculo que ya se usa
    // al elegir qué comprobantes cubre un pago nuevo. Los pagos/ajustes no
    // están etiquetados por área (no hace falta: ya redujeron el cargo
    // específico que cubrieron vía account_movement_allocations).
    //
    // Candidatos: cualquier entidad con al menos un cargo de esa área, con
    // su nombre resuelto directo desde companies/agencies/guests — no desde
    // companiesRes/agenciesRes/guestsRes (esas ya vienen filtradas por saldo
    // NETO <> 0 más arriba, y una entidad puede tener saldo neto cero por
    // deuda de un área cancelada con crédito de otra, y aun así deber
    // realmente en el área que estamos filtrando).
    const areaCondition = area === "sin_clasificar" ? sql`m.area IS NULL` : sql`m.area = ${area}`;
    const candidatesFor = async (entityType: AccountEntityType) => {
      const table = entityType === "company" ? "companies" : entityType === "agency" ? "agencies" : "guests";
      const nameExpr = entityType === "guest"
        ? sql`e.last_name || ' ' || e.first_name`
        : sql`COALESCE(NULLIF(e.nombre_fantasia, ''), e.razon_social)`;
      const res = await db.execute(sql`
        SELECT DISTINCT e.id, ${nameExpr} AS name
        FROM account_movements m
        JOIN ${sql.raw(table)} e ON e.id = m.entity_id
        WHERE m.entity_type = ${entityType} AND ${activeSalesRecord('account_movement', sql`m.id`)} AND m.type = 'cargo' AND ${areaCondition}
      `);
      return res.rows as { id: string; name: string }[];
    };

    const matchesArea = (movementArea: string | null | undefined) =>
      area === "sin_clasificar" ? !movementArea : movementArea === area;

    const withAreaBalance = async (entityType: AccountEntityType) => {
      const candidates = await candidatesFor(entityType);
      const results = await Promise.all(candidates.map(async (r) => {
        const pending = (await this.getPendingCharges(entityType, r.id)).filter(p => matchesArea(p.area));
        if (pending.length === 0) return null;
        const balance = Math.round(pending.reduce((sum, p) => sum + p.saldoPendiente, 0) * 100) / 100;
        const oldestUnpaidDate = pending[0].date;
        const lastMovement = pending[pending.length - 1].date;
        return {
          id: r.id,
          name: r.name,
          balance,
          lastMovement,
          oldestUnpaidDate,
          daysOverdue: daysBetweenCalendarDates(oldestUnpaidDate, today),
        };
      }));
      return results.filter((r): r is NonNullable<typeof r> => r !== null && r.balance > 0.009);
    };

    const [companies, agencies, guests] = await Promise.all([
      withAreaBalance("company"),
      withAreaBalance("agency"),
      withAreaBalance("guest"),
    ]);

    return { companies, agencies, guests };
  }

  // ==================== MOTOR FINANCIERO — FOLIOS ====================

  private async generateFolioCodigo(entityType: FolioEntityType): Promise<string> {
    const prefixes: Record<FolioEntityType, string> = {
      reservation: "RS",
      restaurant_order: "OR",
      spa_account: "SP",
      group: "GR",
      event: "EV",
      company: "CO",
      agency: "AG",
    };
    const prefix = prefixes[entityType] ?? "FL";
    // entityType is a closed union (not user input), so it's safe to fold into
    // the sequence name. A DB sequence (see migrate.ts) makes this atomic under
    // concurrency — the previous COUNT(*)+1 scheme let two racing inserts compute
    // the same number (see folio-entity-unique.pg.test.ts).
    const seqName = `folio_seq_${entityType}`;
    const r = await db.execute(sql.raw(`SELECT nextval('${seqName}') AS seq`));
    const seq = Number((r.rows[0] as any)?.seq ?? 1).toString().padStart(6, "0");
    return `${prefix}-${seq}`;
  }

  async getOrCreateFolio(entityType: FolioEntityType, entityId: string): Promise<Folio> {
    if (entityType === "reservation") return withDatabaseTransaction(async () => {
      // Serialize lazy creation/PDF reads with cancellation of the same stay.
      const rows = await db.execute(sql`SELECT status FROM reservations WHERE id=${entityId} FOR UPDATE`);
      const cancelled = (rows.rows[0] as { status: string } | undefined)?.status === "cancelled";
      if (cancelled) await archiveCancelledReservationFolio(entityId, "Reserva cancelada");
      return this.getOrCreateFolioForState(entityType, entityId, cancelled);
    });
    return this.getOrCreateFolioForState(entityType, entityId, false);
  }

  private async getOrCreateFolioForState(entityType: FolioEntityType, entityId: string, cancelled: boolean): Promise<Folio> {
    const [existing] = await db.select().from(folios)
      .where(and(eq(folios.entityType, entityType), eq(folios.entityId, entityId)));
    if (existing) return existing;
    const codigo = await this.generateFolioCodigo(entityType);
    // Two near-simultaneous charges to the same entity (e.g. fire-and-forget
    // SPA/restaurant charges posted back to back) can both reach this point
    // having seen no existing folio. ON CONFLICT DO NOTHING plus a fallback
    // re-select (guarded by the folios_entity_type_entity_id_unique index —
    // see migrate.ts) makes the loser return the winner's row instead of
    // creating a second folio that splits the entity's balance in two. The
    // try/catch below is a second line of defense: if the insert instead trips
    // any other unique constraint (e.g. codigo, in the unlikely case the
    // per-type sequence was ever out of sync), that still means someone else
    // just won the race, so fall through to the same re-select rather than
    // letting the raw DB error escape.
    try {
      const [created] = await db.insert(folios).values({
        codigo,
        entityType,
        entityId,
        status: cancelled ? "closed" : "open",
        ...(cancelled ? { closedAt: new Date(), closedBy: "Reserva cancelada" } : {}),
        totalCharges: "0",
        totalPayments: "0",
        balance: "0",
      }).onConflictDoNothing({ target: [folios.entityType, folios.entityId] }).returning();
      if (created) return created;
    } catch (err: any) {
      if (err?.code !== "23505") throw err;
    }
    const [winner] = await db.select().from(folios)
      .where(and(eq(folios.entityType, entityType), eq(folios.entityId, entityId)));
    if (!winner) throw new Error(`No se pudo crear ni recuperar el folio para ${entityType}:${entityId}`);
    return winner;
  }

  async getFolioByEntity(entityType: FolioEntityType, entityId: string): Promise<Folio | null> {
    const [row] = await db.select().from(folios)
      .where(and(eq(folios.entityType, entityType), eq(folios.entityId, entityId)));
    return row ?? null;
  }

  async getFolioById(id: string): Promise<Folio | null> {
    const [row] = await db.select().from(folios).where(eq(folios.id, id));
    return row ?? null;
  }

  async getFolioWithMovements(folioId: string): Promise<FolioWithMovements | null> {
    const folio = await this.getFolioById(folioId);
    if (!folio) return null;
    const movements = await db.select().from(folioMovements)
      .where(eq(folioMovements.folioId, folioId))
      .orderBy(asc(folioMovements.createdAt));
    return { ...folio, movements };
  }

  async getFolioWithMovementsByEntity(entityType: FolioEntityType, entityId: string): Promise<FolioWithMovements | null> {
    const folio = await this.getFolioByEntity(entityType, entityId);
    if (!folio) return null;
    return this.getFolioWithMovements(folio.id);
  }

  async recalcFolioBalance(folioId: string): Promise<Folio> {
    const chargeTypes: FolioMovementType[] = ["charge", "transfer_in"];
    const paymentTypes: FolioMovementType[] = ["payment", "advance", "discount", "transfer_out", "void"];
    const [chargesRow] = await db.select({ total: sql<string>`COALESCE(SUM(amount::numeric), 0)` })
      .from(folioMovements).where(and(
        eq(folioMovements.folioId, folioId),
        inArray(folioMovements.type, chargeTypes),
      ));
    const [paymentsRow] = await db.select({ total: sql<string>`COALESCE(SUM(amount::numeric), 0)` })
      .from(folioMovements).where(and(
        eq(folioMovements.folioId, folioId),
        inArray(folioMovements.type, paymentTypes),
      ));
    const totalCharges = parseFloat(chargesRow?.total ?? "0");
    const totalPayments = parseFloat(paymentsRow?.total ?? "0");
    const balance = totalCharges - totalPayments;
    const [updated] = await db.update(folios).set({
      totalCharges: totalCharges.toFixed(2),
      totalPayments: totalPayments.toFixed(2),
      balance: balance.toFixed(2),
    }).where(eq(folios.id, folioId)).returning();
    return updated;
  }

  async recordRestaurantPartialPayment(
    orderId: string, paymentKey: string, amount: number, description: string,
    paymentMethod: string, registeredBy?: string, receiptType?: string,
  ): Promise<void> {
    const folio = await this.getOrCreateFolio("restaurant_order", orderId);
    await db.transaction(async (tx) => {
      // Serialize the paired ledger entries and their cached totals. Equal
      // amounts/methods on different installments must remain distinct.
      await tx.select().from(folios).where(eq(folios.id, folio.id)).for("update");
      const sourceId = `${orderId}:${paymentKey}`;
      const [existing] = await tx.select().from(folioMovements).where(and(
        eq(folioMovements.folioId, folio.id), eq(folioMovements.type, "charge"),
        eq(folioMovements.sourceType, "restaurant_partial"), eq(folioMovements.sourceId, sourceId),
      )).limit(1);
      if (existing) return;
      await tx.insert(folioMovements).values([
        { folioId: folio.id, type: "charge", amount: amount.toFixed(2), description,
          sourceType: "restaurant_partial", sourceId, registeredBy: registeredBy ?? null },
        { folioId: folio.id, type: "payment", amount: amount.toFixed(2), description: `Cobro — ${description}`,
          paymentMethod, sourceType: "restaurant_payment", sourceId: orderId,
          registeredBy: registeredBy ?? null, receiptType: receiptType ?? null },
      ]);
      const [totals] = await tx.select({
        charges: sql<string>`COALESCE(SUM(amount::numeric) FILTER (WHERE type IN ('charge', 'transfer_in')), 0)`,
        payments: sql<string>`COALESCE(SUM(amount::numeric) FILTER (WHERE type IN ('payment', 'advance', 'discount', 'transfer_out', 'void')), 0)`,
      }).from(folioMovements).where(eq(folioMovements.folioId, folio.id));
      const charges = Number(totals.charges), payments = Number(totals.payments);
      await tx.update(folios).set({ totalCharges: charges.toFixed(2), totalPayments: payments.toFixed(2),
        balance: (charges - payments).toFixed(2) }).where(eq(folios.id, folio.id));
    });
  }

  async addFolioCharge(
    entityType: FolioEntityType,
    entityId: string,
    amount: number,
    description: string,
    sourceType?: string,
    sourceId?: string,
    registeredBy?: string,
  ): Promise<FolioMovement> {
    const folio = await this.getOrCreateFolio(entityType, entityId);

    // Deduplication guard: prevent duplicate movements on payment retry.
    // Primary key: (folioId, type, sourceType, sourceId, description) when both
    // sourceType and sourceId are present — sourceId is typically the upstream
    // record's own id (charge.id, item.id, etc.), and description breaks ties
    // for the few cases where multiple distinct movements share an entity-level
    // sourceId (e.g. room/early/late charges all reference the reservation id).
    // Fallback (no sourceId): (folioId, type, description, amount).
    const dupCondition = (sourceType != null && sourceId != null)
      ? and(
          eq(folioMovements.folioId, folio.id),
          eq(folioMovements.type, "charge"),
          eq(folioMovements.sourceType, sourceType),
          eq(folioMovements.sourceId, sourceId),
          eq(folioMovements.description, description),
        )
      : and(
          eq(folioMovements.folioId, folio.id),
          eq(folioMovements.type, "charge"),
          eq(folioMovements.description, description),
          eq(folioMovements.amount, amount.toFixed(2)),
        );
    const [existing] = await db.select().from(folioMovements).where(dupCondition).limit(1);
    if (existing) {
      console.warn(`[Folio] Duplicate charge skipped — folioId=${folio.id} description="${description}" amount=${amount} sourceType=${sourceType ?? "N/A"} sourceId=${sourceId ?? "N/A"}`);
      return existing;
    }

    const [movement] = await db.insert(folioMovements).values({
      folioId: folio.id,
      type: "charge",
      amount: amount.toFixed(2),
      description,
      sourceType: sourceType ?? null,
      sourceId: sourceId ?? null,
      registeredBy: registeredBy ?? null,
    }).returning();
    await this.recalcFolioBalance(folio.id);
    return movement;
  }

  async addFolioPayment(
    entityType: FolioEntityType,
    entityId: string,
    amount: number,
    description: string,
    paymentMethod: string,
    sourceType?: string,
    sourceId?: string,
    cashMovementId?: string,
    registeredBy?: string,
    receiptType?: string,
  ): Promise<FolioMovement> {
    const folio = await this.getOrCreateFolio(entityType, entityId);

    // Deduplication guard: prevent duplicate movements on payment retry.
    // Primary key: (folioId, type, sourceType, sourceId, description) when both
    // sourceType and sourceId are present — sourceId is typically the upstream
    // record's own id (payment.id, etc.), and description breaks ties for the
    // few cases where multiple distinct payments share an entity-level sourceId
    // (e.g. multi-split restaurant payments all reference the same order id).
    // Fallback (no sourceId): (folioId, type, description, amount).
    const dupCondition = (sourceType != null && sourceId != null)
      ? and(
          eq(folioMovements.folioId, folio.id),
          eq(folioMovements.type, "payment"),
          eq(folioMovements.sourceType, sourceType),
          eq(folioMovements.sourceId, sourceId),
          eq(folioMovements.description, description),
        )
      : and(
          eq(folioMovements.folioId, folio.id),
          eq(folioMovements.type, "payment"),
          eq(folioMovements.description, description),
          eq(folioMovements.amount, amount.toFixed(2)),
        );
    const [existing] = await db.select().from(folioMovements).where(dupCondition).limit(1);
    if (existing) {
      console.warn(`[Folio] Duplicate payment skipped — folioId=${folio.id} description="${description}" amount=${amount} sourceType=${sourceType ?? "N/A"} sourceId=${sourceId ?? "N/A"}`);
      return existing;
    }

    const [movement] = await db.insert(folioMovements).values({
      folioId: folio.id,
      type: "payment",
      amount: amount.toFixed(2),
      description,
      paymentMethod,
      sourceType: sourceType ?? null,
      sourceId: sourceId ?? null,
      cashMovementId: cashMovementId ?? null,
      registeredBy: registeredBy ?? null,
      receiptType: receiptType ?? null,
    }).returning();
    await this.recalcFolioBalance(folio.id);
    return movement;
  }

  async addFolioAdjustment(
    folioId: string,
    type: FolioMovementType,
    amount: number,
    description: string,
    registeredBy?: string,
    voidedMovementId?: string,
    voidReason?: string,
  ): Promise<FolioMovement> {
    // Deduplication guard: if this adjustment reverses a specific movement
    // (voidedMovementId is set), use that as the unique key so an NC retry
    // can't insert a second reversal for the same voided movement.
    // Fallback (no voidedMovementId): match on (folioId, type, description, amount).
    const dupCondition = voidedMovementId != null
      ? and(
          eq(folioMovements.folioId, folioId),
          eq(folioMovements.type, type),
          eq(folioMovements.voidedMovementId, voidedMovementId),
        )
      : and(
          eq(folioMovements.folioId, folioId),
          eq(folioMovements.type, type),
          eq(folioMovements.description, description),
          eq(folioMovements.amount, amount.toFixed(2)),
        );
    const [existing] = await db.select().from(folioMovements).where(dupCondition).limit(1);
    if (existing) {
      console.warn(`[Folio] Duplicate adjustment skipped — folioId=${folioId} type=${type} description="${description}" amount=${amount} voidedMovementId=${voidedMovementId ?? "N/A"}`);
      return existing;
    }

    const [movement] = await db.insert(folioMovements).values({
      folioId,
      type,
      amount: amount.toFixed(2),
      description,
      registeredBy: registeredBy ?? null,
      voidedMovementId: voidedMovementId ?? null,
      voidReason: voidReason ?? null,
    }).returning();
    await this.recalcFolioBalance(folioId);
    return movement;
  }

  // Remove folio_movements created from a since-deleted source record (e.g. a
  // charge line item removed before invoicing). Unlike addFolioAdjustment/void,
  // this is a hard delete: the source itself no longer exists, so there is
  // nothing to keep an audit trail of — leaving the movement in place is what
  // causes deleted items to keep appearing (and summing) in folio exports.
  async deleteFolioMovementsBySource(sourceType: string, sourceId: string): Promise<void> {
    const toDelete = await db.select().from(folioMovements).where(and(
      eq(folioMovements.sourceType, sourceType),
      eq(folioMovements.sourceId, sourceId),
    ));
    if (toDelete.length === 0) return;
    const folioIds = Array.from(new Set(toDelete.map(m => m.folioId)));
    await db.delete(folioMovements).where(and(
      eq(folioMovements.sourceType, sourceType),
      eq(folioMovements.sourceId, sourceId),
    ));
    for (const folioId of folioIds) {
      await this.recalcFolioBalance(folioId);
    }
  }

  // Keep a folio_movement's amount/description in sync when its source record
  // (e.g. a charge line item) is edited after being posted to the folio.
  async updateFolioMovementBySource(
    sourceType: string,
    sourceId: string,
    updates: { amount?: number; description?: string },
  ): Promise<void> {
    const [existing] = await db.select().from(folioMovements).where(and(
      eq(folioMovements.sourceType, sourceType),
      eq(folioMovements.sourceId, sourceId),
    )).limit(1);
    if (!existing) return;
    const set: Record<string, unknown> = {};
    if (updates.amount !== undefined) set.amount = updates.amount.toFixed(2);
    if (updates.description !== undefined) set.description = updates.description;
    if (Object.keys(set).length === 0) return;
    await db.update(folioMovements).set(set).where(eq(folioMovements.id, existing.id));
    await this.recalcFolioBalance(existing.folioId);
  }

  async closeFolio(folioId: string, closedBy: string): Promise<Folio> {
    const updated = await this.recalcFolioBalance(folioId);
    const [closed] = await db.update(folios).set({
      status: "closed",
      closedAt: new Date(),
      closedBy,
    }).where(eq(folios.id, folioId)).returning();
    return closed;
  }

  async listFolios(entityType?: FolioEntityType, status?: FolioStatus): Promise<Folio[]> {
    const conditions: any[] = [];
    if (entityType) conditions.push(eq(folios.entityType, entityType));
    if (status) conditions.push(eq(folios.status, status));
    return db.select().from(folios)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(folios.openedAt));
  }

  // ── Gift Vouchers ───────────────────────────────────────────────────────────

  async getGiftVouchers(filters?: { status?: string; area?: string; search?: string }): Promise<GiftVoucher[]> {
    const conditions: any[] = [];
    if (filters?.status && filters.status !== "all") {
      conditions.push(eq(giftVouchers.status, filters.status as any));
    }
    if (filters?.area && filters.area !== "all") {
      conditions.push(eq(giftVouchers.area, filters.area as any));
    }
    if (filters?.search) {
      const term = `%${filters.search}%`;
      conditions.push(
        or(
          ilike(giftVouchers.voucherCode, term),
          ilike(giftVouchers.buyerName, term),
          ilike(giftVouchers.beneficiaryName, term),
          ilike(giftVouchers.description, term),
        )
      );
    }
    return db.select().from(giftVouchers)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(giftVouchers.issuedAt));
  }

  async getGiftVoucher(id: string): Promise<GiftVoucher | undefined> {
    const [v] = await db.select().from(giftVouchers).where(eq(giftVouchers.id, id));
    return v;
  }

  async getGiftVoucherByCode(code: string): Promise<GiftVoucher | undefined> {
    const [v] = await db.select().from(giftVouchers).where(eq(giftVouchers.voucherCode, code));
    return v;
  }

  async createGiftVoucher(data: InsertGiftVoucher): Promise<GiftVoucher> {
    const voucher: typeof giftVouchers.$inferInsert = {
      ...data,
      area: parseGiftVoucherArea(data.area),
      status: data.status === undefined ? undefined : parseGiftVoucherStatus(data.status),
      valueType: data.valueType === undefined ? undefined : parseGiftVoucherValueType(data.valueType),
    };
    return db.transaction(async (tx) => {
      const [v] = await tx.insert(giftVouchers).values(voucher).returning();
      await tx.insert(giftVoucherEvents).values({
        voucherId: v.id,
        eventType: v.saleInvoiceId ? "facturado" : "emitido",
        toStatus: v.status,
        performedBy: v.createdBy ?? null,
      });
      return v;
    });
  }

  // Campos que reflejan un hecho ya consumado de la venta (importe, comprador,
  // medio de pago, comprobante) — nunca editables desde el PATCH, se corrigen
  // con una operación real (cancelar + emitir de nuevo), no pisando el dato.
  private static readonly GIFT_VOUCHER_IMMUTABLE_FIELDS = [
    "valueAmount", "valueType", "buyerName", "buyerPhone", "buyerEmail",
    "pricePaid", "paymentMethod", "saleInvoiceId", "area",
  ] as const;

  async updateGiftVoucher(id: string, data: Partial<InsertGiftVoucher>, performedBy?: string): Promise<GiftVoucher | undefined> {
    return db.transaction(async (tx) => {
      const [existing] = await tx.select().from(giftVouchers).where(eq(giftVouchers.id, id)).for("update");
      if (!existing) return undefined;

      const attemptedImmutable = DatabaseStorage.GIFT_VOUCHER_IMMUTABLE_FIELDS.filter(
        (field) => Object.prototype.hasOwnProperty.call(data, field),
      );
      if (attemptedImmutable.length > 0) {
        throw new Error(
          `Los campos ${attemptedImmutable.join(", ")} no se pueden modificar una vez emitido el voucher.`,
        );
      }
      const editableWhileActiveOnly = ["beneficiaryName", "description", "expiresAt"] as const;
      if (!["activo", "activo_facturado"].includes(existing.status)) {
        const blocked = editableWhileActiveOnly.filter((field) => Object.prototype.hasOwnProperty.call(data, field));
        if (blocked.length > 0) {
          throw new Error(`No se puede editar ${blocked.join(", ")} — el voucher ya está en estado "${existing.status}".`);
        }
      }

      const { area, status, valueType, ...rest } = data;
      const diffFields = (Object.keys(rest) as (keyof typeof rest)[])
        .filter(field => rest[field] !== undefined && String((existing as any)[field] ?? "") !== String(rest[field] ?? ""));
      // Opening the editor and saving unchanged is a successful no-op. Do not
      // issue an empty UPDATE or insert an empty audit-events batch.
      if (diffFields.length === 0) return existing;
      const voucher = Object.fromEntries(diffFields.map(field => [field, rest[field]]));
      const [v] = await tx.update(giftVouchers).set(voucher).where(eq(giftVouchers.id, id)).returning();
      await tx.insert(giftVoucherEvents).values(diffFields.map(field => ({
        voucherId: id,
        eventType: "editado" as const,
        fieldChanged: String(field),
        oldValue: (existing as any)[field] == null ? null : String((existing as any)[field]),
        newValue: (rest as any)[field] == null ? null : String(rest[field]),
        performedBy: performedBy ?? null,
      })));
      return v;
    });
  }

  async applyGiftVoucher(
    voucherId: string,
    targetType: GiftVoucherApplicationTargetType,
    targetId: string,
    requestedAmount: number,
    performedBy: string,
  ): Promise<{ application: GiftVoucherApplication; voucher: GiftVoucher }> {
    return db.transaction(async (tx) => {
      const [voucher] = await tx.select().from(giftVouchers).where(eq(giftVouchers.id, voucherId)).for("update");
      if (!voucher) throw new Error("Voucher no encontrado");
      if (!["activo", "activo_facturado"].includes(voucher.status)) {
        throw new Error(`El voucher no está disponible para aplicar (estado: ${voucher.status})`);
      }
      if (voucher.expiresAt && voucher.expiresAt < getArgentinaToday()) {
        throw new Error("El voucher está vencido");
      }
      const [existingActive] = await tx.select({ id: giftVoucherApplications.id })
        .from(giftVoucherApplications)
        .where(and(eq(giftVoucherApplications.voucherId, voucherId), ne(giftVoucherApplications.status, "liberado")))
        .for("update");
      if (existingActive) {
        throw new Error("El voucher ya está aplicado a otra operación");
      }

      const faceValue = parseFloat(voucher.valueAmount || "0");
      const amount = Math.max(0, Math.min(requestedAmount, faceValue)).toFixed(2);

      const [application] = await tx.insert(giftVoucherApplications).values({
        voucherId, targetType, targetId, amount, status: "reservado", createdBy: performedBy,
      }).returning();

      const [updatedVoucher] = await tx.update(giftVouchers)
        .set({ status: "reservado" })
        .where(eq(giftVouchers.id, voucherId))
        .returning();

      await tx.insert(giftVoucherEvents).values({
        voucherId, eventType: "reservado", fromStatus: voucher.status, toStatus: "reservado",
        reason: `Aplicado a ${targetType === "reservation" ? "reserva" : "pedido"} ${targetId}`,
        performedBy,
      });

      return { application, voucher: updatedVoucher };
    });
  }

  async releaseGiftVoucherApplication(applicationId: string, performedBy: string, reason?: string): Promise<GiftVoucherApplication | undefined> {
    return db.transaction(async (tx) => {
      const [application] = await tx.select().from(giftVoucherApplications).where(eq(giftVoucherApplications.id, applicationId)).for("update");
      if (!application) return undefined;
      if (application.status !== "reservado") {
        throw new Error(`No se puede liberar una aplicación en estado "${application.status}"`);
      }
      const [updated] = await tx.update(giftVoucherApplications)
        .set({ status: "liberado", releasedAt: new Date(), releasedBy: performedBy, releaseReason: reason ?? null })
        .where(eq(giftVoucherApplications.id, applicationId))
        .returning();

      const [voucher] = await tx.select().from(giftVouchers).where(eq(giftVouchers.id, application.voucherId)).for("update");
      if (voucher && voucher.status === "reservado") {
        const restoredStatus: GiftVoucher["status"] = voucher.saleInvoiceId ? "activo_facturado" : "activo";
        await tx.update(giftVouchers).set({ status: restoredStatus }).where(eq(giftVouchers.id, voucher.id));
        await tx.insert(giftVoucherEvents).values({
          voucherId: voucher.id, eventType: "liberado", fromStatus: "reservado", toStatus: restoredStatus,
          reason: reason ?? "Se liberó la aplicación", performedBy,
        });
      }
      return updated;
    });
  }

  async consumeGiftVoucherApplication(applicationId: string, performedBy: string): Promise<GiftVoucherApplication | undefined> {
    return db.transaction(async (tx) => {
      const [application] = await tx.select().from(giftVoucherApplications).where(eq(giftVoucherApplications.id, applicationId)).for("update");
      if (!application) return undefined;
      if (application.status !== "reservado") {
        throw new Error(`No se puede consumir una aplicación en estado "${application.status}"`);
      }
      const [updated] = await tx.update(giftVoucherApplications)
        .set({ status: "utilizado", consumedAt: new Date() })
        .where(eq(giftVoucherApplications.id, applicationId))
        .returning();

      await tx.update(giftVouchers).set({ status: "utilizado", usedAt: new Date(), usedBy: performedBy })
        .where(eq(giftVouchers.id, application.voucherId));
      await tx.insert(giftVoucherEvents).values({
        voucherId: application.voucherId, eventType: "utilizado", fromStatus: "reservado", toStatus: "utilizado",
        performedBy,
      });
      return updated;
    });
  }

  // Una misma reserva/pedido/cuenta puede tener más de un voucher aplicado
  // (ej. dos vouchers distintos contra la misma cuenta de SPA) — nunca
  // asumir que hay una sola aplicación viva por destino.
  async getGiftVoucherApplicationsForTarget(targetType: GiftVoucherApplicationTargetType, targetId: string): Promise<GiftVoucherApplication[]> {
    return db.select().from(giftVoucherApplications)
      .where(and(
        eq(giftVoucherApplications.targetType, targetType),
        eq(giftVoucherApplications.targetId, targetId),
        eq(giftVoucherApplications.status, "reservado"),
      ));
  }

  async getGiftVoucherApplications(voucherId: string): Promise<GiftVoucherApplication[]> {
    return db.select().from(giftVoucherApplications)
      .where(eq(giftVoucherApplications.voucherId, voucherId))
      .orderBy(desc(giftVoucherApplications.createdAt));
  }

  async getGiftVoucherEvents(voucherId: string): Promise<GiftVoucherEvent[]> {
    return db.select().from(giftVoucherEvents)
      .where(eq(giftVoucherEvents.voucherId, voucherId))
      .orderBy(desc(giftVoucherEvents.performedAt));
  }

  async getAvailableGiftVouchers(area: GiftVoucher["area"]): Promise<GiftVoucher[]> {
    const today = getArgentinaToday();
    return db.select().from(giftVouchers)
      .where(and(
        eq(giftVouchers.area, area),
        inArray(giftVouchers.status, ["activo", "activo_facturado"]),
        or(isNull(giftVouchers.expiresAt), gte(giftVouchers.expiresAt, today)),
      ))
      .orderBy(desc(giftVouchers.issuedAt));
  }

  // Para áreas sin circuito automatizado todavía (SPA, otro): cierra el
  // voucher directamente, sin pasar por la tabla de aplicaciones porque no
  // hay una operación real del sistema a la que vincularlo.
  async markGiftVoucherUsedManually(id: string, performedBy: string, usedNotes?: string): Promise<GiftVoucher | undefined> {
    return db.transaction(async (tx) => {
      const [voucher] = await tx.select().from(giftVouchers).where(eq(giftVouchers.id, id)).for("update");
      if (!voucher) return undefined;
      if (!["activo", "activo_facturado"].includes(voucher.status)) {
        throw new Error(`No se puede marcar como utilizado un voucher en estado "${voucher.status}"`);
      }
      const [updated] = await tx.update(giftVouchers).set({
        status: "utilizado", usedAt: new Date(), usedBy: performedBy, usedNotes: usedNotes ?? null,
      }).where(eq(giftVouchers.id, id)).returning();
      await tx.insert(giftVoucherEvents).values({
        voucherId: id, eventType: "utilizado", fromStatus: voucher.status, toStatus: "utilizado",
        reason: usedNotes ?? null, performedBy,
      });
      return updated;
    });
  }

  async cancelGiftVoucher(id: string, performedBy: string, reason: string): Promise<GiftVoucher | undefined> {
    return db.transaction(async (tx) => {
      const [voucher] = await tx.select().from(giftVouchers).where(eq(giftVouchers.id, id)).for("update");
      if (!voucher) return undefined;
      if (voucher.status === "utilizado") {
        throw new Error("No se puede cancelar un voucher ya utilizado");
      }
      if (voucher.status === "cancelado") {
        return voucher;
      }
      const [existingActive] = await tx.select({ id: giftVoucherApplications.id })
        .from(giftVoucherApplications)
        .where(and(eq(giftVoucherApplications.voucherId, id), eq(giftVoucherApplications.status, "reservado")))
        .for("update");
      if (existingActive) {
        throw new Error("El voucher tiene una aplicación reservada activa; liberala antes de cancelar");
      }
      const [updated] = await tx.update(giftVouchers).set({
        status: "cancelado", cancelledAt: new Date(), cancelledBy: performedBy, cancelReason: reason,
      }).where(eq(giftVouchers.id, id)).returning();
      await tx.insert(giftVoucherEvents).values({
        voucherId: id, eventType: "cancelado", fromStatus: voucher.status, toStatus: "cancelado", reason, performedBy,
      });
      return updated;
    });
  }

  async generateVoucherCode(): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `VCHR-${year}-`;
    // Use MAX of the numeric suffix so gaps from deletions don't cause duplicate-key errors.
    const result = await db.execute(
      sql`SELECT COALESCE(MAX(CAST(RIGHT(voucher_code, 4) AS INTEGER)), 0)::text AS max_seq
          FROM gift_vouchers WHERE voucher_code LIKE ${prefix + '%'}`
    );
    const lastSeq = parseInt((result.rows[0] as any).max_seq ?? "0", 10);
    return `${prefix}${String(lastSeq + 1).padStart(4, "0")}`;
  }

  // ── Toma de Inventario ────────────────────────────────────────────────────────

  async getInventoryCounts(): Promise<any[]> {
    const rows = await db.execute(sql`
      SELECT
        ic.*, w.name AS warehouse_name,
        COUNT(ici.id)::int                                                                   AS total_items,
        COUNT(CASE WHEN ici.actual_stock IS NOT NULL THEN 1 END)::int                        AS counted_items,
        COUNT(CASE WHEN ici.actual_stock IS NOT NULL
                    AND ABS(ici.actual_stock::numeric - ici.expected_stock::numeric) > 0.001
                   THEN 1 END)::int                                                          AS items_with_diff
      FROM inventory_counts ic
      LEFT JOIN inventory_count_items ici ON ic.id = ici.count_id
      LEFT JOIN inventory_warehouses w ON w.id=ic.warehouse_id
      GROUP BY ic.id, w.name
      ORDER BY ic.created_at DESC
    `);
    return rows.rows;
  }

  async createInventoryCount(data: { date: string; warehouseId: string; area?: string; notes?: string; createdBy?: string }): Promise<any> {
    if (!data.warehouseId || !/^\d{4}-\d{2}-\d{2}$/.test(data.date || "")) throw Object.assign(new Error("Elegí la fecha y el depósito de la toma"),{statusCode:400});
    return withDatabaseTransaction(async () => {
      // Same lock order as transfers: all items first, then the warehouse.
      const candidates = await db.execute(sql`SELECT i.id FROM inventory_items i LEFT JOIN item_categories c ON c.id=i.category_id
        WHERE i.is_active='true' AND COALESCE(i.item_kind,'venta_directa')<>'plato'
        AND (${data.area || null}::text IS NULL OR c.area=${data.area || null})
        AND (EXISTS(SELECT 1 FROM warehouse_stock s WHERE s.item_id=i.id AND s.warehouse_id=${data.warehouseId})
          OR EXISTS(SELECT 1 FROM inventory_location_policies p WHERE p.item_id=i.id AND p.warehouse_id=${data.warehouseId} AND p.is_expected)) ORDER BY i.id`);
      for(const row of candidates.rows) await db.execute(sql`SELECT id FROM inventory_items WHERE id=${row.id} FOR UPDATE`);
      await requireActiveInventoryReferences(db,null,data.warehouseId);
      if(!candidates.rows.length)throw Object.assign(new Error("No hay artículos físicos con ubicación o configurados en este depósito. Registrá sus ubicaciones antes de iniciar la toma."),{statusCode:400});
      const count=(await db.execute(sql`INSERT INTO inventory_counts(date,warehouse_id,area,notes,created_by,created_at)
        VALUES(${data.date},${data.warehouseId},${data.area || null},${data.notes || null},${data.createdBy || null},clock_timestamp()) RETURNING *`)).rows[0] as any;
      for(const row of candidates.rows) {
        await db.execute(sql`INSERT INTO inventory_count_items(count_id,item_id,item_name,unit,expected_stock,snapshot_movement_count)
          SELECT ${count.id},i.id,i.name,i.unit,COALESCE(s.current_stock,0),
            (SELECT count(*) FROM stock_movements m WHERE m.item_id=i.id AND (m.warehouse_id=${data.warehouseId} OR m.to_warehouse_id=${data.warehouseId}))
          FROM inventory_items i LEFT JOIN warehouse_stock s ON s.item_id=i.id AND s.warehouse_id=${data.warehouseId}
          WHERE i.id=${row.id} AND i.is_active='true' AND COALESCE(i.item_kind,'venta_directa')<>'plato'`);
      }
      return count;
    });
  }

  async getInventoryCountWithItems(id: string): Promise<any | null> {
    const countResult = await db.execute(sql`SELECT c.*, w.name AS warehouse_name FROM inventory_counts c LEFT JOIN inventory_warehouses w ON w.id=c.warehouse_id WHERE c.id = ${id}`);
    if (!countResult.rows.length) return null;
    const count = countResult.rows[0] as any;

    const itemsResult = await db.execute(sql`
      SELECT ici.*, ii.sku, ii.cost_price::numeric AS cost_price
      FROM inventory_count_items ici
      LEFT JOIN inventory_items ii ON ici.item_id = ii.id
      WHERE ici.count_id = ${id}
      ORDER BY ici.item_name ASC
    `);
    return { ...count, items: itemsResult.rows };
  }

  async updateInventoryCountItem(countId: string, itemId: string, actualStock: number | null, notes?: string): Promise<void> {
    if(actualStock !== null)stockUnits(actualStock);
    await withDatabaseTransaction(async()=>{
      const result=await db.execute(sql`SELECT status,warehouse_id FROM inventory_counts WHERE id=${countId} FOR UPDATE`);
      if(!result.rows[0])throw Object.assign(new Error("Toma no encontrada"),{statusCode:404});
      if(!result.rows[0].warehouse_id)throw Object.assign(new Error("Esta toma anterior es de consulta. Creá una nueva toma por depósito."),{statusCode:409});
      if(result.rows[0].status !== 'borrador')throw Object.assign(new Error("Una toma cerrada no se puede editar"),{statusCode:409});
      const updated=await db.execute(sql`UPDATE inventory_count_items SET actual_stock=${actualStock},notes=${notes ?? null} WHERE count_id=${countId} AND item_id=${itemId} RETURNING id`);
      if(!updated.rows.length)throw Object.assign(new Error("El artículo no pertenece a esta toma"),{statusCode:404});
    });
  }

  async cancelInventoryCount(id:string, actor:string, reason:string):Promise<void> {
    if(!reason?.trim())throw Object.assign(new Error("Indicá el motivo de la anulación"),{statusCode:400});
    await withDatabaseTransaction(async()=>{
      const before=(await db.execute(sql`SELECT * FROM inventory_counts WHERE id=${id} FOR UPDATE`)).rows[0];
      if(!before)throw Object.assign(new Error("Toma no encontrada"),{statusCode:404});
      if(before.status!=='borrador')throw Object.assign(new Error("Solo se pueden anular tomas en borrador"),{statusCode:409});
      await db.execute(sql`UPDATE inventory_counts SET status='anulado',closed_at=now(),closed_by=${actor} WHERE id=${id}`);
      await db.execute(sql`INSERT INTO audit_logs(user_id,action,module,entity_type,entity_id,description,details,timestamp) VALUES(${actor},'update','inventory','inventory_count',${id},${reason.trim()},${JSON.stringify({before,status:'anulado',reason:reason.trim()})},now())`);
    });
  }

  async closeInventoryCount(id: string, closedBy: string): Promise<{ adjustments: number; alreadyClosed?: boolean }> {
    return withDatabaseTransaction(async()=>{
      const counts=await db.execute(sql`SELECT * FROM inventory_counts WHERE id=${id} FOR UPDATE`);
      const count:any=counts.rows[0];
      if(!count)throw Object.assign(new Error("Toma no encontrada"),{statusCode:404});
      if(count.status === 'cerrado')return {adjustments:0,alreadyClosed:true};
      if(!count.warehouse_id)throw Object.assign(new Error("Esta toma anterior no tiene depósito. Creá una nueva toma por depósito; el historial se conserva."),{statusCode:409});
      if(count.status !== 'borrador')throw Object.assign(new Error("La toma no está en borrador"),{statusCode:409});
      const rows = await db.execute(sql`SELECT * FROM inventory_count_items WHERE count_id=${id} AND actual_stock IS NOT NULL ORDER BY item_id FOR UPDATE`);
      if(!rows.rows.length)throw Object.assign(new Error("Registrá al menos un artículo contado antes de cerrar"),{statusCode:400});
      for(const item of rows.rows as any[]) await db.execute(sql`SELECT id FROM inventory_items WHERE id=${item.item_id} FOR UPDATE`);
      await requireActiveInventoryReferences(db,null,count.warehouse_id);
      let adjustments=0;
      for(const item of rows.rows as any[]){
        const currentRows=await db.execute(sql`SELECT current_stock,unit,is_active FROM inventory_items WHERE id=${item.item_id}`);
        const inventory=currentRows.rows[0];
        if(!inventory || inventory.is_active!=='true' || inventory.unit!==item.unit)throw Object.assign(new Error("Un artículo de la toma cambió de unidad o está inactivo. Iniciá una nueva toma."),{statusCode:409});
        const stock=(await db.execute(sql`SELECT current_stock FROM warehouse_stock WHERE item_id=${item.item_id} AND warehouse_id=${count.warehouse_id} FOR UPDATE`)).rows[0];
        const movements=(await db.execute(sql`SELECT count(*) AS total FROM stock_movements WHERE item_id=${item.item_id} AND (warehouse_id=${count.warehouse_id} OR to_warehouse_id=${count.warehouse_id})`)).rows[0];
        const current=stockUnits(stock?.current_stock ?? 0),expected=stockUnits(item.expected_stock),actual=stockUnits(item.actual_stock);
        if(item.snapshot_movement_count===null || Number(movements.total)!==Number(item.snapshot_movement_count) || current !== expected)throw Object.assign(new Error("El stock cambió durante el conteo en este depósito. Iniciá una nueva toma con el saldo actualizado."),{statusCode:409});
        const diff=actual-expected;
        if(!diff)continue;
        const global=stockUnits(inventory.current_stock ?? 0)+diff;
        if(global<0)throw Object.assign(new Error("El saldo global no permite este ajuste. Revisá las existencias antes de cerrar."),{statusCode:409});
        await db.execute(sql`INSERT INTO stock_movements(item_id,warehouse_id,movement_type,quantity,previous_stock,new_stock,notes,created_at,created_by,source_type,source_id)
          VALUES(${item.item_id},${count.warehouse_id},'ajuste',${(Math.abs(diff)/1000).toFixed(3)},${(current/1000).toFixed(3)},${(actual/1000).toFixed(3)},${'Ajuste por toma de inventario '+id},now(),${closedBy},'inventory_count',${id})`);
        await db.execute(sql`INSERT INTO warehouse_stock(warehouse_id,item_id,current_stock,updated_at) VALUES(${count.warehouse_id},${item.item_id},${(actual/1000).toFixed(3)},now())
          ON CONFLICT(warehouse_id,item_id) DO UPDATE SET current_stock=EXCLUDED.current_stock,updated_at=now()`);
        await db.execute(sql`UPDATE inventory_items SET current_stock=${(global/1000).toFixed(3)} WHERE id=${item.item_id}`);
        adjustments++;
      }
      await db.execute(sql`UPDATE inventory_counts SET status='cerrado',closed_at=now(),closed_by=${closedBy} WHERE id=${id}`);
      await db.execute(sql`INSERT INTO audit_logs(user_id,user_name,action,module,entity_type,entity_id,description,details,timestamp)
        VALUES(${closedBy},${closedBy},'update','inventory','inventory_count',${id},'Cierre de toma de inventario',${JSON.stringify({adjustments,countedItems:rows.rows.length,warehouseId:count.warehouse_id})},now())`);
      return {adjustments};
    });
  }

}

export const storage = new DatabaseStorage();
