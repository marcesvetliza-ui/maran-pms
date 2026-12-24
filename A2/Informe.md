# A2 · Historia recuperada en archivos locales
DATOS SIMULADOS. Se probó una interpretación acotada de A1/Contrato.md y A1/Ejemplos.json del commit 0fe75361db2ce127c7525ddac66cb9eb2cd2bc58. Se usa historia/1.0+A2, ARS en centavos, comercial-1 y hora argentina UTC−03. A diferencia del ejemplo fragmentario, el diario contiene una línea por operación con estado anterior y posterior. El lector se limita al generador incluido.

## Qué se recuperó
Ejecutar python3 -IB A2/historia.py desde el paquete. Con TMPDIR apuntando a una carpeta privada crea dos directorios temporales, origen y vacío. Los elimina al salir. La salida íntegra reproducible está en evidencias/a2.txt. No se necesitan cuentas ni servicios. La secuencia está fijada explícitamente, sin azar.

|Corte de diciembre de 2026|Valor observado de R/U1 para el 1 de febrero|Vendibles ese día|Qué sabemos|
|---|---:|---:|---|
|27|$100.000 estimados|65|B1 cubre 1, 2 y 3 de febrero.|
|28|$100.000 estimados|65|Se acortó B1. El 3 queda libre.|
|29|Sin foto|Sin foto|El diario no sustituye el corte.|
|30 y 31|$120.000 conocidos|66|B1 liberado, R sigue firme.|

La programación es 06:00, la observación 06:00:02 y la desconexión declarada 06:00:04. Son marcas inventadas. Cada foto abarca D+1 a D+400. En el vector diario figuran fecha, físicas, vendibles, firmes e importe. Se probaron 2 hoteles × 4 cortes × 400 = 3.200 filas originales contra una referencia por fecha independiente del cálculo de bloqueos. Cada hotel tiene además una revisión del 28 sobre las mismas 400 fechas. El descuento de inventario usa cuartos distintos y fin exclusivo. La liberación aumenta el denominador sin una venta. La regla de fin contradictoria se rechaza.

## Dos relojes y dos historias
La regularización de R es efectiva el 27 a las 11, conocida el 28 a las 11. A las 06 del 28 todavía correspondía estimar. Para revisar ese mismo instante con conocimiento al 31 se admite la corrección y se excluyen hechos efectivos posteriores. La nueva revisión guarda $120.000. Se conservan ambas, sin sobrescritura. El 29 R pasa de Q1 a Q3, cambia asignación, luego cambia de canal y categoría vendida y sube $10.000, con un ajuste inverso de $10.000. Venta inicial directa y categoría inicial A permanecen. Son dos efectos por $20.000 brutos y saldo cero. El traslado no acredita venta.

Faro tiene alta de X el 28 a las 12 y baja a las 15. Sur usa los mismos identificadores principales y carece de esa operación. Además se comparó Faro consigo mismo suprimiendo solo X. Sus cuatro fotos completas son idénticas a las de la versión con X. A las 13 el diario sí distingue la ocupación. Sin ese diario sería imposible acreditar ambos hechos.

## Integridad y límites
El ámbito completo, la revisión y el enlace exacto con el anterior importan. La entrada llega invertida con dos reintentos por hotel. Se valida la unicidad por id dentro del ámbito y se ordena por vigencia y revisión. Una ruptura bloquea el cálculo. Si falta un último evento sin revisión posterior, la secuencia sola no detecta la omisión. En este generador cada reserva tiene una prestación, identificada por reserva y U1. No se validaron colisiones de varias unidades dentro de una misma reserva, fusiones ni divisiones.

Una escritura interrumpida deja un .part que no se publica. Se reintenta antes del manifiesto. Se repite también la escritura completa. El lector verifica una huella de manifiesto conservada fuera del lote y cada archivo, compara fotos con el diario y reconstruye en destino vacío antes de repetir sin cambios. Los rechazos cubren ámbito, reintentos contradictorios, revisión ausente, límite ambiguo, sustitución silenciosa, manifiesto adulterado y foto alterada. Alterar Faro no impide restaurar Sur. Acceso simula un permiso por hotel, instalación y rol, denegado hasta reautorizar. Se rechazan cruce, otra instalación y reconcesión tras revocar. El control es lógico en memoria. El lector administrativo de recuperación puede leer ambos ámbitos. No hay aislamiento de sistema operativo, firma de origen, persistencia de permisos, prevención de lectores externos ni garantía ante corte eléctrico.

La foto se deriva de eventos ficticios. No acredita que el PMS entregue esos campos, retenga borrados o tenga los mismos relojes. No se probó PostgreSQL, recuperación real, consumo ni latencia. Sigue pendiente p95 inferior a 5% de degradación por operación. En 2D.4 el perfil 66 fue inconcluso y 150/300 quedaron sin ensayo.

**Hipótesis futura, sin ejecutar.** Con dos unidades de la misma reserva y cambios simultáneos, un lote con una sola unidad faltante debe rechazarse antes de exponer cualquier revisión. Exigir igualdad de cada unidad, cero duplicados y cero lecturas cruzadas en todos los órdenes de llegada. Frenar ante la primera atribución equivocada o publicación parcial. Requiere otra autorización.
