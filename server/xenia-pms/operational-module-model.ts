/** PostgreSQL metadata from the common model in an owned empty fixture; contains no rows or defaults. */
export default {
  "housekeeping": {
    "tables": [
      "rooms",
      "reservations",
      "guests",
      "bed_types",
      "reservation_companions",
      "guest_preferences",
      "stay_notes",
      "housekeeping_tasks",
      "housekeeping_staff_availability",
      "housekeeping_operational_staff",
      "housekeeping_operational_availability",
      "system_users",
      "audit_logs",
      "lost_found_items",
      "safe_box_openings",
      "loan_items",
      "item_loans",
      "inventory_items",
      "item_categories",
      "brands",
      "inventory_item_suppliers",
      "accounting_suppliers",
      "maintenance_blocks",
      "work_orders"
    ],
    "columns": [
      {
        "table": "accounting_suppliers",
        "column": "id",
        "type": "integer",
        "required": true
      },
      {
        "table": "accounting_suppliers",
        "column": "razon_social",
        "type": "text",
        "required": true
      },
      {
        "table": "accounting_suppliers",
        "column": "cuit",
        "type": "text",
        "required": true
      },
      {
        "table": "accounting_suppliers",
        "column": "domicilio",
        "type": "text",
        "required": false
      },
      {
        "table": "accounting_suppliers",
        "column": "localidad",
        "type": "text",
        "required": false
      },
      {
        "table": "accounting_suppliers",
        "column": "provincia",
        "type": "text",
        "required": false
      },
      {
        "table": "accounting_suppliers",
        "column": "cp",
        "type": "text",
        "required": false
      },
      {
        "table": "accounting_suppliers",
        "column": "condicion_iva",
        "type": "text",
        "required": true
      },
      {
        "table": "accounting_suppliers",
        "column": "alicuota_iibb",
        "type": "numeric(6,4)",
        "required": false
      },
      {
        "table": "accounting_suppliers",
        "column": "alicuota_ganancias",
        "type": "numeric(6,4)",
        "required": false
      },
      {
        "table": "accounting_suppliers",
        "column": "alicuota_iva",
        "type": "numeric(6,4)",
        "required": false
      },
      {
        "table": "accounting_suppliers",
        "column": "cbu",
        "type": "text",
        "required": false
      },
      {
        "table": "accounting_suppliers",
        "column": "banco",
        "type": "text",
        "required": false
      },
      {
        "table": "accounting_suppliers",
        "column": "cuenta_contable_id",
        "type": "integer",
        "required": false
      },
      {
        "table": "accounting_suppliers",
        "column": "activo",
        "type": "boolean",
        "required": false
      },
      {
        "table": "accounting_suppliers",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "accounting_suppliers",
        "column": "updated_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "audit_logs",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "audit_logs",
        "column": "user_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "audit_logs",
        "column": "user_name",
        "type": "text",
        "required": false
      },
      {
        "table": "audit_logs",
        "column": "action",
        "type": "text",
        "required": true
      },
      {
        "table": "audit_logs",
        "column": "module",
        "type": "text",
        "required": true
      },
      {
        "table": "audit_logs",
        "column": "entity_type",
        "type": "text",
        "required": false
      },
      {
        "table": "audit_logs",
        "column": "entity_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "audit_logs",
        "column": "description",
        "type": "text",
        "required": true
      },
      {
        "table": "audit_logs",
        "column": "details",
        "type": "text",
        "required": false
      },
      {
        "table": "audit_logs",
        "column": "ip_address",
        "type": "text",
        "required": false
      },
      {
        "table": "audit_logs",
        "column": "timestamp",
        "type": "timestamp without time zone",
        "required": true
      },
      {
        "table": "bed_types",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "bed_types",
        "column": "code",
        "type": "text",
        "required": true
      },
      {
        "table": "bed_types",
        "column": "name",
        "type": "text",
        "required": true
      },
      {
        "table": "bed_types",
        "column": "description",
        "type": "text",
        "required": false
      },
      {
        "table": "bed_types",
        "column": "is_active",
        "type": "boolean",
        "required": true
      },
      {
        "table": "bed_types",
        "column": "display_order",
        "type": "integer",
        "required": true
      },
      {
        "table": "bed_types",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "brands",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "brands",
        "column": "name",
        "type": "text",
        "required": true
      },
      {
        "table": "brands",
        "column": "is_active",
        "type": "text",
        "required": false
      },
      {
        "table": "guest_preferences",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "guest_preferences",
        "column": "guest_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "guest_preferences",
        "column": "category",
        "type": "text",
        "required": true
      },
      {
        "table": "guest_preferences",
        "column": "subcategory",
        "type": "text",
        "required": false
      },
      {
        "table": "guest_preferences",
        "column": "title",
        "type": "text",
        "required": true
      },
      {
        "table": "guest_preferences",
        "column": "description",
        "type": "text",
        "required": false
      },
      {
        "table": "guest_preferences",
        "column": "is_active",
        "type": "boolean",
        "required": true
      },
      {
        "table": "guest_preferences",
        "column": "priority",
        "type": "text",
        "required": true
      },
      {
        "table": "guest_preferences",
        "column": "visible_to",
        "type": "text[]",
        "required": true
      },
      {
        "table": "guest_preferences",
        "column": "recorded_by",
        "type": "text",
        "required": false
      },
      {
        "table": "guest_preferences",
        "column": "source_stay",
        "type": "character varying",
        "required": false
      },
      {
        "table": "guest_preferences",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "guest_preferences",
        "column": "updated_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "guests",
        "column": "stay_profile",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "guests",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "guests",
        "column": "codigo",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "first_name",
        "type": "text",
        "required": true
      },
      {
        "table": "guests",
        "column": "last_name",
        "type": "text",
        "required": true
      },
      {
        "table": "guests",
        "column": "email",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "phone",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "document_type",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "document_number",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "nationality",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "direccion",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "localidad",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "codigo_postal",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "fecha_nacimiento",
        "type": "date",
        "required": false
      },
      {
        "table": "guests",
        "column": "sexo",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "segment",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "cuil_cuit",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "company_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "guests",
        "column": "agency_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "guests",
        "column": "fecha_alta",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "guests",
        "column": "vehiculo_patente",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "vehiculo_marca",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "vehiculo_modelo",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "vehiculo_color",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "active",
        "type": "boolean",
        "required": true
      },
      {
        "table": "guests",
        "column": "vat_condition",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "provincia",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "estado_civil",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "procedencia",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "nationality_code",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "fecha_ingreso_argentina",
        "type": "date",
        "required": false
      },
      {
        "table": "guests",
        "column": "fecha_salida_argentina",
        "type": "date",
        "required": false
      },
      {
        "table": "guests",
        "column": "es_empresa_grande",
        "type": "boolean",
        "required": false
      },
      {
        "table": "guests",
        "column": "monto_base_fce",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "tipo_persona",
        "type": "text",
        "required": false
      },
      {
        "table": "guests",
        "column": "condicion_venta_predeterminada",
        "type": "text",
        "required": false
      },
      {
        "table": "housekeeping_operational_availability",
        "column": "user_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "housekeeping_operational_availability",
        "column": "scheduled_date",
        "type": "text",
        "required": true
      },
      {
        "table": "housekeeping_operational_availability",
        "column": "status",
        "type": "text",
        "required": true
      },
      {
        "table": "housekeeping_operational_availability",
        "column": "shift",
        "type": "text",
        "required": false
      },
      {
        "table": "housekeeping_operational_availability",
        "column": "start_time",
        "type": "text",
        "required": false
      },
      {
        "table": "housekeeping_operational_availability",
        "column": "end_time",
        "type": "text",
        "required": false
      },
      {
        "table": "housekeeping_operational_availability",
        "column": "notes",
        "type": "text",
        "required": true
      },
      {
        "table": "housekeeping_operational_availability",
        "column": "updated_by",
        "type": "character varying",
        "required": true
      },
      {
        "table": "housekeeping_operational_availability",
        "column": "updated_at",
        "type": "timestamp with time zone",
        "required": true
      },
      {
        "table": "housekeeping_operational_staff",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "housekeeping_operational_staff",
        "column": "full_name",
        "type": "text",
        "required": true
      },
      {
        "table": "housekeeping_operational_staff",
        "column": "kind",
        "type": "text",
        "required": true
      },
      {
        "table": "housekeeping_operational_staff",
        "column": "service_date",
        "type": "text",
        "required": false
      },
      {
        "table": "housekeeping_operational_staff",
        "column": "created_by",
        "type": "character varying",
        "required": true
      },
      {
        "table": "housekeeping_operational_staff",
        "column": "created_at",
        "type": "timestamp with time zone",
        "required": true
      },
      {
        "table": "housekeeping_staff_availability",
        "column": "user_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "housekeeping_staff_availability",
        "column": "scheduled_date",
        "type": "text",
        "required": true
      },
      {
        "table": "housekeeping_staff_availability",
        "column": "status",
        "type": "text",
        "required": true
      },
      {
        "table": "housekeeping_staff_availability",
        "column": "shift",
        "type": "text",
        "required": false
      },
      {
        "table": "housekeeping_staff_availability",
        "column": "start_time",
        "type": "text",
        "required": false
      },
      {
        "table": "housekeeping_staff_availability",
        "column": "end_time",
        "type": "text",
        "required": false
      },
      {
        "table": "housekeeping_staff_availability",
        "column": "notes",
        "type": "text",
        "required": true
      },
      {
        "table": "housekeeping_staff_availability",
        "column": "updated_by",
        "type": "character varying",
        "required": true
      },
      {
        "table": "housekeeping_staff_availability",
        "column": "updated_at",
        "type": "timestamp with time zone",
        "required": true
      },
      {
        "table": "housekeeping_tasks",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "housekeeping_tasks",
        "column": "room_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "housekeeping_tasks",
        "column": "task_type",
        "type": "text",
        "required": true
      },
      {
        "table": "housekeeping_tasks",
        "column": "status",
        "type": "text",
        "required": true
      },
      {
        "table": "housekeeping_tasks",
        "column": "priority",
        "type": "text",
        "required": true
      },
      {
        "table": "housekeeping_tasks",
        "column": "assigned_to",
        "type": "character varying",
        "required": false
      },
      {
        "table": "housekeeping_tasks",
        "column": "notes",
        "type": "text",
        "required": false
      },
      {
        "table": "housekeeping_tasks",
        "column": "scheduled_date",
        "type": "date",
        "required": true
      },
      {
        "table": "housekeeping_tasks",
        "column": "started_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "housekeeping_tasks",
        "column": "completed_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "housekeeping_tasks",
        "column": "inspected_by",
        "type": "character varying",
        "required": false
      },
      {
        "table": "housekeeping_tasks",
        "column": "inspected_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "housekeeping_tasks",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": true
      },
      {
        "table": "inventory_item_suppliers",
        "column": "item_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "inventory_item_suppliers",
        "column": "accounting_supplier_id",
        "type": "integer",
        "required": true
      },
      {
        "table": "inventory_item_suppliers",
        "column": "is_preferred",
        "type": "boolean",
        "required": true
      },
      {
        "table": "inventory_items",
        "column": "unit_correction_pending",
        "type": "boolean",
        "required": true
      },
      {
        "table": "inventory_items",
        "column": "unit_correction_note",
        "type": "text",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "purchase_enabled",
        "type": "boolean",
        "required": true
      },
      {
        "table": "inventory_items",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "inventory_items",
        "column": "sku",
        "type": "text",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "name",
        "type": "text",
        "required": true
      },
      {
        "table": "inventory_items",
        "column": "description",
        "type": "text",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "category_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "brand_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "unit",
        "type": "text",
        "required": true
      },
      {
        "table": "inventory_items",
        "column": "cost_price",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "min_stock",
        "type": "numeric(10,3)",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "max_stock",
        "type": "numeric(10,3)",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "critical_stock",
        "type": "numeric(10,3)",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "current_stock",
        "type": "numeric(10,3)",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "location",
        "type": "text",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "is_active",
        "type": "text",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "item_kind",
        "type": "text",
        "required": true
      },
      {
        "table": "inventory_items",
        "column": "abc_class",
        "type": "text",
        "required": false
      },
      {
        "table": "inventory_items",
        "column": "iva_rate",
        "type": "text",
        "required": false
      },
      {
        "table": "item_categories",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "item_categories",
        "column": "name",
        "type": "text",
        "required": true
      },
      {
        "table": "item_categories",
        "column": "description",
        "type": "text",
        "required": false
      },
      {
        "table": "item_categories",
        "column": "parent_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "item_categories",
        "column": "area",
        "type": "text",
        "required": true
      },
      {
        "table": "item_categories",
        "column": "is_active",
        "type": "text",
        "required": false
      },
      {
        "table": "item_categories",
        "column": "is_group",
        "type": "boolean",
        "required": true
      },
      {
        "table": "item_categories",
        "column": "account_id",
        "type": "integer",
        "required": false
      },
      {
        "table": "item_loans",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "item_loans",
        "column": "loan_item_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "item_loans",
        "column": "room_number",
        "type": "text",
        "required": true
      },
      {
        "table": "item_loans",
        "column": "quantity",
        "type": "integer",
        "required": true
      },
      {
        "table": "item_loans",
        "column": "lent_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "item_loans",
        "column": "returned_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "item_loans",
        "column": "notes",
        "type": "text",
        "required": false
      },
      {
        "table": "item_loans",
        "column": "registered_by",
        "type": "text",
        "required": false
      },
      {
        "table": "loan_items",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "loan_items",
        "column": "name",
        "type": "text",
        "required": true
      },
      {
        "table": "loan_items",
        "column": "description",
        "type": "text",
        "required": false
      },
      {
        "table": "loan_items",
        "column": "total_quantity",
        "type": "integer",
        "required": true
      },
      {
        "table": "loan_items",
        "column": "active",
        "type": "boolean",
        "required": true
      },
      {
        "table": "loan_items",
        "column": "sort_order",
        "type": "integer",
        "required": true
      },
      {
        "table": "lost_found_items",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "lost_found_items",
        "column": "codigo",
        "type": "text",
        "required": true
      },
      {
        "table": "lost_found_items",
        "column": "description",
        "type": "text",
        "required": true
      },
      {
        "table": "lost_found_items",
        "column": "category",
        "type": "text",
        "required": true
      },
      {
        "table": "lost_found_items",
        "column": "location",
        "type": "text",
        "required": true
      },
      {
        "table": "lost_found_items",
        "column": "found_date",
        "type": "date",
        "required": true
      },
      {
        "table": "lost_found_items",
        "column": "found_by",
        "type": "text",
        "required": true
      },
      {
        "table": "lost_found_items",
        "column": "storage_location",
        "type": "text",
        "required": false
      },
      {
        "table": "lost_found_items",
        "column": "status",
        "type": "text",
        "required": true
      },
      {
        "table": "lost_found_items",
        "column": "guest_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "lost_found_items",
        "column": "reservation_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "lost_found_items",
        "column": "notes",
        "type": "text",
        "required": false
      },
      {
        "table": "lost_found_items",
        "column": "claimed_by",
        "type": "text",
        "required": false
      },
      {
        "table": "lost_found_items",
        "column": "claimed_date",
        "type": "date",
        "required": false
      },
      {
        "table": "lost_found_items",
        "column": "delivery_type",
        "type": "text",
        "required": false
      },
      {
        "table": "lost_found_items",
        "column": "delivered_by",
        "type": "text",
        "required": false
      },
      {
        "table": "lost_found_items",
        "column": "shipping_details",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "lost_found_items",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "lost_found_items",
        "column": "updated_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "maintenance_blocks",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "maintenance_blocks",
        "column": "work_order_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "maintenance_blocks",
        "column": "room_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "maintenance_blocks",
        "column": "block_from",
        "type": "date",
        "required": true
      },
      {
        "table": "maintenance_blocks",
        "column": "block_to",
        "type": "date",
        "required": true
      },
      {
        "table": "maintenance_blocks",
        "column": "blocked_by",
        "type": "text",
        "required": true
      },
      {
        "table": "maintenance_blocks",
        "column": "notes",
        "type": "text",
        "required": false
      },
      {
        "table": "maintenance_blocks",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "reservation_companions",
        "column": "profile_member_id",
        "type": "character varying(100)",
        "required": false
      },
      {
        "table": "reservation_companions",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "reservation_companions",
        "column": "reservation_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "reservation_companions",
        "column": "first_name",
        "type": "character varying(100)",
        "required": true
      },
      {
        "table": "reservation_companions",
        "column": "last_name",
        "type": "character varying(100)",
        "required": true
      },
      {
        "table": "reservation_companions",
        "column": "document_type",
        "type": "character varying(20)",
        "required": true
      },
      {
        "table": "reservation_companions",
        "column": "document_number",
        "type": "character varying(50)",
        "required": false
      },
      {
        "table": "reservation_companions",
        "column": "date_of_birth",
        "type": "date",
        "required": false
      },
      {
        "table": "reservation_companions",
        "column": "nationality",
        "type": "character varying(100)",
        "required": false
      },
      {
        "table": "reservation_companions",
        "column": "guest_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservation_companions",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "reservations",
        "column": "pricing_scheme",
        "type": "text",
        "required": true
      },
      {
        "table": "reservations",
        "column": "pricing_revision",
        "type": "integer",
        "required": true
      },
      {
        "table": "reservations",
        "column": "nightly_pricing",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "reservations",
        "column": "stay_details",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "reservations",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "reservations",
        "column": "housekeeping_preparation",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "reservations",
        "column": "ota_room_details",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "reservations",
        "column": "housekeeping_bed_preparation",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "reservations",
        "column": "hospitality_package_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "reservation_code",
        "type": "text",
        "required": true
      },
      {
        "table": "reservations",
        "column": "guest_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "reservations",
        "column": "company_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "agency_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "room_type_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "reservations",
        "column": "room_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "reservations",
        "column": "rate_plan_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "check_in_date",
        "type": "date",
        "required": true
      },
      {
        "table": "reservations",
        "column": "check_out_date",
        "type": "date",
        "required": true
      },
      {
        "table": "reservations",
        "column": "nights",
        "type": "integer",
        "required": true
      },
      {
        "table": "reservations",
        "column": "base_rate_per_night",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "discount_type",
        "type": "text",
        "required": true
      },
      {
        "table": "reservations",
        "column": "discount_value",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "final_rate_per_night",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "total_room_amount",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "status",
        "type": "text",
        "required": true
      },
      {
        "table": "reservations",
        "column": "source",
        "type": "text",
        "required": true
      },
      {
        "table": "reservations",
        "column": "ota_channel_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "external_reservation_id",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "number_of_guests",
        "type": "integer",
        "required": true
      },
      {
        "table": "reservations",
        "column": "bed_type_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "bed_type_notes",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "early_check_in",
        "type": "boolean",
        "required": false
      },
      {
        "table": "reservations",
        "column": "early_check_in_time",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "early_check_in_charge",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "late_check_out",
        "type": "boolean",
        "required": false
      },
      {
        "table": "reservations",
        "column": "late_check_out_time",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "late_check_out_charge",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "notes",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "voucher_code",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "voucher_notes",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "voucher_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "voucher_applied_amount",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "is_upgrade",
        "type": "boolean",
        "required": false
      },
      {
        "table": "reservations",
        "column": "original_room_type_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "moved_from_room_number",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "room_history",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "reservations",
        "column": "color",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": true
      },
      {
        "table": "reservations",
        "column": "last_modified_by",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "checked_out_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "reservations",
        "column": "special_rate_reason",
        "type": "text",
        "required": false
      },
      {
        "table": "rooms",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "rooms",
        "column": "room_number",
        "type": "text",
        "required": true
      },
      {
        "table": "rooms",
        "column": "room_type_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "rooms",
        "column": "floor",
        "type": "integer",
        "required": true
      },
      {
        "table": "rooms",
        "column": "status",
        "type": "text",
        "required": true
      },
      {
        "table": "rooms",
        "column": "bed_config",
        "type": "text",
        "required": false
      },
      {
        "table": "rooms",
        "column": "housekeeping_service_date",
        "type": "text",
        "required": false
      },
      {
        "table": "rooms",
        "column": "bed_config_revision",
        "type": "integer",
        "required": true
      },
      {
        "table": "rooms",
        "column": "allowed_bed_configs",
        "type": "text[]",
        "required": false
      },
      {
        "table": "rooms",
        "column": "features",
        "type": "text[]",
        "required": false
      },
      {
        "table": "rooms",
        "column": "max_occupancy",
        "type": "integer",
        "required": false
      },
      {
        "table": "rooms",
        "column": "notes",
        "type": "text",
        "required": false
      },
      {
        "table": "rooms",
        "column": "is_virtual",
        "type": "boolean",
        "required": false
      },
      {
        "table": "rooms",
        "column": "is_active",
        "type": "boolean",
        "required": true
      },
      {
        "table": "safe_box_openings",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "safe_box_openings",
        "column": "room_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "safe_box_openings",
        "column": "date",
        "type": "date",
        "required": true
      },
      {
        "table": "safe_box_openings",
        "column": "opened_by",
        "type": "text",
        "required": true
      },
      {
        "table": "safe_box_openings",
        "column": "requested_by",
        "type": "text",
        "required": true
      },
      {
        "table": "safe_box_openings",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": true
      },
      {
        "table": "stay_notes",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "stay_notes",
        "column": "reservation_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "stay_notes",
        "column": "guest_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "stay_notes",
        "column": "category",
        "type": "text",
        "required": true
      },
      {
        "table": "stay_notes",
        "column": "title",
        "type": "text",
        "required": true
      },
      {
        "table": "stay_notes",
        "column": "description",
        "type": "text",
        "required": false
      },
      {
        "table": "stay_notes",
        "column": "priority",
        "type": "text",
        "required": true
      },
      {
        "table": "stay_notes",
        "column": "visible_to",
        "type": "text[]",
        "required": true
      },
      {
        "table": "stay_notes",
        "column": "is_resolved",
        "type": "boolean",
        "required": false
      },
      {
        "table": "stay_notes",
        "column": "resolved_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "stay_notes",
        "column": "resolved_by",
        "type": "text",
        "required": false
      },
      {
        "table": "stay_notes",
        "column": "recorded_by",
        "type": "text",
        "required": false
      },
      {
        "table": "stay_notes",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "system_users",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "system_users",
        "column": "username",
        "type": "text",
        "required": true
      },
      {
        "table": "system_users",
        "column": "password",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "email",
        "type": "text",
        "required": true
      },
      {
        "table": "system_users",
        "column": "full_name",
        "type": "text",
        "required": true
      },
      {
        "table": "system_users",
        "column": "role",
        "type": "text",
        "required": true
      },
      {
        "table": "system_users",
        "column": "department",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "phone",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "is_active",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "es_mozo",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "last_login",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "system_users",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": true
      },
      {
        "table": "system_users",
        "column": "locked_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "system_users",
        "column": "lock_reason",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "lock_permanent",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "failed_login_count",
        "type": "integer",
        "required": false
      },
      {
        "table": "system_users",
        "column": "totp_enabled",
        "type": "text",
        "required": true
      },
      {
        "table": "system_users",
        "column": "totp_secret_encrypted",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "totp_backup_codes",
        "type": "text",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "order_code",
        "type": "text",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "title",
        "type": "text",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "description",
        "type": "text",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "room_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "location",
        "type": "text",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "category",
        "type": "text",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "priority",
        "type": "text",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "status",
        "type": "text",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "assigned_to_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "reported_by",
        "type": "text",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "reported_at",
        "type": "timestamp without time zone",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "scheduled_date",
        "type": "date",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "completed_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "completed_by",
        "type": "text",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "estimated_cost",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "actual_cost",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "notes",
        "type": "text",
        "required": false
      }
    ]
  },
  "maintenance": {
    "tables": [
      "rooms",
      "reservations",
      "system_users",
      "maintenance_staff",
      "work_orders",
      "maintenance_blocks",
      "preventive_tasks",
      "maintenance_equipment",
      "maintenance_equipment_orders",
      "maintenance_equipment_order_requests",
      "maintenance_equipment_events",
      "preventive_room_slots",
      "preventive_room_completions"
    ],
    "columns": [
      {
        "table": "maintenance_blocks",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "maintenance_blocks",
        "column": "work_order_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "maintenance_blocks",
        "column": "room_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "maintenance_blocks",
        "column": "block_from",
        "type": "date",
        "required": true
      },
      {
        "table": "maintenance_blocks",
        "column": "block_to",
        "type": "date",
        "required": true
      },
      {
        "table": "maintenance_blocks",
        "column": "blocked_by",
        "type": "text",
        "required": true
      },
      {
        "table": "maintenance_blocks",
        "column": "notes",
        "type": "text",
        "required": false
      },
      {
        "table": "maintenance_blocks",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "maintenance_equipment",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "maintenance_equipment",
        "column": "number",
        "type": "bigint",
        "required": true
      },
      {
        "table": "maintenance_equipment",
        "column": "name",
        "type": "text",
        "required": true
      },
      {
        "table": "maintenance_equipment",
        "column": "room_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "maintenance_equipment",
        "column": "location",
        "type": "text",
        "required": false
      },
      {
        "table": "maintenance_equipment",
        "column": "category",
        "type": "text",
        "required": false
      },
      {
        "table": "maintenance_equipment",
        "column": "brand",
        "type": "text",
        "required": false
      },
      {
        "table": "maintenance_equipment",
        "column": "model",
        "type": "text",
        "required": false
      },
      {
        "table": "maintenance_equipment",
        "column": "serial_number",
        "type": "text",
        "required": false
      },
      {
        "table": "maintenance_equipment",
        "column": "status",
        "type": "text",
        "required": true
      },
      {
        "table": "maintenance_equipment",
        "column": "notes",
        "type": "text",
        "required": false
      },
      {
        "table": "maintenance_equipment",
        "column": "version",
        "type": "integer",
        "required": true
      },
      {
        "table": "maintenance_equipment",
        "column": "created_at",
        "type": "timestamp with time zone",
        "required": true
      },
      {
        "table": "maintenance_equipment",
        "column": "updated_at",
        "type": "timestamp with time zone",
        "required": true
      },
      {
        "table": "maintenance_equipment_events",
        "column": "id",
        "type": "bigint",
        "required": true
      },
      {
        "table": "maintenance_equipment_events",
        "column": "equipment_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "maintenance_equipment_events",
        "column": "kind",
        "type": "text",
        "required": true
      },
      {
        "table": "maintenance_equipment_events",
        "column": "actor",
        "type": "text",
        "required": false
      },
      {
        "table": "maintenance_equipment_events",
        "column": "before_data",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "maintenance_equipment_events",
        "column": "after_data",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "maintenance_equipment_events",
        "column": "created_at",
        "type": "timestamp with time zone",
        "required": true
      },
      {
        "table": "maintenance_equipment_order_requests",
        "column": "request_key",
        "type": "uuid",
        "required": true
      },
      {
        "table": "maintenance_equipment_order_requests",
        "column": "equipment_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "maintenance_equipment_order_requests",
        "column": "work_order_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "maintenance_equipment_order_requests",
        "column": "input",
        "type": "jsonb",
        "required": true
      },
      {
        "table": "maintenance_equipment_order_requests",
        "column": "created_at",
        "type": "timestamp with time zone",
        "required": true
      },
      {
        "table": "maintenance_equipment_orders",
        "column": "work_order_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "maintenance_equipment_orders",
        "column": "equipment_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "maintenance_equipment_orders",
        "column": "linked_at",
        "type": "timestamp with time zone",
        "required": true
      },
      {
        "table": "maintenance_staff",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "maintenance_staff",
        "column": "name",
        "type": "text",
        "required": true
      },
      {
        "table": "maintenance_staff",
        "column": "phone",
        "type": "text",
        "required": false
      },
      {
        "table": "maintenance_staff",
        "column": "email",
        "type": "text",
        "required": false
      },
      {
        "table": "maintenance_staff",
        "column": "specialty",
        "type": "text",
        "required": false
      },
      {
        "table": "maintenance_staff",
        "column": "is_active",
        "type": "text",
        "required": false
      },
      {
        "table": "preventive_room_completions",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "preventive_room_completions",
        "column": "task_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "preventive_room_completions",
        "column": "room_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "preventive_room_completions",
        "column": "period",
        "type": "date",
        "required": true
      },
      {
        "table": "preventive_room_completions",
        "column": "performed_at",
        "type": "date",
        "required": true
      },
      {
        "table": "preventive_room_completions",
        "column": "performed_by",
        "type": "character varying",
        "required": false
      },
      {
        "table": "preventive_room_completions",
        "column": "notes",
        "type": "text",
        "required": false
      },
      {
        "table": "preventive_room_completions",
        "column": "created_at",
        "type": "timestamp with time zone",
        "required": true
      },
      {
        "table": "preventive_room_slots",
        "column": "task_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "preventive_room_slots",
        "column": "room_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "preventive_room_slots",
        "column": "created_at",
        "type": "timestamp with time zone",
        "required": true
      },
      {
        "table": "preventive_tasks",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "preventive_tasks",
        "column": "name",
        "type": "character varying(255)",
        "required": true
      },
      {
        "table": "preventive_tasks",
        "column": "description",
        "type": "text",
        "required": false
      },
      {
        "table": "preventive_tasks",
        "column": "frequency",
        "type": "text",
        "required": true
      },
      {
        "table": "preventive_tasks",
        "column": "frequency_days",
        "type": "integer",
        "required": true
      },
      {
        "table": "preventive_tasks",
        "column": "room_interval_months",
        "type": "integer",
        "required": true
      },
      {
        "table": "preventive_tasks",
        "column": "last_done_at",
        "type": "date",
        "required": false
      },
      {
        "table": "preventive_tasks",
        "column": "next_due_at",
        "type": "date",
        "required": true
      },
      {
        "table": "preventive_tasks",
        "column": "assigned_to",
        "type": "character varying(255)",
        "required": false
      },
      {
        "table": "preventive_tasks",
        "column": "notes",
        "type": "text",
        "required": false
      },
      {
        "table": "preventive_tasks",
        "column": "active",
        "type": "boolean",
        "required": true
      },
      {
        "table": "preventive_tasks",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "preventive_tasks",
        "column": "updated_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "preventive_tasks",
        "column": "last_overdue_days",
        "type": "integer",
        "required": false
      },
      {
        "table": "reservations",
        "column": "pricing_scheme",
        "type": "text",
        "required": true
      },
      {
        "table": "reservations",
        "column": "pricing_revision",
        "type": "integer",
        "required": true
      },
      {
        "table": "reservations",
        "column": "nightly_pricing",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "reservations",
        "column": "stay_details",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "reservations",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "reservations",
        "column": "housekeeping_preparation",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "reservations",
        "column": "ota_room_details",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "reservations",
        "column": "housekeeping_bed_preparation",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "reservations",
        "column": "hospitality_package_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "reservation_code",
        "type": "text",
        "required": true
      },
      {
        "table": "reservations",
        "column": "guest_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "reservations",
        "column": "company_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "agency_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "room_type_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "reservations",
        "column": "room_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "reservations",
        "column": "rate_plan_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "check_in_date",
        "type": "date",
        "required": true
      },
      {
        "table": "reservations",
        "column": "check_out_date",
        "type": "date",
        "required": true
      },
      {
        "table": "reservations",
        "column": "nights",
        "type": "integer",
        "required": true
      },
      {
        "table": "reservations",
        "column": "base_rate_per_night",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "discount_type",
        "type": "text",
        "required": true
      },
      {
        "table": "reservations",
        "column": "discount_value",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "final_rate_per_night",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "total_room_amount",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "status",
        "type": "text",
        "required": true
      },
      {
        "table": "reservations",
        "column": "source",
        "type": "text",
        "required": true
      },
      {
        "table": "reservations",
        "column": "ota_channel_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "external_reservation_id",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "number_of_guests",
        "type": "integer",
        "required": true
      },
      {
        "table": "reservations",
        "column": "bed_type_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "bed_type_notes",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "early_check_in",
        "type": "boolean",
        "required": false
      },
      {
        "table": "reservations",
        "column": "early_check_in_time",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "early_check_in_charge",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "late_check_out",
        "type": "boolean",
        "required": false
      },
      {
        "table": "reservations",
        "column": "late_check_out_time",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "late_check_out_charge",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "notes",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "voucher_code",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "voucher_notes",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "voucher_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "voucher_applied_amount",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "reservations",
        "column": "is_upgrade",
        "type": "boolean",
        "required": false
      },
      {
        "table": "reservations",
        "column": "original_room_type_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "moved_from_room_number",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "room_history",
        "type": "jsonb",
        "required": false
      },
      {
        "table": "reservations",
        "column": "color",
        "type": "text",
        "required": false
      },
      {
        "table": "reservations",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": true
      },
      {
        "table": "reservations",
        "column": "last_modified_by",
        "type": "character varying",
        "required": false
      },
      {
        "table": "reservations",
        "column": "checked_out_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "reservations",
        "column": "special_rate_reason",
        "type": "text",
        "required": false
      },
      {
        "table": "rooms",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "rooms",
        "column": "room_number",
        "type": "text",
        "required": true
      },
      {
        "table": "rooms",
        "column": "room_type_id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "rooms",
        "column": "floor",
        "type": "integer",
        "required": true
      },
      {
        "table": "rooms",
        "column": "status",
        "type": "text",
        "required": true
      },
      {
        "table": "rooms",
        "column": "bed_config",
        "type": "text",
        "required": false
      },
      {
        "table": "rooms",
        "column": "housekeeping_service_date",
        "type": "text",
        "required": false
      },
      {
        "table": "rooms",
        "column": "bed_config_revision",
        "type": "integer",
        "required": true
      },
      {
        "table": "rooms",
        "column": "allowed_bed_configs",
        "type": "text[]",
        "required": false
      },
      {
        "table": "rooms",
        "column": "features",
        "type": "text[]",
        "required": false
      },
      {
        "table": "rooms",
        "column": "max_occupancy",
        "type": "integer",
        "required": false
      },
      {
        "table": "rooms",
        "column": "notes",
        "type": "text",
        "required": false
      },
      {
        "table": "rooms",
        "column": "is_virtual",
        "type": "boolean",
        "required": false
      },
      {
        "table": "rooms",
        "column": "is_active",
        "type": "boolean",
        "required": true
      },
      {
        "table": "system_users",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "system_users",
        "column": "username",
        "type": "text",
        "required": true
      },
      {
        "table": "system_users",
        "column": "password",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "email",
        "type": "text",
        "required": true
      },
      {
        "table": "system_users",
        "column": "full_name",
        "type": "text",
        "required": true
      },
      {
        "table": "system_users",
        "column": "role",
        "type": "text",
        "required": true
      },
      {
        "table": "system_users",
        "column": "department",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "phone",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "is_active",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "es_mozo",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "last_login",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "system_users",
        "column": "created_at",
        "type": "timestamp without time zone",
        "required": true
      },
      {
        "table": "system_users",
        "column": "locked_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "system_users",
        "column": "lock_reason",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "lock_permanent",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "failed_login_count",
        "type": "integer",
        "required": false
      },
      {
        "table": "system_users",
        "column": "totp_enabled",
        "type": "text",
        "required": true
      },
      {
        "table": "system_users",
        "column": "totp_secret_encrypted",
        "type": "text",
        "required": false
      },
      {
        "table": "system_users",
        "column": "totp_backup_codes",
        "type": "text",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "id",
        "type": "character varying",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "order_code",
        "type": "text",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "title",
        "type": "text",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "description",
        "type": "text",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "room_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "location",
        "type": "text",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "category",
        "type": "text",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "priority",
        "type": "text",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "status",
        "type": "text",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "assigned_to_id",
        "type": "character varying",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "reported_by",
        "type": "text",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "reported_at",
        "type": "timestamp without time zone",
        "required": true
      },
      {
        "table": "work_orders",
        "column": "scheduled_date",
        "type": "date",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "completed_at",
        "type": "timestamp without time zone",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "completed_by",
        "type": "text",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "estimated_cost",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "actual_cost",
        "type": "numeric(10,2)",
        "required": false
      },
      {
        "table": "work_orders",
        "column": "notes",
        "type": "text",
        "required": false
      }
    ],
    "addedTables": [
      "maintenance_equipment",
      "maintenance_equipment_orders",
      "maintenance_equipment_order_requests",
      "maintenance_equipment_events",
      "preventive_room_slots",
      "preventive_room_completions"
    ],
    "constraints": [
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_check",
        "kind": "c",
        "definition": "CHECK (room_id IS NOT NULL OR NULLIF(btrim(location), ''::text) IS NOT NULL)",
        "validated": true
      },
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_created_at_not_null",
        "kind": "n",
        "definition": "NOT NULL created_at",
        "validated": true
      },
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_id_not_null",
        "kind": "n",
        "definition": "NOT NULL id",
        "validated": true
      },
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_name_not_null",
        "kind": "n",
        "definition": "NOT NULL name",
        "validated": true
      },
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_number_key",
        "kind": "u",
        "definition": "UNIQUE (number)",
        "validated": true
      },
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_number_not_null",
        "kind": "n",
        "definition": "NOT NULL number",
        "validated": true
      },
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_pkey",
        "kind": "p",
        "definition": "PRIMARY KEY (id)",
        "validated": true
      },
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_room_id_fkey",
        "kind": "f",
        "definition": "FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE RESTRICT",
        "validated": true
      },
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_status_check",
        "kind": "c",
        "definition": "CHECK (status = ANY (ARRAY['operational'::text, 'repair'::text, 'out_of_service'::text, 'retired'::text]))",
        "validated": true
      },
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_status_not_null",
        "kind": "n",
        "definition": "NOT NULL status",
        "validated": true
      },
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_updated_at_not_null",
        "kind": "n",
        "definition": "NOT NULL updated_at",
        "validated": true
      },
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_version_not_null",
        "kind": "n",
        "definition": "NOT NULL version",
        "validated": true
      },
      {
        "table": "maintenance_equipment_events",
        "name": "maintenance_equipment_events_created_at_not_null",
        "kind": "n",
        "definition": "NOT NULL created_at",
        "validated": true
      },
      {
        "table": "maintenance_equipment_events",
        "name": "maintenance_equipment_events_equipment_id_fkey",
        "kind": "f",
        "definition": "FOREIGN KEY (equipment_id) REFERENCES maintenance_equipment(id) ON DELETE RESTRICT",
        "validated": true
      },
      {
        "table": "maintenance_equipment_events",
        "name": "maintenance_equipment_events_equipment_id_not_null",
        "kind": "n",
        "definition": "NOT NULL equipment_id",
        "validated": true
      },
      {
        "table": "maintenance_equipment_events",
        "name": "maintenance_equipment_events_id_not_null",
        "kind": "n",
        "definition": "NOT NULL id",
        "validated": true
      },
      {
        "table": "maintenance_equipment_events",
        "name": "maintenance_equipment_events_kind_not_null",
        "kind": "n",
        "definition": "NOT NULL kind",
        "validated": true
      },
      {
        "table": "maintenance_equipment_events",
        "name": "maintenance_equipment_events_pkey",
        "kind": "p",
        "definition": "PRIMARY KEY (id)",
        "validated": true
      },
      {
        "table": "maintenance_equipment_order_requests",
        "name": "maintenance_equipment_order_requests_created_at_not_null",
        "kind": "n",
        "definition": "NOT NULL created_at",
        "validated": true
      },
      {
        "table": "maintenance_equipment_order_requests",
        "name": "maintenance_equipment_order_requests_equipment_id_fkey",
        "kind": "f",
        "definition": "FOREIGN KEY (equipment_id) REFERENCES maintenance_equipment(id) ON DELETE RESTRICT",
        "validated": true
      },
      {
        "table": "maintenance_equipment_order_requests",
        "name": "maintenance_equipment_order_requests_equipment_id_not_null",
        "kind": "n",
        "definition": "NOT NULL equipment_id",
        "validated": true
      },
      {
        "table": "maintenance_equipment_order_requests",
        "name": "maintenance_equipment_order_requests_input_not_null",
        "kind": "n",
        "definition": "NOT NULL input",
        "validated": true
      },
      {
        "table": "maintenance_equipment_order_requests",
        "name": "maintenance_equipment_order_requests_pkey",
        "kind": "p",
        "definition": "PRIMARY KEY (request_key)",
        "validated": true
      },
      {
        "table": "maintenance_equipment_order_requests",
        "name": "maintenance_equipment_order_requests_request_key_not_null",
        "kind": "n",
        "definition": "NOT NULL request_key",
        "validated": true
      },
      {
        "table": "maintenance_equipment_order_requests",
        "name": "maintenance_equipment_order_requests_work_order_id_fkey",
        "kind": "f",
        "definition": "FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE SET NULL",
        "validated": true
      },
      {
        "table": "maintenance_equipment_orders",
        "name": "maintenance_equipment_orders_equipment_id_fkey",
        "kind": "f",
        "definition": "FOREIGN KEY (equipment_id) REFERENCES maintenance_equipment(id) ON DELETE RESTRICT",
        "validated": true
      },
      {
        "table": "maintenance_equipment_orders",
        "name": "maintenance_equipment_orders_equipment_id_not_null",
        "kind": "n",
        "definition": "NOT NULL equipment_id",
        "validated": true
      },
      {
        "table": "maintenance_equipment_orders",
        "name": "maintenance_equipment_orders_linked_at_not_null",
        "kind": "n",
        "definition": "NOT NULL linked_at",
        "validated": true
      },
      {
        "table": "maintenance_equipment_orders",
        "name": "maintenance_equipment_orders_pkey",
        "kind": "p",
        "definition": "PRIMARY KEY (work_order_id)",
        "validated": true
      },
      {
        "table": "maintenance_equipment_orders",
        "name": "maintenance_equipment_orders_work_order_id_fkey",
        "kind": "f",
        "definition": "FOREIGN KEY (work_order_id) REFERENCES work_orders(id) ON DELETE CASCADE",
        "validated": true
      },
      {
        "table": "maintenance_equipment_orders",
        "name": "maintenance_equipment_orders_work_order_id_not_null",
        "kind": "n",
        "definition": "NOT NULL work_order_id",
        "validated": true
      },
      {
        "table": "preventive_room_completions",
        "name": "preventive_room_completions_created_at_not_null",
        "kind": "n",
        "definition": "NOT NULL created_at",
        "validated": true
      },
      {
        "table": "preventive_room_completions",
        "name": "preventive_room_completions_id_not_null",
        "kind": "n",
        "definition": "NOT NULL id",
        "validated": true
      },
      {
        "table": "preventive_room_completions",
        "name": "preventive_room_completions_performed_at_not_null",
        "kind": "n",
        "definition": "NOT NULL performed_at",
        "validated": true
      },
      {
        "table": "preventive_room_completions",
        "name": "preventive_room_completions_period_not_null",
        "kind": "n",
        "definition": "NOT NULL period",
        "validated": true
      },
      {
        "table": "preventive_room_completions",
        "name": "preventive_room_completions_pkey",
        "kind": "p",
        "definition": "PRIMARY KEY (id)",
        "validated": true
      },
      {
        "table": "preventive_room_completions",
        "name": "preventive_room_completions_room_id_not_null",
        "kind": "n",
        "definition": "NOT NULL room_id",
        "validated": true
      },
      {
        "table": "preventive_room_completions",
        "name": "preventive_room_completions_task_id_not_null",
        "kind": "n",
        "definition": "NOT NULL task_id",
        "validated": true
      },
      {
        "table": "preventive_room_completions",
        "name": "preventive_room_completions_task_id_room_id_fkey",
        "kind": "f",
        "definition": "FOREIGN KEY (task_id, room_id) REFERENCES preventive_room_slots(task_id, room_id) ON DELETE RESTRICT",
        "validated": true
      },
      {
        "table": "preventive_room_completions",
        "name": "preventive_room_completions_task_id_room_id_period_key",
        "kind": "u",
        "definition": "UNIQUE (task_id, room_id, period)",
        "validated": true
      },
      {
        "table": "preventive_room_slots",
        "name": "preventive_room_slots_created_at_not_null",
        "kind": "n",
        "definition": "NOT NULL created_at",
        "validated": true
      },
      {
        "table": "preventive_room_slots",
        "name": "preventive_room_slots_pkey",
        "kind": "p",
        "definition": "PRIMARY KEY (task_id, room_id)",
        "validated": true
      },
      {
        "table": "preventive_room_slots",
        "name": "preventive_room_slots_room_id_fkey",
        "kind": "f",
        "definition": "FOREIGN KEY (room_id) REFERENCES rooms(id) ON DELETE RESTRICT",
        "validated": true
      },
      {
        "table": "preventive_room_slots",
        "name": "preventive_room_slots_room_id_not_null",
        "kind": "n",
        "definition": "NOT NULL room_id",
        "validated": true
      },
      {
        "table": "preventive_room_slots",
        "name": "preventive_room_slots_task_id_fkey",
        "kind": "f",
        "definition": "FOREIGN KEY (task_id) REFERENCES preventive_tasks(id) ON DELETE RESTRICT",
        "validated": true
      },
      {
        "table": "preventive_room_slots",
        "name": "preventive_room_slots_task_id_not_null",
        "kind": "n",
        "definition": "NOT NULL task_id",
        "validated": true
      }
    ],
    "indexes": [
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_number_key",
        "definition": "CREATE UNIQUE INDEX maintenance_equipment_number_key ON public.maintenance_equipment USING btree (number)",
        "unique": true,
        "valid": true
      },
      {
        "table": "maintenance_equipment",
        "name": "maintenance_equipment_pkey",
        "definition": "CREATE UNIQUE INDEX maintenance_equipment_pkey ON public.maintenance_equipment USING btree (id)",
        "unique": true,
        "valid": true
      },
      {
        "table": "maintenance_equipment_events",
        "name": "maintenance_equipment_events_equipment_idx",
        "definition": "CREATE INDEX maintenance_equipment_events_equipment_idx ON public.maintenance_equipment_events USING btree (equipment_id, id DESC)",
        "unique": false,
        "valid": true
      },
      {
        "table": "maintenance_equipment_events",
        "name": "maintenance_equipment_events_pkey",
        "definition": "CREATE UNIQUE INDEX maintenance_equipment_events_pkey ON public.maintenance_equipment_events USING btree (id)",
        "unique": true,
        "valid": true
      },
      {
        "table": "maintenance_equipment_order_requests",
        "name": "maintenance_equipment_order_requests_pkey",
        "definition": "CREATE UNIQUE INDEX maintenance_equipment_order_requests_pkey ON public.maintenance_equipment_order_requests USING btree (request_key)",
        "unique": true,
        "valid": true
      },
      {
        "table": "maintenance_equipment_orders",
        "name": "maintenance_equipment_orders_equipment_idx",
        "definition": "CREATE INDEX maintenance_equipment_orders_equipment_idx ON public.maintenance_equipment_orders USING btree (equipment_id)",
        "unique": false,
        "valid": true
      },
      {
        "table": "maintenance_equipment_orders",
        "name": "maintenance_equipment_orders_pkey",
        "definition": "CREATE UNIQUE INDEX maintenance_equipment_orders_pkey ON public.maintenance_equipment_orders USING btree (work_order_id)",
        "unique": true,
        "valid": true
      },
      {
        "table": "preventive_room_completions",
        "name": "preventive_room_completions_pkey",
        "definition": "CREATE UNIQUE INDEX preventive_room_completions_pkey ON public.preventive_room_completions USING btree (id)",
        "unique": true,
        "valid": true
      },
      {
        "table": "preventive_room_completions",
        "name": "preventive_room_completions_room_date_idx",
        "definition": "CREATE INDEX preventive_room_completions_room_date_idx ON public.preventive_room_completions USING btree (task_id, room_id, performed_at DESC)",
        "unique": false,
        "valid": true
      },
      {
        "table": "preventive_room_completions",
        "name": "preventive_room_completions_task_id_room_id_period_key",
        "definition": "CREATE UNIQUE INDEX preventive_room_completions_task_id_room_id_period_key ON public.preventive_room_completions USING btree (task_id, room_id, period)",
        "unique": true,
        "valid": true
      },
      {
        "table": "preventive_room_slots",
        "name": "preventive_room_slots_pkey",
        "definition": "CREATE UNIQUE INDEX preventive_room_slots_pkey ON public.preventive_room_slots USING btree (task_id, room_id)",
        "unique": true,
        "valid": true
      }
    ],
    "historyFunction": {
      "body": "\n      DECLARE equipment varchar;\n      BEGIN\n        SELECT equipment_id INTO equipment FROM maintenance_equipment_orders WHERE work_order_id = OLD.id;\n        IF equipment IS NOT NULL THEN\n          IF TG_OP = 'DELETE' THEN\n            INSERT INTO maintenance_equipment_events(equipment_id,kind,before_data)\n              VALUES(equipment,'order_deleted',to_jsonb(OLD));\n          ELSIF to_jsonb(OLD) IS DISTINCT FROM to_jsonb(NEW) THEN\n            INSERT INTO maintenance_equipment_events(equipment_id,kind,actor,before_data,after_data)\n              VALUES(equipment,'order_updated',NULLIF(current_setting('app.maintenance_actor',true),''),to_jsonb(OLD),to_jsonb(NEW));\n          END IF;\n        END IF;\n        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;\n        RETURN NEW;\n      END ",
      "privileged": false,
      "options": null
    },
    "historyTrigger": {
      "definition": "CREATE TRIGGER maintenance_equipment_order_history BEFORE DELETE OR UPDATE ON work_orders FOR EACH ROW EXECUTE FUNCTION maintenance_equipment_order_history()",
      "enabled": "O"
    }
  }
};
