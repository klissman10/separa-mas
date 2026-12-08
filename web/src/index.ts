/**
 * Separa+ — Worker público.
 *
 * Responsabilidades:
 *  - fetch:     API REST (/api/*). El resto de rutas lo sirven los Static Assets.
 *  - queue:     procesa cada PDF subido (lectura, resumen e indexación con IA).
 *  - scheduled: guarda la estadística semanal (Cron Trigger).
 *  - AdminApi:  entrypoint privado que solo usa el Worker de administración
 *               mediante un Service Binding (no es accesible desde internet).
 */
import { WorkerEntrypoint } from "cloudflare:workers";
import { generar, documentoATexto, resumir, vectorizar } from "./ia.ts";
import { abrirSesion, cerrarSesion, crearUsuario, usuarioActual, validarRegistro, verificarUsuario } from "./cuentas.ts";

const TAMANO_MAXIMO = 15 * 1024 * 1024; // 15 MB
const MIME_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MIME = { pdf: "application/pdf", docx: MIME_DOCX } as const;
type Formato = keyof typeof MIME;
const TIPOS = ["separata", "examen", "resumen", "practica", "otro"] as const;
const CLAVE_CURSOS = "cache:cursos:v3";

type Material = {
	id: string;
	curso_id: number;
	curso: string;
	codigo: string;
	titulo: string;
	tipo: string;
	autor: string | null;
	tamano: number;
	estado: string;
	resumen: string | null;
	temas: string | null;
	descargas: number;
	creado_en: string;
	error?: string | null;
	r2_key?: string;
};

const SELECT_MATERIAL = `SELECT m.id, m.curso_id, c.nombre AS curso, c.codigo, m.titulo, m.tipo, m.autor,
	m.tamano, m.estado, m.resumen, m.temas, m.descargas, m.creado_en,
	CASE WHEN m.r2_key LIKE '%.docx' THEN 'docx' ELSE 'pdf' END AS formato
	FROM materiales m JOIN cursos c ON c.id = m.curso_id`;

// ---------------------------------------------------------------- utilidades

const json = (datos: unknown, status = 200, headers: HeadersInit = {}) =>
	Response.json(datos, { status, headers: { "Cache-Control": "no-store", ...headers } });

const error = (mensaje: string, status = 400) => json({ error: mensaje }, status);

function log(env: Env, nivel: "debug" | "info" | "warn" | "error", ...args: unknown[]) {
	const orden = { debug: 0, info: 1, warn: 2, error: 3 } as const;
	const minimo = orden[(env.LOG_LEVEL as keyof typeof orden) ?? "info"] ?? 1;
	if (orden[nivel] >= minimo) console[nivel === "debug" ? "log" : nivel](`[${env.ENVIRONMENT}]`, ...args);
}

function limpiar(texto: unknown, max: number): string {
	return String(texto ?? "")
		.replace(/[\u0000-\u001f]/g, " ")
		.trim()
		.slice(0, max);
}

async function verificarTurnstile(env: Env, token: string, ip: string, host: string): Promise<boolean> {
	// En el servidor local de desarrollo se permite omitir la verificación.
	if (env.ENVIRONMENT === "development" && (host.startsWith("localhost") || host.startsWith("127.0.0.1"))) return true;
	if (!token || !env.TURNSTILE_SECRET) return false;
	const cuerpo = new FormData();
	cuerpo.append("secret", env.TURNSTILE_SECRET);
	cuerpo.append("response", token);
	if (ip) cuerpo.append("remoteip", ip);
	const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: cuerpo });
	const datos = (await r.json()) as { success: boolean };
	return datos.success === true;
}

async function listarCursos(env: Env) {
	const cache = await env.CACHE.get(CLAVE_CURSOS, "json");
	if (cache) return { cursos: cache, cache: "HIT" };
	const { results } = await env.DB.prepare(
		`SELECT c.id, c.codigo, c.nombre, c.area,
			(SELECT COUNT(*) FROM materiales m WHERE m.curso_id = c.id AND m.estado IN ('listo', 'procesando')) AS total
		 FROM cursos c ORDER BY CASE WHEN c.area = 'Otros cursos' THEN 1 ELSE 0 END, c.area, c.nombre`,
	).all();
	await env.CACHE.put(CLAVE_CURSOS, JSON.stringify(results), { expirationTtl: 600 });
	return { cursos: results, cache: "MISS" };
}

// El contador vive en D1: KV en el plan gratuito permite solo 1 000 escrituras al día
// y esas escrituras se reservan para las sesiones de usuario.
// Fecha de hoy en hora de Perú (UTC-5), para el contador de visitas por día.
function hoyPeru() {
	return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
}

async function contarVisita(env: Env) {
	const sumar = "INSERT INTO contadores (clave, valor) VALUES (?, 1) ON CONFLICT (clave) DO UPDATE SET valor = valor + 1";
	await env.DB.batch([
		env.DB.prepare(sumar).bind("visitas"),
		env.DB.prepare(sumar).bind(`visitas:${hoyPeru()}`),
	]);
}

async function leerVisitas(env: Env) {
	const fila = await env.DB.prepare("SELECT valor FROM contadores WHERE clave = 'visitas'").first<{ valor: number }>();
	return fila?.valor ?? 0;
}

// ---------------------------------------------------------------- búsqueda

async function buscar(env: Env, q: string) {
	// 1) Búsqueda semántica: la pregunta se convierte en vector y Vectorize
	//    devuelve los materiales con significado más parecido.
	try {
		const vector = await vectorizar(env, q);
		const r = await env.VECTORES.query(vector, { topK: 8 });
		// bge-m3 da puntajes moderados con consultas cortas: se aceptan desde 0.30 y,
		// para no mostrar documentos poco relacionados, solo los cercanos al mejor resultado.
		const mejor = r.matches[0]?.score ?? 0;
		const coincidencias = r.matches.filter((m) => m.score >= 0.3 && m.score >= mejor - 0.08).slice(0, 6);
		if (coincidencias.length) {
			const ids = coincidencias.map((m) => m.id);
			const { results } = await env.DB.prepare(
				`${SELECT_MATERIAL} WHERE m.estado = 'listo' AND m.id IN (${ids.map(() => "?").join(",")})`,
			)
				.bind(...ids)
				.all<Material>();
			const puntaje = new Map(coincidencias.map((m) => [m.id, m.score]));
			const materiales = results
				.map((m) => ({ ...m, relevancia: Math.round((puntaje.get(m.id) ?? 0) * 100) }))
				.sort((a, b) => b.relevancia - a.relevancia);
			return { modo: "semantica", materiales };
		}
	} catch (e) {
		log(env, "warn", "Búsqueda semántica no disponible:", String(e));
	}
	// 2) Respaldo: búsqueda por palabras en D1.
	const patron = `%${q}%`;
	const { results } = await env.DB.prepare(
		`${SELECT_MATERIAL} WHERE m.estado = 'listo'
		 AND (m.titulo LIKE ?1 OR m.resumen LIKE ?1 OR m.temas LIKE ?1 OR c.nombre LIKE ?1)
		 ORDER BY m.descargas DESC LIMIT 20`,
	)
		.bind(patron)
		.all<Material>();
	return { modo: "palabras", materiales: results };
}

// ---------------------------------------------------------------- subida

async function subirMaterial(request: Request, env: Env, ctx: ExecutionContext) {
	const usuario = await usuarioActual(env, request);
	if (!usuario) return error("Inicia sesión para compartir tus apuntes.", 401);
	const ip = request.headers.get("CF-Connecting-IP") ?? "local";
	const host = new URL(request.url).host;

	const { success } = await env.LIMITE_SUBIDAS.limit({ key: ip });
	if (!success) return error("Subiste muchos archivos en poco tiempo. Espera un minuto.", 429);

	const form = await request.formData();
	if (!(await verificarTurnstile(env, limpiar(form.get("cf-turnstile-response"), 2048), ip, host)))
		return error("No pudimos verificar que eres una persona. Recarga la página e intenta de nuevo.", 403);

	const archivo = form.get("archivo");
	const titulo = limpiar(form.get("titulo"), 120);
	const tipo = limpiar(form.get("tipo"), 20);
	const cursoElegido = limpiar(form.get("curso_id"), 20);
	const cursoNuevo = limpiar(form.get("curso_nuevo"), 60);

	if (!(archivo instanceof File)) return error("Adjunta un archivo PDF o Word (.docx).");
	if (titulo.length < 4) return error("Escribe un título de al menos 4 caracteres.");
	if (!TIPOS.includes(tipo as (typeof TIPOS)[number])) return error("Tipo de material no válido.");
	if (archivo.size === 0 || archivo.size > TAMANO_MAXIMO) return error("El archivo debe pesar menos de 15 MB.");
	// Se revisa el contenido real del archivo, no solo su nombre.
	const cabecera = new Uint8Array(await archivo.slice(0, 5).arrayBuffer());
	const nombreArchivo = archivo.name.toLowerCase();
	let formato: Formato;
	if (new TextDecoder().decode(cabecera) === "%PDF-") formato = "pdf";
	else if (cabecera[0] === 0x50 && cabecera[1] === 0x4b && nombreArchivo.endsWith(".docx")) formato = "docx";
	else if (/\.(pptx?|ppsx?)$/.test(nombreArchivo))
		return error("Los PowerPoint no se pueden leer todavía. Ábrelo y guárdalo como PDF (Archivo → Guardar como → PDF), luego súbelo.");
	else return error("Solo se aceptan archivos PDF o Word (.docx).");

	let curso: { id: number; nombre: string } | null = null;
	if (cursoElegido === "otro") {
		if (cursoNuevo.length < 3) return error("Escribe el nombre del curso (al menos 3 letras).");
		curso = await env.DB.prepare("SELECT id, nombre FROM cursos WHERE lower(nombre) = lower(?)").bind(cursoNuevo).first();
		if (!curso) {
			curso = await env.DB.prepare("INSERT INTO cursos (codigo, nombre, area) VALUES (?, ?, 'Otros cursos') RETURNING id, nombre")
				.bind(`USR-${crypto.randomUUID().slice(0, 8)}`, cursoNuevo)
				.first();
		}
	} else {
		curso = await env.DB.prepare("SELECT id, nombre FROM cursos WHERE id = ?").bind(Number(cursoElegido)).first();
	}
	if (!curso) return error("Elige un curso de la lista o escribe uno nuevo.");

	const id = crypto.randomUUID();
	const r2Key = `${formato}/${curso.id}/${id}.${formato}`;
	await env.ARCHIVOS.put(r2Key, archivo.stream(), {
		httpMetadata: { contentType: MIME[formato] },
		customMetadata: { titulo, curso: curso.nombre },
	});
	await env.DB.prepare(
		"INSERT INTO materiales (id, curso_id, titulo, tipo, autor, usuario_id, r2_key, tamano) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
	)
		.bind(id, curso.id, titulo, tipo, usuario.nombre, usuario.id, r2Key, archivo.size)
		.run();

	// El procesamiento con IA se hace en segundo plano mediante la cola.
	await env.COLA.send({ id });
	ctx.waitUntil(env.CACHE.delete(CLAVE_CURSOS));
	log(env, "info", "Material recibido", id, titulo);
	return json({ id, estado: "procesando", mensaje: "Listo, tu documento ya está publicado. En unos segundos aparecerá su resumen." }, 201);
}

// ---------------------------------------------------------------- procesamiento (cola)

async function procesarMaterial(env: Env, id: string) {
	const m = await env.DB.prepare(
		"SELECT m.id, m.titulo, m.r2_key, c.nombre AS curso FROM materiales m JOIN cursos c ON c.id = m.curso_id WHERE m.id = ?",
	)
		.bind(id)
		.first<{ id: string; titulo: string; r2_key: string; curso: string }>();
	if (!m) return; // fue eliminado mientras esperaba

	const objeto = await env.ARCHIVOS.get(m.r2_key);
	if (!objeto) throw new Error("El archivo no existe en R2");

	const formato: Formato = m.r2_key.endsWith(".docx") ? "docx" : "pdf";
	const blob = new Blob([await objeto.arrayBuffer()], { type: MIME[formato] });
	const texto = await documentoATexto(env, `${m.id}.${formato}`, blob);
	await env.ARCHIVOS.put(`textos/${m.id}.md`, texto || "(sin texto)", { httpMetadata: { contentType: "text/markdown; charset=utf-8" } });

	const { resumen, temas } = texto.length > 40
		? await resumir(env, m.titulo, m.curso, texto)
		: { resumen: "El documento no contiene texto legible (puede ser una imagen escaneada).", temas: [] as string[] };

	if (env.VECTORES) {
		const vector = await vectorizar(env, `${m.titulo}. Curso: ${m.curso}. ${resumen} Temas: ${temas.join(", ")}. ${texto.slice(0, 2500)}`);
		await env.VECTORES.upsert([{ id: m.id, values: vector, metadata: { curso: m.curso } }]);
	} else {
		log(env, "warn", "Vectorize no configurado: el material solo se podrá buscar por palabras", m.id);
	}

	await env.DB.prepare(
		"UPDATE materiales SET estado = 'listo', resumen = ?, temas = ?, error = NULL, procesado_en = datetime('now') WHERE id = ? AND estado != 'oculto'",
	)
		.bind(resumen, temas.join(", "), m.id)
		.run();
	await env.CACHE.delete(CLAVE_CURSOS);
	log(env, "info", "Material procesado", m.id);
}

// ---------------------------------------------------------------- estadísticas

async function estadisticas(env: Env) {
	const totales = await env.DB.prepare(
		`SELECT COUNT(*) AS materiales, COALESCE(SUM(descargas), 0) AS descargas,
			(SELECT COUNT(*) FROM cursos) AS cursos,
			SUM(CASE WHEN estado = 'procesando' THEN 1 ELSE 0 END) AS procesando
		 FROM materiales WHERE estado != 'oculto'`,
	).first();
	const top = await env.DB.prepare(
		`SELECT c.nombre, COUNT(*) AS total FROM materiales m JOIN cursos c ON c.id = m.curso_id
		 WHERE m.estado = 'listo' GROUP BY c.id ORDER BY total DESC LIMIT 5`,
	).all();
	const semanal = await env.DB.prepare("SELECT * FROM estadisticas ORDER BY id DESC LIMIT 8").all();
	const visitas = await leerVisitas(env);
	return { totales, cursosTop: top.results, semanal: semanal.results, visitas };
}

async function guardarEstadisticaSemanal(env: Env) {
	const t = await env.DB.prepare(
		"SELECT COUNT(*) AS materiales, COALESCE(SUM(descargas), 0) AS descargas FROM materiales WHERE estado = 'listo'",
	).first<{ materiales: number; descargas: number }>();
	const top = await env.DB.prepare(
		`SELECT c.nombre FROM materiales m JOIN cursos c ON c.id = m.curso_id
		 WHERE m.estado = 'listo' GROUP BY c.id ORDER BY SUM(m.descargas) DESC LIMIT 1`,
	).first<{ nombre: string }>();
	const semana = new Date().toISOString().slice(0, 10);
	// Si se guarda dos veces el mismo día, el registro nuevo reemplaza al anterior.
	await env.DB.batch([
		env.DB.prepare("DELETE FROM estadisticas WHERE semana = ?").bind(semana),
		env.DB.prepare("INSERT INTO estadisticas (semana, total_materiales, total_descargas, curso_top) VALUES (?, ?, ?, ?)")
			.bind(semana, t?.materiales ?? 0, t?.descargas ?? 0, top?.nombre ?? null),
	]);
	await env.CACHE.delete(CLAVE_CURSOS);
	log(env, "info", "Estadística semanal guardada", semana);
}

// ---------------------------------------------------------------- router HTTP

async function manejarApi(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
	const url = new URL(request.url);
	const ruta = url.pathname.replace(/\/+$/, "");
	const metodo = request.method;

	if (ruta === "/api/info" && metodo === "GET") {
		return json({
			servicio: "separa-mas",
			ambiente: env.ENVIRONMENT,
			logLevel: env.LOG_LEVEL,
			version: env.VERSION.id,
			versionTag: env.VERSION.tag || null,
			publicadoEn: env.VERSION.timestamp,
			colo: (request.cf as { colo?: string } | undefined)?.colo ?? "local",
		});
	}

	// ---------- cuentas
	if (ruta === "/api/registro" && metodo === "POST") {
		const ip = request.headers.get("CF-Connecting-IP") ?? "local";
		const { success } = await env.LIMITE_SUBIDAS.limit({ key: `registro:${ip}` });
		if (!success) return error("Demasiados intentos. Espera un minuto.", 429);
		const d = (await request.json().catch(() => ({}))) as Record<string, string>;
		const nombre = limpiar(d.nombre, 60), correo = limpiar(d.correo, 120).toLowerCase(), clave = String(d.clave ?? "");
		const problema = validarRegistro(nombre, correo, clave);
		if (problema) return error(problema);
		const usuario = await crearUsuario(env, nombre, correo, clave);
		if (!usuario) return error("Ya existe una cuenta con ese correo. Inicia sesión.", 409);
		return json({ usuario }, 201, { "Set-Cookie": await abrirSesion(env, usuario) });
	}
	if (ruta === "/api/ingresar" && metodo === "POST") {
		const ip = request.headers.get("CF-Connecting-IP") ?? "local";
		const { success } = await env.LIMITE_SUBIDAS.limit({ key: `ingreso:${ip}` });
		if (!success) return error("Demasiados intentos. Espera un minuto.", 429);
		const d = (await request.json().catch(() => ({}))) as Record<string, string>;
		const usuario = await verificarUsuario(env, limpiar(d.correo, 120).toLowerCase(), String(d.clave ?? ""));
		if (!usuario) return error("El correo o la contraseña no coinciden.", 401);
		return json({ usuario }, 200, { "Set-Cookie": await abrirSesion(env, usuario) });
	}
	if (ruta === "/api/salir" && metodo === "POST") {
		return json({ ok: true }, 200, { "Set-Cookie": await cerrarSesion(env, request) });
	}
	if (ruta === "/api/yo" && metodo === "GET") {
		return json({ usuario: await usuarioActual(env, request) });
	}
	if ((ruta === "/api/mis-aportes" || ruta === "/api/guardados") && metodo === "GET") {
		const usuario = await usuarioActual(env, request);
		if (!usuario) return error("Inicia sesión para ver tu cuenta.", 401);
		const sql =
			ruta === "/api/mis-aportes"
				? `${SELECT_MATERIAL} WHERE m.usuario_id = ? AND m.estado != 'oculto' ORDER BY m.creado_en DESC`
				: `${SELECT_MATERIAL} JOIN guardados g ON g.material_id = m.id WHERE g.usuario_id = ? AND m.estado != 'oculto' ORDER BY g.creado_en DESC`;
		const { results } = await env.DB.prepare(sql).bind(usuario.id).all<Material>();
		return json({ materiales: results });
	}

	if (ruta === "/api/config" && metodo === "GET") {
		return json({ turnstileSiteKey: env.TURNSTILE_SITE_KEY, ambiente: env.ENVIRONMENT });
	}

	if (ruta === "/api/cursos" && metodo === "GET") {
		const { cursos, cache } = await listarCursos(env);
		ctx.waitUntil(contarVisita(env));
		return json({ cursos }, 200, { "X-Cache-KV": cache });
	}

	if (ruta === "/api/estadisticas" && metodo === "GET") return json(await estadisticas(env));

	if (ruta === "/api/buscar" && metodo === "GET") {
		const q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
		if (q.length < 2) return error("Escribe al menos 2 caracteres para buscar.");
		return json({ consulta: q, ...(await buscar(env, q)) });
	}

	if (ruta === "/api/materiales" && metodo === "GET") {
		const curso = Number(url.searchParams.get("curso") ?? 0);
		const tipo = url.searchParams.get("tipo") ?? "";
		const condiciones = ["m.estado IN ('listo', 'procesando')"];
		const valores: (string | number)[] = [];
		if (curso) (condiciones.push("m.curso_id = ?"), valores.push(curso));
		if (TIPOS.includes(tipo as (typeof TIPOS)[number])) (condiciones.push("m.tipo = ?"), valores.push(tipo));
		const { results } = await env.DB.prepare(`${SELECT_MATERIAL} WHERE ${condiciones.join(" AND ")} ORDER BY m.creado_en DESC LIMIT 60`)
			.bind(...valores)
			.all<Material>();
		return json({ materiales: results });
	}

	if (ruta === "/api/materiales" && metodo === "POST") return subirMaterial(request, env, ctx);

	const coincide = ruta.match(/^\/api\/materiales\/([0-9a-f-]{36})(?:\/(descargar|preguntar|guardar))?$/);
	if (coincide) {
		const [, id, accion] = coincide;
		const material = await env.DB.prepare(`${SELECT_MATERIAL} WHERE m.id = ? AND m.estado != 'oculto'`).bind(id).first<Material>();
		if (!material) return error("Material no encontrado.", 404);

		if (!accion && metodo === "GET") {
			const usuario = await usuarioActual(env, request);
			const guardado = usuario
				? Boolean(await env.DB.prepare("SELECT 1 FROM guardados WHERE usuario_id = ? AND material_id = ?").bind(usuario.id, id).first())
				: false;
			return json({ material, guardado });
		}

		if (accion === "guardar" && (metodo === "POST" || metodo === "DELETE")) {
			const usuario = await usuarioActual(env, request);
			if (!usuario) return error("Inicia sesión para guardar materiales.", 401);
			if (metodo === "POST") await env.DB.prepare("INSERT OR IGNORE INTO guardados (usuario_id, material_id) VALUES (?, ?)").bind(usuario.id, id).run();
			else await env.DB.prepare("DELETE FROM guardados WHERE usuario_id = ? AND material_id = ?").bind(usuario.id, id).run();
			return json({ guardado: metodo === "POST" });
		}

		// Ver la lista, el resumen y los temas es libre; abrir el archivo y preguntar exige sesión.
		// Así se protege también la cuota diaria de Workers AI frente a visitantes anónimos y bots.
		if ((accion === "descargar" || accion === "preguntar") && !(await usuarioActual(env, request))) {
			return error(
				accion === "descargar" ? "Inicia sesión para abrir el documento." : "Inicia sesión para hacerle preguntas al documento.",
				401,
			);
		}

		if (accion === "descargar" && metodo === "GET") {
			const fila = await env.DB.prepare("SELECT r2_key FROM materiales WHERE id = ?").bind(id).first<{ r2_key: string }>();
			const objeto = fila && (await env.ARCHIVOS.get(fila.r2_key));
			if (!objeto) return error("El archivo ya no está disponible.", 404);
			ctx.waitUntil(env.DB.prepare("UPDATE materiales SET descargas = descargas + 1 WHERE id = ?").bind(id).run());
			const nombre = material.titulo.replace(/[^\p{L}\p{N} _-]/gu, "").trim().replace(/\s+/g, "-") || "material";
			const formato: Formato = fila.r2_key.endsWith(".docx") ? "docx" : "pdf";
			const disposicion = formato === "pdf" ? "inline" : "attachment";
			return new Response(objeto.body, {
				headers: {
					"Content-Type": MIME[formato],
					"Content-Disposition": `${disposicion}; filename*=UTF-8''${encodeURIComponent(nombre)}.${formato}`,
					"Cache-Control": "public, max-age=3600",
					ETag: objeto.httpEtag,
				},
			});
		}

		if (accion === "preguntar" && metodo === "POST") {
			if (material.estado !== "listo") return error("Este material todavía se está procesando.", 409);
			const { pregunta } = (await request.json().catch(() => ({}))) as { pregunta?: string };
			const p = String(pregunta ?? "").trim().slice(0, 400);
			if (p.length < 3) return error("Escribe una pregunta.");
			const texto = await (await env.ARCHIVOS.get(`textos/${id}.md`))?.text();
			if (!texto) return error("No se encontró el texto de este material.", 404);
			const respuesta = await generar(
				env,
				"Eres el asistente de estudio de Separa+. Responde en español, de forma clara y breve (máximo 6 oraciones). " +
					"Primero busca la respuesta en el documento y úsalo como fuente principal. " +
					'Si el documento NO contiene la respuesta, empieza exactamente con "Esto no está en el documento." ' +
					"y luego da una explicación general corta (2 o 3 oraciones) sobre el tema, sin inventar datos del documento. " +
					"Nunca digas que algo está en el documento si no lo está.",
				`Documento "${material.titulo}" (${material.curso}):\n${texto.slice(0, 10000)}\n\nPregunta del estudiante: ${p}`,
			);
			return json({ respuesta });
		}
	}

	return error("Ruta no encontrada.", 404);
}

// ---------------------------------------------------------------- entrypoints

const manejador: ExportedHandler<Env, { id: string }> = {
	async fetch(request, env, ctx) {
		const url = new URL(request.url);
		if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
		try {
			return await manejarApi(request, env, ctx);
		} catch (e) {
			log(env, "error", "Error no controlado", url.pathname, String(e));
			return error("Ocurrió un error inesperado. Intenta de nuevo.", 500);
		}
	},

	async queue(batch, env) {
		for (const mensaje of batch.messages) {
			const { id } = mensaje.body;
			try {
				await procesarMaterial(env, id);
				mensaje.ack();
			} catch (e) {
				log(env, "error", "Fallo al procesar", id, `intento ${mensaje.attempts}`, String(e));
				if (mensaje.attempts >= 3) {
					await env.DB.prepare("UPDATE materiales SET estado = 'error', error = ? WHERE id = ?").bind(String(e).slice(0, 300), id).run();
					mensaje.ack();
				} else {
					mensaje.retry({ delaySeconds: 10 });
				}
			}
		}
	},

	async scheduled(_evento, env, ctx) {
		ctx.waitUntil(guardarEstadisticaSemanal(env));
	},
};

export default manejador;

/**
 * API privada para el Worker de administración (Service Binding / RPC).
 * No tiene URL pública: solo otro Worker de la misma cuenta con el binding puede llamarla.
 */
export class AdminApi extends WorkerEntrypoint<Env> {
	async ambiente() {
		return this.env.ENVIRONMENT;
	}

	async resumen() {
		const porEstado = await this.env.DB.prepare("SELECT estado, COUNT(*) AS total FROM materiales GROUP BY estado").all<{ estado: string; total: number }>();
		const usuarios = await this.env.DB.prepare("SELECT COUNT(*) AS total FROM usuarios").first<{ total: number }>();
		return { ...(await estadisticas(this.env)), porEstado: porEstado.results, usuarios: usuarios?.total ?? 0 };
	}

	async listar(estado?: string) {
		const filtro = estado ? "WHERE m.estado = ?" : "";
		const stmt = this.env.DB.prepare(
			`SELECT m.id, c.nombre AS curso, m.titulo, m.tipo, m.autor, m.tamano, m.estado, m.resumen, m.temas, m.error,
				m.descargas, m.creado_en FROM materiales m JOIN cursos c ON c.id = m.curso_id ${filtro} ORDER BY m.creado_en DESC LIMIT 200`,
		);
		const { results } = await (estado ? stmt.bind(estado) : stmt).all();
		return results;
	}

	async cambiarVisibilidad(id: string, visible: boolean) {
		await this.env.DB.prepare("UPDATE materiales SET estado = ? WHERE id = ?").bind(visible ? "listo" : "oculto", id).run();
		await this.env.CACHE.delete(CLAVE_CURSOS);
		return { ok: true };
	}

	async reprocesar(id: string) {
		await this.env.DB.prepare("UPDATE materiales SET estado = 'procesando', error = NULL WHERE id = ?").bind(id).run();
		await this.env.COLA.send({ id });
		return { ok: true };
	}

	async eliminar(id: string) {
		const fila = await this.env.DB.prepare("SELECT r2_key FROM materiales WHERE id = ?").bind(id).first<{ r2_key: string }>();
		if (!fila) return { ok: false };
		await this.env.ARCHIVOS.delete([fila.r2_key, `textos/${id}.md`]);
		try {
			await this.env.VECTORES.deleteByIds([id]);
		} catch (e) {
			log(this.env, "warn", "No se pudo borrar el vector", id, String(e));
		}
		await this.env.DB.prepare("DELETE FROM guardados WHERE material_id = ?").bind(id).run();
		await this.env.DB.prepare("DELETE FROM materiales WHERE id = ?").bind(id).run();
		await this.env.CACHE.delete(CLAVE_CURSOS);
		return { ok: true };
	}

	async generarEstadistica() {
		await guardarEstadisticaSemanal(this.env);
		return { ok: true };
	}

	// Detalle de cada cuadro del panel.
	async descargas() {
		const r = await this.env.DB.prepare(
			`SELECT m.id, m.titulo, m.descargas, m.estado, c.nombre AS curso FROM materiales m JOIN cursos c ON c.id = m.curso_id
			 WHERE m.descargas > 0 ORDER BY m.descargas DESC, m.titulo LIMIT 100`,
		).all();
		return r.results;
	}

	async visitasPorDia() {
		const r = await this.env.DB.prepare(
			"SELECT substr(clave, 9) AS dia, valor AS visitas FROM contadores WHERE clave LIKE 'visitas:%' ORDER BY clave DESC LIMIT 30",
		).all();
		return { total: await leerVisitas(this.env), dias: r.results };
	}

	async usuarios() {
		const r = await this.env.DB.prepare(
			`SELECT u.id, u.nombre, u.correo, u.creado_en,
			   (SELECT COUNT(*) FROM materiales m WHERE m.usuario_id = u.id) AS aportes,
			   (SELECT COUNT(*) FROM guardados g WHERE g.usuario_id = u.id) AS guardados
			 FROM usuarios u ORDER BY u.creado_en DESC`,
		).all();
		return r.results;
	}

	// Borra la cuenta. Sus documentos siguen publicados, pero sin autor.
	async eliminarUsuario(id: string) {
		const existe = await this.env.DB.prepare("SELECT id FROM usuarios WHERE id = ?").bind(id).first();
		if (!existe) return { ok: false };
		await this.env.DB.batch([
			this.env.DB.prepare("DELETE FROM guardados WHERE usuario_id = ?").bind(id),
			this.env.DB.prepare("UPDATE materiales SET usuario_id = NULL, autor = NULL WHERE usuario_id = ?").bind(id),
			this.env.DB.prepare("DELETE FROM usuarios WHERE id = ?").bind(id),
		]);
		return { ok: true };
	}
}
