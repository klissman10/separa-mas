# Funciones compartidas por los scripts de despliegue de Separa+.
# "Continue": en Windows PowerShell 5.1, "Stop" corta el script cuando cf escribe avisos en stderr.
$ErrorActionPreference = "Continue"
$Raiz = Split-Path $PSScriptRoot -Parent
$Web = Join-Path $Raiz "web"
$Admin = Join-Path $Raiz "admin"
$RutaRecursos = Join-Path $Web "recursos.json"
$Sufijos = @{ development = "-dev"; qa = "-qa"; production = "" }

function Escribir-Utf8([string]$Ruta, [string]$Texto) {
	# UTF-8 sin BOM (Node no acepta el BOM al leer JSON).
	[System.IO.File]::WriteAllText($Ruta, $Texto, (New-Object System.Text.UTF8Encoding $false))
}

function Paso([string]$Texto) { Write-Host "`n==> $Texto" -ForegroundColor Cyan }
function Ok([string]$Texto) { Write-Host "    OK  $Texto" -ForegroundColor Green }
function Aviso([string]$Texto) { Write-Host "    !   $Texto" -ForegroundColor Yellow }

# Ejecuta cf y devuelve el texto completo de la salida (stdout + stderr) y el código de salida.
function Ejecutar-Cf([string[]]$Argumentos) {
	$salida = & cf @Argumentos 2>&1 | ForEach-Object { "$_" } | Out-String
	return @{ Texto = $salida; Codigo = $LASTEXITCODE }
}

# Ejecuta cf y convierte a objeto el JSON que imprime.
function Cf-Json([string[]]$Argumentos) {
	$r = Ejecutar-Cf $Argumentos
	$t = $r.Texto
	$i = $t.IndexOfAny([char[]]@('{', '['))
	if ($r.Codigo -ne 0 -or $i -lt 0) {
		Aviso "cf $($Argumentos -join ' ') respondió (código $($r.Codigo)):"
		Write-Host ($t.Trim()) -ForegroundColor DarkGray
		return $null
	}
	try { return ($t.Substring($i) | ConvertFrom-Json) }
	catch { Aviso "No se pudo leer el JSON de cf $($Argumentos -join ' ')"; Write-Host ($t.Trim()) -ForegroundColor DarkGray; return $null }
}

# Busca recursivamente el primer valor de una propiedad (por ejemplo "uuid" o "id").
function Buscar-Propiedad($Objeto, [string]$Nombre) {
	if ($null -eq $Objeto) { return $null }
	if ($Objeto -is [System.Array]) { foreach ($x in $Objeto) { $v = Buscar-Propiedad $x $Nombre; if ($v) { return $v } }; return $null }
	if ($Objeto.PSObject.Properties[$Nombre]) { return $Objeto.$Nombre }
	foreach ($p in $Objeto.PSObject.Properties) {
		if ($p.Value -is [System.Management.Automation.PSCustomObject] -or $p.Value -is [System.Array]) {
			$v = Buscar-Propiedad $p.Value $Nombre; if ($v) { return $v }
		}
	}
	return $null
}

# Devuelve la lista de elementos de una respuesta (arreglo directo o dentro de "result").
function Elementos($Objeto) {
	if ($null -eq $Objeto) { return @() }
	if ($Objeto -is [System.Array]) { return $Objeto }
	if ($Objeto.PSObject.Properties["result"]) { return @($Objeto.result) }
	return @($Objeto)
}

function Leer-Recursos { return (Get-Content $RutaRecursos -Raw -Encoding UTF8 | ConvertFrom-Json) }
function Guardar-Recursos($Recursos) { Escribir-Utf8 $RutaRecursos ($Recursos | ConvertTo-Json -Depth 5) }

function Verificar-Sesion {
	Paso "Verificando la sesión de cf"
	$w = Cf-Json @("auth", "whoami", "--json")
	if (-not $w -or -not $w.authenticated) { throw "No has iniciado sesión. Ejecuta: cf auth login" }
	Ok "Conectado como $($w.email)"
}
