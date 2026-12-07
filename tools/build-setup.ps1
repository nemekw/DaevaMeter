param()
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Split-Path -Parent $PSScriptRoot))
$nodeTool = (Get-Command node -ErrorAction Stop).Source
$goTool = (Get-Command go -ErrorAction Stop).Source
function Run-Checked([string]$File, [string[]]$Arguments) { & $File @Arguments; if ($LASTEXITCODE -ne 0) { throw ('Command failed: ' + $File) } }
Push-Location $root
try {
  if (!(Test-Path -LiteralPath 'node_modules\@electron\asar')) { throw 'Run npm install --ignore-scripts (or pnpm install --frozen-lockfile --ignore-scripts) first.' }
  $version = (Get-Content -LiteralPath 'package.json' -Raw | ConvertFrom-Json).version
  if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid package version.' }
  Run-Checked $nodeTool @('tools/prepare-icon.cjs')
  Push-Location 'capture'
  try { Run-Checked $goTool @('test','./...'); Run-Checked $goTool @('build','-buildvcs=false','-trimpath','-ldflags','-s -w','-o','../bin/a2cap.exe','.') } finally { Pop-Location }
  $payload = & $nodeTool 'tools/build-payload.mjs'
  if ($LASTEXITCODE -ne 0) { throw 'App archive packaging failed.' }
  $payload = [IO.Path]::GetFullPath([string]$payload)
  if (!$payload.StartsWith((Join-Path $root 'build\payload-'), [StringComparison]::OrdinalIgnoreCase)) { throw 'Unexpected payload path.' }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = Join-Path $root 'installer\payload\app.zip'
  if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip }
  [IO.Compression.ZipFile]::CreateFromDirectory($payload, $zip, [IO.Compression.CompressionLevel]::Optimal, $false)
  $output = Join-Path $root ('build\DaevaMeter-Setup-' + $version + '.exe')
  $builder = Join-Path $root 'build\resource-helper.exe'
  Push-Location 'installer'
  try {
    Run-Checked $goTool @('test','./...')
    Run-Checked $goTool @('build','-buildvcs=false','-trimpath','-ldflags',('-H windowsgui -s -w -X main.version=' + $version),'-o',$builder,'.')
  } finally { Pop-Location }
  Copy-Item -LiteralPath $builder -Destination $output -Force
  $branding = Start-Process -FilePath $builder -ArgumentList @('/brand-setup',('"' + $output + '"')) -WindowStyle Hidden -PassThru -Wait
  if ($branding.ExitCode -ne 0) { throw 'Could not embed installer resources.' }
  $report = [ordered]@{ version=$version; sha256=(Get-FileHash -LiteralPath $output -Algorithm SHA256).Hash.ToLowerInvariant(); builtAt=[DateTime]::UtcNow.ToString('o') }
  [IO.File]::WriteAllText(($output + '.build.json'), ($report | ConvertTo-Json))
  Write-Output ('Built and checked: ' + $output)
} finally { Pop-Location }
