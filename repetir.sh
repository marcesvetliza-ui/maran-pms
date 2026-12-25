#!/bin/sh
set -eu
umask 077
here=$(pwd)
export TMPDIR="$here"
work=$(mktemp -d "$here/repeticion.XXXXXX")
echo "Copia descartable en $work"
cp -R G4 "$work/"
cd "$work/G4"
python3 -IB src/armar.py
cmp ../Xenia_Executive_2G_4.html "$here/Xenia_Executive_2G_4.html"
cp ../Xenia_Executive_2G_4.html ../Xenia_Executive_2F_1.html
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
cp -R "$here/A21" ../
cd ../A21
python3 -B pruebas.py >../normal.txt
python3 -OB pruebas.py >../optimizado.txt
cmp ../normal.txt ../optimizado.txt
cmp ../normal.txt "$here/logs/a21.txt"
echo "OK reconstrucción HTML, grupos, A2.1 normal y -O"
