import { asc, eq, gt } from "drizzle-orm";
import { client, db, productos, revisionProductos } from "@/db";
import { rasgos, type Rasgos } from "@/lib/recepcion";

// Catálogo activo en memoria, con los textos ya preparados para comparar.
// Leerlo y normalizarlo entero en cada búsqueda costaba casi un segundo. Antes
// de cada uso se consulta la versión de la base (ver revision-ddl.ts) y se
// releen solo los productos que cambiaron, así nunca se compara con datos viejos.
const columnas = {
  id: productos.id, sku: productos.sku, nombre: productos.nombre, descripcion: productos.descripcion,
  unidadMedida: productos.unidadMedida, precioCompra: productos.precioCompra, precioVenta: productos.precioVenta,
};
export type ProductoComparable = Pick<typeof productos.$inferSelect, keyof typeof columnas>;
export type ProductoIndexado = { p: ProductoComparable; nombre: Rasgos; descripcion: Rasgos; sku: Rasgos };

export const indexar = (p: ProductoComparable): ProductoIndexado => ({ p, nombre: rasgos(p.nombre), descripcion: rasgos(p.descripcion ?? ""), sku: rasgos(p.sku) });

/** Deja pasar otros pedidos (un cobro, por ejemplo) en medio de un cálculo largo. */
export const cederTurno = () => new Promise<void>(listo => setImmediate(listo));

// Vive en globalThis: Next carga este módulo por separado para las páginas y
// para las acciones, y así comparten un solo catálogo.
type Memoria = { version: number; indice: Map<number, ProductoIndexado>; lista: ProductoIndexado[]; cola: Promise<unknown> };
const memoria: Memoria = ((globalThis as { catalogoEnMemoria?: Memoria }).catalogoEnMemoria ??= { version: -1, indice: new Map(), lista: [], cola: Promise.resolve() });

async function actualizar() {
  const { version, indice, lista } = memoria;
  // La versión se lee primero: lo que cambie mientras tanto entra en la próxima.
  const { rows } = await client.execute("SELECT version FROM app_revision WHERE id = 1");
  const actual = Number(rows[0]?.version ?? 0);
  if (actual === version) return lista;
  // Primera vez, o base restaurada a una versión anterior: se arma de cero.
  const parcial = version >= 0 && actual > version;
  const nuevo = parcial ? new Map(indice) : new Map<number, ProductoIndexado>();
  let cambio = !parcial;
  const poner = (p: ProductoComparable) => {
    const antes = nuevo.get(p.id);
    // Vender mueve el stock pero no los textos: se reaprovecha lo ya preparado.
    const mismos = antes && antes.p.nombre === p.nombre && antes.p.descripcion === p.descripcion && antes.p.sku === p.sku;
    nuevo.set(p.id, mismos ? { ...antes, p } : indexar(p));
  };
  if (parcial) {
    const filas = await db.select({ productoId: revisionProductos.productoId, activo: productos.activo, ...columnas }).from(revisionProductos)
      .leftJoin(productos, eq(productos.id, revisionProductos.productoId)).where(gt(revisionProductos.version, version));
    for (const { productoId, activo, ...p } of filas) {
      cambio = true;
      if (activo && p.id !== null) poner(p as ProductoComparable); else nuevo.delete(productoId);
    }
  } else {
    const filas = await db.select(columnas).from(productos).where(eq(productos.activo, true)).orderBy(asc(productos.id));
    for (const [i, p] of filas.entries()) { poner(p); if (i % 500 === 499) await cederTurno(); }
  }
  if (cambio) { memoria.indice = nuevo; memoria.lista = [...nuevo.values()].sort((a, b) => a.p.id - b.p.id); }
  memoria.version = actual;
  return memoria.lista;
}

// De a una actualización por vez: dos a la par podrían pisarse con datos viejos.
export function catalogoIndexado(): Promise<ProductoIndexado[]> {
  const turno = memoria.cola.then(actualizar);
  memoria.cola = turno.catch(() => undefined);
  return turno;
}
