// Qué tablas muestra cada pantalla del panel. Sirve para refrescarla solo
// cuando cambia algo suyo. Gana el prefijo más largo; una ruta que no está acá
// se refresca con cualquier cambio.
const SIEMPRE = ["usuarios", "sucursales"]; // menú y selector de local
const RUTAS: Record<string, string[]> = {
  "/admin": ["ventas", "compras", "gastos", "clientes", "facturas", "productos", "stock_sucursal", "stock_reglas"],
  // El catálogo, las promociones y el estado de caja se sincronizan aparte (ver TABLAS_CAJA).
  "/admin/caja": ["cajas", "caja_turnos", "caja_accesos"],
  "/admin/caja/configuracion": ["cajas", "caja_perfiles", "caja_accesos", "caja_turnos"],
  "/admin/stock": ["productos", "stock_*", "tienda_producto_meta"],
  "/admin/stock/carga": ["compras", "compra_*", "proveedores", "proveedor_formatos"],
  "/admin/stock/conocimiento": ["stock_conocimiento", "proveedores", "proveedor_formatos", "productos"],
  "/admin/stock/mover": ["stock_movimientos", "stock_movimiento_items", "gastos"],
  "/admin/stock/respaldos": ["stock_respaldos"],
  "/admin/compras": ["compras", "compra_*", "proveedores"],
  "/admin/compras/diferencias-precios": ["diferencias_precios"],
  "/admin/compras/proveedores": ["proveedores", "proveedor_*", "compras"],
  "/admin/ventas": ["ventas", "venta_*", "clientes", "cambios_precio"],
  "/admin/ventas/cajas": ["cajas", "caja_turnos", "caja_movimientos", "ventas"],
  "/admin/ventas/metricas": ["ventas", "venta_*", "productos", "cajas", "caja_turnos"],
  "/admin/ventas/promociones": ["promociones", "productos"],
  "/admin/clientes": ["clientes", "ventas"],
  "/admin/facturacion": ["facturas", "clientes", "ventas"],
  "/admin/sucursales": ["cajas", "caja_*", "ventas"],
  "/admin/equipo": ["cajas", "caja_accesos"],
  "/admin/ia": ["ia_*"],
  "/admin/whatsapp": ["wa_*", "productos"],
};

/** Lo que obliga a la caja abierta a pedir cambios. */
export const TABLAS_CAJA = ["productos", "stock_sucursal", "producto_mayorista", "promociones", "ventas", "caja_movimientos"];

const coincide = (patron: string, tabla: string) => patron.endsWith("*") ? tabla.startsWith(patron.slice(0, -1)) : patron === tabla;

export function afectaRuta(ruta: string, tablas: Iterable<string>): boolean {
  let mejor = "";
  // "/admin" es solo el Panel: no vale como prefijo de una ruta sin declarar.
  for (const base of Object.keys(RUTAS)) if ((ruta === base || (base !== "/admin" && ruta.startsWith(`${base}/`))) && base.length > mejor.length) mejor = base;
  if (!mejor) return [...tablas].length > 0;
  const patrones = [...SIEMPRE, ...RUTAS[mejor]];
  return [...tablas].some(t => patrones.some(p => coincide(p, t)));
}
