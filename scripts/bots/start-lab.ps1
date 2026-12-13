param([ValidateSet('start','status','stop')][string]$Action='start')
$ErrorActionPreference='Stop'
$repo=(Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$out=Join-Path $repo 'artifacts/bot-lab'
[void][IO.Directory]::CreateDirectory($out)
$url='http://127.0.0.1:33560'
if($Action -eq 'status'){Invoke-RestMethod "$url/status.json" -TimeoutSec 3 | ConvertTo-Json -Depth 7;exit}
function Find-Lab {
    $line=Get-NetTCPConnection -LocalPort 33560 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if($line){
        $process=Get-CimInstance Win32_Process -Filter ("ProcessId=" + $line.OwningProcess)
        if($line.LocalAddress -ne '127.0.0.1' -or $process.CommandLine -notmatch 'replay_lab\.py'){throw 'Port 33560 belongs to another application.'}
        return $process.ProcessId
    }
}
$running=Find-Lab
if($Action -eq 'stop'){
    if($running){
        [IO.File]::WriteAllText((Join-Path $out 'stop.request'),'stop')
        Write-Output "Stopping local replay lab (PID $running)."
    }
    exit
}
if($running){Write-Output "Local replay lab PID $running at $url";exit}
$configPath=Join-Path $out 'local-settings.json'
$cfg=if(Test-Path -LiteralPath $configPath){Get-Content -Raw -LiteralPath $configPath | ConvertFrom-Json}else{@{}}
$inputs=@(Join-Path $repo 'replays')
[void][IO.Directory]::CreateDirectory($inputs[0])
if($env:DUSTII_DEMOS){$inputs+=@($env:DUSTII_DEMOS -split ';')}
if($cfg.inputs){$inputs+=@($cfg.inputs)}
$inputs=@($inputs | Select-Object -Unique)
$maps=$env:PERF_MAP_ROOT
if(!$maps){$maps=$cfg.maps}
if(!$maps){$maps=Join-Path $repo 'maps-v1';if(!(Test-Path (Join-Path $maps 'catalog.json'))){$maps=Join-Path $repo 'artifacts/performance-maps/maps-v1'}}
if($cfg.parser){$env:PYTHONPATH=(@($cfg.parser,$env:PYTHONPATH) | Where-Object {$_}) -join ';'}
if(!$env:DUSTII_CAMERA_WEIGHTS -and $cfg.weights){$env:DUSTII_CAMERA_WEIGHTS=$cfg.weights}
if(!$env:DUSTII_CAMERA_REHEARSAL -and $cfg.rehearsal){$env:DUSTII_CAMERA_REHEARSAL=$cfg.rehearsal}
$env:POLARS_MAX_THREADS='2'
$env:RAYON_NUM_THREADS='2'
$env:PYTHONIOENCODING='utf-8'
$python=if($cfg.python){$cfg.python}else{(& py -3 -c 'import sys; print(sys.executable)').Trim()}
$arguments=@((Join-Path $PSScriptRoot 'replay_lab.py'),'--watch','--maps',$maps,'--inputs')+$inputs
$quoted=@($arguments | ForEach-Object {'"'+$_+'"'})
$p=Start-Process -FilePath $python -WorkingDirectory $repo -ArgumentList $quoted -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $out 'watch.log') -RedirectStandardError (Join-Path $out 'watch-error.log')
for($i=0;$i -lt 30;$i++){
    if($p.HasExited){throw 'Replay lab failed to start. See artifacts/bot-lab/watch-error.log.'}
    try{$null=Invoke-WebRequest "$url/" -UseBasicParsing -TimeoutSec 1;Write-Output "Local replay lab PID $($p.Id) at $url";exit}catch{Start-Sleep -Milliseconds 200}
}
throw 'Replay lab did not respond on localhost.'
