# ---------------------------------------------------------------------------
# app-icon.ps1 - trouve le logo d'une application du Microsoft Store
# (Claude, Affinity...). Ces applications n'ont pas de .exe accessible :
# leur logo est une image PNG rangee dans leur dossier d'installation et
# declaree dans le fichier AppxManifest.xml.
#
# Entree  : -AppId "Famille_du_paquet!IdApplication" (donne par Get-StartApps)
#           ou -ExePath "C:\Program Files\WindowsApps\...\claude.exe"
#           ou -Name "Claude" pour chercher un paquet par son nom
# Sortie  : ligne 1 = l'AppId pour lancer l'app (Famille!Id)
#           ligne 2 = le chemin complet du meilleur PNG (absente si introuvable)
# ---------------------------------------------------------------------------
param(
  [string]$AppId = '',
  [string]$Name = '',
  [string]$ExePath = ''
)
$ErrorActionPreference = 'SilentlyContinue'

$package = $null
$appName = ''
if ($AppId -like '*!*') {
  $family, $appName = $AppId -split '!', 2
  $package = Get-AppxPackage | Where-Object { $_.PackageFamilyName -eq $family } | Select-Object -First 1
}
# Un .exe rangé dans WindowsApps appartient à un paquet du Store.
if (-not $package -and $ExePath -like '*\WindowsApps\*') {
  $package = Get-AppxPackage | Where-Object {
    $_.InstallLocation -and $ExePath.StartsWith($_.InstallLocation + '\', [StringComparison]::OrdinalIgnoreCase)
  } | Select-Object -First 1
}
if (-not $package -and $Name) {
  $package = Get-AppxPackage -Name "*$Name*" | Where-Object { -not $_.IsFramework } | Select-Object -First 1
}
if (-not $package) { exit 0 }

$root = $package.InstallLocation
[xml]$manifest = Get-Content -LiteralPath (Join-Path $root 'AppxManifest.xml') -Raw
$apps = @($manifest.Package.Applications.Application)
$app = $apps | Where-Object { $_.Id -eq $appName } | Select-Object -First 1
if (-not $app) { $app = $apps | Select-Object -First 1 }
Write-Output "$($package.PackageFamilyName)!$($app.Id)"

# Logos possibles, du plus adapte au moins adapte.
$visual = $app.VisualElements
$logos = @($visual.Square44x44Logo, $visual.Square150x150Logo, $manifest.Package.Properties.Logo) | Where-Object { $_ }

foreach ($logo in $logos) {
  $full = Join-Path $root $logo
  $dir = Split-Path $full
  $base = [IO.Path]::GetFileNameWithoutExtension($full)

  # Windows range plusieurs tailles : Logo.targetsize-256_altform-unplated.png,
  # Logo.scale-200.png... On garde la plus grande, sans fond de couleur si possible.
  $best = Get-ChildItem -LiteralPath $dir -Filter "$base*.png" | ForEach-Object {
    $size = 0
    if ($_.Name -match 'targetsize-(\d+)') { $size = [int]$Matches[1] }
    elseif ($_.Name -match 'scale-(\d+)') { $size = [int]$Matches[1] * 44 / 100 }
    if ($size -gt 256) { $size = 256 - ($size - 256) / 10 }   # inutile d'aller au-dela de 256 px
    if ($_.Name -match 'unplated') { $size += 1000 }           # fond transparent : prioritaire
    if ($_.Name -match 'contrast') { $size -= 5000 }           # versions contraste eleve : a eviter
    [pscustomobject]@{ Path = $_.FullName; Score = $size }
  } | Sort-Object Score -Descending | Select-Object -First 1

  if ($best) { Write-Output $best.Path; exit 0 }
  if (Test-Path -LiteralPath $full) { Write-Output $full; exit 0 }
}
