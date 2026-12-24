import { catalogoIndexado, cederTurno, indexar, type ProductoComparable, type ProductoIndexado } from "@/lib/catalogo-memoria";
import {
  clasificar,
  rasgos,
  similitudRasgos,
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

function candidato(p: ProductoComparable, score: number): Candidato {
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

export function clasificarItem(item: ItemRemito, catalogo: ProductoComparable[], opciones: OpcionesClasificacion = {}): LineaClasificada {
  return clasificarIndexado(item, catalogo.map(indexar), opciones);
}

function clasificarIndexado(item: ItemRemito, catalogo: ProductoIndexado[], opciones: OpcionesClasificacion): LineaClasificada {
  if (opciones.codigoProveedor) {
    // El código queda guardado aparte (codigoOriginal) para las reglas del
    // proveedor; el del renglón pasa a ser el SKU del producto elegido.
    const porNombre = clasificarIndexado({ ...item, codigo: "" }, catalogo, {});
    const elegido = porNombre.productoId !== null ? catalogo.find(x => x.p.id === porNombre.productoId)?.p : undefined;
    return { ...porNombre, codigo: elegido?.sku ?? "" };
  }
  const codigo = item.codigo.trim();
  if (codigo) {
    const porCodigo = catalogo.find((x) => x.p.sku.trim() === codigo)?.p;
    if (porCodigo) {
      return { ...item, unidadMedida: porCodigo.unidadMedida === "kg" ? "kg" : item.unidadMedida, productoId: porCodigo.id, estado: "match", candidatos: [candidato(porCodigo, 1)] };
    }
    return { ...item, productoId: null, estado: "nuevo", candidatos: [] };
  }

  const buscado = rasgos(item.descripcion);
  const puntuados = catalogo
    .map((x) => ({ p: x.p, score: similitudRasgos(buscado, x.nombre) }))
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
  const catalogo = await catalogoIndexado();
  const lineas: LineaClasificada[] = [];
  for (const item of items) {
    lineas.push(clasificarIndexado(item, catalogo, opciones));
    // Una planilla larga no puede dejar esperando a las cajas.
    if (lineas.length % 5 === 0) await cederTurno();
  }
  return lineas;
}

/** Reclasifica una descripción suelta (cuando se edita una línea a mano). */
export async function reclasificar(item: ItemRemito, opciones: OpcionesClasificacion = {}): Promise<LineaClasificada> {
  return clasificarIndexado(item, await catalogoIndexado(), opciones);
}

/** Buscador del selector de producto del borrador. */
export async function buscarProductos(q: string, limite = 12): Promise<Candidato[]> {
  const texto = q.trim().slice(0, 200);
  if (!texto) return [];
  const catalogo = await catalogoIndexado();
  const buscado = rasgos(texto);
  const n = buscado.texto;
  return catalogo
    .map((x) => {
      // El que empieza igual a lo tipeado va primero aunque el parecido global
      // sea bajo: es lo que espera quien está escribiendo en el buscador.
      const empieza = x.nombre.texto.startsWith(n) || x.sku.texto.startsWith(n);
      const contiene = x.nombre.texto.includes(n) || x.descripcion.texto.includes(n) || x.sku.texto.includes(n);
      const score = Math.max(similitudRasgos(buscado, x.nombre), similitudRasgos(buscado, x.descripcion), x.sku.texto === n ? 1 : 0, empieza ? UMBRAL_MATCH + 0.2 : 0, contiene ? 0.65 : 0);
      return { p: x.p, score: Math.round(score * 100) / 100 };
    })
    .filter((c) => c.score > 0.15)
    .sort((a, b) => b.score - a.score)
    .slice(0, limite)
    .map(({ p, score }) => ({ ...candidato(p, score), descripcion: p.descripcion, unidadMedida: p.unidadMedida, precioCompra: p.precioCompra, precioVenta: p.precioVenta }));
}
