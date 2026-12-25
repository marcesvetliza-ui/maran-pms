# Executive 2C.1 · Permisos de recuperación de Xenia en laboratorio

Base funcional `fc625fbeddb6e38f8301e234725d36931d42be73`. Dos operaciones explícitas, sin tareas, rutas, migraciones, cambios en el recuperador ni activación de componentes. Usar sólo con una instalación custom sintética y dos bases diferentes de la misma fixture privada. No es un procedimiento de producción.

## Límite de la garantía

`server/xenia-pms/recovery.ts` usa `--no-acl` en backupOnline y restoreRecovery.
La prueba reproduce primero el resultado crudo de 2B. Al crear la función se aplica el privilegio predeterminado de PostgreSQL para PUBLIC. No se modifican las reglas predeterminadas de la base ni las de otros componentes. Entre la restauración y la restricción hay que mantener el destino inaccesible a clientes ajenos al operador. El ensayo usa un clúster efímero con socket privado, sin conexiones del trabajador hasta cerrar los permisos. Si el operador omite el paso, falla o se interrumpe antes del commit, hay que mantener el aislamiento. La restauración compartida por sí sola sigue teniendo el hallazgo de 2B.

| Fase | SELECT del trabajador en fotos | EXECUTE del trabajador | EXECUTE de PUBLIC |
|---|---|---|---|
| Origen autorizado | Sí | Sí | No |
| Copia cruda con valores predeterminados | No | Sí, heredado | Sí |
| Tras restricción | No | No | No |
| PMS listo sin reautorización Executive | No | No | No |
| Tras reautorización técnica | Sí | Sí | No |

1. En estado restored, llamar explícitamente a restrictRestoredExecutive. Se comprueban binding, esquema, protecciones, entorno, conjunto y metadatos de recuperación. Se revocan en una transacción los privilegios de PUBLIC y del trabajador sobre la función y las seis tablas propias. Se admite un trabajador ausente sin crearlo. Se exige la política de propietario exclusivo. Si hay permisos inesperados, no se amplían ni se borran indiscriminadamente. La transacción falla y el destino debe seguir aislado. La operación se puede repetir en restored. No se modifica ninguna fila.
2. La fuente debe quedar congelada en el mismo punto. La transición legítima del PMS al estado ready pertenece a otro componente. El preparador de pruebas simula esa transición sólo en la base descartable. La prueba no contacta a Central ni certifica activateRecovery.
3. reauthorizeExecutive exige una fuente congelada accesible, permisos de origen todavía vigentes, identidad y continuidad de destino aprobadas en servidor y una decisión técnica independiente para el runtime, OID, punto, digest, establecimiento, instalación y conjunto. Si falta evidencia, detenerse. No inferir autorización del contenido del respaldo. Se vuelve a revisar la política de origen tras la decisión. Se rechaza una copia con consultas habilitadas para usuarios revocados en origen.
4. La única modificación de datos es la transición condicionada del OID en executive_capture_access. El permiso allowed y el interruptor enabled deben seguir activos. Las concesiones de SQL se limitan a SELECT en las seis tablas propias y EXECUTE de la firma de executive_record de 2A, sin escritura directa. Se verifica la política resultante antes del commit. El cambio de origen impide repetir la concesión en la misma copia después de una revocación. No se conceden permisos sobre el PMS ni sobre sus metadatos. Las lecturas operativas y la captura completa siguen fuera de este ensayo.

Las dos operaciones usan bloqueos transaccionales de recuperación y preparación, con espera limitada. La autorización externa es una función de confianza del laboratorio. Las dos bases no comparten una transacción distribuida. Mantener el origen congelado y la administración de permisos y roles serializada durante la entrega. No se garantiza exclusión de cambios simultáneos de un administrador fuera del protocolo. La simulación exige OID distintos en el mismo clúster. Faltan una autoridad real, continuidad entre clústeres y una integración revisada que impida exponer una restauración sin restringir.

## Reproducción

Con las dependencias del proyecto, usuario sin privilegios, Node 24 y binarios PostgreSQL 17 locales en PG_BIN, desde la raíz de una copia descartable sin configuración de hotel.

```bash
lab_exec() {
  env -i PATH="$PG_BIN:$PATH" HOME=/tmp NODE_ENV=test XENIA_PG_BIN="$PG_BIN" "$@"
}
lab_exec node script/build-xenia-pms.mjs --schema-only
lab_exec node --import tsx --test server/executive/recovery-access.test.ts
lab_exec node --import tsx --test --test-concurrency=1 server/executive/{capture,base}.test.ts server/xenia-pms/{core-model-upgrade,commercial-followup,recovery}.test.ts
npm run check
# Configuración suplementaria de la entrega colocada en la raíz
node_modules/.bin/tsc -p tsconfig.executive-lab.json
```

El ensayo guarda una fotografía mínima de control y un intento sintético. Compara todas las filas propias antes de reautorizar y las tablas sin cambio después. Comprueba las denegaciones SQL, la conservación de can_inspect=false, el rechazo de otro punto, la revocación al decidir y la imposibilidad de repetir permisos retirados. El propietario de la fixture es el único que prepara estados de prueba, altera roles de laboratorio o simula decisiones del PMS. El módulo no importa ni sustituye el recuperador.

## Reversión

Descartar las bases privadas al finalizar, como hace el test. Volver al commit de 2B en una copia aislada retira las herramientas sin migraciones. No abrir la copia cruda como forma de reversión. Los resultados adversos del evaluador de 2B permanecen sin cambios. No se ensayó rendimiento en esta etapa.
