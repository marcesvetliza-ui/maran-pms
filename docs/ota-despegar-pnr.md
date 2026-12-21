# PNR de Despegar en el detalle OTA

El mensaje de Despegar consultado conserva su PNR en `attributes.meta.confirmation_id`. La proyección anterior sólo leía `attributes.meta.pnr` y `attributes.pnr`, por lo que mostraba el dato como no disponible aunque estuviera archivado.

La proyección acepta `meta.confirmation_id` como respaldo únicamente para Despegar y sus alias reconocidos de Decolar. El PNR explícito mantiene prioridad. El ID de reserva OTA y el UUID de Channex conservan sus significados; no se usan como respaldo de PNR. Se admiten cadenas de referencia válidas y confirmaciones numéricas enteras positivas y seguras.

La lectura se calcula al abrir el detalle, también para revisiones ya guardadas y para el contexto anterior de cancelaciones mínimas. No requiere reimportar ni reconstruir la reserva. No modifica la revisión guardada, sus importes, camas confirmadas ni movimientos financieros.

## Límites comprobados del caso revisado

La confirmación de la extranet incluye cama doble, Prepago y Cuenta corriente. En los campos estructurados de la revisión inspeccionada se observó `payment_collect=ota` y `payment_type=bank_transfer`; fuera de `confirmation_id`, la metadata de reserva contiene `reservation_id` y `last_modify_date_time`. La metadata de habitación contiene códigos de hotel, mapeo, tarifa, categoría, desglose diario, `meal_plan_codes` y `cancel_penalties`. No se encontraron preferencias de camas ni modalidades explícitas de reserva o liquidación en esos campos.

Esta comprobación no demuestra que esos datos estén ausentes de toda observación privada o de todo formato original del proveedor. Se debe confirmar con Channex su transmisión y sus campos. No se interpreta `bank_transfer` como Cuenta corriente ni el responsable del cobro como prueba de Prepago. El camaje no se deduce de la categoría de habitación.
