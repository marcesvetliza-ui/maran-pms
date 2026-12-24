from pathlib import Path
for test in ["bordes","ver","recorrer"]:
 print(test,flush=True)
 exec(compile(Path("pruebas",test+".py").read_text(),test,"exec"))
