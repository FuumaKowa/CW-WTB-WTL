$ErrorActionPreference = 'Stop'
$ollama = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
$endpoint = 'http://127.0.0.1:11434'

if (!(Test-Path -LiteralPath $ollama)) {
    $installer = Join-Path $env:TEMP 'OllamaSetup-NHC-0.40.23.exe'
    $download = 'https://github.com/ollama/ollama/releases/download/v0.40.23/OllamaSetup.exe'
    $expectedHash = 'ab11abbbec528719564035320b059156dce1b5b7812c36c0c5ca7c581ca35e99'
    Write-Output 'Downloading the official Windows installer. Partial downloads can resume.'
    $expectedSize = 2111474664
    $received = (Get-Item -LiteralPath $installer -ErrorAction SilentlyContinue).Length
    $stalledAttempts = 0
    while ($received -lt $expectedSize) {
        & curl.exe --fail --location --silent --show-error --connect-timeout 30 --speed-limit 1024 --speed-time 90 --continue-at - --output $installer $download
        $newSize = (Get-Item -LiteralPath $installer -ErrorAction SilentlyContinue).Length
        if ($newSize -gt $received) {
            $received = $newSize
            $stalledAttempts = 0
        } else {
            $stalledAttempts++
            if ($stalledAttempts -ge 6) { throw "Installer download stopped at $received bytes (curl $LASTEXITCODE)." }
            Start-Sleep -Seconds 15
        }
    }
    if ((Get-FileHash -LiteralPath $installer -Algorithm SHA256).Hash -ne $expectedHash) {
        throw 'The Ollama installer did not match the WinGet package checksum.'
    }
    Write-Output 'Installer checksum verified. Installing Ollama for the current Windows user.'
    $process = Start-Process -FilePath $installer -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART' -WindowStyle Hidden -Wait -PassThru
    if ($process.ExitCode -ne 0 -or !(Test-Path -LiteralPath $ollama)) { throw "Ollama installation failed ($($process.ExitCode))." }
}

try {
    $null = Invoke-RestMethod "$endpoint/api/version" -TimeoutSec 3
} catch {
    $env:OLLAMA_HOST = '127.0.0.1:11434'
    $env:OLLAMA_NO_CLOUD = '1'
    Start-Process -FilePath $ollama -ArgumentList 'serve' -WindowStyle Hidden
    $ready = $false
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        try {
            $null = Invoke-RestMethod "$endpoint/api/version" -TimeoutSec 2
            $ready = $true
            break
        } catch {
            Start-Sleep -Seconds 1
        }
    }
    if (!$ready) { throw 'Ollama did not start on the local address.' }
}

Write-Output 'Downloading Gemma 3 4B and configuring the NHC Stage 2 model.'
& $ollama pull gemma3:4b
if ($LASTEXITCODE -ne 0) { throw 'Gemma 3 download failed.' }
& $ollama create nhc-stage2 -f (Join-Path $PSScriptRoot 'nhc-stage2.Modelfile')
if ($LASTEXITCODE -ne 0) { throw 'Could not create the NHC Stage 2 model.' }

Add-Type -AssemblyName System.Drawing
$bitmap = [System.Drawing.Bitmap]::new(256, 256)
$stream = [System.IO.MemoryStream]::new()
$canvas = [System.Drawing.Graphics]::FromImage($bitmap)
try {
    $canvas.Clear([System.Drawing.Color]::Red)
    $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
    $image = [Convert]::ToBase64String($stream.ToArray())
} finally {
    $canvas.Dispose()
    $bitmap.Dispose()
    $stream.Dispose()
}
$request = @{
    model = 'nhc-stage2'
    stream = $false
    messages = @(@{
        role = 'user'
        content = 'For this diagnostic only, name the main color of the attached picture in English and state the supplied test price RM2100.'
        images = @($image)
    })
    options = @{ num_predict = 80 }
} | ConvertTo-Json -Depth 5
$result = Invoke-RestMethod "$endpoint/api/chat" -Method Post -ContentType 'application/json' -Body $request -TimeoutSec 300
if ($result.message.content -notmatch '\bred\b' -or $result.message.content -notmatch '2[,]?100') {
    throw "The model did not pass the image and text test. Response: $($result.message.content)"
}
Write-Output "NHC local AI passed the image and text test. Model response: $($result.message.content)"
