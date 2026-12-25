# Xenia Executive · Auditoría de 2G.4 y A2.1

**DATOS SIMULADOS** · Laboratorio sin integración ni piloto.

- [Resumen de Dirección](Direccion.md) · [Guía en imagen](Guia.png) · [Capturas](capturas/)
- [HTML autónomo](Xenia_Executive_2G_4.html) · Descargar y abrir en un navegador local con JavaScript.
- [Auditoría de grupos](Auditoria.md) · [Código de la mesa](G4/src/mesa.js) · [Control independiente](G4/grupos.cjs) · [62 alternativas](logs/grupos.csv)
- [Dictamen A2.1](A21/Informe.md) · [Lector y restauración](A21/historia.py) · [Pruebas](A21/pruebas.py)
- [Reproducción](CONTINUAR.md) · [Resultados](logs/) · [Manifiesto](SHA256SUMS)
- [ZIP original en tres partes](paquete/) · [Referencia anterior separada](referencia/)

Base [868212e0](https://github.com/marcesvetliza-ui/maran-pms/tree/868212e0fa7334f8f0308ef9348c739f9ce8b7a2). El ZIP de 81 archivos contiene las 80 entradas verificables y el manifiesto. Este índice se agregó para la navegación en GitHub. La publicación no supone repetir los ensayos.

SHA-256 del ZIP  
`735755bda19e9806edeb684f98e31feb636984ed2c13a787be39bebebc0b6a79`

## Descarga y comprobación

Desde Code → Download ZIP se descargan todos los archivos de la rama. El ZIP generado por GitHub tendrá una huella distinta. No hace falta unir las partes para ejecutar las pruebas. Para reconstruir los bytes de la entrega original, desde la raíz extraída, en Linux o macOS:

```sh
cat paquete/Xenia_2G4_A21.zip.part0[012] > Xenia_2G4_A21.zip
```

En Windows, desde cmd:

```bat
copy /b paquete\Xenia_2G4_A21.zip.part00+paquete\Xenia_2G4_A21.zip.part01+paquete\Xenia_2G4_A21.zip.part02 Xenia_2G4_A21.zip
```

El manifiesto de la raíz verifica los archivos extraídos originales. El índice y la carpeta paquete se añadieron para distribuirlos.
