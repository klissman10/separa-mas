# Separa+

**Banco colaborativo de material de estudio con inteligencia artificial, construido 100 % sobre Cloudflare.**

Proyecto integrador del curso de Arquitectura de Software — Klissman Yupanqui Bautista.

## Demo en vivo

| Ambiente | Página pública | Panel de administración (Zero Trust Access) |
|---|---|---|
| Producción | https://separa-mas.klissman-yupanqui-27.workers.dev | https://separa-mas-admin.klissman-yupanqui-27.workers.dev |
| Calidad (QA) | https://separa-mas-qa.klissman-yupanqui-27.workers.dev | https://separa-mas-admin-qa.klissman-yupanqui-27.workers.dev |
| Desarrollo | https://separa-mas-dev.klissman-yupanqui-27.workers.dev | https://separa-mas-admin-dev.klissman-yupanqui-27.workers.dev |

## El problema

Cada semestre, las separatas, los exámenes pasados y los resúmenes de los cursos se pierden en grupos de WhatsApp y en carpetas personales. El estudiante nuevo no encuentra el material, y cuando lo encuentra, no sabe de qué trata cada archivo sin abrirlo uno por uno.

## La solución

Separa+ es una aplicación web donde:

1. El estudiante **sube un PDF** y elige el curso y el tipo (separata, examen, resumen, práctica).
2. Una **cola** procesa el archivo en segundo plano: **Workers AI** extrae el texto y escribe un **resumen con temas**.
3. Cualquiera puede **buscar por significado** ("patrones de diseño", "subnetting") gracias a **Vectorize**.
4. Se le puede **hacer preguntas a un material** y la IA responde usando solo ese documento.
5. Un **panel de administración protegido con Zero Trust Access** permite ocultar, reprocesar o eliminar material.

## Arquitectura

```
                    Usuario (navegador)
                           │  HTTPS · CDN · DDoS (red de Cloudflare)
                           ▼
 ┌──────────────── Worker  separa-mas ─────────────────┐
 │  Static Assets (public/)      API /api/*            │
 │  Turnstile ─ Rate Limiting ─ Version Metadata       │
 │      │            │             │          │        │
 │     R2           D1            KV      Vectorize    │
 │   (PDF y      (cursos,      (caché y   (búsqueda    │
 │    texto)     materiales)   visitas)   semántica)   │
 │      │                                              │
 │      └──► Queue separa-mas-procesar ──► consumidor  │
 │                 Workers AI (toMarkdown, Llama 3.3,  │
 │                 bge-m3) a través de AI Gateway      │
 │  Cron Trigger semanal ──► tabla estadisticas        │
 │  AdminApi (WorkerEntrypoint, RPC privado)           │
 └───────────────────────▲─────────────────────────────┘
                         │ Service Binding
 ┌────── Worker  separa-mas-admin ──────┐
 │  Zero Trust Access (login por correo) │
 └───────────────────────────────────────┘
```

| Servicio de Cloudflare | Uso en Separa+ |
|---|---|
| Workers | API REST, consumidor de la cola y tarea programada |
| Static Assets | Página web (HTML, CSS y JS) servida desde el borde |
| D1 | Base SQL: cursos, materiales y estadísticas (migraciones versionadas) |
| R2 | PDFs originales y texto extraído |
| KV | Caché de la lista de cursos y contador de visitas |
| Queues | Procesamiento asíncrono de cada PDF, con reintentos |
| Workers AI | PDF → texto (`toMarkdown`), resumen (Llama 3.3 70B), embeddings (bge-m3) |
| AI Gateway | Registro, caché y límite de las llamadas a la IA |
| Vectorize | Índice de 1024 dimensiones para la búsqueda semántica |
| Turnstile | Anti-bots en el formulario de subida |
| Rate Limiting | Máximo 5 subidas por minuto por IP |
| Cron Triggers | Estadística semanal (lunes 00:00, hora de Perú) |
| Service Bindings (RPC) | El panel admin llama al Worker público sin exponer la base |
| Zero Trust Access | Protege el panel de administración |
| Observability y versiones | Logs, etiquetas `v1.0.0` y metadatos de versión en `/api/info` |
| Red de Cloudflare | HTTPS automático, CDN y protección DDoS en `workers.dev` |

## Ambientes

| Ambiente | Modo | Worker público | Worker admin | Base D1 |
|---|---|---|---|---|
| Desarrollo | `--mode development` | `separa-mas-dev` | `separa-mas-admin-dev` | `separa-mas-db-dev` |
| Calidad | `--mode qa` | `separa-mas-qa` | `separa-mas-admin-qa` | `separa-mas-db-qa` |
| Producción | `--mode production` | `separa-mas` | `separa-mas-admin` | `separa-mas-db` |

Cada ambiente tiene su propio bucket R2, KV, cola e índice Vectorize.

## Estructura

```
web/        Worker público (cloudflare.config.ts, src/, public/, migrations/)
admin/      Worker de administración (Zero Trust Access + Service Binding)
scripts/    Scripts de PowerShell para crear recursos y desplegar
demo/       PDFs de ejemplo para probar la aplicación
```

## Cómo desplegar (Windows / PowerShell)

Requisitos: Node.js 22.18 o superior, `npm install --global cf` y `cf auth login`.

```powershell
# 1. Crear recursos (D1, KV, R2, Queues, Vectorize, AI Gateway) de los 3 ambientes
powershell -ExecutionPolicy Bypass -File scripts\1-crear-recursos.ps1

# 2. Primer despliegue en Desarrollo (para conocer tu subdominio workers.dev)
powershell -ExecutionPolicy Bypass -File scripts\2-desplegar.ps1 -Modo development

# 3. Crear el widget de Turnstile y guardar sus claves
powershell -ExecutionPolicy Bypass -File scripts\3-turnstile.ps1

# 4. Desplegar los tres ambientes
powershell -ExecutionPolicy Bypass -File scripts\2-desplegar.ps1 -Modo todos
```

Luego, en el panel de Cloudflare: **Workers & Pages → separa-mas-admin → Settings → Domains & Routes → workers.dev → Enable Cloudflare Access**.

## Desarrollo local

```powershell
cd web
cf d1 migrations apply 00000000-0000-4000-8000-000000000001 --local --mode development
cf dev --mode development
```

Workers AI y Vectorize no tienen simulación local: se conectan a tu cuenta. Para probar sin cuenta: `SIN_IA=1 cf dev --mode development`.

## API

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/info` | Ambiente, versión y nodo de Cloudflare que respondió |
| GET | `/api/cursos` | Cursos con cantidad de materiales (caché KV, cabecera `X-Cache-KV`) |
| GET | `/api/materiales?curso=&tipo=` | Lista de materiales |
| POST | `/api/materiales` | Subir PDF (multipart + Turnstile) |
| GET | `/api/materiales/:id` | Detalle |
| GET | `/api/materiales/:id/descargar` | PDF desde R2 |
| POST | `/api/materiales/:id/preguntar` | Pregunta a la IA sobre el documento |
| GET | `/api/buscar?q=` | Búsqueda semántica (Vectorize) con respaldo por palabras (D1) |
| GET | `/api/estadisticas` | Totales, cursos top, historial semanal y visitas |
