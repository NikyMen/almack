import { and, count, desc, eq, gte, isNotNull, isNull, lt, type SQL } from "drizzle-orm";
import { db, cajas, cajaAlertas, cajaRendiciones, sucursales } from "@/db";
import type { AlertaCaja, RendicionCaja } from "@/components/control-caja";

const iso = (d: Date | null) => d ? d.toISOString() : null;
export type FiltroAlertas = { sucursalId?: number | null; estado?: "pendientes" | "vistas" | "todas"; desde?: Date | null; hasta?: Date | null; antes?: number | null };

function condicionesAlertas(f: FiltroAlertas) {
  const c: SQL[] = [];
  if (f.sucursalId) c.push(eq(cajaAlertas.sucursalId, f.sucursalId));
  if (f.estado === "pendientes" || !f.estado) c.push(isNull(cajaAlertas.vistaEn));
  if (f.estado === "vistas") c.push(isNotNull(cajaAlertas.vistaEn));
  if (f.desde) c.push(gte(cajaAlertas.creadaEn, f.desde));
  if (f.hasta) c.push(lt(cajaAlertas.creadaEn, f.hasta));
  return c;
}
// Paginado por id descendente: `antes` es el último id de la página anterior.
export async function listarAlertas(f: FiltroAlertas, limite = 50) {
  const c = condicionesAlertas(f);
  if (f.antes) c.push(lt(cajaAlertas.id, f.antes));
  const filas = await db.select({ a: cajaAlertas, sucursal: sucursales.nombre, caja: cajas.numero }).from(cajaAlertas)
    .leftJoin(sucursales, eq(cajaAlertas.sucursalId, sucursales.id)).leftJoin(cajas, eq(cajaAlertas.cajaId, cajas.id))
    .where(c.length ? and(...c) : undefined).orderBy(desc(cajaAlertas.id)).limit(limite + 1);
  const alertas: AlertaCaja[] = filas.slice(0, limite).map(({ a, sucursal, caja }) => ({ id: a.id, tipo: a.tipo, detalle: a.detalle, creadaEn: iso(a.creadaEn), vistaPor: a.vistaPor, vistaEn: iso(a.vistaEn), turnoId: a.turnoId, sucursal: sucursal ?? "Sucursal archivada", caja: caja ?? 1 }));
  return { alertas, hayMas: filas.length > limite };
}
export async function contarAlertas(f: FiltroAlertas) {
  const c = condicionesAlertas(f);
  const [r] = await db.select({ total: count() }).from(cajaAlertas).where(c.length ? and(...c) : undefined);
  return r?.total ?? 0;
}
export async function listarRendiciones(f: { sucursalId?: number | null; estado?: "pendiente" | "rendida"; antes?: number | null }, limite = 50) {
  const c: SQL[] = [eq(cajaRendiciones.estado, f.estado ?? "pendiente")];
  if (f.sucursalId) c.push(eq(cajaRendiciones.sucursalId, f.sucursalId));
  if (f.antes) c.push(lt(cajaRendiciones.id, f.antes));
  const filas = await db.select({ r: cajaRendiciones, sucursal: sucursales.nombre, caja: cajas.numero }).from(cajaRendiciones)
    .leftJoin(sucursales, eq(cajaRendiciones.sucursalId, sucursales.id)).leftJoin(cajas, eq(cajaRendiciones.cajaId, cajas.id))
    .where(and(...c)).orderBy(desc(cajaRendiciones.id)).limit(limite + 1);
  const rendiciones: RendicionCaja[] = filas.slice(0, limite).map(({ r, sucursal, caja }) => ({ id: r.id, monto: r.monto, estado: r.estado, creadaEn: iso(r.creadaEn), turnoOrigenId: r.turnoOrigenId, turnoAperturaId: r.turnoAperturaId, sucursal: sucursal ?? "Sucursal archivada", caja: caja ?? 1, destino: r.destino, recibidoPor: r.recibidoPor, confirmadoPor: r.confirmadoPor, confirmadoEn: iso(r.confirmadoEn) }));
  return { rendiciones, hayMas: filas.length > limite };
}
export async function contarRendiciones(sucursalId?: number | null) {
  const [r] = await db.select({ total: count() }).from(cajaRendiciones).where(and(eq(cajaRendiciones.estado, "pendiente"), sucursalId ? eq(cajaRendiciones.sucursalId, sucursalId) : undefined));
  return r?.total ?? 0;
}
