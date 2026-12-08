-- Migration number: 0001 Esquema inicial de Separa+

CREATE TABLE IF NOT EXISTS cursos (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	codigo TEXT NOT NULL UNIQUE,
	nombre TEXT NOT NULL,
	area TEXT NOT NULL DEFAULT 'General'
);

CREATE TABLE IF NOT EXISTS materiales (
	id TEXT PRIMARY KEY,
	curso_id INTEGER NOT NULL REFERENCES cursos (id),
	titulo TEXT NOT NULL,
	tipo TEXT NOT NULL CHECK (tipo IN ('separata', 'examen', 'resumen', 'practica', 'otro')),
	autor TEXT,
	r2_key TEXT NOT NULL,
	tamano INTEGER NOT NULL,
	estado TEXT NOT NULL DEFAULT 'procesando' CHECK (estado IN ('procesando', 'listo', 'error', 'oculto')),
	resumen TEXT,
	temas TEXT,
	error TEXT,
	descargas INTEGER NOT NULL DEFAULT 0,
	creado_en TEXT NOT NULL DEFAULT (datetime('now')),
	procesado_en TEXT
);

CREATE INDEX IF NOT EXISTS idx_materiales_curso ON materiales (curso_id);
CREATE INDEX IF NOT EXISTS idx_materiales_estado ON materiales (estado);

CREATE TABLE IF NOT EXISTS estadisticas (
	id INTEGER PRIMARY KEY AUTOINCREMENT,
	semana TEXT NOT NULL,
	total_materiales INTEGER NOT NULL,
	total_descargas INTEGER NOT NULL,
	curso_top TEXT,
	creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);
