# Read-only on developer machines. Only a GitHub-hosted Windows job can
# provision the runtime when it is absent from the runner image.
# https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution
param([switch]$ProvisionRunner)
$ErrorActionPreference = 'Stop'

function Get-VelaWebViewVersion {
    $client = 'Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
    foreach ($key in @("HKCU:\Software\$client", "HKLM:\SOFTWARE\WOW6432Node\$client")) {
        $value = Get-ItemPropertyValue -LiteralPath $key -Name pv -ErrorAction SilentlyContinue
        $version = $null
        if ([version]::TryParse($value, [ref]$version) -and $version -gt [version]'0.0.0.0') {
            return $version
        }
    }
}

$installed = Get-VelaWebViewVersion
if (-not $installed) {
    if (-not $ProvisionRunner -or $env:GITHUB_ACTIONS -ne 'true' -or
        $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows') {
        throw 'Install Microsoft Edge WebView2 Runtime before testing Vela Desktop.'
    }
    $setup = Join-Path $env:RUNNER_TEMP 'MicrosoftEdgeWebview2Setup.exe'
    Invoke-WebRequest -Uri 'https://go.microsoft.com/fwlink/p/?LinkId=2124703' -OutFile $setup
    $signature = Get-AuthenticodeSignature -LiteralPath $setup
    if ($signature.Status -ne 'Valid' -or
        $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -ne 'Microsoft Corporation') {
        throw 'The WebView2 installer signature did not verify.'
    }
    $process = Start-Process -FilePath $setup -ArgumentList '/silent','/install' -WindowStyle Hidden -Wait -PassThru
    $installed = Get-VelaWebViewVersion
    if (-not $installed) {
        throw "WebView2 was unavailable after setup (exit $($process.ExitCode))."
    }
}
Write-Output "Desktop tests will use WebView2 $installed."
