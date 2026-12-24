#!/bin/sh
set -eu
umask 077
here=$(pwd)
export TMPDIR="$here"
work=$(mktemp -d "$here/repeticion.XXXXXX")
echo "Copia descartable en $work"
cp -R G3 "$work/"
cd "$work/G3"
python3 -IB src/armar.py
cmp ../Xenia_Executive_2G_3.html "$here/Xenia_Executive_2G_3.html"
cp ../Xenia_Executive_2G_3.html ../Xenia_Executive_2F_1.html
node pruebas/logica.cjs
node verificar.cjs
node puente.cjs
python3 -IB pruebas/datos.py
node pruebas/referencia.cjs >pruebas/contraste.json
python3 -IB consulta.py
node economia.cjs
node prueba.cjs
node control.cjs
python3 -IB "$here/A2/historia.py" >../historia.txt
cmp ../historia.txt "$here/evidencias/a2.txt"
echo 'OK reconstrucción HTML y A2'
