$ErrorActionPreference='Stop'
$source=Join-Path $PSScriptRoot '../server/assets/printing/Conector.ps1'
$updater=Join-Path $PSScriptRoot '../server/assets/printing/Actualizar.ps1'
foreach($file in @($source,$updater)){
 $tokens=$null;$errors=$null;$ast=[Management.Automation.Language.Parser]::ParseFile((Resolve-Path $file),[ref]$tokens,[ref]$errors)
 if($errors.Count){throw ($errors|Out-String)}
 foreach($name in @('Save-Journal','Load-Journal','Test-MaranConnectorCommand')){
  $part=$ast.Find({param($n)$n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name-eq $name},$true)
  if($part){Invoke-Expression $part.Extent.Text}
 }
}
$directory=Join-Path ([IO.Path]::GetTempPath()) ('maran-native-journal-'+[Guid]::NewGuid())
New-Item -ItemType Directory -Path $directory|Out-Null
$journalFile=Join-Path $directory 'test.dat'
try{
 $id=[Guid]::NewGuid().ToString()
 foreach($phase in @('claim','claimed','sending','result')){
  Save-Journal ([pscustomobject]@{phase=$phase;requestId=$id;job=@{id=$id;ticket='SYNTHETIC TEST - NEVER PRINT'}})
  $loaded=Load-Journal
  if($loaded.phase-ne $phase -or $loaded.requestId-ne $id){throw 'La fase guardada no coincide'}
 }
 if([IO.File]::ReadAllText($journalFile).Contains('SYNTHETIC TEST')){throw 'El diario contiene texto plano'}
 $replacement=Join-Path $directory 'replacement';$backup=Join-Path $directory 'backup'
 foreach($text in @('first','second')){
  [IO.File]::WriteAllText($replacement,$text)
  [IO.File]::Replace($replacement,$journalFile,$backup)
  if([IO.File]::ReadAllText($journalFile)-ne $text){throw 'La actualizacion atomica fallo'}
 }
 $target='C:\Users\Prueba\AppData\Local\Maran\Impresoras\Conector.ps1'
 if(!(Test-MaranConnectorCommand ('powershell.exe -NoProfile -File "'+$target+'"') $target)){throw 'No reconoce su propio conector'}
 foreach($command in @('powershell.exe -File "C:\Otro\Conector.ps1"',('powershell.exe -File "'+$target+'" -Install'),'powershell.exe -Command "Write-Host test"',('powershell.exe -Command ''echo -File "'+$target+'"'''),('powershell.exe -Command "echo -File '+$target+'"'))){
  if(Test-MaranConnectorCommand $command $target){throw 'Se selecciono un proceso ajeno o un instalador'}
 }
 $sourceHash=(Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
 if(![IO.File]::ReadAllText((Resolve-Path $updater)).Contains($sourceHash)){throw 'El actualizador no corresponde al conector distribuido'}
 Write-Output 'Native journal replacements, recovery phases, updater integrity and targeted process selection passed; no printers or device credentials used.'
}finally{Remove-Item -LiteralPath $directory -Recurse -Force}
