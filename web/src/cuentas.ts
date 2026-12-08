/**
 * Cuentas de usuario de Separa+.
 * - Contraseñas: PBKDF2-SHA256 (100 000 iteraciones) con sal aleatoria, guardadas en D1.
 * - Sesiones: token aleatorio guardado en KV con caducidad de 30 días, enviado en una cookie HttpOnly.
 */

export type Usuario = { id: string; nombre: string; correo: string };

const COOKIE = "separa_sesion";
const DURACION = 60 * 60 * 24 * 30; // 30 días

const hex = (b: ArrayBuffer | Uint8Array) =>
	[...new Uint8Array(b instanceof Uint8Array ? b : new Uint8Array(b))].map((x) => x.toString(16).padStart(2, "0")).join("");
const deHex = (s: string) => new Uint8Array(s.match(/.{2}/g)!.map((h) => parseInt(h, 16)));

async function derivar(clave: string, sal: Uint8Array): Promise<string> {
	const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(clave), "PBKDF2", false, ["deriveBits"]);
	const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: sal, iterations: 100_000 }, base, 256);
	return hex(bits);
}

function iguales(a: string, b: string) {
	if (a.length !== b.length) return false;
	let r = 0;
	for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return r === 0;
}

// Contraseñas muy usadas que se rechazan aunque tengan 8 caracteres o más.
const COMUNES = new Set([
	"12345678", "123456789", "1234567890", "87654321", "11111111", "00000000", "12341234", "11223344",
	"password", "password1", "password123", "passw0rd", "qwerty123", "qwertyui", "asdfghjk", "zxcvbnm1",
	"iloveyou", "princess", "sunshine", "football", "baseball", "superman", "whatever", "trustno1",
	"contraseña", "contrasena", "contraseña1", "contrasena1", "clave123", "miclave123", "teamo123", "tequiero",
	"peru1234", "peru2024", "peru2025", "peru2026", "lima1234", "ayacucho", "huamanga", "universidad",
	"estudiante", "abc12345", "abcd1234", "a1234567", "admin123", "welcome1", "bienvenido", "separamas",
]);

/** Devuelve el motivo por el que la contraseña es débil, o null si es aceptable. */
export function problemaClave(clave: string, correo = "", nombre = ""): string | null {
	const c = clave.toLowerCase();
	if (clave.length < 8) return "La contraseña debe tener al menos 8 caracteres.";
	if (clave.length > 128) return "La contraseña es demasiado larga (máximo 128 caracteres).";
	if (COMUNES.has(c)) return "Esa contraseña es de las más usadas y fáciles de adivinar. Elige otra.";
	if (/^(.)\1+$/.test(clave)) return "La contraseña no puede ser un mismo carácter repetido.";
	const secuencias = ["0123456789012", "9876543210987", "abcdefghijklmnopqrstuvwxyz", "qwertyuiopasdfghjklzxcvbnm"];
	if (secuencias.some((sec) => sec.includes(c))) return "La contraseña no puede ser una secuencia como 12345678 o abcdefgh.";
	const usuarioCorreo = correo.split("@")[0]?.toLowerCase();
	if (usuarioCorreo && usuarioCorreo.length >= 4 && c.includes(usuarioCorreo)) return "La contraseña no debe contener tu correo.";
	const primerNombre = nombre.split(/\s+/)[0]?.toLowerCase();
	if (primerNombre && primerNombre.length >= 4 && c.replace(/[^a-záéíóúñ]/g, "") === primerNombre) return "La contraseña no debe ser solo tu nombre.";
	if (new Set(c).size < 4) return "La contraseña usa muy pocos caracteres distintos.";
	return null;
}

export function validarRegistro(nombre: string, correo: string, clave: string): string | null {
	if (nombre.length < 2 || nombre.length > 60) return "Escribe tu nombre (entre 2 y 60 letras).";
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correo) || correo.length > 120) return "Escribe un correo válido.";
	return problemaClave(clave, correo, nombre);
}

export async function crearUsuario(env: Env, nombre: string, correo: string, clave: string): Promise<Usuario | null> {
	const existe = await env.DB.prepare("SELECT 1 FROM usuarios WHERE correo = ?").bind(correo).first();
	if (existe) return null;
	const sal = crypto.getRandomValues(new Uint8Array(16));
	const id = crypto.randomUUID();
	await env.DB.prepare("INSERT INTO usuarios (id, nombre, correo, clave_hash, clave_sal) VALUES (?, ?, ?, ?, ?)")
		.bind(id, nombre, correo, await derivar(clave, sal), hex(sal))
		.run();
	return { id, nombre, correo };
}

export async function verificarUsuario(env: Env, correo: string, clave: string): Promise<Usuario | null> {
	const fila = await env.DB.prepare("SELECT id, nombre, correo, clave_hash, clave_sal FROM usuarios WHERE correo = ?")
		.bind(correo)
		.first<Usuario & { clave_hash: string; clave_sal: string }>();
	// Se calcula el hash aunque el correo no exista, para no revelar qué correos están registrados.
	const calculado = await derivar(clave, fila ? deHex(fila.clave_sal) : new Uint8Array(16));
	if (!fila || !iguales(calculado, fila.clave_hash)) return null;
	return { id: fila.id, nombre: fila.nombre, correo: fila.correo };
}

export async function abrirSesion(env: Env, usuario: Usuario): Promise<string> {
	const token = hex(crypto.getRandomValues(new Uint8Array(32)));
	await env.CACHE.put(`sesion:${token}`, JSON.stringify(usuario), { expirationTtl: DURACION });
	return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DURACION}`;
}

function tokenDe(request: Request): string | null {
	const cookie = request.headers.get("Cookie") ?? "";
	const m = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([0-9a-f]{64})`));
	return m ? m[1] : null;
}

export async function usuarioActual(env: Env, request: Request): Promise<Usuario | null> {
	const token = tokenDe(request);
	if (!token) return null;
	const usuario = await env.CACHE.get<Usuario>(`sesion:${token}`, "json");
	if (!usuario) return null;
	// Si el administrador eliminó la cuenta, la sesión ya no sirve.
	const existe = await env.DB.prepare("SELECT 1 FROM usuarios WHERE id = ?").bind(usuario.id).first();
	return existe ? usuario : null;
}

export async function cerrarSesion(env: Env, request: Request): Promise<string> {
	const token = tokenDe(request);
	if (token) await env.CACHE.delete(`sesion:${token}`);
	return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
