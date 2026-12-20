import type { WebCheckinStaySnapshot } from "./webCheckin";
import type { PackageOccupancyPrices } from "./packagePricing";
import { DEFAULT_CONFIRMATION_BODY } from "./confirmationEmail";
import type {InventoryAreaKey} from "./inventoryAreas";
import type { GuestStayProfile, StaySelection } from "./guestStayProfile";
import type { LostFoundShippingDetails } from "./lostFoundDelivery";
import { sql } from "drizzle-orm";
import { pgTable, pgSequence, text, varchar, integer, bigint, date, timestamp, decimal, boolean, serial, numeric, jsonb, uniqueIndex, primaryKey, index, check, unique } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

// Room Types
export const roomTypes = pgTable("room_types", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  code: text("code").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  baseOccupancy: integer("base_occupancy").notNull().default(2),
  maxOccupancy: integer("max_occupancy").notNull().default(4),
  // Public booking engine fields
  publicDescription: text("public_description"),
  amenities: text("amenities").array(),
  photos: text("photos").array(),
  sortOrder: integer("sort_order").default(0),
  showInBooking: boolean("show_in_booking").default(true),
});

export const insertRoomTypeSchema = createInsertSchema(roomTypes).omit({ id: true });
export type InsertRoomType = z.infer<typeof insertRoomTypeSchema>;
export type RoomType = typeof roomTypes.$inferSelect;

export type RoomTypeReferenceSource =
  | "rooms"
  | "rate_plans"
  | "reservations"
  | "reservation_history"
  | "group_room_blocks"
  | "packages"
  | "package_room_prices";

export type RoomTypeReference = {
  source: RoomTypeReferenceSource;
  count: number;
};

export type RoomTypeReferencePreviewRecord = {
  id: string;
  label: string;
};

export type RoomTypeReferencePreview = {
  roomTypeId: string;
  source: RoomTypeReferenceSource;
  records: RoomTypeReferencePreviewRecord[];
  total: number;
  limit: number;
  hasMore: boolean;
};

export type RoomTypeReferenceExportPage = {
  records: RoomTypeReferencePreviewRecord[];
  hasMore: boolean;
};

export type OrphanedRoomTypeReference = {
  roomTypeId: string;
  references: RoomTypeReference[];
};

export type RoomTypeReassignmentResult = {
  fromRoomTypeId: string;
  toRoomTypeId: string;
  updated: RoomTypeReference[];
};

// Rate Plans (Planes Tarifarios)
export const ratePlans = pgTable("rate_plans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  roomTypeId: varchar("room_type_id").notNull(),
  baseRate: decimal("base_rate", { precision: 10, scale: 2 }).notNull(),
  rate1pax: decimal("rate_1pax", { precision: 10, scale: 2 }),
  rate2pax: decimal("rate_2pax", { precision: 10, scale: 2 }),
  rate3pax: decimal("rate_3pax", { precision: 10, scale: 2 }),
  rate4pax: decimal("rate_4pax", { precision: 10, scale: 2 }),
  currency: text("currency").notNull().default("ARS"),
  refundable: text("refundable").notNull().default("true"),
  cancellationPolicy: text("cancellation_policy"),
  validFrom: date("valid_from"),
  validTo: date("valid_to"),
});

export const insertRatePlanSchema = createInsertSchema(ratePlans).omit({ id: true });
export type InsertRatePlan = z.infer<typeof insertRatePlanSchema>;
export type RatePlan = typeof ratePlans.$inferSelect;

// Rooms
export type RoomStatus = "available" | "occupied" | "dirty" | "cleaning" | "maintenance" | "oos" | "inspected" | "limpia_ocupada" | "no_molestar";
export type RoomFeature = "accessible" | "balcony" | "separable_bed" | "sofa_bed" | "shower_only" | "extra_bed" | "twin_config" | "living_room";
// Codes come from the editable bed_types catalog; legacy codes remain valid saved identities.
export type BedConfig = string;

export const rooms = pgTable("rooms", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  roomNumber: text("room_number").notNull().unique(),
  roomTypeId: varchar("room_type_id").notNull(),
  floor: integer("floor").notNull().default(1),
  status: text("status").$type<RoomStatus>().notNull().default("available"),
  bedConfig: text("bed_config"),
  housekeepingServiceDate: text("housekeeping_service_date"),
  bedConfigRevision: integer("bed_config_revision").notNull().default(0),
  allowedBedConfigs: text("allowed_bed_configs").array().$type<BedConfig[]>(),
  features: text("features").array(),
  maxOccupancy: integer("max_occupancy").default(2),
  notes: text("notes"),
  isVirtual: boolean("is_virtual").default(false),
  isActive: boolean("is_active").notNull().default(true),
});

export const insertRoomSchema = createInsertSchema(rooms).omit({ id: true });
export type InsertRoom = z.infer<typeof insertRoomSchema>;
export type Room = typeof rooms.$inferSelect;

// Companies (Empresas)
export type IvaCondition = "responsable_inscripto" | "monotributo" | "exento" | "consumidor_final" | "no_responsable";

export const companies = pgTable("companies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  razonSocial: text("razon_social").notNull(),
  nombreFantasia: text("nombre_fantasia"),
  direccion: text("direccion"),
  pais: text("pais").default("Argentina"),
  codigoPostal: text("codigo_postal"),
  localidad: text("localidad"),
  provincia: text("provincia"),
  telefono: text("telefono"),
  email: text("email"),
  cuilCuit: text("cuil_cuit").notNull(),
  numeroFiscal: text("numero_fiscal"),
  condicionIva: text("condicion_iva").$type<IvaCondition>().default("responsable_inscripto"),
  inscripcionNacional: text("inscripcion_nacional"),
  inscripcionProvincial: text("inscripcion_provincial"),
  contactName: text("contact_name"),
  contactEmail: text("contact_email"),
  contactPhone: text("contact_phone"),
  creditLimit: decimal("credit_limit", { precision: 12, scale: 2 }).default("0"),
  paymentTermDays: integer("payment_term_days").default(30),
  notes: text("notes"),
  esEmpresaGrande: boolean("es_empresa_grande").default(false),
  montoBaseFce: text("monto_base_fce"),
  condicionVentaPredeterminada: text("condicion_venta_predeterminada").default("contado"),
  regimenHospedaje: text("regimen_hospedaje"),
  tarifaConvenio: text("tarifa_convenio").$type<"mayorista" | "minorista">(),
  isActive: text("is_active").default("true"),
  createdAt: timestamp("created_at"),
});

export const insertCompanySchema = createInsertSchema(companies).omit({ id: true });
export type InsertCompany = z.infer<typeof insertCompanySchema>;
export type Company = typeof companies.$inferSelect;

// Travel Agencies
export const agencies = pgTable("agencies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  razonSocial: text("razon_social").notNull(),
  nombreFantasia: text("nombre_fantasia"),
  direccion: text("direccion"),
  pais: text("pais").default("Argentina"),
  codigoPostal: text("codigo_postal"),
  localidad: text("localidad"),
  provincia: text("provincia"),
  telefono: text("telefono"),
  email: text("email"),
  cuilCuit: text("cuil_cuit").notNull(),
  numeroFiscal: text("numero_fiscal"),
  condicionIva: text("condicion_iva").$type<IvaCondition>().default("responsable_inscripto"),
  contactName: text("contact_name"),
  contactEmail: text("contact_email"),
  contactPhone: text("contact_phone"),
  commissionRate: decimal("commission_rate", { precision: 5, scale: 2 }).default("0"),
  creditLimit: decimal("credit_limit", { precision: 12, scale: 2 }).default("0"),
  paymentTermDays: integer("payment_term_days").default(30),
  notes: text("notes"),
  condicionVentaPredeterminada: text("condicion_venta_predeterminada").default("contado"),
  tarifaConvenio: text("tarifa_convenio").$type<"mayorista" | "minorista">(),
  isActive: text("is_active").default("true"),
  createdAt: timestamp("created_at"),
});

export const insertAgencySchema = createInsertSchema(agencies).omit({ id: true });
export type InsertAgency = z.infer<typeof insertAgencySchema>;
export type Agency = typeof agencies.$inferSelect;

// Guests
export type GuestSex = "masculino" | "femenino" | "otro" | "no_especifica";
export type GuestSegment = "LEISURE" | "CORP" | "SPORT" | "CONGRESS" | "OTHER";

export const guests = pgTable("guests", {
  stayProfile: jsonb("stay_profile").$type<GuestStayProfile>(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  codigo: text("codigo").unique(),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  email: text("email"),
  phone: text("phone"),
  documentType: text("document_type"),
  documentNumber: text("document_number"),
  nationality: text("nationality"),
  direccion: text("direccion"),
  localidad: text("localidad"),
  codigoPostal: text("codigo_postal"),
  fechaNacimiento: date("fecha_nacimiento"),
  sexo: text("sexo").$type<GuestSex>().default("no_especifica"),
  segment: text("segment").$type<GuestSegment>().default("LEISURE"),
  cuilCuit: text("cuil_cuit"),
  companyId: varchar("company_id"),
  agencyId: varchar("agency_id"),
  fechaAlta: timestamp("fecha_alta"),
  vehiculoPatente: text("vehiculo_patente"),
  vehiculoMarca: text("vehiculo_marca"),
  vehiculoModelo: text("vehiculo_modelo"),
  vehiculoColor: text("vehiculo_color"),
  active: boolean("active").notNull().default(true),
  vatCondition: text("vat_condition"),
  provincia: text("provincia"),
  // Libro de Registro de Pasajeros (obligatorio ley provincial)
  estadoCivil: text("estado_civil"),
  procedencia: text("procedencia"),           // ciudad desde donde viaja (≠ domicilio)
  // Identificación fiscal (AFIP/ARCA)
  nationalityCode: text("nationality_code"),  // código AFIP del país
  // Datos migratorios para extranjeros (Ley 25.871)
  fechaIngresoArgentina: date("fecha_ingreso_argentina"),
  fechaSalidaArgentina: date("fecha_salida_argentina"),
  // FCE MiPyME
  esEmpresaGrande: boolean("es_empresa_grande").default(false),
  montoBaseFce: text("monto_base_fce"),
  // Tipo de persona (física o jurídica)
  tipoPersona: text("tipo_persona").default("fisica"),
  condicionVentaPredeterminada: text("condicion_venta_predeterminada").default("contado"),
});

export const insertGuestSchema = createInsertSchema(guests).omit({ id: true, codigo: true, fechaAlta: true });
export type InsertGuest = z.infer<typeof insertGuestSchema>;
export type Guest = typeof guests.$inferSelect;

// ─── Países (Nomenclador AFIP) ──────────────────────────────────────────────
export const countries = pgTable("countries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  afipCode: integer("afip_code").notNull().unique(),
  name: text("name").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  displayOrder: integer("display_order").default(0),
});

export const insertCountrySchema = createInsertSchema(countries).omit({ id: true });
export type InsertCountry = z.infer<typeof insertCountrySchema>;
export type Country = typeof countries.$inferSelect;

// Bed Types (Tipos de Camaje)
export const bedTypes = pgTable("bed_types", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
  isActive: boolean("is_active").notNull().default(true),
  displayOrder: integer("display_order").notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertBedTypeSchema = createInsertSchema(bedTypes).omit({ id: true, createdAt: true });
export type InsertBedType = z.infer<typeof insertBedTypeSchema>;
export type BedType = typeof bedTypes.$inferSelect;

// Reservations
export type ReservationStatus = "tentative" | "pending" | "confirmed" | "web_checkin" | "checked_in" | "checked_out" | "cancelled" | "no_show";
export type DiscountType = "none" | "percent" | "fixed";
export type ReservationSource = "directo" | "web" | "booking" | "expedia" | "airbnb" | "despegar" | "hotelbeds" | "agoda" | "ota" | "empresa" | "telefono" | "agencia";

export type HousekeepingPreparation = {roomId:string; state:'prepared'|'review'; note:string; markedAt:string; markedBy:string; previousRoomId?:string|null; movedAt?:string; movedBy?:string};
export const reservations = pgTable("reservations", {
  pricingScheme: text("pricing_scheme").notNull().default("legacy"),
  pricingRevision: integer("pricing_revision").notNull().default(0),
  nightlyPricing: jsonb("nightly_pricing").$type<import("./nightlyPricing").PricedNight[]>(),
  stayDetails: jsonb("stay_details").$type<StaySelection>(),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  housekeepingPreparation: jsonb("housekeeping_preparation").$type<HousekeepingPreparation>(),
  otaRoomDetails: jsonb("ota_room_details").$type<import("./otaRoomDetails").OtaRoomDetails>(),
  housekeepingBedPreparation: jsonb("housekeeping_bed_preparation").$type<import("./housekeepingPlanning").BedPreparation>(),
  hospitalityPackageId: varchar("hospitality_package_id"),
  reservationCode: text("reservation_code").notNull(),
  guestId: varchar("guest_id").notNull(),
  companyId: varchar("company_id"),
  agencyId: varchar("agency_id"),
  roomTypeId: varchar("room_type_id").notNull(),
  roomId: varchar("room_id").notNull(),
  ratePlanId: varchar("rate_plan_id"),
  checkInDate: date("check_in_date").notNull(),
  checkOutDate: date("check_out_date").notNull(),
  nights: integer("nights").notNull().default(1),
  baseRatePerNight: decimal("base_rate_per_night", { precision: 10, scale: 2 }),
  discountType: text("discount_type").$type<DiscountType>().notNull().default("none"),
  discountValue: decimal("discount_value", { precision: 10, scale: 2 }).default("0"),
  finalRatePerNight: decimal("final_rate_per_night", { precision: 10, scale: 2 }),
  totalRoomAmount: decimal("total_room_amount", { precision: 10, scale: 2 }),
  status: text("status").$type<ReservationStatus>().notNull().default("confirmed"),
  source: text("source").$type<ReservationSource>().notNull().default("directo"),
  otaChannelId: varchar("ota_channel_id"),
  externalReservationId: text("external_reservation_id"),
  numberOfGuests: integer("number_of_guests").notNull().default(1),
  bedTypeId: varchar("bed_type_id"),
  bedTypeNotes: text("bed_type_notes"),
  earlyCheckIn: boolean("early_check_in").default(false),
  earlyCheckInTime: text("early_check_in_time"),
  earlyCheckInCharge: numeric("early_check_in_charge", { precision: 10, scale: 2 }),
  lateCheckOut: boolean("late_check_out").default(false),
  lateCheckOutTime: text("late_check_out_time"),
  lateCheckOutCharge: numeric("late_check_out_charge", { precision: 10, scale: 2 }),
  notes: text("notes"),
  voucherCode: text("voucher_code"),
  voucherNotes: text("voucher_notes"),
  // Vínculo real al voucher aplicado (ver gift_voucher_applications para el
  // registro transaccional). voucherCode queda como caché de solo lectura
  // para no tener que resolver el join en cada listado.
  voucherId: varchar("voucher_id"),
  voucherAppliedAmount: decimal("voucher_applied_amount", { precision: 10, scale: 2 }),
  isUpgrade: boolean("is_upgrade").default(false),
  originalRoomTypeId: varchar("original_room_type_id"),
  movedFromRoomNumber: text("moved_from_room_number"),
  roomHistory: jsonb("room_history").$type<import("./roomAssignments").RoomAssignment[]>(),
  color: text("color"),
  createdAt: timestamp("created_at").notNull(),
  lastModifiedBy: varchar("last_modified_by"),
  checkedOutAt: timestamp("checked_out_at"),
  specialRateReason: text("special_rate_reason"),
});

export const reservationRelocations = pgTable("reservation_relocations", {
  operationId: varchar("operation_id").primaryKey(),
  reservationId: varchar("reservation_id").notNull(),
  requestHash: text("request_hash").notNull(),
  result: jsonb("result").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertReservationSchema = createInsertSchema(reservations).omit({ id: true });
export type InsertReservation = z.infer<typeof insertReservationSchema>;
export type Reservation = typeof reservations.$inferSelect;

// Reservation wait list (consultas sin huésped ni reserva confirmada)
export const reservationWaitlist = pgTable("reservation_waitlist", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  checkInDate: date("check_in_date").notNull(),
  checkOutDate: date("check_out_date").notNull(),
  phone: text("phone"),
  numberOfGuests: integer("number_of_guests").notNull().default(1),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const insertReservationWaitlistSchema = createInsertSchema(reservationWaitlist).omit({ id: true, createdAt: true });
export type InsertReservationWaitlist = z.infer<typeof insertReservationWaitlistSchema>;
export type ReservationWaitlist = typeof reservationWaitlist.$inferSelect;

// Charges (Cargos/Folio)
export type ChargeCategory = "room" | "restaurant" | "spa" | "minibar" | "otros" | "adjustment" | "payment" | "transfer_out" | "transfer_in";

export const charges = pgTable("charges", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  reservationId: varchar("reservation_id").notNull(),
  description: text("description").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  date: date("date").notNull(),
  category: text("category").$type<ChargeCategory>().notNull().default("otros"),
  createdBy: varchar("created_by"),
  status: text("status").notNull().default("active"),
  anuladoPor: text("anulado_por"),
  motivoAnulacion: text("motivo_anulacion"),
  anuladoAt: timestamp("anulado_at"),
  chargeTypeId: varchar("charge_type_id"),
  hospitalityUnits: integer("hospitality_units"),
  hospitalityRulesSnapshot: jsonb("hospitality_rules_snapshot").$type<import("./hospitalityInclusions").InclusionRule[]>(),
  hospitalityRequestId: varchar("hospitality_request_id"),
  hospitalityCreationSnapshot: jsonb("hospitality_creation_snapshot"),
  isRecurring: boolean("is_recurring").notNull().default(false),
  unitAmount: decimal("unit_amount", { precision: 10, scale: 2 }),
  billingTransfers: jsonb("billing_transfers").$type<import('./chargeUnits').ChargeBillingTransfer[]>().notNull().default([]),
});

export const insertChargeSchema = createInsertSchema(charges).omit({ id: true, billingTransfers: true });
export type InsertCharge = z.infer<typeof insertChargeSchema>;
export type Charge = typeof charges.$inferSelect;

// Charge Types — predefined charge presets managed from Habitaciones
export const chargeTypes = pgTable("charge_types", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  label: text("label").notNull(),
  description: text("description").notNull(),
  defaultAmount: decimal("default_amount", { precision: 10, scale: 2 }).notNull(),
  category: text("category").$type<ChargeCategory>().notNull().default("otros"),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  allowPriceEdit: boolean("allow_price_edit").notNull().default(false),
  allowRecurring: boolean("allow_recurring").notNull().default(false),
  hospitalityRules: jsonb("hospitality_rules").$type<import("./hospitalityInclusions").InclusionRule[]>().notNull().default([]),
});
export const insertChargeTypeSchema = createInsertSchema(chargeTypes).omit({ id: true });
export type InsertChargeType = z.infer<typeof insertChargeTypeSchema>;
export type ChargeType = typeof chargeTypes.$inferSelect;

// Payment methods
export type PaymentMethod = "efectivo" | "tarjeta_debito" | "tarjeta_credito" | "transferencia" | "mercadopago" | "cuenta_corriente";

// Payments table (pagos adelantados y durante estadía)
export type BillingTarget = "guest" | "company" | "agency";

export const payments = pgTable("payments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  reservationId: varchar("reservation_id").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  method: text("method").$type<PaymentMethod>().notNull(),
  date: date("date").notNull(),
  reference: text("reference"),
  receivedBy: varchar("received_by"),
  notes: text("notes"),
  billingTarget: text("billing_target").$type<BillingTarget>().default("guest"),
  companyId: varchar("company_id"),
  agencyId: varchar("agency_id"),
  status: text("status").notNull().default("active"),
  anuladoPor: text("anulado_por"),
  motivoAnulacion: text("motivo_anulacion"),
  anuladoAt: timestamp("anulado_at"),
  invoiceRef: text("invoice_ref"), // JSON-encoded ARCA invoice result when this advance has a linked factura
  invoiceLinkFailed: boolean("invoice_link_failed").default(false), // true when invoice was emitted but linking failed
  groupPaymentId: varchar("group_payment_id"), // FK to group_payments when this payment was created as part of a group payment distribution
  paymentRequestId: varchar("payment_request_id").unique("payments_request_id_unique"),
  paymentRequestFingerprint: text("payment_request_fingerprint"),
});

export const insertPaymentSchema = createInsertSchema(payments).omit({ id: true, paymentRequestId: true, paymentRequestFingerprint: true });
export type InsertPayment = z.infer<typeof insertPaymentSchema>;
export type Payment = typeof payments.$inferSelect;

// Cancelled Reservation Log (registro de cancelaciones)
export const cancelledReservationLogs = pgTable("cancelled_reservation_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  reservationCode: text("reservation_code").notNull(),
  guestName: text("guest_name").notNull(),
  roomNumber: text("room_number").notNull(),
  checkInDate: date("check_in_date").notNull(),
  checkOutDate: date("check_out_date").notNull(),
  cancellationDate: timestamp("cancellation_date").notNull(),
  cancelledBy: varchar("cancelled_by"),
  reason: text("reason"),
  reservationId: varchar("reservation_id"),
  totalAmount: text("total_amount"),
});

export const insertCancelledReservationLogSchema = createInsertSchema(cancelledReservationLogs).omit({ id: true });
export type InsertCancelledReservationLog = z.infer<typeof insertCancelledReservationLogSchema>;
export type CancelledReservationLog = typeof cancelledReservationLogs.$inferSelect;

// Housekeeping Tasks
export type HousekeepingTaskStatus = "pending" | "in_progress" | "completed" | "inspected";
export type HousekeepingTaskType = "checkout_clean" | "stayover_clean" | "deep_clean" | "inspection" | "turndown" | "maintenance_prep";
export type HousekeepingPriority = "low" | "normal" | "high" | "urgent";

// Operational staff are not login accounts. Extras are scoped to one service day.
export const housekeepingOperationalStaff = pgTable("housekeeping_operational_staff", {
  id: varchar("id").primaryKey(),
  fullName: text("full_name").notNull(),
  kind: text("kind").$type<"permanent" | "extra">().notNull(),
  serviceDate: text("service_date"),
  createdBy: varchar("created_by").notNull(),
  createdAt: timestamp("created_at", {withTimezone: true}).notNull().defaultNow(),
}, table => [
  check("housekeeping_operational_staff_kind_check",sql`${table.kind} IN ('permanent','extra')`),
  check("housekeeping_operational_staff_day_check",sql`(${table.kind}='extra' AND ${table.serviceDate} IS NOT NULL) OR (${table.kind}='permanent' AND ${table.serviceDate} IS NULL)`),
]);
export const housekeepingOperationalAvailability = pgTable("housekeeping_operational_availability", {
  userId: varchar("user_id").notNull().references(() => housekeepingOperationalStaff.id),
  scheduledDate: text("scheduled_date").notNull(),
  status: text("status").notNull(),
  shift: text("shift"),
  startTime: text("start_time"),
  endTime: text("end_time"),
  notes: text("notes").notNull().default(""),
  updatedBy: varchar("updated_by").notNull(),
  updatedAt: timestamp("updated_at", {withTimezone: true}).notNull().defaultNow(),
}, table => [
  primaryKey({columns: [table.userId, table.scheduledDate]}),
  check("housekeeping_operational_availability_status_check",sql`${table.status} IN ('working','day_off','absent')`),
]);

export const housekeepingStaffAvailability = pgTable("housekeeping_staff_availability", {
  userId: varchar("user_id").notNull().references(() => systemUsers.id),
  scheduledDate: text("scheduled_date").notNull(),
  status: text("status").notNull(),
  shift: text("shift"),
  startTime: text("start_time"),
  endTime: text("end_time"),
  notes: text("notes").notNull().default(""),
  updatedBy: varchar("updated_by").notNull(),
  updatedAt: timestamp("updated_at", {withTimezone: true}).notNull().defaultNow(),
}, table => [primaryKey({columns: [table.userId, table.scheduledDate]})]);

export const housekeepingTasks = pgTable("housekeeping_tasks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  roomId: varchar("room_id").notNull(),
  taskType: text("task_type").$type<HousekeepingTaskType>().notNull().default("checkout_clean"),
  status: text("status").$type<HousekeepingTaskStatus>().notNull().default("pending"),
  priority: text("priority").$type<HousekeepingPriority>().notNull().default("normal"),
  assignedTo: varchar("assigned_to"),
  notes: text("notes"),
  scheduledDate: date("scheduled_date").notNull(),
  startedAt: timestamp("started_at"),
  completedAt: timestamp("completed_at"),
  inspectedBy: varchar("inspected_by"),
  inspectedAt: timestamp("inspected_at"),
  createdAt: timestamp("created_at").notNull(),
});

export const insertHousekeepingTaskSchema = createInsertSchema(housekeepingTasks).omit({ id: true });
export type InsertHousekeepingTask = z.infer<typeof insertHousekeepingTaskSchema>;
export type HousekeepingTask = typeof housekeepingTasks.$inferSelect;

export type HousekeepingTaskWithRoom = HousekeepingTask & {
  room: Room & { roomType?: RoomType };
};

// Extended types for frontend with joined data
export type RatePlanWithRoomType = RatePlan & {
  roomType: RoomType;
};

export type GuestWithCompany = Guest & {
  company?: Company;
};

export type ReservationWithDetails = Reservation & {
  guest: Guest;
  company?: Company;
  agency?: Agency;
  room: Room & { roomType?: RoomType };
  ratePlan?: RatePlan;
  charges?: Charge[];
  payments?: Payment[];
  // Enriched reservation endpoints include these optional presentation fields.
  groupId?: string;
  groupName?: string;
  groupCode?: string;
  groupNotes?: string | null;
  groupMasterFolioConfig?: string | null;
  isGroup?: boolean;
  contactName?: string;
  contactPhone?: string;
  // Populated by buildGroupWithDetails (group rooming) from reservation_companions —
  // the one real source of named companions for a reservation. Absent on other
  // enrichReservations callers, which don't need it.
  companions?: ReservationCompanion[];
};

export type RoomWithType = Room & {
  roomType: RoomType;
};

// Planning types
export type PlanningCellStatus = "available" | "booked" | "web_checkin" | "checkin_today" | "checked_in" | "checkout_today" | "maintenance" | "cleaning" | "dirty" | "group_blocked" | "early_blocked" | "late_blocked" | "inspected" | "checked_out" | "limpia_ocupada" | "no_molestar";

export type PlanningData = {
  visibilityWarnings?: Array<{ reservationId: string; reservationCode: string; reason: "missing_room" | "inactive_room" }>;
  rooms: RoomWithType[];
  days: string[];
  occupancy: Record<string, PlanningCellStatus[]>;
  reservations: Record<string, { housekeepingPreparation?:HousekeepingPreparation|null; id: string; guestName: string; checkIn: string; checkOut: string; status: ReservationStatus; source: ReservationSource; isGroup?: boolean; groupName?: string; groupId?: string; groupColor?: string; earlyCheckIn?: boolean; earlyCheckInTime?: string | null; lateCheckOut?: boolean; lateCheckOutTime?: string | null; isUpgrade?: boolean; movedFromRoomNumber?: string | null; color?: string | null; prefSummary?: { hasAllergies: boolean; hasDiet: boolean; hasCritical?: boolean; hasSpecialDate?: boolean; hasHigh?: boolean; count: number } | null; numberOfGuests?: number | null; bedTypeName?: string | null }>;
  cellReservations: Record<string, Record<string, string>>; // roomId -> date -> reservationId
  groupBlocks: Record<string, { id: string; groupName: string; groupCode: string; checkIn: string; checkOut: string }>;
  cellGroupBlocks: Record<string, Record<string, string>>; // roomId -> date -> groupBlockId
  unassignedGroupBlocks?: Array<{
    blockId: string;
    groupId: string;
    groupName: string;
    groupCode: string;
    groupColor: string;
    roomTypeId: string;
    roomTypeName: string;
    roomTypeCode?: string | null;
    quantity: number;
    assigned: number;
    checkIn: string;
    checkOut: string;
  }>;
};

// Users (for authentication)
export type UserRole = "reception" | "housekeeping" | "management" | "director" | "restaurant" | "spa" | "security";

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
  firstName: text("first_name"),
  lastName: text("last_name"),
  role: text("role").$type<UserRole>().notNull().default("reception"),
});

export const insertUserSchema = createInsertSchema(users).omit({ id: true });
export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;

// OTA Channels (Canales de distribución)
export type OTAChannelType = "booking" | "expedia" | "airbnb" | "despegar" | "hotelbeds" | "agoda" | "trivago" | "manual";
export type OTAChannelStatus = "active" | "inactive" | "pending" | "error";

export const otaChannels = pgTable("ota_channels", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  channelType: text("channel_type").$type<OTAChannelType>().notNull(),
  status: text("status").$type<OTAChannelStatus>().notNull().default("inactive"),
  apiKey: text("api_key"),
  apiSecret: text("api_secret"),
  hotelCode: text("hotel_code"),
  commissionPercent: decimal("commission_percent", { precision: 5, scale: 2 }).default("15.00"),
  syncEnabled: text("sync_enabled").notNull().default("false"),
  lastSyncAt: timestamp("last_sync_at"),
  createdAt: timestamp("created_at").notNull(),
});

export const insertOTAChannelSchema = createInsertSchema(otaChannels).omit({ id: true });
export type InsertOTAChannel = z.infer<typeof insertOTAChannelSchema>;
export type OTAChannel = typeof otaChannels.$inferSelect;

// OTA Reservation Sync Log (registro de sincronización)
export type OTASyncStatus = "pending" | "synced" | "failed" | "cancelled";

export const otaReservationLogs = pgTable("ota_reservation_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  channelId: varchar("channel_id").notNull(),
  externalReservationId: text("external_reservation_id").notNull(),
  internalReservationId: varchar("internal_reservation_id"),
  guestName: text("guest_name").notNull(),
  checkInDate: date("check_in_date").notNull(),
  checkOutDate: date("check_out_date").notNull(),
  roomTypeName: text("room_type_name"),
  totalAmount: decimal("total_amount", { precision: 10, scale: 2 }),
  commission: decimal("commission", { precision: 10, scale: 2 }),
  netAmount: decimal("net_amount", { precision: 10, scale: 2 }),
  status: text("status").$type<OTASyncStatus>().notNull().default("pending"),
  rawData: text("raw_data"),
  syncedAt: timestamp("synced_at"),
  createdAt: timestamp("created_at").notNull(),
});

export const insertOTAReservationLogSchema = createInsertSchema(otaReservationLogs).omit({ id: true });
export type InsertOTAReservationLog = z.infer<typeof insertOTAReservationLogSchema>;
export type OTAReservationLog = typeof otaReservationLogs.$inferSelect;

// Extended OTA types
export type OTAChannelWithStats = OTAChannel & {
  totalReservations: number;
  pendingSync: number;
  totalRevenue: number;
  totalCommission: number;
};

export type OTAReservationLogWithChannel = OTAReservationLog & {
  channel: OTAChannel;
};

// Channex (channel manager) — conexión, mapeo de catálogo y bandeja de reservas.
// Fase 1: aislada de la operación real (no "solo lectura" en sentido estricto —
// confirmarle a Channex el feed de reservas sí es una escritura del lado de
// Channex). El status "imported" y el endpoint /import (ver server/routes/channex.ts)
// conservan ese nombre por motivos históricos: la UI lo muestra como "Aceptar" y
// nunca escribe en `reservations` — es una marca de revisión, no una reserva real.
export type ChannexEnvironment = "demo" | "real";
export type ChannexBookingStatus = "new" | "needs_review" | "imported" | "modified" | "cancelled" | "error";

export const channexConnections = pgTable("channex_connections", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  label: text("label").notNull(),
  environment: text("environment").$type<ChannexEnvironment>().notNull().default("demo"),
  channexPropertyId: text("channex_property_id").notNull(),
  // apiKey queda nullable sólo para migrar instalaciones que todavía tengan
  // la credencial histórica en texto plano. Las escrituras nuevas usan
  // apiKeyEncrypted y la migración deja apiKey en NULL.
  apiKey: text("api_key"),
  apiKeyEncrypted: text("api_key_encrypted"),
  baseUrl: text("base_url").notNull().default("https://staging.channex.io/api/v1"),
  isActive: boolean("is_active").notNull().default(true),
  lastCatalogSyncAt: timestamp("last_catalog_sync_at"),
  lastBookingSyncAt: timestamp("last_booking_sync_at"),
  createdAt: timestamp("created_at").notNull(),
});

export const insertChannexConnectionSchema = z.object({
  label: z.string().trim().min(1),
  environment: z.enum(["demo", "real"]).default("demo"),
  channexPropertyId: z.string().trim().min(1),
  apiKey: z.string().trim().min(1),
  baseUrl: z.string().url().default("https://staging.channex.io/api/v1"),
  isActive: z.boolean().default(true),
});
export type InsertChannexConnection = z.infer<typeof insertChannexConnectionSchema>;
export type ChannexConnection = typeof channexConnections.$inferSelect;
export type ChannexConnectionPublic = Omit<ChannexConnection, "apiKey" | "apiKeyEncrypted">;

export const channexRoomTypeMappings = pgTable("channex_room_type_mappings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  connectionId: varchar("connection_id").notNull(),
  channexRoomTypeId: text("channex_room_type_id").notNull(),
  channexRoomTypeTitle: text("channex_room_type_title").notNull(),
  roomTypeId: varchar("room_type_id"),
  roomIds: text("room_ids").array(),
  createdAt: timestamp("created_at").notNull(),
}, (table) => ({
  connectionChannexRoomTypeUnique: uniqueIndex("channex_room_type_mappings_connection_channex_id_idx")
    .on(table.connectionId, table.channexRoomTypeId),
}));

export const insertChannexRoomTypeMappingSchema = createInsertSchema(channexRoomTypeMappings).omit({ id: true, createdAt: true });
export type InsertChannexRoomTypeMapping = z.infer<typeof insertChannexRoomTypeMappingSchema>;
export type ChannexRoomTypeMapping = typeof channexRoomTypeMappings.$inferSelect;

export const channexRatePlanMappings = pgTable("channex_rate_plan_mappings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  connectionId: varchar("connection_id").notNull(),
  channexRatePlanId: text("channex_rate_plan_id").notNull(),
  channexRatePlanTitle: text("channex_rate_plan_title").notNull(),
  sellMode: text("sell_mode"),
  rateMode: text("rate_mode"),
  occupancies: integer("occupancies").array(),
  remotePresent: boolean("remote_present").notNull().default(true),
  channexRoomTypeId: text("channex_room_type_id").notNull(),
  ratePlanId: varchar("rate_plan_id"),
  createdAt: timestamp("created_at").notNull(),
}, (table) => ({
  connectionChannexRatePlanUnique: uniqueIndex("channex_rate_plan_mappings_connection_channex_id_idx")
    .on(table.connectionId, table.channexRatePlanId),
}));

export const insertChannexRatePlanMappingSchema = createInsertSchema(channexRatePlanMappings).omit({ id: true, createdAt: true });
export type InsertChannexRatePlanMapping = z.infer<typeof insertChannexRatePlanMappingSchema>;
export type ChannexRatePlanMapping = typeof channexRatePlanMappings.$inferSelect;

export const channexBookings = pgTable("channex_bookings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  connectionId: varchar("connection_id").notNull(),
  channexBookingId: text("channex_booking_id").notNull(),
  channexRevisionId: text("channex_revision_id"),
  status: text("status").$type<ChannexBookingStatus>().notNull().default("new"),
  otaName: text("ota_name"),
  guestName: text("guest_name"),
  guestEmail: text("guest_email"),
  guestPhone: text("guest_phone"),
  arrivalDate: date("arrival_date"),
  departureDate: date("departure_date"),
  adults: integer("adults"),
  children: integer("children"),
  infants: integer("infants"),
  currency: text("currency"),
  totalAmount: decimal("total_amount", { precision: 10, scale: 2 }),
  commissionAmount: decimal("commission_amount", { precision: 10, scale: 2 }),
  netAmount: decimal("net_amount", { precision: 10, scale: 2 }),
  channexRoomTypeId: text("channex_room_type_id"),
  channexRatePlanId: text("channex_rate_plan_id"),
  isMapped: boolean("is_mapped").notNull().default(false),
  rawPayload: jsonb("raw_payload"),
  errorMessage: text("error_message"),
  importedAt: timestamp("imported_at"),
  importedBy: varchar("imported_by"),
  // Confirmación selectiva (#542): mientras acknowledgedRevisionId sea distinto
  // de channexRevisionId (o nulo), esta fila está pendiente de confirmar a
  // Channex. Confirmar solo opera sobre filas ya persistidas por un preview
  // previo — nunca sobre lo que devuelva un fetch nuevo — así una revisión
  // que apareció después del preview no puede confirmarse sin haberla visto.
  acknowledgedRevisionId: text("acknowledged_revision_id"),
  acknowledgedAt: timestamp("acknowledged_at"),
  createdAt: timestamp("created_at").notNull(),
  updatedAt: timestamp("updated_at").notNull(),
}, (table) => ({
  connectionChannexBookingUnique: uniqueIndex("channex_bookings_connection_channex_id_idx")
    .on(table.connectionId, table.channexBookingId),
}));

export const insertChannexBookingSchema = createInsertSchema(channexBookings).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertChannexBooking = z.infer<typeof insertChannexBookingSchema>;
export type ChannexBooking = typeof channexBookings.$inferSelect;

export type ChannexBookingWithMappingNames = ChannexBooking & {
  channexRoomTypeTitle: string | null;
  channexRatePlanTitle: string | null;
  mappedRoomTypeName: string | null;
};

// Groups (Grupos de reservas)
export type GroupStatus = "tentative" | "blocked" | "confirmed" | "inhouse" | "finished" | "cancelled";

export type MasterFolioConfig = "accommodation" | "all" | "none";

export const groups = pgTable("groups", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  groupCode: text("group_code").notNull().unique(),
  name: text("name").notNull(),
  contactName: text("contact_name"),
  contactPhone: text("contact_phone"),
  contactEmail: text("contact_email"),
  eventDate: date("event_date"),
  eventSalon: text("event_salon"),
  eventTime: text("event_time"),
  checkInDate: date("check_in_date").notNull(),
  checkOutDate: date("check_out_date").notNull(),
  status: text("status").$type<GroupStatus>().notNull().default("tentative"),
  releaseDate: date("release_date"),
  notes: text("notes"),
  color: text("color").default("#6366f1"),
  masterFolioConfig: text("master_folio_config").$type<MasterFolioConfig>().default("accommodation"),
  billingEntityType: text("billing_entity_type").$type<"company" | "agency">(),
  billingEntityId: varchar("billing_entity_id"),
  createdAt: timestamp("created_at").notNull(),
  createdBy: varchar("created_by"),
});

export const insertGroupSchema = createInsertSchema(groups).omit({ id: true });
export type InsertGroup = z.infer<typeof insertGroupSchema>;
export type Group = typeof groups.$inferSelect;

// Group Room Blocks (Bloqueos de habitaciones para grupos)
export const groupRoomBlocks = pgTable("group_room_blocks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  groupId: varchar("group_id").notNull(),
  roomTypeId: varchar("room_type_id").notNull(),
  quantity: integer("quantity").notNull(),
  ratePlanId: varchar("rate_plan_id"),
  agreedRate: decimal("agreed_rate", { precision: 12, scale: 2 }),
  // Block-specific dates (can differ from group master dates)
  blockCheckInDate: date("block_check_in_date"),
  blockCheckOutDate: date("block_check_out_date"),
});

export const insertGroupRoomBlockSchema = createInsertSchema(groupRoomBlocks).omit({ id: true });
export type InsertGroupRoomBlock = z.infer<typeof insertGroupRoomBlockSchema>;
export type GroupRoomBlock = typeof groupRoomBlocks.$inferSelect;

// Group Reservation Links (Vinculación de reservas a grupos)
export const groupReservationLinks = pgTable("group_reservation_links", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  groupId: varchar("group_id").notNull(),
  reservationId: varchar("reservation_id").notNull(),
  blockId: varchar("block_id"),
});

export const insertGroupReservationLinkSchema = createInsertSchema(groupReservationLinks).omit({ id: true });
export type InsertGroupReservationLink = z.infer<typeof insertGroupReservationLinkSchema>;
export type GroupReservationLink = typeof groupReservationLinks.$inferSelect;

// Extended Group types
export type GroupRoomBlockWithDetails = GroupRoomBlock & {
  roomType: RoomType;
  ratePlan?: RatePlan;
};

export type GroupWithDetails = Group & {
  blocks: GroupRoomBlockWithDetails[];
  reservations: ReservationWithDetails[];
  totalRooms: number;
  assignedRooms: number;
  reservationBlockIds?: Record<string, string | null>;
  conflictingReservationBlockIds?: string[];
};

// Group Charges (Cargos del folio grupal)
export const groupCharges = pgTable("group_charges", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  groupId: varchar("group_id").notNull(),
  description: text("description").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  date: date("date").notNull(),
  category: text("category").notNull().default("otros"),
  billingTarget: text("billing_target").notNull().default("group"),
  reservationId: varchar("reservation_id"),
  createdBy: varchar("created_by"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertGroupChargeSchema = createInsertSchema(groupCharges).omit({ id: true, createdAt: true });
export type InsertGroupCharge = z.infer<typeof insertGroupChargeSchema>;
export type GroupCharge = typeof groupCharges.$inferSelect;

// Group Payments (Pagos del folio grupal)
export type GroupPaymentDestination = "group_distribution" | "master_folio";
export type GroupPaymentSettlementStatus =
  | "captured_at_settlement"
  | "reconstructed_from_fiscal_intent"
  | "not_reconstructible";
export const groupPayments = pgTable("group_payments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  // Issued once by PostgreSQL. Legacy rows deliberately remain NULL and use
  // their UUID as a display fallback rather than being retroactively numbered.
  receiptNumber: integer("receipt_number").default(sql`nextval('group_payments_receipt_number_seq'::regclass)`),
  groupId: varchar("group_id").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  method: text("method").notNull(),
  date: date("date").notNull(),
  reference: text("reference"),
  distribution: text("distribution").notNull().default("equal"),
  distributionDetail: jsonb("distribution_detail"),
  receivedBy: varchar("received_by"),
  notes: text("notes"),
  invoiceRef: text("invoice_ref"), // JSON-encoded ARCA invoice result when this advance has a linked factura
  invoiceId: integer("invoice_id").unique(), // normalized, immutable link to sales_invoices
  invoiceNcRef: text("invoice_nc_ref"), // JSON-encoded ARCA NC result when a nota de crédito has been emitted for this payment
  receiptType: text("receipt_type"),           // "none" = Adelanto Grupos, "factura_a", "factura_b", etc.
  billingEntityType: text("billing_entity_type"), // "company" | "agency" — who received the fiscal comprobante
  billingEntityId: varchar("billing_entity_id"),  // FK to companies or agencies
  paymentMethodDetail: jsonb("payment_method_detail"), // [{method, amount, reference}] for multi-method splits
  concepts: jsonb("concepts"), // validated [{description, amount}] receipt concepts
  // The parent payment is the financial source of truth. Reservation payments
  // linked through groupPaymentId are merely its allocations.
  destination: text("destination").$type<GroupPaymentDestination>().notNull().default("group_distribution"),
  receiverDetails: jsonb("receiver_details"), // { razonSocial, cuit, dni, condicionIva, domicilio }
  // Retención (IIBB/Ganancias) withheld on the portion of this payment
  // allocated to the Folio Maestro / group charges (a "__"-prefixed target,
  // not a real room): [{ tipo, monto }]. Retención on portions allocated to
  // real rooms is instead recorded on that room's payments.notes — this
  // column exists only so the non-room portion isn't silently discarded.
  retentionDetail: jsonb("retention_detail"),
  // Immutable settlement snapshot shown on receipts and group PDFs.
  // A fiscal document may be larger than the new collection because earlier
  // non-fiscal advances are applied when the invoice is emitted.
  settlementBreakdown: jsonb("settlement_breakdown").$type<{
    documentTotal: number;
    appliedAdvances: number;
    newCollection: number;
  }>(),
  // Audit provenance for the immutable split. Historic fiscal receipts that
  // lack sufficient evidence are explicitly marked instead of receiving an
  // inferred amount.
  settlementBreakdownStatus: text("settlement_breakdown_status").$type<GroupPaymentSettlementStatus>(),
  settlementBreakdownNote: text("settlement_breakdown_note"),
  createdAt: timestamp("created_at").defaultNow(),
}, (table) => ({
  receiptNumberUnique: uniqueIndex("group_payments_receipt_number_unique")
    .on(table.receiptNumber)
    .where(sql`${table.receiptNumber} IS NOT NULL`),
}));

// receiptNumber is database-issued and must not be supplied or changed by
// application inserts.
export const insertGroupPaymentSchema = createInsertSchema(groupPayments).omit({ id: true, receiptNumber: true, createdAt: true });
export type InsertGroupPayment = z.infer<typeof insertGroupPaymentSchema>;
export type GroupPayment = typeof groupPayments.$inferSelect;

// Group Direct Invoices — facturas emitidas directamente desde el Resumen del Grupo (sin pago asociado)
export const groupInvoices = pgTable("group_invoices", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  groupId: varchar("group_id").notNull(),
  salesInvoiceId: integer("sales_invoice_id").unique(), // FK to sales_invoices; unique enforces idempotency
  invoiceRef: text("invoice_ref").notNull(), // JSON-encoded ARCA invoice result (camelCase Drizzle record)
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
});

export type GroupInvoice = typeof groupInvoices.$inferSelect;

// Shared per-reservation financial facts used to compute the group folio,
// the master folio and the group invoice summary. Every consumer must derive
// its totals from these same filtered records (active reservations only,
// non-"anulado" charges/payments) so the three views can never diverge on
// what a room actually owes.
export type GroupReservationLedgerLine = {
  reservationId: string;
  reservationCode: string;
  guestName: string;
  roomNumber: string;
  status: string;
  nights: number;
  accommodationTotal: number;
  charges: Charge[];
  extrasTotal: number;
  payments: Payment[];
  paymentsTotal: number;
};

// Group Folio consolidated data type
export type GroupFolioData = {
  group: GroupWithDetails;
  groupCharges: GroupCharge[];
  groupChargesTotal: number;
  reservations: Array<{
    reservationId: string;
    guestName: string;
    roomNumber: string;
    nights: number;
    accommodationTotal: number;
    extrasTotal: number;
    paymentsTotal: number;
    balance: number;
  }>;
  groupPayments: GroupPayment[];
  groupPaymentsTotal: number;
  voidMovements: Array<{
    id: string;
    amount: string;
    description: string;
    voidReason: string | null;
    registeredBy: string | null;
    createdAt: Date | null;
    reservationId: string;
    guestName: string;
    roomNumber: string;
  }>;
  voidMovementsTotal: number;
  totals: {
    accommodation: number;
    groupCharges: number;
    extras: number;
    payments: number;
    voids: number;
    balance: number;
  };
  // Facturado/disponible computed by the same fiscal snapshot the group
  // invoice summary uses (server/billing/groupInvoiceScope.ts), so the
  // Folio Grupal can show billing status without ever recomputing it
  // differently. Typed structurally here (not imported) to keep this
  // shared schema file free of server-only billing module dependencies.
  billing: {
    sources: Array<{ id: string; concept: string; destination: string; eligible: number; invoiced: number; available: number }>;
    totals: { eligible: number; invoiced: number; available: number };
    paymentDestinations: Array<{ id: string; concept: string; destination: string; eligible: number; invoiced: number; available: number; invoiceId: number | null }>;
  };
};

// Guest Reviews with Sentiment Analysis
export type SentimentType = "positive" | "neutral" | "negative";
export type ReviewCategory = "service" | "cleanliness" | "location" | "amenities" | "value" | "food" | "staff" | "general";

export const guestReviews = pgTable("guest_reviews", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  reservationId: varchar("reservation_id"),
  guestId: varchar("guest_id").notNull(),
  roomId: varchar("room_id"),
  reviewDate: date("review_date").notNull(),
  source: text("source").notNull().default("direct"),
  rating: integer("rating").notNull(),
  title: text("title"),
  content: text("content").notNull(),
  // Sentiment Analysis Results
  sentiment: text("sentiment").$type<SentimentType>(),
  sentimentScore: decimal("sentiment_score", { precision: 5, scale: 4 }),
  categories: text("categories").array(),
  categoryScores: text("category_scores"),
  keyPhrases: text("key_phrases").array(),
  improvementSuggestions: text("improvement_suggestions").array(),
  analyzedAt: timestamp("analyzed_at"),
  isPublished: text("is_published").default("false"),
  staffResponse: text("staff_response"),
  surveyResponseId: varchar("survey_response_id"),
  guestDisplayName: text("guest_display_name"),
  areaRatings: jsonb("area_ratings").$type<Record<string,number>>().notNull().default({}),
  areaQuestions: jsonb("area_questions").$type<Record<string,string>>().notNull().default({}),
  nps: integer("nps"),
  contactRequested: boolean("contact_requested").notNull().default(false),
  readAt: timestamp("read_at", { withTimezone: true }),
  readBy: text("read_by"),
  followupStatus: text("followup_status").notNull().default("new"),
  assignedTo: text("assigned_to"),
  actionAreas: text("action_areas").array().notNull().default([]),
  respondedAt: timestamp("responded_at"),
  respondedBy: text("responded_by"),
});

export const insertGuestReviewSchema = createInsertSchema(guestReviews).omit({ id: true });
export type InsertGuestReview = z.infer<typeof insertGuestReviewSchema>;
export type GuestReview = typeof guestReviews.$inferSelect;

export type GuestReviewWithDetails = GuestReview & {
  guest: Guest;
  room?: Room;
  reservation?: Reservation;
};

// ==================== EVENTS MODULE ====================

// Event Rooms (Salones de Eventos)
export type EventRoomStatus = "available" | "occupied" | "maintenance" | "reserved";

export const eventRooms = pgTable("event_rooms", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  capacity: integer("capacity").notNull().default(50),
  status: text("status").$type<EventRoomStatus>().notNull().default("available"),
  description: text("description"),
  amenities: text("amenities").array(),
  isActive: text("is_active").default("true"),
});

export const insertEventRoomSchema = createInsertSchema(eventRooms).omit({ id: true }).extend({ componentRoomIds: z.array(z.string()).nullable().optional() });
export type InsertEventRoom = z.infer<typeof insertEventRoomSchema>;
export type EventRoom = typeof eventRooms.$inferSelect & { componentRoomIds?: string[] | null };

// Event Types (Tipos de evento)
export type EventType = "corporate" | "social" | "wedding" | "conference" | "seminar" | "cocktail" | "meeting" | "table_event" | "other";

// Event Status
export type EventStatus = "tentative" | "confirmed" | "in_progress" | "completed" | "cancelled" | "invoiced";

// Events (Eventos)
export const events = pgTable("events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  eventCode: text("event_code").notNull(),
  name: text("name").notNull(),
  eventRoomId: varchar("event_room_id").notNull(),
  eventType: text("event_type").$type<EventType>().notNull().default("corporate"),
  contactName: text("contact_name").notNull(),
  contactPhone: text("contact_phone"),
  contactEmail: text("contact_email"),
  companyId: varchar("company_id"),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  startTime: text("start_time"),
  endTime: text("end_time"),
  attendees: integer("attendees").default(10),
  attendeesAdults: integer("attendees_adults").default(0),
  attendeesYouth: integer("attendees_youth").default(0),
  attendeesChildren: integer("attendees_children").default(0),
  status: text("status").$type<EventStatus>().notNull().default("tentative"),
  notes: text("notes"),
  notasArmado: text("notas_armado"),
  notasCocina: text("notas_cocina"),
  notasMantenimiento: text("notas_mantenimiento"),
  notasHousekeeping: text("notas_housekeeping"),
  receiptType: text("receipt_type"),
  closedAt: timestamp("closed_at"),
  totalAmount: decimal("total_amount", { precision: 10, scale: 2 }),
  totalPaid: decimal("total_paid", { precision: 10, scale: 2 }),
  invoiceId: integer("invoice_id"),
  ncId: integer("nc_id"),
  createdAt: timestamp("created_at").notNull(),
});

export const insertEventSchema = createInsertSchema(events).omit({ id: true }).extend({ eventRoomIds: z.array(z.string()).nullable().optional() });
export type InsertEvent = z.infer<typeof insertEventSchema>;
export type Event = typeof events.$inferSelect & { eventRoomIds?: string[] | null };

// Event Charge Types (Tipos de cargo predefinidos)
export const eventChargeTypes = pgTable("event_charge_types", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  defaultPrice: decimal("default_price", { precision: 10, scale: 2 }),
  isActive: text("is_active").default("true"),
});

export const insertEventChargeTypeSchema = createInsertSchema(eventChargeTypes).omit({ id: true });
export type InsertEventChargeType = z.infer<typeof insertEventChargeTypeSchema>;
export type EventChargeType = typeof eventChargeTypes.$inferSelect;

// Event Charges (Cargos de eventos)
export const eventCharges = pgTable("event_charges", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  eventId: varchar("event_id").notNull(),
  chargeTypeId: varchar("charge_type_id"),
  description: text("description").notNull(),
  quantity: integer("quantity").notNull().default(1),
  unitPrice: decimal("unit_price", { precision: 10, scale: 2 }).notNull(),
  totalAmount: decimal("total_amount", { precision: 10, scale: 2 }).notNull(),
  date: date("date").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull(),
});

export const insertEventChargeSchema = createInsertSchema(eventCharges).omit({ id: true });
export type InsertEventCharge = z.infer<typeof insertEventChargeSchema>;
export type EventCharge = typeof eventCharges.$inferSelect;

// Event Payments (Pagos de eventos)
export const eventPayments = pgTable("event_payments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  eventId: varchar("event_id").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  method: text("method").notNull(),
  isAdvance: text("is_advance").default("false"),
  reservationId: varchar("reservation_id"),
  notes: text("notes"),
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at"),
  status: text("status").notNull().default("active"),
  motivoAnulacion: text("motivo_anulacion"),
  anuladoAt: timestamp("anulado_at"),
  invoiceRef: text("invoice_ref"), // JSON-encoded ARCA invoice result when this advance has a linked factura
});

export const insertEventPaymentSchema = createInsertSchema(eventPayments).omit({ id: true });
export type InsertEventPayment = z.infer<typeof insertEventPaymentSchema>;
export type EventPayment = typeof eventPayments.$inferSelect;

// Event Tables (Mesas de eventos por mesa)
export const eventTables = pgTable("event_tables", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  eventId: varchar("event_id").notNull(),
  tableNumber: integer("table_number").notNull(),
  label: text("label"),
  seats: integer("seats"),
  status: text("status").notNull().default("open"),
  reservationId: varchar("reservation_id"),
  receiptType: text("receipt_type"),
  invoiceId: integer("invoice_id"),
  ncId: integer("nc_id"),
  closedAt: timestamp("closed_at"),
  createdAt: timestamp("created_at"),
});

export const insertEventTableSchema = createInsertSchema(eventTables).omit({ id: true });
export type InsertEventTable = z.infer<typeof insertEventTableSchema>;
export type EventTable = typeof eventTables.$inferSelect;

// Event Table Charges
export const eventTableCharges = pgTable("event_table_charges", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  eventTableId: varchar("event_table_id").notNull(),
  description: text("description").notNull(),
  quantity: integer("quantity").notNull().default(1),
  unitPrice: decimal("unit_price", { precision: 10, scale: 2 }).notNull(),
  total: decimal("total", { precision: 10, scale: 2 }).notNull(),
  createdAt: timestamp("created_at"),
});

export const insertEventTableChargeSchema = createInsertSchema(eventTableCharges).omit({ id: true });
export type InsertEventTableCharge = z.infer<typeof insertEventTableChargeSchema>;
export type EventTableCharge = typeof eventTableCharges.$inferSelect;

// Event Table Payments
export const eventTablePayments = pgTable("event_table_payments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  eventTableId: varchar("event_table_id").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  method: text("method").notNull(),
  isAdvance: text("is_advance").default("false"),
  reservationId: varchar("reservation_id"),
  receiptType: text("receipt_type"),
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at"),
});

export const insertEventTablePaymentSchema = createInsertSchema(eventTablePayments).omit({ id: true });
export type InsertEventTablePayment = z.infer<typeof insertEventTablePaymentSchema>;
export type EventTablePayment = typeof eventTablePayments.$inferSelect;

// Extended Event types
export type EventWithDetails = Event & {
  eventRoom?: EventRoom;
  eventRooms?: EventRoom[];
  company?: Company;
  charges?: EventChargeWithType[];
  payments?: EventPayment[];
};

export type EventChargeWithType = EventCharge & {
  chargeType?: EventChargeType;
};

export type EventTableWithDetails = EventTable & {
  charges: EventTableCharge[];
  payments: EventTablePayment[];
  invoiceRef?: string | null; // formatted as "0001-00000012" when an AFIP factura was emitted
};

// Event Planning types
export type EventPlanningCellStatus = "available" | "event" | "maintenance" | "reserved";

export type EventPlanningData = {
  rooms: EventRoom[];
  days: string[];
  occupancy: Record<string, EventPlanningCellStatus[]>;
  events: Record<string, { id: string; name: string; contactName: string; startDate: string; endDate: string; status: EventStatus; eventType: EventType; startTime?: string | null; endTime?: string | null; attendees?: number | null; eventRoomId?: string; eventRoomIds?: string[] | null }>;
  cellEvents: Record<string, Record<string, string[]>>; // roomId -> date -> event IDs
};

// Conversations and Messages for Chat (AI Integrations)
export const conversations = pgTable("conversations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  createdAt: timestamp("created_at"),
});

export const messages = pgTable("messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  conversationId: varchar("conversation_id").notNull(),
  role: text("role").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("created_at"),
});

// ==================== RESTAURANT MODULE ====================

// Restaurant Areas (Salones)
export type RestaurantAreaType = "indoor" | "outdoor" | "terrace" | "bar" | "private" | "event";

export const restaurantAreas = pgTable("restaurant_areas", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  areaType: text("area_type").$type<RestaurantAreaType>().notNull().default("indoor"),
  capacity: integer("capacity").notNull().default(20),
  hasTables: text("has_tables").default("true"),
  isActive: text("is_active").default("true"),
  displayOrder: integer("display_order").default(0),
  notes: text("notes"),
});

export const insertRestaurantAreaSchema = createInsertSchema(restaurantAreas).omit({ id: true });
export type InsertRestaurantArea = z.infer<typeof insertRestaurantAreaSchema>;
export type RestaurantArea = typeof restaurantAreas.$inferSelect;

// Restaurant Tables
export type TableStatus = "available" | "occupied" | "reserved" | "preloaded";
export type TableShape = "square" | "round" | "rectangular";

export const restaurantTables = pgTable("restaurant_tables", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tableNumber: text("table_number").notNull(),
  areaId: varchar("area_id").notNull(),
  capacity: integer("capacity").notNull().default(4),
  shape: text("shape").$type<TableShape>().default("square"),
  status: text("status").$type<TableStatus>().notNull().default("available"),
  positionX: integer("position_x").default(0),
  positionY: integer("position_y").default(0),
  hasWindow: text("has_window").default("false"),
  isActive: text("is_active").default("true"),
  eventClientName: text("event_client_name"),
  eventClientPhone: text("event_client_phone"),
  eventClientEmail: text("event_client_email"),
  eventSeats: integer("event_seats"),
  eventNotes: text("event_notes"),
  eventAdvanceAmount: decimal("event_advance_amount", { precision: 10, scale: 2 }),
  eventAdvanceMethod: text("event_advance_method"),
  eventAdvanceDate: text("event_advance_date"),
});

export const insertRestaurantTableSchema = createInsertSchema(restaurantTables).omit({ id: true });
export type InsertRestaurantTable = z.infer<typeof insertRestaurantTableSchema>;
export type RestaurantTable = typeof restaurantTables.$inferSelect;

export type RestaurantTableWithArea = RestaurantTable & {
  area: RestaurantArea;
};

// Table Reservations
export type TableReservationStatus = "pending" | "confirmed" | "check_in" | "seated" | "completed" | "cancelled" | "no_show" | "historical";

export const tableReservations = pgTable("table_reservations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tableId: varchar("table_id"),
  areaId: varchar("area_id"),
  guestName: text("guest_name").notNull(),
  guestPhone: text("guest_phone"),
  guestEmail: text("guest_email"),
  partySize: integer("party_size").notNull().default(2),
  reservationDate: date("reservation_date").notNull(),
  reservationTime: text("reservation_time").notNull(),
  status: text("status").$type<TableReservationStatus>().notNull().default("pending"),
  notes: text("notes"),
  clientId: varchar("client_id"),
  cardLast4: text("card_last4"),
  cardHolder: text("card_holder"),
  advanceAmount: decimal("advance_amount", { precision: 10, scale: 2 }).default("0"),
  advanceMethod: text("advance_method"),
  advanceDate: date("advance_date"),
  advanceNotes: text("advance_notes"),
  createdAt: timestamp("created_at").notNull(),
});

export const insertTableReservationSchema = createInsertSchema(tableReservations).omit({ id: true });
export type InsertTableReservation = z.infer<typeof insertTableReservationSchema>;
export type TableReservation = typeof tableReservations.$inferSelect;

export type TableReservationWithTable = TableReservation & {
  table: RestaurantTable | null;
};

// Restaurant Reservation Advances (seña/anticipo con voucher)
export const restaurantReservationAdvances = pgTable("restaurant_reservation_advances", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  reservationId: varchar("reservation_id").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  paymentMethod: text("payment_method").notNull().default("efectivo"),
  voucherNumber: text("voucher_number"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().default(sql`now()`),
  appliedToOrderId: varchar("applied_to_order_id"),
  invoiceId: integer("invoice_id"),
});

export const insertRestaurantReservationAdvanceSchema = createInsertSchema(restaurantReservationAdvances).omit({ id: true, createdAt: true });
export type InsertRestaurantReservationAdvance = z.infer<typeof insertRestaurantReservationAdvanceSchema>;
export type RestaurantReservationAdvance = typeof restaurantReservationAdvances.$inferSelect;

// Menu Categories
export const menuCategories = pgTable("menu_categories", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  displayOrder: integer("display_order").default(0),
  isActive: text("is_active").default("true"),
  isBeverage: boolean("is_beverage").default(false),
});

export const insertMenuCategorySchema = createInsertSchema(menuCategories).omit({ id: true });
export type InsertMenuCategory = z.infer<typeof insertMenuCategorySchema>;
export type MenuCategory = typeof menuCategories.$inferSelect;

// Menu Items
export const menuItems = pgTable("menu_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  categoryId: varchar("category_id").notNull(),
  name: text("name").notNull(),
  description: text("description"),
  price: decimal("price", { precision: 10, scale: 2 }).notNull(),
  preparationTime: integer("preparation_time"),
  isAvailable: text("is_available").default("true"),
  isActive: text("is_active").default("true"),
  isEditable: text("is_editable").default("false"),
  allergens: text("allergens").array(),
  displayOrder: integer("display_order").default(0),
  defaultCourse: integer("default_course"),
  printInKitchen: boolean("print_in_kitchen"), // null = automatic, independent of commercial category
  // Espejo automático en Inventario (inventory_items.item_kind = "plato"). Se crea y
  // sincroniza solo, el usuario no lo edita directamente.
  inventoryItemId: varchar("inventory_item_id"),
});

export const insertMenuItemSchema = createInsertSchema(menuItems).omit({ id: true });
export type InsertMenuItem = z.infer<typeof insertMenuItemSchema>;
export type MenuItem = typeof menuItems.$inferSelect;

export type MenuItemWithCategory = MenuItem & {
  category: MenuCategory;
};

// Restaurant Orders
export type OrderStatus = "open" | "in_progress" | "served" | "closed" | "cancelled";
export type OrderType = "dine_in" | "room_service" | "takeaway";

export type ReceiptType = "ticket" | "factura_a" | "factura_b" | "factura_c" | "nota_credito";
export type RestaurantPaymentMethod = "efectivo" | "tarjeta_debito" | "tarjeta_credito" | "transferencia" | "cuenta_habitacion" | "mercadopago" | "pedidos_ya";

export const restaurantOrders = pgTable("restaurant_orders", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  orderNumber: text("order_number").notNull(),
  tableId: varchar("table_id"),
  areaId: varchar("area_id"),
  reservationId: varchar("reservation_id"),
  guestId: varchar("guest_id"),
  orderType: text("order_type").$type<OrderType>().notNull().default("dine_in"),
  status: text("status").$type<OrderStatus>().notNull().default("open"),
  covers: integer("covers").default(1),
  waiterName: text("waiter_name"),
  orderLabel: text("order_label"),
  activeCourse: integer("active_course").default(1),
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).default("0"),
  tax: decimal("tax", { precision: 10, scale: 2 }).default("0"),
  total: decimal("total", { precision: 10, scale: 2 }).default("0"),
  notes: text("notes"),
  cancellationReason: text("cancellation_reason"),
  openedAt: timestamp("opened_at").notNull(),
  closedAt: timestamp("closed_at"),
  chargedToRoom: text("charged_to_room").default("false"),
  roomNumber: text("room_number"),
  receiptType: text("receipt_type").$type<ReceiptType>(),
  paymentMethod: text("payment_method").$type<RestaurantPaymentMethod>(),
  cuentaPedida: boolean("cuenta_pedida").notNull().default(false),
});

export const insertRestaurantOrderSchema = createInsertSchema(restaurantOrders).omit({ id: true });
export type InsertRestaurantOrder = z.infer<typeof insertRestaurantOrderSchema>;
export type RestaurantOrder = typeof restaurantOrders.$inferSelect;

// Mozos eventuales: personal ocasional sin usuario del sistema (sin login,
// sin email). restaurant_orders.waiter_name ya es un snapshot de texto libre
// (no una FK a system_users), así que estos solo alimentan el selector de
// mozo con un nombre. La disponibilidad para nuevas mesas se limita al turno
// de Restaurante en que se registran; los registros anteriores se conservan.
export const eventualWaiters = pgTable("eventual_waiters", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  fullName: text("full_name").notNull(),
  isActive: text("is_active").notNull().default("true"),
  cashShiftId: varchar("cash_shift_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertEventualWaiterSchema = createInsertSchema(eventualWaiters).omit({ id: true, createdAt: true });
export type InsertEventualWaiter = z.infer<typeof insertEventualWaiterSchema>;
export type EventualWaiter = typeof eventualWaiters.$inferSelect;

// Order Items
export type OrderItemStatus = "pending" | "preparing" | "ready" | "served" | "cancelled" | "waiting_course";

export const orderItems = pgTable("order_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  orderId: varchar("order_id").notNull(),
  menuItemId: varchar("menu_item_id").notNull(),
  quantity: integer("quantity").notNull().default(1),
  unitPrice: decimal("unit_price", { precision: 10, scale: 2 }).notNull(),
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).notNull(),
  status: text("status").$type<OrderItemStatus>().notNull().default("pending"),
  course: integer("course").default(1),
  notes: text("notes"),
  sentAt: timestamp("sent_at"),
  paid: boolean("paid").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertOrderItemSchema = createInsertSchema(orderItems).omit({ id: true });
export type InsertOrderItem = z.infer<typeof insertOrderItemSchema>;
export type OrderItem = typeof orderItems.$inferSelect;

export type OrderItemWithMenuItem = OrderItem & {
  menuItem: MenuItem;
};

export type RestaurantOrderWithDetails = RestaurantOrder & {
  table?: RestaurantTableWithArea;
  area?: RestaurantArea;
  guest?: Guest;
  items: OrderItemWithMenuItem[];
};

// Order Splits (bill splitting)
export const orderSplits = pgTable("order_splits", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  orderId: varchar("order_id").notNull(),
  splitNumber: integer("split_number").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  method: text("method").$type<RestaurantPaymentMethod>(),
  receiptType: text("receipt_type").$type<ReceiptType>(),
  isPaid: text("is_paid").default("false"),
  paidAt: timestamp("paid_at"),
  createdAt: timestamp("created_at"),
});

export const insertOrderSplitSchema = createInsertSchema(orderSplits).omit({ id: true });
export type InsertOrderSplit = z.infer<typeof insertOrderSplitSchema>;
export type OrderSplit = typeof orderSplits.$inferSelect;

// Restaurant Time Slots (configurable reservation turns)
export const restaurantTimeSlots = pgTable("restaurant_time_slots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  time: text("time").notNull(),
  label: text("label"),
  isActive: text("is_active").default("true"),
  displayOrder: integer("display_order").default(0),
  areaId: varchar("area_id"),
});

export const insertRestaurantTimeSlotSchema = createInsertSchema(restaurantTimeSlots).omit({ id: true });
export type InsertRestaurantTimeSlot = z.infer<typeof insertRestaurantTimeSlotSchema>;
export type RestaurantTimeSlot = typeof restaurantTimeSlots.$inferSelect;

// Recipes (ingredients per dish, or standalone base "elaboraciones")
export const recipes = pgTable("recipes", {
  isActive: text("is_active").notNull().default("true"),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  menuItemId: varchar("menu_item_id"),   // nullable — null when isBase=true
  notes: text("notes"),
  // Elaboraciones base (sub-recipes / intermediate productions)
  isBase: boolean("is_base").default(false),   // true = standalone elaboración not tied to a menu item
  name: text("name"),                          // display name (used when isBase=true)
  productionUnit: text("production_unit"),     // e.g. "ml", "g", "porciones", "kg"
  productionYield: decimal("production_yield", { precision: 10, scale: 3 }), // qty produced per batch
  // Marca esta Elaboración Base como "producible": tiene un artículo de
  // Inventario propio que recibe stock real cada vez que se registra una
  // corrida en la pestaña Producción (server/production.ts). Nulo = la
  // elaboración sigue siendo puramente virtual, expandida recursivamente
  // recién al vender un plato que la usa (comportamiento de siempre).
  outputInventoryItemId: varchar("output_inventory_item_id"),
});

export const insertRecipeSchema = createInsertSchema(recipes).omit({ id: true });
export type InsertRecipe = z.infer<typeof insertRecipeSchema>;
export type Recipe = typeof recipes.$inferSelect;

// Recipe Ingredients
export const recipeIngredients = pgTable("recipe_ingredients", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  recipeId: varchar("recipe_id").notNull(),
  inventoryItemId: varchar("inventory_item_id"),  // link to raw material in inventory
  subRecipeId: varchar("sub_recipe_id"),           // OR link to a base elaboración recipe
  ingredientName: text("ingredient_name").notNull(),
  quantity: decimal("quantity", { precision: 10, scale: 3 }).notNull(),
  unit: text("unit").notNull(),
  unitCost: decimal("unit_cost", { precision: 10, scale: 2 }).default("0"),
  warehouseId: varchar("warehouse_id"),
  // Merma: % de desperdicio en el proceso (ej: 10 = 10%).
  // La cantidad bruta real = quantity / (1 - merma/100).
  merma: decimal("merma", { precision: 5, scale: 2 }),
});

export const insertRecipeIngredientSchema = createInsertSchema(recipeIngredients).omit({ id: true });
export type InsertRecipeIngredient = z.infer<typeof insertRecipeIngredientSchema>;
export type RecipeIngredient = typeof recipeIngredients.$inferSelect;

export type RecipeWithIngredients = Recipe & {
  menuItem?: MenuItem;
  ingredients: RecipeIngredient[];
};

// Producción: corridas reales de una Elaboración Base "producible" (ver
// recipes.outputInventoryItemId). A diferencia de una Elaboración Base común
// (virtual, se expande recursivamente recién al vender un plato), acá se
// registra un lote físico real: se descuenta stock de los insumos
// efectivamente usados (pueden diferir de la fórmula teórica — merma real) y
// se suma stock al artículo producido, con su costo unitario recalculado.
export const productionRuns = pgTable("production_runs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  date: date("date").notNull(),
  recipeId: varchar("recipe_id").notNull(),               // la Elaboración Base usada como fórmula
  outputInventoryItemId: varchar("output_inventory_item_id").notNull(),
  outputQuantity: decimal("output_quantity", { precision: 10, scale: 3 }).notNull(), // cantidad real obtenida
  outputUnitCost: decimal("output_unit_cost", { precision: 10, scale: 4 }).notNull().default("0"),
  totalCost: decimal("total_cost", { precision: 10, scale: 2 }).notNull().default("0"),
  // Snapshot de los insumos consumidos en esta corrida (cantidad teórica vs.
  // real, costo al momento): [{ingredientName, inventoryItemId, subRecipeId,
  // unit, quantityFormula, quantityActual, unitCost, totalCost}, ...]
  inputs: jsonb("inputs").notNull(),
  // Avisos no bloqueantes de insumos sin stock suficiente al momento de
  // registrar la corrida: [{itemName, required, available}, ...]
  warnings: jsonb("warnings"),
  notes: text("notes"),
  registeredBy: text("registered_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  dateIdx: index("production_runs_date_idx").on(table.date),
  outputItemIdx: index("production_runs_output_item_idx").on(table.outputInventoryItemId),
}));

export const insertProductionRunSchema = createInsertSchema(productionRuns).omit({ id: true, createdAt: true });
export type InsertProductionRun = z.infer<typeof insertProductionRunSchema>;
export type ProductionRun = typeof productionRuns.$inferSelect;

// ==================== INVENTORY MODULE ====================

// Item Categories (for inventory)
export type InventoryArea = InventoryAreaKey;

export const itemCategories = pgTable("item_categories", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  parentId: varchar("parent_id"),
  area: text("area").$type<InventoryArea>().notNull().default("general"),
  isActive: text("is_active").default("true"),
  isGroup: boolean("is_group").notNull().default(false),
  // Cuenta Contable de Gasto que sugiere esta categoría al cargar una compra
  // (ver purchase-invoices: auto-sugerencia de cuentaContableId por artículo).
  accountId: integer("account_id").references(() => accountingAccounts.id),
});

export const insertItemCategorySchema = createInsertSchema(itemCategories).omit({ id: true });
export type InsertItemCategory = z.infer<typeof insertItemCategorySchema>;
export type ItemCategory = typeof itemCategories.$inferSelect;

// Inventory Items (Articulos)
export type UnitType = "unidad" | "kg" | "g" | "litro" | "ml" | "caja" | "paquete" | "docena";

// Clasificación del artículo: materia prima (se usa como ingrediente de recetas),
// venta directa (se vende tal cual, ej. agua embotellada) o plato (espejo de un
// menu_item del restaurante, generado y mantenido automáticamente por el sistema).
export type ItemKind = "materia_prima" | "venta_directa" | "plato" | "activo_fijo" | "semielaborado";

// Clasificación ABC/Pareto manual, independiente de "importancia operativa":
// un artículo barato (sal, detergente) puede ser clase C por valor y a la vez
// imprescindible. No se usa para ocultar ni filtrar alertas de stock.
export type AbcClass = "A" | "B" | "C";

export const brands = pgTable("brands", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  isActive: text("is_active").default("true"),
});

export const insertBrandSchema = createInsertSchema(brands).omit({ id: true });
export type InsertBrand = z.infer<typeof insertBrandSchema>;
export type Brand = typeof brands.$inferSelect;

export const inventoryItems = pgTable("inventory_items", {
  unitCorrectionPending: boolean("unit_correction_pending").notNull().default(false),
  unitCorrectionNote: text("unit_correction_note"),
  purchaseEnabled: boolean("purchase_enabled").notNull().default(true),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sku: text("sku").unique(),
  name: text("name").notNull(),
  description: text("description"),
  categoryId: varchar("category_id"),
  brandId: varchar("brand_id").references(() => brands.id),
  unit: text("unit").$type<UnitType>().notNull().default("unidad"),
  costPrice: decimal("cost_price", { precision: 10, scale: 2 }).default("0"),
  minStock: decimal("min_stock", { precision: 10, scale: 3 }).default("0"),
  maxStock: decimal("max_stock", { precision: 10, scale: 3 }),
  // Umbral de ruptura, distinto del mínimo: un artículo puede estar por
  // debajo del mínimo (reponer pronto) sin estar en crítico (reponer ya).
  criticalStock: decimal("critical_stock", { precision: 10, scale: 3 }),
  currentStock: decimal("current_stock", { precision: 10, scale: 3 }).default("0"),
  location: text("location"),
  isActive: text("is_active").default("true"),
  itemKind: text("item_kind").$type<ItemKind>().notNull().default("venta_directa"),
  abcClass: text("abc_class").$type<AbcClass>(),
  // Alícuota de IVA habitual del artículo ("2.5"|"5"|"10.5"|"21"|"27"|"exento"|"no_gravado"),
  // para precargar el renglón de la factura de Compras sin tener que elegirla cada vez.
  ivaRate: text("iva_rate"),
});

export const insertInventoryItemSchema = createInsertSchema(inventoryItems).omit({ id: true, unitCorrectionPending: true, unitCorrectionNote: true });
export type InsertInventoryItem = z.infer<typeof insertInventoryItemSchema>;
export type InventoryItem = typeof inventoryItems.$inferSelect;

export type InventoryItemWithDetails = InventoryItem & {
  category?: ItemCategory;
  brand?: Brand;
  suppliers?: Array<Pick<AccountingSupplier, "id" | "razonSocial" | "cuit"> & { isPreferred: boolean }>;
};

// Stock Movements (Movimientos de Stock)
export type MovementType = "entrada" | "salida" | "ajuste" | "transferencia" | "consumo";

export const stockMovements = pgTable("stock_movements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  itemId: varchar("item_id").notNull(),
  movementType: text("movement_type").$type<MovementType>().notNull(),
  quantity: decimal("quantity", { precision: 10, scale: 3 }).notNull(),
  previousStock: decimal("previous_stock", { precision: 10, scale: 3 }).notNull(),
  newStock: decimal("new_stock", { precision: 10, scale: 3 }).notNull(),
  unitCost: decimal("unit_cost", { precision: 10, scale: 2 }),
  reference: text("reference"),
  notes: text("notes"),
  sourceType: text("source_type"),
  sourceId: varchar("source_id"),
  createdAt: timestamp("created_at").notNull(),
  createdBy: text("created_by"),
  warehouseId: varchar("warehouse_id"),
  toWarehouseId: varchar("to_warehouse_id"),
});

export const insertStockMovementSchema = createInsertSchema(stockMovements).omit({ id: true });
export type InsertStockMovement = z.infer<typeof insertStockMovementSchema>;
export type StockMovement = typeof stockMovements.$inferSelect;

export type StockMovementWithItem = StockMovement & {
  item: InventoryItem;
};

// ==================== WAREHOUSES (Depósitos) ====================

export const inventoryWarehouses = pgTable("inventory_warehouses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  area: text("area").$type<InventoryArea>().notNull().default("general"),
  isActive: text("is_active").default("true"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertInventoryWarehouseSchema = createInsertSchema(inventoryWarehouses).omit({ id: true, createdAt: true });
export type InsertInventoryWarehouse = z.infer<typeof insertInventoryWarehouseSchema>;
export type InventoryWarehouse = typeof inventoryWarehouses.$inferSelect;

// Stock per Warehouse (Stock por depósito)
export const warehouseStock = pgTable("warehouse_stock", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  warehouseId: varchar("warehouse_id").notNull(),
  itemId: varchar("item_id").notNull(),
  currentStock: decimal("current_stock", { precision: 10, scale: 3 }).default("0"),
  updatedAt: timestamp("updated_at").defaultNow(),
}, (table) => ({
  // El upsert de /api/inventory/transfer (server/routes/inventory.ts) depende
  // de este índice para su ON CONFLICT (warehouse_id, item_id).
  warehouseItemUnique: uniqueIndex("warehouse_stock_warehouse_item_idx").on(table.warehouseId, table.itemId),
}));

export const insertWarehouseStockSchema = createInsertSchema(warehouseStock).omit({ id: true, updatedAt: true });
export type InsertWarehouseStock = z.infer<typeof insertWarehouseStockSchema>;
export type WarehouseStock = typeof warehouseStock.$inferSelect;

export type WarehouseStockWithDetails = WarehouseStock & {
  warehouse: InventoryWarehouse;
  item: InventoryItem;
};

// Item Price History (Historial de precios)
export const itemPriceHistory = pgTable("item_price_history", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  itemId: varchar("item_id").notNull(),
  price: decimal("price", { precision: 10, scale: 2 }).notNull(),
  recordedAt: timestamp("recorded_at").defaultNow(),
  source: text("source").default("manual"),
  notes: text("notes"),
});

export const insertItemPriceHistorySchema = createInsertSchema(itemPriceHistory).omit({ id: true, recordedAt: true });
export type InsertItemPriceHistory = z.infer<typeof insertItemPriceHistorySchema>;
export type ItemPriceHistory = typeof itemPriceHistory.$inferSelect;

// Purchase Orders (Ordenes de Compra)
export type PurchaseOrderStatus = "draft" | "sent" | "partial" | "received" | "cancelled";

export const purchaseOrders = pgTable("purchase_orders", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  orderNumber: text("order_number").notNull(),
  supplierId: integer("supplier_id").references(() => accountingSuppliers.id),
  status: text("status").$type<PurchaseOrderStatus>().notNull().default("draft"),
  subtotal: decimal("subtotal", { precision: 12, scale: 2 }).default("0"),
  tax: decimal("tax", { precision: 12, scale: 2 }).default("0"),
  total: decimal("total", { precision: 12, scale: 2 }).default("0"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull(),
  expectedDate: date("expected_date"),
  receivedAt: timestamp("received_at"),
});

export const insertPurchaseOrderSchema = createInsertSchema(purchaseOrders).omit({ id: true });
export type InsertPurchaseOrder = z.infer<typeof insertPurchaseOrderSchema>;
export type PurchaseOrder = typeof purchaseOrders.$inferSelect;

// Purchase Order Items
export const purchaseOrderItems = pgTable("purchase_order_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  purchaseOrderId: varchar("purchase_order_id").notNull(),
  itemId: varchar("item_id").notNull(),
  quantity: integer("quantity").notNull(),
  unitCost: decimal("unit_cost", { precision: 10, scale: 2 }).notNull(),
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).notNull(),
  receivedQuantity: integer("received_quantity").default(0),
});

export const insertPurchaseOrderItemSchema = createInsertSchema(purchaseOrderItems).omit({ id: true });
export type InsertPurchaseOrderItem = z.infer<typeof insertPurchaseOrderItemSchema>;
export type PurchaseOrderItem = typeof purchaseOrderItems.$inferSelect;

export type PurchaseOrderWithDetails = PurchaseOrder & {
  supplier: AccountingSupplier;
  items: (PurchaseOrderItem & { item: InventoryItem })[];
};

// =====================
// SPA MODULE
// =====================

// SPA Cabins (Gabinetes)
export const spaCabins = pgTable("spa_cabins", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  isActive: text("is_active").default("true"),
  resourceType: text("resource_type"),
});

export const insertSpaCabinSchema = createInsertSchema(spaCabins).omit({ id: true });
export type InsertSpaCabin = z.infer<typeof insertSpaCabinSchema>;
export type SpaCabin = typeof spaCabins.$inferSelect;

// SPA Treatment Categories
export const spaTreatmentCategories = pgTable("spa_treatment_categories", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  sortOrder: integer("sort_order").default(0),
});

export const insertSpaTreatmentCategorySchema = createInsertSchema(spaTreatmentCategories).omit({ id: true });
export type InsertSpaTreatmentCategory = z.infer<typeof insertSpaTreatmentCategorySchema>;
export type SpaTreatmentCategory = typeof spaTreatmentCategories.$inferSelect;

// SPA Treatments
export const spaTreatments = pgTable("spa_treatments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  categoryId: varchar("category_id"),
  name: text("name").notNull(),
  description: text("description"),
  durationMinutes: integer("duration_minutes").notNull().default(60),
  price: decimal("price", { precision: 10, scale: 2 }).notNull().default("0"),
  isActive: text("is_active").default("true"),
  isCircuit: boolean("is_circuit").notNull().default(false),
});

export const insertSpaTreatmentSchema = createInsertSchema(spaTreatments).omit({ id: true });
export type InsertSpaTreatment = z.infer<typeof insertSpaTreatmentSchema>;
export type SpaTreatment = typeof spaTreatments.$inferSelect;

// Default resource slots required by a circuit. Staff may adjust the cabin
// and time when booking, while duration and ordering come from this template.
// Each row is exactly one kind of resource: a gabinete (defaultCabinId) or a
// plain treatment bundled into the circuit, like a massage (resourceTreatmentId)
// — never both. Which kind a row is gets fixed here at template time; only the
// specific cabin/treatment and its time may change when actually booking.
export const spaTreatmentResources = pgTable("spa_treatment_resources", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  treatmentId: varchar("treatment_id").notNull().references(() => spaTreatments.id, { onDelete: "cascade" }),
  defaultCabinId: varchar("default_cabin_id").references(() => spaCabins.id, { onDelete: "restrict" }),
  resourceTreatmentId: varchar("resource_treatment_id").references(() => spaTreatments.id, { onDelete: "restrict" }),
  durationMinutes: integer("duration_minutes").notNull().default(30),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const insertSpaTreatmentResourceSchema = createInsertSchema(spaTreatmentResources).omit({ id: true });
export type InsertSpaTreatmentResource = z.infer<typeof insertSpaTreatmentResourceSchema>;
export type SpaTreatmentResource = typeof spaTreatmentResources.$inferSelect;

// SPA Professionals
export const spaProfessionals = pgTable("spa_professionals", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  lastName: text("last_name"),
  isActive: text("is_active").default("true"),
});

export const insertSpaProfessionalSchema = createInsertSchema(spaProfessionals).omit({ id: true });
export type InsertSpaProfessional = z.infer<typeof insertSpaProfessionalSchema>;
export type SpaProfessional = typeof spaProfessionals.$inferSelect;

// SPA Clients
export const spaClients = pgTable("spa_clients", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  tipoPersona: text("tipo_persona").default("fisica"),
  firstName: text("first_name").notNull(),
  lastName: text("last_name"),
  phone: text("phone"),
  email: text("email"),
  notes: text("notes"),
  documentType: text("document_type"),
  documentNumber: text("document_number"),
  cuilCuit: text("cuil_cuit"),
  vatCondition: text("vat_condition"),
  direccion: text("direccion"),
  provincia: text("provincia"),
  localidad: text("localidad"),
  codigoPostal: text("codigo_postal"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertSpaClientSchema = createInsertSchema(spaClients).omit({ id: true, createdAt: true });
export type InsertSpaClient = z.infer<typeof insertSpaClientSchema>;
export type SpaClient = typeof spaClients.$inferSelect;

// SPA Appointments (Turnos)
export type SpaAppointmentStatus = "pending" | "confirmed" | "in_progress" | "completed" | "cancelled" | "no_show";

export const spaAppointments = pgTable("spa_appointments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  cabinId: varchar("cabin_id").notNull(),
  treatmentId: varchar("treatment_id").notNull(),
  professionalId: varchar("professional_id"),
  guestId: varchar("guest_id"),
  guestName: text("guest_name").notNull(),
  guestLastName: text("guest_last_name"),
  guestPhone: text("guest_phone"),
  guestEmail: text("guest_email"),
  reservationId: varchar("reservation_id"),
  appointmentDate: date("appointment_date").notNull(),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  status: text("status").$type<SpaAppointmentStatus>().notNull().default("pending"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull(),
  // Presente solo cuando el turno se generó reclamando una unidad de una
  // venta anticipada ("Turnos vendidos") — permite avisarle a esa venta
  // cuando el turno efectivamente se presta (ver quantityUsed).
  soldTreatmentSaleId: varchar("sold_treatment_sale_id").references(() => spaTreatmentSales.id),
});

export const insertSpaAppointmentSchema = createInsertSchema(spaAppointments).omit({ id: true });
export type InsertSpaAppointment = z.infer<typeof insertSpaAppointmentSchema>;
export type SpaAppointment = typeof spaAppointments.$inferSelect;

// Concrete resource reservations created for a circuit appointment.
// They do not create charges: the parent appointment remains the financial source.
// Same cabin-xor-treatment shape as spaTreatmentResources above; a treatment
// resource (e.g. a massage bundled into the circuit) has no cabinId, since it
// isn't a room booking and today carries no staff-availability check either.
export const spaAppointmentResources = pgTable("spa_appointment_resources", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  appointmentId: varchar("appointment_id").notNull().references(() => spaAppointments.id, { onDelete: "cascade" }),
  cabinId: varchar("cabin_id").references(() => spaCabins.id, { onDelete: "restrict" }),
  resourceTreatmentId: varchar("resource_treatment_id").references(() => spaTreatments.id, { onDelete: "restrict" }),
  startTime: text("start_time").notNull(),
  endTime: text("end_time").notNull(),
  durationMinutes: integer("duration_minutes").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertSpaAppointmentResourceSchema = createInsertSchema(spaAppointmentResources).omit({ id: true, createdAt: true });
export type InsertSpaAppointmentResource = z.infer<typeof insertSpaAppointmentResourceSchema>;
export type SpaAppointmentResource = typeof spaAppointmentResources.$inferSelect;

export type SpaAppointmentWithDetails = SpaAppointment & {
  cabin: SpaCabin;
  treatment: SpaTreatment;
  resourceReservations?: Array<SpaAppointmentResource & { cabin?: SpaCabin }>;
};

// SPA Account (Cuenta SPA - similar to restaurant orders)
export type SpaAccountStatus = "open" | "closed" | "cancelled";

export const spaAccounts = pgTable("spa_accounts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  appointmentId: varchar("appointment_id").notNull(),
  guestName: text("guest_name").notNull(),
  reservationId: varchar("reservation_id"),
  status: text("status").$type<SpaAccountStatus>().notNull().default("open"),
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).default("0"),
  total: decimal("total", { precision: 10, scale: 2 }).default("0"),
  totalPaid: decimal("total_paid", { precision: 10, scale: 2 }).default("0"),
  receiptType: text("receipt_type"),
  notes: text("notes"),
  openedAt: timestamp("opened_at").notNull(),
  closedAt: timestamp("closed_at"),
  closedBy: text("closed_by"),
  chargedTo: text("charged_to"),
  invoiceId: integer("invoice_id"),
  ncId: integer("nc_id"),
});


export const insertSpaAccountSchema = createInsertSchema(spaAccounts).omit({ id: true });
export type InsertSpaAccount = z.infer<typeof insertSpaAccountSchema>;
export type SpaAccount = typeof spaAccounts.$inferSelect;

// SPA Account Items (Cargos en cuenta SPA)
export const spaAccountItems = pgTable("spa_account_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  accountId: varchar("account_id").notNull(),
  description: text("description").notNull(),
  quantity: integer("quantity").notNull().default(1),
  unitPrice: decimal("unit_price", { precision: 10, scale: 2 }).notNull(),
  subtotal: decimal("subtotal", { precision: 10, scale: 2 }).notNull(),
  itemType: text("item_type").notNull().default("treatment"),
  // Solo presente cuando itemType es "product" (un artículo de venta_directa
  // del inventario del SPA, como cremas o bebidas) — a diferencia de un
  // concepto (cochera, media pensión), un producto descuenta stock al venderse.
  inventoryItemId: varchar("inventory_item_id"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull(),
});

export const insertSpaAccountItemSchema = createInsertSchema(spaAccountItems).omit({ id: true });
export type InsertSpaAccountItem = z.infer<typeof insertSpaAccountItemSchema>;
export type SpaAccountItem = typeof spaAccountItems.$inferSelect;

// "Turnos vendidos": un comprobante puede vender un tratamiento antes de que
// exista un turno (venta anticipada, regalo, paquete). Este registro es el
// puente entre esa línea del comprobante y el/los turnos que después se
// generen para consumirla — spa_accounts sigue exigiendo un appointmentId,
// así que la venta vive acá hasta que se le asigna uno.
export type SpaTreatmentSaleStatus = "pendiente" | "parcial" | "programado" | "utilizado" | "vencido" | "cancelado";

export const spaTreatmentSales = pgTable("spa_treatment_sales", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  salesInvoiceId: integer("sales_invoice_id").notNull(),
  invoiceItemIndex: integer("invoice_item_index").notNull(),
  treatmentId: varchar("treatment_id").notNull().references(() => spaTreatments.id, { onDelete: "restrict" }),
  buyerName: text("buyer_name").notNull(),
  quantityPurchased: integer("quantity_purchased").notNull(),
  quantityScheduled: integer("quantity_scheduled").notNull().default(0),
  quantityUsed: integer("quantity_used").notNull().default(0),
  unitPriceFrozen: decimal("unit_price_frozen", { precision: 10, scale: 2 }).notNull(),
  status: text("status").$type<SpaTreatmentSaleStatus>().notNull().default("pendiente"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertSpaTreatmentSaleSchema = createInsertSchema(spaTreatmentSales).omit({ id: true, createdAt: true });
export type InsertSpaTreatmentSale = z.infer<typeof insertSpaTreatmentSaleSchema>;
export type SpaTreatmentSale = typeof spaTreatmentSales.$inferSelect;

export const treatmentSupplies = pgTable("treatment_supplies", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  treatmentId: varchar("treatment_id").notNull(),
  inventoryItemId: varchar("inventory_item_id").notNull(),
  quantity: decimal("quantity", { precision: 10, scale: 3 }).notNull(),
  unit: text("unit").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertTreatmentSupplySchema = createInsertSchema(treatmentSupplies).omit({ id: true, createdAt: true });
export type InsertTreatmentSupply = z.infer<typeof insertTreatmentSupplySchema>;
export type TreatmentSupply = typeof treatmentSupplies.$inferSelect;

// "venta_previa": el tratamiento ya fue facturado y cobrado antes de existir
// el turno (ver "Turnos vendidos"/spa_treatment_sales) — no es un cobro nuevo.
export type SpaPaymentMethod = "cash" | "debit_card" | "credit_card" | "transfer" | "mercadopago" | "room_charge" | "cuenta_corriente" | "venta_previa" | "gift_voucher";

export const spaPayments = pgTable("spa_payments", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  accountId: varchar("account_id").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  method: text("method").$type<SpaPaymentMethod>().notNull(),
  isAdvance: text("is_advance").default("false"),
  appointmentId: varchar("appointment_id"),
  reservationId: varchar("reservation_id"),
  // Solo presente cuando method es "gift_voucher" — permite liberar la
  // aplicación exacta si este pago puntual se anula, en vez de asumir que
  // hay una sola aplicación viva contra la cuenta.
  voucherId: varchar("voucher_id"),
  notes: text("notes"),
  createdAt: timestamp("created_at").notNull(),
  status: text("status").notNull().default("active"),
  motivoAnulacion: text("motivo_anulacion"),
  anuladoAt: timestamp("anulado_at"),
});

export const insertSpaPaymentSchema = createInsertSchema(spaPayments).omit({ id: true });
export type InsertSpaPayment = z.infer<typeof insertSpaPaymentSchema>;
export type SpaPayment = typeof spaPayments.$inferSelect;

export type SpaAccountWithItems = SpaAccount & {
  items: SpaAccountItem[];
  payments: SpaPayment[];
  appointment?: SpaAppointmentWithDetails;
};

// ============== MAINTENANCE MODULE ==============

// Maintenance Staff (Personal de Mantenimiento)
export const maintenanceStaff = pgTable("maintenance_staff", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  phone: text("phone"),
  email: text("email"),
  specialty: text("specialty"),
  isActive: text("is_active").default("true"),
});

export const insertMaintenanceStaffSchema = createInsertSchema(maintenanceStaff).omit({ id: true });
export type InsertMaintenanceStaff = z.infer<typeof insertMaintenanceStaffSchema>;
export type MaintenanceStaff = typeof maintenanceStaff.$inferSelect;

// Work Order types
export type WorkOrderPriority = "low" | "medium" | "high" | "urgent";
export type WorkOrderStatus = "pending" | "assigned" | "in_progress" | "completed" | "cancelled";
export type WorkOrderCategory = "plumbing" | "electrical" | "hvac" | "furniture" | "cleaning" | "appliances" | "structure" | "general";

// Work Orders (Ordenes de Trabajo)
export const workOrders = pgTable("work_orders", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  orderCode: text("order_code").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  roomId: varchar("room_id"),
  location: text("location"),
  category: text("category").$type<WorkOrderCategory>().notNull().default("general"),
  priority: text("priority").$type<WorkOrderPriority>().notNull().default("medium"),
  status: text("status").$type<WorkOrderStatus>().notNull().default("pending"),
  assignedToId: varchar("assigned_to_id"),
  reportedBy: text("reported_by"),
  reportedAt: timestamp("reported_at").notNull(),
  scheduledDate: date("scheduled_date"),
  completedAt: timestamp("completed_at"),
  completedBy: text("completed_by"),
  estimatedCost: decimal("estimated_cost", { precision: 10, scale: 2 }),
  actualCost: decimal("actual_cost", { precision: 10, scale: 2 }),
  notes: text("notes"),
});

export const insertWorkOrderSchema = createInsertSchema(workOrders).omit({ id: true });
export type InsertWorkOrder = z.infer<typeof insertWorkOrderSchema>;
export type WorkOrder = typeof workOrders.$inferSelect;

export type WorkOrderWithDetails = WorkOrder & {
  room?: Room;
  assignedTo?: { id: string; name: string };
  maintenanceBlock?: MaintenanceBlock;
  maintenanceBlocks?: MaintenanceBlock[];
};

// Maintenance Room Blocks (bloqueos de habitación por mantenimiento con fechas)
export const maintenanceBlocks = pgTable("maintenance_blocks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  workOrderId: varchar("work_order_id"),
  roomId: varchar("room_id").notNull(),
  blockFrom: date("block_from").notNull(),
  blockTo: date("block_to").notNull(),
  blockedBy: text("blocked_by").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertMaintenanceBlockSchema = createInsertSchema(maintenanceBlocks).omit({ id: true, createdAt: true });
export type InsertMaintenanceBlock = z.infer<typeof insertMaintenanceBlockSchema>;
export type MaintenanceBlock = typeof maintenanceBlocks.$inferSelect;

// ============== ADMINISTRATION MODULE ==============

// System User Roles (extends existing UserRole with admin roles)
export type SystemUserRole = `custom_${string}` | "admin" | "manager" | "ama_de_llaves" | "reception" | "housekeeping" | "maintenance" | "restaurant" | "spa" | "events" | "resp_deposito" | "resp_administracion" | "responsable_area" | "jefe_recepcion" | "comercial";

// System Users (Usuarios del Sistema)
export const systemUsers = pgTable("system_users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password"),
  email: text("email").notNull(),
  fullName: text("full_name").notNull(),
  role: text("role").$type<SystemUserRole>().notNull().default("reception"),
  department: text("department"),
  phone: text("phone"),
  isActive: text("is_active").default("true"),
  // Independiente del rol: quién aparece como mozo en Restaurant. Antes era
  // puramente role === "restaurant", pero eso mezclaba mozos con cocina
  // (mismo rol) y no dejaba sumar gente de otras áreas que también atiende
  // mesas. NULL hasta que corre la migración de backfill (ver server/migrate.ts).
  esMozo: text("es_mozo"),
  lastLogin: timestamp("last_login"),
  createdAt: timestamp("created_at").notNull(),
  lockedAt: timestamp("locked_at"),
  lockReason: text("lock_reason"),
  lockPermanent: text("lock_permanent").default("false"),
  failedLoginCount: integer("failed_login_count").default(0),
  // Verificación en dos pasos (TOTP), opcional por usuario. El secreto viaja
  // siempre cifrado (ver server/totp.ts) — nunca en texto plano en la base.
  totpEnabled: text("totp_enabled").notNull().default("false"),
  totpSecretEncrypted: text("totp_secret_encrypted"),
  // JSON de códigos de respaldo, cada uno con hash bcrypt — se van
  // eliminando del arreglo a medida que se consumen.
  totpBackupCodes: text("totp_backup_codes"),
});

export const failedLoginAttempts = pgTable("failed_login_attempts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull(),
  ipAddress: text("ip_address").notNull(),
  timestamp: timestamp("timestamp").notNull().defaultNow(),
  status: text("status").notNull().default("FAILED"),
  detail: text("detail"),
  userAgent: text("user_agent"),
  sessionId: text("session_id"),
});

export const insertSystemUserSchema = createInsertSchema(systemUsers).omit({ id: true });
export type InsertSystemUser = z.infer<typeof insertSystemUserSchema>;
export type SystemUser = typeof systemUsers.$inferSelect;

// Etapa 1 del ABM de usuarios (permisos granulares): reemplaza los arrays de
// roles hardcodeados en app-sidebar.tsx y en los distintos requireRole(...)
// del servidor por filas de datos. resourceKey identifica cada superficie de
// permiso tal como existía en el código (ej. "sidebar.core_recepcion",
// "server.accounting_admin") — ver server/permissions.ts para el catálogo
// completo y comentarios sobre qué reemplaza cada resourceKey.
// Los roles originales conservan sus claves. Los personalizados se registran en custom_user_roles.
export const rolePermissions = pgTable("role_permissions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  role: text("role").$type<SystemUserRole>().notNull(),
  resourceKey: text("resource_key").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, (table) => ({
  roleResourceKeyUnique: uniqueIndex("role_permissions_role_resource_key_idx").on(table.role, table.resourceKey),
}));

export const userPermissionOverrides = pgTable("user_permission_overrides", {
  userId: varchar("user_id").notNull().references(() => systemUsers.id, { onDelete: "cascade" }),
  resourceKey: text("resource_key").notNull(),
  allowed: boolean("allowed").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: varchar("updated_by"),
}, table => ({
  userResourceUnique: uniqueIndex("user_permission_overrides_user_resource_idx").on(table.userId, table.resourceKey),
}));

export const insertRolePermissionSchema = createInsertSchema(rolePermissions).omit({ id: true, createdAt: true });
export type InsertRolePermission = z.infer<typeof insertRolePermissionSchema>;
export type RolePermission = typeof rolePermissions.$inferSelect;

// Registra qué resourceKey ya recibió su siembra inicial de roles (ver
// server/migrate.ts, seedResourcePermissionsOnce). runMigrations() corre en
// cada arranque del servidor, así que un INSERT ... ON CONFLICT DO NOTHING
// desnudo en role_permissions NO alcanza como guardia: si un admin revoca un
// rol y después el servidor reinicia (cualquier deploy), esa fila volvería a
// insertarse y pisaría la revocación. Esta tabla es la guardia real: una vez
// que un resourceKey aparece acá, nunca más se vuelve a sembrar, pase lo que
// pase con las filas de role_permissions que un admin edite después.
export const resourcePermissionSeeds = pgTable("resource_permission_seeds", {
  resourceKey: text("resource_key").primaryKey(),
  seededAt: timestamp("seeded_at").notNull().defaultNow(),
});

// System Settings (Configuracion del Sistema)
export const systemSettings = pgTable("system_settings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  key: text("key").notNull().unique(),
  value: text("value").notNull(),
  category: text("category").notNull().default("general"),
  description: text("description"),
  updatedAt: timestamp("updated_at").notNull(),
  updatedBy: text("updated_by"),
});

export const insertSystemSettingSchema = createInsertSchema(systemSettings).omit({ id: true });
export type InsertSystemSetting = z.infer<typeof insertSystemSettingSchema>;
export type SystemSetting = typeof systemSettings.$inferSelect;

// Audit Logs (Registro de Auditoria)
export type AuditAction = "create" | "update" | "delete" | "login" | "logout" | "view" | "export";

export const auditLogs = pgTable("audit_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: varchar("user_id"),
  userName: text("user_name"),
  action: text("action").$type<AuditAction>().notNull(),
  module: text("module").notNull(),
  entityType: text("entity_type"),
  entityId: varchar("entity_id"),
  description: text("description").notNull(),
  details: text("details"),
  ipAddress: text("ip_address"),
  timestamp: timestamp("timestamp").notNull(),
});

export const insertAuditLogSchema = createInsertSchema(auditLogs).omit({ id: true });
export type InsertAuditLog = z.infer<typeof insertAuditLogSchema>;
export type AuditLog = typeof auditLogs.$inferSelect;

// Packages (Paquetes Turisticos)
export type PackageStatus = "active" | "inactive" | "expired";

export const packages = pgTable("packages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
  roomTypeId: varchar("room_type_id"),
  nights: integer("nights").notNull().default(1),
  basePrice: decimal("base_price", { precision: 12, scale: 2 }).notNull(),
  discountPercent: decimal("discount_percent", { precision: 5, scale: 2 }),
  validFrom: date("valid_from"),
  validUntil: date("valid_until"),
  status: text("status").$type<PackageStatus>().notNull().default("active"),
  includedServices: text("included_services").array(),
  terms: text("terms"),
  createdAt: timestamp("created_at").notNull(),
});

export const insertPackageSchema = createInsertSchema(packages).omit({ id: true });
export type InsertPackage = z.infer<typeof insertPackageSchema>;
export type Package = typeof packages.$inferSelect;

// Package Included Items (Items incluidos en paquetes)
export type PackageItemType = "accommodation" | "breakfast" | "dinner" | "spa" | "restaurant" | "event" | "transfer" | "other";

export const packageItems = pgTable("package_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  packageId: varchar("package_id").notNull(),
  itemType: text("item_type").$type<PackageItemType>().notNull(),
  description: text("description").notNull(),
  quantity: integer("quantity").notNull().default(1),
  unitValue: decimal("unit_value", { precision: 10, scale: 2 }),
});

export const insertPackageItemSchema = createInsertSchema(packageItems).omit({ id: true });
export type InsertPackageItem = z.infer<typeof insertPackageItemSchema>;
export type PackageItem = typeof packageItems.$inferSelect;

// Package Room Prices (precios por tipo de habitación)
export const packageRoomPrices = pgTable("package_room_prices", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  packageId: varchar("package_id").notNull(),
  roomTypeId: varchar("room_type_id").notNull(),
  price: decimal("price", { precision: 12, scale: 2 }).notNull(),
  extraAmount: decimal("extra_amount", { precision: 12, scale: 2 }).default("0"),
  occupancyPrices: jsonb("occupancy_prices").$type<PackageOccupancyPrices>().notNull().default(sql`'{}'::jsonb`),
});

export const insertPackageRoomPriceSchema = createInsertSchema(packageRoomPrices).omit({ id: true });
export type InsertPackageRoomPrice = z.infer<typeof insertPackageRoomPriceSchema>;
export type PackageRoomPrice = typeof packageRoomPrices.$inferSelect;

export type PackageRoomPriceWithType = Omit<PackageRoomPrice, "occupancyPrices"> & {
  occupancyPrices?: PackageOccupancyPrices | null;
  roomType?: RoomType;
};

// Package with details
export type PackageWithDetails = Package & {
  roomType?: RoomType;
  items: PackageItem[];
  roomPrices: PackageRoomPriceWithType[];
};

// System Notifications (base for chatbot + web check-in)
export type NotificationType = "web_checkin" | "chatbot_request" | "chatbot_housekeeping" | "chatbot_maintenance" | "chatbot_restaurant" | "chatbot_spa" | "hospitality_alert" | "gift_voucher_expiring" | "review_followup";
export type NotificationArea = "reception" | "housekeeping" | "maintenance" | "restaurant" | "spa" | "all";
export type NotificationPriority = "low" | "normal" | "high" | "urgent";
export type NotificationStatus = "pendiente" | "en_proceso" | "completado" | "rechazado";

export const systemNotifications = pgTable("system_notifications", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  type: text("type").$type<NotificationType>().notNull(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  targetArea: text("target_area").$type<NotificationArea>().notNull(),
  relatedEntityType: text("related_entity_type"),
  relatedEntityId: text("related_entity_id"),
  isRead: boolean("is_read").default(false),
  readAt: timestamp("read_at"),
  readBy: text("read_by"),
  priority: text("priority").$type<NotificationPriority>().notNull().default("normal"),
  status: text("status").$type<NotificationStatus>().notNull().default("pendiente"),
  staffNote: text("staff_note"),
  resolvedAt: timestamp("resolved_at"),
  resolvedBy: text("resolved_by"),
  sessionId: text("session_id"),
  guestName: text("guest_name"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertSystemNotificationSchema = createInsertSchema(systemNotifications).omit({ id: true, createdAt: true, isRead: true, readAt: true, readBy: true });
export type InsertSystemNotification = z.infer<typeof insertSystemNotificationSchema>;
export type SystemNotification = typeof systemNotifications.$inferSelect;

// Web Check-in
export type WebCheckinStatus = "pending" | "completed" | "expired";

export const webCheckins = pgTable("web_checkins", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  reservationId: varchar("reservation_id").notNull(),
  token: text("token").notNull().unique(),
  status: text("status").$type<WebCheckinStatus>().notNull().default("pending"),
  confirmedFirstName: text("confirmed_first_name"),
  confirmedLastName: text("confirmed_last_name"),
  confirmedDocumentType: text("confirmed_document_type"),
  confirmedDocumentNumber: text("confirmed_document_number"),
  confirmedNationality: text("confirmed_nationality"),
  confirmedPhone: text("confirmed_phone"),
  confirmedEmail: text("confirmed_email"),
  documentPhotoUrl: text("document_photo_url"),
  signatureImage: text("signature_image"),
  estimatedArrivalTime: text("estimated_arrival_time"),
  requestEarlyCheckIn: boolean("request_early_check_in").default(false),
  earlyCheckInTime: text("early_check_in_time"),
  termsAccepted: boolean("terms_accepted").default(false),
  termsVersion: integer("terms_version"),
  termsText: text("terms_text"),
  staySnapshot: jsonb("stay_snapshot").$type<WebCheckinStaySnapshot>(),
  termsAcceptedAt: timestamp("terms_accepted_at"),
  requestFacturaA: boolean("request_factura_a").default(false),
  ipAddress: text("ip_address"),
  completedAt: timestamp("completed_at"),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertWebCheckinSchema = createInsertSchema(webCheckins).omit({ id: true, createdAt: true });
export type InsertWebCheckin = z.infer<typeof insertWebCheckinSchema>;
export type WebCheckin = typeof webCheckins.$inferSelect;

// Hospitality Module - Guest Preferences CRM
export type PreferenceCategory = "habitacion" | "alimentacion" | "amenities" | "servicio" | "fecha_especial" | "motivo_viaje" | "nota_interna" | "otro";
export type PreferencePriority = "low" | "normal" | "high" | "critical";

export const guestPreferences = pgTable("guest_preferences", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  guestId: varchar("guest_id").notNull(),
  category: text("category").$type<PreferenceCategory>().notNull(),
  subcategory: text("subcategory"),
  title: text("title").notNull(),
  description: text("description"),
  isActive: boolean("is_active").notNull().default(true),
  priority: text("priority").$type<PreferencePriority>().notNull().default("normal"),
  visibleTo: text("visible_to").array().notNull().default(["all"]),
  recordedBy: text("recorded_by"),
  sourceStay: varchar("source_stay"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertGuestPreferenceSchema = createInsertSchema(guestPreferences).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertGuestPreference = z.infer<typeof insertGuestPreferenceSchema>;
export type GuestPreference = typeof guestPreferences.$inferSelect;

export const stayNotes = pgTable("stay_notes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  reservationId: varchar("reservation_id").notNull(),
  guestId: varchar("guest_id"),
  category: text("category").$type<PreferenceCategory>().notNull(),
  title: text("title").notNull(),
  description: text("description"),
  priority: text("priority").$type<PreferencePriority>().notNull().default("normal"),
  visibleTo: text("visible_to").array().notNull().default(["all"]),
  isResolved: boolean("is_resolved").default(false),
  resolvedAt: timestamp("resolved_at"),
  resolvedBy: text("resolved_by"),
  recordedBy: text("recorded_by"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertStayNoteSchema = createInsertSchema(stayNotes).omit({ id: true, createdAt: true, isResolved: true, resolvedAt: true, resolvedBy: true });
export type InsertStayNote = z.infer<typeof insertStayNoteSchema>;
export type StayNote = typeof stayNotes.$inferSelect;

export const hospitalityAlerts = pgTable("hospitality_alerts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  reservationId: varchar("reservation_id").notNull(),
  guestId: varchar("guest_id").notNull(),
  preferenceId: varchar("preference_id"),
  alertMessage: text("alert_message").notNull(),
  targetArea: text("target_area").notNull(),
  priority: text("priority").$type<PreferencePriority>().notNull().default("normal"),
  isAcknowledged: boolean("is_acknowledged").default(false),
  acknowledgedAt: timestamp("acknowledged_at"),
  acknowledgedBy: text("acknowledged_by"),
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertHospitalityAlertSchema = createInsertSchema(hospitalityAlerts).omit({ id: true, createdAt: true, isAcknowledged: true, acknowledgedAt: true, acknowledgedBy: true, status: true });
export type InsertHospitalityAlert = z.infer<typeof insertHospitalityAlertSchema>;
export type HospitalityAlert = typeof hospitalityAlerts.$inferSelect;

// ==================== Cash Register Module ====================

export const cashRegisterConfigs = pgTable("cash_register_configs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  area: text("area").notNull().unique(),
  areaLabel: text("area_label").notNull(),
  shiftsPerDay: integer("shifts_per_day").notNull().default(1),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertCashRegisterConfigSchema = createInsertSchema(cashRegisterConfigs).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertCashRegisterConfig = z.infer<typeof insertCashRegisterConfigSchema>;
export type CashRegisterConfig = typeof cashRegisterConfigs.$inferSelect;

export const cashShifts = pgTable("cash_shifts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  area: text("area").notNull(),
  shiftNumber: integer("shift_number").notNull(),
  openedBy: text("opened_by"),
  closedBy: text("closed_by"),
  openedAt: timestamp("opened_at").notNull().defaultNow(),
  closedAt: timestamp("closed_at"),
  status: text("status").notNull().default("open"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
  autoCreado: boolean("auto_creado").default(false),
  turnoAnteriorId: varchar("turno_anterior_id"),
  turnoTipo: text("turno_tipo"), // "mañana" | "tarde" | "noche"
});

export const insertCashShiftSchema = createInsertSchema(cashShifts).omit({ id: true, closedBy: true, closedAt: true, status: true, createdAt: true });
export type InsertCashShift = z.infer<typeof insertCashShiftSchema>;
export type CashShift = typeof cashShifts.$inferSelect;

export const cashMovementsReceiptNumberSequence = pgSequence("cash_movements_receipt_number_seq");

export const cashMovements = pgTable("cash_movements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  shiftId: varchar("shift_id"),
  area: text("area").notNull(),
  sourceType: text("source_type").notNull(),
  sourceId: varchar("source_id"),
  sourceLabel: text("source_label"),
  paymentMethod: text("payment_method").notNull(),
  amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
  movementType: text("movement_type").notNull().default("income"),
  receiptType: text("receipt_type"),
  // Issued explicitly from a PostgreSQL sequence during insertion. Keeping the
  // sequence off the column DEFAULT avoids a malformed Publish schema diff.
  receiptNumber: text("receipt_number"),
  proveedor: text("proveedor"),
  expenseCategory: text("expense_category"),
  registeredBy: text("registered_by"),
  paymentId: varchar("payment_id"),
  createdAt: timestamp("created_at").defaultNow(),
  anulado: boolean("anulado").notNull().default(false),
  motivoAnulacion: text("motivo_anulacion"),
  anuladoPor: text("anulado_por"),
  anuladoAt: timestamp("anulado_at"),
});

// Receipt numbers and payment links are server-controlled. Public/generic cash
// movement creation must never be able to attach itself to a reservation payment.
export const insertCashMovementSchema = createInsertSchema(cashMovements).omit({
  id: true,
  receiptNumber: true,
  paymentId: true,
  createdAt: true,
});
export type InsertCashMovement = z.infer<typeof insertCashMovementSchema>;
export type CashMovement = typeof cashMovements.$inferSelect;

export type OrphanedCashPaymentLink = {
  movementId: string;
  paymentId: string;
  paymentType: "reservation" | "group" | "spa";
  sourceType: "reservation" | "group_payment" | "spa_account" | "comprobante";
  sourceId: string | null;
  sourceLabel: string | null;
  shiftId: string | null;
  area: string;
  amount: string;
  paymentMethod: string;
  movementType: string;
  anulado: boolean;
  createdAt: Date | null;
};

// Legacy Caja data may have more than one cash_movements row linked to the
// same reservation payment (the bug CASH_MOVEMENTS_PAYMENT_ID_UNIQUE_MIGRATION_SQL
// guards against — it simply skips creating the unique index while this
// exists, rather than failing startup). Grouped by the shared paymentId so
// an admin can compare the movements side by side and choose which one to
// unlink — never automatic, never touches the underlying payment/folio.
export type DuplicateCashPaymentLinkMovement = {
  movementId: string;
  area: string;
  amount: string;
  paymentMethod: string;
  movementType: string;
  shiftId: string | null;
  registeredBy: string | null;
  anulado: boolean;
  motivoAnulacion: string | null;
  anuladoPor: string | null;
  createdAt: Date | null;
};

export type DuplicateCashPaymentLinkGroup = {
  paymentId: string;
  reservationCode: string | null;
  guestName: string | null;
  paymentAmount: string | null;
  paymentDate: string | null;
  movements: DuplicateCashPaymentLinkMovement[];
};

export const cashClosingSummaries = pgTable("cash_closing_summaries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  shiftId: varchar("shift_id").notNull(),
  area: text("area").notNull(),
  totalCash: numeric("total_cash", { precision: 10, scale: 2 }).default("0"),
  totalDebitCard: numeric("total_debit_card", { precision: 10, scale: 2 }).default("0"),
  totalCreditCard: numeric("total_credit_card", { precision: 10, scale: 2 }).default("0"),
  totalTransfer: numeric("total_transfer", { precision: 10, scale: 2 }).default("0"),
  totalMercadopago: numeric("total_mercadopago", { precision: 10, scale: 2 }).default("0"),
  totalCurrentAccount: numeric("total_current_account", { precision: 10, scale: 2 }).default("0"),
  totalRoomCharge: numeric("total_room_charge", { precision: 10, scale: 2 }).default("0"),
  totalVoucher: numeric("total_voucher", { precision: 10, scale: 2 }).default("0"),
  nonCashSettlementsTotal: numeric("non_cash_settlements_total", { precision: 10, scale: 2 }).default("0"),
  nonCashSettlementsCount: integer("non_cash_settlements_count").default(0),
  totalGeneral: numeric("total_general", { precision: 10, scale: 2 }).default("0"),
  transactionCount: integer("transaction_count").default(0),
  closedAt: timestamp("closed_at").defaultNow(),
  closedBy: text("closed_by"),
  notes: text("notes"),
});

export const insertCashClosingSummarySchema = createInsertSchema(cashClosingSummaries).omit({ id: true, closedAt: true });
export type InsertCashClosingSummary = z.infer<typeof insertCashClosingSummarySchema>;
export type CashClosingSummary = typeof cashClosingSummaries.$inferSelect;

export type AccountMovementType = "cargo" | "pago" | "nota_credito" | "ajuste";
export type AccountEntityType = "company" | "agency" | "guest";

// Qué área del hotel generó el movimiento. Se completa desde ahora en
// adelante en cada punto que crea un cargo; los movimientos históricos
// (de antes de este campo) quedan en null — se muestran como "Sin
// clasificar" en vez de adivinar, no se migran retroactivamente.
export type AccountMovementArea = "recepcion" | "restaurant" | "eventos" | "spa" | "grupos" | "otros";

export type AccountRetention = { concepto: string; monto: number };

export const accountMovementReceiptNumberSequence = pgSequence("account_movement_receipt_number_seq");

export const accountMovements = pgTable("account_movements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  entityType: text("entity_type").$type<AccountEntityType>().notNull(),
  entityId: varchar("entity_id").notNull(),
  date: date("date").notNull(),
  type: text("type").$type<AccountMovementType>().notNull(),
  description: text("description").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  reservationId: varchar("reservation_id"),
  reservationCode: text("reservation_code"),
  guestName: text("guest_name"),
  reference: text("reference"),
  paymentMethod: text("payment_method"),
  // Durable identity for reservation CC cargos. This avoids inferring a
  // fiscal link from reservation + amount, which is ambiguous when equal
  // advances exist.
  paymentId: varchar("payment_id").references(() => payments.id),
  // Source parent for cargos created by a group payment. Lets reversals or
  // permitted deletions keep the current-account ledger in lockstep.
  groupPaymentId: varchar("group_payment_id").references(() => groupPayments.id),
  retentions: jsonb("retentions").$type<AccountRetention[]>(),
  area: text("area").$type<AccountMovementArea>(),
  createdBy: varchar("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  receiptNumber: text("receipt_number"),
  voided: boolean("voided").notNull().default(false),
  voidedAt: timestamp("voided_at"),
  voidedBy: varchar("voided_by"),
  voidReason: text("void_reason"),
  reversalMovementId: varchar("reversal_movement_id"),
  reversalOfMovementId: varchar("reversal_of_movement_id"),
});

export const insertAccountMovementSchema = createInsertSchema(accountMovements).omit({ id: true, createdAt: true });
export type InsertAccountMovement = z.infer<typeof insertAccountMovementSchema>;
export type AccountMovement = typeof accountMovements.$inferSelect;

export const accountMovementAllocations = pgTable("account_movement_allocations", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  pagoId: varchar("pago_id").notNull().references(() => accountMovements.id),
  cargoId: varchar("cargo_id").notNull().references(() => accountMovements.id),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  voided: boolean("voided").notNull().default(false),
  voidedAt: timestamp("voided_at"),
  voidedBy: varchar("voided_by"),
  voidReason: text("void_reason"),
});

export const insertAccountMovementAllocationSchema = createInsertSchema(accountMovementAllocations).omit({ id: true, createdAt: true });
export type InsertAccountMovementAllocation = z.infer<typeof insertAccountMovementAllocationSchema>;
export type AccountMovementAllocation = typeof accountMovementAllocations.$inferSelect;

// ============================================================
// MÓDULO CONTABLE / ADMINISTRATIVO
// ============================================================

// Maestro único de proveedores para Contabilidad, Compras e Inventario
export const accountingSuppliers = pgTable("accounting_suppliers", {
  id: serial("id").primaryKey(),
  razonSocial: text("razon_social").notNull(),
  cuit: text("cuit").notNull().unique(),
  domicilio: text("domicilio"),
  localidad: text("localidad"),
  provincia: text("provincia").default("Entre Rios"),
  cp: text("cp"),
  condicionIva: text("condicion_iva").notNull(),
  alicuotaIibb: numeric("alicuota_iibb", { precision: 6, scale: 4 }).default("0"),
  alicuotaGanancias: numeric("alicuota_ganancias", { precision: 6, scale: 4 }).default("0"),
  alicuotaIva: numeric("alicuota_iva", { precision: 6, scale: 4 }).default("0"),
  cbu: text("cbu"),
  banco: text("banco"),
  cuentaContableId: integer("cuenta_contable_id").references(() => accountingAccounts.id),
  activo: boolean("activo").default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertAccountingSupplierSchema = createInsertSchema(accountingSuppliers).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertAccountingSupplier = z.infer<typeof insertAccountingSupplierSchema>;
export type AccountingSupplier = typeof accountingSuppliers.$inferSelect;

export const inventoryItemSuppliers = pgTable("inventory_item_suppliers", {
  itemId: varchar("item_id").notNull().references(() => inventoryItems.id, { onDelete: "cascade" }),
  accountingSupplierId: integer("accounting_supplier_id").notNull().references(() => accountingSuppliers.id, { onDelete: "restrict" }),
  isPreferred: boolean("is_preferred").notNull().default(false),
}, (table) => ({
  pk: primaryKey({ columns: [table.itemId, table.accountingSupplierId] }),
  preferredItemIdx: uniqueIndex("inventory_item_suppliers_preferred_idx")
    .on(table.itemId)
    .where(sql`${table.isPreferred} = true`),
  supplierIdx: index("inventory_item_suppliers_supplier_idx").on(table.accountingSupplierId),
}));

export type InventoryItemSupplier = typeof inventoryItemSuppliers.$inferSelect;
export type InsertInventoryItemSupplier = typeof inventoryItemSuppliers.$inferInsert;

// ==================== CONTROL DE DESAYUNOS ====================
// Planilla diaria de A&B: qué artículos (Elaboraciones Base o artículos de
// Inventario sueltos) salen al buffet, cuánto vuelve y el costo real por
// pax — reemplaza la planilla Excel manual del gte de A&B.

export type BreakfastItemSourceType = "inventario" | "elaboracion";

// Catálogo maestro: la lista estándar de artículos de desayuno, cargada una
// sola vez. Un artículo "novedad" que no esté acá puede agregarse igual
// para un día puntual (ver breakfastEntries.catalogItemId nullable).
export const breakfastCatalogItems = pgTable("breakfast_catalog_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  itemSourceType: text("item_source_type").$type<BreakfastItemSourceType>().notNull(),
  inventoryItemId: varchar("inventory_item_id").references(() => inventoryItems.id),
  recipeId: varchar("recipe_id").references(() => recipes.id),
  sortOrder: integer("sort_order").notNull().default(0),
  isActive: text("is_active").notNull().default("true"),
});

export const insertBreakfastCatalogItemSchema = createInsertSchema(breakfastCatalogItems).omit({ id: true });
export type InsertBreakfastCatalogItem = z.infer<typeof insertBreakfastCatalogItemSchema>;
export type BreakfastCatalogItem = typeof breakfastCatalogItems.$inferSelect;

// Cabecera por día: N° de pax (precargado desde ocupación, editable a mano)
// y notas. Solo existe una fila una vez que alguien guarda ese día.
export const breakfastDays = pgTable("breakfast_days", {
  date: date("date").primaryKey(),
  pax: integer("pax").notNull(),
  notes: text("notes"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: text("updated_by"),
});

export const insertBreakfastDaySchema = createInsertSchema(breakfastDays);
export type InsertBreakfastDay = z.infer<typeof insertBreakfastDaySchema>;
export type BreakfastDay = typeof breakfastDays.$inferSelect;

// Carga diaria por artículo. unitCostSnapshot se fija al momento de
// guardar esa fila (igual que el resto de las recetas) para que el
// histórico de un día no cambie solo si después cambia el costo del
// artículo — ver server/recipeCostCascade.ts para el porqué.
export const breakfastEntries = pgTable("breakfast_entries", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  date: date("date").notNull(),
  // null = artículo "novedad" agregado solo para este día, fuera del catálogo estándar.
  catalogItemId: varchar("catalog_item_id").references(() => breakfastCatalogItems.id),
  itemSourceType: text("item_source_type").$type<BreakfastItemSourceType>().notNull(),
  inventoryItemId: varchar("inventory_item_id").references(() => inventoryItems.id),
  recipeId: varchar("recipe_id").references(() => recipes.id),
  itemName: text("item_name").notNull(),
  unit: text("unit").notNull(),
  unitCostSnapshot: decimal("unit_cost_snapshot", { precision: 10, scale: 4 }).notNull().default("0"),
  quantityOut: decimal("quantity_out", { precision: 10, scale: 3 }).notNull().default("0"),
  quantityRecovered: decimal("quantity_recovered", { precision: 10, scale: 3 }).notNull().default("0"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: text("updated_by"),
}, (table) => ({
  // Un artículo del catálogo estándar no puede estar duplicado el mismo día —
  // los artículos "novedad" (catalogItemId null) sí pueden repetirse.
  dateCatalogItemUnique: uniqueIndex("breakfast_entries_date_catalog_item_unique")
    .on(table.date, table.catalogItemId)
    .where(sql`${table.catalogItemId} IS NOT NULL`),
  dateIdx: index("breakfast_entries_date_idx").on(table.date),
}));

export const insertBreakfastEntrySchema = createInsertSchema(breakfastEntries).omit({ id: true });
export type InsertBreakfastEntry = z.infer<typeof insertBreakfastEntrySchema>;
export type BreakfastEntry = typeof breakfastEntries.$inferSelect;

// Plan de Cuentas Contables
export const accountingAccounts = pgTable("accounting_accounts", {
  id: serial("id").primaryKey(),
  codigo: text("codigo").notNull().unique(),
  nombre: text("nombre").notNull(),
  tipo: text("tipo").notNull(),
  nivel: integer("nivel").default(1),
  activo: boolean("activo").default(true),
  // Only meaningful for tipo="ingreso" today: which area's revenue this account
  // represents (recepcion/restaurant/spa/eventos/otros), so the income reports
  // can group by the real plan de cuentas instead of a hardcoded area list —
  // the same relationship account_movements.area already gives Cuentas Corrientes.
  area: text("area").$type<AccountMovementArea>(),
});

export const insertAccountingAccountSchema = createInsertSchema(accountingAccounts).omit({ id: true });
export type InsertAccountingAccount = z.infer<typeof insertAccountingAccountSchema>;
export type AccountingAccount = typeof accountingAccounts.$inferSelect;

// Comprobantes de Compra (Facturas, NC, Resúmenes, Liquidaciones)
export const purchaseInvoices = pgTable("purchase_invoices", {
  id: serial("id").primaryKey(),
  tipoComprobante: text("tipo_comprobante").notNull(),
  supplierId: integer("supplier_id").references(() => accountingSuppliers.id),
  proveedorNombre: text("proveedor_nombre"),
  proveedorCuit: text("proveedor_cuit"),
  puntoVenta: text("punto_venta"),
  numeroComprobante: text("numero_comprobante").notNull(),
  numeroComprobanteExt: text("numero_comprobante_ext"),
  fechaEmision: date("fecha_emision").notNull(),
  periodo: text("periodo"),
  condicionPago: text("condicion_pago").notNull().default("contado"),
  formaPagoInformativa: text("forma_pago_informativa"),
  montoNeto: numeric("monto_neto", { precision: 14, scale: 2 }).notNull().default("0"),
  alicuotaIva: text("alicuota_iva").default("21"),
  montoIva27: numeric("monto_iva27", { precision: 14, scale: 2 }).default("0"),
  montoIva21: numeric("monto_iva21", { precision: 14, scale: 2 }).default("0"),
  montoIva105: numeric("monto_iva105", { precision: 14, scale: 2 }).default("0"),
  montoIva5: numeric("monto_iva5", { precision: 14, scale: 2 }).default("0"),
  montoIva25: numeric("monto_iva25", { precision: 14, scale: 2 }).default("0"),
  montoExento: numeric("monto_exento", { precision: 14, scale: 2 }).default("0"),
  montoNoGravado: numeric("monto_no_gravado", { precision: 14, scale: 2 }).default("0"),
  impuestosInternos: numeric("impuestos_internos", { precision: 14, scale: 2 }).default("0"),
  ley25413: numeric("ley_25413", { precision: 14, scale: 2 }).default("0"),
  percepcionIibb: numeric("percepcion_iibb", { precision: 14, scale: 2 }).default("0"),
  percepcionIva: numeric("percepcion_iva", { precision: 14, scale: 2 }).default("0"),
  percepcionGanancias: numeric("percepcion_ganancias", { precision: 14, scale: 2 }).default("0"),
  retencionIibb: numeric("retencion_iibb", { precision: 14, scale: 2 }).default("0"),
  retencionGanancias: numeric("retencion_ganancias", { precision: 14, scale: 2 }).default("0"),
  retencionIva: numeric("retencion_iva", { precision: 14, scale: 2 }).default("0"),
  retencionSuss: numeric("retencion_suss", { precision: 14, scale: 2 }).default("0"),
  retencionMunicipal: numeric("retencion_municipal", { precision: 14, scale: 2 }).default("0"),
  monotributoCompBC: numeric("monotributo_comp_bc", { precision: 14, scale: 2 }).default("0"),
  montoTotal: numeric("monto_total", { precision: 14, scale: 2 }).notNull().default("0"),
  cuentaContableId: integer("cuenta_contable_id").references(() => accountingAccounts.id),
  centroCosto: text("centro_costo"),
  estado: text("estado").notNull().default("pendiente"),
  // Lo que todavía se le debe al proveedor por este comprobante. Arranca
  // igual a montoTotal en pendiente, 0 en pagado, y queda entre medio si se
  // paga una parte al cargarlo o con una OP parcial (estado "parcial") —
  // ver server/paymentOrder.ts.
  saldoPendiente: numeric("saldo_pendiente", { precision: 14, scale: 2 }).notNull().default("0"),
  asientoId: integer("asiento_id"),
  descuento: jsonb("descuento"),
  envio: jsonb("envio"),
  observaciones: text("observaciones"),
  subtipoRetencion: text("subtipo_retencion"),
  specialDetails: jsonb("special_details"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertPurchaseInvoiceSchema = createInsertSchema(purchaseInvoices).omit({ id: true, createdAt: true, updatedAt: true });
export type InsertPurchaseInvoice = z.infer<typeof insertPurchaseInvoiceSchema>;
export type PurchaseInvoice = typeof purchaseInvoices.$inferSelect;

// Las líneas se guardan sólo para comprobantes nuevos: los históricos no se infieren
// a partir de movimientos de stock porque éstos no contienen la alícuota original.
export const purchaseInvoiceLines = pgTable("purchase_invoice_lines", {
  id: serial("id").primaryKey(),
  invoiceId: integer("invoice_id").notNull().references(() => purchaseInvoices.id, { onDelete: "cascade" }),
  lineNumber: integer("line_number").notNull(),
  itemId: varchar("item_id").notNull().references(() => inventoryItems.id),
  itemName: text("item_name").notNull(),
  itemSku: text("item_sku"),
  quantity: numeric("quantity", { precision: 10, scale: 3 }).notNull(),
  unitPrice: numeric("unit_price", { precision: 14, scale: 2 }).notNull(),
  vatRate: text("vat_rate"),
  lineTotal: numeric("line_total", { precision: 14, scale: 2 }).notNull(),
  warehouseId: varchar("warehouse_id"),
  inputUnit: text("input_unit"),
  stockQuantity: numeric("stock_quantity", {precision:10,scale:3}),
  stockUnit: text("stock_unit"),
});

// Órdenes de Pago
export const paymentOrders = pgTable("payment_orders", {
  id: serial("id").primaryKey(),
  numero: text("numero").notNull().unique(),
  supplierId: integer("supplier_id").notNull().references(() => accountingSuppliers.id),
  fecha: date("fecha").notNull(),
  formaPago: text("forma_pago").notNull().default("transferencia"),
  depBancario: numeric("dep_bancario", { precision: 14, scale: 2 }).default("0"),
  efectivo: numeric("efectivo", { precision: 14, scale: 2 }).default("0"),
  cheques: numeric("cheques", { precision: 14, scale: 2 }).default("0"),
  totalFacturas: numeric("total_facturas", { precision: 14, scale: 2 }).notNull(),
  retencionIibb: numeric("retencion_iibb", { precision: 14, scale: 2 }).default("0"),
  retencionGanancias: numeric("retencion_ganancias", { precision: 14, scale: 2 }).default("0"),
  retencionIva: numeric("retencion_iva", { precision: 14, scale: 2 }).default("0"),
  retencionProfLibs: numeric("retencion_prof_libs", { precision: 14, scale: 2 }).default("0"),
  compensacion: numeric("compensacion", { precision: 14, scale: 2 }).default("0"),
  alicuotaIibbOp: numeric("alicuota_iibb_op", { precision: 6, scale: 4 }).default("0"),
  totalAbonado: numeric("total_abonado", { precision: 14, scale: 2 }).notNull(),
  asientoId: integer("asiento_id"),
  observaciones: text("observaciones"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertPaymentOrderSchema = createInsertSchema(paymentOrders).omit({ id: true, createdAt: true });
export type InsertPaymentOrder = z.infer<typeof insertPaymentOrderSchema>;
export type PaymentOrder = typeof paymentOrders.$inferSelect;

// Ítems de Orden de Pago (facturas que cancela cada OP)
export const paymentOrderItems = pgTable("payment_order_items", {
  id: serial("id").primaryKey(),
  paymentOrderId: integer("payment_order_id").notNull().references(() => paymentOrders.id),
  invoiceId: integer("invoice_id").notNull().references(() => purchaseInvoices.id),
  importeCancelado: numeric("importe_cancelado", { precision: 14, scale: 2 }).notNull(),
});

export const insertPaymentOrderItemSchema = createInsertSchema(paymentOrderItems).omit({ id: true });
export type InsertPaymentOrderItem = z.infer<typeof insertPaymentOrderItemSchema>;
export type PaymentOrderItem = typeof paymentOrderItems.$inferSelect;

// Asientos Contables (Mayor de Cuentas)
export const accountingEntries = pgTable("accounting_entries", {
  id: serial("id").primaryKey(),
  numeroMinuta: integer("numero_minuta").notNull(),
  fecha: date("fecha").notNull(),
  periodo: text("periodo").notNull(),
  concepto: text("concepto").notNull(),
  tipoOrigen: text("tipo_origen").notNull(),
  origenId: integer("origen_id"),
  origenTipo: text("origen_tipo"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertAccountingEntrySchema = createInsertSchema(accountingEntries).omit({ id: true, createdAt: true });
export type InsertAccountingEntry = z.infer<typeof insertAccountingEntrySchema>;
export type AccountingEntry = typeof accountingEntries.$inferSelect;

// Líneas de Asiento
export const accountingEntryLines = pgTable("accounting_entry_lines", {
  id: serial("id").primaryKey(),
  entryId: integer("entry_id").notNull().references(() => accountingEntries.id),
  accountId: integer("account_id").notNull().references(() => accountingAccounts.id),
  comprobanteTipo: text("comprobante_tipo"),
  comprobanteNumero: text("comprobante_numero"),
  proveedorNombre: text("proveedor_nombre"),
  debe: numeric("debe", { precision: 14, scale: 2 }).default("0"),
  haber: numeric("haber", { precision: 14, scale: 2 }).default("0"),
});

export const insertAccountingEntryLineSchema = createInsertSchema(accountingEntryLines).omit({ id: true });
export type InsertAccountingEntryLine = z.infer<typeof insertAccountingEntryLineSchema>;
export type AccountingEntryLine = typeof accountingEntryLines.$inferSelect;

// Constancias de Retención IIBB (SIRCAR)
export const iibbRetentions = pgTable("iibb_retentions", {
  id: serial("id").primaryKey(),
  nroConstancia: integer("nro_constancia").notNull(),
  supplierId: integer("supplier_id").references(() => accountingSuppliers.id),
  cuitProveedor: text("cuit_proveedor").notNull(),
  fechaRetencion: date("fecha_retencion").notNull(),
  fechaComprobante: date("fecha_comprobante").notNull(),
  nroComprobante: integer("nro_comprobante").notNull(),
  letraFactura: text("letra_factura"),
  importeBase: numeric("importe_base", { precision: 14, scale: 2 }).notNull(),
  alicuota: numeric("alicuota", { precision: 6, scale: 4 }).notNull(),
  importeRetenido: numeric("importe_retenido", { precision: 14, scale: 2 }).notNull(),
  anulacion: boolean("anulacion").default(false),
  convMultilateral: boolean("conv_multilateral").default(false),
  invoiceId: integer("invoice_id").references(() => purchaseInvoices.id),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertIibbRetentionSchema = createInsertSchema(iibbRetentions).omit({ id: true, createdAt: true });
export type InsertIibbRetention = z.infer<typeof insertIibbRetentionSchema>;
export type IibbRetention = typeof iibbRetentions.$inferSelect;

// ─── Caja de Administración ──────────────────────────────────────────────────

export const adminCashMovements = pgTable("admin_cash_movements", {
  id: serial("id").primaryKey(),
  fecha: date("fecha").notNull(),
  hora: text("hora"),
  tipo: text("tipo").notNull(),
  concepto: text("concepto").notNull(),
  importe: numeric("importe", { precision: 14, scale: 2 }).notNull(),
  signo: text("signo").notNull(),
  cuentaContableId: integer("cuenta_contable_id").references(() => accountingAccounts.id),
  centroCosto: text("centro_costo"),
  paymentOrderId: integer("payment_order_id").references(() => paymentOrders.id),
  areaOrigen: text("area_origen"),
  cierreOrigenId: integer("cierre_origen_id"),
  anulado: boolean("anulado").default(false),
  motivoAnulacion: text("motivo_anulacion"),
  operador: text("operador"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertAdminCashMovementSchema = createInsertSchema(adminCashMovements).omit({ id: true, createdAt: true });
export type InsertAdminCashMovement = z.infer<typeof insertAdminCashMovementSchema>;
export type AdminCashMovement = typeof adminCashMovements.$inferSelect;

export const adminCashArqueos = pgTable("admin_cash_arqueos", {
  id: serial("id").primaryKey(),
  fecha: date("fecha").notNull().unique(),
  saldoSistema: numeric("saldo_sistema", { precision: 14, scale: 2 }).notNull(),
  saldoFisico: numeric("saldo_fisico", { precision: 14, scale: 2 }).notNull(),
  diferencia: numeric("diferencia", { precision: 14, scale: 2 }).notNull(),
  observaciones: text("observaciones"),
  operador: text("operador"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertAdminCashArqueoSchema = createInsertSchema(adminCashArqueos).omit({ id: true, createdAt: true });
export type InsertAdminCashArqueo = z.infer<typeof insertAdminCashArqueoSchema>;
export type AdminCashArqueo = typeof adminCashArqueos.$inferSelect;

export const adminCashConfig = pgTable("admin_cash_config", {
  id: serial("id").primaryKey(),
  fondoFijo: numeric("fondo_fijo", { precision: 14, scale: 2 }).default("0"),
  alertaBajo: numeric("alerta_bajo", { precision: 14, scale: 2 }).default("0"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

// ─── Facturación Electrónica ──────────────────────────────────────────────────

export const billingConfig = pgTable("billing_config", {
  id: serial("id").primaryKey(),
  modoArca: boolean("modo_arca").default(false),
  arcaAmbiente: text("arca_ambiente").default("ficticio"),
  cuit: text("cuit").default("33-68110008-9"),
  razonSocial: text("razon_social").default("MARAN S.A."),
  domicilioComercial: text("domicilio_comercial").default("Alameda de la Federación 698"),
  localidad: text("localidad").default("Paraná"),
  provincia: text("provincia").default("Entre Ríos"),
  cp: text("cp").default("3100"),
  condicionIva: text("condicion_iva").default("Responsable Inscripto"),
  inicioActividades: text("inicio_actividades").default("01/01/2000"),
  iibb: text("iibb"),
  telefono: text("telefono"),
  puntoVenta: integer("punto_venta").default(1),
  puntoVentaHomolog: integer("punto_venta_homolog").default(99),
  tipoPuntoVenta: text("tipo_punto_venta").default("online"),
  arcaCert: text("arca_cert"),
  arcaKey: text("arca_key"),
  arcaCuit: text("arca_cuit"),
  logoUrl: text("logo_url"),
  updatedAt: timestamp("updated_at").defaultNow(),
  // Token WSAA persistente (sobrevive restarts)
  arcaTaToken: text("arca_ta_token"),
  arcaTaSign: text("arca_ta_sign"),
  arcaTaExpiry: timestamp("arca_ta_expiry"),
  arcaTaAmbiente: text("arca_ta_ambiente"),
});

export const salesInvoices = pgTable("sales_invoices", {
  fiscalIdentity: jsonb("fiscal_identity").$type<{ environment: string; issuer: string; pointOfSale: number; type: string; operationId?: string }>(),
  id: serial("id").primaryKey(),
  tipoComprobante: text("tipo_comprobante").notNull(),
  puntoVenta: integer("punto_venta").notNull(),
  numero: integer("numero").notNull(),
  fechaEmision: date("fecha_emision").notNull(),
  fechaVtoPago: date("fecha_vto_pago"),
  clienteRazonSocial: text("cliente_razon_social").notNull(),
  clienteCuit: text("cliente_cuit"),
  clienteDni: text("cliente_dni"),
  // Tipo de documento del receptor (ej. "passport") — determina si clienteDni
  // se manda a ARCA como DocTipo 94 (Pasaporte) en vez de 96 (DNI). Solo
  // relevante hoy para Factura T (turismo), receptores extranjeros.
  clienteDocumentType: text("cliente_document_type"),
  clienteCondicionIva: text("cliente_condicion_iva").notNull(),
  clienteDomicilio: text("cliente_domicilio"),
  // Ficha elegida al emitir desde el Centro de Comprobantes. El nombre y el
  // documento anteriores siguen siendo la foto fiscal del momento de emisión.
  recipientEntityType: text("recipient_entity_type"),
  recipientEntityId: varchar("recipient_entity_id"),
  /** Área de Caja para la liquidación dividida del Centro de Comprobantes. */
  centerSettlementArea: text("center_settlement_area"),
  centerSettlementStatus: text("center_settlement_status"),
  montoNeto: numeric("monto_neto", { precision: 14, scale: 2 }).notNull(),
  montoIva21: numeric("monto_iva21", { precision: 14, scale: 2 }).default("0"),
  montoIva105: numeric("monto_iva105", { precision: 14, scale: 2 }).default("0"),
  montoExento: numeric("monto_exento", { precision: 14, scale: 2 }).default("0"),
  montoNoGravado: numeric("monto_no_gravado", { precision: 14, scale: 2 }).default("0"),
  montoTotal: numeric("monto_total", { precision: 14, scale: 2 }).notNull(),
  cae: text("cae"),
  caeFechaVto: date("cae_fecha_vto"),
  modoFicticio: boolean("modo_ficticio").default(true),
  estado: text("estado").default("emitida"),
  reservaId: varchar("reserva_id"),
  // Reservation payment claimed before ARCA.  Unlike invoice_ref (which is a
  // post-issuance display link), this is the durable ownership claim used to
  // resume an interrupted payment invoice without issuing another document.
  paymentId: varchar("payment_id"),
  // Group invoices persist their owner at issuance time. Linking the display
  // row afterwards is not enough to protect concurrent emissions.
  groupId: varchar("group_id"),
  // A group payment can fund at most one fiscal document. Kept separately
  // from group_payments.invoice_id so the claim exists before the UI link.
  groupPaymentId: varchar("group_payment_id"),
  // Durable collection intent captured before ARCA. It allows a confirmed
  // group invoice to finish linking even if the browser reloads after CAE.
  groupPaymentIntent: jsonb("group_payment_intent"),
  // Reservation credit consumption intent captured before ARCA. This is
  // deliberately separate from group semantics and remains immutable across
  // recovery retries.
  creditReapplicationIntent: jsonb("credit_reapplication_intent"),
  // SPA account that owns this invoice. Persisted at issuance so the later
  // account link cannot attach an unrelated same-value invoice.
  spaAccountId: varchar("spa_account_id"),
  folioId: varchar("folio_id"),
  notaCreditoId: integer("nota_credito_id"),
  restaurantOrderId: varchar("restaurant_order_id"),
  montoAcreditado: numeric("monto_acreditado", { precision: 14, scale: 2 }).default("0"),
  concepto: text("concepto").default("2"),
  items: jsonb("items"),
  operador: text("operador"),
  cashFormaPago: text("cash_forma_pago"),
  cashFormaPagoDetalle: jsonb("cash_forma_pago_detalle"),
  sourceChargeIds: jsonb("source_charge_ids"), // IDs de cargos del folio incluidos en esta factura
  sourceChargeAmounts: jsonb("source_charge_amounts"), // importe facturado por cada cargo del folio
  observaciones: text("observaciones"),
  // Las NC de reserva se crean antes de pedir el CAE. Estos campos conservan
  // el estado de la compensación posterior contra la factura y el Folio para
  // que un reinicio no permita emitir una segunda NC.
  reconciliationStatus: text("reconciliation_status"),
  reconciliationError: text("reconciliation_error"),
  reconciliationUpdatedAt: timestamp("reconciliation_updated_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertSalesInvoiceSchema = createInsertSchema(salesInvoices).omit({ id: true, createdAt: true });
export type InsertSalesInvoice = z.infer<typeof insertSalesInvoiceSchema>;
export type SalesInvoice = typeof salesInvoices.$inferSelect;

// Seguimiento administrativo de facturas emitidas a Empresas/Agencias en
// Cuenta Corriente — reemplaza la planilla manual que llevaba Recepción
// (envío, reclamo, pago, carga a extranet). No duplica los datos de la
// factura (número, empresa, monto, fecha ya están en sales_invoices): esta
// tabla guarda solo el seguimiento posterior, una fila por factura.
export type CcInvoiceTrackingEstado = "pendiente" | "enviada" | "reclamada" | "pagada" | "cargada_extranet";

export const ccInvoiceTracking = pgTable("cc_invoice_tracking", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  salesInvoiceId: integer("sales_invoice_id").notNull().unique(),
  estado: text("estado").$type<CcInvoiceTrackingEstado>().notNull().default("pendiente"),
  observaciones: text("observaciones"),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: varchar("updated_by"),
});

export const insertCcInvoiceTrackingSchema = createInsertSchema(ccInvoiceTracking).omit({ id: true, updatedAt: true });
export type InsertCcInvoiceTracking = z.infer<typeof insertCcInvoiceTrackingSchema>;
export type CcInvoiceTracking = typeof ccInvoiceTracking.$inferSelect;

export const invoiceCounters = pgTable("invoice_counters", {
  id: serial("id").primaryKey(),
  tipoComprobante: text("tipo_comprobante").notNull(),
  puntoVenta: integer("punto_venta").notNull(),
  ultimoNumero: integer("ultimo_numero").default(0),
});

// ─── Puntos de Venta ──────────────────────────────────────────────────────────
export const posConfigs = pgTable("pos_configs", {
  id: serial("id").primaryKey(),
  nombre: text("nombre").notNull(),
  numero: integer("numero").notNull(),
  area: text("area").notNull().default("general"),
  tipo: text("tipo").notNull().default("manual"),
  descripcion: text("descripcion"),
  activo: boolean("activo").default(true),
});
export const insertPosConfigSchema = createInsertSchema(posConfigs).omit({ id: true });
export type InsertPosConfig = z.infer<typeof insertPosConfigSchema>;
export type PosConfig = typeof posConfigs.$inferSelect;

// ─── Centros de Costo ──────────────────────────────────────────────────────────
// Lista gestionada de centros de costo (informativos, usados en Facturas de Compra).
// La agrupación del reporte "Costos por Departamento" NO usa esta tabla: se basa en el
// prefijo del código de la cuenta contable vinculada (ver accountingAccounts / server/reports/routes.ts).
export const costCenters = pgTable("cost_centers", {
  id: serial("id").primaryKey(),
  nombre: text("nombre").notNull().unique(),
  activo: boolean("activo").default(true),
  createdAt: timestamp("created_at").defaultNow(),
});
export const insertCostCenterSchema = createInsertSchema(costCenters).omit({ id: true, createdAt: true });
export type InsertCostCenter = z.infer<typeof insertCostCenterSchema>;
export type CostCenter = typeof costCenters.$inferSelect;

export const reservationChangelog = pgTable("reservation_changelog", {
  id: serial("id").primaryKey(),
  reservationId: varchar("reservation_id").notNull().references(() => reservations.id),
  fecha: timestamp("fecha").defaultNow().notNull(),
  operador: text("operador"),
  tipo: text("tipo").notNull(),
  descripcion: text("descripcion").notNull(),
});

export const insertReservationChangelogSchema = createInsertSchema(reservationChangelog).omit({ id: true, fecha: true });
export type InsertReservationChangelog = z.infer<typeof insertReservationChangelogSchema>;
export type ReservationChangelog = typeof reservationChangelog.$inferSelect;

export type LostFoundStatus = "en_custodia" | "contactado" | "entregado" | "descartado";
export type LostFoundCategory = "ropa" | "electronica" | "documento" | "accesorio" | "otro";

export const lostFoundItems = pgTable("lost_found_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  codigo: text("codigo").notNull().unique(),
  description: text("description").notNull(),
  category: text("category").$type<LostFoundCategory>().notNull().default("otro"),
  location: text("location").notNull(),
  foundDate: date("found_date").notNull(),
  foundBy: text("found_by").notNull(),
  storageLocation: text("storage_location"),
  status: text("status").$type<LostFoundStatus>().notNull().default("en_custodia"),
  guestId: varchar("guest_id"),
  reservationId: varchar("reservation_id"),
  notes: text("notes"),
  claimedBy: text("claimed_by"),
  claimedDate: date("claimed_date"),
  deliveryType: text("delivery_type"),
  deliveredBy: text("delivered_by"),
  shippingDetails: jsonb("shipping_details").$type<LostFoundShippingDetails>(),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertLostFoundSchema = createInsertSchema(lostFoundItems).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type InsertLostFound = z.infer<typeof insertLostFoundSchema>;
export type LostFoundItem = typeof lostFoundItems.$inferSelect;

// Registro de apertura/reseteo del código de la caja fuerte por habitación —
// reemplaza la planilla en papel que llevaba recepción a mano.
export const safeBoxOpenings = pgTable("safe_box_openings", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  roomId: varchar("room_id").notNull().references(() => rooms.id, { onDelete: "restrict" }),
  date: date("date").notNull(),
  openedBy: text("opened_by").notNull(),
  requestedBy: text("requested_by").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const insertSafeBoxOpeningSchema = createInsertSchema(safeBoxOpenings).omit({
  id: true, createdAt: true,
});
export type InsertSafeBoxOpening = z.infer<typeof insertSafeBoxOpeningSchema>;
export type SafeBoxOpening = typeof safeBoxOpenings.$inferSelect;

// ==================== SYSTEM INCIDENTS ====================
export type IncidentSeverity = "baja" | "media" | "alta" | "critica";
export type IncidentStatus = "pendiente" | "en_revision" | "resuelto" | "descartado";
export type IncidentModule =
  | "planning" | "reservas" | "check-in" | "check-out"
  | "grupos" | "restaurant" | "spa" | "eventos"
  | "housekeeping" | "hospitalidad" | "inventario"
  | "cajas" | "reportes" | "administracion" | "otro";

export const systemIncidents = pgTable("system_incidents", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  title: text("title").notNull(),
  description: text("description").notNull(),
  module: text("module").$type<IncidentModule>().notNull().default("otro"),
  severity: text("severity").$type<IncidentSeverity>().notNull().default("media"),
  status: text("status").$type<IncidentStatus>().notNull().default("pendiente"),
  reportedBy: text("reported_by").notNull(),
  reportedAt: timestamp("reported_at").notNull().defaultNow(),
  assignedTo: text("assigned_to"),
  resolvedBy: text("resolved_by"),
  resolvedAt: timestamp("resolved_at"),
  resolutionNotes: text("resolution_notes"),
  screenshotUrl: text("screenshot_url"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertSystemIncidentSchema = createInsertSchema(systemIncidents).omit({
  id: true, createdAt: true, updatedAt: true, resolvedAt: true,
});
export type InsertSystemIncident = z.infer<typeof insertSystemIncidentSchema>;
export type SystemIncident = typeof systemIncidents.$inferSelect;

// ==================== MANTENIMIENTO PREVENTIVO ====================
export type PreventiveFrequency = "daily" | "weekly" | "biweekly" | "monthly" | "quarterly" | "biannual" | "annual" | "custom";

export const preventiveTasks = pgTable("preventive_tasks", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  frequency: text("frequency").$type<PreventiveFrequency>().notNull().default("monthly"),
  frequencyDays: integer("frequency_days").notNull().default(30),
  roomIntervalMonths: integer("room_interval_months").notNull().default(1),
  lastDoneAt: date("last_done_at"),
  nextDueAt: date("next_due_at").notNull(),
  assignedTo: varchar("assigned_to", { length: 255 }),
  notes: text("notes"),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertPreventiveTaskSchema = createInsertSchema(preventiveTasks).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type InsertPreventiveTask = z.infer<typeof insertPreventiveTaskSchema>;
export type PreventiveTask = typeof preventiveTasks.$inferSelect;

// ==================== MOTOR FINANCIERO — FOLIOS ====================
export type FolioEntityType =
  | "reservation" | "restaurant_order" | "spa_account"
  | "group" | "event" | "company" | "agency";

export type FolioStatus = "open" | "closed" | "invoiced";

export type FolioMovementType =
  | "charge" | "payment" | "advance" | "discount"
  | "adjustment" | "transfer_in" | "transfer_out" | "void";

export const folios = pgTable("folios", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  codigo: text("codigo").notNull().unique(),
  entityType: text("entity_type").$type<FolioEntityType>().notNull(),
  entityId: varchar("entity_id").notNull(),
  status: text("status").$type<FolioStatus>().notNull().default("open"),
  totalCharges: decimal("total_charges", { precision: 12, scale: 2 }).default("0"),
  totalPayments: decimal("total_payments", { precision: 12, scale: 2 }).default("0"),
  balance: decimal("balance", { precision: 12, scale: 2 }).default("0"),
  openedAt: timestamp("opened_at").defaultNow(),
  closedAt: timestamp("closed_at"),
  closedBy: text("closed_by"),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertFolioSchema = createInsertSchema(folios).omit({ id: true, createdAt: true });
export type InsertFolio = z.infer<typeof insertFolioSchema>;
export type Folio = typeof folios.$inferSelect;

export const folioMovements = pgTable("folio_movements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  folioId: varchar("folio_id").notNull().references(() => folios.id),
  type: text("type").$type<FolioMovementType>().notNull(),
  amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
  description: text("description").notNull(),
  sourceType: text("source_type"),
  sourceId: varchar("source_id"),
  paymentMethod: text("payment_method"),
  cashMovementId: varchar("cash_movement_id"),
  relatedFolioId: varchar("related_folio_id"),
  voidedMovementId: varchar("voided_movement_id"),
  voidReason: text("void_reason"),
  registeredBy: text("registered_by"),
  receiptType: text("receipt_type"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertFolioMovementSchema = createInsertSchema(folioMovements).omit({ id: true, createdAt: true });
export type InsertFolioMovement = z.infer<typeof insertFolioMovementSchema>;
export type FolioMovement = typeof folioMovements.$inferSelect;

export type FolioWithMovements = Folio & { movements: FolioMovement[] };

// ==================== NIGHT AUDIT ====================
export type NightAuditStatus = "success" | "partial" | "failed";

export const planningDayNotes = pgTable("planning_day_notes", {
  date: text("date").primaryKey(),
  note: text("note").notNull().default(""),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type PlanningDayNote = typeof planningDayNotes.$inferSelect;

export const nightAuditLogs = pgTable("night_audit_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  auditDate: date("audit_date").notNull(),
  executedAt: timestamp("executed_at").notNull().defaultNow(),
  executedBy: text("executed_by").notNull().default("sistema"),
  isManual: boolean("is_manual").notNull().default(false),
  reservationsProcessed: integer("reservations_processed").notNull().default(0),
  reservationsSkipped: integer("reservations_skipped").notNull().default(0),
  totalPosted: decimal("total_posted", { precision: 12, scale: 2 }).notNull().default("0"),
  arrivalsNextDay: integer("arrivals_next_day").notNull().default(0),
  arrivalsWithPrepago: integer("arrivals_with_prepago").notNull().default(0),
  arrivalsWithoutPrepago: integer("arrivals_without_prepago").notNull().default(0),
  status: text("status").$type<NightAuditStatus>().notNull().default("success"),
  notes: text("notes"),
  detail: text("detail"),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertNightAuditLogSchema = createInsertSchema(nightAuditLogs).omit({
  id: true,
  createdAt: true,
});
export type InsertNightAuditLog = z.infer<typeof insertNightAuditLogSchema>;
export type NightAuditLog = typeof nightAuditLogs.$inferSelect;

// ─────────────────────────────────────────────────────────────────────────────
// Email / Respuestas Automáticas
// ─────────────────────────────────────────────────────────────────────────────

// Single-row config table (id = 1 always)
export const emailConfig = pgTable("email_config", {
  id: serial("id").primaryKey(),
  globalEnabled: boolean("global_enabled").notNull().default(false),
  provider: text("provider").notNull().default("resend"), // "resend" | "smtp"
  apiKey: text("api_key"),
  fromEmail: text("from_email").notNull().default("reservas@maransuites.com"),
  fromName: text("from_name").notNull().default("Maran Suites & Towers"),
  googleMapsUrl: text("google_maps_url"),
  // SMTP / Gmail settings
  smtpHost: text("smtp_host").default("smtp.gmail.com"),
  smtpPort: integer("smtp_port").default(587),
  smtpUser: text("smtp_user"),
  smtpPass: text("smtp_pass"),
  smtpSecure: boolean("smtp_secure").default(false),
  // Confirmation email
  confirmationEnabled: boolean("confirmation_enabled").notNull().default(true),
  confirmationSubject: text("confirmation_subject").notNull().default("Confirmación de tu reserva — Maran Suites & Towers"),
  confirmationBody: text("confirmation_body").notNull().default(DEFAULT_CONFIRMATION_BODY),
  // 2-day reminder email
  reminderEnabled: boolean("reminder_enabled").notNull().default(true),
  reminderSubject: text("reminder_subject").notNull().default("Tu estadía se acerca — Maran Suites & Towers"),
  reminderBody: text("reminder_body").notNull().default("Hola {nombre_huesped},\n\nTe recordamos que en 2 días comenzás tu estadía en Maran Suites & Towers.\n\nCheck-in: {fecha_checkin}\nCheck-out: {fecha_checkout}\nHabitación: {numero_habitacion}\n\n¡Te esperamos!\nMaran Suites & Towers"),
  // Post-checkout + survey email
  checkoutEnabled: boolean("checkout_enabled").notNull().default(true),
  checkoutDelayDays: integer("checkout_delay_days").notNull().default(1),
  checkoutSendTime: text("checkout_send_time").notNull().default("10:00"),
  checkoutSubject: text("checkout_subject").notNull().default("Gracias por tu estadía — Contanos tu experiencia"),
  checkoutBody: text("checkout_body").notNull().default("Hola {nombre_huesped},\n\nGracias por elegir Maran Suites & Towers. Esperamos que hayas disfrutado tu estadía.\n\nNos encantaría conocer tu experiencia. Completá nuestra encuesta rápida (menos de 2 minutos):\n\n{link_encuesta}\n\nTambién podés compartir tu experiencia en Google Maps:\n{link_google_maps}\n\n¡Hasta la próxima!\nMaran Suites & Towers"),
  // Email design images (stored as base64 data URLs, served via /api/public/email-images/:type)
  emailBannerBase64: text("email_banner_base64"),
  emailFooterBase64: text("email_footer_base64"),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export type EmailConfig = typeof emailConfig.$inferSelect;

// Email send log
export const emailLogs = pgTable("email_logs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  reservationId: varchar("reservation_id"),
  type: text("type").notNull(), // "confirmation" | "reminder" | "checkout"
  status: text("status").notNull(), // "sent" | "failed" | "skipped"
  recipientEmail: text("recipient_email"),
  errorMessage: text("error_message"),
  sentAt: timestamp("sent_at").defaultNow(),
});

export type EmailLog = typeof emailLogs.$inferSelect;

// Survey tokens (one per checkout)
export const surveyTokens = pgTable("survey_tokens", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  reservationId: varchar("reservation_id").notNull(),
  token: varchar("token").notNull().unique(),
  completed: boolean("completed").notNull().default(false),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").defaultNow(),
});

export type SurveyToken = typeof surveyTokens.$inferSelect;

// Survey responses
export const surveyResponses = pgTable("survey_responses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  surveyTokenId: varchar("survey_token_id").notNull().references(() => surveyTokens.id),
  ratingOverall: integer("rating_overall").notNull(),    // 1-5
  ratingRoom: integer("rating_room"),
  ratingCleanliness: integer("rating_cleanliness"),
  ratingService: integer("rating_service"),
  ratingFood: integer("rating_food"),                    // optional
  comment: text("comment"),
  guestName: text("guest_name"),
  submittedAt: timestamp("submitted_at").defaultNow(),
  areaRatings: jsonb("area_ratings").$type<Record<string,number>>().notNull().default({}),
  areaQuestions: jsonb("area_questions").$type<Record<string,string>>().notNull().default({}),
  nps: integer("nps"),
  contactRequested: boolean("contact_requested").notNull().default(false),
});

export type SurveyResponse = typeof surveyResponses.$inferSelect;

// ==================== PRESUPUESTOS ====================
export type PresupuestoEstado = "borrador" | "enviado" | "aceptado" | "vencido" | "cancelado";
export type PresupuestoSector = "alojamiento" | "restaurant" | "spa" | "evento" | "otro";

export const presupuestos = pgTable("presupuestos", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  numero: varchar("numero").notNull(),
  para: text("para").notNull(),
  cuit: text("cuit"),
  direccion: text("direccion"),
  contacto: text("contacto"),
  clienteType: varchar("cliente_type").default("libre"),
  clienteId: varchar("cliente_id"),
  fechaEmision: varchar("fecha_emision").notNull(),
  fechaVencimiento: varchar("fecha_vencimiento"),
  fechaEvento: varchar("fecha_evento"),
  fechaFin: varchar("fecha_fin"),
  estado: varchar("estado").$type<PresupuestoEstado>().notNull().default("borrador"),
  notas: text("notas"),
  condiciones: text("condiciones"),
  subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull().default("0"),
  descuentoGlobal: numeric("descuento_global", { precision: 5, scale: 2 }).notNull().default("0"),
  total: numeric("total", { precision: 12, scale: 2 }).notNull().default("0"),
  areaOrigen: varchar("area_origen").default("grupos"),
  participantes: integer("participantes"),
  createdAt: timestamp("created_at").defaultNow(),
  updatedAt: timestamp("updated_at").defaultNow(),
});

export const insertPresupuestoSchema = createInsertSchema(presupuestos).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type InsertPresupuesto = z.infer<typeof insertPresupuestoSchema>;
export type Presupuesto = typeof presupuestos.$inferSelect;

export const presupuestoItems = pgTable("presupuesto_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  presupuestoId: varchar("presupuesto_id").notNull().references(() => presupuestos.id, { onDelete: "cascade" }),
  sector: varchar("sector").$type<PresupuestoSector>().notNull().default("otro"),
  category: varchar("category"),
  descripcion: text("descripcion").notNull(),
  detalle: text("detalle"),
  cantidad: numeric("cantidad", { precision: 8, scale: 2 }).notNull().default("1"),
  // Cantidad de habitaciones (solo relevante para ítems de sector "alojamiento"): el subtotal
  // multiplica cantidadHabitaciones × cantidad(noches) × precioUnitario. Default "1" preserva
  // el cálculo anterior para ítems ya existentes y para otros sectores.
  cantidadHabitaciones: numeric("cantidad_habitaciones", { precision: 8, scale: 2 }).notNull().default("1"),
  precioUnitario: numeric("precio_unitario", { precision: 12, scale: 2 }).notNull().default("0"),
  descuento: numeric("descuento", { precision: 5, scale: 2 }).notNull().default("0"),
  subtotal: numeric("subtotal", { precision: 12, scale: 2 }).notNull().default("0"),
  orden: integer("orden").notNull().default(0),
});

export const insertPresupuestoItemSchema = createInsertSchema(presupuestoItems).omit({ id: true });
export type InsertPresupuestoItem = z.infer<typeof insertPresupuestoItemSchema>;
export type PresupuestoItem = typeof presupuestoItems.$inferSelect;

export type PresupuestoWithItems = Presupuesto & { items: PresupuestoItem[] };

// ==================== QUOTE CATALOG ITEMS ====================
export const quoteCatalogItems = pgTable("quote_catalog_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  area: varchar("area").notNull(),
  category: varchar("category").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  price: numeric("price", { precision: 12, scale: 2 }).notNull().default("0"),
  priceSpecial: numeric("price_special", { precision: 12, scale: 2 }),
  unit: varchar("unit", { length: 100 }).notNull().default("por persona"),
  isActive: boolean("is_active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});
export const insertQuoteCatalogItemSchema = createInsertSchema(quoteCatalogItems).omit({ id: true });
export type InsertQuoteCatalogItem = z.infer<typeof insertQuoteCatalogItemSchema>;
export type QuoteCatalogItem = typeof quoteCatalogItems.$inferSelect;

// ==================== QUOTE CONDITIONS ====================
export const quoteConditions = pgTable("quote_conditions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  area: varchar("area").notNull().unique(),
  content: text("content").notNull().default(""),
  updatedAt: timestamp("updated_at").defaultNow(),
});
export type QuoteConditions = typeof quoteConditions.$inferSelect;

// Reservation Companions
export const reservationCompanions = pgTable("reservation_companions", {
  profileMemberId: varchar("profile_member_id", { length: 100 }),
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  reservationId: varchar("reservation_id").notNull().references(() => reservations.id, { onDelete: "cascade" }),
  firstName: varchar("first_name", { length: 100 }).notNull(),
  lastName: varchar("last_name", { length: 100 }).notNull(),
  documentType: varchar("document_type", { length: 20 }).notNull().default("DNI"),
  documentNumber: varchar("document_number", { length: 50 }),
  dateOfBirth: date("date_of_birth"),
  nationality: varchar("nationality", { length: 100 }),
  guestId: varchar("guest_id").references(() => guests.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at").defaultNow(),
});

export const insertReservationCompanionSchema = createInsertSchema(reservationCompanions).omit({ id: true, createdAt: true });
export type InsertReservationCompanion = z.infer<typeof insertReservationCompanionSchema>;
export type ReservationCompanion = typeof reservationCompanions.$inferSelect;

// ==================== ELEMENTOS PRESTADOS ====================
export const loanItems = pgTable("loan_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  description: text("description"),
  totalQuantity: integer("total_quantity").notNull().default(1),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});
export const insertLoanItemSchema = createInsertSchema(loanItems).omit({ id: true });
export type InsertLoanItem = z.infer<typeof insertLoanItemSchema>;
export type LoanItem = typeof loanItems.$inferSelect;

// ==================== BACKUP LOGS ====================
export const backupLogs = pgTable("backup_logs", {
  id: serial("id").primaryKey(),
  type: text("type").notNull(), // "scheduled" | "manual_email" | "manual_download" | "restore_test"
  status: text("status").notNull(), // "success" | "error" | "skipped"
  destination: text("destination"), // email address or null
  fileSizeBytes: integer("file_size_bytes"),
  durationMs: integer("duration_ms"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export type BackupLog = typeof backupLogs.$inferSelect;

export const itemLoans = pgTable("item_loans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  loanItemId: varchar("loan_item_id").notNull().references(() => loanItems.id),
  roomNumber: text("room_number").notNull(),
  quantity: integer("quantity").notNull().default(1),
  lentAt: timestamp("lent_at").defaultNow(),
  returnedAt: timestamp("returned_at"),
  notes: text("notes"),
  registeredBy: text("registered_by"),
});
export const insertItemLoanSchema = createInsertSchema(itemLoans).omit({ id: true, lentAt: true, returnedAt: true });
export type InsertItemLoan = z.infer<typeof insertItemLoanSchema>;
export type ItemLoan = typeof itemLoans.$inferSelect;
export type ItemLoanWithItem = ItemLoan & { loanItem: LoanItem };

// ── Gift Vouchers ──────────────────────────────────────────────────────────────
export type GiftVoucherArea = "alojamiento" | "restaurant" | "spa" | "otro";
// reservado: aplicado a una operación (reserva, pedido) que todavía no se completó —
// no es definitivo, se libera si esa operación se cancela.
// utilizado: la operación a la que se aplicó ya se completó/facturó.
export type GiftVoucherStatus = "activo" | "activo_facturado" | "reservado" | "utilizado" | "vencido" | "cancelado";
export type GiftVoucherValueType = "monetario" | "descriptivo";

export const giftVouchers = pgTable("gift_vouchers", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  voucherCode: text("voucher_code").notNull().unique(),
  area: text("area").$type<GiftVoucherArea>().notNull(),
  description: text("description").notNull(),
  valueType: text("value_type").$type<GiftVoucherValueType>().notNull().default("monetario"),
  valueAmount: decimal("value_amount", { precision: 10, scale: 2 }),
  buyerName: text("buyer_name").notNull(),
  buyerPhone: text("buyer_phone"),
  buyerEmail: text("buyer_email"),
  beneficiaryName: text("beneficiary_name"),
  status: text("status").$type<GiftVoucherStatus>().notNull().default("activo"),
  issuedAt: timestamp("issued_at").notNull().defaultNow(),
  expiresAt: date("expires_at"),
  usedAt: timestamp("used_at"),
  usedBy: text("used_by"),
  usedNotes: text("used_notes"),
  pricePaid: decimal("price_paid", { precision: 10, scale: 2 }),
  paymentMethod: text("payment_method"),
  // Comprobante fiscal de la VENTA del voucher (si corresponde) — separado del
  // comprobante de la operación donde luego se lo consume, que vive en la
  // aplicación (gift_voucher_applications), no acá.
  saleInvoiceId: integer("sale_invoice_id").references(() => salesInvoices.id),
  // Presente solo en un voucher "por prestación" (regalar un tratamiento SPA
  // concreto, no un monto): la venta anticipada de la que nació. Mientras
  // esté seteado, el estado del voucher lo dicta el turno vendido — agendar
  // lo pasa a "reservado", completarlo a "utilizado" (ver routes/spa.ts) —
  // en vez de la acción manual de "Marcar como utilizado".
  linkedTreatmentSaleId: varchar("linked_treatment_sale_id").references(() => spaTreatmentSales.id),
  cancelledAt: timestamp("cancelled_at"),
  cancelledBy: text("cancelled_by"),
  cancelReason: text("cancel_reason"),
  notes: text("notes"),
  createdBy: text("created_by"),
});

export const insertGiftVoucherSchema = createInsertSchema(giftVouchers).omit({ id: true, issuedAt: true, usedAt: true });
export type InsertGiftVoucher = z.infer<typeof insertGiftVoucherSchema>;
export type GiftVoucher = typeof giftVouchers.$inferSelect;

// Cada vez que un voucher se aplica a una operación real (reserva, pedido de
// restaurant). Es la fuente de verdad de "dónde está usado" un voucher — evita
// depender de un solo campo de estado y permite bloquear el doble uso con un
// SELECT ... FOR UPDATE sobre estas filas dentro de una transacción.
export type GiftVoucherApplicationTargetType = "reservation" | "restaurant_order" | "spa_account";
export type GiftVoucherApplicationStatus = "reservado" | "utilizado" | "liberado";

export const giftVoucherApplications = pgTable("gift_voucher_applications", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  voucherId: varchar("voucher_id").notNull().references(() => giftVouchers.id),
  targetType: text("target_type").$type<GiftVoucherApplicationTargetType>().notNull(),
  targetId: varchar("target_id").notNull(),
  amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
  status: text("status").$type<GiftVoucherApplicationStatus>().notNull().default("reservado"),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  consumedAt: timestamp("consumed_at"),
  releasedAt: timestamp("released_at"),
  releasedBy: text("released_by"),
  releaseReason: text("release_reason"),
});

export const insertGiftVoucherApplicationSchema = createInsertSchema(giftVoucherApplications).omit({ id: true, createdAt: true });
export type InsertGiftVoucherApplication = z.infer<typeof insertGiftVoucherApplicationSchema>;
export type GiftVoucherApplication = typeof giftVoucherApplications.$inferSelect;

// Auditoría estructurada de un voucher: cada cambio de estado o de campo
// editable queda registrado acá, no solo en un texto libre.
export type GiftVoucherEventType =
  | "emitido" | "facturado" | "reservado" | "liberado" | "utilizado"
  | "cancelado" | "reactivado" | "vencido" | "editado";

export const giftVoucherEvents = pgTable("gift_voucher_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  voucherId: varchar("voucher_id").notNull().references(() => giftVouchers.id),
  eventType: text("event_type").$type<GiftVoucherEventType>().notNull(),
  fromStatus: text("from_status").$type<GiftVoucherStatus>(),
  toStatus: text("to_status").$type<GiftVoucherStatus>(),
  fieldChanged: text("field_changed"),
  oldValue: text("old_value"),
  newValue: text("new_value"),
  reason: text("reason"),
  performedBy: text("performed_by"),
  performedAt: timestamp("performed_at").notNull().defaultNow(),
});

export const insertGiftVoucherEventSchema = createInsertSchema(giftVoucherEvents).omit({ id: true, performedAt: true });
export type InsertGiftVoucherEvent = z.infer<typeof insertGiftVoucherEventSchema>;
export type GiftVoucherEvent = typeof giftVoucherEvents.$inferSelect;

// ==================== TOMA DE INVENTARIO ====================
export const inventoryCounts = pgTable("inventory_counts", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  date: date("date").notNull(),
  warehouseId: varchar("warehouse_id").references(() => inventoryWarehouses.id),
  area: text("area"),                          // null = todos los artículos
  status: text("status").notNull().default("borrador"), // "borrador" | "cerrado"
  notes: text("notes"),
  createdBy: text("created_by"),
  closedAt: timestamp("closed_at"),
  closedBy: text("closed_by"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export type InventoryCount = typeof inventoryCounts.$inferSelect;
export type InsertInventoryCount = typeof inventoryCounts.$inferInsert;

export const inventoryCountItems = pgTable("inventory_count_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  countId: varchar("count_id").notNull(),
  itemId: varchar("item_id").notNull(),
  itemName: text("item_name").notNull(),
  unit: text("unit").notNull().default("unidad"),
  snapshotMovementCount: bigint("snapshot_movement_count", {mode:"number"}),
  expectedStock: decimal("expected_stock", { precision: 10, scale: 3 }).notNull().default("0"),
  actualStock: decimal("actual_stock", { precision: 10, scale: 3 }),
  notes: text("notes"),
});
export type InventoryCountItem = typeof inventoryCountItems.$inferSelect;
export type InsertInventoryCountItem = typeof inventoryCountItems.$inferInsert;

// ==================== INTERNAL MOVEMENTS (Movimientos Internos / Vouchers de descarga) ====================

export const internalMovements = pgTable("internal_movements", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  date: date("date").notNull(),
  motivo: text("motivo").notNull(), // desayuno | evento | desperdicio | otro
  descripcion: text("descripcion"),
  notes: text("notes"),
  createdBy: text("created_by"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
export type InternalMovement = typeof internalMovements.$inferSelect;

export const internalMovementItems = pgTable("internal_movement_items", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  movementId: varchar("movement_id").notNull(),
  itemId: varchar("item_id").notNull(),
  itemName: text("item_name").notNull(),
  unit: text("unit").notNull().default("unidad"),
  quantity: decimal("quantity", { precision: 10, scale: 3 }).notNull(),
  costPrice: decimal("cost_price", { precision: 10, scale: 2 }).notNull().default("0"),
  notes: text("notes"),
});
export type InternalMovementItem = typeof internalMovementItems.$inferSelect;


// Durable configuration and guards for Inventory stage 2. No legacy balances are migrated.
export const inventoryUnitConversions = pgTable("inventory_unit_conversions", {
  itemId: varchar("item_id").notNull().references(() => inventoryItems.id),
  fromUnit: text("from_unit").notNull(),
  factor: numeric("factor", {precision:18,scale:9}).notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => [primaryKey({columns:[table.itemId,table.fromUnit]}),check("inventory_unit_conversions_factor_check",sql`${table.factor}>0`)]);

export const inventoryConsumptionJobs = pgTable("inventory_consumption_jobs", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sourceType: text("source_type").notNull(),
  sourceId: varchar("source_id").notNull(),
  status: text("status").$type<"pending"|"completed"|"cancelled">().notNull().default("pending"),
  lines: jsonb("lines").notNull(),
  error: text("error"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
  actor: varchar("actor"),
}, table => [unique("inventory_consumption_jobs_source_type_source_id_key").on(table.sourceType,table.sourceId),index("inventory_consumption_jobs_pending_idx").on(table.status,table.createdAt),check("inventory_consumption_jobs_status_check",sql`${table.status} IN ('pending','completed','cancelled')`)]);

export const inventorySourceReversals = pgTable("inventory_source_reversals", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  sourceType: text("source_type").notNull(),
  sourceId: varchar("source_id").notNull(),
  reason: text("reason").notNull(),
  actor: varchar("actor").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
}, table => [unique("inventory_source_reversals_source_type_source_id_key").on(table.sourceType,table.sourceId)]);

export const inventoryProductionRequests = pgTable("inventory_production_requests", {
  requestId: varchar("request_id").primaryKey(),
  payload: jsonb("payload").notNull(),
  runId: varchar("run_id").references(() => productionRuns.id),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const inventoryLocationPolicies = pgTable("inventory_location_policies", {
  warehouseId: varchar("warehouse_id").notNull().references(() => inventoryWarehouses.id),
  itemId: varchar("item_id").notNull().references(() => inventoryItems.id),
  minStock: decimal("min_stock", {precision:10,scale:3}).notNull(),
  criticalStock: decimal("critical_stock", {precision:10,scale:3}),
  isExpected: boolean("is_expected").notNull().default(true),
  updatedAt: timestamp("updated_at").defaultNow(),
}, table => ({pairPrimary: primaryKey({columns:[table.warehouseId,table.itemId]})}));

// ==================== REVENUE MANAGEMENT ====================
// v1: tablero de ocupación/ADR/RevPAR, pace report, calendario de demanda,
// tarifas de competencia (carga manual) y motor de sugerencias explicable.
// El motor de sugerencias nunca escribe en rate_plans: solo informa.

export type RevenueDemandEventCategory = "feriado" | "evento_ciudad" | "otro";
export type RevenueDemandEventImpact = "alto" | "medio" | "bajo";

export const revenueDemandEvents = pgTable("revenue_demand_events", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull(),
  startDate: date("start_date").notNull(),
  endDate: date("end_date").notNull(),
  category: text("category").$type<RevenueDemandEventCategory>().notNull().default("otro"),
  impact: text("impact").$type<RevenueDemandEventImpact>().notNull().default("medio"),
  notes: text("notes"),
  createdBy: varchar("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
}, table => [check("revenue_demand_events_category_check", sql`${table.category} IN ('feriado','evento_ciudad','otro')`),
  check("revenue_demand_events_impact_check", sql`${table.impact} IN ('alto','medio','bajo')`),
  check("revenue_demand_events_date_range_check", sql`${table.endDate} >= ${table.startDate}`),
  index("revenue_demand_events_range_idx").on(table.startDate, table.endDate)]);

export const insertRevenueDemandEventSchema = createInsertSchema(revenueDemandEvents, {
  category: z.enum(["feriado", "evento_ciudad", "otro"]),
  impact: z.enum(["alto", "medio", "bajo"]),
}).omit({
  id: true, createdAt: true, updatedAt: true,
});
export type InsertRevenueDemandEvent = z.infer<typeof insertRevenueDemandEventSchema>;
export type RevenueDemandEvent = typeof revenueDemandEvents.$inferSelect;

// Carga manual de tarifas de competidores. Sin scraping: el dato lo ingresa
// un operador a partir de lo que ve en OTAs/webs de la competencia.
// refundable/occupancy/breakfastIncluded/taxesIncluded quedan nullable a
// propósito: son las "condiciones" necesarias para una comparación justa
// contra nuestra tarifa publicada (misma reembolsabilidad, mismo tramo de
// ocupación, mismo desayuno incluido/no incluido, mismos impuestos
// incluidos/no incluidos). Mientras el operador no las cargue, la fila sigue
// siendo válida como referencia manual en la pantalla de Tarifas de
// Competencia, pero el motor de sugerencias la excluye explícitamente — ver
// buildCompetitorComparisons.
export const competitorRates = pgTable("competitor_rates", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  competitorName: text("competitor_name").notNull(),
  roomTypeId: varchar("room_type_id").references(() => roomTypes.id),
  stayDate: date("stay_date").notNull(),
  rate: decimal("rate", { precision: 12, scale: 2 }).notNull(),
  currency: text("currency").notNull().default("ARS"),
  refundable: boolean("refundable"),
  occupancy: integer("occupancy"),
  breakfastIncluded: boolean("breakfast_included"),
  taxesIncluded: boolean("taxes_included"),
  sourceNote: text("source_note"),
  createdBy: varchar("created_by"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => [check("competitor_rates_rate_check", sql`${table.rate} >= 0`),
  check("competitor_rates_occupancy_check", sql`${table.occupancy} IS NULL OR ${table.occupancy} BETWEEN 1 AND 4`),
  index("competitor_rates_stay_date_idx").on(table.stayDate)]);

export const insertCompetitorRateSchema = createInsertSchema(competitorRates).omit({
  id: true, createdAt: true,
});
export type InsertCompetitorRate = z.infer<typeof insertCompetitorRateSchema>;
export type CompetitorRate = typeof competitorRates.$inferSelect;

// Una fila por (snapshotDate, stayDate): "al día snapshotDate, la fecha
// stayDate tenía esta cantidad de habitaciones vendidas e ingreso". Permite
// reconstruir pace reports reales a futuro sin inventar historial retroactivo.
export const revenuePaceSnapshots = pgTable("revenue_pace_snapshots", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  snapshotDate: date("snapshot_date").notNull(),
  stayDate: date("stay_date").notNull(),
  roomsSold: integer("rooms_sold").notNull().default(0),
  roomRevenue: decimal("room_revenue", { precision: 12, scale: 2 }).notNull().default("0"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
}, table => [unique("revenue_pace_snapshots_snapshot_stay_key").on(table.snapshotDate, table.stayDate),
  index("revenue_pace_snapshots_stay_date_idx").on(table.stayDate)]);

export const insertRevenuePaceSnapshotSchema = createInsertSchema(revenuePaceSnapshots).omit({
  id: true, createdAt: true,
});
export type InsertRevenuePaceSnapshot = z.infer<typeof insertRevenuePaceSnapshotSchema>;
export type RevenuePaceSnapshot = typeof revenuePaceSnapshots.$inferSelect;

// Un registro por snapshotDate: define explícitamente cómo y cuándo se
// capturó cada día (mecanismo auditable, no implícito). Se escribe dentro de
// la MISMA transacción que las filas de revenuePaceSnapshots de ese día: si
// el proceso se interrumpe a mitad de camino, Postgres descarta todo (ni el
// log ni las filas de snapshot quedan a medias) — por eso "status" acá
// siempre refleja un intento que o bien no llegó a confirmarse (no existe
// fila) o se completó por entero ("completed"). También es la fuente para
// detectar huecos reales de historial (días sin captura).
export type RevenuePaceSnapshotRunStatus = "completed";

export const revenuePaceSnapshotRuns = pgTable("revenue_pace_snapshot_runs", {
  snapshotDate: date("snapshot_date").primaryKey(),
  startedAt: timestamp("started_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at").notNull().defaultNow(),
  status: text("status").$type<RevenuePaceSnapshotRunStatus>().notNull().default("completed"),
  daysCaptured: integer("days_captured").notNull().default(0),
  horizonDays: integer("horizon_days").notNull().default(0),
}, table => [check("revenue_pace_snapshot_runs_status_check", sql`${table.status} = 'completed'`)]);

export const insertRevenuePaceSnapshotRunSchema = createInsertSchema(revenuePaceSnapshotRuns).omit({
  startedAt: true, completedAt: true,
});
export type InsertRevenuePaceSnapshotRun = z.infer<typeof insertRevenuePaceSnapshotRunSchema>;
export type RevenuePaceSnapshotRun = typeof revenuePaceSnapshotRuns.$inferSelect;

// Plan tarifario de referencia por tipo de habitación, configurado a mano
// por un administrador (api:revenue:configure). Reemplaza cualquier
// heurística automática ("el plan más reciente") para decidir contra qué
// tarifa propia se compara la competencia: mientras un tipo de habitación
// no tenga fila acá, su comparación queda excluida del motor (igual criterio
// que las condiciones faltantes en competitor_rates — nunca se adivina).
// includesBreakfast vive acá (no en rate_plans, que no tiene este concepto)
// porque es quien declara a qué representa el plan elegido como referencia;
// impuestos incluidos NO se agrega como columna porque ya es un invariante
// fijo del sistema (client/src/pages/rate-plans.tsx: "Todas las tarifas
// incluyen IVA") — no hay nada que configurar ahí, ver OUR_RATES_INCLUDE_TAXES
// en server/revenue/competitorPricing.ts.
export const revenueReferenceRatePlans = pgTable("revenue_reference_rate_plans", {
  roomTypeId: varchar("room_type_id").primaryKey().references(() => roomTypes.id),
  ratePlanId: varchar("rate_plan_id").notNull().references(() => ratePlans.id),
  includesBreakfast: boolean("includes_breakfast").notNull().default(false),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: varchar("updated_by"),
});

export const insertRevenueReferenceRatePlanSchema = createInsertSchema(revenueReferenceRatePlans).omit({
  updatedAt: true,
});
export type InsertRevenueReferenceRatePlan = z.infer<typeof insertRevenueReferenceRatePlanSchema>;
export type RevenueReferenceRatePlan = typeof revenueReferenceRatePlans.$inferSelect;

// Configuración (fila única, id=1) del motor de sugerencias de tarifa.
// El motor solo lee esta config y produce texto explicativo: nunca escribe
// en rate_plans ni aplica nada automáticamente.
export const revenueRateSuggestionConfig = pgTable("revenue_rate_suggestion_config", {
  id: integer("id").primaryKey().default(1),
  highOccupancyThresholdPct: decimal("high_occupancy_threshold_pct", { precision: 5, scale: 2 }).notNull().default("80"),
  lowOccupancyThresholdPct: decimal("low_occupancy_threshold_pct", { precision: 5, scale: 2 }).notNull().default("40"),
  increaseSuggestionPct: decimal("increase_suggestion_pct", { precision: 5, scale: 2 }).notNull().default("10"),
  decreaseSuggestionPct: decimal("decrease_suggestion_pct", { precision: 5, scale: 2 }).notNull().default("10"),
  considerDemandEvents: boolean("consider_demand_events").notNull().default(true),
  considerCompetitorRates: boolean("consider_competitor_rates").notNull().default(true),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: varchar("updated_by"),
}, table => [check("revenue_rate_suggestion_config_single_row_check", sql`${table.id} = 1`)]);

export const insertRevenueRateSuggestionConfigSchema = createInsertSchema(revenueRateSuggestionConfig).omit({
  updatedAt: true,
});
export type InsertRevenueRateSuggestionConfig = z.infer<typeof insertRevenueRateSuggestionConfigSchema>;
export type RevenueRateSuggestionConfig = typeof revenueRateSuggestionConfig.$inferSelect;
