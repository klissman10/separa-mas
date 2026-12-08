# Instrucciones para el Agente de IA

- Al interactuar con Cloudflare en este proyecto, utiliza siempre el CLI `cf` (`cloudflare.config.ts`). No agregues archivos `wrangler.jsonc` ni `wrangler.toml`.
- Antes de ejecutar comandos de API desconocidos, descúbrelos con `cf cli search "<tarea>"` e inspecciona sus parámetros con `cf schema <comando>` o `--help`.
- Previsualiza siempre despliegues y cambios de infraestructura con `--dry-run` antes de ejecutarlos en firme.
- Hay tres ambientes (`--mode development | qa | production`) con recursos separados; nunca uses la base de producción para pruebas.
- Pregunta antes de hacer cualquier cosa que cueste dinero o que borre algo.
