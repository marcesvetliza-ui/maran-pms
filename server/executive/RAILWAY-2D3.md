# Posible laboratorio temporal en Railway · Sólo diseño

Ningún servicio creado ni cuenta consultada. Evaluar sólo tras autorización nueva. Alcance mínimo orientado a resolver la incertidumbre sobre Planning en el perfil de 300 habitaciones. La existencia de servicios separados no garantiza hosts, disco o CPU dedicados.

## Topología y límites propuestos

Un proyecto descartable, una región, un entorno sin enlaces con otros proyectos ni credenciales reales. Cuatro servicios privados, una instancia de cada uno. El generador está junto al PMS de ensayo para no pagar otro servicio. Esto mantiene el alcance en el cliente de almacenamiento. Una medición de navegador requeriría otro protocolo.

| Servicio | Tope vCPU | Tope GiB | Volumen propuesto |
|---|---:|---:|---:|
| PMS de ensayo y generador | 2 | 2 | efímero |
| PostgreSQL operativo sintético | 2 | 2 | 5 GB |
| Trabajador de Executive | 2 | 2 | efímero |
| PostgreSQL histórico | 2 | 2 | 5 GB |

Conservar versiones, región y límites durante el ensayo. Confirmar antes de autorizar que la cuenta y la plataforma permiten esos límites, red privada, permisos SQL, medición, tamaño de volumen y eliminación. Prescindir de dominios públicos, proxy TCP público, réplicas, IA, datos externos, cron permanente y despliegues desde ramas del producto. Imágenes específicas de prueba con versiones fijadas. Generar todo in situ. Sólo conexiones privadas autenticadas con verificación TLS cuando esté disponible. Exigir protección de transporte verificada antes de salir del laboratorio. No asumir que un proyecto aislado impide conexiones laterales. El lector sólo tendrá SELECT por columnas sobre la instalación sintética. El proceso de cálculo recibirá exclusivamente credenciales históricas. Usar dos ejecuciones sucesivas del mismo servicio de trabajador con secretos separados y rotación, sin entregar credenciales de origen al calculador. Aislar cada conjunto por identidad, permisos y base. Sin conexión a Xenia Control o a Maran.

La implementación local actual exige sockets Unix locales, credenciales efímeras y /proc. No se puede desplegar directamente. Una autorización futura deberá incluir un iniciador separado que valide proyecto, entorno, hosts permitidos, bases recién sembradas y una marca de laboratorio no reutilizable. Ante duda abortar. Mantener intactas las barreras del iniciador local. Reemplazar afinidad y lectura de PID remotos por métricas del servicio y SQL autorizado. Evitar comparar relojes monotónicos de máquinas distintas. Usar identificadores de traza, tiempos locales por tramo e incertidumbre de sincronización cuantificada.

## Duración y presupuesto orientativo

Precios provistos por el propietario en USD por mes (730 horas). 20 por vCPU, 10 por GB de memoria, 0,15 por GB persistente y 0,05 por GB saliente. Redondear 8 GiB a 8,60 GB. Con 8 vCPU y 10 GB persistentes el supuesto de uso al tope es (160 + 86 + 1,50) / 730 = 0,339 USD/h. Sin asumir créditos, descuentos ni capacidad ociosa. Reservar 2 GB de egreso de informes y un 50 % de contingencia sobre el subtotal.

| Variante | Límite de vida desde la primera creación | Cómputo y disco al tope | Egreso | Con contingencia | Presupuesto de autorización sugerido |
|---|---:|---:|---:|---:|---:|
| Corta | 6 horas | 2,04 | 0,10 | 3,21 | USD 4 |
| Extendida | 72 horas | 24,42 | 0,10 | 36,78 | USD 40 |

Son máximos de planificación condicionados a esos límites, no un techo garantizado por el proveedor. Confirmar tarifas de compilación, impuestos, mínimos, retención y facturación de red antes de crear nada. Si no hay forma de acotar el gasto y supervisar el vencimiento, cancelar la propuesta. No atribuir al ensayo la factura completa del workspace.

**Corta.** Sólo controles del PMS sintético de 300 habitaciones en el primer tramo. Reservar la última hora para exportación y eliminación. Predefinir muestra, control positivo, plazo y parada por imprecisión. Ejecutar la coincidencia con extracción sólo si quedó autorizada y la calibración previa permite interpretar el 5 %. Si no se logra precisión, cerrar y reportar. No abrir otra ronda.

**Extendida.** Alternativa independiente para contrastar franjas y mantenimiento en tres días. Distribuir pares entre horas, conservar ventanas vacías, validar sensibilidad y cerrar al vencimiento aun si falta evidencia. No prorrogar la corta por defecto.

## Consumo y eliminación

Antes del inicio registrar hora UTC, identificadores de proyecto y servicios, presupuesto, responsable y alarma externa. Tomar muestras de CPU, RAM, disco, red y uso facturable por identificador, con tiempos de despliegue y de reposo. Integrar consumo efectivo por segundo, contrastarlo con el panel de uso por servicio y guardar la diferencia y el retraso de facturación. Revisar cada 15 minutos en la corta y cada hora en la extendida. Alertar al 50 %, cortar al 75 % de presupuesto estimado o antes si el gasto previsto hasta desmontar excede la reserva. Plazo independiente de la facturación, con doble supervisión y autorización de eliminación limitada a los identificadores del proyecto temporal. Nunca modificar límites generales que puedan detener otros servicios.

Al cierre detener el generador y los trabajadores, invalidar credenciales, extraer sólo métricas y evidencias sin secretos y verificar sus sumas. Eliminar despliegues, servicios, volúmenes, copias, secretos y proyecto temporales. Comprobar por identificador que no queden recursos, restauraciones, dominios o facturación recurrente. Verificar retención residual y uso diferido en la siguiente actualización de la factura. Documentar cualquier costo pendiente. Requerir aprobación explícita del propietario para variante, duración, presupuesto, adaptaciones, creación y desmontaje antes de cualquier acción.
