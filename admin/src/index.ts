/**
 * Separa+ Admin — panel de moderación.
 * Seguridad en dos capas:
 *  1. Zero Trust Access bloquea el Worker en el borde: solo entran los correos autorizados.
 *  2. Este código exige la cabecera que agrega Access (Cf-Access-Authenticated-User-Email);
 *     si Access no está activo, el panel se niega a funcionar (falla cerrado).
 */

interface AdminApi {
	ambiente(): Promise<string>;
	resumen(): Promise<Record<string, unknown>>;
	listar(estado?: string): Promise<Record<string, unknown>[]>;
	cambiarVisibilidad(id: string, visible: boolean): Promise<{ ok: boolean }>;
	reprocesar(id: string): Promise<{ ok: boolean }>;
	eliminar(id: string): Promise<{ ok: boolean }>;
	generarEstadistica(): Promise<{ ok: boolean }>;
}

type EnvAdmin = { ENVIRONMENT: string; WEB: AdminApi };

const ID = /^[0-9a-f-]{36}$/;

function usuario(request: Request, env: EnvAdmin): string | null {
	const correo = request.headers.get("Cf-Access-Authenticated-User-Email");
	if (correo) return correo;
	const host = new URL(request.url).hostname;
	if (env.ENVIRONMENT === "development" && (host === "localhost" || host === "127.0.0.1")) return "local@desarrollo";
	return null;
}

const manejador: ExportedHandler = {
	async fetch(request, envCrudo) {
		const env = envCrudo as unknown as EnvAdmin;
		const url = new URL(request.url);
		const quien = usuario(request, env);
		if (!quien) {
			return new Response(
				"Acceso denegado: este panel solo funciona detrás de Cloudflare Zero Trust Access.",
				{ status: 403, headers: { "Content-Type": "text/plain; charset=utf-8" } },
			);
		}

		if (url.pathname === "/") return new Response(pagina(quien, env.ENVIRONMENT), { headers: { "Content-Type": "text/html; charset=utf-8" } });

		try {
			if (url.pathname === "/api/resumen") return Response.json(await env.WEB.resumen());
			if (url.pathname === "/api/materiales") return Response.json(await env.WEB.listar(url.searchParams.get("estado") || undefined));

			if (request.method === "POST") {
				const { accion, id } = (await request.json()) as { accion?: string; id?: string };
				if (accion === "estadistica") return Response.json(await env.WEB.generarEstadistica());
				if (!id || !ID.test(id)) return Response.json({ error: "ID inválido" }, { status: 400 });
				console.log(`[admin] ${quien} → ${accion} ${id}`);
				if (accion === "ocultar") return Response.json(await env.WEB.cambiarVisibilidad(id, false));
				if (accion === "mostrar") return Response.json(await env.WEB.cambiarVisibilidad(id, true));
				if (accion === "reprocesar") return Response.json(await env.WEB.reprocesar(id));
				if (accion === "eliminar") return Response.json(await env.WEB.eliminar(id));
				return Response.json({ error: "Acción desconocida" }, { status: 400 });
			}
		} catch (e) {
			console.error("[admin] error", String(e));
			return Response.json({ error: "Error al comunicarse con el Worker principal" }, { status: 502 });
		}
		return new Response("No encontrado", { status: 404 });
	},
};

export default manejador;

function pagina(quien: string, ambiente: string) {
	const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
	const nombreAmbiente = ({ development: "Desarrollo", qa: "Calidad (QA)", production: "Producción" } as Record<string, string>)[ambiente] ?? ambiente;
	return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Separa+ · Administración</title>
<meta name="theme-color" content="#2340B8">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..800&display=swap" rel="stylesheet">
<style>
:root{--azul:#2340b8;--azul-osc:#1a2f8a;--res:#ffe45c;--g:#1c2230;--g2:#4a5468;--papel:#f6f8fc;--hoja:#fff;--linea:#d5dcea;--cuad:rgba(35,64,184,.06);--error:#b42318;--ok:#1f7a4d;--ambar:#8a5a00;
font-family:"Archivo",system-ui,sans-serif;color:var(--g);background:var(--papel);color-scheme:light}
@media (prefers-color-scheme:dark){:root{--azul:#3a5be0;--azul-osc:#2a46b8;--g:#e8ecf5;--g2:#a9b3c7;--papel:#10141d;--hoja:#171c28;--linea:#2c3447;--cuad:rgba(120,150,255,.06);--error:#ff8a80;--ok:#6fd3a0;--ambar:#f0c45a;color-scheme:dark}}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;min-height:100vh;line-height:1.5;background-color:var(--papel);background-image:linear-gradient(var(--cuad) 1px,transparent 1px),linear-gradient(90deg,var(--cuad) 1px,transparent 1px);background-size:24px 24px}
button,select{font:inherit;color:inherit}:focus-visible{outline:3px solid var(--res);outline-offset:2px}
.barra{position:sticky;top:0;z-index:5;display:flex;align-items:center;gap:16px;flex-wrap:wrap;padding:12px clamp(16px,4vw,40px);background:var(--azul);color:#fff;border-bottom:3px solid #1c2230}
.marca{display:flex;align-items:center;gap:10px;font-weight:800;font-size:1.25rem;font-variation-settings:"wdth" 115;text-decoration:none;color:#fff}
.marca svg{width:30px;height:30px}.marca small{font-weight:600;font-size:.8rem;background:var(--res);color:#1c2230;padding:2px 8px;border-radius:999px;font-variation-settings:"wdth" 100}
.sesion{margin-left:auto;font-size:.88rem;color:rgba(255,255,255,.88);display:flex;gap:14px;flex-wrap:wrap;align-items:center}
.amb{background:rgba(255,255,255,.14);padding:3px 10px;border-radius:999px;font-weight:600;color:#fff}
.portada{background-color:var(--azul);color:#fff;background-image:linear-gradient(rgba(255,255,255,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.07) 1px,transparent 1px);background-size:24px 24px;padding:28px clamp(16px,4vw,40px) 64px}
.portada-in{max-width:1180px;margin:0 auto}
h1{margin:0;font-size:clamp(1.8rem,4vw,2.6rem);font-weight:800;font-variation-settings:"wdth" 120;letter-spacing:-.02em;line-height:1.05}
.portada p{margin:8px 0 0;color:rgba(255,255,255,.85)}
main{max-width:1180px;margin:-40px auto 0;padding:0 clamp(16px,4vw,40px) 48px;position:relative}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:12px}
.kpi{background:var(--hoja);border:1.5px solid var(--linea);border-radius:10px;padding:14px 16px}
.kpi b{display:block;font-size:1.9rem;font-weight:800;font-variation-settings:"wdth" 115;line-height:1.1}
.kpi span{color:var(--g2);font-size:.88rem}
.kpi.alerta b{color:var(--error)}.kpi.proceso b{color:var(--azul)}
.panel{background:var(--hoja);border:1.5px solid var(--linea);border-radius:10px;padding:20px clamp(14px,2.5vw,24px);margin-top:18px;min-width:0}
.panel-cab{display:flex;justify-content:space-between;align-items:flex-end;gap:12px;flex-wrap:wrap;padding-bottom:14px;border-bottom:2px solid var(--g)}
h2{margin:0;font-size:1.35rem;font-weight:800;font-variation-settings:"wdth" 112}
.sub{margin:4px 0 0;color:var(--g2);font-size:.9rem}
.herr{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.btn{display:inline-flex;align-items:center;gap:6px;border-radius:6px;padding:8px 14px;font-weight:650;cursor:pointer;border:2px solid transparent;white-space:nowrap}
.btn:disabled{opacity:.6;cursor:progress}
.btn-res{background:var(--res);color:#1c2230;border-color:#1c2230;box-shadow:3px 3px 0 #1c2230}
.btn-res:active{transform:translate(2px,2px);box-shadow:1px 1px 0 #1c2230}
.btn-borde{background:var(--hoja);border-color:var(--linea)}.btn-borde:hover{border-color:var(--g2)}
.btn-chico{padding:5px 10px;font-size:.82rem;border-width:1.5px}
.btn-azul{background:var(--azul);color:#fff}.btn-azul:hover{background:var(--azul-osc)}
.btn-peligro{background:var(--hoja);border-color:var(--error);color:var(--error)}.btn-peligro:hover{background:var(--error);color:#fff}
.segmentos{display:flex;gap:6px;flex-wrap:wrap;margin:14px 0 4px}
.seg{background:none;border:1.5px solid var(--linea);border-radius:999px;padding:6px 14px;cursor:pointer;font-weight:600;color:var(--g2)}
.seg[aria-pressed="true"]{background:var(--g);color:var(--hoja);border-color:var(--g)}
.seg small{opacity:.75;margin-left:4px}
.tabla{overflow-x:auto;max-width:100%}
table{border-collapse:collapse;width:100%;font-size:.92rem}
th,td{text-align:left;padding:12px 10px;border-bottom:1px solid var(--linea);vertical-align:top}
th{color:var(--g2);font-weight:650;font-size:.82rem;white-space:nowrap}
td.tit b{display:block;font-size:1rem}
.res{color:var(--g2);max-width:440px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;margin-top:4px}
.err{color:var(--error)}
.pill{display:inline-block;font-size:.78rem;font-weight:650;padding:2px 9px;border-radius:999px;border:1.5px solid currentColor;white-space:nowrap}
.e-listo{color:var(--ok)}.e-procesando{color:var(--azul)}.e-error{color:var(--error)}.e-oculto{color:var(--g2)}
.acc{white-space:nowrap}.acc .btn{margin:0 4px 6px 0}
.vacio{text-align:center;padding:36px 12px;color:var(--g2)}
.dos{display:grid;grid-template-columns:3fr 2fr;gap:18px}.dos>*{min-width:0}
@media (max-width:900px){.dos{grid-template-columns:1fr}}
.top li{display:flex;justify-content:space-between;gap:8px;padding:8px 0;border-bottom:1px solid var(--linea)}
.top{list-style:none;margin:12px 0 0;padding:0}.top li:last-child{border-bottom:0}
.aviso{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);background:var(--g);color:var(--hoja);padding:12px 18px;border-radius:8px;font-weight:550;z-index:20;max-width:calc(100vw - 32px)}
.aviso.mal{background:var(--error);color:#fff}
dialog{border:2px solid #1c2230;border-radius:12px;box-shadow:8px 8px 0 #1c2230;padding:24px;max-width:min(440px,calc(100vw - 24px));background:var(--hoja);color:var(--g)}
dialog::backdrop{background:rgba(16,22,40,.55)}
dialog h3{margin:0 0 8px;font-size:1.25rem;font-weight:800}
dialog p{margin:0 0 18px;color:var(--g2)}
.fila-btn{display:flex;gap:10px;justify-content:flex-end}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
</style></head><body>
<header class="barra">
	<span class="marca"><svg viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="7" width="22" height="20" rx="2" fill="#fff"/><rect x="7" y="4" width="22" height="20" rx="2" fill="#FFE45C" stroke="#1C2230" stroke-width="1.5"/><path d="M18 9v10M13 14h10" stroke="#1C2230" stroke-width="2.4" stroke-linecap="round"/></svg>Separa+ <small>Administración</small></span>
	<div class="sesion"><span>${esc(quien)}</span><span class="amb">${esc(nombreAmbiente)}</span><span>Protegido con Zero Trust Access</span></div>
</header>
<div class="portada"><div class="portada-in">
	<h1>Panel de moderación</h1>
	<p>Revisa lo que suben los estudiantes, oculta o elimina material y sigue las estadísticas del sistema.</p>
</div></div>
<main>
	<section class="kpis" id="kpis" aria-live="polite"></section>

	<section class="panel">
		<div class="panel-cab">
			<div><h2>Documentos</h2><p class="sub" id="actualizado">Cargando…</p></div>
			<div class="herr"><button class="btn btn-borde" id="recargar" type="button">Actualizar datos</button></div>
		</div>
		<div class="segmentos" id="filtros" role="group" aria-label="Filtrar por estado"></div>
		<div class="tabla"><table><thead><tr><th>Documento</th><th>Curso</th><th>Estado</th><th>Descargas</th><th>Subido</th><th>Acciones</th></tr></thead><tbody id="filas"></tbody></table></div>
	</section>

	<div class="dos">
		<section class="panel">
			<div class="panel-cab">
				<div><h2>Estadística semanal</h2><p class="sub">Se guarda sola cada lunes a las 00:00.</p></div>
				<button class="btn btn-res" id="stat" type="button">Guardar estadística ahora</button>
			</div>
			<div class="tabla"><table><thead><tr><th>Fecha</th><th>Documentos</th><th>Descargas</th><th>Curso con más descargas</th></tr></thead><tbody id="semanal"></tbody></table></div>
		</section>
		<section class="panel">
			<div class="panel-cab"><div><h2>Cursos con más material</h2></div></div>
			<ul class="top" id="top"></ul>
		</section>
	</div>
</main>

<dialog id="confirmar">
	<h3>¿Eliminar este documento?</h3>
	<p id="confirmar-texto">Se borrarán el archivo, su texto, su índice de búsqueda y su registro. No se puede deshacer.</p>
	<div class="fila-btn"><button class="btn btn-borde" id="cancelar" type="button">Cancelar</button><button class="btn btn-peligro" id="si-eliminar" type="button">Eliminar</button></div>
</dialog>
<div class="aviso" id="aviso" role="status" hidden></div>

<script>
const $=s=>document.querySelector(s);
const esc=t=>String(t??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]);
const ESTADOS={"":"Todos",listo:"Publicados",procesando:"Procesando",error:"Con error",oculto:"Ocultos"};
let filtro="",conteo={},pendiente=null;
function avisar(t,mal){const a=$("#aviso");a.textContent=t;a.className="aviso"+(mal?" mal":"");a.hidden=false;clearTimeout(avisar.t);avisar.t=setTimeout(()=>a.hidden=true,3200)}
async function api(ruta,op){const r=await fetch(ruta,op);const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||"No se pudo completar la acción.");return d}
function fecha(f){return new Date(String(f).replace(" ","T")+"Z").toLocaleString("es-PE",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})}
function pintarFiltros(){$("#filtros").innerHTML=Object.entries(ESTADOS).map(([k,v])=>'<button class="seg" type="button" data-f="'+k+'" aria-pressed="'+(k===filtro)+'">'+v+(k&&conteo[k]!=null?'<small>'+conteo[k]+'</small>':'')+'</button>').join("")}
async function resumen(){
	const r=await api("/api/resumen");
	conteo=Object.fromEntries((r.porEstado||[]).map(x=>[x.estado,x.total]));
	const t=r.totales||{};
	const k=[["Publicados",conteo.listo||0,""],["Descargas",t.descargas||0,""],["Visitas",r.visitas||0,""],["Usuarios",r.usuarios||0,""],["Procesando",conteo.procesando||0,"proceso"],["Con error",conteo.error||0,(conteo.error?"alerta":"")],["Ocultos",conteo.oculto||0,""]];
	$("#kpis").innerHTML=k.map(([a,b,c])=>'<div class="kpi '+c+'"><b>'+b+'</b><span>'+a+'</span></div>').join("");
	$("#semanal").innerHTML=(r.semanal||[]).length?r.semanal.map(s=>'<tr><td>'+esc(s.semana)+'</td><td>'+s.total_materiales+'</td><td>'+s.total_descargas+'</td><td>'+esc(s.curso_top||"—")+'</td></tr>').join(""):'<tr><td colspan="4" class="vacio">Aún no hay registros semanales.</td></tr>';
	$("#top").innerHTML=(r.cursosTop||[]).length?r.cursosTop.map(c=>'<li><span>'+esc(c.nombre)+'</span><b>'+c.total+'</b></li>').join(""):'<li class="vacio">Sin datos todavía.</li>';
	pintarFiltros();
}
async function lista(){
	const filas=await api("/api/materiales"+(filtro?"?estado="+filtro:""));
	$("#filas").innerHTML=filas.length?filas.map(m=>'<tr><td class="tit"><b>'+esc(m.titulo)+'</b><div class="res'+(m.estado==="error"?" err":"")+'">'+esc(m.estado==="error"?("Error: "+(m.error||"desconocido")):(m.resumen||""))+'</div>'+(m.autor?'<div class="sub">por '+esc(m.autor)+'</div>':'')+'</td><td>'+esc(m.curso)+'</td><td><span class="pill e-'+m.estado+'">'+(ESTADOS[m.estado]||m.estado)+'</span></td><td>'+m.descargas+'</td><td>'+fecha(m.creado_en)+'</td><td class="acc">'
	+(m.estado==="oculto"?'<button class="btn btn-borde btn-chico" data-a="mostrar" data-id="'+m.id+'">Mostrar</button>':'<button class="btn btn-borde btn-chico" data-a="ocultar" data-id="'+m.id+'">Ocultar</button>')
	+'<button class="btn btn-borde btn-chico" data-a="reprocesar" data-id="'+m.id+'">Reprocesar IA</button><button class="btn btn-peligro btn-chico" data-a="eliminar" data-id="'+m.id+'" data-t="'+esc(m.titulo)+'">Eliminar</button></td></tr>').join(""):'<tr><td colspan="6" class="vacio">No hay documentos en este estado.</td></tr>';
}
async function cargar(mensaje){
	try{await Promise.all([resumen(),lista()]);$("#actualizado").textContent="Actualizado a las "+new Date().toLocaleTimeString("es-PE",{hour:"2-digit",minute:"2-digit",second:"2-digit"});if(mensaje)avisar(mensaje)}
	catch(e){avisar(e.message,true)}
}
const TEXTOS={ocultar:"Documento oculto: ya no aparece para los estudiantes.",mostrar:"Documento visible otra vez.",reprocesar:"Enviado a la cola: la IA lo procesará en unos segundos.",eliminar:"Documento eliminado.",estadistica:"Estadística guardada."};
async function accion(a,id,boton){
	if(boton)boton.disabled=true;
	try{await api("/api/accion",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion:a,id})});await cargar(TEXTOS[a])}
	catch(e){avisar(e.message,true)}
	finally{if(boton)boton.disabled=false}
}
$("#filtros").onclick=e=>{const b=e.target.closest(".seg");if(!b)return;filtro=b.dataset.f;pintarFiltros();lista().catch(x=>avisar(x.message,true))};
$("#filas").onclick=e=>{const b=e.target.closest("button[data-a]");if(!b)return;if(b.dataset.a==="eliminar"){pendiente=b;$("#confirmar-texto").textContent="Se borrarán “"+b.dataset.t+"”, su archivo, su texto y su índice de búsqueda. No se puede deshacer.";$("#confirmar").showModal();return}accion(b.dataset.a,b.dataset.id,b)};
$("#cancelar").onclick=()=>{$("#confirmar").close();pendiente=null};
$("#si-eliminar").onclick=()=>{$("#confirmar").close();if(pendiente)accion("eliminar",pendiente.dataset.id,pendiente);pendiente=null};
$("#recargar").onclick=async e=>{const b=e.currentTarget;b.disabled=true;await cargar("Datos actualizados.");b.disabled=false};
$("#stat").onclick=e=>accion("estadistica",undefined,e.currentTarget);
cargar();
</script></body></html>`;
}
