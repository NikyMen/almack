// Catálogo de la caja en el navegador. Sin dependencias de Node.
import type { Producto, Promocion } from "@/db/schema";
import type { EstadoCaja } from "@/lib/caja";
import type { Escala } from "@/lib/mayorista";

/** Solo lo que la caja muestra o usa; `stock` es el de su sucursal. */
export type ProductoCaja = Pick<Producto, "id" | "sku" | "nombre" | "categoria" | "precioVenta" | "unidadMedida" | "stock"> & { sinCosto: boolean };
export type CondicionPOS = { escalas: Escala[]; minimo: number; unidadesBulto: number; soloBulto: boolean };

export type DatosCaja = {
  turnoId: number;
  version: number;
  productos: ProductoCaja[];
  condiciones: Record<number, CondicionPOS>;
  promociones: Promocion[];
  /** Solo para administración; al resto le llega null. */
  estado: EstadoCaja | null;
};
/** Respuesta del servidor: el catálogo entero (`completo`) o solo lo que cambió. */
export type CambiosCaja = DatosCaja & { completo: boolean; quitados: number[] };

export function aplicarCambios(actual: DatosCaja | null, c: CambiosCaja): DatosCaja | null {
  const { completo, quitados, ...datos } = c;
  const mismo = actual?.turnoId === c.turnoId ? actual : null;
  // Una base restaurada retrocede de versión: ahí manda el catálogo completo.
  if (completo) return datos;
  // Una respuesta vieja que llega tarde no pisa un stock más nuevo.
  if (!mismo || c.version < mismo.version) return actual;
  if (!c.productos.length && !quitados.length) return { ...mismo, version: c.version, promociones: c.promociones, estado: c.estado };

  const nuevos = new Map(c.productos.map(p => [p.id, p]));
  const fuera = new Set(quitados);
  let reordenar = false;
  const productos = mismo.productos.filter(p => !fuera.has(p.id)).map(p => {
    const n = nuevos.get(p.id);
    if (!n) return p;
    nuevos.delete(p.id);
    if (n.nombre !== p.nombre) reordenar = true;
    return n;
  });
  if (nuevos.size) { productos.push(...nuevos.values()); reordenar = true; }
  if (reordenar) productos.sort((a, b) => a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0);

  const condiciones = { ...mismo.condiciones };
  for (const id of [...c.productos.map(p => p.id), ...quitados]) {
    if (c.condiciones[id]) condiciones[id] = c.condiciones[id];
    else delete condiciones[id];
  }
  return { ...datos, productos, condiciones };
}
