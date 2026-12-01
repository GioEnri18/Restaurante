INSERT INTO roles (codigo, nombre, descripcion, vista_inicial, es_sistema, activo, updated_at)
VALUES ('MOTORISTA', 'Motorista', 'Gestiona el reparto de sus pedidos asignados', '/domicilios', false, true, CURRENT_TIMESTAMP)
ON CONFLICT (codigo) DO NOTHING;

INSERT INTO rol_permisos (rol_id, permiso_id)
SELECT r.id, p.id FROM roles r CROSS JOIN permisos p
WHERE r.codigo = 'MOTORISTA' AND p.codigo IN ('domicilios:ver_propios', 'domicilios:actualizar_estado')
ON CONFLICT DO NOTHING;
