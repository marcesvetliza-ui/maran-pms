$ErrorActionPreference='Stop'
function Test-MaranConnectorCommand([string]$command,[string]$target) {
 if(!$command -or $command -match '(?i)(?:^|\s)-(?:Install|Command|EncodedCommand|c|enc)(?:\s|$)'){return $false}
 return $command -match ('(?i)(?:^|\s)-File\s+"'+[Regex]::Escape($target)+'"(?:\s|$)')
}
$updateMutex=$null;$ownsUpdate=$false
try {
 $folder=Join-Path $env:LOCALAPPDATA 'Maran\Impresoras'
 $target=Join-Path $folder 'Conector.ps1'
 $source=Join-Path $PSScriptRoot 'Conector.ps1'
 if(!(Test-Path -LiteralPath $source)){throw 'Extrae TODOS los archivos del ZIP y ejecuta Actualizar.cmd desde esa carpeta.'}
 if(!(Test-Path -LiteralPath $target) -or !(Test-Path -LiteralPath (Join-Path $folder 'credencial.xml'))){throw 'No hay un conector instalado y vinculado para este usuario. Usa Instalar.cmd para la instalacion inicial.'}
 $expected='517a8881e5721d11bc8b00222914f5761e934fbc28c7d0ad1a13c503682b9257'
 if((Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()-ne $expected){throw 'El archivo nuevo no coincide con esta actualizacion. Descarga nuevamente el ZIP completo.'}
 $installed=(Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash.ToLowerInvariant()
 if(@('3142b7485216f2698cad2e360bf4befd1f611df05506363abb20b9aeafb662b8',$expected)-notcontains $installed){throw 'El conector instalado tiene otra version o fue modificado. Se conserva sin cambios.'}
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 $updateMutex=New-Object Threading.Mutex($false,('Global\MaranPrinterUpdate-'+$sid))
 try{$ownsUpdate=$updateMutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$ownsUpdate=$true}
 if(!$ownsUpdate){throw 'Ya hay una actualizacion en curso.'}
 $matching=@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'"|Where-Object{$_.ProcessId-ne $PID -and (Test-MaranConnectorCommand $_.CommandLine $target)})
 foreach($candidate in $matching){
  $owner=Invoke-CimMethod -InputObject $candidate -MethodName GetOwnerSid
  if($owner.ReturnValue-ne 0 -or $owner.Sid-ne $sid){throw 'No se pudo confirmar el propietario del conector. No se detuvo ningun proceso.'}
 }
 foreach($candidate in $matching){Stop-Process -Id $candidate.ProcessId -Force;Wait-Process -Id $candidate.ProcessId -Timeout 10 -ErrorAction SilentlyContinue}
 $staged=$target+'.actualizacion'
 Copy-Item -LiteralPath $source -Destination $staged -Force
 [IO.File]::Replace($staged,$target,$target+'.anterior.bak')
 $launchArguments='-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$target+'"'
 Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $launchArguments -WorkingDirectory $folder -WindowStyle Hidden
 Write-Host 'Conector actualizado y abierto. Se conservaron la vinculacion y el historial.'
 Write-Host 'Volve al PMS y pulsa Actualizar estado. Proba un destino por vez y verifica el papel.'
 Write-Host 'Los trabajos inciertos requieren revision antes de repetir como COPIA.'
} catch {Write-Host ('No se completo la actualizacion: '+$_.Exception.Message);exit 1}
finally {if($ownsUpdate){$updateMutex.ReleaseMutex()};if($updateMutex){$updateMutex.Dispose()}}
