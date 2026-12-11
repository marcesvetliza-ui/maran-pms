param([switch]$Install)
$ErrorActionPreference = 'Stop'
$base = 'https://maranpms.com.ar/api/kitchen-printing/agent'
$folder = Join-Path $env:LOCALAPPDATA 'Maran\Impresoras'
New-Item -ItemType Directory -Force -Path $folder | Out-Null
$credentialFile = Join-Path $folder 'credencial.xml'
$journalFile = Join-Path $folder 'trabajo.dat'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
function Request($route,$body,$bearer) {
 $request = [Net.HttpWebRequest]::Create($base+$route)
 $request.Method='POST'; $request.ContentType='application/json'; $request.AllowAutoRedirect=$false
 $request.Timeout=15000; $request.ReadWriteTimeout=15000
 if($bearer){$request.Headers['Authorization']='Bearer '+$bearer}
 $bytes=[Text.Encoding]::UTF8.GetBytes(($body|ConvertTo-Json -Depth 20 -Compress))
 $request.ContentLength=$bytes.Length
 $stream=$request.GetRequestStream();try{$stream.Write($bytes,0,$bytes.Length)}finally{$stream.Dispose()}
 $response=$request.GetResponse();try{$reader=New-Object IO.StreamReader($response.GetResponseStream());try{return ($reader.ReadToEnd()|ConvertFrom-Json)}finally{$reader.Dispose()}}finally{$response.Dispose()}
}
if($Install){
 $target=Join-Path $folder 'Conector.ps1'
 if([IO.Path]::GetFullPath($PSCommandPath)-ne[IO.Path]::GetFullPath($target)){Copy-Item -LiteralPath $PSCommandPath -Destination $target -Force}
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 & icacls.exe $folder /inheritance:r /grant:r "*${sid}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
 if($LASTEXITCODE-ne 0){throw 'No se pudieron proteger los archivos del conector.'}
 $code=(Read-Host 'Codigo de vinculacion del PMS (vence en 10 minutos)').Trim().ToUpperInvariant()
 $pair=Request '/pair' @{code=$code;name=$env:COMPUTERNAME} $null
 $secret=ConvertTo-SecureString $pair.token -AsPlainText -Force
 $credential=New-Object Management.Automation.PSCredential($pair.id,$secret)
 $newCredential=$credentialFile+'.new'
 $credential|Export-Clixml -LiteralPath $newCredential
 if(Test-Path -LiteralPath $credentialFile){[IO.File]::Replace($newCredential,$credentialFile,[System.Management.Automation.Language.NullString]::Value)}else{[IO.File]::Move($newCredential,$credentialFile)}
 $shell=New-Object -ComObject WScript.Shell
 $shortcut=$shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Maran Impresoras.lnk'))
 $shortcut.TargetPath=Join-Path $PSHOME 'powershell.exe'
 $shortcut.Arguments='-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "'+$target+'"'
 $shortcut.WorkingDirectory=$folder;$shortcut.WindowStyle=7;$shortcut.Save()
 Start-Process -FilePath $shortcut.TargetPath -ArgumentList $shortcut.Arguments -WindowStyle Hidden
 Write-Host 'Conector instalado y abierto. Volve al PMS para comprobar las impresoras.'
 exit
}
if(!(Test-Path -LiteralPath $credentialFile)){throw 'Ejecutar primero Instalar.cmd.'}
$credential=Import-Clixml -LiteralPath $credentialFile
$token=$credential.GetNetworkCredential().Password
$journalFile=Join-Path $folder ('trabajo-'+$credential.UserName+'.dat')
$mutex=New-Object Threading.Mutex($false,('Global\MaranPrinter-'+$credential.UserName))
try{$owns=$mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$owns=$true}
if(!$owns){$mutex.Dispose();exit}
function Save-Journal($value){
 $serialized=$value|ConvertTo-Json -Depth 20 -Compress
 $encrypted=ConvertFrom-SecureString (ConvertTo-SecureString $serialized -AsPlainText -Force)
 $bytes=[Text.Encoding]::UTF8.GetBytes($encrypted)
 $temp=$journalFile+'.new';$fs=New-Object IO.FileStream($temp,[IO.FileMode]::Create,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try{$fs.Write($bytes,0,$bytes.Length);$fs.Flush($true)}finally{$fs.Dispose()}
 if(Test-Path -LiteralPath $journalFile){[IO.File]::Replace($temp,$journalFile,[System.Management.Automation.Language.NullString]::Value)}else{[IO.File]::Move($temp,$journalFile)}
}
function Load-Journal {
 if(!(Test-Path -LiteralPath $journalFile)){return $null}
 $secure=ConvertTo-SecureString ([IO.File]::ReadAllText($journalFile))
 $plain=(New-Object Management.Automation.PSCredential('journal',$secure)).GetNetworkCredential().Password
 return ($plain|ConvertFrom-Json)
}
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class MaranRawPrinter {
 [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct DOCINFO { [MarshalAs(UnmanagedType.LPWStr)] public string name; [MarshalAs(UnmanagedType.LPWStr)] public string output; [MarshalAs(UnmanagedType.LPWStr)] public string type; }
 [DllImport("winspool.drv",EntryPoint="OpenPrinterW",CharSet=CharSet.Unicode,SetLastError=true)] static extern bool OpenPrinter(string name,out IntPtr printer,IntPtr defaults);
 [DllImport("winspool.drv",SetLastError=true)] static extern bool ClosePrinter(IntPtr printer);
 [DllImport("winspool.drv",EntryPoint="StartDocPrinterW",CharSet=CharSet.Unicode,SetLastError=true)] static extern int StartDocPrinter(IntPtr printer,int level,ref DOCINFO info);
 [DllImport("winspool.drv",SetLastError=true)] static extern bool EndDocPrinter(IntPtr printer);
 [DllImport("winspool.drv",SetLastError=true)] static extern bool StartPagePrinter(IntPtr printer);
 [DllImport("winspool.drv",SetLastError=true)] static extern bool EndPagePrinter(IntPtr printer);
 [DllImport("winspool.drv",SetLastError=true)] static extern bool WritePrinter(IntPtr printer,byte[] bytes,int count,out int written);
 public static int Send(string name,string job,string text) {
  IntPtr printer; if(!OpenPrinter(name,out printer,IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error());
  try { var info=new DOCINFO{name="Maran "+job,output=null,type="RAW"}; int spool=StartDocPrinter(printer,1,ref info); if(spool<=0)throw new Win32Exception(Marshal.GetLastWin32Error());
   if(!StartPagePrinter(printer))throw new Win32Exception(Marshal.GetLastWin32Error());
   byte[] bytes=Encoding.ASCII.GetBytes(text);int written;
   if(!WritePrinter(printer,bytes,bytes.Length,out written)||written!=bytes.Length)throw new Win32Exception(Marshal.GetLastWin32Error());
   if(!EndPagePrinter(printer)||!EndDocPrinter(printer))throw new Win32Exception(Marshal.GetLastWin32Error());
   return spool;
  }finally{ClosePrinter(printer);}
 }
}
'@
function Mark-PrintAttempt($id){
 if($id -notmatch '^[a-fA-F0-9-]{36}$'){throw 'Identificador de trabajo invalido.'}
 $directory=Join-Path $folder 'historial';New-Item -ItemType Directory -Force -Path $directory|Out-Null
 $record=Join-Path $directory ($id+'.dat')
 if(Test-Path -LiteralPath $record){return $false}
 $fs=New-Object IO.FileStream($record,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
 try{$bytes=[Text.Encoding]::UTF8.GetBytes([DateTime]::UtcNow.ToString('o'));$fs.Write($bytes,0,$bytes.Length);$fs.Flush($true)}finally{$fs.Dispose()}
 return $true
}
function Get-LocalPrinterNames {return @([Drawing.Printing.PrinterSettings]::InstalledPrinters|ForEach-Object{[string]$_})}
function Send-PrintTicket($printer,$job,$ticket){return [MaranRawPrinter]::Send($printer,$job,$ticket)}
$allowed=@(('EPSON TM-U220 - COCINA FR'+[char]0xCD+'A'),'EPSON TM-U220 - COCINA CALIENTE','Maran_Barra')
try{
 while($true){
  try{
   if((Import-Clixml -LiteralPath $credentialFile).UserName-ne $credential.UserName){break}
   $state=Load-Journal
   if($state -and $state.phase-eq 'sending'){
    $state=[pscustomobject]@{phase='result';job=$state.job;requestId=$state.requestId;result=@{requestId=$state.requestId;status='uncertain';spoolId=0;detail='El conector se interrumpio durante el envio. Revisar papel.'}}
    Save-Journal $state
   }
   if($state -and $state.phase-eq 'result'){
    $null=Request ('/jobs/'+$state.job.id+'/result') $state.result $token
    Remove-Item -LiteralPath $journalFile -Force
    continue
   }
   if(!$state){$state=[pscustomobject]@{phase='claim';requestId=[Guid]::NewGuid().ToString()};Save-Journal $state}
   if($state.phase-eq 'claim'){
    $printers=@(Get-LocalPrinterNames)
    $response=Request '/claim' @{requestId=$state.requestId;printers=$printers} $token
    if(!$response.job){Remove-Item -LiteralPath $journalFile -Force;Start-Sleep -Seconds 2;continue}
    $state=[pscustomobject]@{phase='claimed';requestId=$state.requestId;job=$response.job};Save-Journal $state
   }
   if($state.phase-eq 'claimed'){
    $state.phase='sending';Save-Journal $state
    $result=@{requestId=$state.requestId;status='uncertain';spoolId=0;detail='No se pudo confirmar el envio. Revisar papel.'}
    try{
     if($allowed -notcontains $state.job.printer){throw 'Destino no autorizado.'}
     if($state.job.ticket.Length-gt 120000){throw 'Ticket demasiado extenso.'}
     if(!(Mark-PrintAttempt $state.job.id)){throw 'Este trabajo ya tiene un intento local. Revisar papel; no se reenvia.'}
     $null=Request ('/jobs/'+$state.job.id+'/begin') @{requestId=$state.requestId} $token
     $spool=Send-PrintTicket $state.job.printer $state.job.id $state.job.ticket
     $result=@{requestId=$state.requestId;status='spooled';spoolId=$spool;detail='Aceptado por la cola de Windows. Verificar papel en la impresora.'}
    }catch{$result.detail='Envio sin confirmar: '+($_.Exception.Message.Substring(0,[Math]::Min(350,$_.Exception.Message.Length)))}
    $state=[pscustomobject]@{phase='result';requestId=$state.requestId;job=$state.job;result=$result};Save-Journal $state
   }
  }catch{
   $message=[DateTime]::UtcNow.ToString('o')+' '+$_.Exception.Message
   try{Add-Content -LiteralPath (Join-Path $folder 'conector.log') -Value $message}catch{}
   Start-Sleep -Seconds 5
  }
 }
}finally{if($owns){$mutex.ReleaseMutex()};$mutex.Dispose()}
