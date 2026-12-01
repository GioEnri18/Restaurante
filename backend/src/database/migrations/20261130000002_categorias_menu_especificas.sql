CREATE FUNCTION public.separar_categorias_menu_bx(p_sucursal_id integer)
RETURNS void LANGUAGE plpgsql AS $func$
DECLARE
  grupo record;
  categoria_destino integer;
BEGIN
  FOR grupo IN SELECT * FROM (VALUES
    ('Camarones', ARRAY['BX-01']),
    ('Deditos de pollo', ARRAY['BX-02']),
    ('Hamburguesas', ARRAY['BX-03','BX-04','BX-05','BX-06','PLT-01']),
    ('Panes', ARRAY['BX-07','BX-08']),
    ('Sándwiches', ARRAY['BX-09']),
    ('Alitas', ARRAY['BX-10','BX-11']),
    ('Tacos', ARRAY['BX-12','BX-14','PLT-02']),
    ('Quesabirrias', ARRAY['BX-13']),
    ('Papas', ARRAY['BX-15','ENT-03']),
    ('Nachos', ARRAY['BX-16']),
    ('Pollo crujiente', ARRAY['BX-17']),
    ('Cajitas infantiles', ARRAY['BX-18-N','BX-18-P','BX-18-C']),
    ('Combos', ARRAY['BX-19','BX-20','BX-21','BX-22']),
    ('Aguas', ARRAY['BX-23','BX-24','BX-25','BX-31','BEB-01','BEB-02','BEB-03']),
    ('Gaseosas', ARRAY['BX-26','BX-27','BX-28','BX-29','BX-30','BX-32','BX-33']),
    ('Guacamol', ARRAY['ENT-01']),
    ('Queso fundido', ARRAY['ENT-02']),
    ('Churrascos', ARRAY['PAR-01']),
    ('Pechugas', ARRAY['PAR-02']),
    ('Parrilladas', ARRAY['PAR-03']),
    ('Plátanos fritos', ARRAY['POS-01']),
    ('Pizzas', ARRAY[]::text[])
  ) AS grupos(nombre, skus)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM public.platillos p JOIN public.categorias c ON c.id = p.categoria_id
      WHERE p.sucursal_id = p_sucursal_id AND (
        (p.sku = ANY(grupo.skus) AND (c.nombre LIKE 'BX · %' OR c.nombre IN ('Entradas','Parrilla y Carnes','Platos Fuertes','Bebidas','Postres')))
        OR (grupo.nombre = 'Pizzas' AND p.nombre ~* '^pizzas?([[:space:]]|$)' AND lower(c.nombre) <> 'pizzas')
      )
    ) THEN CONTINUE; END IF;

    SELECT id INTO categoria_destino FROM public.categorias
    WHERE sucursal_id = p_sucursal_id AND lower(nombre) = lower(grupo.nombre)
    ORDER BY activa DESC, id LIMIT 1;
    IF categoria_destino IS NULL THEN
      INSERT INTO public.categorias (sucursal_id, nombre, orden, updated_at)
      VALUES (p_sucursal_id, grupo.nombre, 100, CURRENT_TIMESTAMP)
      RETURNING id INTO categoria_destino;
    END IF;

    UPDATE public.platillos p SET categoria_id = categoria_destino, updated_at = CURRENT_TIMESTAMP
    FROM public.categorias c
    WHERE p.categoria_id = c.id AND p.sucursal_id = p_sucursal_id AND p.categoria_id <> categoria_destino
      AND ((p.sku = ANY(grupo.skus) AND (c.nombre LIKE 'BX · %' OR c.nombre IN ('Entradas','Parrilla y Carnes','Platos Fuertes','Bebidas','Postres')))
        OR (grupo.nombre = 'Pizzas' AND p.nombre ~* '^pizzas?([[:space:]]|$)' AND lower(c.nombre) <> 'pizzas'));
  END LOOP;
END;
$func$;

ALTER FUNCTION public.precargar_menu_base_bx(integer) RENAME TO precargar_menu_base_bx_con_fotos;

CREATE FUNCTION public.precargar_menu_base_bx(p_sucursal_id integer)
RETURNS integer LANGUAGE plpgsql AS $func$
DECLARE
  creados integer;
BEGIN
  creados := public.precargar_menu_base_bx_con_fotos(p_sucursal_id);
  PERFORM public.separar_categorias_menu_bx(p_sucursal_id);
  RETURN creados;
END;
$func$;

SELECT public.separar_categorias_menu_bx(id) FROM public.sucursales;
