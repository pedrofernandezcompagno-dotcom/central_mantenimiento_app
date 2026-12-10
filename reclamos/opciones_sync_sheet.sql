-- Opciones de la ticketera que usa la sincronización con el sheet "Incidencias BMS - Xonet".
-- Correr una vez en Supabase → SQL Editor. Es idempotente: no duplica si ya existen.
INSERT INTO public.reclamos_opciones (lista, valor, activo, orden)
SELECT v.lista, v.valor, true, COALESCE((SELECT max(orden) FROM public.reclamos_opciones o WHERE o.lista = v.lista), 0) + 1
FROM (VALUES ('via', 'Incidencia sheet'), ('tipo', 'Xonet')) AS v(lista, valor)
WHERE NOT EXISTS (SELECT 1 FROM public.reclamos_opciones o WHERE o.lista = v.lista AND o.valor = v.valor);

-- Si alguna ya existía pero estaba desactivada:
UPDATE public.reclamos_opciones SET activo = true
WHERE (lista, valor) IN (('via', 'Incidencia sheet'), ('tipo', 'Xonet')) AND activo = false;
