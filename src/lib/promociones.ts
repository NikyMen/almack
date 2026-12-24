import { eq, inArray } from "drizzle-orm";
import { db, promociones, productos } from "@/db";
import { elegirPromocion } from "@/lib/promocion-calculo";

export type { Promocion } from "@/db/schema";
export { cotizarPromocion, vigente } from "@/lib/promocion-calculo";

export async function mejorPromocion(items: { productoId: number; cantidad: number }[]) {
  if (!items.length) return null;
  const ids = [...new Set(items.map(i => i.productoId))];
  const [catalogo, activas] = await Promise.all([
    db.select({ id: productos.id, precio: productos.precioVenta }).from(productos).where(inArray(productos.id, ids)),
    db.select().from(promociones).where(eq(promociones.activa, true)).orderBy(promociones.id),
  ]);
  const precios = new Map(catalogo.map(p => [p.id, p.precio]));
  return elegirPromocion(activas, items.filter(i => precios.has(i.productoId)).map(i => ({ ...i, precio: precios.get(i.productoId)! })));
}
