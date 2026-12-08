-- Migration number: 0004 Contador de visitas en D1 (antes en KV, que en el plan gratuito permite solo 1 000 escrituras al día)

CREATE TABLE IF NOT EXISTS contadores (
	clave TEXT PRIMARY KEY,
	valor INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO contadores (clave, valor) VALUES ('visitas', 0);
