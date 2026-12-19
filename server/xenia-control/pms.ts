import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import type pg from "pg";
import { exactXeniaOrigin } from "../xenia-pms/config";
import type {
  XeniaPmsIdentity,
  XeniaPmsRole,
  XeniaPmsMode,
} from "../../shared/xeniaPms";
import { ControlStore, ControlError, type Principal } from "./store";
import {isOperationalPropertyRole,XENIA_OPERATIONAL_PROPERTY_ROLES} from '../../shared/xeniaPropertyRoles';

export const opaqueHash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const pkceChallenge = (value: string) =>
  createHash("sha256").update(value).digest("base64url");
const opaque = () => randomBytes(32).toString("base64url");
type Connection = pg.Pool | pg.PoolClient;
type Installation = {
  clientId: string;
  propertyId: string;
  origin: string;
  enabled: boolean;
  mode: XeniaPmsMode;
};

export class PmsBroker {
  constructor(readonly store: ControlStore) {}

  async links(principal: Principal) {
    const properties = await this.store.properties(principal);
    if (!properties.length) return [];
    return (
      await this.store.central.query(
        `SELECT i.client_id AS "clientId",i.property_id AS "propertyId",i.origin,i.enabled,i.template,i.mode FROM xenia_control.pms_installations i
       WHERE i.property_id=ANY($1::uuid[]) AND i.enabled=true AND (i.mode<>'commercial_setup' OR $2::boolean OR EXISTS(
         SELECT 1 FROM xenia_control.organization_administrators a JOIN xenia_control.properties p ON p.organization_id=a.organization_id
         WHERE a.principal_id=$3 AND p.id=i.property_id))`,
        [
          properties
            .filter(
              (p) =>
                p.status === "active" ||
                (principal.platformAdmin && p.storageKind === "pms"),
            )
            .map((p) => p.id),
          principal.platformAdmin,
          principal.id,
        ],
      )
    ).rows as Installation[];
  }

  async configure(
    principal: Principal,
    propertyId: string,
    requestedOrigin: string,
    requestedTemplate?: "aurora" | "brisa" | "custom",
    mode: XeniaPmsMode = "qa",
  ) {
    this.store.requireAdmin(principal);
    const property = await this.store.catalogProperty(principal, propertyId);
    if (property.storageKind === "demo")
      await this.store.authorize(principal, propertyId);
    // Existing clients may omit the template for the original demonstration slugs.
    // A property's identity or display name must not decide whether it can connect.
    const template =
      requestedTemplate ??
      (property.storageKind === "pms"
        ? "custom"
        : property.slug === "aurora-demo"
          ? "aurora"
          : property.slug === "brisa-demo"
            ? "brisa"
            : undefined);
    if (template !== "aurora" && template !== "brisa" && template !== "custom")
      throw new ControlError(
        400,
        "Elegí la plantilla de demostración o el PMS independiente.",
      );
    if ((property.storageKind === "pms") !== (template === "custom"))
      throw new ControlError(
        409,
        "El tipo de conexión debe coincidir con el alta del establecimiento.",
      );
    if (
      !["qa", "commercial_setup", "commercial_validation"].includes(mode) ||
      (mode !== "qa" && template !== "custom")
    )
      throw new ControlError(
        400,
        "La preparación comercial requiere un PMS independiente.",
      );
    if (!property.modules.includes("lodging"))
      throw new ControlError(
        409,
        "Habilitá Alojamiento para conectar este PMS.",
      );
    let origin: string;
    try {
      origin = exactXeniaOrigin(requestedOrigin, this.store.config.production);
    } catch {
      throw new ControlError(
        400,
        "El PMS requiere su origen HTTPS exacto, sin rutas ni credenciales.",
      );
    }
    if (origin === this.store.config.origin)
      throw new ControlError(
        400,
        "El panel y el PMS deben tener orígenes distintos.",
      );
    if (
      this.store.config.production &&
      !(mode === "commercial_setup"
        ? /^https:\/\/(?!app\.|www\.|demo\.|qa\.|avisos\.|mail\.|api\.|smtp\.|ftp\.|send\.|rsend\.)[a-z0-9][a-z0-9-]{0,58}\.xeniapms\.com$/.test(
            origin,
          )
        : template === "custom"
          ? /^https:\/\/(?!aurora\.|brisa\.)[a-z0-9][a-z0-9-]{0,58}\.qa\.xeniapms\.com$/.test(
              origin,
            )
          : origin === `https://${template}.qa.xeniapms.com`)
    )
      throw new ControlError(
        400,
        mode === "commercial_setup"
          ? "Usá un subdominio exclusivo del establecimiento en xeniapms.com; los dominios del panel, correo y demos están reservados."
          : template === "custom"
            ? "Usá un subdominio exclusivo de pruebas en qa.xeniapms.com."
            : `Esta plantilla de pruebas usa https://${template}.qa.xeniapms.com.`,
      );
    const secret = opaque();
    const connection = await this.store.central.connect();
    try {
      await connection.query("BEGIN");
      await connection.query("SELECT pg_advisory_xact_lock(87934240)");
      const current = (
        await connection.query(
          "SELECT mode FROM xenia_control.pms_installations WHERE property_id=$1 FOR UPDATE",
          [propertyId],
        )
      ).rows[0];
      if (current && current.mode !== mode)
        throw new ControlError(
          409,
          "El modo de una instalación existente no se cambia con una nueva ficha. Prepará otra instalación; no se convierte una base QA.",
        );
      const existingOrigin = await connection.query(
        "SELECT 1 FROM xenia_control.pms_installations WHERE origin=$1 AND property_id<>$2",
        [origin, propertyId],
      );
      if (existingOrigin.rows.length)
        throw new ControlError(
          409,
          "Ese origen ya pertenece al PMS de otro establecimiento.",
        );
      const result = await connection.query(
        `INSERT INTO xenia_control.pms_installations(client_id,property_id,origin,secret_hash,enabled,template,mode)
         VALUES($1,$2,$3,$4,true,$5,$6) ON CONFLICT(property_id) DO UPDATE SET origin=EXCLUDED.origin,secret_hash=EXCLUDED.secret_hash,enabled=true,template=EXCLUDED.template,verified_revision=NULL,operational_roles='{}'
         RETURNING client_id AS "clientId",property_id AS "propertyId",origin`,
        [randomUUID(), propertyId, origin, opaqueHash(secret), template, mode],
      );
      const installation = result.rows[0];
      if (property.storageKind === "pms")
        await connection.query(
          "UPDATE xenia_control.properties SET status='provisioning' WHERE id=$1",
          [propertyId],
        );
      await connection.query(
        "DELETE FROM xenia_control.pms_leases WHERE client_id=$1",
        [installation.clientId],
      );
      await connection.query(
        "DELETE FROM xenia_control.pms_grants WHERE client_id=$1",
        [installation.clientId],
      );
      await connection.query(
        "INSERT INTO xenia_control.audit(actor_id,action,property_id) VALUES($1,'pms_configured',$2)",
        [principal.id, propertyId],
      );
      await connection.query("COMMIT");
      return {
        ...installation,
        clientSecret: secret,
        propertyName: property.name,
        template,
        mode,
      };
    } catch (error) {
      await connection.query("ROLLBACK");
      throw error;
    } finally {
      connection.release();
    }
  }

  async identity(
    connection: Connection,
    principalId: string,
    clientId: string,
    version?: number,
  ): Promise<XeniaPmsIdentity & { sessionVersion: number }> {
    const row = (
      await connection.query(
        `SELECT u.id AS "principalId",u.username,u.name,u.platform_admin AS "platformAdmin",u.session_version AS "sessionVersion",
        p.id AS "propertyId",p.name AS "propertyName",i.client_id AS "clientId",i.operational_roles AS "operationalRoles",CASE WHEN a.principal_id IS NOT NULL THEN 'customer_admin' ELSE m.role END AS role
       FROM xenia_control.pms_installations i JOIN xenia_control.properties p ON p.id=i.property_id
       JOIN xenia_control.principals u ON u.id=$1
       LEFT JOIN xenia_control.memberships m ON m.principal_id=u.id AND m.property_id=p.id
       LEFT JOIN xenia_control.organization_administrators a ON a.organization_id=p.organization_id AND a.principal_id=u.id
       WHERE i.client_id=$2 AND i.enabled=true AND p.status='active' AND u.active=true AND 'lodging'=ANY(p.modules)
       AND (i.mode<>'commercial_setup' OR u.platform_admin OR a.principal_id IS NOT NULL)`,
        [principalId, clientId],
      )
    ).rows[0];
    if (
      !row ||
      (!row.platformAdmin && !row.role) ||
      (!row.platformAdmin && isOperationalPropertyRole(row.role) && !row.operationalRoles.includes(row.role)) ||
      (version !== undefined && row.sessionVersion !== version)
    )
      throw new ControlError(
        401,
        "Este acceso al PMS ya no está disponible. Ingresá desde Xenia.",
      );
    const { platformAdmin, operationalRoles, ...identity } = row;
    return {
      ...identity,
      role: (platformAdmin ? "owner" : row.role) as XeniaPmsRole,
    };
  }

  async authenticate(clientId: string, secret: string) {
    const result = await this.store.central.query(
      'SELECT client_id AS "clientId",property_id AS "propertyId",origin,enabled,secret_hash,mode,verified_revision,active_runtime_id FROM xenia_control.pms_installations WHERE client_id=$1',
      [clientId],
    );
    const row = result.rows[0];
    const expected = /^[a-f0-9]{64}$/.test(row?.secret_hash ?? "")
      ? row.secret_hash
      : "0".repeat(64);
    if (
      !timingSafeEqual(
        Buffer.from(opaqueHash(secret), "hex"),
        Buffer.from(expected, "hex"),
      ) ||
      !row?.enabled
    )
      throw new ControlError(
        401,
        "La instalación del PMS no pudo autenticarse.",
      );
    return {
      clientId: row.clientId,
      propertyId: row.propertyId,
      origin: row.origin,
      enabled: row.enabled,
      credentialVersion: row.secret_hash as string,
      mode: row.mode as XeniaPmsMode,
      verifiedRevision: row.verified_revision as string | null,
      activeRuntimeId: row.active_runtime_id as string | null,
    };
  }

  async ready(
    clientId: string,
    credentialVersion: string,
    input: {
      databaseId: string;
      propertyId: string;
      revision: string;
      template: "custom";
      mode: XeniaPmsMode;
      operationsEnabled: boolean;
      runtimeId?: string;
      recoveryPointId?: string;
      archiveDigest?: string;
      operationalRoles?:string[];
    },
  ) {
    const connection = await this.store.central.connect();
    try {
      await connection.query("BEGIN");
      const row = (
        await connection.query(
          `SELECT i.property_id,i.template,i.secret_hash,i.verified_revision,i.database_binding_id,i.mode,i.active_runtime_id,p.organization_id,p.storage_kind
        FROM xenia_control.pms_installations i JOIN xenia_control.properties p ON p.id=i.property_id
        WHERE i.client_id=$1 AND i.enabled FOR UPDATE OF i,p`,
          [clientId],
        )
      ).rows[0];
      if (
        !row ||
        row.secret_hash !== credentialVersion ||
        row.property_id !== input.propertyId ||
        row.template !== "custom" ||
        row.storage_kind !== "pms" ||
        row.mode !== input.mode ||
        (input.mode === "commercial_setup" && input.operationsEnabled) ||
        (input.mode === "commercial_validation" && !input.operationsEnabled) ||
        (input.operationalRoles?.some(role=>!isOperationalPropertyRole(role))) ||
        ((input.operationalRoles?.length??0)>0 && (input.mode!=='commercial_validation'||!input.operationsEnabled)) ||
        (row.database_binding_id &&
          row.database_binding_id !== input.databaseId)
      )
        throw new ControlError(
          403,
          "La confirmación no corresponde a esta instalación.",
        );
      if (input.recoveryPointId) {
        const point = (
          await connection.query(
            "SELECT * FROM xenia_control.pms_recovery_points WHERE point_id=$1 FOR UPDATE",
            [input.recoveryPointId],
          )
        ).rows[0];
        const replay =
          point?.restored_runtime_id === input.runtimeId &&
          row.active_runtime_id === input.runtimeId;
        if (
          !point ||
          !input.runtimeId ||
          input.runtimeId === point.source_runtime_id ||
          point.client_id !== clientId ||
          point.database_id !== input.databaseId ||
          point.archive_digest !== input.archiveDigest ||
          point.revision !== input.revision ||
          point.source_credential === credentialVersion ||
          point.cancelled_at ||
          (!replay &&
            (point.restored_runtime_id ||
              row.active_runtime_id !== point.source_runtime_id))
        )
          throw new ControlError(
            403,
            "El punto de recuperación, su revisión o el nuevo acceso no corresponde a esta instalación.",
          );
        if (!replay) {
          await connection.query(
            "UPDATE xenia_control.pms_recovery_points SET restored_runtime_id=$2,activated_at=now() WHERE point_id=$1",
            [input.recoveryPointId, input.runtimeId],
          );
          await connection.query(
            "DELETE FROM xenia_control.pms_leases WHERE client_id=$1",
            [clientId],
          );
          await connection.query(
            "DELETE FROM xenia_control.pms_grants WHERE client_id=$1",
            [clientId],
          );
          await connection.query(
            `INSERT INTO xenia_control.audit(organization_id,property_id,action,details)
            VALUES($1,$2,'pms_recovery_activated',$3)`,
            [
              row.organization_id,
              row.property_id,
              JSON.stringify({
                pointId: input.recoveryPointId,
                runtimeId: input.runtimeId,
                databaseId: input.databaseId,
                revision: input.revision,
              }),
            ],
          );
        }
      } else if (
        input.archiveDigest ||
        (row.active_runtime_id && row.active_runtime_id !== input.runtimeId)
      ) {
        throw new ControlError(
          403,
          "La instancia cambió; se requiere un traspaso de recuperación registrado.",
        );
      }
      await connection.query(
        "UPDATE xenia_control.pms_installations SET verified_revision=$2,database_binding_id=$3,active_runtime_id=COALESCE($4,active_runtime_id),operational_roles=$5 WHERE client_id=$1",
        [clientId, input.revision, input.databaseId, input.runtimeId ?? null,input.operationalRoles??[]],
      );
      for(const table of ['pms_leases','pms_grants'])await connection.query(`DELETE FROM xenia_control.${table} WHERE client_id=$1 AND role=ANY($2::text[]) AND NOT(role=ANY($3::text[]))`,[clientId,XENIA_OPERATIONAL_PROPERTY_ROLES,input.operationalRoles??[]]);
      await connection.query(
        "UPDATE xenia_control.properties SET status='active' WHERE id=$1",
        [input.propertyId],
      );
      if (row.verified_revision !== input.revision)
        await connection.query(
          `INSERT INTO xenia_control.audit(organization_id,property_id,action,details)
          VALUES($1,$2,'pms_preparation_confirmed',$3)`,
          [
            row.organization_id,
            input.propertyId,
            JSON.stringify({
              clientId,
              databaseId: input.databaseId,
              revision: input.revision,
              mode: input.mode,
              operationsEnabled: input.operationsEnabled,
            }),
          ],
        );
      await connection.query("COMMIT");
      return { ok: true };
    } catch (error) {
      await connection.query("ROLLBACK");
      if ((error as { code?: string }).code === "23505")
        throw new ControlError(
          403,
          "La base ya está vinculada a otra instalación del PMS.",
        );
      throw error;
    } finally {
      connection.release();
    }
  }

  /** The frozen source registers its encrypted archive before the owner rotates
   * the private installation ficha. An old archive cannot be silently reused. */
  async recoveryPoint(
    clientId: string,
    credentialVersion: string,
    input: {
      pointId: string;
      databaseId: string;
      sourceRuntimeId: string;
      archiveDigest: string;
      revision: string;
      cancel?: boolean;
    },
  ) {
    const connection = await this.store.central.connect();
    try {
      await connection.query("BEGIN");
      const installation = (
        await connection.query(
          `SELECT i.*,p.organization_id FROM xenia_control.pms_installations i
        JOIN xenia_control.properties p ON p.id=i.property_id WHERE i.client_id=$1 AND i.enabled FOR UPDATE OF i`,
          [clientId],
        )
      ).rows[0];
      if (
        !installation ||
        installation.template !== "custom" ||
        installation.secret_hash !== credentialVersion ||
        installation.database_binding_id !== input.databaseId ||
        installation.active_runtime_id !== input.sourceRuntimeId ||
        installation.verified_revision !== input.revision
      )
        throw new ControlError(
          403,
          "El respaldo no corresponde a la instancia activa del establecimiento.",
        );
      const point = (
        await connection.query(
          "SELECT * FROM xenia_control.pms_recovery_points WHERE point_id=$1 FOR UPDATE",
          [input.pointId],
        )
      ).rows[0];
      if (
        point &&
        (point.client_id !== clientId ||
          point.database_id !== input.databaseId ||
          point.source_runtime_id !== input.sourceRuntimeId ||
          point.archive_digest !== input.archiveDigest ||
          point.revision !== input.revision ||
          point.source_credential !== credentialVersion ||
          point.restored_runtime_id)
      )
        throw new ControlError(
          409,
          "Ese punto de recuperación ya pertenece a otro respaldo o fue utilizado.",
        );
      if (input.cancel) {
        if (point)
          await connection.query(
            "UPDATE xenia_control.pms_recovery_points SET cancelled_at=COALESCE(cancelled_at,now()) WHERE point_id=$1",
            [input.pointId],
          );
        // Record cancellation even when registration never completed. A delayed
        // retry of register must not publish a backup of a source already resumed.
        else
          await connection.query(
            `INSERT INTO xenia_control.pms_recovery_points(point_id,client_id,database_id,source_runtime_id,archive_digest,source_credential,revision,cancelled_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,now())`,
            [
              input.pointId,
              clientId,
              input.databaseId,
              input.sourceRuntimeId,
              input.archiveDigest,
              credentialVersion,
              input.revision,
            ],
          );
      } else {
        if (point?.cancelled_at)
          throw new ControlError(
            409,
            "El respaldo fue cancelado y no puede activarse.",
          );
        if (!point)
          await connection.query(
            `INSERT INTO xenia_control.pms_recovery_points(point_id,client_id,database_id,source_runtime_id,archive_digest,source_credential,revision)
          VALUES($1,$2,$3,$4,$5,$6,$7)`,
            [
              input.pointId,
              clientId,
              input.databaseId,
              input.sourceRuntimeId,
              input.archiveDigest,
              credentialVersion,
              input.revision,
            ],
          );
      }
      if (!point || (input.cancel && !point.cancelled_at))
        await connection.query(
          `INSERT INTO xenia_control.audit(organization_id,property_id,action,details)
        VALUES($1,$2,$3,$4)`,
          [
            installation.organization_id,
            installation.property_id,
            input.cancel ? "pms_recovery_cancelled" : "pms_recovery_registered",
            JSON.stringify({
              pointId: input.pointId,
              databaseId: input.databaseId,
              revision: input.revision,
            }),
          ],
        );
      await connection.query("COMMIT");
      return { ok: true };
    } catch (error) {
      await connection.query("ROLLBACK");
      throw error;
    } finally {
      connection.release();
    }
  }

  async grant(principal: Principal, clientId: string, challenge: string) {
    const identity = await this.identity(
      this.store.central,
      principal.id,
      clientId,
      principal.sessionVersion,
    );
    const installation = (
      await this.store.central.query(
        "SELECT origin FROM xenia_control.pms_installations WHERE client_id=$1 AND enabled=true",
        [clientId],
      )
    ).rows[0];
    if (!installation || !/^[a-zA-Z0-9_-]{43}$/.test(challenge))
      throw new ControlError(400, "Solicitud de acceso al PMS inválida.");
    const code = opaque();
    await this.store.central.query(
      "DELETE FROM xenia_control.pms_grants WHERE expires_at<now()",
    );
    await this.store.central.query(
      "DELETE FROM xenia_control.pms_leases WHERE expires_at<now()",
    );
    await this.store.central.query(
      `INSERT INTO xenia_control.pms_grants(code_hash,client_id,principal_id,principal_version,role,challenge,expires_at)
       VALUES($1,$2,$3,$4,$5,$6,now()+interval '60 seconds')`,
      [
        opaqueHash(code),
        clientId,
        principal.id,
        identity.sessionVersion,
        identity.role,
        challenge,
      ],
    );
    return { code, origin: installation.origin };
  }

  async exchange(clientId: string, code: string, verifier: string) {
    if (
      !/^[a-zA-Z0-9_-]{43}$/.test(code) ||
      !/^[a-zA-Z0-9._~-]{43,128}$/.test(verifier)
    )
      throw new ControlError(401, "El código de acceso no pudo validarse.");
    const connection = await this.store.central.connect();
    try {
      await connection.query("BEGIN");
      const grant = (
        await connection.query(
          "SELECT * FROM xenia_control.pms_grants WHERE code_hash=$1 AND client_id=$2 AND consumed_at IS NULL AND expires_at>now() FOR UPDATE",
          [opaqueHash(code), clientId],
        )
      ).rows[0];
      if (!grant || grant.challenge !== pkceChallenge(verifier))
        throw new ControlError(
          401,
          "El código de acceso venció, ya fue utilizado o no corresponde a esta solicitud.",
        );
      const current = await this.identity(
        connection,
        grant.principal_id,
        clientId,
        grant.principal_version,
      );
      if (current.role !== grant.role)
        throw new ControlError(
          401,
          "Tus permisos cambiaron. Ingresá nuevamente desde Xenia.",
        );
      const leaseToken = opaque();
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      await connection.query(
        "UPDATE xenia_control.pms_grants SET consumed_at=now() WHERE code_hash=$1",
        [opaqueHash(code)],
      );
      await connection.query(
        "INSERT INTO xenia_control.pms_leases(token_hash,client_id,principal_id,principal_version,role,expires_at) VALUES($1,$2,$3,$4,$5,$6)",
        [
          opaqueHash(leaseToken),
          clientId,
          current.principalId,
          current.sessionVersion,
          current.role,
          expiresAt,
        ],
      );
      await connection.query(
        "INSERT INTO xenia_control.audit(actor_id,action,property_id) VALUES($1,'pms_access',$2)",
        [current.principalId, current.propertyId],
      );
      await connection.query("COMMIT");
      const { sessionVersion: _version, ...identity } = current;
      return { identity, leaseToken, expiresAt };
    } catch (error) {
      await connection.query("ROLLBACK");
      throw error;
    } finally {
      connection.release();
    }
  }

  async introspect(clientId: string, token: string) {
    if (!/^[a-zA-Z0-9_-]{43}$/.test(token))
      throw new ControlError(401, "Acceso al PMS inválido.");
    const lease = (
      await this.store.central.query(
        "SELECT * FROM xenia_control.pms_leases WHERE token_hash=$1 AND client_id=$2 AND expires_at>now()",
        [opaqueHash(token), clientId],
      )
    ).rows[0];
    if (!lease)
      throw new ControlError(401, "La sesión del PMS venció o fue revocada.");
    const current = await this.identity(
      this.store.central,
      lease.principal_id,
      clientId,
      lease.principal_version,
    );
    if (current.role !== lease.role)
      throw new ControlError(
        401,
        "Tus permisos cambiaron. Ingresá nuevamente desde Xenia.",
      );
    const { sessionVersion: _version, ...identity } = current;
    return { identity, expiresAt: new Date(lease.expires_at).toISOString() };
  }

  async revoke(clientId: string, token: string) {
    await this.store.central.query(
      "DELETE FROM xenia_control.pms_leases WHERE client_id=$1 AND token_hash=$2",
      [clientId, opaqueHash(token)],
    );
  }
  async logoutPrincipal(principalId: string) {
    await this.store.central.query(
      "DELETE FROM xenia_control.pms_leases WHERE principal_id=$1",
      [principalId],
    );
    await this.store.central.query(
      "DELETE FROM xenia_control.pms_grants WHERE principal_id=$1",
      [principalId],
    );
  }
}
