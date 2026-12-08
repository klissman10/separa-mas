// Separa+ — lógica de la interfaz (sin frameworks).
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

const estado = {
	usuario: null, cursos: [], curso: 0, tipo: "", consulta: "", lista: "aportes",
	material: null, guardado: false, habiaEnProceso: false, turnstileId: null, siteKey: null, sondeo: null, modoAcceso: "ingresar", trasIngresar: null,
};

const COLORES_AREA = {
	"Ingeniería de Software": "#2340b8",
	"Programación": "#7a3fd1",
	"Redes y Telecomunicaciones": "#0f8a8a",
	"Inteligencia Artificial": "#d1497a",
	"Ciencias Básicas": "#e08a00",
	"Seguridad": "#3e7d2a",
	"Otros cursos": "#7a8499",
};
const NOMBRE_TIPO = { separata: "Separata", examen: "Examen", resumen: "Resumen", practica: "Práctica", otro: "Otro" };

const escapar = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const peso = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const fecha = (f) => new Date(f.replace(" ", "T") + "Z").toLocaleDateString("es-PE", { day: "numeric", month: "long", year: "numeric" });
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
const colorCurso = (cursoId) => COLORES_AREA[estado.cursos.find((c) => c.id === cursoId)?.area] ?? COLORES_AREA["Otros cursos"];

async function api(ruta, opciones = {}) {
	const r = await fetch(ruta, { credentials: "same-origin", ...opciones });
	const datos = await r.json().catch(() => ({}));
	if (!r.ok) {
		const e = new Error(datos.error || "No se pudo completar la acción. Revisa tu conexión e intenta de nuevo.");
		e.status = r.status;
		throw e;
	}
	return datos;
}

function avisar(texto) {
	const a = $("#aviso");
	a.textContent = texto;
	a.hidden = false;
	clearTimeout(avisar.t);
	avisar.t = setTimeout(() => (a.hidden = true), 3200);
}

// Resalta en el texto las palabras buscadas, como un resaltador.
function resaltar(texto, consulta) {
	const seguro = escapar(texto);
	const palabras = consulta.toLowerCase().split(/\s+/).filter((p) => p.length >= 4).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
	if (!palabras.length) return seguro;
	return seguro.replace(new RegExp(`(${palabras.join("|")})`, "gi"), "<mark>$1</mark>");
}

// ---------------------------------------------------------------- sesión
function pintarSesion() {
	const u = estado.usuario;
	$("#b-ingresar").hidden = Boolean(u);
	$("#b-cuenta").hidden = !u;
	if (u) $("#b-cuenta").textContent = u.nombre.split(" ")[0];
}

async function cargarSesion() {
	try { estado.usuario = (await api("/api/yo")).usuario; } catch { estado.usuario = null; }
	pintarSesion();
}

function abrirAcceso(modo = "ingresar", despues = null) {
	estado.modoAcceso = modo;
	estado.trasIngresar = despues;
	const registro = modo === "registro";
	$("#a-titulo").textContent = registro ? "Crear una cuenta" : "Iniciar sesión";
	$("#b-acceso").textContent = registro ? "Crear cuenta" : "Iniciar sesión";
	$("#campo-nombre").hidden = !registro;
	$("#medidor").hidden = !registro;
	$("#medidor").dataset.nivel = 0;
	$("#medidor-texto").textContent = "Usa 12 caracteres o más. Una frase corta que recuerdes es una buena contraseña.";
	$("#campo-nombre input").required = registro;
	$("#form-acceso [name=clave]").autocomplete = registro ? "new-password" : "current-password";
	$("#a-pregunta").textContent = registro ? "¿Ya tienes cuenta?" : "¿Aún no tienes cuenta?";
	$("#a-cambiar").textContent = registro ? "Iniciar sesión" : "Crear una cuenta";
	$("#estado-acceso").textContent = "";
	if (!$("#acceso").open) $("#acceso").showModal();
}

$("#b-ingresar").addEventListener("click", () => abrirAcceso("ingresar"));

// ---------------------------------------------------------------- medidor de contraseña
const CLAVES_COMUNES = ["12345678", "123456789", "1234567890", "87654321", "11111111", "password", "password1", "password123", "qwerty123", "contraseña", "contrasena", "clave123", "peru1234", "ayacucho", "huamanga", "abc12345", "abcd1234", "admin123", "estudiante", "universidad", "iloveyou", "teamo123"];
function evaluarClave(clave) {
	const c = clave.toLowerCase();
	if (!clave) return { nivel: 0, texto: "Usa 12 caracteres o más. Una frase corta que recuerdes es una buena contraseña." };
	if (clave.length < 8) return { nivel: 1, texto: `Muy corta: faltan ${8 - clave.length} caracteres.` };
	if (CLAVES_COMUNES.includes(c) || /^(.)\1+$/.test(clave) || "0123456789012 9876543210987 abcdefghijklmnopqrstuvwxyz qwertyuiopasdfghjklzxcvbnm".includes(c) || new Set(c).size < 4)
		return { nivel: 1, texto: "Muy fácil de adivinar: es una contraseña común o una secuencia." };
	const variedad = [/[a-záéíóúñ]/, /[A-ZÁÉÍÓÚÑ]/, /\d/, /[^\w\sáéíóúñÁÉÍÓÚÑ]|\s/].filter((r) => r.test(clave)).length;
	let nivel = clave.length >= 16 ? 3 : clave.length >= 12 ? 2 : 1;
	if (variedad >= 3) nivel++;
	nivel = Math.max(2, Math.min(4, nivel));
	const textos = { 2: "Aceptable. Será más segura si la haces más larga.", 3: "Buena contraseña.", 4: "Contraseña fuerte." };
	return { nivel, texto: textos[nivel] };
}
$("#form-acceso [name=clave]").addEventListener("input", (e) => {
	if (estado.modoAcceso !== "registro") return;
	const { nivel, texto } = evaluarClave(e.target.value);
	$("#medidor").dataset.nivel = nivel;
	$("#medidor-texto").textContent = texto;
});
$("#a-cambiar").addEventListener("click", () => abrirAcceso(estado.modoAcceso === "registro" ? "ingresar" : "registro", estado.trasIngresar));

$("#form-acceso").addEventListener("submit", async (e) => {
	e.preventDefault();
	const datos = Object.fromEntries(new FormData(e.target));
	const msg = $("#estado-acceso");
	msg.className = "estado";
	msg.textContent = estado.modoAcceso === "registro" ? "Creando tu cuenta…" : "Entrando…";
	$("#b-acceso").disabled = true;
	try {
		const ruta = estado.modoAcceso === "registro" ? "/api/registro" : "/api/ingresar";
		const { usuario } = await api(ruta, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(datos) });
		estado.usuario = usuario;
		pintarSesion();
		e.target.reset();
		$("#acceso").close();
		avisar(`Hola, ${usuario.nombre.split(" ")[0]}.`);
		const siguiente = estado.trasIngresar;
		estado.trasIngresar = null;
		if (siguiente) siguiente();
		else if (location.hash === "#/cuenta") mostrarVista();
	} catch (err) {
		msg.className = "estado mal";
		msg.textContent = err.message;
	} finally {
		$("#b-acceso").disabled = false;
	}
});

$("#b-salir").addEventListener("click", async () => {
	await api("/api/salir", { method: "POST" }).catch(() => {});
	estado.usuario = null;
	pintarSesion();
	location.hash = "#/";
	avisar("Cerraste sesión.");
});

// ---------------------------------------------------------------- vistas
function mostrarVista() {
	const cuenta = location.hash === "#/cuenta";
	if (cuenta && !estado.usuario) {
		location.hash = "#/";
		abrirAcceso("ingresar", () => (location.hash = "#/cuenta"));
		return;
	}
	$("#vista-inicio").hidden = cuenta;
	$("#vista-cuenta").hidden = !cuenta;
	$$("[data-vista]").forEach((a) => (cuenta ? a.removeAttribute("aria-current") : a.setAttribute("aria-current", "page")));
	if (cuenta) cargarCuenta();
	window.scrollTo(0, 0);
}
window.addEventListener("hashchange", mostrarVista);

// ---------------------------------------------------------------- cursos (pestañas)
async function cargarCursos() {
	const { cursos } = await api("/api/cursos");
	estado.cursos = cursos;
	const total = cursos.reduce((s, c) => s + c.total, 0);
	const pestanas = [{ id: 0, nombre: "Todo", total, area: null }, ...cursos]
		.map((c) => `<button class="pestana" role="tab" data-id="${c.id}" aria-selected="${c.id === estado.curso}" style="--area:${c.area ? COLORES_AREA[c.area] ?? COLORES_AREA["Otros cursos"] : "#1c2230"}">${escapar(c.nombre)}<span class="cuenta">${c.total}</span></button>`)
		.join("");
	$("#pestanas").innerHTML = pestanas;
	const ordenados = [...cursos].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
	$("#s-curso").innerHTML =
		`<option value="" disabled selected>Elige el curso</option>` +
		ordenados.map((c) => `<option value="${c.id}">${escapar(c.nombre)}</option>`).join("") +
		`<option value="otro">Otro curso (escribirlo)…</option>`;
}

$("#pestanas").addEventListener("click", (e) => {
	const b = e.target.closest(".pestana");
	if (!b) return;
	estado.curso = Number(b.dataset.id);
	estado.consulta = "";
	$("#q").value = "";
	$$(".pestana").forEach((p) => p.setAttribute("aria-selected", String(p === b)));
	cargarMateriales();
});
$("#f-tipo").addEventListener("change", (e) => {
	estado.tipo = e.target.value;
	estado.consulta ? buscar(estado.consulta) : cargarMateriales();
});

// ---------------------------------------------------------------- fichas
function ficha(m) {
	const temas = (m.temas || "").split(",").map((t) => t.trim()).filter(Boolean).slice(0, 4);
	const cuerpo =
		m.estado === "procesando"
			? `<p class="procesando">Preparando el resumen de este documento…</p>`
			: `<p class="ficha-resumen">${resaltar(m.resumen || "Este documento no tiene resumen.", estado.consulta)}</p>`;
	const datos = [escapar(m.curso), m.autor ? `subido por ${escapar(m.autor)}` : "", temas.length ? escapar(temas.join(", ")) : ""].filter(Boolean);
	return `<li class="ficha"><button class="ficha-boton" data-id="${m.id}" style="--area:${colorCurso(m.curso_id)}">
		<h3>${resaltar(m.titulo, estado.consulta)}</h3>
		<div class="ficha-lado"><span class="tipo tipo-${m.tipo}">${NOMBRE_TIPO[m.tipo] ?? m.tipo}</span>${m.formato === "docx" ? `<span class="formato">Word</span>` : ""}<span class="descargas">${plural(m.descargas, "descarga", "descargas")}</span></div>
		<p class="ficha-meta">${datos.map((d) => `<span>${d}</span>`).join("")}</p>
		${cuerpo}
	</button></li>`;
}

function pintarFichas(destino, materiales, vacio) {
	$(destino).innerHTML = materiales.length ? materiales.map(ficha).join("") : `<li class="vacio">${vacio}</li>`;
}

function filtrarTipo(materiales) {
	return estado.tipo ? materiales.filter((m) => m.tipo === estado.tipo) : materiales;
}

async function cargarMateriales() {
	clearTimeout(estado.sondeo);
	const curso = estado.cursos.find((c) => c.id === estado.curso);
	$("#titulo-lista").textContent = curso ? curso.nombre : "Todo el material";
	const p = new URLSearchParams();
	if (estado.curso) p.set("curso", estado.curso);
	if (estado.tipo) p.set("tipo", estado.tipo);
	try {
		const { materiales } = await api(`/api/materiales?${p}`);
		$("#resumen-lista").textContent = materiales.length ? `${plural(materiales.length, "documento", "documentos")}, del más reciente al más antiguo` : "";
		pintarFichas("#fichas", materiales,
			`<strong>Todavía no hay apuntes ${curso ? "de este curso" : "aquí"}.</strong>Si tienes alguno, compártelo y ayuda a tus compañeros.<br><button class="btn btn-azul" type="button" data-accion="subir">Subir apuntes</button>`);
		const enProceso = materiales.some((m) => m.estado === "procesando");
		// Cuando un documento termina de procesarse, se actualizan también los números de las pestañas.
		if (estado.habiaEnProceso && !enProceso) await cargarCursos().catch(() => {});
		estado.habiaEnProceso = enProceso;
		if (enProceso) estado.sondeo = setTimeout(cargarMateriales, 5000);
	} catch (err) {
		pintarFichas("#fichas", [], `<strong>No se pudo cargar el material.</strong>${escapar(err.message)}`);
	}
}

// ---------------------------------------------------------------- búsqueda
async function buscar(q) {
	clearTimeout(estado.sondeo);
	estado.consulta = q;
	$("#titulo-lista").textContent = `Resultados para “${q}”`;
	$("#resumen-lista").textContent = "Buscando…";
	$$(".pestana").forEach((p) => p.setAttribute("aria-selected", "false"));
	document.getElementById("explorar").scrollIntoView({ behavior: "smooth", block: "start" });
	try {
		const r = await api(`/api/buscar?q=${encodeURIComponent(q)}`);
		const materiales = filtrarTipo(r.materiales);
		$("#resumen-lista").innerHTML = materiales.length
			? `${plural(materiales.length, "documento encontrado", "documentos encontrados")}, ${r.modo === "semantica" ? "ordenados por cuánto se parecen a lo que buscas" : "que contienen esas palabras"}. <button type="button" class="pie-link" id="limpiar">Ver todo el material</button>`
			: `<button type="button" class="pie-link" id="limpiar">Ver todo el material</button>`;
		$("#limpiar").onclick = limpiarBusqueda;
		pintarFichas("#fichas", materiales, `<strong>No encontramos apuntes sobre ese tema.</strong>Prueba con otras palabras o revisa las pestañas de cursos.`);
	} catch (err) {
		pintarFichas("#fichas", [], `<strong>La búsqueda no funcionó.</strong>${escapar(err.message)}`);
	}
}

function limpiarBusqueda() {
	estado.consulta = "";
	estado.curso = 0;
	$("#q").value = "";
	$$(".pestana").forEach((p) => p.setAttribute("aria-selected", String(p.dataset.id === "0")));
	cargarMateriales();
}

$("#form-buscar").addEventListener("submit", (e) => {
	e.preventDefault();
	const q = $("#q").value.trim();
	q.length >= 2 ? buscar(q) : limpiarBusqueda();
});
$$(".sugerencia").forEach((b) => b.addEventListener("click", () => { $("#q").value = b.textContent; buscar(b.textContent); }));

// ---------------------------------------------------------------- detalle
async function abrirDetalle(id) {
	const { material: m, guardado } = await api(`/api/materiales/${id}`);
	estado.material = m;
	estado.guardado = guardado;
	const temas = (m.temas || "").split(",").map((t) => t.trim()).filter(Boolean);
	$("#detalle-contenido").innerHTML = `
		<span class="d-curso" style="--area:${colorCurso(m.curso_id)}">${escapar(m.curso)}</span>
		<h2 id="d-titulo">${escapar(m.titulo)}</h2>
		<span class="tipo tipo-${m.tipo}">${NOMBRE_TIPO[m.tipo] ?? m.tipo}</span>
		<dl class="d-datos">
			<div><dt>Subido por</dt><dd>${escapar(m.autor || "Anónimo")}</dd></div>
			<div><dt>Fecha</dt><dd>${fecha(m.creado_en)}</dd></div>
			<div><dt>Archivo</dt><dd>${m.formato === "docx" ? "Word" : "PDF"}, ${peso(m.tamano)}</dd></div>
		</dl>
		<div class="d-resumen">
			<h3>Resumen</h3>
			${m.estado === "procesando" ? `<p>Estamos preparando el resumen. Vuelve a abrir este documento en unos segundos.</p>` : `<p>${escapar(m.resumen || "Este documento no tiene resumen.")}</p>`}
			${temas.length ? `<div class="temas">${temas.map((t) => `<span>${escapar(t)}</span>`).join("")}</div>` : ""}
		</div>
		<div class="d-acciones">
			<button class="btn btn-azul" type="button" id="b-abrir">${m.formato === "docx" ? "Descargar Word" : "Abrir PDF"}</button>
			<button class="btn btn-borde btn-guardar" type="button" id="b-guardar" aria-pressed="${guardado}">${guardado ? "Guardado" : "Guardar"}</button>
		</div>
		${estado.usuario ? "" : `<p class="d-aviso">Puedes leer el resumen sin cuenta. Para abrir el archivo y hacerle preguntas, <button type="button" class="enlace-texto" id="b-aviso-ingresar">inicia sesión</button>.</p>`}`;
	$("#mensajes").innerHTML = "";
	$("#chat").hidden = m.estado !== "listo";
	$("#b-guardar").addEventListener("click", alternarGuardado);
	$("#b-abrir").addEventListener("click", abrirArchivo);
	$("#b-aviso-ingresar")?.addEventListener("click", () => abrirAcceso("ingresar", () => abrirDetalle(m.id)));
	if (!$("#detalle").open) $("#detalle").showModal();
}

// Abrir o descargar el archivo exige sesión; sin ella se pide iniciar sesión y se vuelve al documento.
function abrirArchivo() {
	const m = estado.material;
	if (!estado.usuario) {
		return abrirAcceso("ingresar", async () => {
			await abrirDetalle(m.id);
			avisar(`Listo. Ya puedes ${m.formato === "docx" ? "descargar el Word" : "abrir el PDF"}.`);
		});
	}
	const url = `/api/materiales/${m.id}/descargar`;
	if (m.formato === "docx") location.href = url;
	else window.open(url, "_blank", "noopener");
}

async function alternarGuardado() {
	if (!estado.usuario) return abrirAcceso("ingresar", () => abrirDetalle(estado.material.id));
	const metodo = estado.guardado ? "DELETE" : "POST";
	try {
		const { guardado } = await api(`/api/materiales/${estado.material.id}/guardar`, { method: metodo });
		estado.guardado = guardado;
		const b = $("#b-guardar");
		b.setAttribute("aria-pressed", String(guardado));
		b.textContent = guardado ? "Guardado" : "Guardar";
		avisar(guardado ? "Lo encontrarás en Mi cuenta, en Guardados." : "Ya no está en tus guardados.");
	} catch (err) {
		avisar(err.message);
	}
}

document.addEventListener("click", (e) => {
	const f = e.target.closest(".ficha-boton");
	if (f) return abrirDetalle(f.dataset.id);
	if (e.target.closest("[data-accion=subir]")) abrirSubida();
});

$("#form-preguntar").addEventListener("submit", async (e) => {
	e.preventDefault();
	const pregunta = $("#pregunta").value.trim();
	if (!pregunta || !estado.material) return;
	// Sin sesión: se pide iniciar sesión y la pregunta escrita se envía sola al volver.
	if (!estado.usuario) {
		const id = estado.material.id;
		return abrirAcceso("ingresar", async () => {
			await abrirDetalle(id);
			$("#pregunta").value = pregunta;
			$("#form-preguntar").requestSubmit();
		});
	}
	const lista = $("#mensajes");
	lista.insertAdjacentHTML("beforeend", `<div class="mensaje yo">${escapar(pregunta)}</div><div class="mensaje ia pensando" id="pensando">Leyendo el documento…</div>`);
	$("#pregunta").value = "";
	const pensando = $("#pensando");
	pensando.removeAttribute("id");
	pensando.scrollIntoView({ block: "nearest" });
	try {
		const { respuesta } = await api(`/api/materiales/${estado.material.id}/preguntar`, {
			method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pregunta }),
		});
		pensando.textContent = respuesta;
	} catch (err) {
		pensando.textContent = err.message;
		if (err.status === 401) { estado.usuario = null; pintarSesion(); }
	}
	pensando.classList.remove("pensando");
});

// ---------------------------------------------------------------- subir apuntes
function prepararTurnstile() {
	if (!window.turnstile || !estado.siteKey) return setTimeout(prepararTurnstile, 300);
	if (estado.turnstileId !== null) return window.turnstile.reset(estado.turnstileId);
	estado.turnstileId = window.turnstile.render("#turnstile", { sitekey: estado.siteKey, language: "es" });
}

function abrirSubida() {
	if (!estado.usuario) return abrirAcceso("ingresar", abrirSubida);
	$("#estado-subida").textContent = "";
	$("#s-autor").textContent = `Se publicará a nombre de ${estado.usuario.nombre}.`;
	$("#subida").showModal();
	prepararTurnstile();
}
$("#abrir-subida").addEventListener("click", abrirSubida);

$("#s-curso").addEventListener("change", (e) => {
	const otro = e.target.value === "otro";
	$("#campo-curso-nuevo").hidden = !otro;
	$("#campo-curso-nuevo input").required = otro;
	if (otro) $("#campo-curso-nuevo input").focus();
});

const zona = $("#zona-archivo");
zona.querySelector("input").addEventListener("change", (e) => {
	const f = e.target.files[0];
	$("#archivo-texto").innerHTML = f ? `<b>${escapar(f.name)}</b> · ${peso(f.size)}` : `<b>Elige tu archivo</b> o arrástralo aquí<small>PDF o Word</small>`;
});
["dragenter", "dragover"].forEach((t) => zona.addEventListener(t, () => zona.classList.add("encima")));
["dragleave", "drop"].forEach((t) => zona.addEventListener(t, () => zona.classList.remove("encima")));

$("#form-subida").addEventListener("submit", async (e) => {
	e.preventDefault();
	const form = e.target;
	const msg = $("#estado-subida");
	msg.className = "estado";
	msg.textContent = "Publicando…";
	$("#b-subir").disabled = true;
	try {
		const r = await api("/api/materiales", { method: "POST", body: new FormData(form) });
		msg.className = "estado ok";
		msg.textContent = r.mensaje;
		form.reset();
		$("#archivo-texto").innerHTML = `<b>Elige tu archivo</b> o arrástralo aquí<small>PDF o Word</small>`;
		$("#campo-curso-nuevo").hidden = true;
		estado.curso = 0;
		estado.consulta = "";
		location.hash = "#/";
		await cargarCursos();
		await cargarMateriales();
		setTimeout(() => $("#subida").close(), 1400);
	} catch (err) {
		msg.className = "estado mal";
		msg.textContent = err.message;
		if (err.status === 401) { estado.usuario = null; pintarSesion(); }
	} finally {
		$("#b-subir").disabled = false;
		if (estado.turnstileId !== null) window.turnstile?.reset(estado.turnstileId);
	}
});

// ---------------------------------------------------------------- mi cuenta
async function cargarCuenta() {
	$("#cuenta-nombre").textContent = estado.usuario.nombre;
	$("#cuenta-correo").textContent = estado.usuario.correo;
	$$(".segmento").forEach((s) => s.setAttribute("aria-selected", String(s.dataset.lista === estado.lista)));
	const ruta = estado.lista === "aportes" ? "/api/mis-aportes" : "/api/guardados";
	const vacio = estado.lista === "aportes"
		? `<strong>Aún no compartiste apuntes.</strong>Sube tu primer PDF y aparecerá aquí.<br><button class="btn btn-azul" type="button" data-accion="subir">Subir apuntes</button>`
		: `<strong>No tienes documentos guardados.</strong>Abre cualquier documento y toca "Guardar" para tenerlo a mano.`;
	try {
		const { materiales } = await api(ruta);
		const consulta = estado.consulta;
		estado.consulta = ""; // en Mi cuenta no se resaltan búsquedas anteriores
		pintarFichas("#fichas-cuenta", materiales, vacio);
		estado.consulta = consulta;
	} catch (err) {
		pintarFichas("#fichas-cuenta", [], `<strong>No se pudo cargar.</strong>${escapar(err.message)}`);
	}
}
$$(".segmento").forEach((s) => s.addEventListener("click", () => { estado.lista = s.dataset.lista; cargarCuenta(); }));

// ---------------------------------------------------------------- guía
const abrirGuia = () => $("#guia").showModal();
$("#abrir-guia").addEventListener("click", abrirGuia);
$("#pie-guia").addEventListener("click", abrirGuia);
$("#guia-empezar").addEventListener("click", () => { $("#guia").close(); location.hash = "#/"; $("#q").focus(); });

// Cerrar ventanas al tocar fuera de ellas.
$$("dialog").forEach((d) => d.addEventListener("click", (e) => { if (e.target === d) d.close(); }));

// ---------------------------------------------------------------- inicio
(async () => {
	try { estado.siteKey = (await api("/api/config")).turnstileSiteKey; } catch {}
	await cargarSesion();
	await cargarCursos().catch(() => {});
	mostrarVista();
	await cargarMateriales();
})();
