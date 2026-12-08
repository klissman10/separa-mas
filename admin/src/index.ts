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
	return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Separa+ Admin</title>
<style>
:root{--f:#f6f1e7;--t:#1d1b16;--t2:#5b554a;--l:#ddd2bf;--a:#c2410c;--c:#fffdf8;font-family:Inter,system-ui,sans-serif;color:var(--t);background:var(--f)}
@media (prefers-color-scheme:dark){:root{--f:#16140f;--t:#f1ebdf;--t2:#b3aa99;--l:#3a342a;--a:#fb923c;--c:#1d1a14}}
body{margin:0;background:var(--f)}header{display:flex;justify-content:space-between;align-items:center;padding:14px 24px;border-bottom:1px solid var(--l);gap:12px;flex-wrap:wrap}
h1{font-family:Georgia,serif;margin:0;font-size:1.4rem}h1 b{color:var(--a)}main{padding:24px;max-width:1200px;margin:auto}
.who{color:var(--t2);font-size:.85rem}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:20px}
.kpi{background:var(--c);border:1px solid var(--l);border-radius:12px;padding:14px}.kpi b{display:block;font-size:1.6rem;font-family:Georgia,serif}.kpi span{color:var(--t2);font-size:.85rem}
.barra{display:flex;gap:10px;align-items:center;margin:0 0 12px;flex-wrap:wrap}select,button{font:inherit;border:1px solid var(--l);background:var(--c);color:var(--t);border-radius:8px;padding:7px 12px;cursor:pointer}
button.peligro{border-color:#dc2626;color:#dc2626}.tabla{overflow-x:auto;background:var(--c);border:1px solid var(--l);border-radius:12px}
table{border-collapse:collapse;width:100%;font-size:.9rem}th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--l);vertical-align:top}th{color:var(--t2);font-weight:600;font-size:.8rem;text-transform:uppercase;letter-spacing:.05em}
td.acc{white-space:nowrap}td.acc button{padding:4px 8px;font-size:.8rem;margin:0 2px 4px 0}.e{font-size:.75rem;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--f)}
.e-listo{color:#16a34a}.e-procesando{color:var(--a)}.e-error{color:#dc2626}.e-oculto{color:var(--t2)}.res{color:var(--t2);max-width:380px}
</style></head><body>
<header><h1>Separa<b>+</b> · Panel de administración</h1><div class="who">Sesión: ${esc(quien)} · ambiente <b>${esc(ambiente)}</b> · protegido con Zero Trust Access</div></header>
<main>
<div class="kpis" id="kpis"></div>
<div class="barra"><select id="estado"><option value="">Todos los estados</option><option value="listo">Listos</option><option value="procesando">Procesando</option><option value="error">Con error</option><option value="oculto">Ocultos</option></select>
<button id="recargar">Recargar</button><button id="stat">Generar estadística semanal ahora</button></div>
<div class="tabla"><table><thead><tr><th>Material</th><th>Curso</th><th>Estado</th><th>Descargas</th><th>Subido</th><th>Acciones</th></tr></thead><tbody id="filas"></tbody></table></div>
</main>
<script>
const $=s=>document.querySelector(s);const esc=t=>String(t??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]);
async function resumen(){const r=await (await fetch("/api/resumen")).json();const p=Object.fromEntries((r.porEstado||[]).map(x=>[x.estado,x.total]));
$("#kpis").innerHTML=[["Materiales visibles",r.totales?.materiales],["Descargas",r.totales?.descargas],["Visitas",r.visitas],["Procesando",p.procesando||0],["Con error",p.error||0],["Ocultos",p.oculto||0]].map(([a,b])=>'<div class="kpi"><b>'+(b??0)+'</b><span>'+a+'</span></div>').join("")}
async function lista(){const e=$("#estado").value;const filas=await (await fetch("/api/materiales"+(e?"?estado="+e:""))).json();
$("#filas").innerHTML=filas.length?filas.map(m=>'<tr><td><b>'+esc(m.titulo)+'</b><div class="res">'+esc(m.resumen||m.error||"")+'</div></td><td>'+esc(m.curso)+'</td><td><span class="e e-'+m.estado+'">'+m.estado+'</span></td><td>'+m.descargas+'</td><td>'+esc(m.creado_en)+'</td><td class="acc">'
+(m.estado==="oculto"?'<button data-a="mostrar" data-id="'+m.id+'">Mostrar</button>':'<button data-a="ocultar" data-id="'+m.id+'">Ocultar</button>')
+'<button data-a="reprocesar" data-id="'+m.id+'">Reprocesar IA</button><button class="peligro" data-a="eliminar" data-id="'+m.id+'">Eliminar</button></td></tr>').join(""):'<tr><td colspan="6">Sin materiales.</td></tr>'}
async function accion(accion,id){const r=await fetch("/api/accion",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accion,id})});if(!r.ok)alert((await r.json()).error);await Promise.all([resumen(),lista()])}
$("#filas").onclick=e=>{const b=e.target.closest("button");if(!b)return;if(b.dataset.a==="eliminar"&&!confirm("¿Eliminar definitivamente este material (PDF, texto, vector y registro)?"))return;accion(b.dataset.a,b.dataset.id)};
$("#estado").onchange=lista;$("#recargar").onclick=()=>{resumen();lista()};$("#stat").onclick=()=>accion("estadistica");
resumen();lista();
</script></body></html>`;
}
