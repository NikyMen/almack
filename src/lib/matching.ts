import { db, productos } from "@/db";
import type { Producto } from "@/db/schema";
import { eq } from "drizzle-orm";
import {
  clasificar,
  normalizar,
  similitud,
  UMBRAL_MATCH,
  type Candidato,
  type EstadoLinea,
  type ItemRemito,
} from "@/lib/recepcion";

export type LineaClasificada = ItemRemito & {
  productoId: number | null;
  estado: EstadoLinea;
  candidatos: Candidato[];
};

const MAX_CANDIDATOS = 5;
// Si el segundo candidato está a menos de esto del primero, no hay un ganador
// claro: mejor que lo mire una persona antes de sumarle stock al que no era.
const EMPATE = 0.05;

function candidato(p: Producto, score: number): Candidato {
  return { id: p.id, nombre: p.nombre, sku: p.sku, score: Math.round(score * 100) / 100 };
}

/**
 * Compara un renglón del remito contra el catálogo. Primero por código (si el
 * remito lo trae y coincide con un SKU, es exacto). Un SKU distinto es nuevo;
 * sin código compara por nombre. Cuando la cosa está pareja devuelve "duda" y los
 * candidatos para que se elija a mano.
 */
export type OpcionesClasificacion = {
  /** El código del renglón es interno del proveedor: se compara solo por nombre. */
  codigoProveedor?: boolean;
};

export function clasificarItem(item: ItemRemito, catalogo: Producto[], opciones: OpcionesClasificacion = {}): LineaClasificada {
  if (opciones.codigoProveedor) {
    // El código queda guardado aparte (codigoOriginal) para las reglas del
    // proveedor; el del renglón pasa a ser el SKU del producto elegido.
    const porNombre = clasificarItem({ ...item, codigo: "" }, catalogo);
    const elegido = porNombre.productoId !== null ? catalogo.find(p => p.id === porNombre.productoId) : undefined;
    return { ...porNombre, codigo: elegido?.sku ?? "" };
  }
  const codigo = item.codigo.trim();
  if (codigo) {
    const porCodigo = catalogo.find((p) => p.sku.trim() === codigo);
    if (porCodigo) {
      return { ...item, unidadMedida: porCodigo.unidadMedida === "kg" ? "kg" : item.unidadMedida, productoId: porCodigo.id, estado: "match", candidatos: [candidato(porCodigo, 1)] };
    }
    return { ...item, productoId: null, estado: "nuevo", candidatos: [] };
  }

  const puntuados = catalogo
    .map((p) => ({ p, score: similitud(item.descripcion, p.nombre) }))
    .filter((x) => x.score > 0.15)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_CANDIDATOS);

  const mejor = puntuados[0];
  if (!mejor) return { ...item, productoId: null, estado: "nuevo", candidatos: [] };

  const candidatos = puntuados.map((x) => candidato(x.p, x.score));
  const segundo = puntuados[1];
  const empatado = Boolean(segundo && mejor.score - segundo.score < EMPATE);

  let estado = clasificar(mejor.score);
  if (estado === "match" && empatado) estado = "duda";

  return {
    ...item,
    // En "duda" y en "nuevo" no se preselecciona nada: que la línea quede
    // vinculada sola es justamente lo que queremos evitar.
    productoId: estado === "match" ? mejor.p.id : null,
    unidadMedida: estado === "match" && mejor.p.unidadMedida === "kg" ? "kg" : item.unidadMedida,
    estado,
    candidatos,
  };
}

export async function clasificarItems(items: ItemRemito[], opciones: OpcionesClasificacion = {}): Promise<LineaClasificada[]> {
  const catalogo = await db.select().from(productos).where(eq(productos.activo, true));
  return items.map((it) => clasificarItem(it, catalogo, opciones));
}

/** Reclasifica una descripción suelta (cuando se edita una línea a mano). */
export async function reclasificar(item: ItemRemito, opciones: OpcionesClasificacion = {}): Promise<LineaClasificada> {
  const catalogo = await db.select().from(productos).where(eq(productos.activo, true));
  return clasificarItem(item, catalogo, opciones);
}

/** Buscador del selector de producto del borrador. */
export async function buscarProductos(q: string, limite = 12): Promise<Candidato[]> {
  const texto = q.trim();
  if (!texto) return [];
  const catalogo = await db.select().from(productos).where(eq(productos.activo, true));
  const n = normalizar(texto);
  return catalogo
    .map((p) => {
      // El que empieza igual a lo tipeado va primero aunque el parecido global
      // sea bajo: es lo que espera quien está escribiendo en el buscador.
      const nombre = normalizar(p.nombre);
      const descripcion = normalizar(p.descripcion ?? "");
      const sku = normalizar(p.sku);
      const empieza = nombre.startsWith(n) || sku.startsWith(n);
      const contiene = nombre.includes(n) || descripcion.includes(n) || sku.includes(n);
      const score = Math.max(similitud(texto, p.nombre), similitud(texto, p.descripcion ?? ""), sku === n ? 1 : 0, empieza ? UMBRAL_MATCH + 0.2 : 0, contiene ? 0.65 : 0);
      return { ...candidato(p, score), descripcion: p.descripcion, unidadMedida: p.unidadMedida, precioCompra: p.precioCompra, precioVenta: p.precioVenta };
    })
    .filter((c) => c.score > 0.15)
    .sort((a, b) => b.score - a.score)
    .slice(0, limite);
}
