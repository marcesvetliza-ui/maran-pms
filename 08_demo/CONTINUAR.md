# Xenia Executive 2G.4 y A2.1 · Entrega local
DATOS SIMULADOS. Entrega cerrada para revisión. Nada programado ni publicado.

- Xenia_Executive_2G_4.html es autónomo. Abrir con navegador que admita JavaScript local. Si la vista previa lo bloquea, ver Guia.png, capturas/390-Optimo.png y Direccion.md.
- Auditoria.md describe la comparación y A21/Informe.md la recuperación. Fuentes nuevas en G4 y A21. La referencia intacta va comprimida por separado en referencia. Los resultados originales están en logs/original.txt y logs/antes.txt.
- En una copia extraída nueva, desde la raíz, usar sha256sum -c SHA256SUMS y sh repetir.sh. Se crea una carpeta auxiliar nueva. Se reconstruye la demo y se coteja byte a byte. Se usa el alias temporal heredado Xenia_Executive_2F_1.html solo para datos.py. Se comprueban los escenarios y se comparan CSV y salidas de A2.1 en Python normal y optimizado. Requiere Linux, Node 24, Python 3.12, zona argentina, openpyxl y xlsxwriter ya disponibles. Sin servicios.
- Solo historia, sin dependencias de terceros, desde la raíz en Linux, TMPDIR="$PWD" python3 -B A21/pruebas.py y TMPDIR="$PWD" python3 -OB A21/pruebas.py. El generador crea sus carpetas locales temporales y las retira al salir.
- Referencia previa opcional en extracción nueva, unzip -q referencia/Executive_2G3_A2.zip -d previo y luego (cd previo && sha256sum -c SHA256SUMS && sh repetir.sh). Para los dos fallos previos, TMPDIR="$PWD" python3 -IB antes.py desde la raíz.
- Navegación opcional en otra extracción descartable con Playwright instalado y /usr/bin/chromium. Definir HOME, TMPDIR, XDG_CACHE_HOME y XDG_CONFIG_HOME en una carpeta privada temporal, ejecutar python3 -IB final.py y python3 -IB comercial.py. Regeneran capturas en esa copia. La verificación del manifiesto corresponde a la extracción intacta.
- No hay conexión a Maran, captura, infraestructura, piloto, publicación ni trabajo de 2H. Esperar decisión del propietario.
