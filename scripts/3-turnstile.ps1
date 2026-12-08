# Paso 3 — Crea el widget de Turnstile para tu subdominio workers.dev y guarda sus claves.
# Necesita haber desplegado al menos una vez (para conocer tu subdominio).
# Uso:  powershell -ExecutionPolicy Bypass -File scripts\3-turnstile.ps1
. "$PSScriptRoot\comun.ps1"

Verificar-Sesion
$RutaUrls = Join-Path $Raiz "urls.json"
if (-not (Test-Path $RutaUrls)) { throw "Primero despliega: scripts\2-desplegar.ps1 -Modo development" }
$urls = Get-Content $RutaUrls -Raw | ConvertFrom-Json
$alguna = @($urls.PSObject.Properties | ForEach-Object { $_.Value.web } | Where-Object { $_ })[0]
$subdominio = [regex]::Match($alguna, "https://[^.]+\.([a-z0-9-]+\.workers\.dev)").Groups[1].Value
if (-not $subdominio) { throw "No se pudo leer el subdominio desde urls.json" }

$dominios = @("separa-mas-dev.$subdominio", "separa-mas-qa.$subdominio", "separa-mas.$subdominio")
Paso "Creando el widget Turnstile para: $($dominios -join ', ')"
$argumentos = @("turnstile", "widgets", "create", "--name", "separa-mas", "--widget-mode", "managed")
foreach ($d in $dominios) { $argumentos += @("--domains", $d) }
$r = Cf-Json $argumentos
$siteKey = Buscar-Propiedad $r "sitekey"
$secreto = Buscar-Propiedad $r "secret"
if (-not $siteKey -or -not $secreto) { throw "No se pudo crear el widget de Turnstile" }

$recursos = Leer-Recursos
$recursos.turnstileSiteKey = $siteKey
Guardar-Recursos $recursos
foreach ($m in @("development", "qa", "production")) {
	Escribir-Utf8 (Join-Path $Web ".secrets.$m") "TURNSTILE_SECRET=$secreto`n"
}
Ok "Clave pública guardada en web\recursos.json: $siteKey"
Ok "Clave secreta guardada en web\.secrets.* (estos archivos NO se suben a GitHub)"
Paso "Ahora vuelve a desplegar: scripts\2-desplegar.ps1 -Modo todos"
