# Vacaciones y escalas de RRHH

Funciones verificadas en Xenia y promovidas selectivamente a Maran. Amplían el módulo existente de RRHH; no alteran Caja, cobros, facturación ni el asistente. La carga inicial de datos del sistema anterior se revisa y confirma por separado.

## Criterios operativos

El período de vacaciones es independiente del año de las fechas de ausencia. Por ejemplo, una ausencia de 2027 puede consumir el saldo asignado al período 2026. Se conservan los días asignados por RRHH; no se reemplazan al importar por un cálculo automático de antigüedad.

Las vacaciones son días corridos, contando ambos extremos. Los francos que RRHH agrega al principio o al final se identifican expresamente y no consumen saldo: una ausencia de 16 días puede descontar 14 días de vacaciones y contener dos francos anexos. No se excluyen automáticamente fines de semana, feriados ni descansos semanales intermedios.

Los estados y las fechas viven en las novedades existentes de RRHH. Una solicitud pendiente no descuenta; una novedad registrada o aprobada reserva los días, incluso si las fechas son futuras. Cerrar una novedad conserva ese consumo. Anular exige motivo y conserva la novedad y la auditoría; el saldo se recalcula sin ese consumo. Las novedades antiguas sin período se pueden vincular sin crear otra novedad.

El saldo se deriva del cupo, traslados, días ya tomados al iniciar la carga y novedades vinculadas. No se mantiene otro saldo actualizado en paralelo. Un exceso queda visible para revisión de RRHH, sin bloquear el registro ni los demás módulos del PMS.

## Escalas y referencia de costo

Cada escala tiene fecha de vigencia y niveles, con los importes mensuales y por hora común o de evento tal como se cargan. No se deriva el valor hora del mensual ni se recalculan diferencias de redondeo del documento original. Una nueva vigencia mantiene las anteriores para consultar la referencia histórica. Si se corrige una misma vigencia, la auditoría privada conserva los datos anteriores y corregidos.

Cada colaborador se vincula expresamente a un nivel y una modalidad. No se infiere la categoría a partir del nombre, del puesto ni del sector. Las horas son una referencia del cálculo, independiente del conector físico del fichador.

Se separan el importe de escala, adicionales personales, aportes del trabajador y cargas del empleador. El costo estimado con cargas sólo aparece cuando se informa el importe de estas últimas. Las notas de la escala pueden describir acuerdos no remunerativos y proporcionales, pero el sistema no aplica porcentajes sobre bases no confirmadas ni agrega otra vez conceptos ya incluidos en los valores por hora.

Los importes requieren el permiso confidencial existente. Carga, aprobación y alcance por sector/persona usan los permisos actuales de RRHH; el rol Responsable de Recursos Humanos conserva acceso a estas funciones.

## Carga inicial y respaldo

La carga preparada a partir de imágenes se conserva fuera del repositorio: no se incluyen nóminas reales, saldos de personas ni archivos de carga en GitHub o en el ZIP público de fuentes. La vista previa muestra los legajos y períodos que se incorporarán. Conserva los registros existentes y avisa diferencias; no los sobrescribe silenciosamente. Reconoce legajos numéricos con ceros iniciales cuando la coincidencia es única.

La vista previa es una operación autenticada de lectura y se puede utilizar antes de tener listo el respaldo. Confirmar la importación y guardar datos conserva el requisito existente de respaldo privado persistente, cifrado y con restauración verificada. No se reutilizan volumen ni claves del hotel real.

La repetición de un archivo no duplica legajos ni períodos importados. Los envíos de nuevas ausencias conservan su referencia al reintentar después de una respuesta perdida. Las actualizaciones de saldo y escala detectan ediciones concurrentes, conservando el formulario para revisión.

El respaldo privado incorpora cuentas de vacaciones, escalas y asignaciones de costo en el formato v3. La lectura y verificación de copias v1 y v2 sigue disponible. Las tablas nuevas permanecen en `hr_private` y fuera del respaldo público/general.
