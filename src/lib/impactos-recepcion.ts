import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { db, compraItems, compraLineas, productos, stockSucursal } from "@/db";
import type { CompraLinea } from "@/db/schema";
import { stockDespues, type ModoStock, type UnidadMedida } from "@/lib/cantidades";
import { diferenciaCosto, type ImpactoLinea } from "@/lib/precios-stock";
import { leerReglasStock, multiplicadorProducto, precioDesdeCosto, type StockExecutor } from "@/lib/reglas-stock";

/** Producto, último costo de compra y stock local de cada renglón, en tres consultas para todos. */
export async function leerSituacion(lineas: CompraLinea[], sucursalId: number | null, executor: StockExecutor = db) {
  const ids = [...new Set(lineas.flatMap(l => l.productoId === null ? [] : [l.productoId]))];
  if (!ids.length) return { productos: new Map<number, typeof productos.$inferSelect>(), costos: new Map<number, number>(), locales: new Map<number, number>() };
  const catalogo = await executor.select().from(productos).where(inArray(productos.id, ids));
  const ultimas = executor.select({ id: sql<number>`max(${compraItems.id})` }).from(compraItems)
    .where(and(inArray(compraItems.productoId, ids), gt(compraItems.precioUnit, 0))).groupBy(compraItems.productoId);
  const costos = await executor.select({ productoId: compraItems.productoId, precioUnit: compraItems.precioUnit }).from(compraItems).where(inArray(compraItems.id, ultimas));
  const locales = sucursalId ? await executor.select({ productoId: stockSucursal.productoId, cantidad: stockSucursal.cantidad }).from(stockSucursal)
    .where(and(eq(stockSucursal.sucursalId, sucursalId), inArray(stockSucursal.productoId, ids))) : [];
  return {
    productos: new Map(catalogo.map(p => [p.id, p])),
    costos: new Map(costos.map(c => [c.productoId, c.precioUnit])),
    locales: new Map(locales.map(s => [s.productoId, s.cantidad])),
  };
}

/** Qué cambiaría en stock y precios cada renglón pendiente si se confirma la carga. */
export async function calcularImpactos(compraId: number, sucursalId: number | null): Promise<ImpactoLinea[]> {
  const pendientes = await db.select().from(compraLineas).where(and(eq(compraLineas.compraId, compraId), eq(compraLineas.aplicado, false))).orderBy(asc(compraLineas.id));
  const configPrecios = await leerReglasStock();
  const situacion = await leerSituacion(pendientes, sucursalId);
  return pendientes.map(linea => {
    const p = linea.productoId === null ? undefined : situacion.productos.get(linea.productoId);
    const anterior = sucursalId ? (p && situacion.locales.get(p.id)) ?? 0 : p?.stock ?? 0;
    const costoAnterior = (p && situacion.costos.get(p.id)) ?? p?.precioCompra ?? 0;
    const multiplicador = multiplicadorProducto(configPrecios, linea.productoId);
    return { cantidad: linea.cantidad, modoStock: linea.modoStock as ModoStock, unidadMedida: linea.unidadMedida as UnidadMedida, multiplicador, precioExplicito: linea.precioVentaExplicito, ventaNueva: linea.precioVentaExplicito ? linea.precioVenta : multiplicador !== null && linea.precioUnit > 0 ? precioDesdeCosto(linea.precioUnit, multiplicador) : p?.precioVenta ?? linea.precioVenta, lineaId: linea.id, nombre: p?.nombre ?? linea.descripcion, codigo: p?.sku ?? linea.codigo,
      stockAnterior: anterior, stockNuevo: stockDespues(anterior, linea.cantidad, linea.modoStock as ModoStock), costoAnterior,
      costoNuevo: linea.precioUnit, ventaAnterior: p?.precioVenta ?? 0,
      ...diferenciaCosto(costoAnterior, linea.precioUnit, p?.precioVenta ?? 0, multiplicador) };
  });
}
