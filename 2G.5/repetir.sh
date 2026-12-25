#!/bin/sh
set -eu
umask 077
here=$(pwd)
work=$(mktemp -d "$here/ensayo.XXXXXXXX")
export TMPDIR="$work" PYTHONDONTWRITEBYTECODE=1
cp -R G5 regresion.cjs limites.cjs "$work/"
cd "$work"
node regresion.cjs G5 >e.txt
node limites.cjs G5 >>e.txt
cmp e.txt "$here/logs/e.txt"
cd G5
python3 -IB src/armar.py
cmp ../Xenia_Executive_2G_5.html "$here/Xenia_Executive_2G_5.html"
cp ../Xenia_Executive_2G_5.html ../Xenia_Executive_2F_1.html
node pruebas/logica.cjs
node verificar.cjs
node puente.cjs
python3 -IB pruebas/datos.py
node pruebas/referencia.cjs >pruebas/contraste.json
python3 -IB consulta.py
node economia.cjs
node prueba.cjs
node control.cjs
node grupos.cjs >../cantidades.csv
cmp ../cantidades.csv "$here/logs/grupos.csv"
echo 'OK reconstrucción HTML, comparación económica'
