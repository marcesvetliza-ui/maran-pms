> Nota de publicación: el propietario autorizó subir esta entrega a `executive/etapa-2d4` después del cierre. El código ensayado sigue siendo `59a7b41b3239c37ef6ebb0684859e58198a40a66`; esta publicación documental no repite ni modifica las pruebas. El ZIP original se conserva intacto.

# Auditoría sin infraestructura

El código base y las evidencias son privados del propietario. No es necesario
crear servicios, modificar bases ni disponer de credenciales para revisar los
registros y reproducir el análisis estadístico.

1. Desde la raíz del paquete, ejecutar `sha256sum -c SHA256SUMS`.
2. Con Node 24, ejecutar:

```bash
node codigo/server/executive/d4-export.mjs evidencia/runtime-messages.log /tmp/executive-2d4-fragmentos-verificados
node reproduccion/verify-evidence.mjs evidencia
```

El segundo comando reconstruye JSON de entradas/resultados en
`evidencia/restored-json` y registra una nueva hora de verificación. Puede copiarse
el paquete antes de ejecutar si se desea conservar intactos sus manifiestos.
No toca red ni bases de datos. La reconstrucción JSON no es una restauración
PostgreSQL.

3. Con Python y NumPy instalados, ejecutar:

```bash
python3 codigo/server/executive/d4-report.py evidencia/66-calibration.json /tmp/executive-2d4-informe-reproducido.json
```

El entorno remoto fue Python 3.11.2 / NumPy 1.24.2. El informe también se
reprodujo con Python 3.12.14 / NumPy 2.3.5, con diferencias de redondeo menores
a 2,85e-14 y las mismas decisiones. Para otra versión, comparar con tolerancia
absoluta/relativa 1e-12, conservando los campos de versiones separados.

4. `reproduccion/export-tables.py evidencia` regenera los CSV a partir de los
JSON crudos. `active` en los datos de calibración es el **segundo control**,
sin actividad de Executive; no es un brazo de captura.

5. En una copia aislada del repositorio que ya contenga la base aprobada:

```bash
git bundle verify /ruta/Executive-2D4.bundle
git fetch /ruta/Executive-2D4.bundle refs/heads/executive/etapa-2d4
git show --stat FETCH_HEAD
git diff a7a635aa01f52470645fa959d5848c2976f425eb FETCH_HEAD
```

El bundle y el diff incorporan sólo la preparación de esta etapa sobre la base
indicada. La identidad de árbol verificada es
`ce8695d33fff24782339cef6f5447b51a7e1b353`, commit
`59a7b41b3239c37ef6ebb0684859e58198a40a66`.

El árbol parcial local requirió `git write-tree --missing-ok` para comprobar un
índice temporal sin descargar objetos antiguos no modificados. No se alteró
el índice de trabajo, main ni otras ramas.

No desplegar automáticamente los Dockerfiles, repetir calibraciones, renovar
Hobby ni crear infraestructura. Las instrucciones de operación incluidas en el
código son históricas y requieren una nueva autorización para otro ensayo.
