# Mantenimiento y límites del archivo

El inventario fija las 20 puntas de rama de GitHub observadas el 24 de diciembre de 2026, con 27 relaciones comprobadas. La recopilación funciona como archivo privado y referencia documental. No reúne por fusión las historias Git originales ni contiene un respaldo del PMS.

## Para actualizar

1. Comparar en GitHub las referencias actuales con inventario.json. Añadir nuevas referencias por SHA sin borrar la línea histórica. Si la punta se movió, comparar los commits antes de cambiar la referencia vigente.
2. Guardar evidencias del autor y del revisor por separado. Registrar versión, fuente, ámbito, comando, insumos, resultado, pendientes y decisión de Marcelo. Distinguir implementado, verificado por desarrollo, auditado, aceptado en laboratorio, autorizado para piloto y autorizado para producción. Una devolución deja abierta la etapa aunque pasen las pruebas originales.
3. Actualizar ESTADO_ACTUAL.md, CONTINUAR.md, INICIO.html, inventario y hoja de ruta. Para cada nuevo frente dejar un único siguiente paso y su responsable. Actualizar manifiesto desde una copia limpia, repetir controles en otra carpeta y generar una edición nueva del paquete.
4. Para desarrollar, partir del SHA funcional de cada componente y separar las ramas de trabajo del archivo privado. Al converger, incorporar solo cambios revisados sobre una base común elegida explícitamente. No fusionar automáticamente líneas sin antecesor. Mantener el repositorio de trabajo privado si contiene material interno.

## Alcance de la copia

- 02_base contiene 33 archivos seleccionados de server/executive en bc1a2651. Es una referencia técnica parcial, sin el resto del PMS ni dependencias de compilación.
- 05_rendimiento contiene 14 archivos de 77f81d5d, incluidos protocolo, tablas e informes. Los registros crudos y el paquete íntegro se consultan en la fuente original. La revisión 2D.4-R está citada en 2E. No se pudo recuperar su README en la ruta histórica desde bc1a2651. Localizarlo antes de duplicar trabajo estadístico.
- 07_archivo conserva un documento por punta y transcripciones de antecedentes privados. Los enlaces de documentos de origen se resuelven en GitHub desde el inventario. Los encargos reflejan instrucciones de su momento.
- 08_demo contiene 49 de las 80 entradas del manifiesto original, además del propio manifiesto. Se omitieron 30 imágenes e impresos y el ZIP de 2G.3. Se conserva lo requerido por repetir.sh. Las pruebas opcionales con capturas o el paquete anterior requieren recuperarlos desde el SHA original.
- 06_auditoria contiene dictamen externo al desarrollo, tabla y evidencia independiente. E1 exige separar cupo desconocido de rechazo, E2 explicar el próximo bloque negociable y E3 avisar si el equilibrio excede el rango. 11_pendientes contiene los tres encargos vigentes al corte.
- Ningún documento anterior concede permisos nuevos. No se transfirieron secretos de servicios ni se consultaron bases reales en esta recopilación.
