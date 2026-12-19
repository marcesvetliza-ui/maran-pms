import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {readXeniaPmsConfig,type XeniaPmsConfig} from './config';
import {assertXeniaPmsBinding} from './binding';
import {requireReadyInstance,prepareRecoverySchema,RECOVERY_LOCK} from './recovery-state';
import {assertCoreModelRuntime,coreModelUpgrade} from './core-model-upgrade';
import {schemaDigest} from './model-digest';
import {OPERATIONAL_MODULES} from '../../shared/xeniaOperationalModules';
import {assertOperationalModuleConfig,assertOperationalModulePhysical,assertOperationalModuleSchema,prepareOperationalModuleSchema,operationalModuleEnabled,operationalModuleVersion} from './operational-modules-schema';
export async function prepareOperationalModulesPms(config:XeniaPmsConfig,schema:string,apply=false){
 assertOperationalModuleConfig(config);const modules=OPERATIONAL_MODULES.filter(m=>operationalModuleEnabled(config,m));
 if(!modules.length)throw Error('Seleccioná explícitamente el módulo de esta propiedad.');
 if(schemaDigest(schema)!==coreModelUpgrade.targetDigest)throw Error('El modelo compilado no coincide con el núcleo aprobado.');
 const pool=new pg.Pool({connectionString:config.databaseUrl,max:1,connectionTimeoutMillis:5000});let c:pg.PoolClient|undefined;
 try{
  c=await pool.connect();await c.query(apply?'BEGIN':'BEGIN READ ONLY');
  await c.query("SET LOCAL search_path=public;SET LOCAL lock_timeout='3s';SET LOCAL statement_timeout='30s'");
  await c.query('SELECT pg_advisory_xact_lock(87934230)');if(apply)await c.query('SELECT pg_advisory_xact_lock($1)',[RECOVERY_LOCK]);
  await assertXeniaPmsBinding(c,config);await requireReadyInstance(c);await assertCoreModelRuntime(c);
  const exists=(await c.query("SELECT to_regclass('xenia_pms.operational_module_schema') AS present")).rows[0].present;
  const results=[];
  for(const module of modules){
   const installed=!!exists&&(await c.query('SELECT 1 FROM xenia_pms.operational_module_schema WHERE module=$1',[module])).rows.length>0;
   if(installed)await assertOperationalModuleSchema(c,module);else await assertOperationalModulePhysical(c,module,true);
   const r=apply?await prepareOperationalModuleSchema(c,module):{applied:false};results.push({module,version:operationalModuleVersion(module),alreadyApplied:installed,...r});
  }
  if(apply)await prepareRecoverySchema(c);
  await c.query('COMMIT');return {status:apply||results.every(r=>r.alreadyApplied)?'operational_modules_verified':'operational_modules_preview',modules:results,operationalDataImported:false,existingSettingsChanged:false,providersCalled:false};
 }catch(e){await c?.query('ROLLBACK');throw e;}finally{c?.release();await pool.end();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const config=readXeniaPmsConfig(process.env);if(!config)throw Error('Se requiere una instalación Xenia identificada.');
 const apply=process.argv.includes('--apply'),at=process.argv.indexOf('--confirm-property');
 if(apply&&(at<0||process.argv[at+1]!==config.propertyId))throw Error('La aplicación requiere --confirm-property con esta propiedad.');
 console.log(JSON.stringify(await prepareOperationalModulesPms(config,await readFile('dist/xenia-pms/schema.sql','utf8'),apply)));
}
