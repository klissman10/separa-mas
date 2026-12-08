# Paso 1 — Instala dependencias y crea los recursos de Cloudflare de los tres ambientes.
# Todo lo que crea entra en el plan gratuito. No borra nada.
# Uso:  powershell -ExecutionPolicy Bypass -File scripts\1-crear-recursos.ps1
. "$PSScriptRoot\comun.ps1"

Verificar-Sesion

Paso "Instalando dependencias (npm install) en web y admin"
foreach ($dir in @($Web, $Admin)) {
	Push-Location $dir
	npm install --no-fund --no-audit --loglevel=error
	if ($LASTEXITCODE -ne 0) { Pop-Location; throw "npm install falló en $dir" }
	Pop-Location
	Ok $dir
}

$recursos = Leer-Recursos

foreach ($modo in @("development", "qa", "production")) {
	$s = $Sufijos[$modo]
	Paso "Ambiente $modo"

	# D1 (base de datos SQL)
	$nombreD1 = "separa-mas-db$s"
	if ($recursos.$modo.d1Id) { Ok "D1 $nombreD1 ya registrada ($($recursos.$modo.d1Id))" }
	else {
		$r = Cf-Json @("d1", "create", "--name", $nombreD1)
		$id = Buscar-Propiedad $r "uuid"
		if (-not $id) {
			$lista = Elementos (Cf-Json @("d1", "list"))
			$id = ($lista | Where-Object { $_.name -eq $nombreD1 } | Select-Object -First 1).uuid
		}
		if (-not $id) { throw "No se pudo crear ni encontrar la base D1 $nombreD1" }
		$recursos.$modo.d1Id = $id
		Ok "D1 $nombreD1 → $id"
	}

	# KV (caché y contador)
	$tituloKv = "separa-mas-cache$s"
	if ($recursos.$modo.kvId) { Ok "KV $tituloKv ya registrado" }
	else {
		$r = Cf-Json @("kv", "namespaces", "create", "--title", $tituloKv)
		$id = Buscar-Propiedad $r "id"
		if (-not $id) {
			$lista = Elementos (Cf-Json @("kv", "namespaces", "list"))
			$id = ($lista | Where-Object { $_.title -eq $tituloKv } | Select-Object -First 1).id
		}
		if (-not $id) { throw "No se pudo crear ni encontrar el KV $tituloKv" }
		$recursos.$modo.kvId = $id
		Ok "KV $tituloKv → $id"
	}
	Guardar-Recursos $recursos

	# R2, Queues y Vectorize se identifican por nombre: si ya existen, se continúa.
	$crear = @(
		@{ Que = "R2 separa-mas-archivos$s"; Args = @("r2", "buckets", "create", "--name", "separa-mas-archivos$s") },
		@{ Que = "Cola separa-mas-procesar$s"; Args = @("queues", "create", "--queue-name", "separa-mas-procesar$s") },
		@{ Que = "Vectorize separa-mas-vectores$s"; Args = @("vectorize", "create", "--name", "separa-mas-vectores$s", "--index-config-dimensions", "1024", "--index-config-metric", "cosine", "--description", "Embeddings bge-m3 de Separa+ ($modo)") }
	)
	foreach ($c in $crear) {
		$r = Ejecutar-Cf $c.Args
		if ($r.Codigo -eq 0) { Ok $c.Que }
		elseif ($r.Texto -match "(?i)already|exists|ya existe|duplicate|10004|3016") { Ok "$($c.Que) (ya existía)" }
		else { Aviso "$($c.Que): $($r.Texto.Trim())" }
	}
}

Paso "AI Gateway separa-mas (registro, caché y límite de uso de la IA)"
$r = Ejecutar-Cf @("ai-gateway", "gateways", "create", "--id", "separa-mas", "--collect-logs", "--cache-ttl", "3600",
	"--cache-invalidate-on-update", "--rate-limiting-limit", "60", "--rate-limiting-interval", "60",
	"--rate-limiting-technique", "fixed", "--authentication")
if ($r.Codigo -eq 0) { Ok "AI Gateway creado" }
elseif ($r.Texto -match "(?i)already|exists") { Ok "AI Gateway ya existía" }
else { Aviso "AI Gateway: $($r.Texto.Trim())" }

Paso "Listo. IDs guardados en web\recursos.json"
Get-Content $RutaRecursos
