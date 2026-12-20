import { createHash } from "node:crypto";
import { z } from "zod";

export const XENIA_SCOPE = Object.freeze({
  projectId: "04d6392e-514a-4a35-963e-1322c0671eb7",
  environmentId: "4d702160-f43b-4fb4-b47d-d5531cfae523",
} as const);
export const PMS_REVISION = "946bf87b1e18f73adc645fc908a53622d4bf3580";
const uuid = z.string().uuid().transform(value => value.toLowerCase());
const mode = z.enum(["qa", "commercial_setup", "commercial_validation"]);
const featureFlags = {
  commercialModules: "XENIA_PMS_COMMERCIAL_MODULES_ENABLED",
  dailyReport: "XENIA_PMS_DAILY_REPORT_ENABLED",
  housekeeping: "XENIA_PMS_HOUSEKEEPING_ENABLED",
  maintenance: "XENIA_PMS_MAINTENANCE_ENABLED",
  operationalProfiles: "XENIA_PMS_OPERATIONAL_PROFILES_ENABLED",
} as const;
const schema = z.object({
  version: z.literal(1),
  projectId: z.literal(XENIA_SCOPE.projectId),
  environmentId: z.literal(XENIA_SCOPE.environmentId),
  property: z.object({
    id: uuid,
    organizationId: uuid,
    name: z.string().trim().min(2).max(100).refine(value => !/[\u0000-\u001f\u007f]/.test(value)),
    slug: z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/),
    storageKind: z.literal("pms"),
    status: z.literal("provisioning"),
    modules: z.array(z.literal("lodging")).length(1),
  }).strict(),
  mode,
  administratorActive: z.boolean(),
  connection: z.object({
    propertyId: uuid,
    clientId: uuid,
    origin: z.string().max(250),
    template: z.literal("custom"),
    mode,
  }).strict().nullable(),
  databaseBindingId: uuid.nullable(),
  activeRuntimeId: uuid.nullable(),
  features: z.object({
    commercialModules: z.boolean().default(false),
    dailyReport: z.boolean().default(false),
    housekeeping: z.boolean().default(false),
    maintenance: z.boolean().default(false),
    operationalProfiles: z.boolean().default(false),
  }).strict().default({}),
  inventory: z.object({
    serviceNames: z.array(z.string().max(120)).max(500),
    domainOwners: z.array(z.object({ origin: z.string().max(250), propertyId: uuid }).strict()).max(500),
  }).strict(),
  reportedAccess: z.object({
    railwayProjectCredential: z.boolean(),
    propertyConnectionSecret: z.boolean(),
    dnsAutomation: z.boolean(),
  }).strict(),
}).strict();

export class PlanError extends Error {
  constructor(readonly code: string) { super(code); }
}
function check(condition: unknown, code: string): asserts condition {
  if (!condition) throw new PlanError(code);
}
export type PlanInput = z.input<typeof schema>;

/** Pure preparation only. Input facts are reports, never authorization or proof
 * that a resource exists. A future executor must re-read trusted catalogue and
 * provider state, persist ownership, and lock before performing any mutation. */
export function createProvisioningPlan(raw: unknown) {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new PlanError("INVALID_PLAN_INPUT");
  const input = parsed.data, property = input.property;
  check(!["app", "www", "api", "maran", "maran-pms", "ensayo", "aurora", "brisa", "norte"].includes(property.slug), "RESERVED_PROPERTY_SLUG");
  check(!input.databaseBindingId && !input.activeRuntimeId, "EXISTING_INSTALLATION_REQUIRES_REVIEW");
  const origin = "https://" + property.slug + (input.mode === "commercial_setup" ? ".xeniapms.com" : ".qa.xeniapms.com");
  if (input.connection) {
    check(input.connection.propertyId === property.id, "CONNECTION_BELONGS_TO_ANOTHER_PROPERTY");
    check(input.connection.mode === input.mode && input.connection.origin === origin, "CONNECTION_CONFIGURATION_MISMATCH");
  }
  check(!input.inventory.domainOwners.some(owner => owner.origin === origin && owner.propertyId !== property.id), "DOMAIN_BELONGS_TO_ANOTHER_PROPERTY");
  check(input.mode === "commercial_validation" || !Object.values(input.features).some(Boolean), "FEATURES_REQUIRE_COMMERCIAL_VALIDATION");
  const stem = "xenia-" + property.slug.slice(0, 20) + "-" + property.id.replaceAll("-", "");
  const names = { database: stem + "-db", application: stem + "-pms" };
  const existing = new Set(input.inventory.serviceNames.map(name => name.toLowerCase()));
  check(!Object.values(names).some(name => existing.has(name)), "RESOURCE_NAME_EXISTS_REVIEW_REQUIRED");
  const blockedBy: string[] = [];
  if (!input.administratorActive) blockedBy.push("CUSTOMER_ADMINISTRATOR_REQUIRED");
  if (!input.connection) blockedBy.push("PROPERTY_CONNECTION_REQUIRED");
  if (!input.reportedAccess.propertyConnectionSecret) blockedBy.push("PROPERTY_CONNECTION_SECRET_REQUIRED");
  if (!input.reportedAccess.railwayProjectCredential) blockedBy.push("XENIA_PROJECT_CREDENTIAL_REQUIRED");
  const variables: Record<string, string> = {
    NODE_ENV: "production",
    PORT: "5000",
    RAILWAY_DOCKERFILE_PATH: "Dockerfile.xenia-pms",
    XENIA_PMS_MODE: input.mode,
    XENIA_PMS_TEMPLATE: "custom",
    XENIA_PMS_PROPERTY_NAME: property.name,
    XENIA_PMS_PROPERTY_ID: property.id,
    XENIA_CONTROL_ORIGIN: "https://app.xeniapms.com",
    XENIA_PMS_ORIGIN: origin,
    XENIA_PMS_OPERATIONS_ENABLED: String(input.mode !== "commercial_setup"),
    XENIA_PMS_ASSISTANT_ENABLED: "false",
  };
  if (input.connection) variables.XENIA_PMS_CLIENT_ID = input.connection.clientId;
  for (const [feature, key] of Object.entries(featureFlags))
    variables[key] = String(input.features[feature as keyof typeof featureFlags]);
  const tasks = [
    { id: "administrator", state: input.administratorActive ? "reported_ready" : "blocked", dependsOn: [] },
    { id: "connection", state: input.connection ? "reported_ready" : "blocked", dependsOn: ["administrator"] },
    { id: "database", state: blockedBy.length ? "blocked" : "planned", dependsOn: ["connection"] },
    { id: "native_backup_schedule", state: "planned", dependsOn: ["database"] },
    { id: "application", state: "planned", dependsOn: ["database"] },
    { id: "variables_and_private_bindings", state: "planned", dependsOn: ["application"] },
    { id: "pinned_deployment", state: "planned", dependsOn: ["variables_and_private_bindings"] },
    { id: "railway_domain", state: "planned", dependsOn: ["application"] },
    { id: "dns", state: input.reportedAccess.dnsAutomation ? "planned" : "manual_required", dependsOn: ["railway_domain"] },
    { id: "https_health_and_runtime_binding", state: "planned", dependsOn: ["pinned_deployment", "dns"] },
    { id: "customer_sso_and_operational_acceptance", state: "planned", dependsOn: ["https_health_and_runtime_binding"] },
  ];
  const plan = {
    version: 1,
    kind: "xenia-property-provisioning-dry-run",
    scope: { ...XENIA_SCOPE },
    property: { id: property.id, organizationId: property.organizationId, name: property.name, slug: property.slug },
    mode: input.mode,
    configurationReportedReady: blockedBy.length === 0,
    executionSupported: false,
    resourcesCreated: 0,
    readyForProduction: false,
    blockedBy,
    database: {
      name: names.database, provisioning: "official_railway_postgres_template", major: 18,
      plannedVolumeSizeMB: 5000, publicTcp: false, backupSchedules: ["DAILY", "WEEKLY", "MONTHLY"],
    },
    application: {
      name: names.application,
      source: { repo: "marcesvetliza-ui/maran-pms", revision: PMS_REVISION },
      rootDirectory: "/", dockerfilePath: "Dockerfile.xenia-pms",
      preDeployCommand: ["npm run xenia:pms:setup:production"],
      startCommand: "node dist/index.cjs", healthcheckPath: "/healthz", port: 5000,
      variables,
      privateBindings: { DATABASE_URL: "$" + "{{" + names.database + ".DATABASE_URL}}" },
      requiredSecrets: [
        { name: "SESSION_SECRET", policy: "generate_once_for_this_installation", minimumBytes: 32 },
        { name: "XENIA_PMS_CLIENT_SECRET", policy: "existing_connection_for_this_property_only" },
      ],
    },
    dns: {
      hostname: new URL(origin).hostname,
      provider: "Donweb",
      fullRecordNamesRequired: true,
      cname: { name: new URL(origin).hostname, value: null, valueSource: "actual_railway_domain_response" },
      verificationTxt: { name: "_railway-verify." + new URL(origin).hostname, value: null, onlyIfRailwayRequestsIt: true },
      automationReportedAvailable: input.reportedAccess.dnsAutomation,
      overwriteExistingRecords: false,
    },
    tasks,
    acceptanceRequired: [
      "matching_property_database_runtime_and_pinned_revision",
      "customer_sso_and_scoped_roles",
      "recent_backup_recovery_and_key_custody",
      "contracted_features_and_integrations",
    ],
  };
  // This is a deterministic review fingerprint, not an authorization token.
  return { ...plan, digest: createHash("sha256").update(JSON.stringify(plan)).digest("hex") };
}
