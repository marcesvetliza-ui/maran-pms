# RRHH · Guía de organización y operación

Abrí **Operaciones → Recursos Humanos**. Las opciones que ves dependen del permiso y el alcance del usuario. Si el respaldo privado figura pendiente, verificá su estado en el encabezado; se conserva la protección existente que condiciona las escrituras.

| Qué querés hacer | Dónde hacerlo |
| --- | --- |
| Actualizar puesto, jornada o motivo | **Colaboradores → legajo → Editar legajo**. En Datos laborales elegí Completa, Mínima, Reducida o Sin informar. Cargá el horario en su campo de texto y el motivo de contratación por separado. Indicá la vigencia y guardá. |
| Cargar estudios, familia, obra social, sindicato o salud declarada | En el mismo formulario, abrí **Datos personales confidenciales**. La cantidad de hijos admite cero y también puede quedar vacía. Los datos privados requieren el permiso correspondiente. |
| Buscar y agrupar al equipo | Desde **Colaboradores**, combiná filtros y elegí **Agrupar por sector**. Cada fila lleva al mismo legajo. |
| Consultar o corregir una dependencia | Abrí **Organigrama**. Buscá una persona, seleccioná su tarjeta y elegí **Editar dependencia**. Indicá superior directo y vigencia. El diagrama permite plegar equipos y cambiar el zoom. En celular se usa la lista por sector. |
| Registrar o corregir una capacitación | En **Capacitaciones** se pueden seleccionar varios participantes. En cada legajo se consulta y corrige su participación individual. Para vincular constancias usá **Documentación** y seleccioná la novedad correspondiente. Los filtros de período toman la fecha de inicio y los totales cuentan participaciones realizadas. Las anteriores sin duración se muestran como Horas sin informar. |
| Solicitar y consultar licencias | Abrí **legajo → Licencias**. Indicá tipo, fechas, cómputo y regreso si se conoce. Las decisiones se toman en **Novedades** y las constancias se gestionan en **Documentación**. Para corregir una solicitud aprobada, una persona con los permisos de edición y aprobación puede anularla y registrar la rectificación. Las vacaciones siguen en su circuito propio. |
| Revisar diferencias de tiempo | Abrí **Horas extras**. Elegí período, sector o persona. La consulta muestra turnos previstos, fichadas válidas y diferencias cuando hay datos suficientes. Cuando no hay registros, la pantalla señala el dato pendiente. |

## Reglas y datos durante la revisión

- **Jornada y jerarquía.** Mínima es una categoría del hotel que no asigna horas. Las dependencias se guardan entre legajos y no usan responsables de novedades ni usuarios del PMS. Se validan ambos extremos y se impiden ciclos. Los cambios quedan en el historial. El diagrama muestra colaboradores activos dentro del alcance.
- **Licencias.** Sin definir mantiene pendiente el cómputo. Corridos cuenta ambas fechas inclusive. Lunes a viernes no excluye feriados. Manual usa las fechas indicadas por RRHH. La revisión mensual muestra el recorte de días dentro de su mes y conserva la selección y exportación existentes. Una licencia médica aprobada se muestra como ausencia autorizada a personal sin permiso privado, sin observaciones ni documentos.
- **Horas extras.** La diferencia es informativa. Quedan por definir la aprobación de extras y las reglas de redondeo, pausas, nocturnidad y feriados. El sistema no produce liquidaciones ni movimientos de Caja con esos valores.
- **Fichador.** El PMS admite importación supervisada y un conector local que consume archivos exportables. La conexión física requiere verificar el programa y la exportación en la PC del dispositivo, vincular códigos con legajos y probar el envío autenticado. Esta revisión no comprobó que el dispositivo real esté conectado. Consultá [la guía de asistencia](rrhh-dashboard-asistencia.md).
- **Compatibilidad y respaldo.** Los nuevos atributos se guardan en JSON de las tablas existentes de `hr_private` y quedan alcanzados por su respaldo y restauración. No requieren una migración DDL ni un volcado de datos previos. Los campos ausentes se interpretan como Sin informar. Se conserva el control de versión, los legajos, sus vínculos y el circuito de adjuntos privados.

## Capturas con datos sintéticos

- [Antes · padrón de colaboradores](images/rrhh-antes.jpg)
- [Después · diagrama en escritorio](images/rrhh-organigrama-escritorio.jpg)
- [Después · lista por sector en celular](images/rrhh-organigrama-celular.jpg)

## Validación de la entrega

- 53 pruebas de PostgreSQL descartable en RRHH, vacaciones, asistencia, revisión mensual, respaldo y adjuntos.
- 9 pruebas dirigidas de interfaz y dominio. TypeScript, build y controles de fechas y workflows.
- Chromium a 1440, 820 y 390 píxeles con respuestas simuladas. Se verificaron el plegado de equipos, el filtro, la ficha editable y la vuelta conservando la búsqueda.
