# Xenia Executive — Auditoría del ensayo Railway 2D.4

Entrega documental publicada por autorización expresa del propietario el
23 de diciembre de 2026. No inicia otro ensayo ni habilita el piloto.

**66 habitaciones: D, inconcluso por calibración insuficiente. 150 y 300:
NO ENSAYADOS. Recursos del laboratorio eliminados; renovación Hobby pendiente
de cancelación y confirmación del propietario.**

## Leer y descargar

- [Informe para el propietario](INFORME-PROPIETARIO.md).
- [Informe técnico para auditoría](INFORME-TECNICO.md).
- [Análisis y continuidad propuesta](ANALISIS-Y-CONTINUIDAD.md).
- [Reproducción del paquete sin infraestructura](REPRODUCIR.md).
- [ZIP completo: código, Git bundle, diff, registros, JSON y CSV](archivo/Executive-2D4-ensayo-Railway-20261223.zip).
- [Manifiesto de publicación](MANIFIESTO-PUBLICACION.json) y [SHA256SUMS](SHA256SUMS).
- [Comparaciones de calibración](evidencia/tables/comparaciones.csv).
- [Informe estadístico original](evidencia/66-calibration-original-report.json).
- [Costos por servicio hasta la eliminación](evidencia/provider-billed-cost-final.json).
- [Comprobación del borrado](evidencia/workspaces-after-cleanup.json).

Para descargar el ZIP desde GitHub, abrir su enlace y usar **Download raw file**.
La descarga requiere acceso al repositorio. También permanece disponible la
[copia privada del propietario en Drive](https://drive.google.com/file/d/19T-76f8qSPomd0IH3zewNAxdvZ9R7Hq2/view).

El ZIP tiene **6.623.244 bytes y 519 archivos**. SHA-256:

```text
a11287ecc300cde4a7e1e558fbea46f795a1e112b7db390eb72d1e7428fe4a98
```

Se publica intacto el paquete entregado antes de esta autorización. Sus informes
describen correctamente el estado de aquel momento, cuando las evidencias aún no
se habían subido a GitHub. Los informes legibles de esta carpeta incorporan una
nota de publicación; no se cambiaron las mediciones ni las conclusiones.

## Identidad de lo ensayado

- Rama: `executive/etapa-2d4`.
- Base aprobada: `a7a635aa01f52470645fa959d5848c2976f425eb`.
- **Código desplegado y ensayado:** `59a7b41b3239c37ef6ebb0684859e58198a40a66`.
- Árbol de ese código: `ce8695d33fff24782339cef6f5447b51a7e1b353`.
- El commit que publica esta carpeta es documental y posterior al ensayo.
  No debe presentarse como una revisión de código reensayada.

## Resultado y cierre

La comprobación funcional conservó 400 fechas, coincidió exactamente con Revenue
en el conjunto sintético y recalculó con el acceso operativo revocado. Las
13 huellas de tablas controladas quedaron iguales.

Se ejecutaron 300 pares de controles, nueve operaciones y 16.200 latencias.
Ninguna operación cumplió todos los requisitos de calibración. Por protocolo no
se iniciaron los brazos de captura bajo carga ni los perfiles superiores.
`active` dentro de `kind=calibration` es **un segundo control sin trabajo de
Executive**, no una captura activa.

El ensayo terminó a las 21:58:00 UTC y el proyecto fue eliminado a las
22:02:45 UTC del 23/12/2026, 44 minutos y 38 segundos después de la contratación.
El token temporal fue revocado. El inventario posterior muestra cero proyectos
en el workspace del laboratorio. No hubo modificaciones de producción.

Factura Hobby pagada: **USD 5**. Utilización registrada de recursos hasta el
borrado: aproximadamente USD 0,00598, incluida en el plan; no se suma otra vez.
La facturación puede consolidarse posteriormente.

La cancelación de renovación **no está acreditada**. El propietario debe
verificarla únicamente en **Xenia Executive Lab 2D4 → Billing → Active Plan →
Cancel Plan**. Borrar servicios no cancela una suscripción. El acceso disponible
rechazó la consulta detallada de suscripciones y no permite cancelarlas.

No se habilita el piloto, no se inicia 2D.5, no se contratan recursos y no se
modifican main, reglas económicas, servicios ni configuraciones operativas.
