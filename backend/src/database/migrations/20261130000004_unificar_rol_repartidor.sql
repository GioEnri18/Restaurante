UPDATE usuarios u
SET rol_id = repartidor.id, updated_at = CURRENT_TIMESTAMP
FROM roles anterior CROSS JOIN roles repartidor
WHERE u.rol_id = anterior.id AND anterior.codigo = 'MOTORISTA' AND repartidor.codigo = 'REPARTIDOR';

DELETE FROM roles WHERE codigo = 'MOTORISTA';

DELETE FROM permisos WHERE codigo = 'domicilios:asignar';
