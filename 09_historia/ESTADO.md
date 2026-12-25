# A2.1 | Devolución para correcciones

El lector de referencia está en [historia.py](../08_demo/A21/historia.py). Se conserva junto con la demo para respetar sus rutas. [Informe del autor](../08_demo/A21/Informe.md) y [auditoría posterior](../06_auditoria/Xenia_Executive_Auditoria_2G4_A21.md).

| Caso | Prueba que debe superar la siguiente revisión |
|---|---|
| H1 · Alta | Fechas compactas y canónicas producen el mismo valor o rechazo explícito, tanto en ventas como en bloqueos. |
| H2 · Alta | Perder la referencia activa no habilita retroceso ni recorte de historia. |
| H3 · Alta | Dos representaciones horarias del mismo instante no crean originales incompatibles. |
| H4 · Alta | Rechazar transiciones contradictorias, origen vacío, monedas incompatibles y cortes simultáneamente faltantes y observados. |
| H5 · Media | Al subir de revisión no retrocede el conocimiento vigente. Conservar los vínculos de decisiones. |
| H6 · Media | Comprobar relación autorizada de origen y destino, incluida migración expresa. |

Preservar la detección de identidad contradictoria y la activación completa ante fallo de escritura. Las pruebas del autor que volvieron a pasar durante la consolidación no cierran los hallazgos.
