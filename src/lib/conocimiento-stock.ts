// Base de conocimiento de la carga de stock con fotos (ver
// docs/base-conocimiento-stock.md): qué producto es cada renglón que manda un
// proveedor, con cuántas unidades trae cada bulto. Se aplica al leer un
// comprobante y se aprende al confirmar la carga.
import { and, eq, inArray, sql } from "drizzle-orm";
import { db, productos, stockConocimiento } from "@/db";
import type { CompraLinea } from "@/db/schema";
import { cantidadValida, redondearCantidad } from "@/lib/cantidades";
import { normalizar, type ItemRemito } from "@/lib/recepcion";
import { clasificarItems, type LineaClasificada, type OpcionesClasificacion } from "@/lib/matching";
import type { StockExecutor } from "@/lib/reglas-stock";

export type Regla = typeof stockConocimiento.$inferSelect;

/** Clave de la regla: el código si el renglón lo trae, si no la descripción normalizada. */
export function claveRenglon(codigo: string, descripcion: string): string | null {
  const c = codigo.trim();
  if (c) return `c:${c.toLowerCase()}`;
  const d = normalizar(descripcion);
  return d ? `d:${d}` : null;
}

export function validarFactor(factor: number, unidad: string): string | null {
  if (!Number.isFinite(factor) || factor <= 0 || factor > 10_000) return "Las unidades por bulto deben ser mayores a cero y hasta 10.000.";
  if (!cantidadValida(factor, unidad === "kg" ? "kg" : "unidad")) return unidad === "kg" ? "Usá hasta tres decimales en el peso por bulto." : "Las unidades por bulto deben ser un número entero.";
  return null;
}

const redondearPrecio = (n: number) => Math.round((n + Number.EPSILON) * 10000) / 10000;

/** Cantidad y costo de un renglón con `factor` unidades por bulto. */
export function aplicarFactor(cantidad: number, precioUnit: number, factor: number) {
  return { cantidad: redondearCantidad(cantidad * factor), precioUnit: factor > 0 ? redondearPrecio(precioUnit / factor) : precioUnit };
}

export type LineaConRegla = LineaClasificada & {
  reglaId: number | null;
  factor: number;
  descripcionOriginal: string;
  codigoOriginal: string;
  cantidadOriginal: number;
  precioOriginal: number;
};

/**
 * Clasifica lo leído de un comprobante. Los renglones que coinciden exacto con
 * una regla activa del proveedor quedan vinculados a su producto (con bulto y
 * unidad); el resto pasa por el matching de siempre.
 */
export async function clasificarConReglas(items: ItemRemito[], proveedorId: number | null, opciones: OpcionesClasificacion = {}): Promise<LineaConRegla[]> {
  const claves = items.map(it => claveRenglon(it.codigo, it.descripcion));
  const reglas = new Map<string, Regla & { productoNombre: string; productoSku: string }>();
  const buscadas = [...new Set(claves.filter((c): c is string => Boolean(c)))];
  if (proveedorId !== null && buscadas.length) {
    for (let i = 0; i < buscadas.length; i += 400) {
      const filas = await db.select({ regla: stockConocimiento, nombre: productos.nombre, sku: productos.sku })
        .from(stockConocimiento).innerJoin(productos, eq(productos.id, stockConocimiento.productoId))
        .where(and(eq(stockConocimiento.proveedorId, proveedorId), eq(stockConocimiento.activa, true), eq(productos.activo, true), inArray(stockConocimiento.clave, buscadas.slice(i, i + 400))));
      for (const f of filas) reglas.set(f.regla.clave, { ...f.regla, productoNombre: f.nombre, productoSku: f.sku });
    }
  }
  // Las descripciones solo valen si el renglón no trae código: un código
  // distinto es otro artículo aunque se llame parecido.
  const sinRegla = items.filter((_, i) => !(claves[i] && reglas.has(claves[i]!)));
  const clasificados = await clasificarItems(sinRegla, opciones);
  let k = 0;
  return items.map((it, i) => {
    const original = { descripcionOriginal: it.descripcion, codigoOriginal: it.codigo, cantidadOriginal: it.cantidad, precioOriginal: it.precioUnit };
    const regla = claves[i] ? reglas.get(claves[i]!) : undefined;
    if (!regla) return { ...clasificados[k++], ...original, reglaId: null, factor: 1 };
    const { cantidad, precioUnit } = aplicarFactor(it.cantidad, it.precioUnit, regla.factor);
    return {
      // El renglón muestra el SKU del producto del stock; lo leído queda en *Original.
      ...it, ...original, codigo: regla.productoSku, cantidad, precioUnit,
      unidadMedida: regla.unidadMedida === "kg" ? "kg" : "unidad",
      productoId: regla.productoId, estado: "match" as const,
      candidatos: [{ id: regla.productoId, nombre: regla.productoNombre, sku: regla.productoSku, score: 1 }],
      reglaId: regla.id, factor: regla.factor,
    };
  });
}

/**
 * Aprende un renglón ya aplicado al stock, dentro de la misma transacción:
 * el texto que vino del proveedor queda asociado al producto final (también
 * a uno recién creado). Una regla desactivada sigue desactivada.
 */
export async function aprenderLineaEnTx(tx: StockExecutor, proveedorId: number | null, linea: CompraLinea, productoId: number, usuario: string) {
  if (proveedorId === null || linea.modoStock !== "sumar") return;
  const clave = claveRenglon(linea.codigoOriginal, linea.descripcionOriginal);
  if (!clave || !linea.descripcionOriginal.trim()) return;
  const ahora = new Date();
  const unidadMedida = linea.unidadMedida === "kg" ? "kg" : "unidad";
  const factor = linea.factor > 0 && !validarFactor(linea.factor, unidadMedida) ? linea.factor : 1;
  await tx.insert(stockConocimiento).values({
    proveedorId, clave, codigoOrigen: linea.codigoOriginal.slice(0, 60), descripcionOrigen: linea.descripcionOriginal.slice(0, 200),
    productoId, factor, unidadMedida, origen: "aprendida", activa: true, usos: 1, ultimoUsoEn: ahora,
    creadoPor: usuario, actualizadoPor: usuario, creadoEn: ahora, actualizadoEn: ahora,
  }).onConflictDoUpdate({
    target: [stockConocimiento.proveedorId, stockConocimiento.clave],
    set: {
      productoId, factor, unidadMedida, descripcionOrigen: linea.descripcionOriginal.slice(0, 200),
      usos: sql`${stockConocimiento.usos} + 1`, ultimoUsoEn: ahora,
      // Si solo se usó (mismo producto y bulto) no cuenta como modificación.
      actualizadoPor: sql`CASE WHEN ${stockConocimiento.productoId} = ${productoId} AND ${stockConocimiento.factor} = ${factor} THEN ${stockConocimiento.actualizadoPor} ELSE ${usuario} END`,
      actualizadoEn: sql`CASE WHEN ${stockConocimiento.productoId} = ${productoId} AND ${stockConocimiento.factor} = ${factor} THEN ${stockConocimiento.actualizadoEn} ELSE ${Math.floor(ahora.getTime() / 1000)} END`,
    },
  });
}
