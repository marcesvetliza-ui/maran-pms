#!/bin/sh
set -eu
umask 077
here=$(pwd)
work=$(mktemp -d "$here/ensayo.XXXXXXXX")
export TMPDIR="$work" PYTHONDONTWRITEBYTECODE=1
cp -R A22 regresion.py "$work/"
cd "$work"
for mode in -B -OB;do
 (python3 "$mode" regresion.py A22 && python3 "$mode" A22/pruebas.py && python3 "$mode" A22/limites.py) > "A22$mode.txt"
 cmp "A22$mode.txt" "$here/logs/A22$mode.txt"
done
cmp A22-B.txt A22-OB.txt
echo 'OK A2.2 normal y optimizado'
