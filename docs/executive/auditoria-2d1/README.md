# Auditoría de Executive 2D.1

Ensayo sintético del commit [e8b8cee](../../../server/executive/RESULTADOS-2D1.md). El SHA completo está en `commit.txt`. Ver [procedimiento del laboratorio](../../../server/executive/ORIGEN-2D1.md). Para usar la configuración de tipos adicional, copiar `tsconfig.executive-lab.json` a la raíz de una copia de trabajo.

[Registros](logs/) · [Informe JSON](report.json) · [Operaciones](operaciones.csv) · [Procesos](procesos.csv)

Desde este directorio, con Bash, Node 24 y Python 3, se pueden verificar los archivos y regenerar las tablas sin PostgreSQL. El código de salida 2 del evaluador indica que se incumplió el objetivo de latencia en 51 de 84 comparaciones. El piloto sigue bloqueado.

```bash
set -e
sha256sum -c SHA256SUMS
dir=$(mktemp -d)
cp -r logs "$dir/"
status=0
node ../../../server/executive/d1-report.mjs logs/experiment.log >"$dir/report.json" || status=$?
test "$status" = 2
cmp report.json "$dir/report.json"
python3 exportar.py "$dir"
cmp operaciones.csv "$dir/operaciones.csv"
cmp procesos.csv "$dir/procesos.csv"
```
