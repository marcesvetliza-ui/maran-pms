# Comprobar la publicación de Maran

El repositorio contiene Maran y Xenia. Un cambio exclusivo de Xenia puede llegar
a `main` mientras Maran conserva otra revisión publicada y fijada en Railway.
La prueba de producción de Maran comprueba la publicación declarada en
`deployments/maran-production.json`; no afirma que todos los cambios de `main`
estén publicados en Maran.

La declaración identifica el servicio y origen permitidos y su SHA completo.
El comprobador exige exactamente esa revisión saludable, sin sustituirla por
la que responda el sitio. Las pruebas autenticadas se obtienen del mismo SHA
publicado para evitar exigir rutas de una versión posterior.

## Al publicar

1. Verificar la base aprobada y los controles de preparación y respaldo.
2. Publicar la revisión elegida y comprobarla en Railway.
3. Actualizar el SHA completo de la declaración en una entrega revisable.
4. Comprobar el workflow `Smoke Test — Producción` del cambio y conservar su
   resultado. Las pruebas generales de la rama siguen siendo independientes.

No hace falta publicar Maran cuando la entrega corresponde exclusivamente a
Xenia. Si se cambia su publicación sin actualizar la declaración, la comprobación
falla; no se acepta silenciosamente la revisión distinta.

En una ejecución manual puede indicarse `expected_revision` para comprobar un
SHA concreto. Se mantiene el mismo origen de Maran, la validación estricta y
la declaración obligatoria. Una comprobación manual no publica ni modifica el
sitio y no actualiza por sí sola la declaración.

Este cambio es de CI: no modifica versiones fijadas, variables, bases, módulos,
integraciones ni procesos operativos de ninguna instalación.
