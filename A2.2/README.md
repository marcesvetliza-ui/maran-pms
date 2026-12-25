# Xenia Executive · A2.2 | Recuperación histórica
**Datos simulados · Revisión de laboratorio**

- [Dictamen y recuperación](Historia.md) · [Matriz H1–H6](Matriz.csv)
- [Código](A22/historia.py) · [Parche](A22.patch) · [Regresiones](regresion.py) · [Límites](A22/limites.py)
- [Antes](logs/antes-B.txt) · [Después](logs/A22-B.txt) · [Python optimizado](logs/A22-OB.txt)

Revisar primero la continuidad de generaciones y la autorización del origen. Sin calendario independiente no se detecta toda omisión inicial. La baja local de un lector no se propaga a otras instancias.

## Reproducción independiente
En copia descartable, entrar en la carpeta de esta entrega y ejecutar desde allí

    sha256sum -c SHA256SUMS
    sh repetir.sh

[Versiones](logs/versiones.txt) · [Notas de la entrega conjunta original](NotasEntregaOriginal.md). Esas notas describen el ZIP privado conjunto. En esta rama se separaron la matriz y el comando de reproducción por frente. Los parches se aplican desde la raíz de una copia de la [base original](https://github.com/marcesvetliza-ui/maran-pms/tree/3b04363d9b4022477796e1ebba769c2e087ce70a). La referencia de raíz es histórica. La entrega nueva está en esta carpeta. Sin integración ni autorización de piloto.
