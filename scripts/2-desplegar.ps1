# Paso 2 — Migra la base D1 y despliega los dos Workers en un ambiente.
# Uso:  powershell -ExecutionPolicy Bypass -File scripts\2-desplegar.ps1 -Modo development
#       (Modo: development | qa | production | todos)
param([ValidateSet("development", "qa", "production", "todos")][string]$Modo = "development")
. "$PSScriptRoot\comun.ps1"

$Etiquetas = @{
	development = @{ Tag = "v1.0.0-dev"; Mensaje = "Separa+ en Desarrollo" }
	qa          = @{ Tag = "v1.0.0-rc1"; Mensaje = "Candidato QA de Separa+" }
	production  = @{ Tag = "v1.0.0"; Mensaje = "Lanzamiento inicial de Separa+ en Producción" }
}
$RutaUrls = Join-Path $Raiz "urls.json"

function Desplegar([string]$m) {
	$recursos = Leer-Recursos
	$d1 = $recursos.$m.d1Id
	if (-not $d1) { throw "Falta el ID de D1 de $m. Ejecuta primero scripts\1-crear-recursos.ps1" }

	Paso "[$m] Aplicando migraciones a la base D1 $d1"
	Push-Location $Web
	cf d1 migrations apply $d1 --mode $m
	if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Falló la migración de D1" }

	Paso "[$m] Desplegando el Worker público"
	$e = $Etiquetas[$m]
	$argumentos = @("deploy", "--mode", $m, "--tag", $e.Tag, "--message", $e.Mensaje)
	$secretos = Join-Path $Web ".secrets.$m"
	if (-not (Test-Path $secretos)) {
		# Clave secreta de PRUEBA oficial de Turnstile; scripts\3-turnstile.ps1 la reemplaza por la real.
		Escribir-Utf8 $secretos "TURNSTILE_SECRET=1x0000000000000000000000000000000AA`n"
		Aviso "Se creó .secrets.$($m) con la clave de prueba de Turnstile"
	}
	$argumentos += @("--secrets-file", $secretos)
	$salida = & cf @argumentos 2>&1 | ForEach-Object { "$_" } | Out-String
	Write-Host $salida
	Pop-Location
	if ($LASTEXITCODE -ne 0) { throw "Falló el despliegue del Worker público" }

	$nombre = "separa-mas$($Sufijos[$m])"
	$url = [regex]::Match($salida, "https://$nombre\.[a-z0-9-]+\.workers\.dev").Value

	Paso "[$m] Desplegando el Worker de administración"
	Push-Location $Admin
	$salidaAdmin = & cf deploy --mode $m --tag $e.Tag --message $e.Mensaje 2>&1 | ForEach-Object { "$_" } | Out-String
	Write-Host $salidaAdmin
	Pop-Location
	if ($LASTEXITCODE -ne 0) { throw "Falló el despliegue del Worker de administración" }
	$urlAdmin = [regex]::Match($salidaAdmin, "https://separa-mas-admin$($Sufijos[$m])\.[a-z0-9-]+\.workers\.dev").Value

	$urls = if (Test-Path $RutaUrls) { Get-Content $RutaUrls -Raw | ConvertFrom-Json } else { New-Object PSObject }
	$urls | Add-Member -NotePropertyName $m -NotePropertyValue @{ web = $url; admin = $urlAdmin } -Force
	Escribir-Utf8 $RutaUrls ($urls | ConvertTo-Json -Depth 4)

	Ok "Público: $url"
	Ok "Admin:   $urlAdmin"
	if ($url) {
		try { $info = Invoke-RestMethod "$url/api/info"; Ok "Verificación /api/info → ambiente=$($info.ambiente) versión=$($info.versionTag)" }
		catch { Aviso "Aún no responde $url/api/info (puede tardar unos segundos)" }
	}
}

Verificar-Sesion
$modos = if ($Modo -eq "todos") { @("development", "qa", "production") } else { @($Modo) }
foreach ($m in $modos) { Desplegar $m }
Paso "Despliegue terminado. Direcciones guardadas en urls.json"
