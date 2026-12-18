# Segundo factor de Xenia Control

La sección «Seguridad de mi cuenta» permite que cada persona active TOTP con
su contraseña actual y un código de su app autenticadora. No se inscribe ni
desactiva a otras personas desde esta implementación. La contraseña sola
mantiene una sesión parcial, sin panel ni autorización SSO para un PMS.

## Configuración y publicación

- `XENIA_CONTROL_TOTP_ENCRYPTION_KEY`: 32 bytes aleatorios, base64 canónico,
  independientes de la clave de sesiones y de la clave maestra de respaldos.
  Conservar el valor existente; cambiarlo deja ilegibles los factores guardados.
- La app y `xenia-control-backups` necesitan la misma clave; usar una referencia
  de Railway hacia la variable de la app para el productor.
- El comando explícito de preparación aplica la migración de clientes 7 y la
  migración de diario de copias 2. Son aditivas. No cambia usuarios ni sesiones
  existentes durante el despliegue.
- Aplicar primero la app y después el productor, ambos con la misma revisión
  exacta. Una revisión o clave distinta genera una copia nueva aun dentro del
  mismo turno. La copia anterior verificada se conserva.
- Antes del cambio, crear una copia nativa y comprobar que terminó. Mantener la
  supervisión en mantenimiento durante la transición; actualizar la revisión
  esperada y reactivarla al verificar la nueva copia. No dejar avisos pausados.
- La activación personal queda bloqueada hasta que exista una copia externa
  reciente, verificada y correspondiente a la clave del runtime actual. El
  productor informa `securityKeyIncluded: true` solo tras descargar y validar
  el archivo cifrado.

## Recuperación y custodia

La semilla se guarda con AES-256-GCM, ligada a la identidad de la central y de
la cuenta. Los diez códigos de recuperación tienen 96 bits de azar cada uno;
en la base solo quedan sus hashes. Una transacción consume cada código o
paso TOTP una vez, incluso con solicitudes simultáneas. Cinco intentos fallidos
bloquean las verificaciones de esa cuenta durante cinco minutos.

La clave de TOTP se incluye únicamente dentro del archivo de respaldo cifrado
y autenticado. No aparece en el recibo, los logs ni el registro de trabajo.
La clave maestra del respaldo debe permanecer custodiada fuera de Railway.

Para recuperar la clave de TOTP, descargar y verificar la copia mediante el
procedimiento habitual y usar la imagen de su revisión exacta. En una carpeta
privada con permisos 0700, configurar `XENIA_RECOVERY_TWO_FACTOR_KEY_OUTPUT`
con una ruta nueva y ejecutar `npm run xenia:recovery -- two-factor-key`.
También se requieren las variables habituales de archivo, clave maestra y
directorio de documentos de recuperación. El comando escribe un archivo 0600
sin imprimir la clave; rechaza archivos existentes y carpetas servidas por la
app. Cargar ese valor privadamente en el destino antes de restaurar. Una clave
faltante o distinta detiene la restauración antes de modificar la base destino.

Las cuentas importadas siguen desactivadas y el destino conserva el bloqueo
de recuperación. Extraer una clave o restaurar no activa usuarios, un PMS ni
la autoridad de producción. El retiro del origen y la activación del destino
siguen el procedimiento de recuperación ya existente.

## Operación y verificación

- Activar, renovar códigos o desactivar requiere prueba de identidad fresca.
  Esas operaciones revocan las otras sesiones, autorizaciones y leases SSO de
  la persona. Los códigos nuevos se muestran una vez.
- No publicar semillas, QR, códigos, cookies ni capturas de esos pasos. La
  interfaz los borra al salir de la sección o cambiar de cuenta. No usa
  localStorage ni sessionStorage para conservarlos.
- Una app con factores existentes no arranca sin la clave correcta, aunque
  esas cuentas estén inactivas.
- **Después de la primera activación real, no volver a una revisión sin MFA**:
  una app antigua aceptaría solo la contraseña. Recuperar con esta versión o
  una posterior que conserve la verificación. Fijar la revisión de Railway y
  corregir hacia adelante. El carácter aditivo de la migración no convierte
  un rollback antiguo en seguro.
- Las pruebas usan cuentas inventadas y clústeres PostgreSQL descartables,
  sin credenciales operativas ni llamadas externas de correo/modelos.
  `npm run xenia:security:test`, `npm run xenia:security:browser` y
  `npm run xenia:security:recovery` cubren API, navegador y archivo recuperado.
  Las suites existentes de permisos, SSO, copias y recuperación siguen siendo
  obligatorias.

El logger HTTP del PMS registra método, ruta registrada, estado y duración.
No intercepta respuestas JSON ni agrega cuerpos, consultas, cookies o valores
de rutas a esas líneas. La prueba HTTP correspondiente verifica la exclusión
de datos sensibles.
