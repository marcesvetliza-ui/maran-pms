set -eu
cd originales
(cd B1 && python3 -IB src/armar.py && node pruebas/logica.cjs && node verificar.cjs && node puente.cjs && python3 -IB pruebas/datos.py && node pruebas/referencia.cjs >pruebas/contraste.json && python3 -IB consulta.py)
(cd G1 && python3 -IB src/armar.py && node economia.cjs)
(cd G2 && python3 -IB src/armar.py && node prueba.cjs)
for i in Xenia*.html; do cmp "$i" "../base/$i"; echo "Idéntico $i"; done
