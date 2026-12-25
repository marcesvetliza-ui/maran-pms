# Verificación privada

Desde la raíz extraída, ejecutar `python3 verificar.py` para validar la edición, con Python 3.10 o posterior. No requiere red. Los hashes detectan divergencias frente al manifiesto adjunto. No autentican por sí solos al emisor.

Para reproducir la demo en Linux usar una copia descartable de 08_demo. Desde esa copia ejecutar `TZ=America/Argentina/Cordoba sh repetir.sh`. Se usaron Node 24.24.0, Python 3.12.16, openpyxl y xlsxwriter. El registro de esta ejecución está en reproduccion.txt. La ruta temporal que aparece allí correspondía a una carpeta de ensayo. El script reconstruye y compara el HTML, comprueba los controles de grupos y compara las salidas de historia con y sin optimización. No repetir en el archivo de referencia porque el script crea una carpeta auxiliar.

La ejecución realizada para este consolidado no incluyó navegación en iPad, una nueva auditoría independiente de los contraejemplos ni pruebas de infraestructura. Ver 06_auditoria para el informe anterior y su evidencia.
