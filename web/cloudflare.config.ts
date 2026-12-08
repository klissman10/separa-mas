import { bindings, defineConfig, triggers } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };
// IDs reales de D1 y KV, si existe el índice Vectorize y la clave pública de Turnstile (los llena scripts/1-crear-recursos.ps1).
import recursos from "./recursos.json" with { type: "json" };

/**
 * Separa+ — Worker público.
 * Tres ambientes aislados (Desarrollo, Calidad y Producción), cada uno con
 * sus propios recursos: base D1, bucket R2, KV, cola e índice Vectorize.
 *
 *   cf deploy --mode development   → separa-mas-dev
 *   cf deploy --mode qa            → separa-mas-qa
 *   cf deploy --mode production    → separa-mas
 */
type Ambiente = "development" | "qa" | "production";

const AMBIENTES: Record<Ambiente, { sufijo: string; logLevel: string }> = {
	development: { sufijo: "-dev", logLevel: "debug" },
	qa: { sufijo: "-qa", logLevel: "info" },
	production: { sufijo: "", logLevel: "warn" },
};

// ID usado solo por la simulación local (cf dev / --local) mientras no exista la base real.
const D1_LOCAL = "00000000-0000-4000-8000-000000000001";

// Clave pública de Turnstile. Sin widget propio se usa la de prueba, que siempre aprueba.
const TURNSTILE_SITE_KEY = recursos.turnstileSiteKey || "1x00000000000000000000AA";

// SIN_IA=1 desactiva Workers AI y Vectorize (que solo existen en la nube) para pruebas locales sin cuenta.
const SIN_IA = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SIN_IA === "1";

export default defineConfig(({ mode }) => {
	const ambiente: Ambiente = mode && mode in AMBIENTES ? (mode as Ambiente) : "production";
	const cfg = AMBIENTES[ambiente];
	const ids = recursos[ambiente];
	const s = cfg.sufijo;

	return {
		worker: {
			name: `separa-mas${s}`,
			compatibilityDate: "2026-12-03",
			compatibilityFlags: ["nodejs_compat"],
			entrypoint,
			// Archivos estáticos (public/) servidos por la red de Cloudflare; /api/* va al Worker.
			assets: { notFoundHandling: "404-page", runWorkerFirst: ["/api/*"] },
			observability: { enabled: true, logs: { enabled: true, invocationLogs: true } },
			triggers: [
				// Consumidor de la cola: procesa cada PDF en segundo plano.
				triggers.queue({ name: `separa-mas-procesar${s}`, maxBatchSize: 1, maxRetries: 2 }),
				// Cron: estadística semanal (lunes 00:00 hora de Perú = 05:00 UTC).
				triggers.scheduled({ schedule: "0 5 * * 1" }),
			],
			env: {
				ENVIRONMENT: bindings.text(ambiente),
				LOG_LEVEL: bindings.text(cfg.logLevel),
				AI_GATEWAY_ID: bindings.text("separa-mas"),
				TURNSTILE_SITE_KEY: bindings.text(TURNSTILE_SITE_KEY),
				TURNSTILE_SECRET: bindings.secret(),
				ASSETS: bindings.assets(),
				DB: bindings.d1({ name: `separa-mas-db${s}`, id: ids.d1Id || D1_LOCAL }),
				ARCHIVOS: bindings.r2({ name: `separa-mas-archivos${s}` }),
				CACHE: bindings.kv(ids.kvId ? { id: ids.kvId } : {}),
				COLA: bindings.queue<{ id: string }>({ name: `separa-mas-procesar${s}` }),
				AI: (SIN_IA ? undefined : bindings.ai()) as ReturnType<typeof bindings.ai>,
				// Vectorize solo se conecta cuando recursos.json indica que el índice ya existe.
				VECTORES: (SIN_IA || !ids.vectorize ? undefined : bindings.vectorize({ name: `separa-mas-vectores${s}` })) as ReturnType<typeof bindings.vectorize>,
				LIMITE_SUBIDAS: bindings.rateLimit({ namespace: "1001", simple: { limit: 5, period: 60 } }),
				VERSION: bindings.versionMetadata(),
			},
		},
	};
});
