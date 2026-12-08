/**
 * Funciones de Inteligencia Artificial (Workers AI + AI Gateway + Vectorize).
 * Todas las llamadas a modelos pasan por AI Gateway, que registra cada uso,
 * guarda en caché respuestas repetidas y permite poner límites.
 */

export const MODELO_TEXTO = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const MODELO_EMBEDDINGS = "@cf/baai/bge-m3"; // multilingüe, 1024 dimensiones

type AiLibre = { run: (modelo: string, entrada: unknown, opciones?: unknown) => Promise<any> };

/** Ejecuta un modelo pasando por AI Gateway; si el gateway falla, llama directo. */
async function correr(env: Env, modelo: string, entrada: unknown): Promise<any> {
	const ai = env.AI as unknown as AiLibre;
	try {
		return await ai.run(modelo, entrada, { gateway: { id: env.AI_GATEWAY_ID, skipCache: false } });
	} catch (e) {
		console.warn("AI Gateway no disponible, se llama directo a Workers AI:", String(e));
		return await ai.run(modelo, entrada);
	}
}

/** Convierte un texto en un vector de 1024 números que representa su significado. */
export async function vectorizar(env: Env, texto: string): Promise<number[]> {
	const r = await correr(env, MODELO_EMBEDDINGS, { text: [texto.slice(0, 6000)] });
	const v = r?.data?.[0];
	if (!Array.isArray(v)) throw new Error("El modelo de embeddings no devolvió un vector");
	return v as number[];
}

/** Pide al modelo de lenguaje una respuesta de texto. */
export async function generar(env: Env, sistema: string, usuario: string, maxTokens = 600): Promise<string> {
	const r = await correr(env, MODELO_TEXTO, {
		messages: [
			{ role: "system", content: sistema },
			{ role: "user", content: usuario },
		],
		max_tokens: maxTokens,
		temperature: 0.3,
	});
	const texto = typeof r?.response === "string" ? r.response : JSON.stringify(r?.response ?? "");
	return texto.trim();
}

/** Extrae el texto de un PDF o Word con la conversión a Markdown de Workers AI. */
export async function documentoATexto(env: Env, nombre: string, blob: Blob): Promise<string> {
	const r = await env.AI.toMarkdown({ name: nombre, blob });
	if (r.format === "error") throw new Error(`No se pudo leer el documento: ${r.error}`);
	return r.data.replace(/\n{3,}/g, "\n\n").trim();
}

/** Genera un resumen corto y una lista de temas a partir del texto del material. */
export async function resumir(env: Env, titulo: string, curso: string, texto: string): Promise<{ resumen: string; temas: string[] }> {
	const sistema =
		"Eres un asistente académico que resume material de estudio universitario en español. " +
		'Responde SOLO con un objeto JSON válido con esta forma: {"resumen": "...", "temas": ["...", "..."]}. ' +
		"El resumen debe tener entre 2 y 4 oraciones, en español claro. Los temas son de 3 a 6 palabras clave cortas.";
	const usuario = `Curso: ${curso}\nTítulo: ${titulo}\n\nContenido del documento:\n${texto.slice(0, 9000)}`;
	const salida = await generar(env, sistema, usuario, 500);
	const json = salida.match(/\{[\s\S]*\}/)?.[0];
	if (json) {
		try {
			const datos = JSON.parse(json) as { resumen?: string; temas?: unknown };
			const temas = Array.isArray(datos.temas) ? datos.temas.map(String).slice(0, 6) : [];
			if (datos.resumen) return { resumen: String(datos.resumen).trim(), temas };
		} catch {
			/* se usa el texto plano abajo */
		}
	}
	return { resumen: salida.slice(0, 800), temas: [] };
}
