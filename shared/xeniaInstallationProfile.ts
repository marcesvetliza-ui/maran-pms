import { z } from "zod";
import { XENIA_MODULE_IDS, XENIA_MODULE_LABELS } from "./xeniaModules";

const name = z.string().trim().min(2).max(100).refine(value => !/[\r\n\0]/.test(value));
const identity = z.string().uuid().nullable();
const origin = z.string().max(250).refine(value => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
  } catch { return false; }
}, "Usá un origen HTTPS sin rutas ni credenciales.").transform(value => new URL(value).origin).nullable();
const timeZone = z.string().trim().min(1).max(80).refine(value => {
  try { new Intl.DateTimeFormat("es", { timeZone: value }); return true; } catch { return false; }
}, "Elegí una zona horaria reconocida.");

/** Planning data only. Identity fields never establish authority or a binding. */
export const installationProfileSchema = z.object({
  schemaVersion: z.literal(1),
  status: z.literal("draft"),
  profileName: name,
  organization: z.object({ id: identity, name: name.nullable() }).strict(),
  property: z.object({
    id: identity, name: name.nullable(),
    slug: z.string().max(60).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).nullable(),
  }).strict(),
  installation: z.object({
    clientId: identity, controlOrigin: origin, pmsOrigin: origin,
    productRevision: z.string().regex(/^[a-f0-9]{40}$/).nullable(),
  }).strict(),
  requestedModules: z.array(z.enum(XENIA_MODULE_IDS)).max(XENIA_MODULE_IDS.length)
    .refine(values => new Set(values).size === values.length, "No repitas módulos."),
  regional: z.object({
    countryCode: z.string().regex(/^[A-Z]{2}$/),
    currencyCode: z.string().regex(/^[A-Z]{3}$/), timeZone,
  }).strict(),
  operations: z.object({ staysAndCash: z.boolean() }).strict(),
  integrations: z.object({
    fiscal: z.enum(["none", "arca"]), channels: z.enum(["none", "channex"]),
    email: z.enum(["none", "smtp", "resend"]), assistant: z.enum(["none", "requested"]),
  }).strict(),
}).strict().superRefine((profile, context) => {
  if ((profile.requestedModules.length || profile.operations.staysAndCash) && !profile.requestedModules.includes("lodging"))
    context.addIssue({ code: "custom", path: ["requestedModules"], message: "El PMS independiente requiere Alojamiento." });
  if (profile.installation.controlOrigin && profile.installation.pmsOrigin === profile.installation.controlOrigin)
    context.addIssue({ code: "custom", path: ["installation", "pmsOrigin"], message: "El panel y el PMS requieren orígenes distintos." });
  if (profile.integrations.fiscal === "arca" && profile.regional.countryCode !== "AR")
    context.addIssue({ code: "custom", path: ["integrations", "fiscal"], message: "El perfil de ARCA requiere país AR." });
});
export type InstallationProfile = z.infer<typeof installationProfileSchema>;

export function createBaseInstallationProfile(controlOrigin: string | null = null): InstallationProfile {
  return installationProfileSchema.parse({
    schemaVersion: 1, status: "draft", profileName: "Base configurable de Xenia",
    organization: { id: null, name: null }, property: { id: null, name: null, slug: null },
    installation: { clientId: null, controlOrigin, pmsOrigin: null, productRevision: null },
    requestedModules: [],
    regional: { countryCode: "AR", currencyCode: "ARS", timeZone: "America/Argentina/Buenos_Aires" },
    operations: { staysAndCash: false },
    integrations: { fiscal: "none", channels: "none", email: "none", assistant: "none" },
  });
}

/** Reviewable preparation, never a deployment authorization or proof of readiness. */
export function reviewInstallationProfile(input: unknown) {
  const profile = installationProfileSchema.parse(input);
  const missing: string[] = [];
  if (!profile.organization.id || !profile.organization.name) missing.push("Asignar el cliente comercial desde Xenia.");
  if (!profile.property.id || !profile.property.name || !profile.property.slug) missing.push("Asignar el establecimiento y su identificador desde Xenia.");
  if (!profile.installation.clientId) missing.push("Vincular la identidad de instalación emitida por el panel.");
  if (!profile.installation.controlOrigin || !profile.installation.pmsOrigin) missing.push("Definir los orígenes exclusivos del panel y del PMS.");
  if (!profile.installation.productRevision) missing.push("Seleccionar la revisión de producto para esta instalación.");
  if (!profile.requestedModules.length) missing.push("Seleccionar los módulos previstos; el PMS requiere Alojamiento.");
  const productionRequirements = [
    "Completar y validar el perfil operativo comercial; la preparación comercial permite configurar habitaciones, tarifas, Caja de recepción y conceptos sin operar estadías ni Caja.",
    "Verificar la identidad y los permisos contra el panel; este borrador no los comprueba.",
    "Aprobar la versión, sus migraciones y el procedimiento de actualización y reversión.",
    "Resolver la continuidad ante una caída del panel central.",
    "Completar la restauración del PMS, la base, los archivos y la configuración recuperable.",
    "Validar accesos, soporte y monitoreo para el cliente y sus establecimientos.",
  ];
  if (profile.regional.countryCode !== "AR" || profile.regional.currencyCode !== "ARS")
    productionRequirements.push("Validar los circuitos monetarios y fiscales de la región prevista; la referencia QA comprobada utiliza AR/ARS.");
  if (profile.integrations.fiscal !== "none") productionRequirements.push("Preparar fiscalidad, credenciales privadas y validación del emisor del hotel.");
  if (profile.integrations.channels !== "none") productionRequirements.push("Preparar el canal y su correspondencia de habitaciones, tarifas e identidad del hotel.");
  if (profile.integrations.email !== "none") productionRequirements.push("Preparar y verificar el servicio de correo propio de la instalación.");
  if (profile.integrations.assistant !== "none") productionRequirements.push("Validar calidad, permisos, casos, archivos y presupuesto del asistente por cliente y hotel.");
  return {
    profile,
    status: missing.length ? "configuration_incomplete" as const : "configuration_defined_execution_blocked" as const,
    readyForProduction: false as const,
    configurationMissing: missing,
    productionRequirements,
    moduleReview: profile.requestedModules.map(id => ({ id, label: XENIA_MODULE_LABELS[id],
      qaScope: id === "lodging" ? profile.operations.staysAndCash ? "Alojamiento y circuito acotado de estadía y Caja QA." : "Alojamiento QA." : "Fuera del alcance operativo QA de esta línea.",
      productionStatus: "Requiere validación del perfil productivo.",
    })),
  };
}
