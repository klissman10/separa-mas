import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

/**
 * Separa+ — Worker de administración.
 * No tiene acceso directo a la base de datos: habla con el Worker público por
 * un Service Binding (RPC) a su entrypoint privado AdminApi.
 * En Cloudflare queda protegido con Zero Trust Access (inicio de sesión por correo).
 */
type Ambiente = "development" | "qa" | "production";
const SUFIJOS: Record<Ambiente, string> = { development: "-dev", qa: "-qa", production: "" };

export default defineConfig(({ mode }) => {
	const ambiente: Ambiente = mode && mode in SUFIJOS ? (mode as Ambiente) : "production";
	const s = SUFIJOS[ambiente];
	return {
		worker: {
			name: `separa-mas-admin${s}`,
			compatibilityDate: "2026-12-03",
			entrypoint,
			observability: { enabled: true },
			env: {
				ENVIRONMENT: bindings.text(ambiente),
				WEB: bindings.worker({ worker: `separa-mas${s}`, exportName: "AdminApi" }),
			},
		},
	};
});
