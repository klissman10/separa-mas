-- Migration number: 0003 Cuentas de usuario y materiales guardados

CREATE TABLE IF NOT EXISTS usuarios (
	id TEXT PRIMARY KEY,
	nombre TEXT NOT NULL,
	correo TEXT NOT NULL UNIQUE,
	clave_hash TEXT NOT NULL,
	clave_sal TEXT NOT NULL,
	creado_en TEXT NOT NULL DEFAULT (datetime('now'))
);

ALTER TABLE materiales ADD COLUMN usuario_id TEXT REFERENCES usuarios (id);
CREATE INDEX IF NOT EXISTS idx_materiales_usuario ON materiales (usuario_id);

CREATE TABLE IF NOT EXISTS guardados (
	usuario_id TEXT NOT NULL REFERENCES usuarios (id),
	material_id TEXT NOT NULL REFERENCES materiales (id) ON DELETE CASCADE,
	creado_en TEXT NOT NULL DEFAULT (datetime('now')),
	PRIMARY KEY (usuario_id, material_id)
);
