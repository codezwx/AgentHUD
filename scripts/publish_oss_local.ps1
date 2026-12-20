#requires -Version 7.4
# Run after GitHub Release if the hosted runner cannot upload to domestic OSS.
# pwsh -File scripts/publish_oss_local.ps1 2.3.1 [-Directory <downloaded release>]
param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9]+\.[0-9]+\.[0-9]+$')][string]$Version,
    [string]$Directory = (Join-Path ([IO.Path]::GetTempPath()) "AgentHUD-v$Version-verified")
)
$ErrorActionPreference = 'Stop'
$api = 'https://api.github.com/repos/codezwx/AgentHUD'
$base = "https://oss.chacca.net/agenthud/releases/v$Version/"
$workflow = "$api/actions/workflows/local-oss.yml"
$headers = @{Accept = 'application/vnd.github+json'}
$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'
$token = $env:GH_TOKEN
if (!$token) {
    $pair = "protocol=https`nhost=github.com`npath=codezwx/AgentHUD.git`n`n" | git credential fill 2>$null
    $token = ($pair | Where-Object { $_ -like 'password=*' }) -replace '^password=', ''
}
if (!$token) { throw 'GitHub authorization required' }
$headers.Authorization = "Bearer $token"
$release = Invoke-RestMethod "$api/releases/latest" -Headers $headers -TimeoutSec 30
if ($release.tag_name -cne "v$Version" -or $release.draft -or $release.prerelease) { throw 'Not the current release' }
$null = New-Item -ItemType Directory -Force -Path $Directory
$names = @("AgentHUD_${Version}_x64-setup.exe", 'AgentHUD_aarch64.app.tar.gz', 'AgentHUD_x64.app.tar.gz')
$names += @($names | ForEach-Object { "$_.sig" })
$names += @("AgentHUD_${Version}_aarch64.dmg", "AgentHUD_${Version}_x64.dmg")
$hashes = @{}
foreach ($name in $names) {
    $asset = @($release.assets | Where-Object name -CEQ $name)
    if ($asset.Count -ne 1 -or $asset[0].digest -notmatch '^sha256:[a-f0-9]{64}$') { throw "Invalid metadata for $name" }
    $hashes[$name] = $asset[0].digest.Substring(7)
    $file = Join-Path $Directory $name
    if (!(Test-Path -LiteralPath $file -PathType Leaf) -or
        (Get-FileHash -LiteralPath $file).Hash -ne $hashes[$name]) {
        $partial = "$file.download"
        Invoke-WebRequest "https://github.com/codezwx/AgentHUD/releases/download/v$Version/$name" -OutFile $partial -TimeoutSec 450
        if ((Get-FileHash -LiteralPath $partial).Hash -ne $hashes[$name]) {
            throw "Download SHA256 mismatch for $name"
        }
        Move-Item -LiteralPath $partial -Destination $file -Force
    }
}

# A fresh key is kept in this process only. The artifact is an encrypted
# envelope, including a separate short-lived PUT URL per verified file.
$rsa = [Security.Cryptography.RSA]::Create(3072)
$id = [Guid]::NewGuid().ToString('N')
$inputs = @{ version = $Version; request_id = $id; recipient = [Convert]::ToBase64String($rsa.ExportSubjectPublicKeyInfo()) }
$body = @{ ref = 'main'; inputs = $inputs } | ConvertTo-Json -Compress
$null = Invoke-RestMethod "$workflow/dispatches" -Method Post -Headers $headers -ContentType 'application/json' -Body $body -TimeoutSec 30
$deadline = [datetime]::UtcNow.AddMinutes(8)
do {
    Start-Sleep -Seconds 6
    $runs = Invoke-RestMethod "${workflow}/runs?event=workflow_dispatch&per_page=30" -Headers $headers -TimeoutSec 30
    $run = $runs.workflow_runs | Where-Object display_title -CEQ "local-oss-$id" | Select-Object -First 1
    if ([datetime]::UtcNow -gt $deadline) { throw 'Timed out awaiting upload authorization' }
} until ($run.status -eq 'completed')
Write-Output "Authorization run $($run.id): $($run.conclusion)"
if ($run.conclusion -ne 'success') { throw 'Upload authorization failed' }
$artifacts = Invoke-RestMethod "$api/actions/runs/$($run.id)/artifacts" -Headers $headers -TimeoutSec 30
$artifact = $artifacts.artifacts | Where-Object name -CEQ 'delivery' | Select-Object -First 1
if (!$artifact -or $artifact.size_in_bytes -gt 65536) { throw 'Invalid grant artifact' }
$zip = Invoke-WebRequest "$api/actions/artifacts/$($artifact.id)/zip" -Headers $headers -TimeoutSec 60
$archive = [IO.Compression.ZipArchive]::new([IO.MemoryStream]::new([byte[]]$zip.Content))
$stream = [IO.MemoryStream]::new()
$archive.GetEntry('delivery.bin').Open().CopyTo($stream)
$archive.Dispose()
$bytes = $stream.ToArray()
$key = $rsa.Decrypt([byte[]]$bytes[0..383],[Security.Cryptography.RSAEncryptionPadding]::OaepSHA256)
$rsa.Dispose()
$aes = [Security.Cryptography.AesGcm]::new($key,16)
$plain = [byte[]]::new($bytes.Length - 412)
$aes.Decrypt([byte[]]$bytes[384..395],[byte[]]$bytes[396..($bytes.Length-17)],[byte[]]$bytes[-16..-1],$plain)
$aes.Dispose()
$delivery = [Text.Encoding]::UTF8.GetString($plain) | ConvertFrom-Json
$manifest = $delivery.manifest | ConvertFrom-Json
if ($manifest.version -cne $Version) { throw 'Wrong manifest version' }
foreach ($platform in @('darwin-aarch64','darwin-x86_64','windows-x86_64')) {
    $target = $manifest.platforms.$platform
    $leaf = ([uri]$target.url).Segments[-1]
    if (!$hashes.ContainsKey($leaf) -or $target.url -cne "$base$leaf" -or
        $target.signature -cne [IO.File]::ReadAllText((Join-Path $Directory "$leaf.sig")).Trim()) {
        throw "Invalid signed update for $platform"
    }
}
[IO.File]::WriteAllText((Join-Path $Directory 'oss-latest.json'), $delivery.manifest)
$client = [Net.Http.HttpClient]::new([Net.Http.HttpClientHandler]@{ AllowAutoRedirect = $false; UseProxy = $false })
$client.Timeout = [TimeSpan]::FromMinutes(8)
try {
    foreach ($name in ($names + 'latest.json')) {
        $file = Join-Path $Directory $(if ($name -eq 'latest.json') { 'oss-latest.json' } else { $name })
        $grant = $delivery.grants | Where-Object name -CEQ $name
        if (!$grant -or ([uri]$grant.url).GetLeftPart([UriPartial]::Path) -cne "$base$name" -or
            (Get-FileHash -LiteralPath $file).Hash -ne $grant.sha) { throw "Unexpected grant for $name" }
        $response = $client.GetAsync("$base$name", [Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
        if ([int]$response.StatusCode -eq 404) {
            $response.Dispose()
            Write-Output "Uploading $name"
            $request = [Net.Http.HttpRequestMessage]::new([Net.Http.HttpMethod]::Put, [uri]$grant.url)
            try {
                $request.Headers.Add('If-None-Match', '*')
                $request.Content = [Net.Http.StreamContent]::new([IO.File]::OpenRead($file))
                $request.Content.Headers.ContentMD5 = [Convert]::FromBase64String($grant.md5)
                $put = $client.SendAsync($request).GetAwaiter().GetResult()
                $code = [int]$put.StatusCode
                $put.Dispose()
                if ($code -notin @(200, 201, 204, 412)) { throw "HTTP $code" }
            } catch {
                throw "PUT failed for $name ($code). Signed request details withheld."
            } finally { $request.Dispose() }
            $response = $client.GetAsync("$base$name", [Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
        }
        try {
            if (!$response.IsSuccessStatusCode) { throw "Cannot verify $name" }
            $sha = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($response.Content.ReadAsStream()))
            if ($sha -ne $grant.sha) { throw "Remote SHA256 mismatch for $name" }
            Write-Output "Verified OSS $name"
        } finally { $response.Dispose() }
    }
} finally { $client.Dispose() }
