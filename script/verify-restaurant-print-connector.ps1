$ErrorActionPreference='Stop'
$source=Join-Path $PSScriptRoot '../server/assets/printing/Conector.ps1'
$tokens=$null;$parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Resolve-Path $source),[ref]$tokens,[ref]$parseErrors)
if($parseErrors.Count){throw ($parseErrors|Out-String)}
$compiler=$ast.Find({param($n)$n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName()-eq 'Add-Type' -and $n.Extent.Text.Contains('-TypeDefinition')},$true)
Add-Type -TypeDefinition $compiler.CommandElements[-1].Value
$loop=$ast.Find({param($n)$n -is [Management.Automation.Language.WhileStatementAst] -and $n.Condition.Extent.Text-eq '$true'},$true)
if(!$loop){$loop=$ast.Find({param($n)$n -is [Management.Automation.Language.WhileStatementAst] -and $n.Extent.Text.StartsWith('while($true)')},$true)}
if(!$loop){throw 'No se encontro el bucle del conector'}
$body=$loop.Extent.Text.Replace('while($true)','while($iterations-- -gt 0)')
$tests=@('normal','lost-ack','crash-after-spool','crash-before-send','resume-claimed','resume-sending','restored-job','two-destinations','lost-begin')
foreach($scenario in $tests){
 & {
  param($scenario,$body)
  $h=@{journal=$null;claim=0;begin=0;prints=0;results=0;saveCrash=$false;ackLost=$false;seen=@{};outcomes=(New-Object 'Collections.Generic.List[string]')}
  $journalFile='mock-journal';$folder='mock-folder';$token='test-only';$iterations=16;$credential=[pscustomobject]@{UserName='fixture'}
  $cold='EPSON TM-U220 - COCINA FR'+[char]0xCD+'A'
  $allowed=@($cold,'EPSON TM-U220 - COCINA CALIENTE','Maran_Barra')
  $job=@{id='00000000-0000-4000-8000-000000000001';printer=$cold;ticket='PRUEBA - NO PREPARAR';claimId='00000000-0000-4000-8000-000000000002'}
  if($scenario-in @('resume-claimed','resume-sending')){$h.claim=1}
  if($scenario-eq 'resume-claimed'){$h.journal=@{phase='claimed';requestId=$job.claimId;job=$job}|ConvertTo-Json -Depth 15 -Compress}
  if($scenario-eq 'resume-sending'){$h.journal=@{phase='sending';requestId=$job.claimId;job=$job}|ConvertTo-Json -Depth 15 -Compress}
  function Import-Clixml {param($LiteralPath)return $credential}
  function Save-Journal($value){
   if($scenario-eq 'crash-after-spool' -and $value.phase-eq 'result' -and !$h.saveCrash){$h.saveCrash=$true;throw 'simulated disk failure after spool'}
   $h.journal=$value|ConvertTo-Json -Depth 20 -Compress
   if($scenario-eq 'crash-before-send' -and $value.phase-eq 'sending' -and !$h.saveCrash){$h.saveCrash=$true;throw 'simulated interruption before begin'}
  }
  function Load-Journal {if($h.journal){return $h.journal|ConvertFrom-Json};return $null}
  function Get-LocalPrinterNames {return $allowed}
  function Mark-PrintAttempt($id){if($h.seen.ContainsKey($id)){return $false};$h.seen[$id]=$true;return $true}
  function Send-PrintTicket($printer,$id,$ticket){$h.prints++;return 123}
  function Remove-Item {param($LiteralPath,[switch]$Force)$h.journal=$null}
  function Start-Sleep {param($Seconds)}
  function Add-Content {param($LiteralPath,$Value)}
  function Request($route,$request,$bearer){
   if($route-eq '/claim'){
    $limit=if($scenario-in @('restored-job','two-destinations')){2}else{1}
    if($h.claim-ge $limit){return @{job=$null}}
    $h.claim++;$next=$job.Clone();$next.claimId=$request.requestId
    if($scenario-eq 'two-destinations' -and $h.claim-eq 2){$next.id='00000000-0000-4000-8000-000000000003';$next.printer=$allowed[1]}
    return @{job=$next}
   }
   if($route.EndsWith('/begin')){$h.begin++;if($scenario-eq 'lost-begin'){throw 'simulated lost begin response'};return @{ok=$true}}
   if($route.EndsWith('/result')){
    $h.results++
    if($scenario-eq 'lost-ack' -and !$h.ackLost){$h.ackLost=$true;throw 'simulated lost acknowledgement'}
    $h.outcomes.Add($request.status);return @{ok=$true}
   }
   throw 'Unexpected route'
  }
  Invoke-Expression $body
  $expected=if($scenario-in @('crash-before-send','resume-sending','lost-begin')){0}elseif($scenario-eq 'two-destinations'){2}else{1}
  if($h.prints-ne $expected){throw ($scenario+': expected '+$expected+' physical calls, got '+$h.prints)}
  if($scenario-eq 'lost-ack' -and $h.results-ne 2){throw 'The result acknowledgement must retry without printing'}
  if($scenario-in @('crash-after-spool','crash-before-send','resume-sending','restored-job','lost-begin') -and $h.outcomes-notcontains 'uncertain'){throw ($scenario+': must report an uncertain outcome')}
  if($scenario-eq 'two-destinations' -and $h.outcomes.Count-ne 2){throw 'Both destinations must keep their outcomes'}
  Write-Output ('PASS '+$scenario)
 } $scenario $body
}
Write-Output 'Connector syntax, C# RAW wrapper and nine recovery scenarios passed. No printer or network accessed.'
& (Join-Path $PSScriptRoot 'test-restaurant-print-journal.ps1')
