from pathlib import Path
for test in ['web','mesa','eco']:
 print(test,flush=True)
 exec(compile(Path(test+'.py').read_text(),test,'exec'))
