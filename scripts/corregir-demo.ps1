# Corrige curso, tipo y titulo de los 4 PDF de ejemplo en la base D1 de PRODUCCION.
# Solo actualiza filas (UPDATE); no borra nada.
$db = "093afa35-ca3a-440a-a637-687a358f2745"
$sql = @"
UPDATE materiales SET curso_id = 5, tipo = 'practica', titulo = 'Práctica resuelta de subnetting con VLSM' WHERE id = 'c651af01-4cfa-4ebd-aa95-751101fcaac2';
UPDATE materiales SET curso_id = 2, tipo = 'separata', titulo = 'Separata de normalización (1FN, 2FN, 3FN)' WHERE id = '5c6a35ee-3ce7-4846-8ed6-da3598d96144';
UPDATE materiales SET curso_id = 1, tipo = 'resumen', titulo = 'Resumen de patrones de diseño GoF y MVC' WHERE id = '395266de-4de8-46ba-b476-9170c164fd65';
UPDATE materiales SET curso_id = 8, tipo = 'examen', titulo = 'Examen parcial resuelto de derivadas' WHERE id = '1ec54e43-0d38-41e1-9a98-1240be0863a4';
"@
cf d1 query $db --sql $sql
cf d1 query $db --sql "SELECT c.nombre AS curso, m.tipo, m.titulo FROM materiales m JOIN cursos c ON c.id = m.curso_id ORDER BY m.creado_en"
