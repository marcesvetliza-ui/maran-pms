import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { readXeniaPmsConfig, pmsInstallationMode, type XeniaPmsConfig } from './config';
import { assertXeniaPmsBinding } from './binding';
import { requireReadyInstance, prepareRecoverySchema, RECOVERY_LOCK } from './recovery-state';
import { assertCoreModelUpgrade, assertCoreModelRuntime, coreModelUpgrade } from './core-model-upgrade';
import { schemaDigest } from './model-digest';
import { assertCommercialPhysicalSchema, assertCommercialSchema, prepareCommercialSchema, COMMERCIAL_SCHEMA_VERSION } from './commercial-schema';

export async function prepareCommercialPms(config: XeniaPmsConfig, schema: string, apply = false) {
 if(pmsInstallationMode(config)!=='commercial_validation'||config.template!=='custom'||!config.operationsEnabled||!config.commercialModulesEnabled)
  throw Error('La preparación comercial requiere la ficha propia de validación y su habilitación explícita.');
 if(schemaDigest(schema)!==coreModelUpgrade.targetDigest)throw Error('El modelo compilado no coincide con el núcleo aprobado.');
 const pool=new pg.Pool({connectionString:config.databaseUrl,max:1,connectionTimeoutMillis:5000});
 let client:pg.PoolClient|undefined;
 try{
  client=await pool.connect();await client.query(apply?'BEGIN':'BEGIN READ ONLY');
  await client.query("SET LOCAL search_path=public;SET LOCAL lock_timeout='3s';SET LOCAL statement_timeout='30s'");
  await client.query('SELECT pg_advisory_xact_lock(87934230)');
  if(apply)await client.query('SELECT pg_advisory_xact_lock($1)',[RECOVERY_LOCK]);
  await assertXeniaPmsBinding(client,config);await requireReadyInstance(client);
  const source=(await client.query('SELECT schema_digest FROM xenia_pms.installation WHERE singleton')).rows[0].schema_digest;
  if(source===coreModelUpgrade.targetDigest)await assertCoreModelRuntime(client);
  else await assertCoreModelUpgrade(client,source,coreModelUpgrade.targetDigest);
  const exists=(await client.query("SELECT to_regclass('xenia_pms.commercial_schema') AS present")).rows[0].present;
  const installed=!!exists&&(await client.query('SELECT 1 FROM xenia_pms.commercial_schema WHERE version=$1',[COMMERCIAL_SCHEMA_VERSION])).rows.length>0;
  if(installed)await assertCommercialSchema(client);else await assertCommercialPhysicalSchema(client,true);
  const result=apply?await prepareCommercialSchema(client):{applied:false};
  if(apply)await prepareRecoverySchema(client);
  await client.query('COMMIT');
  return {...result,status:apply||installed?'commercial_modules_verified':'commercial_modules_preview',
   version:COMMERCIAL_SCHEMA_VERSION,alreadyApplied:installed,operationalDataImported:false,
   existingSettingsChanged:false,providersCalled:false};
 }catch(error){await client?.query('ROLLBACK');throw error;}
 finally{client?.release();await pool.end();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const config=readXeniaPmsConfig(process.env);if(!config)throw Error('Se requiere una instalación Xenia identificada.');
 const apply=process.argv.includes('--apply'),at=process.argv.indexOf('--confirm-property');
 if(apply&&(at<0||process.argv[at+1]!==config.propertyId))throw Error('La aplicación requiere --confirm-property con esta propiedad.');
 const schema=await readFile('dist/xenia-pms/schema.sql','utf8');
 console.log(JSON.stringify(await prepareCommercialPms(config,schema,apply)));
}
