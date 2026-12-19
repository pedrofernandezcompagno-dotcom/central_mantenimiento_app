# Changelog

Cambios técnicos de Central Mantenimiento. Las migraciones SQL y la documentación interna viven fuera del repo (`**/sql/` y `docs/` están en `.gitignore` mientras el repo sea público).

## 2026-12-17 / 2026-12-18

### Reclamos
- Nueva pestaña **Seguimiento BMS** (`reclamos/bms.js`): tablero por tienda de los tickets BMS, con aires sin gobernar, responsable de la acción (Xonet / Mantenimiento / Ambos), estado de reclamo y semáforo por antigüedad (más de 7 días amarillo; más de 30 días o vencido rojo).
- Columnas nuevas en `reclamos` (SQL 037): `aires_sin_gobernar`, `responsable_accion`, `reclamado`.
- El detalle muestra la descripción con título y texto destacado.

### Admin
- Pestaña **Estado** (`admin/estado.js`): filas por tabla, capacidad y salud de las APIs (RPC `admin_estado_app`).
- **Desarrollo** pasa de Reclamos al panel Admin.
- Crear y eliminar usuarios desde la pestaña Usuarios.

### Portería
- Deja de usar el backend en Render: las rutas `/api/...` se resuelven con funciones de Supabase (SQL 038).
- Los usuarios de Portería son los de Central; el acceso se da desde Admin → Accesos.

### Frío Alimentario
- Tema claro/oscuro (`frio-alimentario/tema.js`), estética de Tickets y dashboard más ancho en PC.

### Notas
- Migración local `034_reclamos_aires.sql` (`reclama_aires`, `cantidad_aires`) **obsoleta**: reemplazada por la 037. No ejecutar.
- La próxima migración debe numerarse desde la 039.
- El ping a Render en Admin → Estado y su dominio en el CSP de `/admin` se mantienen por ahora.
