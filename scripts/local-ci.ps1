<#
Local CI for Windows PowerShell 5.1 and PowerShell 7. It runs the same checks as scripts/local-ci.sh.
See docs/production/LOCAL_CI_GUIDE.md.

  powershell -ExecutionPolicy Bypass -File scripts/local-ci.ps1 [-Groups api,portal,flutter,repo,audit] [-SkipInstall] [-Strict]

-Strict: a mandatory step that could not run fails the run with exit status 3 (see scripts/local-ci.sh).

The default groups are api, portal, flutter and repo. `audit` needs the network, so it runs only when you name it.
Each step's output goes to .local/ci-logs/<step>.log. A step that cannot run is reported as SKIP, never as a pass.
The exit status is 1 when any step failed.
#>
param([string[]]$Groups = @('api', 'portal', 'flutter', 'repo'), [switch]$SkipInstall, [switch]$Strict)
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$logs = Join-Path $root '.local\ci-logs'
New-Item -ItemType Directory -Force $logs | Out-Null
# With -File, `-Groups api,repo` arrives as one string.
$Groups = @($Groups | ForEach-Object { $_ -split ',' } | ForEach-Object { $_.Trim() } | Where-Object { $_ })
if ($Groups -contains 'all') { $Groups = @('api', 'portal', 'flutter', 'repo', 'audit') }
foreach ($g in $Groups) { if (@('api', 'portal', 'flutter', 'repo', 'audit') -notcontains $g) { Write-Error "unknown group: $g"; exit 2 } }
$script:results = New-Object System.Collections.Generic.List[string]
$script:failed = $false
$script:missing = $false

function Invoke-Step([string]$Name, [string]$Directory, [string]$Command, [hashtable]$Environment = @{}) {
  $log = Join-Path $logs "$Name.log"
  $started = Get-Date
  Write-Host -NoNewline ('{0,-34} ' -f $Name)
  $saved = @{}
  foreach ($k in $Environment.Keys) { $saved[$k] = [Environment]::GetEnvironmentVariable($k); [Environment]::SetEnvironmentVariable($k, $Environment[$k]) }
  Push-Location $Directory
  try {
    # cmd.exe runs the command so that native stderr is captured as text, not as PowerShell errors.
    & cmd.exe /d /c "$Command > `"$log`" 2>&1"
    $code = $LASTEXITCODE
  } finally {
    Pop-Location
    foreach ($k in $saved.Keys) { [Environment]::SetEnvironmentVariable($k, $saved[$k]) }
  }
  $seconds = [int]((Get-Date) - $started).TotalSeconds
  if ($code -eq 0) { $script:results.Add("PASS  $Name (${seconds}s)"); Write-Host 'PASS'; return $true }
  $script:results.Add("FAIL  $Name (${seconds}s) -> .local/ci-logs/$Name.log"); $script:failed = $true; Write-Host "FAIL (see .local/ci-logs/$Name.log)"; return $false
}
function Skip-Step([string]$Name, [string]$Why, [switch]$Optional) {
  if ($Strict -and -not $Optional) { $script:missing = $true; $script:results.Add("SKIP! ${Name}: $Why (mandatory in -Strict)") } else { $script:results.Add("SKIP  ${Name}: $Why") }
  Write-Host ('{0,-34} SKIP ({1})' -f $Name, $Why)
}

& node -e 'process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)'
if ($LASTEXITCODE -ne 0) { Write-Error 'Node 22 or newer is required'; exit 2 }
$api = $Groups -contains 'api'; $portal = $Groups -contains 'portal'

if ($api -or $portal -or ($Groups -contains 'audit')) {
  if ($SkipInstall) { Skip-Step 'install' '-SkipInstall' -Optional } else { $null = Invoke-Step 'install' $root 'corepack pnpm install --frozen-lockfile' }
}
if ($api -or $portal) {
  $null = Invoke-Step 'prisma-validate' $root 'corepack pnpm db:validate'
  $null = Invoke-Step 'build' $root 'corepack pnpm build' @{ TAYARAK_API_ORIGIN = 'http://127.0.0.1:3001' }
  $null = Invoke-Step 'lint' $root 'corepack pnpm lint'
}
if ($api) {
  # The .env is read by Node, never loaded into this shell, and no value is printed.
  & node -e 'try { process.loadEnvFile(); } catch {} process.exit(process.env.DATABASE_URL && process.env.TEST_DATABASE_URL ? 0 : 1)'
  if ($LASTEXITCODE -ne 0) { Skip-Step 'api-database' 'DATABASE_URL and TEST_DATABASE_URL are not set' }
  else {
    $devChecked = Invoke-Step 'check-migrations-dev' $root 'node apps/api/scripts/check-migrations.mjs'
    $testChecked = Invoke-Step 'check-migrations-test' $root 'node apps/api/scripts/check-migrations.mjs --test'
    if ($devChecked -and $testChecked) {
      $null = Invoke-Step 'migrate-dev' $root 'corepack pnpm db:migrate'
      $null = Invoke-Step 'migrate-test' $root 'corepack pnpm db:migrate:test'
      $envs = @{}; if ($env:LOCAL_CI_SESSION_ROLE) { $envs['DB_SESSION_ROLE'] = $env:LOCAL_CI_SESSION_ROLE }
      $null = Invoke-Step 'api-tests' $root 'corepack pnpm test' $envs
      if (-not $env:ROLES_ADMIN_DATABASE_URL) { Skip-Step 'db-roles-probe' 'ROLES_ADMIN_DATABASE_URL is not set; test/db-roles.test.mjs skipped its probe' }
    } else { Skip-Step 'migrate-and-test' 'a migration check failed, so nothing was migrated' }
  }
} elseif ($portal) {
  $null = Invoke-Step 'portal-tests' $root 'corepack pnpm --filter @tayarak/admin test'
}
if ($Groups -contains 'flutter') {
  $fl = if ($env:FLUTTER) { $env:FLUTTER } else { (Get-Command flutter -ErrorAction SilentlyContinue).Source }
  if (-not $fl) { Skip-Step 'flutter' 'flutter not found; set FLUTTER' }
  else {
    $dart = Join-Path (Split-Path -Parent $fl) 'dart'
    foreach ($p in @('packages\tayarak_api', 'apps\customer', 'apps\rider')) {
      $n = Split-Path -Leaf $p; $dir = Join-Path $root $p
      $null = Invoke-Step "flutter-$n-pub" $dir "`"$fl`" pub get --enforce-lockfile"
      $null = Invoke-Step "flutter-$n-format" $dir "`"$dart`" format --output=none --set-exit-if-changed lib test"
      $null = Invoke-Step "flutter-$n-analyze" $dir "`"$fl`" analyze --no-pub"
      $null = Invoke-Step "flutter-$n-test" $dir "`"$fl`" test --no-pub"
    }
  }
}
if ($Groups -contains 'repo') {
  $py = if ($env:PYTHON) { (Get-Command $env:PYTHON -ErrorAction SilentlyContinue).Source } else { (Get-Command python -ErrorAction SilentlyContinue).Source }
  if ($py) { $null = Invoke-Step 'repo-checks' $root "`"$py`" scripts/check_repo.py" } else { Skip-Step 'repo-checks' 'python not found' }
}
if ($Groups -contains 'audit') { $null = Invoke-Step 'audit-prod' $root 'corepack pnpm audit --prod --audit-level high' }

$head = (& git rev-parse --short HEAD 2>$null)
Write-Host ''
Write-Host ("Local CI summary ({0}, {1}):" -f (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'), $head)
foreach ($r in $script:results) { Write-Host "  $r" }
if ($Strict) {
  foreach ($g in @('android-bundle: not run here (mobile.yml)', 'container-images: not run here (images.yml)', 'gitleaks-osv-trivy: not run here (security.yml)')) { Write-Host "  BLOCKED $g" }
  Write-Host 'BLOCKED gates are release gates this script does not run. A strict PASS is local evidence, not GitHub CI.'
} else { Write-Host 'Not covered here: Android bundle build, container images and gitleaks. See docs/production/LOCAL_CI_GUIDE.md.' }
if ($script:failed) { exit 1 }
if ($script:missing) { Write-Host 'STRICT: a mandatory step was skipped'; exit 3 }
exit 0
