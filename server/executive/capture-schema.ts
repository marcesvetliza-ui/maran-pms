import type pg from "pg";
import { validateSchema, executiveIdentity, type Context } from "./base";

export const captureTables = ["executive_capture_access", "executive_attempts", "executive_photos"];
const ddl = `
CREATE TABLE public.executive_capture_access(
  principal name PRIMARY KEY, allowed boolean NOT NULL DEFAULT false, origin oid NOT NULL);
CREATE TABLE public.executive_attempts(
  id uuid PRIMARY KEY, dataset uuid NOT NULL, cut date NOT NULL, scheduled timestamptz,
  started timestamptz NOT NULL DEFAULT clock_timestamp(), finished timestamptz,
  principal name NOT NULL, status text NOT NULL CHECK(status IN
   ('running','failed','interrupted','complete','busy','gap','duplicate')),
  reason text, UNIQUE(id,dataset,cut));
CREATE TABLE public.executive_photos(
  dataset uuid NOT NULL, cut date NOT NULL, attempt uuid NOT NULL UNIQUE,
  version integer NOT NULL CHECK(version=1), payload jsonb NOT NULL,
  PRIMARY KEY(dataset,cut,version),
  FOREIGN KEY(attempt,dataset,cut) REFERENCES public.executive_attempts(id,dataset,cut),
  CHECK((payload->>'label'='HISTORIA SINTÉTICA DE LABORATORIO'
    AND jsonb_typeof(payload->'days')='array'
    AND jsonb_array_length(payload->'days') BETWEEN 1 AND 400
    AND jsonb_array_length(payload->'days')=(payload->>'horizon')::integer) IS TRUE));
REVOKE ALL ON public.executive_capture_access, public.executive_attempts, public.executive_photos FROM PUBLIC;

-- The fence takes FOR SHARE on recovery_state. Only these narrow operations
-- run as the preparer. The worker itself never gets UPDATE on recovery metadata.
CREATE FUNCTION public.executive_record(action text, token uuid, ds uuid, day_key date,
  due timestamptz, detail text, photo jsonb) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $body$
BEGIN
  IF session_user <> 'executive_lab_worker' OR inet_server_addr() IS NOT NULL OR NOT EXISTS(
    SELECT FROM public.executive_capture_access a JOIN pg_database d ON a.origin=d.oid
    WHERE a.principal=session_user AND d.datname=current_database()) THEN RAISE EXCEPTION 'worker' USING ERRCODE='42501'; END IF;
  IF action IN ('start','gap','save') THEN
    -- With repeatable read, a concurrent committed revocation produces 40001.
    -- Once locked, revocation serializes after this transaction.
    PERFORM 1 FROM public.executive_control WHERE singleton AND enabled FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'disabled' USING ERRCODE='42501'; END IF;
    PERFORM 1 FROM public.executive_identity WHERE singleton AND dataset=ds AND environment='synthetic' FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'dataset' USING ERRCODE='42501'; END IF;
    PERFORM 1 FROM public.executive_capture_access WHERE principal=session_user AND allowed FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'revoked' USING ERRCODE='42501'; END IF;
  END IF;
  IF action='save' THEN
    PERFORM 1 FROM public.executive_attempts WHERE id=token AND dataset=ds AND cut=day_key
      AND principal=session_user AND status='running' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'attempt'; END IF;
    INSERT INTO public.executive_photos VALUES(ds,day_key,token,1,photo);
  ELSIF action IN ('start','gap') THEN
    INSERT INTO public.executive_attempts(id,dataset,cut,scheduled,principal,status,finished,reason)
      VALUES(token,ds,day_key,due,session_user,CASE WHEN action='gap' THEN 'gap' ELSE 'running' END,
        CASE WHEN action='gap' THEN clock_timestamp() END,detail);
  ELSIF action IN ('complete','failed','duplicate','busy','interrupted') THEN
    UPDATE public.executive_attempts a SET
      status=CASE WHEN EXISTS(SELECT FROM public.executive_photos WHERE attempt=a.id)
        THEN 'complete' WHEN action='complete' THEN 'interrupted' ELSE action END,
      finished=clock_timestamp(), reason=detail
      WHERE id=token AND dataset=ds AND cut=day_key AND principal=session_user AND status='running';
  ELSE RAISE EXCEPTION 'action'; END IF;
END $body$;
REVOKE ALL ON FUNCTION public.executive_record FROM PUBLIC;
`;

export async function verifyCapture(db: pg.PoolClient, xenia: boolean) {
  await validateSchema(db,xenia,{
    executive_attempts: "13e786421e1c0956e495e405b441214037c3037a24d8b7e7ac3662c872362960",
    executive_capture_access: "693743ee19b4f27d6d73101e3e819a954a152b88ec60c356af22bf658c61655c",
    executive_photos: "ced23d68b2256384e5f3d2e3d1dae80ecfb378e0c9ff6bb81f93bd00dc00646e",
  });
  const {rows} = await db.query(`SELECT prosrc,prosecdef,proconfig FROM pg_proc
    WHERE pronamespace='public'::regnamespace AND proname='executive_record'`);
  if (rows.length!==1 || !rows[0].prosecdef || rows[0].prosrc!==ddl.split("$body$")[1] ||
      rows[0].proconfig?.join("")!=="search_path=pg_catalog, pg_temp") throw Error("capture function");
}

// Check the fixture URL before obtaining any connection.
export function requireFixture(value:string|undefined, worker=false) {
  const url=new URL(value??"");
  if(process.env.NODE_ENV!=="test" || url.protocol!=="postgresql:" || url.password || url.port ||
    url.hostname!=="localhost" || url.searchParams.size!==2 ||
    !/^\/xenia_(hotel_[abc]|control)$/.test(url.pathname) ||
    !/^\/tmp\/xenia-multihotel-[A-Za-z0-9]+\/socket$/.test(url.searchParams.get("host")??"") ||
    url.searchParams.get("port")!=="55487" ||
    (worker && (url.username!=="executive_lab_worker" || url.pathname==="/xenia_control"))) throw Error("lab only");
}

// Explicit only. The role must already exist in the disposable fixture.
export async function prepareCapture(pool: pg.Pool, context: Context) {
  requireFixture(pool.options.connectionString);
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("SET LOCAL search_path=pg_catalog,public");
    await db.query("SELECT pg_advisory_xact_lock(87934230)");
    const {id} = await executiveIdentity(db,context);
    const exists = await db.query("SELECT FROM pg_class WHERE relnamespace='public'::regnamespace AND relname=ANY($1)",[captureTables]);
    if (!exists.rowCount) {
      await db.query(ddl);
      for (const table of captureTables) {
        if (id.kind==="xenia") await db.query(`CREATE TRIGGER xenia_write_fence BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON public.${table}
          FOR EACH STATEMENT EXECUTE FUNCTION xenia_pms.require_writable()`);
      }
      await db.query(`GRANT SELECT ON public.executive_control,public.executive_identity,public.executive_permissions,
        public.executive_photos,public.executive_attempts,public.executive_capture_access TO executive_lab_worker;
        GRANT EXECUTE ON FUNCTION public.executive_record TO executive_lab_worker`);
    }
    await verifyCapture(db,id.kind==="xenia");
    await db.query("COMMIT");
  } catch (e) { await db.query("ROLLBACK"); throw e; }
  finally { db.release(); }
}
