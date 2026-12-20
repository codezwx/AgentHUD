#requires -Version 7.4
param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+$')][string]$Version,
    [string]$Directory,
    [string]$BashPath,
    [string]$JqDirectory
)

$ErrorActionPreference = 'Stop'
$repoRoot = Split-Path -Parent $PSScriptRoot

if (!$BashPath) {
    if ($IsWindows) {
        $gitPath = (Get-Command git -CommandType Application).Source
        $gitRoot = Split-Path -Parent (Split-Path -Parent $gitPath)
        $BashPath = Join-Path $gitRoot 'bin/bash.exe'
        if (!(Test-Path -LiteralPath $BashPath)) { throw 'Git Bash not found. Pass -BashPath.' }
        if (!$JqDirectory -and !(Get-Command jq -CommandType Application -ErrorAction SilentlyContinue)) {
            $portableJq = Join-Path (Split-Path -Parent $gitRoot) 'jq'
            if (Test-Path -LiteralPath (Join-Path $portableJq 'jq.exe')) { $JqDirectory = $portableJq }
        }
    } else {
        $BashPath = (Get-Command bash -CommandType Application).Source
    }
}

# Keep the shell invocation ASCII. Bash reads the UTF-8 notes directly from disk.
$publishGitee = @'
set -euo pipefail
if command -v cygpath >/dev/null 2>&1; then
  set -o igncr
  export TMPDIR="$(cygpath -m "${TEMP:-/tmp}")"
fi
if [[ -n "$2" ]]; then
  jq_dir="$2"
  if command -v cygpath >/dev/null 2>&1; then jq_dir=$(cygpath -u "$jq_dir"); fi
  export PATH="$jq_dir:$PATH"
fi
command -v jq >/dev/null || { echo 'jq is required. Add it to PATH or pass -JqDirectory.' >&2; exit 1; }
command -v curl >/dev/null || { echo 'curl is required.' >&2; exit 1; }
if [[ "$3" == 'check' ]]; then exit 0; fi
version="$1"
notes=''
if [[ -f ".github/release-notes/v$version.md" ]]; then
  notes=$(<".github/release-notes/v$version.md")
fi
export PUBLISH_GITEE_OSS=1
export GH_PROXY="${GH_PROXY-}"
source scripts/publish_gitee.sh "$version" "$notes"
'@
$publishGitee = $publishGitee.Replace("`r", '')

Push-Location -LiteralPath $repoRoot
try {
    & $BashPath -c $publishGitee -- $Version "${JqDirectory}" check
    if ($LASTEXITCODE -ne 0) { throw 'Local release prerequisites failed' }

    $ossArgs = @{ Version = $Version }
    if ($Directory) { $ossArgs.Directory = $Directory }
    & (Join-Path $PSScriptRoot 'publish_oss_local.ps1') @ossArgs

    & $BashPath -c $publishGitee -- $Version "${JqDirectory}" publish
    if ($LASTEXITCODE -ne 0) { throw 'Gitee publication or public manifest verification failed' }
} finally {
    Pop-Location
}
