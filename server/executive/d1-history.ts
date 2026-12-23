import type { Scope } from "./d1-contract";
import type pg from "pg";

// One database per property. Scope is part of every immutable record even here.
export const ddl=`
CREATE TABLE executive_site(
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 scope jsonb UNIQUE NOT NULL, target oid NOT NULL, enabled boolean NOT NULL DEFAULT false,
 max_attempts int NOT NULL CHECK(max_attempts BETWEEN 1 AND 3),
 max_bytes int NOT NULL CHECK(max_bytes BETWEEN 1 AND 33554432),
 reader name NOT NULL, calculator name NOT NULL);
CREATE TABLE executive_journal(
 scope jsonb NOT NULL REFERENCES executive_site(scope), cut date NOT NULL,
 attempt uuid NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp(),
 event text NOT NULL CHECK(event IN ('start','complete','failed','interrupted')),
 reason text, PRIMARY KEY(scope,cut,attempt,event));
CREATE UNIQUE INDEX one_terminal ON executive_journal(scope,cut,attempt) WHERE event<>'start';
CREATE TABLE executive_inputs(
 scope jsonb NOT NULL REFERENCES executive_site(scope), cut date NOT NULL, attempt uuid UNIQUE NOT NULL,
 payload jsonb NOT NULL, stored timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(scope,cut),
 CHECK((payload->'scope'=scope AND payload->>'cut'=cut::text AND payload->>'contract' IN ('hotel-input/1','hotel-input/2')
 AND payload->>'origin'='observed' AND payload->>'synthetic'='true') IS TRUE));
CREATE TABLE executive_outputs(
 scope jsonb NOT NULL,cut date NOT NULL,algorithm text NOT NULL,revision int NOT NULL CHECK(revision>0),
 reason text NOT NULL, computed timestamptz NOT NULL DEFAULT clock_timestamp(),result jsonb NOT NULL,
 PRIMARY KEY(scope,cut,algorithm,revision), FOREIGN KEY(scope,cut) REFERENCES executive_inputs,
 CHECK((jsonb_array_length(result->'board')=400 AND jsonb_array_length(result->'days')=400) IS TRUE));
CREATE FUNCTION executive_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM public.executive_site s WHERE enabled AND s.scope=NEW.scope
 AND s.target=(SELECT oid FROM pg_database WHERE datname=current_database())
 AND session_user=CASE WHEN TG_TABLE_NAME='executive_outputs' THEN s.calculator ELSE s.reader END FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'fenced' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION executive_guard() FROM PUBLIC;
`+["journal","inputs","outputs"].map(t=>
  "CREATE TRIGGER guard BEFORE INSERT ON executive_"+t+" FOR EACH ROW EXECUTE FUNCTION executive_guard();").join("\n");

export async function authorize(c:pg.PoolClient,scope:Scope,calculate=false){
  const row=(await c.query(`SELECT max_attempts,max_bytes FROM public.executive_site
    WHERE enabled AND scope=$1 AND target=(SELECT oid FROM pg_database WHERE datname=current_database())
    AND session_user=CASE WHEN $2 THEN calculator ELSE reader END`,[scope,calculate])).rows[0];
  if(!row || scope.environment!=="synthetic") throw Error("authority");
  return row;
}
