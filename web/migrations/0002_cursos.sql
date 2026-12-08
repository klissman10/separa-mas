-- Migration number: 0002 Catálogo inicial de cursos

INSERT OR IGNORE INTO cursos (codigo, nombre, area) VALUES
	('ARQ-SW', 'Arquitectura de Software', 'Ingeniería de Software'),
	('BD-I', 'Base de Datos I', 'Ingeniería de Software'),
	('PRG-I', 'Programación I', 'Programación'),
	('ED', 'Estructura de Datos', 'Programación'),
	('RED', 'Redes de Datos', 'Redes y Telecomunicaciones'),
	('TEL', 'Telecomunicaciones', 'Redes y Telecomunicaciones'),
	('IA-I', 'Inteligencia Artificial I', 'Inteligencia Artificial'),
	('CAL-I', 'Cálculo I', 'Ciencias Básicas'),
	('FIS-I', 'Física I', 'Ciencias Básicas'),
	('EST', 'Estadística y Probabilidades', 'Ciencias Básicas'),
	('QA', 'Pruebas y Calidad de Software', 'Ingeniería de Software'),
	('FOR', 'Informática Forense', 'Seguridad');
