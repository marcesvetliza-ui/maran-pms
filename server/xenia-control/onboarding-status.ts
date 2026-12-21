import {ControlError,type ControlStore,type Principal} from './store';

/** Read-only facts. Browser checkboxes and an existing catalogue entry cannot
 * declare a database, backup, user journey or production installation ready. */
export async function onboardingStatus(store:ControlStore,actor:Principal,propertyId:string) {
  const property=actor.platformAdmin?await store.catalogProperty(actor,propertyId):await store.authorize(actor,propertyId);
  if(!actor.platformAdmin&&property.role!=='customer_admin')throw new ControlError(403,'El alta requiere la administración de este cliente.');
  if(property.storageKind!=='pms')throw new ControlError(404,'Este recorrido corresponde a un PMS independiente.');
  const facts=(await store.central.query(`SELECT i.enabled,i.verified_revision,i.database_binding_id,i.active_runtime_id,i.mode,
    EXISTS(SELECT 1 FROM xenia_control.organization_administrators a JOIN xenia_control.principals u ON u.id=a.principal_id WHERE a.organization_id=p.organization_id AND u.active) AS administrator
    FROM xenia_control.properties p LEFT JOIN xenia_control.pms_installations i ON i.property_id=p.id WHERE p.id=$1`,[property.id])).rows[0];
  const connected=!!facts?.enabled;
  const runtime=connected&&property.status==='active'&&!!facts.database_binding_id&&!!facts.active_runtime_id&&/^[a-f0-9]{40}$/.test(facts.verified_revision||'');
  const steps=[
    {id:'catalogue',title:'Establecimiento creado',complete:true,detail:'El nombre, cliente y módulos están registrados.'},
    {id:'administrator',title:'Administrador del cliente',complete:!!facts?.administrator,detail:facts?.administrator?'El cliente tiene una cuenta administradora activa.':'Creá la cuenta administradora del cliente y guardá su acceso.'},
    {id:'connection',title:'Conexión del PMS',complete:connected,detail:connected?'La conexión corresponde a este establecimiento.':'Generá la ficha de conexión y prepará su instalación exclusiva.'},
    {id:'runtime',title:'Instalación comprobada',complete:runtime,detail:runtime?'El PMS confirmó su base, instancia y versión con Xenia.':'Falta que el PMS confirme su instalación. Tener el alta creada todavía no permite usarlo.'},
  ];
  const pending=steps.find(step=>!step.complete);
  return {propertyId:property.id,propertyName:property.name,mode:facts?.mode||null,steps,completed:steps.filter(step=>step.complete).length,total:steps.length,
    readyToValidate:!pending,readyForProduction:false,nextStep:pending?.id||'validation',
    remainingChecks:[
      'Comprobar el respaldo reciente, su recuperación y la custodia de claves.',
      'Probar el ingreso del cliente, sus perfiles y el circuito operativo.',
      'Revisar las integraciones contratadas y el presupuesto del asistente, si corresponde.',
    ]};
}
