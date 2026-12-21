import type { XeniaPmsMode } from '../../shared/xeniaPms';
export type XeniaPmsConfig = {
  mode?: XeniaPmsMode;
  databaseUrl: string;
  sessionSecret: string;
  origin: string;
  controlOrigin: string;
  propertyId: string;
  clientId: string;
  clientSecret: string;
  template: "aurora" | "brisa" | "custom";
  propertyName: string;
  production: boolean;
  operationsEnabled: boolean;
  commercialModulesEnabled?: boolean;
  commercialReportsEnabled?: boolean;
  commercialFollowupEnabled?: boolean;
  dailyReportEnabled?: boolean;
  housekeepingEnabled?: boolean;
  maintenanceEnabled?: boolean;
  operationalProfilesEnabled?:boolean;
  assistantEnabled?:boolean;
};
export const pmsInstallationMode = (config: XeniaPmsConfig): XeniaPmsMode => config.mode ?? 'qa';

const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function isUuid(value: string): boolean {
  return uuid.test(value);
}

export function exactXeniaOrigin(value: string, production: boolean): string {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        !production &&
        ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
      ))
  )
    throw new Error("Origen inválido.");
  return url.origin;
}

export function readXeniaPmsConfig(
  env: NodeJS.ProcessEnv = process.env,
): XeniaPmsConfig | undefined {
  if (env.XENIA_PMS_MODE === undefined) return undefined;
  if (!['qa','commercial_setup','commercial_validation'].includes(env.XENIA_PMS_MODE))
    throw new Error("XENIA_PMS_MODE: admite qa, commercial_setup o commercial_validation; la operación productiva todavía no está habilitada.");
  const mode = env.XENIA_PMS_MODE;
  const invalid: string[] = [];
  if (env.XENIA_PMS_COMMERCIAL_MODULES_ENABLED !== undefined &&
      !['true','false'].includes(env.XENIA_PMS_COMMERCIAL_MODULES_ENABLED))
    invalid.push('XENIA_PMS_COMMERCIAL_MODULES_ENABLED: requiere true o false.');
  const commercialModulesEnabled = env.XENIA_PMS_COMMERCIAL_MODULES_ENABLED === 'true';
  if (env.XENIA_PMS_COMMERCIAL_REPORTS_ENABLED !== undefined && !['true','false'].includes(env.XENIA_PMS_COMMERCIAL_REPORTS_ENABLED))
    invalid.push('XENIA_PMS_COMMERCIAL_REPORTS_ENABLED: requiere true o false.');
  const commercialReportsEnabled = env.XENIA_PMS_COMMERCIAL_REPORTS_ENABLED === 'true';
  if (env.XENIA_PMS_COMMERCIAL_FOLLOWUP_ENABLED !== undefined && !['true','false'].includes(env.XENIA_PMS_COMMERCIAL_FOLLOWUP_ENABLED))
    invalid.push('XENIA_PMS_COMMERCIAL_FOLLOWUP_ENABLED: requiere true o false.');
  const commercialFollowupEnabled = env.XENIA_PMS_COMMERCIAL_FOLLOWUP_ENABLED === 'true';
  if (commercialFollowupEnabled && (mode !== 'commercial_validation' || env.XENIA_PMS_TEMPLATE !== 'custom' || env.XENIA_PMS_OPERATIONS_ENABLED !== 'true' || !commercialModulesEnabled))
    invalid.push('El seguimiento comercial requiere una propiedad custom de validación con operaciones y módulos comerciales preparados.');
  if (commercialReportsEnabled && (mode !== 'commercial_validation' || env.XENIA_PMS_TEMPLATE !== 'custom' || env.XENIA_PMS_OPERATIONS_ENABLED !== 'true' || !commercialModulesEnabled))
    invalid.push('Los informes comerciales requieren una propiedad custom de validación con operaciones y módulos comerciales preparados.');
  if (commercialModulesEnabled && (mode !== 'commercial_validation' || env.XENIA_PMS_TEMPLATE !== 'custom' || env.XENIA_PMS_OPERATIONS_ENABLED !== 'true'))
    invalid.push('Los módulos comerciales requieren una instalación custom de validación con operaciones habilitadas.');
  if (env.XENIA_PMS_OPERATIONS_ENABLED !== undefined &&
      !["true", "false"].includes(env.XENIA_PMS_OPERATIONS_ENABLED))
    invalid.push("XENIA_PMS_OPERATIONS_ENABLED: requiere true o false.");
  if (env.XENIA_PMS_DAILY_REPORT_ENABLED !== undefined && !['true','false'].includes(env.XENIA_PMS_DAILY_REPORT_ENABLED))
    invalid.push('XENIA_PMS_DAILY_REPORT_ENABLED: requiere true o false.');
  const dailyReportEnabled = env.XENIA_PMS_DAILY_REPORT_ENABLED === 'true';
  if(env.XENIA_PMS_OPERATIONAL_PROFILES_ENABLED!==undefined&&!['true','false'].includes(env.XENIA_PMS_OPERATIONAL_PROFILES_ENABLED))invalid.push('XENIA_PMS_OPERATIONAL_PROFILES_ENABLED: requiere true o false.');
  const operationalProfilesEnabled=env.XENIA_PMS_OPERATIONAL_PROFILES_ENABLED==='true';
  if(operationalProfilesEnabled&&(mode!=='commercial_validation'||env.XENIA_PMS_TEMPLATE!=='custom'||env.XENIA_PMS_OPERATIONS_ENABLED!=='true'))invalid.push('Los perfiles operativos requieren una propiedad custom de validación con operaciones habilitadas.');
  if (dailyReportEnabled && (mode !== 'commercial_validation' || env.XENIA_PMS_TEMPLATE !== 'custom' || env.XENIA_PMS_OPERATIONS_ENABLED !== 'true'))
    invalid.push('La planilla diaria requiere una instalación custom de validación con operaciones habilitadas.');
  const moduleFlags=['XENIA_PMS_HOUSEKEEPING_ENABLED','XENIA_PMS_MAINTENANCE_ENABLED'] as const;
  for(const key of moduleFlags)if(env[key]!==undefined&&!['true','false'].includes(env[key]!))invalid.push(key+': requiere true o false.');
  const housekeepingEnabled=env.XENIA_PMS_HOUSEKEEPING_ENABLED==='true',maintenanceEnabled=env.XENIA_PMS_MAINTENANCE_ENABLED==='true';
  if((housekeepingEnabled||maintenanceEnabled)&&(mode!=='commercial_validation'||env.XENIA_PMS_TEMPLATE!=='custom'||env.XENIA_PMS_OPERATIONS_ENABLED!=='true'))invalid.push('Los módulos operativos requieren una propiedad custom de validación con operaciones habilitadas.');
  if(housekeepingEnabled&&!dailyReportEnabled)invalid.push('Housekeeping requiere la planilla diaria preparada para esta propiedad.');
  if(env.XENIA_PMS_ASSISTANT_ENABLED!==undefined&&!['true','false'].includes(env.XENIA_PMS_ASSISTANT_ENABLED))invalid.push('XENIA_PMS_ASSISTANT_ENABLED: requiere true o false.');
  const assistantEnabled=env.XENIA_PMS_ASSISTANT_ENABLED==='true';
  if(assistantEnabled&&(mode!=='commercial_validation'||env.XENIA_PMS_TEMPLATE!=='custom'||env.XENIA_PMS_OPERATIONS_ENABLED!=='true'))invalid.push('El asistente requiere un ensayo custom de validación.');
  const databaseUrl = env.DATABASE_URL ?? "";
  try {
    const parsed = new URL(databaseUrl);
    if (
      !["postgres:", "postgresql:"].includes(parsed.protocol) ||
      !parsed.pathname.slice(1) ||
      databaseUrl.includes("${{")
    )
      throw new Error();
  } catch {
    invalid.push(
      "DATABASE_URL: requiere una conexión PostgreSQL resuelta de la instalación de pruebas.",
    );
  }
  const sessionSecret = env.SESSION_SECRET ?? "";
  const clientSecret = env.XENIA_PMS_CLIENT_SECRET ?? "";
  if (sessionSecret.trim().length < 32 || sessionSecret.includes("${{"))
    invalid.push(
      "SESSION_SECRET: requiere un secreto resuelto de 32 caracteres o más.",
    );
  if (!/^[a-zA-Z0-9_-]{43,128}$/.test(clientSecret))
    invalid.push(
      "XENIA_PMS_CLIENT_SECRET: copiá el secreto de la ficha del panel.",
    );
  if (sessionSecret && sessionSecret === clientSecret)
    invalid.push(
      "SESSION_SECRET y XENIA_PMS_CLIENT_SECRET deben ser distintos.",
    );
  const propertyId = env.XENIA_PMS_PROPERTY_ID ?? "";
  const clientId = env.XENIA_PMS_CLIENT_ID ?? "";
  if (!uuid.test(propertyId))
    invalid.push(
      "XENIA_PMS_PROPERTY_ID: requiere el identificador del establecimiento.",
    );
  if (!uuid.test(clientId))
    invalid.push(
      "XENIA_PMS_CLIENT_ID: requiere el identificador de instalación.",
    );
  const template = env.XENIA_PMS_TEMPLATE;
  if (mode !== 'qa' && template !== 'custom')
    invalid.push('La preparación comercial requiere una instalación independiente custom.');
  if (mode === 'commercial_setup' && env.XENIA_PMS_OPERATIONS_ENABLED === 'true')
    invalid.push('La preparación comercial sólo permite configurar habitaciones y tarifas; las operaciones requieren otra entrega validada.');
  if (mode === 'commercial_validation' && env.XENIA_PMS_OPERATIONS_ENABLED !== 'true')
    invalid.push('La validación comercial requiere el circuito de pruebas habilitado por su ficha propia.');
  if (template !== "aurora" && template !== "brisa" && template !== "custom")
    invalid.push("XENIA_PMS_TEMPLATE: elegí aurora, brisa o custom.");
  const propertyName = env.XENIA_PMS_PROPERTY_NAME?.trim();
  if (template === "custom" && (!propertyName || propertyName.length < 2 || propertyName.length > 100 || /[\r\n\0]/.test(propertyName)))
    invalid.push("XENIA_PMS_PROPERTY_NAME: el alta independiente requiere el nombre del hotel.");
  const production = env.NODE_ENV === "production";
  let origin = "",
    controlOrigin = "";
  for (const key of ["XENIA_PMS_ORIGIN", "XENIA_CONTROL_ORIGIN"] as const) {
    try {
      const parsed = exactXeniaOrigin(env[key] ?? "", production);
      if (key === "XENIA_PMS_ORIGIN") origin = parsed;
      else controlOrigin = parsed;
    } catch {
      invalid.push(key + ": requiere su origen HTTPS exacto.");
    }
  }
  if (origin && origin === controlOrigin)
    invalid.push("El panel y el PMS deben tener orígenes distintos.");
  const localFixtureOrigin=origin && ['127.0.0.1','localhost','[::1]'].includes(new URL(origin).hostname);
  if (mode === 'commercial_validation' && production && !localFixtureOrigin && !/^https:\/\/(?!aurora\.|brisa\.)[a-z0-9][a-z0-9-]{0,58}\.qa\.xeniapms\.com$/.test(origin))
    invalid.push('La validación comercial sólo usa un origen exclusivo de pruebas en qa.xeniapms.com.');
  for (const key of [
    "AFIP_ACCESS_TOKEN",
    "AFIP_CERT",
    "AFIP_KEY",
    "ARCA_CERT",
    "ARCA_KEY",
    "CHANNEX_API_KEY",
    "RESEND_API_KEY",
    "OPENAI_API_KEY",
    "AI_INTEGRATIONS_OPENAI_API_KEY",
    "SENTRY_DSN",
    "STRIPE_SECRET_KEY",
    "MARA_BASE_URL",
    "CHATBOT_WEBHOOK_SECRET",
  ])
    if (env[key]?.trim())
      invalid.push(
        key + ": debe quedar sin configurar en esta instalación de pruebas.",
      );
  if (invalid.length)
    throw new Error(
      "Configuración del PMS de pruebas incompleta. " + invalid.join(" "),
    );
  return {
    mode: mode as XeniaPmsMode,
    databaseUrl,
    sessionSecret,
    origin,
    controlOrigin,
    propertyId: propertyId.toLowerCase(),
    clientId: clientId.toLowerCase(),
    clientSecret,
    template: template as "aurora" | "brisa" | "custom",
    propertyName: template === "custom" ? propertyName! : template === "aurora" ? "Hotel Aurora" : "Apart Brisa",
    production,
    operationsEnabled: env.XENIA_PMS_OPERATIONS_ENABLED === "true",
    commercialModulesEnabled,
    commercialReportsEnabled,
    commercialFollowupEnabled,
    dailyReportEnabled,
    housekeepingEnabled,
    maintenanceEnabled,
    operationalProfilesEnabled,
    assistantEnabled,
  };
}
