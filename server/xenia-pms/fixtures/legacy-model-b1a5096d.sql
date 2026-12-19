CREATE SEQUENCE group_payments_receipt_number_seq;
CREATE SEQUENCE "public"."account_movement_receipt_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
CREATE SEQUENCE "public"."cash_movements_receipt_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;
CREATE TABLE "account_movement_allocations" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pago_id" varchar NOT NULL,
	"cargo_id" varchar NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"voided" boolean DEFAULT false NOT NULL,
	"voided_at" timestamp,
	"voided_by" varchar,
	"void_reason" text
);

CREATE TABLE "account_movements" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" varchar NOT NULL,
	"date" date NOT NULL,
	"type" text NOT NULL,
	"description" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"reservation_id" varchar,
	"reservation_code" text,
	"guest_name" text,
	"reference" text,
	"payment_method" text,
	"payment_id" varchar,
	"group_payment_id" varchar,
	"retentions" jsonb,
	"area" text,
	"created_by" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"receipt_number" text,
	"voided" boolean DEFAULT false NOT NULL,
	"voided_at" timestamp,
	"voided_by" varchar,
	"void_reason" text,
	"reversal_movement_id" varchar,
	"reversal_of_movement_id" varchar
);

CREATE TABLE "accounting_accounts" (
	"id" serial PRIMARY KEY NOT NULL,
	"codigo" text NOT NULL,
	"nombre" text NOT NULL,
	"tipo" text NOT NULL,
	"nivel" integer DEFAULT 1,
	"activo" boolean DEFAULT true,
	"area" text,
	CONSTRAINT "accounting_accounts_codigo_unique" UNIQUE("codigo")
);

CREATE TABLE "accounting_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"numero_minuta" integer NOT NULL,
	"fecha" date NOT NULL,
	"periodo" text NOT NULL,
	"concepto" text NOT NULL,
	"tipo_origen" text NOT NULL,
	"origen_id" integer,
	"origen_tipo" text,
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "accounting_entry_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"entry_id" integer NOT NULL,
	"account_id" integer NOT NULL,
	"comprobante_tipo" text,
	"comprobante_numero" text,
	"proveedor_nombre" text,
	"debe" numeric(14, 2) DEFAULT '0',
	"haber" numeric(14, 2) DEFAULT '0'
);

CREATE TABLE "accounting_suppliers" (
	"id" serial PRIMARY KEY NOT NULL,
	"razon_social" text NOT NULL,
	"cuit" text NOT NULL,
	"domicilio" text,
	"localidad" text,
	"provincia" text DEFAULT 'Entre Rios',
	"cp" text,
	"condicion_iva" text NOT NULL,
	"alicuota_iibb" numeric(6, 4) DEFAULT '0',
	"alicuota_ganancias" numeric(6, 4) DEFAULT '0',
	"alicuota_iva" numeric(6, 4) DEFAULT '0',
	"cbu" text,
	"banco" text,
	"cuenta_contable_id" integer,
	"activo" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "accounting_suppliers_cuit_unique" UNIQUE("cuit")
);

CREATE TABLE "admin_cash_arqueos" (
	"id" serial PRIMARY KEY NOT NULL,
	"fecha" date NOT NULL,
	"saldo_sistema" numeric(14, 2) NOT NULL,
	"saldo_fisico" numeric(14, 2) NOT NULL,
	"diferencia" numeric(14, 2) NOT NULL,
	"observaciones" text,
	"operador" text,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "admin_cash_arqueos_fecha_unique" UNIQUE("fecha")
);

CREATE TABLE "admin_cash_config" (
	"id" serial PRIMARY KEY NOT NULL,
	"fondo_fijo" numeric(14, 2) DEFAULT '0',
	"alerta_bajo" numeric(14, 2) DEFAULT '0',
	"updated_at" timestamp DEFAULT now()
);

CREATE TABLE "admin_cash_movements" (
	"id" serial PRIMARY KEY NOT NULL,
	"fecha" date NOT NULL,
	"hora" text,
	"tipo" text NOT NULL,
	"concepto" text NOT NULL,
	"importe" numeric(14, 2) NOT NULL,
	"signo" text NOT NULL,
	"cuenta_contable_id" integer,
	"centro_costo" text,
	"payment_order_id" integer,
	"area_origen" text,
	"cierre_origen_id" integer,
	"anulado" boolean DEFAULT false,
	"motivo_anulacion" text,
	"operador" text,
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "agencies" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"razon_social" text NOT NULL,
	"nombre_fantasia" text,
	"direccion" text,
	"pais" text DEFAULT 'Argentina',
	"codigo_postal" text,
	"localidad" text,
	"provincia" text,
	"telefono" text,
	"email" text,
	"cuil_cuit" text NOT NULL,
	"numero_fiscal" text,
	"condicion_iva" text DEFAULT 'responsable_inscripto',
	"contact_name" text,
	"contact_email" text,
	"contact_phone" text,
	"commission_rate" numeric(5, 2) DEFAULT '0',
	"credit_limit" numeric(12, 2) DEFAULT '0',
	"payment_term_days" integer DEFAULT 30,
	"notes" text,
	"condicion_venta_predeterminada" text DEFAULT 'contado',
	"tarifa_convenio" text,
	"is_active" text DEFAULT 'true',
	"created_at" timestamp
);

CREATE TABLE "audit_logs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" varchar,
	"user_name" text,
	"action" text NOT NULL,
	"module" text NOT NULL,
	"entity_type" text,
	"entity_id" varchar,
	"description" text NOT NULL,
	"details" text,
	"ip_address" text,
	"timestamp" timestamp NOT NULL
);

CREATE TABLE "backup_logs" (
	"id" serial PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"status" text NOT NULL,
	"destination" text,
	"file_size_bytes" integer,
	"duration_ms" integer,
	"error_message" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "bed_types" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"display_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "bed_types_code_unique" UNIQUE("code")
);

CREATE TABLE "billing_config" (
	"id" serial PRIMARY KEY NOT NULL,
	"modo_arca" boolean DEFAULT false,
	"arca_ambiente" text DEFAULT 'ficticio',
	"cuit" text DEFAULT '33-68110008-9',
	"razon_social" text DEFAULT 'MARAN S.A.',
	"domicilio_comercial" text DEFAULT 'Alameda de la Federación 698',
	"localidad" text DEFAULT 'Paraná',
	"provincia" text DEFAULT 'Entre Ríos',
	"cp" text DEFAULT '3100',
	"condicion_iva" text DEFAULT 'Responsable Inscripto',
	"inicio_actividades" text DEFAULT '01/01/2000',
	"iibb" text,
	"telefono" text,
	"punto_venta" integer DEFAULT 1,
	"punto_venta_homolog" integer DEFAULT 99,
	"tipo_punto_venta" text DEFAULT 'online',
	"arca_cert" text,
	"arca_key" text,
	"arca_cuit" text,
	"logo_url" text,
	"updated_at" timestamp DEFAULT now(),
	"arca_ta_token" text,
	"arca_ta_sign" text,
	"arca_ta_expiry" timestamp,
	"arca_ta_ambiente" text
);

CREATE TABLE "brands" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"is_active" text DEFAULT 'true'
);

CREATE TABLE "breakfast_catalog_items" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_source_type" text NOT NULL,
	"inventory_item_id" varchar,
	"recipe_id" varchar,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" text DEFAULT 'true' NOT NULL
);

CREATE TABLE "breakfast_days" (
	"date" date PRIMARY KEY NOT NULL,
	"pax" integer NOT NULL,
	"notes" text,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"updated_by" text
);

CREATE TABLE "breakfast_entries" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"catalog_item_id" varchar,
	"item_source_type" text NOT NULL,
	"inventory_item_id" varchar,
	"recipe_id" varchar,
	"item_name" text NOT NULL,
	"unit" text NOT NULL,
	"unit_cost_snapshot" numeric(10, 4) DEFAULT '0' NOT NULL,
	"quantity_out" numeric(10, 3) DEFAULT '0' NOT NULL,
	"quantity_recovered" numeric(10, 3) DEFAULT '0' NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"updated_by" text
);

CREATE TABLE "cancelled_reservation_logs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_code" text NOT NULL,
	"guest_name" text NOT NULL,
	"room_number" text NOT NULL,
	"check_in_date" date NOT NULL,
	"check_out_date" date NOT NULL,
	"cancellation_date" timestamp NOT NULL,
	"cancelled_by" varchar,
	"reason" text,
	"reservation_id" varchar,
	"total_amount" text
);

CREATE TABLE "cash_closing_summaries" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shift_id" varchar NOT NULL,
	"area" text NOT NULL,
	"total_cash" numeric(10, 2) DEFAULT '0',
	"total_debit_card" numeric(10, 2) DEFAULT '0',
	"total_credit_card" numeric(10, 2) DEFAULT '0',
	"total_transfer" numeric(10, 2) DEFAULT '0',
	"total_mercadopago" numeric(10, 2) DEFAULT '0',
	"total_current_account" numeric(10, 2) DEFAULT '0',
	"total_room_charge" numeric(10, 2) DEFAULT '0',
	"total_voucher" numeric(10, 2) DEFAULT '0',
	"non_cash_settlements_total" numeric(10, 2) DEFAULT '0',
	"non_cash_settlements_count" integer DEFAULT 0,
	"total_general" numeric(10, 2) DEFAULT '0',
	"transaction_count" integer DEFAULT 0,
	"closed_at" timestamp DEFAULT now(),
	"closed_by" text,
	"notes" text
);

CREATE TABLE "cash_movements" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shift_id" varchar,
	"area" text NOT NULL,
	"source_type" text NOT NULL,
	"source_id" varchar,
	"source_label" text,
	"payment_method" text NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"movement_type" text DEFAULT 'income' NOT NULL,
	"receipt_type" text,
	"receipt_number" text,
	"proveedor" text,
	"expense_category" text,
	"registered_by" text,
	"payment_id" varchar,
	"created_at" timestamp DEFAULT now(),
	"anulado" boolean DEFAULT false NOT NULL,
	"motivo_anulacion" text,
	"anulado_por" text,
	"anulado_at" timestamp
);

CREATE TABLE "cash_register_configs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"area" text NOT NULL,
	"area_label" text NOT NULL,
	"shifts_per_day" integer DEFAULT 1 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "cash_register_configs_area_unique" UNIQUE("area")
);

CREATE TABLE "cash_shifts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"area" text NOT NULL,
	"shift_number" integer NOT NULL,
	"opened_by" text,
	"closed_by" text,
	"opened_at" timestamp DEFAULT now() NOT NULL,
	"closed_at" timestamp,
	"status" text DEFAULT 'open' NOT NULL,
	"notes" text,
	"created_at" timestamp DEFAULT now(),
	"auto_creado" boolean DEFAULT false,
	"turno_anterior_id" varchar,
	"turno_tipo" text
);

CREATE TABLE "cc_invoice_tracking" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sales_invoice_id" integer NOT NULL,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"observaciones" text,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"updated_by" varchar,
	CONSTRAINT "cc_invoice_tracking_sales_invoice_id_unique" UNIQUE("sales_invoice_id")
);

CREATE TABLE "channex_bookings" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" varchar NOT NULL,
	"channex_booking_id" text NOT NULL,
	"channex_revision_id" text,
	"status" text DEFAULT 'new' NOT NULL,
	"ota_name" text,
	"guest_name" text,
	"guest_email" text,
	"guest_phone" text,
	"arrival_date" date,
	"departure_date" date,
	"adults" integer,
	"children" integer,
	"infants" integer,
	"currency" text,
	"total_amount" numeric(10, 2),
	"commission_amount" numeric(10, 2),
	"net_amount" numeric(10, 2),
	"channex_room_type_id" text,
	"channex_rate_plan_id" text,
	"is_mapped" boolean DEFAULT false NOT NULL,
	"raw_payload" jsonb,
	"error_message" text,
	"imported_at" timestamp,
	"imported_by" varchar,
	"acknowledged_revision_id" text,
	"acknowledged_at" timestamp,
	"created_at" timestamp NOT NULL,
	"updated_at" timestamp NOT NULL
);

CREATE TABLE "channex_connections" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"environment" text DEFAULT 'demo' NOT NULL,
	"channex_property_id" text NOT NULL,
	"api_key" text,
	"api_key_encrypted" text,
	"base_url" text DEFAULT 'https://staging.channex.io/api/v1' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_catalog_sync_at" timestamp,
	"last_booking_sync_at" timestamp,
	"created_at" timestamp NOT NULL
);

CREATE TABLE "channex_rate_plan_mappings" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" varchar NOT NULL,
	"channex_rate_plan_id" text NOT NULL,
	"channex_rate_plan_title" text NOT NULL,
	"sell_mode" text,
	"rate_mode" text,
	"occupancies" integer[],
	"remote_present" boolean DEFAULT true NOT NULL,
	"channex_room_type_id" text NOT NULL,
	"rate_plan_id" varchar,
	"created_at" timestamp NOT NULL
);

CREATE TABLE "channex_room_type_mappings" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" varchar NOT NULL,
	"channex_room_type_id" text NOT NULL,
	"channex_room_type_title" text NOT NULL,
	"room_type_id" varchar,
	"room_ids" text[],
	"created_at" timestamp NOT NULL
);

CREATE TABLE "charge_types" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"label" text NOT NULL,
	"description" text NOT NULL,
	"default_amount" numeric(10, 2) NOT NULL,
	"category" text DEFAULT 'otros' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"allow_price_edit" boolean DEFAULT false NOT NULL,
	"allow_recurring" boolean DEFAULT false NOT NULL
);

CREATE TABLE "charges" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" varchar NOT NULL,
	"description" text NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"date" date NOT NULL,
	"category" text DEFAULT 'otros' NOT NULL,
	"created_by" varchar,
	"status" text DEFAULT 'active' NOT NULL,
	"anulado_por" text,
	"motivo_anulacion" text,
	"anulado_at" timestamp,
	"is_recurring" boolean DEFAULT false NOT NULL,
	"unit_amount" numeric(10, 2)
);

CREATE TABLE "companies" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"razon_social" text NOT NULL,
	"nombre_fantasia" text,
	"direccion" text,
	"pais" text DEFAULT 'Argentina',
	"codigo_postal" text,
	"localidad" text,
	"provincia" text,
	"telefono" text,
	"email" text,
	"cuil_cuit" text NOT NULL,
	"numero_fiscal" text,
	"condicion_iva" text DEFAULT 'responsable_inscripto',
	"inscripcion_nacional" text,
	"inscripcion_provincial" text,
	"contact_name" text,
	"contact_email" text,
	"contact_phone" text,
	"credit_limit" numeric(12, 2) DEFAULT '0',
	"payment_term_days" integer DEFAULT 30,
	"notes" text,
	"es_empresa_grande" boolean DEFAULT false,
	"monto_base_fce" text,
	"condicion_venta_predeterminada" text DEFAULT 'contado',
	"regimen_hospedaje" text,
	"tarifa_convenio" text,
	"is_active" text DEFAULT 'true',
	"created_at" timestamp
);

CREATE TABLE "competitor_rates" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competitor_name" text NOT NULL,
	"room_type_id" varchar,
	"stay_date" date NOT NULL,
	"rate" numeric(12, 2) NOT NULL,
	"currency" text DEFAULT 'ARS' NOT NULL,
	"refundable" boolean,
	"occupancy" integer,
	"breakfast_included" boolean,
	"taxes_included" boolean,
	"source_note" text,
	"created_by" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "competitor_rates_rate_check" CHECK ("competitor_rates"."rate" >= 0),
	CONSTRAINT "competitor_rates_occupancy_check" CHECK ("competitor_rates"."occupancy" IS NULL OR "competitor_rates"."occupancy" BETWEEN 1 AND 4)
);

CREATE TABLE "conversations" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp
);

CREATE TABLE "cost_centers" (
	"id" serial PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"activo" boolean DEFAULT true,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "cost_centers_nombre_unique" UNIQUE("nombre")
);

CREATE TABLE "countries" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"afip_code" integer NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"display_order" integer DEFAULT 0,
	CONSTRAINT "countries_afip_code_unique" UNIQUE("afip_code")
);

CREATE TABLE "email_config" (
	"id" serial PRIMARY KEY NOT NULL,
	"global_enabled" boolean DEFAULT false NOT NULL,
	"provider" text DEFAULT 'resend' NOT NULL,
	"api_key" text,
	"from_email" text DEFAULT 'reservas@maransuites.com' NOT NULL,
	"from_name" text DEFAULT 'Maran Suites & Towers' NOT NULL,
	"google_maps_url" text,
	"smtp_host" text DEFAULT 'smtp.gmail.com',
	"smtp_port" integer DEFAULT 587,
	"smtp_user" text,
	"smtp_pass" text,
	"smtp_secure" boolean DEFAULT false,
	"confirmation_enabled" boolean DEFAULT true NOT NULL,
	"confirmation_subject" text DEFAULT 'Confirmación de tu reserva — Maran Suites & Towers' NOT NULL,
	"confirmation_body" text DEFAULT 'Hola {nombre_huesped},

Tu reserva ha sido confirmada. Te esperamos el {fecha_checkin} en la habitación {numero_habitacion}.

Check-in: {fecha_checkin}
Check-out: {fecha_checkout}
Habitaciones: {numero_habitacion}

¡Nos vemos pronto!
Maran Suites & Towers' NOT NULL,
	"reminder_enabled" boolean DEFAULT true NOT NULL,
	"reminder_subject" text DEFAULT 'Tu estadía se acerca — Maran Suites & Towers' NOT NULL,
	"reminder_body" text DEFAULT 'Hola {nombre_huesped},

Te recordamos que en 2 días comenzás tu estadía en Maran Suites & Towers.

Check-in: {fecha_checkin}
Check-out: {fecha_checkout}
Habitación: {numero_habitacion}

¡Te esperamos!
Maran Suites & Towers' NOT NULL,
	"checkout_enabled" boolean DEFAULT true NOT NULL,
	"checkout_subject" text DEFAULT 'Gracias por tu estadía — Contanos tu experiencia' NOT NULL,
	"checkout_body" text DEFAULT 'Hola {nombre_huesped},

Gracias por elegir Maran Suites & Towers. Esperamos que hayas disfrutado tu estadía.

Nos encantaría conocer tu experiencia. Completá nuestra encuesta rápida (menos de 2 minutos):

{link_encuesta}

Si tu estadía fue excelente, también podés dejarnos una reseña en Google Maps:
{link_google_maps}

¡Hasta la próxima!
Maran Suites & Towers' NOT NULL,
	"email_banner_base64" text,
	"email_footer_base64" text,
	"updated_at" timestamp DEFAULT now()
);

CREATE TABLE "email_logs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" varchar,
	"type" text NOT NULL,
	"status" text NOT NULL,
	"recipient_email" text,
	"error_message" text,
	"sent_at" timestamp DEFAULT now()
);

CREATE TABLE "event_charge_types" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"default_price" numeric(10, 2),
	"is_active" text DEFAULT 'true',
	CONSTRAINT "event_charge_types_code_unique" UNIQUE("code")
);

CREATE TABLE "event_charges" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" varchar NOT NULL,
	"charge_type_id" varchar,
	"description" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price" numeric(10, 2) NOT NULL,
	"total_amount" numeric(10, 2) NOT NULL,
	"date" date NOT NULL,
	"notes" text,
	"created_at" timestamp NOT NULL
);

CREATE TABLE "event_payments" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" varchar NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"method" text NOT NULL,
	"is_advance" text DEFAULT 'false',
	"reservation_id" varchar,
	"notes" text,
	"paid_at" timestamp,
	"created_at" timestamp,
	"status" text DEFAULT 'active' NOT NULL,
	"motivo_anulacion" text,
	"anulado_at" timestamp,
	"invoice_ref" text
);

CREATE TABLE "event_rooms" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"capacity" integer DEFAULT 50 NOT NULL,
	"status" text DEFAULT 'available' NOT NULL,
	"description" text,
	"amenities" text[],
	"is_active" text DEFAULT 'true'
);

CREATE TABLE "event_table_charges" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_table_id" varchar NOT NULL,
	"description" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price" numeric(10, 2) NOT NULL,
	"total" numeric(10, 2) NOT NULL,
	"created_at" timestamp
);

CREATE TABLE "event_table_payments" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_table_id" varchar NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"method" text NOT NULL,
	"is_advance" text DEFAULT 'false',
	"reservation_id" varchar,
	"receipt_type" text,
	"paid_at" timestamp,
	"created_at" timestamp
);

CREATE TABLE "event_tables" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_id" varchar NOT NULL,
	"table_number" integer NOT NULL,
	"label" text,
	"seats" integer,
	"status" text DEFAULT 'open' NOT NULL,
	"reservation_id" varchar,
	"receipt_type" text,
	"invoice_id" integer,
	"nc_id" integer,
	"closed_at" timestamp,
	"created_at" timestamp
);

CREATE TABLE "events" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"event_code" text NOT NULL,
	"name" text NOT NULL,
	"event_room_id" varchar NOT NULL,
	"event_type" text DEFAULT 'corporate' NOT NULL,
	"contact_name" text NOT NULL,
	"contact_phone" text,
	"contact_email" text,
	"company_id" varchar,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"start_time" text,
	"end_time" text,
	"attendees" integer DEFAULT 10,
	"attendees_adults" integer DEFAULT 0,
	"attendees_youth" integer DEFAULT 0,
	"attendees_children" integer DEFAULT 0,
	"status" text DEFAULT 'tentative' NOT NULL,
	"notes" text,
	"notas_armado" text,
	"notas_cocina" text,
	"notas_mantenimiento" text,
	"notas_housekeeping" text,
	"receipt_type" text,
	"closed_at" timestamp,
	"total_amount" numeric(10, 2),
	"total_paid" numeric(10, 2),
	"invoice_id" integer,
	"nc_id" integer,
	"created_at" timestamp NOT NULL
);

CREATE TABLE "eventual_waiters" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"full_name" text NOT NULL,
	"is_active" text DEFAULT 'true' NOT NULL,
	"cash_shift_id" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "failed_login_attempts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" text NOT NULL,
	"ip_address" text NOT NULL,
	"timestamp" timestamp DEFAULT now() NOT NULL,
	"status" text DEFAULT 'FAILED' NOT NULL,
	"detail" text,
	"user_agent" text,
	"session_id" text
);

CREATE TABLE "folio_movements" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"folio_id" varchar NOT NULL,
	"type" text NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"description" text NOT NULL,
	"source_type" text,
	"source_id" varchar,
	"payment_method" text,
	"cash_movement_id" varchar,
	"related_folio_id" varchar,
	"voided_movement_id" varchar,
	"void_reason" text,
	"registered_by" text,
	"receipt_type" text,
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "folios" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"codigo" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" varchar NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"total_charges" numeric(12, 2) DEFAULT '0',
	"total_payments" numeric(12, 2) DEFAULT '0',
	"balance" numeric(12, 2) DEFAULT '0',
	"opened_at" timestamp DEFAULT now(),
	"closed_at" timestamp,
	"closed_by" text,
	"notes" text,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "folios_codigo_unique" UNIQUE("codigo")
);

CREATE TABLE "gift_voucher_applications" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"voucher_id" varchar NOT NULL,
	"target_type" text NOT NULL,
	"target_id" varchar NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"status" text DEFAULT 'reservado' NOT NULL,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"consumed_at" timestamp,
	"released_at" timestamp,
	"released_by" text,
	"release_reason" text
);

CREATE TABLE "gift_voucher_events" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"voucher_id" varchar NOT NULL,
	"event_type" text NOT NULL,
	"from_status" text,
	"to_status" text,
	"field_changed" text,
	"old_value" text,
	"new_value" text,
	"reason" text,
	"performed_by" text,
	"performed_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "gift_vouchers" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"voucher_code" text NOT NULL,
	"area" text NOT NULL,
	"description" text NOT NULL,
	"value_type" text DEFAULT 'monetario' NOT NULL,
	"value_amount" numeric(10, 2),
	"buyer_name" text NOT NULL,
	"buyer_phone" text,
	"buyer_email" text,
	"beneficiary_name" text,
	"status" text DEFAULT 'activo' NOT NULL,
	"issued_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" date,
	"used_at" timestamp,
	"used_by" text,
	"used_notes" text,
	"price_paid" numeric(10, 2),
	"payment_method" text,
	"sale_invoice_id" integer,
	"linked_treatment_sale_id" varchar,
	"cancelled_at" timestamp,
	"cancelled_by" text,
	"cancel_reason" text,
	"notes" text,
	"created_by" text,
	CONSTRAINT "gift_vouchers_voucher_code_unique" UNIQUE("voucher_code")
);

CREATE TABLE "group_charges" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" varchar NOT NULL,
	"description" text NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"date" date NOT NULL,
	"category" text DEFAULT 'otros' NOT NULL,
	"billing_target" text DEFAULT 'group' NOT NULL,
	"reservation_id" varchar,
	"created_by" varchar,
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "group_invoices" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" varchar NOT NULL,
	"sales_invoice_id" integer,
	"invoice_ref" text NOT NULL,
	"notes" text,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "group_invoices_sales_invoice_id_unique" UNIQUE("sales_invoice_id")
);

CREATE TABLE "group_payments" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_number" integer DEFAULT nextval('group_payments_receipt_number_seq'::regclass),
	"group_id" varchar NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"method" text NOT NULL,
	"date" date NOT NULL,
	"reference" text,
	"distribution" text DEFAULT 'equal' NOT NULL,
	"distribution_detail" jsonb,
	"received_by" varchar,
	"notes" text,
	"invoice_ref" text,
	"invoice_id" integer,
	"invoice_nc_ref" text,
	"receipt_type" text,
	"billing_entity_type" text,
	"billing_entity_id" varchar,
	"payment_method_detail" jsonb,
	"concepts" jsonb,
	"destination" text DEFAULT 'group_distribution' NOT NULL,
	"receiver_details" jsonb,
	"retention_detail" jsonb,
	"settlement_breakdown" jsonb,
	"settlement_breakdown_status" text,
	"settlement_breakdown_note" text,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "group_payments_invoice_id_unique" UNIQUE("invoice_id")
);

CREATE TABLE "group_reservation_links" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" varchar NOT NULL,
	"reservation_id" varchar NOT NULL
);

CREATE TABLE "group_room_blocks" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_id" varchar NOT NULL,
	"room_type_id" varchar NOT NULL,
	"quantity" integer NOT NULL,
	"rate_plan_id" varchar,
	"agreed_rate" numeric(12, 2),
	"block_check_in_date" date,
	"block_check_out_date" date
);

CREATE TABLE "groups" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"group_code" text NOT NULL,
	"name" text NOT NULL,
	"contact_name" text,
	"contact_phone" text,
	"contact_email" text,
	"event_date" date,
	"event_salon" text,
	"event_time" text,
	"check_in_date" date NOT NULL,
	"check_out_date" date NOT NULL,
	"status" text DEFAULT 'tentative' NOT NULL,
	"release_date" date,
	"notes" text,
	"color" text DEFAULT '#6366f1',
	"master_folio_config" text DEFAULT 'accommodation',
	"billing_entity_type" text,
	"billing_entity_id" varchar,
	"created_at" timestamp NOT NULL,
	"created_by" varchar,
	CONSTRAINT "groups_group_code_unique" UNIQUE("group_code")
);

CREATE TABLE "guest_preferences" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"guest_id" varchar NOT NULL,
	"category" text NOT NULL,
	"subcategory" text,
	"title" text NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"visible_to" text[] DEFAULT '{"all"}' NOT NULL,
	"recorded_by" text,
	"source_stay" varchar,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);

CREATE TABLE "guest_reviews" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" varchar,
	"guest_id" varchar NOT NULL,
	"room_id" varchar,
	"review_date" date NOT NULL,
	"source" text DEFAULT 'direct' NOT NULL,
	"rating" integer NOT NULL,
	"title" text,
	"content" text NOT NULL,
	"sentiment" text,
	"sentiment_score" numeric(5, 4),
	"categories" text[],
	"category_scores" text,
	"key_phrases" text[],
	"improvement_suggestions" text[],
	"analyzed_at" timestamp,
	"is_published" text DEFAULT 'false',
	"staff_response" text,
	"responded_at" timestamp,
	"responded_by" text
);

CREATE TABLE "guests" (
	"stay_profile" jsonb,
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"codigo" text,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"email" text,
	"phone" text,
	"document_type" text,
	"document_number" text,
	"nationality" text,
	"direccion" text,
	"localidad" text,
	"codigo_postal" text,
	"fecha_nacimiento" date,
	"sexo" text DEFAULT 'no_especifica',
	"segment" text DEFAULT 'LEISURE',
	"cuil_cuit" text,
	"company_id" varchar,
	"agency_id" varchar,
	"fecha_alta" timestamp,
	"vehiculo_patente" text,
	"vehiculo_marca" text,
	"vehiculo_modelo" text,
	"vehiculo_color" text,
	"active" boolean DEFAULT true NOT NULL,
	"vat_condition" text,
	"provincia" text,
	"estado_civil" text,
	"procedencia" text,
	"nationality_code" text,
	"fecha_ingreso_argentina" date,
	"fecha_salida_argentina" date,
	"es_empresa_grande" boolean DEFAULT false,
	"monto_base_fce" text,
	"tipo_persona" text DEFAULT 'fisica',
	"condicion_venta_predeterminada" text DEFAULT 'contado',
	CONSTRAINT "guests_codigo_unique" UNIQUE("codigo")
);

CREATE TABLE "hospitality_alerts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" varchar NOT NULL,
	"guest_id" varchar NOT NULL,
	"preference_id" varchar,
	"alert_message" text NOT NULL,
	"target_area" text NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"is_acknowledged" boolean DEFAULT false,
	"acknowledged_at" timestamp,
	"acknowledged_by" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "housekeeping_operational_availability" (
	"user_id" varchar NOT NULL,
	"scheduled_date" text NOT NULL,
	"status" text NOT NULL,
	"shift" text,
	"start_time" text,
	"end_time" text,
	"notes" text DEFAULT '' NOT NULL,
	"updated_by" varchar NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "housekeeping_operational_availability_user_id_scheduled_date_pk" PRIMARY KEY("user_id","scheduled_date"),
	CONSTRAINT "housekeeping_operational_availability_status_check" CHECK ("housekeeping_operational_availability"."status" IN ('working','day_off','absent'))
);

CREATE TABLE "housekeeping_operational_staff" (
	"id" varchar PRIMARY KEY NOT NULL,
	"full_name" text NOT NULL,
	"kind" text NOT NULL,
	"service_date" text,
	"created_by" varchar NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "housekeeping_operational_staff_kind_check" CHECK ("housekeeping_operational_staff"."kind" IN ('permanent','extra')),
	CONSTRAINT "housekeeping_operational_staff_day_check" CHECK (("housekeeping_operational_staff"."kind"='extra' AND "housekeeping_operational_staff"."service_date" IS NOT NULL) OR ("housekeeping_operational_staff"."kind"='permanent' AND "housekeeping_operational_staff"."service_date" IS NULL))
);

CREATE TABLE "housekeeping_staff_availability" (
	"user_id" varchar NOT NULL,
	"scheduled_date" text NOT NULL,
	"status" text NOT NULL,
	"shift" text,
	"start_time" text,
	"end_time" text,
	"notes" text DEFAULT '' NOT NULL,
	"updated_by" varchar NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "housekeeping_staff_availability_user_id_scheduled_date_pk" PRIMARY KEY("user_id","scheduled_date")
);

CREATE TABLE "housekeeping_tasks" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" varchar NOT NULL,
	"task_type" text DEFAULT 'checkout_clean' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"priority" text DEFAULT 'normal' NOT NULL,
	"assigned_to" varchar,
	"notes" text,
	"scheduled_date" date NOT NULL,
	"started_at" timestamp,
	"completed_at" timestamp,
	"inspected_by" varchar,
	"inspected_at" timestamp,
	"created_at" timestamp NOT NULL
);

CREATE TABLE "iibb_retentions" (
	"id" serial PRIMARY KEY NOT NULL,
	"nro_constancia" integer NOT NULL,
	"supplier_id" integer,
	"cuit_proveedor" text NOT NULL,
	"fecha_retencion" date NOT NULL,
	"fecha_comprobante" date NOT NULL,
	"nro_comprobante" integer NOT NULL,
	"letra_factura" text,
	"importe_base" numeric(14, 2) NOT NULL,
	"alicuota" numeric(6, 4) NOT NULL,
	"importe_retenido" numeric(14, 2) NOT NULL,
	"anulacion" boolean DEFAULT false,
	"conv_multilateral" boolean DEFAULT false,
	"invoice_id" integer,
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "internal_movement_items" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"movement_id" varchar NOT NULL,
	"item_id" varchar NOT NULL,
	"item_name" text NOT NULL,
	"unit" text DEFAULT 'unidad' NOT NULL,
	"quantity" numeric(10, 3) NOT NULL,
	"cost_price" numeric(10, 2) DEFAULT '0' NOT NULL,
	"notes" text
);

CREATE TABLE "internal_movements" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"motivo" text NOT NULL,
	"descripcion" text,
	"notes" text,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "inventory_consumption_jobs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_type" text NOT NULL,
	"source_id" varchar NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"lines" jsonb NOT NULL,
	"error" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"completed_at" timestamp,
	"actor" varchar,
	CONSTRAINT "inventory_consumption_jobs_source_type_source_id_key" UNIQUE("source_type","source_id"),
	CONSTRAINT "inventory_consumption_jobs_status_check" CHECK ("inventory_consumption_jobs"."status" IN ('pending','completed','cancelled'))
);

CREATE TABLE "inventory_count_items" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"count_id" varchar NOT NULL,
	"item_id" varchar NOT NULL,
	"item_name" text NOT NULL,
	"unit" text DEFAULT 'unidad' NOT NULL,
	"snapshot_movement_count" bigint,
	"expected_stock" numeric(10, 3) DEFAULT '0' NOT NULL,
	"actual_stock" numeric(10, 3),
	"notes" text
);

CREATE TABLE "inventory_counts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"warehouse_id" varchar,
	"area" text,
	"status" text DEFAULT 'borrador' NOT NULL,
	"notes" text,
	"created_by" text,
	"closed_at" timestamp,
	"closed_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "inventory_item_suppliers" (
	"item_id" varchar NOT NULL,
	"accounting_supplier_id" integer NOT NULL,
	"is_preferred" boolean DEFAULT false NOT NULL,
	CONSTRAINT "inventory_item_suppliers_item_id_accounting_supplier_id_pk" PRIMARY KEY("item_id","accounting_supplier_id")
);

CREATE TABLE "inventory_items" (
	"unit_correction_pending" boolean DEFAULT false NOT NULL,
	"unit_correction_note" text,
	"purchase_enabled" boolean DEFAULT true NOT NULL,
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sku" text,
	"name" text NOT NULL,
	"description" text,
	"category_id" varchar,
	"brand_id" varchar,
	"unit" text DEFAULT 'unidad' NOT NULL,
	"cost_price" numeric(10, 2) DEFAULT '0',
	"min_stock" numeric(10, 3) DEFAULT '0',
	"max_stock" numeric(10, 3),
	"critical_stock" numeric(10, 3),
	"current_stock" numeric(10, 3) DEFAULT '0',
	"location" text,
	"is_active" text DEFAULT 'true',
	"item_kind" text DEFAULT 'venta_directa' NOT NULL,
	"abc_class" text,
	"iva_rate" text,
	CONSTRAINT "inventory_items_sku_unique" UNIQUE("sku")
);

CREATE TABLE "inventory_location_policies" (
	"warehouse_id" varchar NOT NULL,
	"item_id" varchar NOT NULL,
	"min_stock" numeric(10, 3) NOT NULL,
	"critical_stock" numeric(10, 3),
	"is_expected" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "inventory_location_policies_warehouse_id_item_id_pk" PRIMARY KEY("warehouse_id","item_id")
);

CREATE TABLE "inventory_production_requests" (
	"request_id" varchar PRIMARY KEY NOT NULL,
	"payload" jsonb NOT NULL,
	"run_id" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "inventory_source_reversals" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source_type" text NOT NULL,
	"source_id" varchar NOT NULL,
	"reason" text NOT NULL,
	"actor" varchar NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"completed_at" timestamp,
	CONSTRAINT "inventory_source_reversals_source_type_source_id_key" UNIQUE("source_type","source_id")
);

CREATE TABLE "inventory_unit_conversions" (
	"item_id" varchar NOT NULL,
	"from_unit" text NOT NULL,
	"factor" numeric(18, 9) NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_unit_conversions_item_id_from_unit_pk" PRIMARY KEY("item_id","from_unit"),
	CONSTRAINT "inventory_unit_conversions_factor_check" CHECK ("inventory_unit_conversions"."factor">0)
);

CREATE TABLE "inventory_warehouses" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"area" text DEFAULT 'general' NOT NULL,
	"is_active" text DEFAULT 'true',
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "invoice_counters" (
	"id" serial PRIMARY KEY NOT NULL,
	"tipo_comprobante" text NOT NULL,
	"punto_venta" integer NOT NULL,
	"ultimo_numero" integer DEFAULT 0
);

CREATE TABLE "item_categories" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"parent_id" varchar,
	"area" text DEFAULT 'general' NOT NULL,
	"is_active" text DEFAULT 'true',
	"is_group" boolean DEFAULT false NOT NULL,
	"account_id" integer
);

CREATE TABLE "item_loans" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"loan_item_id" varchar NOT NULL,
	"room_number" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"lent_at" timestamp DEFAULT now(),
	"returned_at" timestamp,
	"notes" text,
	"registered_by" text
);

CREATE TABLE "item_price_history" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" varchar NOT NULL,
	"price" numeric(10, 2) NOT NULL,
	"recorded_at" timestamp DEFAULT now(),
	"source" text DEFAULT 'manual',
	"notes" text
);

CREATE TABLE "loan_items" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"total_quantity" integer DEFAULT 1 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "lost_found_items" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"codigo" text NOT NULL,
	"description" text NOT NULL,
	"category" text DEFAULT 'otro' NOT NULL,
	"location" text NOT NULL,
	"found_date" date NOT NULL,
	"found_by" text NOT NULL,
	"storage_location" text,
	"status" text DEFAULT 'en_custodia' NOT NULL,
	"guest_id" varchar,
	"reservation_id" varchar,
	"notes" text,
	"claimed_by" text,
	"claimed_date" date,
	"delivery_type" text,
	"delivered_by" text,
	"shipping_details" jsonb,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "lost_found_items_codigo_unique" UNIQUE("codigo")
);

CREATE TABLE "maintenance_blocks" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"work_order_id" varchar,
	"room_id" varchar NOT NULL,
	"block_from" date NOT NULL,
	"block_to" date NOT NULL,
	"blocked_by" text NOT NULL,
	"notes" text,
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "maintenance_staff" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"phone" text,
	"email" text,
	"specialty" text,
	"is_active" text DEFAULT 'true'
);

CREATE TABLE "menu_categories" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"display_order" integer DEFAULT 0,
	"is_active" text DEFAULT 'true',
	"is_beverage" boolean DEFAULT false
);

CREATE TABLE "menu_items" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" varchar NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"price" numeric(10, 2) NOT NULL,
	"preparation_time" integer,
	"is_available" text DEFAULT 'true',
	"is_active" text DEFAULT 'true',
	"is_editable" text DEFAULT 'false',
	"allergens" text[],
	"display_order" integer DEFAULT 0,
	"default_course" integer,
	"inventory_item_id" varchar
);

CREATE TABLE "messages" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" varchar NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"created_at" timestamp
);

CREATE TABLE "night_audit_logs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audit_date" date NOT NULL,
	"executed_at" timestamp DEFAULT now() NOT NULL,
	"executed_by" text DEFAULT 'sistema' NOT NULL,
	"is_manual" boolean DEFAULT false NOT NULL,
	"reservations_processed" integer DEFAULT 0 NOT NULL,
	"reservations_skipped" integer DEFAULT 0 NOT NULL,
	"total_posted" numeric(12, 2) DEFAULT '0' NOT NULL,
	"arrivals_next_day" integer DEFAULT 0 NOT NULL,
	"arrivals_with_prepago" integer DEFAULT 0 NOT NULL,
	"arrivals_without_prepago" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'success' NOT NULL,
	"notes" text,
	"detail" text,
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "order_items" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" varchar NOT NULL,
	"menu_item_id" varchar NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price" numeric(10, 2) NOT NULL,
	"subtotal" numeric(10, 2) NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"course" integer DEFAULT 1,
	"notes" text,
	"sent_at" timestamp,
	"paid" boolean DEFAULT false NOT NULL
);

CREATE TABLE "order_splits" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" varchar NOT NULL,
	"split_number" integer NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"method" text,
	"receipt_type" text,
	"is_paid" text DEFAULT 'false',
	"paid_at" timestamp,
	"created_at" timestamp
);

CREATE TABLE "ota_channels" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"channel_type" text NOT NULL,
	"status" text DEFAULT 'inactive' NOT NULL,
	"api_key" text,
	"api_secret" text,
	"hotel_code" text,
	"commission_percent" numeric(5, 2) DEFAULT '15.00',
	"sync_enabled" text DEFAULT 'false' NOT NULL,
	"last_sync_at" timestamp,
	"created_at" timestamp NOT NULL
);

CREATE TABLE "ota_reservation_logs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel_id" varchar NOT NULL,
	"external_reservation_id" text NOT NULL,
	"internal_reservation_id" varchar,
	"guest_name" text NOT NULL,
	"check_in_date" date NOT NULL,
	"check_out_date" date NOT NULL,
	"room_type_name" text,
	"total_amount" numeric(10, 2),
	"commission" numeric(10, 2),
	"net_amount" numeric(10, 2),
	"status" text DEFAULT 'pending' NOT NULL,
	"raw_data" text,
	"synced_at" timestamp,
	"created_at" timestamp NOT NULL
);

CREATE TABLE "package_items" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"package_id" varchar NOT NULL,
	"item_type" text NOT NULL,
	"description" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_value" numeric(10, 2)
);

CREATE TABLE "package_room_prices" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"package_id" varchar NOT NULL,
	"room_type_id" varchar NOT NULL,
	"price" numeric(12, 2) NOT NULL,
	"extra_amount" numeric(12, 2) DEFAULT '0'
);

CREATE TABLE "packages" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"room_type_id" varchar,
	"nights" integer DEFAULT 1 NOT NULL,
	"base_price" numeric(12, 2) NOT NULL,
	"discount_percent" numeric(5, 2),
	"valid_from" date,
	"valid_until" date,
	"status" text DEFAULT 'active' NOT NULL,
	"included_services" text[],
	"terms" text,
	"created_at" timestamp NOT NULL,
	CONSTRAINT "packages_code_unique" UNIQUE("code")
);

CREATE TABLE "payment_order_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"payment_order_id" integer NOT NULL,
	"invoice_id" integer NOT NULL,
	"importe_cancelado" numeric(14, 2) NOT NULL
);

CREATE TABLE "payment_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"numero" text NOT NULL,
	"supplier_id" integer NOT NULL,
	"fecha" date NOT NULL,
	"forma_pago" text DEFAULT 'transferencia' NOT NULL,
	"dep_bancario" numeric(14, 2) DEFAULT '0',
	"efectivo" numeric(14, 2) DEFAULT '0',
	"cheques" numeric(14, 2) DEFAULT '0',
	"total_facturas" numeric(14, 2) NOT NULL,
	"retencion_iibb" numeric(14, 2) DEFAULT '0',
	"retencion_ganancias" numeric(14, 2) DEFAULT '0',
	"retencion_iva" numeric(14, 2) DEFAULT '0',
	"retencion_prof_libs" numeric(14, 2) DEFAULT '0',
	"compensacion" numeric(14, 2) DEFAULT '0',
	"alicuota_iibb_op" numeric(6, 4) DEFAULT '0',
	"total_abonado" numeric(14, 2) NOT NULL,
	"asiento_id" integer,
	"observaciones" text,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "payment_orders_numero_unique" UNIQUE("numero")
);

CREATE TABLE "payments" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" varchar NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"method" text NOT NULL,
	"date" date NOT NULL,
	"reference" text,
	"received_by" varchar,
	"notes" text,
	"billing_target" text DEFAULT 'guest',
	"company_id" varchar,
	"agency_id" varchar,
	"status" text DEFAULT 'active' NOT NULL,
	"anulado_por" text,
	"motivo_anulacion" text,
	"anulado_at" timestamp,
	"invoice_ref" text,
	"invoice_link_failed" boolean DEFAULT false,
	"group_payment_id" varchar,
	"payment_request_id" varchar,
	"payment_request_fingerprint" text,
	CONSTRAINT "payments_request_id_unique" UNIQUE("payment_request_id")
);

CREATE TABLE "planning_day_notes" (
	"date" text PRIMARY KEY NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"updated_at" timestamp DEFAULT now()
);

CREATE TABLE "pos_configs" (
	"id" serial PRIMARY KEY NOT NULL,
	"nombre" text NOT NULL,
	"numero" integer NOT NULL,
	"area" text DEFAULT 'general' NOT NULL,
	"tipo" text DEFAULT 'manual' NOT NULL,
	"descripcion" text,
	"activo" boolean DEFAULT true
);

CREATE TABLE "presupuesto_items" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"presupuesto_id" varchar NOT NULL,
	"sector" varchar DEFAULT 'otro' NOT NULL,
	"category" varchar,
	"descripcion" text NOT NULL,
	"detalle" text,
	"cantidad" numeric(8, 2) DEFAULT '1' NOT NULL,
	"cantidad_habitaciones" numeric(8, 2) DEFAULT '1' NOT NULL,
	"precio_unitario" numeric(12, 2) DEFAULT '0' NOT NULL,
	"descuento" numeric(5, 2) DEFAULT '0' NOT NULL,
	"subtotal" numeric(12, 2) DEFAULT '0' NOT NULL,
	"orden" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "presupuestos" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"numero" varchar NOT NULL,
	"para" text NOT NULL,
	"cuit" text,
	"direccion" text,
	"contacto" text,
	"cliente_type" varchar DEFAULT 'libre',
	"cliente_id" varchar,
	"fecha_emision" varchar NOT NULL,
	"fecha_vencimiento" varchar,
	"fecha_evento" varchar,
	"fecha_fin" varchar,
	"estado" varchar DEFAULT 'borrador' NOT NULL,
	"notas" text,
	"condiciones" text,
	"subtotal" numeric(12, 2) DEFAULT '0' NOT NULL,
	"descuento_global" numeric(5, 2) DEFAULT '0' NOT NULL,
	"total" numeric(12, 2) DEFAULT '0' NOT NULL,
	"area_origen" varchar DEFAULT 'grupos',
	"participantes" integer,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);

CREATE TABLE "preventive_tasks" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(255) NOT NULL,
	"description" text,
	"frequency" text DEFAULT 'monthly' NOT NULL,
	"frequency_days" integer DEFAULT 30 NOT NULL,
	"room_interval_months" integer DEFAULT 1 NOT NULL,
	"last_done_at" date,
	"next_due_at" date NOT NULL,
	"assigned_to" varchar(255),
	"notes" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);

CREATE TABLE "production_runs" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date" date NOT NULL,
	"recipe_id" varchar NOT NULL,
	"output_inventory_item_id" varchar NOT NULL,
	"output_quantity" numeric(10, 3) NOT NULL,
	"output_unit_cost" numeric(10, 4) DEFAULT '0' NOT NULL,
	"total_cost" numeric(10, 2) DEFAULT '0' NOT NULL,
	"inputs" jsonb NOT NULL,
	"warnings" jsonb,
	"notes" text,
	"registered_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "purchase_invoice_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"invoice_id" integer NOT NULL,
	"line_number" integer NOT NULL,
	"item_id" varchar NOT NULL,
	"item_name" text NOT NULL,
	"item_sku" text,
	"quantity" numeric(10, 3) NOT NULL,
	"unit_price" numeric(14, 2) NOT NULL,
	"vat_rate" text,
	"line_total" numeric(14, 2) NOT NULL,
	"warehouse_id" varchar,
	"input_unit" text,
	"stock_quantity" numeric(10, 3),
	"stock_unit" text
);

CREATE TABLE "purchase_invoices" (
	"id" serial PRIMARY KEY NOT NULL,
	"tipo_comprobante" text NOT NULL,
	"supplier_id" integer,
	"proveedor_nombre" text,
	"proveedor_cuit" text,
	"punto_venta" text,
	"numero_comprobante" text NOT NULL,
	"numero_comprobante_ext" text,
	"fecha_emision" date NOT NULL,
	"periodo" text,
	"condicion_pago" text DEFAULT 'contado' NOT NULL,
	"forma_pago_informativa" text,
	"monto_neto" numeric(14, 2) DEFAULT '0' NOT NULL,
	"alicuota_iva" text DEFAULT '21',
	"monto_iva27" numeric(14, 2) DEFAULT '0',
	"monto_iva21" numeric(14, 2) DEFAULT '0',
	"monto_iva105" numeric(14, 2) DEFAULT '0',
	"monto_iva5" numeric(14, 2) DEFAULT '0',
	"monto_iva25" numeric(14, 2) DEFAULT '0',
	"monto_exento" numeric(14, 2) DEFAULT '0',
	"monto_no_gravado" numeric(14, 2) DEFAULT '0',
	"impuestos_internos" numeric(14, 2) DEFAULT '0',
	"ley_25413" numeric(14, 2) DEFAULT '0',
	"percepcion_iibb" numeric(14, 2) DEFAULT '0',
	"percepcion_iva" numeric(14, 2) DEFAULT '0',
	"percepcion_ganancias" numeric(14, 2) DEFAULT '0',
	"retencion_iibb" numeric(14, 2) DEFAULT '0',
	"retencion_ganancias" numeric(14, 2) DEFAULT '0',
	"retencion_iva" numeric(14, 2) DEFAULT '0',
	"retencion_suss" numeric(14, 2) DEFAULT '0',
	"retencion_municipal" numeric(14, 2) DEFAULT '0',
	"monotributo_comp_bc" numeric(14, 2) DEFAULT '0',
	"monto_total" numeric(14, 2) DEFAULT '0' NOT NULL,
	"cuenta_contable_id" integer,
	"centro_costo" text,
	"estado" text DEFAULT 'pendiente' NOT NULL,
	"saldo_pendiente" numeric(14, 2) DEFAULT '0' NOT NULL,
	"asiento_id" integer,
	"descuento" jsonb,
	"envio" jsonb,
	"observaciones" text,
	"subtipo_retencion" text,
	"special_details" jsonb,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);

CREATE TABLE "purchase_order_items" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purchase_order_id" varchar NOT NULL,
	"item_id" varchar NOT NULL,
	"quantity" integer NOT NULL,
	"unit_cost" numeric(10, 2) NOT NULL,
	"subtotal" numeric(10, 2) NOT NULL,
	"received_quantity" integer DEFAULT 0
);

CREATE TABLE "purchase_orders" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_number" text NOT NULL,
	"supplier_id" integer,
	"status" text DEFAULT 'draft' NOT NULL,
	"subtotal" numeric(12, 2) DEFAULT '0',
	"tax" numeric(12, 2) DEFAULT '0',
	"total" numeric(12, 2) DEFAULT '0',
	"notes" text,
	"created_at" timestamp NOT NULL,
	"expected_date" date,
	"received_at" timestamp
);

CREATE TABLE "quote_catalog_items" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"area" varchar NOT NULL,
	"category" varchar NOT NULL,
	"name" varchar(255) NOT NULL,
	"description" text,
	"price" numeric(12, 2) DEFAULT '0' NOT NULL,
	"price_special" numeric(12, 2),
	"unit" varchar(100) DEFAULT 'por persona' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "quote_conditions" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"area" varchar NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"updated_at" timestamp DEFAULT now(),
	CONSTRAINT "quote_conditions_area_unique" UNIQUE("area")
);

CREATE TABLE "rate_plans" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"room_type_id" varchar NOT NULL,
	"base_rate" numeric(10, 2) NOT NULL,
	"rate_1pax" numeric(10, 2),
	"rate_2pax" numeric(10, 2),
	"rate_3pax" numeric(10, 2),
	"rate_4pax" numeric(10, 2),
	"currency" text DEFAULT 'ARS' NOT NULL,
	"refundable" text DEFAULT 'true' NOT NULL,
	"cancellation_policy" text,
	"valid_from" date,
	"valid_to" date
);

CREATE TABLE "recipe_ingredients" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recipe_id" varchar NOT NULL,
	"inventory_item_id" varchar,
	"sub_recipe_id" varchar,
	"ingredient_name" text NOT NULL,
	"quantity" numeric(10, 3) NOT NULL,
	"unit" text NOT NULL,
	"unit_cost" numeric(10, 2) DEFAULT '0',
	"warehouse_id" varchar,
	"merma" numeric(5, 2)
);

CREATE TABLE "recipes" (
	"is_active" text DEFAULT 'true' NOT NULL,
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"menu_item_id" varchar,
	"notes" text,
	"is_base" boolean DEFAULT false,
	"name" text,
	"production_unit" text,
	"production_yield" numeric(10, 3),
	"output_inventory_item_id" varchar
);

CREATE TABLE "reservation_changelog" (
	"id" serial PRIMARY KEY NOT NULL,
	"reservation_id" varchar NOT NULL,
	"fecha" timestamp DEFAULT now() NOT NULL,
	"operador" text,
	"tipo" text NOT NULL,
	"descripcion" text NOT NULL
);

CREATE TABLE "reservation_companions" (
	"profile_member_id" varchar(100),
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" varchar NOT NULL,
	"first_name" varchar(100) NOT NULL,
	"last_name" varchar(100) NOT NULL,
	"document_type" varchar(20) DEFAULT 'DNI' NOT NULL,
	"document_number" varchar(50),
	"date_of_birth" date,
	"nationality" varchar(100),
	"guest_id" varchar,
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "reservation_waitlist" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"first_name" text NOT NULL,
	"last_name" text NOT NULL,
	"check_in_date" date NOT NULL,
	"check_out_date" date NOT NULL,
	"phone" text,
	"number_of_guests" integer DEFAULT 1 NOT NULL,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "reservations" (
	"pricing_scheme" text DEFAULT 'legacy' NOT NULL,
	"pricing_revision" integer DEFAULT 0 NOT NULL,
	"nightly_pricing" jsonb,
	"stay_details" jsonb,
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"housekeeping_preparation" jsonb,
	"housekeeping_bed_preparation" jsonb,
	"reservation_code" text NOT NULL,
	"guest_id" varchar NOT NULL,
	"company_id" varchar,
	"agency_id" varchar,
	"room_type_id" varchar NOT NULL,
	"room_id" varchar NOT NULL,
	"rate_plan_id" varchar,
	"check_in_date" date NOT NULL,
	"check_out_date" date NOT NULL,
	"nights" integer DEFAULT 1 NOT NULL,
	"base_rate_per_night" numeric(10, 2),
	"discount_type" text DEFAULT 'none' NOT NULL,
	"discount_value" numeric(10, 2) DEFAULT '0',
	"final_rate_per_night" numeric(10, 2),
	"total_room_amount" numeric(10, 2),
	"status" text DEFAULT 'confirmed' NOT NULL,
	"source" text DEFAULT 'directo' NOT NULL,
	"ota_channel_id" varchar,
	"external_reservation_id" text,
	"number_of_guests" integer DEFAULT 1 NOT NULL,
	"bed_type_id" varchar,
	"bed_type_notes" text,
	"early_check_in" boolean DEFAULT false,
	"early_check_in_time" text,
	"early_check_in_charge" numeric(10, 2),
	"late_check_out" boolean DEFAULT false,
	"late_check_out_time" text,
	"late_check_out_charge" numeric(10, 2),
	"notes" text,
	"voucher_code" text,
	"voucher_notes" text,
	"voucher_id" varchar,
	"voucher_applied_amount" numeric(10, 2),
	"is_upgrade" boolean DEFAULT false,
	"original_room_type_id" varchar,
	"moved_from_room_number" text,
	"color" text,
	"created_at" timestamp NOT NULL,
	"last_modified_by" varchar,
	"checked_out_at" timestamp,
	"special_rate_reason" text
);

CREATE TABLE "resource_permission_seeds" (
	"resource_key" text PRIMARY KEY NOT NULL,
	"seeded_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "restaurant_areas" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"area_type" text DEFAULT 'indoor' NOT NULL,
	"capacity" integer DEFAULT 20 NOT NULL,
	"has_tables" text DEFAULT 'true',
	"is_active" text DEFAULT 'true',
	"display_order" integer DEFAULT 0,
	"notes" text
);

CREATE TABLE "restaurant_orders" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_number" text NOT NULL,
	"table_id" varchar,
	"area_id" varchar,
	"reservation_id" varchar,
	"guest_id" varchar,
	"order_type" text DEFAULT 'dine_in' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"covers" integer DEFAULT 1,
	"waiter_name" text,
	"order_label" text,
	"active_course" integer DEFAULT 1,
	"subtotal" numeric(10, 2) DEFAULT '0',
	"tax" numeric(10, 2) DEFAULT '0',
	"total" numeric(10, 2) DEFAULT '0',
	"notes" text,
	"cancellation_reason" text,
	"opened_at" timestamp NOT NULL,
	"closed_at" timestamp,
	"charged_to_room" text DEFAULT 'false',
	"room_number" text,
	"receipt_type" text,
	"payment_method" text,
	"cuenta_pedida" boolean DEFAULT false NOT NULL
);

CREATE TABLE "restaurant_reservation_advances" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" varchar NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"payment_method" text DEFAULT 'efectivo' NOT NULL,
	"voucher_number" text,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"applied_to_order_id" varchar,
	"invoice_id" integer
);

CREATE TABLE "restaurant_tables" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"table_number" text NOT NULL,
	"area_id" varchar NOT NULL,
	"capacity" integer DEFAULT 4 NOT NULL,
	"shape" text DEFAULT 'square',
	"status" text DEFAULT 'available' NOT NULL,
	"position_x" integer DEFAULT 0,
	"position_y" integer DEFAULT 0,
	"has_window" text DEFAULT 'false',
	"is_active" text DEFAULT 'true',
	"event_client_name" text,
	"event_client_phone" text,
	"event_client_email" text,
	"event_seats" integer,
	"event_notes" text,
	"event_advance_amount" numeric(10, 2),
	"event_advance_method" text,
	"event_advance_date" text
);

CREATE TABLE "restaurant_time_slots" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"time" text NOT NULL,
	"label" text,
	"is_active" text DEFAULT 'true',
	"display_order" integer DEFAULT 0,
	"area_id" varchar
);

CREATE TABLE "revenue_demand_events" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"category" text DEFAULT 'otro' NOT NULL,
	"impact" text DEFAULT 'medio' NOT NULL,
	"notes" text,
	"created_by" varchar,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "revenue_demand_events_category_check" CHECK ("revenue_demand_events"."category" IN ('feriado','evento_ciudad','otro')),
	CONSTRAINT "revenue_demand_events_impact_check" CHECK ("revenue_demand_events"."impact" IN ('alto','medio','bajo')),
	CONSTRAINT "revenue_demand_events_date_range_check" CHECK ("revenue_demand_events"."end_date" >= "revenue_demand_events"."start_date")
);

CREATE TABLE "revenue_pace_snapshot_runs" (
	"snapshot_date" date PRIMARY KEY NOT NULL,
	"started_at" timestamp DEFAULT now() NOT NULL,
	"completed_at" timestamp DEFAULT now() NOT NULL,
	"status" text DEFAULT 'completed' NOT NULL,
	"days_captured" integer DEFAULT 0 NOT NULL,
	"horizon_days" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "revenue_pace_snapshot_runs_status_check" CHECK ("revenue_pace_snapshot_runs"."status" = 'completed')
);

CREATE TABLE "revenue_pace_snapshots" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"snapshot_date" date NOT NULL,
	"stay_date" date NOT NULL,
	"rooms_sold" integer DEFAULT 0 NOT NULL,
	"room_revenue" numeric(12, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "revenue_pace_snapshots_snapshot_stay_key" UNIQUE("snapshot_date","stay_date")
);

CREATE TABLE "revenue_rate_suggestion_config" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"high_occupancy_threshold_pct" numeric(5, 2) DEFAULT '80' NOT NULL,
	"low_occupancy_threshold_pct" numeric(5, 2) DEFAULT '40' NOT NULL,
	"increase_suggestion_pct" numeric(5, 2) DEFAULT '10' NOT NULL,
	"decrease_suggestion_pct" numeric(5, 2) DEFAULT '10' NOT NULL,
	"consider_demand_events" boolean DEFAULT true NOT NULL,
	"consider_competitor_rates" boolean DEFAULT true NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"updated_by" varchar,
	CONSTRAINT "revenue_rate_suggestion_config_single_row_check" CHECK ("revenue_rate_suggestion_config"."id" = 1)
);

CREATE TABLE "revenue_reference_rate_plans" (
	"room_type_id" varchar PRIMARY KEY NOT NULL,
	"rate_plan_id" varchar NOT NULL,
	"includes_breakfast" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"updated_by" varchar
);

CREATE TABLE "role_permissions" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"role" text NOT NULL,
	"resource_key" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "room_types" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"base_occupancy" integer DEFAULT 2 NOT NULL,
	"max_occupancy" integer DEFAULT 4 NOT NULL,
	"public_description" text,
	"amenities" text[],
	"photos" text[],
	"sort_order" integer DEFAULT 0,
	"show_in_booking" boolean DEFAULT true
);

CREATE TABLE "rooms" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_number" text NOT NULL,
	"room_type_id" varchar NOT NULL,
	"floor" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'available' NOT NULL,
	"bed_config" text,
	"housekeeping_service_date" text,
	"bed_config_revision" integer DEFAULT 0 NOT NULL,
	"allowed_bed_configs" text[],
	"features" text[],
	"max_occupancy" integer DEFAULT 2,
	"notes" text,
	"is_virtual" boolean DEFAULT false,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "rooms_room_number_unique" UNIQUE("room_number")
);

CREATE TABLE "safe_box_openings" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" varchar NOT NULL,
	"date" date NOT NULL,
	"opened_by" text NOT NULL,
	"requested_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "sales_invoices" (
	"fiscal_identity" jsonb,
	"id" serial PRIMARY KEY NOT NULL,
	"tipo_comprobante" text NOT NULL,
	"punto_venta" integer NOT NULL,
	"numero" integer NOT NULL,
	"fecha_emision" date NOT NULL,
	"fecha_vto_pago" date,
	"cliente_razon_social" text NOT NULL,
	"cliente_cuit" text,
	"cliente_dni" text,
	"cliente_document_type" text,
	"cliente_condicion_iva" text NOT NULL,
	"cliente_domicilio" text,
	"recipient_entity_type" text,
	"recipient_entity_id" varchar,
	"center_settlement_area" text,
	"center_settlement_status" text,
	"monto_neto" numeric(14, 2) NOT NULL,
	"monto_iva21" numeric(14, 2) DEFAULT '0',
	"monto_iva105" numeric(14, 2) DEFAULT '0',
	"monto_exento" numeric(14, 2) DEFAULT '0',
	"monto_no_gravado" numeric(14, 2) DEFAULT '0',
	"monto_total" numeric(14, 2) NOT NULL,
	"cae" text,
	"cae_fecha_vto" date,
	"modo_ficticio" boolean DEFAULT true,
	"estado" text DEFAULT 'emitida',
	"reserva_id" varchar,
	"payment_id" varchar,
	"group_id" varchar,
	"group_payment_id" varchar,
	"group_payment_intent" jsonb,
	"credit_reapplication_intent" jsonb,
	"spa_account_id" varchar,
	"folio_id" varchar,
	"nota_credito_id" integer,
	"restaurant_order_id" varchar,
	"monto_acreditado" numeric(14, 2) DEFAULT '0',
	"concepto" text DEFAULT '2',
	"items" jsonb,
	"operador" text,
	"cash_forma_pago" text,
	"cash_forma_pago_detalle" jsonb,
	"source_charge_ids" jsonb,
	"source_charge_amounts" jsonb,
	"observaciones" text,
	"reconciliation_status" text,
	"reconciliation_error" text,
	"reconciliation_updated_at" timestamp,
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "spa_account_items" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" varchar NOT NULL,
	"description" text NOT NULL,
	"quantity" integer DEFAULT 1 NOT NULL,
	"unit_price" numeric(10, 2) NOT NULL,
	"subtotal" numeric(10, 2) NOT NULL,
	"item_type" text DEFAULT 'treatment' NOT NULL,
	"inventory_item_id" varchar,
	"notes" text,
	"created_at" timestamp NOT NULL
);

CREATE TABLE "spa_accounts" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"appointment_id" varchar NOT NULL,
	"guest_name" text NOT NULL,
	"reservation_id" varchar,
	"status" text DEFAULT 'open' NOT NULL,
	"subtotal" numeric(10, 2) DEFAULT '0',
	"total" numeric(10, 2) DEFAULT '0',
	"total_paid" numeric(10, 2) DEFAULT '0',
	"receipt_type" text,
	"notes" text,
	"opened_at" timestamp NOT NULL,
	"closed_at" timestamp,
	"closed_by" text,
	"charged_to" text,
	"invoice_id" integer,
	"nc_id" integer
);

CREATE TABLE "spa_appointment_resources" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"appointment_id" varchar NOT NULL,
	"cabin_id" varchar,
	"resource_treatment_id" varchar,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"duration_minutes" integer NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "spa_appointments" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cabin_id" varchar NOT NULL,
	"treatment_id" varchar NOT NULL,
	"professional_id" varchar,
	"guest_id" varchar,
	"guest_name" text NOT NULL,
	"guest_last_name" text,
	"guest_phone" text,
	"guest_email" text,
	"reservation_id" varchar,
	"appointment_date" date NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"notes" text,
	"created_at" timestamp NOT NULL,
	"sold_treatment_sale_id" varchar
);

CREATE TABLE "spa_cabins" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"is_active" text DEFAULT 'true',
	"resource_type" text
);

CREATE TABLE "spa_clients" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tipo_persona" text DEFAULT 'fisica',
	"first_name" text NOT NULL,
	"last_name" text,
	"phone" text,
	"email" text,
	"notes" text,
	"document_type" text,
	"document_number" text,
	"cuil_cuit" text,
	"vat_condition" text,
	"direccion" text,
	"provincia" text,
	"localidad" text,
	"codigo_postal" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "spa_payments" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"account_id" varchar NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"method" text NOT NULL,
	"is_advance" text DEFAULT 'false',
	"appointment_id" varchar,
	"reservation_id" varchar,
	"voucher_id" varchar,
	"notes" text,
	"created_at" timestamp NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"motivo_anulacion" text,
	"anulado_at" timestamp
);

CREATE TABLE "spa_professionals" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"last_name" text,
	"is_active" text DEFAULT 'true'
);

CREATE TABLE "spa_treatment_categories" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"sort_order" integer DEFAULT 0
);

CREATE TABLE "spa_treatment_resources" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"treatment_id" varchar NOT NULL,
	"default_cabin_id" varchar,
	"resource_treatment_id" varchar,
	"duration_minutes" integer DEFAULT 30 NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);

CREATE TABLE "spa_treatment_sales" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"sales_invoice_id" integer NOT NULL,
	"invoice_item_index" integer NOT NULL,
	"treatment_id" varchar NOT NULL,
	"buyer_name" text NOT NULL,
	"quantity_purchased" integer NOT NULL,
	"quantity_scheduled" integer DEFAULT 0 NOT NULL,
	"quantity_used" integer DEFAULT 0 NOT NULL,
	"unit_price_frozen" numeric(10, 2) NOT NULL,
	"status" text DEFAULT 'pendiente' NOT NULL,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "spa_treatments" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" varchar,
	"name" text NOT NULL,
	"description" text,
	"duration_minutes" integer DEFAULT 60 NOT NULL,
	"price" numeric(10, 2) DEFAULT '0' NOT NULL,
	"is_active" text DEFAULT 'true',
	"is_circuit" boolean DEFAULT false NOT NULL
);

CREATE TABLE "stay_notes" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" varchar NOT NULL,
	"guest_id" varchar,
	"category" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"priority" text DEFAULT 'normal' NOT NULL,
	"visible_to" text[] DEFAULT '{"all"}' NOT NULL,
	"is_resolved" boolean DEFAULT false,
	"resolved_at" timestamp,
	"resolved_by" text,
	"recorded_by" text,
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "stock_movements" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" varchar NOT NULL,
	"movement_type" text NOT NULL,
	"quantity" numeric(10, 3) NOT NULL,
	"previous_stock" numeric(10, 3) NOT NULL,
	"new_stock" numeric(10, 3) NOT NULL,
	"unit_cost" numeric(10, 2),
	"reference" text,
	"notes" text,
	"source_type" text,
	"source_id" varchar,
	"created_at" timestamp NOT NULL,
	"created_by" text,
	"warehouse_id" varchar,
	"to_warehouse_id" varchar
);

CREATE TABLE "survey_responses" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"survey_token_id" varchar NOT NULL,
	"rating_overall" integer NOT NULL,
	"rating_room" integer NOT NULL,
	"rating_cleanliness" integer NOT NULL,
	"rating_service" integer NOT NULL,
	"rating_food" integer,
	"comment" text,
	"guest_name" text,
	"submitted_at" timestamp DEFAULT now()
);

CREATE TABLE "survey_tokens" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" varchar NOT NULL,
	"token" varchar NOT NULL,
	"completed" boolean DEFAULT false NOT NULL,
	"expires_at" timestamp,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "survey_tokens_token_unique" UNIQUE("token")
);

CREATE TABLE "system_incidents" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"module" text DEFAULT 'otro' NOT NULL,
	"severity" text DEFAULT 'media' NOT NULL,
	"status" text DEFAULT 'pendiente' NOT NULL,
	"reported_by" text NOT NULL,
	"reported_at" timestamp DEFAULT now() NOT NULL,
	"assigned_to" text,
	"resolved_by" text,
	"resolved_at" timestamp,
	"resolution_notes" text,
	"screenshot_url" text,
	"created_at" timestamp DEFAULT now(),
	"updated_at" timestamp DEFAULT now()
);

CREATE TABLE "system_notifications" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text NOT NULL,
	"title" text NOT NULL,
	"message" text NOT NULL,
	"target_area" text NOT NULL,
	"related_entity_type" text,
	"related_entity_id" text,
	"is_read" boolean DEFAULT false,
	"read_at" timestamp,
	"read_by" text,
	"priority" text DEFAULT 'normal' NOT NULL,
	"status" text DEFAULT 'pendiente' NOT NULL,
	"staff_note" text,
	"resolved_at" timestamp,
	"resolved_by" text,
	"session_id" text,
	"guest_name" text,
	"created_at" timestamp DEFAULT now()
);

CREATE TABLE "system_settings" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"value" text NOT NULL,
	"category" text DEFAULT 'general' NOT NULL,
	"description" text,
	"updated_at" timestamp NOT NULL,
	"updated_by" text,
	CONSTRAINT "system_settings_key_unique" UNIQUE("key")
);

CREATE TABLE "system_users" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" text NOT NULL,
	"password" text,
	"email" text NOT NULL,
	"full_name" text NOT NULL,
	"role" text DEFAULT 'reception' NOT NULL,
	"department" text,
	"phone" text,
	"is_active" text DEFAULT 'true',
	"es_mozo" text,
	"last_login" timestamp,
	"created_at" timestamp NOT NULL,
	"locked_at" timestamp,
	"lock_reason" text,
	"lock_permanent" text DEFAULT 'false',
	"failed_login_count" integer DEFAULT 0,
	"totp_enabled" text DEFAULT 'false' NOT NULL,
	"totp_secret_encrypted" text,
	"totp_backup_codes" text,
	CONSTRAINT "system_users_username_unique" UNIQUE("username")
);

CREATE TABLE "table_reservations" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"table_id" varchar,
	"area_id" varchar,
	"guest_name" text NOT NULL,
	"guest_phone" text,
	"guest_email" text,
	"party_size" integer DEFAULT 2 NOT NULL,
	"reservation_date" date NOT NULL,
	"reservation_time" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"notes" text,
	"client_id" varchar,
	"card_last4" text,
	"card_holder" text,
	"advance_amount" numeric(10, 2) DEFAULT '0',
	"advance_method" text,
	"advance_date" date,
	"advance_notes" text,
	"created_at" timestamp NOT NULL
);

CREATE TABLE "treatment_supplies" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"treatment_id" varchar NOT NULL,
	"inventory_item_id" varchar NOT NULL,
	"quantity" numeric(10, 3) NOT NULL,
	"unit" text NOT NULL,
	"notes" text,
	"created_at" timestamp DEFAULT now() NOT NULL
);

CREATE TABLE "user_permission_overrides" (
	"user_id" varchar NOT NULL,
	"resource_key" text NOT NULL,
	"allowed" boolean NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"updated_by" varchar
);

CREATE TABLE "users" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" text NOT NULL,
	"password" text NOT NULL,
	"first_name" text,
	"last_name" text,
	"role" text DEFAULT 'reception' NOT NULL,
	CONSTRAINT "users_username_unique" UNIQUE("username")
);

CREATE TABLE "warehouse_stock" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"warehouse_id" varchar NOT NULL,
	"item_id" varchar NOT NULL,
	"current_stock" numeric(10, 3) DEFAULT '0',
	"updated_at" timestamp DEFAULT now()
);

CREATE TABLE "web_checkins" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" varchar NOT NULL,
	"token" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"confirmed_first_name" text,
	"confirmed_last_name" text,
	"confirmed_document_type" text,
	"confirmed_document_number" text,
	"confirmed_nationality" text,
	"confirmed_phone" text,
	"confirmed_email" text,
	"document_photo_url" text,
	"signature_image" text,
	"estimated_arrival_time" text,
	"request_early_check_in" boolean DEFAULT false,
	"early_check_in_time" text,
	"terms_accepted" boolean DEFAULT false,
	"terms_accepted_at" timestamp,
	"request_factura_a" boolean DEFAULT false,
	"ip_address" text,
	"completed_at" timestamp,
	"expires_at" timestamp,
	"created_at" timestamp DEFAULT now(),
	CONSTRAINT "web_checkins_token_unique" UNIQUE("token")
);

CREATE TABLE "work_orders" (
	"id" varchar PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_code" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"room_id" varchar,
	"location" text,
	"category" text DEFAULT 'general' NOT NULL,
	"priority" text DEFAULT 'medium' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"assigned_to_id" varchar,
	"reported_by" text,
	"reported_at" timestamp NOT NULL,
	"scheduled_date" date,
	"completed_at" timestamp,
	"completed_by" text,
	"estimated_cost" numeric(10, 2),
	"actual_cost" numeric(10, 2),
	"notes" text
);

ALTER TABLE "account_movement_allocations" ADD CONSTRAINT "account_movement_allocations_pago_id_account_movements_id_fk" FOREIGN KEY ("pago_id") REFERENCES "public"."account_movements"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "account_movement_allocations" ADD CONSTRAINT "account_movement_allocations_cargo_id_account_movements_id_fk" FOREIGN KEY ("cargo_id") REFERENCES "public"."account_movements"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "account_movements" ADD CONSTRAINT "account_movements_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "account_movements" ADD CONSTRAINT "account_movements_group_payment_id_group_payments_id_fk" FOREIGN KEY ("group_payment_id") REFERENCES "public"."group_payments"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "accounting_entry_lines" ADD CONSTRAINT "accounting_entry_lines_entry_id_accounting_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."accounting_entries"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "accounting_entry_lines" ADD CONSTRAINT "accounting_entry_lines_account_id_accounting_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounting_accounts"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "accounting_suppliers" ADD CONSTRAINT "accounting_suppliers_cuenta_contable_id_accounting_accounts_id_fk" FOREIGN KEY ("cuenta_contable_id") REFERENCES "public"."accounting_accounts"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "admin_cash_movements" ADD CONSTRAINT "admin_cash_movements_cuenta_contable_id_accounting_accounts_id_fk" FOREIGN KEY ("cuenta_contable_id") REFERENCES "public"."accounting_accounts"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "admin_cash_movements" ADD CONSTRAINT "admin_cash_movements_payment_order_id_payment_orders_id_fk" FOREIGN KEY ("payment_order_id") REFERENCES "public"."payment_orders"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "breakfast_catalog_items" ADD CONSTRAINT "breakfast_catalog_items_inventory_item_id_inventory_items_id_fk" FOREIGN KEY ("inventory_item_id") REFERENCES "public"."inventory_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "breakfast_catalog_items" ADD CONSTRAINT "breakfast_catalog_items_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "breakfast_entries" ADD CONSTRAINT "breakfast_entries_catalog_item_id_breakfast_catalog_items_id_fk" FOREIGN KEY ("catalog_item_id") REFERENCES "public"."breakfast_catalog_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "breakfast_entries" ADD CONSTRAINT "breakfast_entries_inventory_item_id_inventory_items_id_fk" FOREIGN KEY ("inventory_item_id") REFERENCES "public"."inventory_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "breakfast_entries" ADD CONSTRAINT "breakfast_entries_recipe_id_recipes_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipes"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "competitor_rates" ADD CONSTRAINT "competitor_rates_room_type_id_room_types_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_types"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "folio_movements" ADD CONSTRAINT "folio_movements_folio_id_folios_id_fk" FOREIGN KEY ("folio_id") REFERENCES "public"."folios"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "gift_voucher_applications" ADD CONSTRAINT "gift_voucher_applications_voucher_id_gift_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."gift_vouchers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "gift_voucher_events" ADD CONSTRAINT "gift_voucher_events_voucher_id_gift_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."gift_vouchers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "gift_vouchers" ADD CONSTRAINT "gift_vouchers_sale_invoice_id_sales_invoices_id_fk" FOREIGN KEY ("sale_invoice_id") REFERENCES "public"."sales_invoices"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "gift_vouchers" ADD CONSTRAINT "gift_vouchers_linked_treatment_sale_id_spa_treatment_sales_id_fk" FOREIGN KEY ("linked_treatment_sale_id") REFERENCES "public"."spa_treatment_sales"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "housekeeping_operational_availability" ADD CONSTRAINT "housekeeping_operational_availability_user_id_housekeeping_operational_staff_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."housekeeping_operational_staff"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "housekeeping_staff_availability" ADD CONSTRAINT "housekeeping_staff_availability_user_id_system_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."system_users"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "iibb_retentions" ADD CONSTRAINT "iibb_retentions_supplier_id_accounting_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."accounting_suppliers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "iibb_retentions" ADD CONSTRAINT "iibb_retentions_invoice_id_purchase_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."purchase_invoices"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inventory_counts" ADD CONSTRAINT "inventory_counts_warehouse_id_inventory_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."inventory_warehouses"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inventory_item_suppliers" ADD CONSTRAINT "inventory_item_suppliers_item_id_inventory_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "inventory_item_suppliers" ADD CONSTRAINT "inventory_item_suppliers_accounting_supplier_id_accounting_suppliers_id_fk" FOREIGN KEY ("accounting_supplier_id") REFERENCES "public"."accounting_suppliers"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "inventory_items" ADD CONSTRAINT "inventory_items_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inventory_location_policies" ADD CONSTRAINT "inventory_location_policies_warehouse_id_inventory_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."inventory_warehouses"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inventory_location_policies" ADD CONSTRAINT "inventory_location_policies_item_id_inventory_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inventory_production_requests" ADD CONSTRAINT "inventory_production_requests_run_id_production_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."production_runs"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "inventory_unit_conversions" ADD CONSTRAINT "inventory_unit_conversions_item_id_inventory_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "item_categories" ADD CONSTRAINT "item_categories_account_id_accounting_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounting_accounts"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "item_loans" ADD CONSTRAINT "item_loans_loan_item_id_loan_items_id_fk" FOREIGN KEY ("loan_item_id") REFERENCES "public"."loan_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "payment_order_items" ADD CONSTRAINT "payment_order_items_payment_order_id_payment_orders_id_fk" FOREIGN KEY ("payment_order_id") REFERENCES "public"."payment_orders"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "payment_order_items" ADD CONSTRAINT "payment_order_items_invoice_id_purchase_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."purchase_invoices"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "payment_orders" ADD CONSTRAINT "payment_orders_supplier_id_accounting_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."accounting_suppliers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "presupuesto_items" ADD CONSTRAINT "presupuesto_items_presupuesto_id_presupuestos_id_fk" FOREIGN KEY ("presupuesto_id") REFERENCES "public"."presupuestos"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "purchase_invoice_lines" ADD CONSTRAINT "purchase_invoice_lines_invoice_id_purchase_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."purchase_invoices"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "purchase_invoice_lines" ADD CONSTRAINT "purchase_invoice_lines_item_id_inventory_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."inventory_items"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_supplier_id_accounting_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."accounting_suppliers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "purchase_invoices" ADD CONSTRAINT "purchase_invoices_cuenta_contable_id_accounting_accounts_id_fk" FOREIGN KEY ("cuenta_contable_id") REFERENCES "public"."accounting_accounts"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_supplier_id_accounting_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."accounting_suppliers"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "reservation_changelog" ADD CONSTRAINT "reservation_changelog_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "reservation_companions" ADD CONSTRAINT "reservation_companions_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "reservation_companions" ADD CONSTRAINT "reservation_companions_guest_id_guests_id_fk" FOREIGN KEY ("guest_id") REFERENCES "public"."guests"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "revenue_reference_rate_plans" ADD CONSTRAINT "revenue_reference_rate_plans_room_type_id_room_types_id_fk" FOREIGN KEY ("room_type_id") REFERENCES "public"."room_types"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "revenue_reference_rate_plans" ADD CONSTRAINT "revenue_reference_rate_plans_rate_plan_id_rate_plans_id_fk" FOREIGN KEY ("rate_plan_id") REFERENCES "public"."rate_plans"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "safe_box_openings" ADD CONSTRAINT "safe_box_openings_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "spa_appointment_resources" ADD CONSTRAINT "spa_appointment_resources_appointment_id_spa_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."spa_appointments"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "spa_appointment_resources" ADD CONSTRAINT "spa_appointment_resources_cabin_id_spa_cabins_id_fk" FOREIGN KEY ("cabin_id") REFERENCES "public"."spa_cabins"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "spa_appointment_resources" ADD CONSTRAINT "spa_appointment_resources_resource_treatment_id_spa_treatments_id_fk" FOREIGN KEY ("resource_treatment_id") REFERENCES "public"."spa_treatments"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "spa_appointments" ADD CONSTRAINT "spa_appointments_sold_treatment_sale_id_spa_treatment_sales_id_fk" FOREIGN KEY ("sold_treatment_sale_id") REFERENCES "public"."spa_treatment_sales"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "spa_treatment_resources" ADD CONSTRAINT "spa_treatment_resources_treatment_id_spa_treatments_id_fk" FOREIGN KEY ("treatment_id") REFERENCES "public"."spa_treatments"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "spa_treatment_resources" ADD CONSTRAINT "spa_treatment_resources_default_cabin_id_spa_cabins_id_fk" FOREIGN KEY ("default_cabin_id") REFERENCES "public"."spa_cabins"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "spa_treatment_resources" ADD CONSTRAINT "spa_treatment_resources_resource_treatment_id_spa_treatments_id_fk" FOREIGN KEY ("resource_treatment_id") REFERENCES "public"."spa_treatments"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "spa_treatment_sales" ADD CONSTRAINT "spa_treatment_sales_treatment_id_spa_treatments_id_fk" FOREIGN KEY ("treatment_id") REFERENCES "public"."spa_treatments"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "survey_responses" ADD CONSTRAINT "survey_responses_survey_token_id_survey_tokens_id_fk" FOREIGN KEY ("survey_token_id") REFERENCES "public"."survey_tokens"("id") ON DELETE no action ON UPDATE no action;
ALTER TABLE "user_permission_overrides" ADD CONSTRAINT "user_permission_overrides_user_id_system_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."system_users"("id") ON DELETE cascade ON UPDATE no action;
CREATE UNIQUE INDEX "breakfast_entries_date_catalog_item_unique" ON "breakfast_entries" USING btree ("date","catalog_item_id") WHERE "breakfast_entries"."catalog_item_id" IS NOT NULL;
CREATE INDEX "breakfast_entries_date_idx" ON "breakfast_entries" USING btree ("date");
CREATE UNIQUE INDEX "channex_bookings_connection_channex_id_idx" ON "channex_bookings" USING btree ("connection_id","channex_booking_id");
CREATE UNIQUE INDEX "channex_rate_plan_mappings_connection_channex_id_idx" ON "channex_rate_plan_mappings" USING btree ("connection_id","channex_rate_plan_id");
CREATE UNIQUE INDEX "channex_room_type_mappings_connection_channex_id_idx" ON "channex_room_type_mappings" USING btree ("connection_id","channex_room_type_id");
CREATE INDEX "competitor_rates_stay_date_idx" ON "competitor_rates" USING btree ("stay_date");
CREATE UNIQUE INDEX "group_payments_receipt_number_unique" ON "group_payments" USING btree ("receipt_number") WHERE "group_payments"."receipt_number" IS NOT NULL;
CREATE INDEX "inventory_consumption_jobs_pending_idx" ON "inventory_consumption_jobs" USING btree ("status","created_at");
CREATE UNIQUE INDEX "inventory_item_suppliers_preferred_idx" ON "inventory_item_suppliers" USING btree ("item_id") WHERE "inventory_item_suppliers"."is_preferred" = true;
CREATE INDEX "inventory_item_suppliers_supplier_idx" ON "inventory_item_suppliers" USING btree ("accounting_supplier_id");
CREATE INDEX "production_runs_date_idx" ON "production_runs" USING btree ("date");
CREATE INDEX "production_runs_output_item_idx" ON "production_runs" USING btree ("output_inventory_item_id");
CREATE INDEX "revenue_demand_events_range_idx" ON "revenue_demand_events" USING btree ("start_date","end_date");
CREATE INDEX "revenue_pace_snapshots_stay_date_idx" ON "revenue_pace_snapshots" USING btree ("stay_date");
CREATE UNIQUE INDEX "role_permissions_role_resource_key_idx" ON "role_permissions" USING btree ("role","resource_key");
CREATE UNIQUE INDEX "user_permission_overrides_user_resource_idx" ON "user_permission_overrides" USING btree ("user_id","resource_key");
CREATE UNIQUE INDEX "warehouse_stock_warehouse_item_idx" ON "warehouse_stock" USING btree ("warehouse_id","item_id");
