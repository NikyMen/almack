import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { db, client, productos, stockSucursal, productoMayorista, promociones, revisionProductos } from "@/db";
import type { UsuarioActual } from "@/lib/permisos";
import { cajaAbierta, configDeTurno, estadoCaja } from "@/lib/caja";
import { leerEscalas } from "@/lib/mayorista";
import type { CambiosCaja, CondicionPOS } from "@/lib/caja-catalogo";

type Turno = NonNullable<Awaited<ReturnType<typeof cajaAbierta>>>;

/** Opera el turno quien lo abrió; administración, cualquiera. */
export function operaTurno(turno: Turno, usuario: UsuarioActual) {
  return usuario.rol === "admin" || (turno.responsableUsuario ? turno.responsableUsuario === usuario.usuario : turno.responsable === usuario.nombre);
}

/**
 * Lo que la caja necesita para vender. Sin `desde` (o si la base se restauró a
 * una versión anterior) va el catálogo activo entero; con `desde`, solo los
 * productos que cambiaron después de esa versión.
 * `conEstado` va solo para administración: quien cierra la caja no debe ver
 * cuánto efectivo se espera antes de contarlo.
 */
export async function cambiosCaja(turno: Turno, desde: number | null, conEstado: boolean): Promise<CambiosCaja> {
  // La versión se lee primero: lo que cambie mientras tanto vuelve a venir en el próximo pedido.
  const { rows } = await client.execute("SELECT version FROM app_revision WHERE id = 1");
  const version = Number(rows[0]?.version ?? 0);
  const parcial = desde !== null && desde <= version;
  const esMayorista = configDeTurno(turno).venta === "mayorista";
  const cambiados = db.select({ id: revisionProductos.productoId }).from(revisionProductos).where(gt(revisionProductos.version, desde ?? 0));
  const [filas, condiciones, activas, estado] = await Promise.all([
    db.select({
      id: productos.id, sku: productos.sku, nombre: productos.nombre, categoria: productos.categoria, precioVenta: productos.precioVenta,
      unidadMedida: productos.unidadMedida, stock: sql<number>`coalesce(${stockSucursal.cantidad}, 0)`,
      sinCosto: sql<number>`${productos.precioCompra} <= 0`, activo: productos.activo,
    }).from(productos)
      .leftJoin(stockSucursal, and(eq(stockSucursal.productoId, productos.id), eq(stockSucursal.sucursalId, turno.sucursalId)))
      .where(parcial ? inArray(productos.id, cambiados) : eq(productos.activo, true)).orderBy(asc(productos.nombre)),
    esMayorista ? db.select().from(productoMayorista).where(parcial ? inArray(productoMayorista.productoId, cambiados) : undefined) : Promise.resolve([]),
    // Las promociones son minoristas: la caja mayorista no las usa.
    esMayorista ? Promise.resolve([]) : db.select().from(promociones).where(eq(promociones.activa, true)).orderBy(promociones.id),
    conEstado ? estadoCaja(turno) : Promise.resolve(null),
  ]);
  return {
    turnoId: turno.id, version, completo: !parcial, estado, promociones: activas,
    productos: filas.filter(p => p.activo).map(({ activo: _, sinCosto, ...p }) => ({ ...p, sinCosto: Boolean(sinCosto) })),
    quitados: filas.filter(p => !p.activo).map(p => p.id),
    condiciones: Object.fromEntries(condiciones.map((c): [number, CondicionPOS] => [c.productoId, { escalas: leerEscalas(c.escalas), minimo: c.minimo, unidadesBulto: c.unidadesBulto, soloBulto: c.soloBulto }])),
  };
}
