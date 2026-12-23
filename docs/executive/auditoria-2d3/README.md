# Executive · Auditoría 2D.3 y revisión previa 2D.4

**2D.3** El laboratorio sintético no acreditó el margen de latencia del 5 %. El código del ensayo corresponde al [commit 7878c84](https://github.com/marcesvetliza-ui/maran-pms/commit/7878c848aaf52653f7ad7dbb0dc1b1b5ad7553e2).

[Resultados](../../../server/executive/RESULTADOS-2D3.md) · [Protocolo previo](../../../server/executive/PROTOCOLO-2D3.md) · [Método](../../../server/executive/METODO-2D3.md) · [Código](../../../server/executive/) · [Evidencias completas](evidencia/)

[Registro íntegro](evidencia/experiment.log) · [Informe JSON](evidencia/report.json) · [Comparaciones](evidencia/comparaciones.csv) · [Sensibilidad](evidencia/sensibilidad.csv) · [Operaciones](evidencia/operaciones.csv) · [Exposición](evidencia/exposicion.csv) · [Diagnóstico](evidencia/diagnostico.csv) · [Economía](evidencia/economia.csv)

Si GitHub omite la vista previa del registro por su tamaño, usar la descarga del archivo original.

**2D.4** La verificación previa detuvo el ensayo antes de crear recursos en Railway. El piloto sigue bloqueado.

[Informe de 2D.4](../revision-2d4/INFORME.md) · [Fuentes](../revision-2d4/fuentes.md) · [Verificación](../revision-2d4/verificacion.json)

## Verificación sin PostgreSQL

Usar Python 3 con NumPy 2.3.5. Ejecutar desde docs/executive/auditoria-2d3.

```bash
set -e
sha256sum -c SHA256SUMS
python3 verificar.py
dir=$(mktemp -d)
cp evidencia/{experiment.log,base-2d2.json} "$dir/"
python3 ../../../server/executive/d3-report.py "$dir"
for f in comparaciones.csv sensibilidad.csv economia.csv exposicion.csv diagnostico.csv operaciones.csv report.json; do cmp "$dir/$f" "evidencia/$f"; done
```

El informe de 2D.2 se incluye como base de proyección. El log smoke.log es la prueba técnica excluida. initial-types.log recoge el error inicial de tipos. Los datos de decisión proceden exclusivamente de experiment.log.

## Reproducción física

Desde la raíz de una copia aislada, copiar docs/executive/auditoria-2d3/tsconfig.executive-lab.json a la raíz y usar dependencias ya instaladas del proyecto. Mismos requisitos que PROTOCOLO-2D2.md, CPU lógicas 0–3, PostgreSQL 17.12 con pg_dump, Node 24.22.3, usuario sin privilegios. Establecer PG_BIN al directorio de binarios. No usar variables externas de conexión. El ejecutor de 2D.3 reutiliza d1.test.ts y habilita explícitamente la preparación de 2D.2 y sus procesos. No definir D3_SHORT. Sin otras compilaciones ni ensayos en paralelo.

```bash
set -e
lab_exec() {
  env -i PATH="$PG_BIN:$PATH" HOME=/tmp NODE_ENV=test XENIA_PG_BIN="$PG_BIN" "$@"
}
lab_exec npm run check
lab_exec node_modules/.bin/tsc -p tsconfig.executive-lab.json
lab_exec env EXECUTIVE_D2_TEST=1 EXECUTIVE_D3_TEST=1 node --import tsx --test --test-reporter=spec server/executive/d1.test.ts >experiment.log 2>&1
```

Combinar ese nuevo registro con base-2d2.json en otra carpeta y ejecutar d3-report.py pasando esa carpeta. La semilla del orden es 202703 más habitaciones, generador multiplicativo 16807 módulo 2147483647. El remuestreo usa NumPy default_rng, semilla 2703 más la longitud de agrupación. Se esperan diferencias de tiempos al repetir físicamente.
