"use server";

import { unificarBorrador } from "@/lib/unificar-borrador";
import { eliminarCompraEnTransaccion, deshacerCargaEnTransaccion } from "@/lib/eliminar-compra";
import { cantidadValida, stockDespues, type UnidadMedida, type ModoStock } from "@/lib/cantidades";
import { confirmarStockEnTransaccion } from "@/lib/confirmar-stock";
import { extraerDocumentoStock } from "@/lib/documento-stock";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile, readFile, unlink, copyFile } from "node:fs/promises";
import path from "node:path";
import { and, asc, desc, eq, inArray, isNull, lt, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import {
  compras,
  compraHistorial,
  compraItems,
  stockSucursal,
  compraLineas,
  productos,
  proveedores,
  proveedorFormatos,
  type Compra,
  type CompraLinea,
} from "@/db/schema";
import { getUsuarioActual, requireAcceso, requireCargaStock, requireAdmin } from "@/lib/auth";
import {
  transcribirImagen,
  leerRemitoImagen,
  leerRemitoTexto,
  identificarComprobante,
  type CandidatoFormato,
  type ImagenEntrada,
  type FormatoDetectado,
  type OpcionesLectura,
} from "@/lib/ai";
import { clasificarConReglas, aplicarFactor, validarFactor, type LineaConRegla } from "@/lib/conocimiento-stock";
import { esEstadoCompra } from "@/lib/compras";
import { getContextoSucursal, sucursalOperativaId } from "@/lib/sucursal";
import { proveedorIdPorNombre } from "@/lib/proveedores";
import { leerReglasStock, multiplicadorProducto, precioDesdeCosto } from "@/lib/reglas-stock";
import { diferenciaCosto, type ImpactoLinea } from "@/lib/precios-stock";
import type { ResumenRecepcion } from "@/lib/recepcion";
import {
  buscarProductos,
  clasificarItems,
  reclasificar,
  type LineaClasificada,
  type OpcionesClasificacion,
} from "@/lib/matching";
import type { UsuarioActual } from "@/lib/permisos";

// Fuera de /public a propósito: Next solo sirve /public con lo que existía al
// hacer el build, y además estos comprobantes deben quedar detrás del login.
// Se entregan por /api/uploads (ver src/app/api/uploads/[...ruta]/route.ts).
const DIR_SUBIDAS = path.join(process.cwd(), "uploads", "compras");
const URL_PUBLICA = "/api/uploads/compras";
const MAX_BYTES = 8 * 1024 * 1024;
const TIPOS: Record<string, "image/jpeg" | "image/png" | "image/webp" | "image/gif"> = {
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/png": "image/png",
  "image/webp": "image/webp",
  "image/gif": "image/gif",
};
const EXTENSIONES: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

// Etiquetas legibles de cada campo, para que el historial se lea como una frase
// y no como nombres de columna.
const ETIQUETA_CAMPO: Record<string, string> = {
  proveedor: "Proveedor",
  total: "Total",
  estado: "Estado",
  detalle: "Detalle",
  imagen: "Imagen",
};

async function getCompra(id: number): Promise<Compra | null> {
  const [c] = await db.select().from(compras).where(eq(compras.id, id));
  const usuario = await getUsuarioActual();
  if (usuario?.rol === "miembro" && c?.sucursalId !== usuario.sucursalId) return null;
  return c ?? null;
}

/**
 * Compara el antes/después de una compra y deja una fila de auditoría por cada
 * campo que realmente cambió. Es el único lugar que escribe el historial.
 */
async function registrarCambios(
  compraId: number,
  antes: Partial<Compra>,
  despues: Partial<Compra>,
  usuario: UsuarioActual
) {
  const filas = Object.keys(despues)
    .filter((campo) => {
      const a = antes[campo as keyof Compra];
      const d = despues[campo as keyof Compra];
      return String(a ?? "") !== String(d ?? "");
    })
    .map((campo) => ({
      compraId,
      usuarioId: usuario.id || null,
      usuarioNombre: usuario.nombre,
      campo: ETIQUETA_CAMPO[campo] ?? campo,
      antes: recortar(antes[campo as keyof Compra]),
      despues: recortar(despues[campo as keyof Compra]),
    }));

  if (filas.length > 0) await db.insert(compraHistorial).values(filas);
  return filas.length;
}

// El detalle transcripto puede ser larguísimo: en el historial guardamos un
// extracto, alcanza para saber qué pasó.
function recortar(v: unknown): string {
  const s = String(v ?? "");
  return s.length > 240 ? `${s.slice(0, 240)}…` : s;
}

export async function historialCompra(compraId: number) {
  await requireAcceso("compras");
  if (!await getCompra(compraId)) return [];
  return db
    .select()
    .from(compraHistorial)
    .where(eq(compraHistorial.compraId, compraId))
    .orderBy(desc(compraHistorial.id));
}

export async function editarCompra(compraId: number, formData: FormData) {
  const usuario = await requireAcceso("compras");
  const antes = await getCompra(compraId);
  if (!antes) return { ok: false as const, error: "La compra no existe." };

  const proveedor = String(formData.get("proveedor") || "").trim();
  if (!proveedor) return { ok: false as const, error: "El proveedor es obligatorio." };

  const totalCrudo = Number(formData.get("total"));
  const estado = String(formData.get("estado") || antes.estado);

  const despues = {
    proveedor,
    proveedorId: await proveedorIdPorNombre(proveedor),
    total: Number.isFinite(totalCrudo) && totalCrudo >= 0 ? totalCrudo : antes.total,
    estado: esEstadoCompra(estado) ? estado : antes.estado,
    detalle: String(formData.get("detalle") ?? antes.detalle),
  };

  await db.update(compras).set(despues).where(eq(compras.id, compraId));
  await registrarCambios(compraId, antes, despues, usuario);
  revalidatePath("/admin/compras");
  revalidatePath("/");
  return { ok: true as const };
}

export async function cambiarEstadoCompra(compraId: number, estado: string) {
  const usuario = await requireAcceso("compras");
  if (!esEstadoCompra(estado)) return { ok: false as const, error: "Estado inválido." };
  const antes = await getCompra(compraId);
  if (!antes) return { ok: false as const, error: "La compra no existe." };
  if (antes.estado === estado) return { ok: true as const };

  await db.update(compras).set({ estado }).where(eq(compras.id, compraId));
  await registrarCambios(compraId, antes, { estado }, usuario);
  revalidatePath("/admin/compras");
  return { ok: true as const };
}

export async function eliminarCompra(compraId: number) {
  const usuario = await requireAcceso("compras");
  const compra = await getCompra(compraId);
  if (!compra) return { ok: true as const };
  const [aplicada] = await db.select({ id: compraItems.id }).from(compraItems).where(eq(compraItems.compraId, compraId)).limit(1);
  if (aplicada && !compra.stockRevertido) {
    await requireAdmin();
    try { await deshacerCargaEnTransaccion(compraId, usuario); }
    catch (e) { return { ok: false as const, error: e instanceof Error ? e.message : "No se pudo deshacer la carga." }; }
    for (const ruta of ["/admin/compras", "/admin/stock", "/admin/stock/carga", "/admin/stock/respaldos", "/admin/caja", "/admin/ventas", "/tienda", "/tienda/productos", "/"]) revalidatePath(ruta);
    return { ok: true as const };
  }
  let eliminada: Compra | null;
  try {
    eliminada = await eliminarCompraEnTransaccion(compraId, usuario.nombre);
  } catch {
    return { ok: false as const, error: "No se pudo eliminar la compra. No se borró ningún registro; intentá nuevamente." };
  }
  if (eliminada?.imagen) await borrarArchivo(eliminada.imagen);
  for (const ruta of ["/admin/compras", "/admin/compras/diferencias-precios", "/admin/stock/carga", "/admin/stock/respaldos", "/"]) revalidatePath(ruta);
  return { ok: true as const };
}

// Traduce la URL guardada en la DB al archivo real en disco. Devuelve null si
// la ruta no es una de las nuestras (nunca tocamos algo fuera de /uploads).
function archivoDe(rutaPublica: string): string | null {
  const nombre = path.basename(rutaPublica);
  if (!rutaPublica.startsWith(`${URL_PUBLICA}/`) || !nombre || nombre.includes("..")) return null;
  return path.join(DIR_SUBIDAS, nombre);
}

async function borrarArchivo(rutaPublica: string) {
  const archivo = archivoDe(rutaPublica);
  if (!archivo) return;
  try {
    await unlink(archivo);
  } catch {
    /* ya no estaba → nada que hacer */
  }
}

export async function subirImagenCompra(compraId: number, formData: FormData) {
  const usuario = await requireCargaStock();
  const antes = await getCompra(compraId);
  if (!antes) return { ok: false as const, error: "La compra no existe." };

  const archivo = formData.get("imagen");
  if (!(archivo instanceof File) || archivo.size === 0) {
    return { ok: false as const, error: "Elegí una imagen." };
  }
  if (archivo.size > MAX_BYTES) {
    return { ok: false as const, error: "La imagen no puede superar los 8 MB." };
  }
  const tipo = TIPOS[archivo.type];
  if (!tipo) {
    return { ok: false as const, error: "Formato no soportado. Usá JPG, PNG, WEBP o GIF." };
  }

  const ruta = await guardarImagenCompra(antes, archivo, usuario);
  // La imagen anterior queda huérfana si no la borramos.
  if (antes.imagen) await borrarArchivo(antes.imagen);

  revalidatePath("/admin/compras");
  return { ok: true as const, imagen: ruta };
}

async function guardarImagenCompra(antes: Compra, archivo: File, usuario: UsuarioActual) {
  const tipo = TIPOS[archivo.type];
  await mkdir(DIR_SUBIDAS, { recursive: true });
  const nombre = `${antes.id}-${randomBytes(6).toString("hex")}.${EXTENSIONES[tipo]}`;
  await writeFile(path.join(DIR_SUBIDAS, nombre), Buffer.from(await archivo.arrayBuffer()));
  const ruta = `${URL_PUBLICA}/${nombre}`;
  await db.update(compras).set({ imagen: ruta }).where(eq(compras.id, antes.id));
  await registrarCambios(antes.id, antes, { imagen: ruta }, usuario);
  return ruta;
}

/**
 * Lee la foto del remito y la vuelca al detalle usando visión.
 * No pisa nada por accidente: si ya hay detalle, hay que pasar reemplazar=true.
 */
export async function transcribirImagenCompra(compraId: number, reemplazar = false) {
  const usuario = await requireCargaStock();
  const antes = await getCompra(compraId);
  if (!antes) return { ok: false as const, error: "La compra no existe." };
  if (!antes.imagen) return { ok: false as const, error: "Esta compra todavía no tiene imagen." };
  if (antes.detalle.trim() && !reemplazar) {
    return { ok: false as const, error: "Ya hay un detalle cargado.", requiereConfirmacion: true as const };
  }

  let texto: string;
  try {
    texto = await transcribirImagen(await cargarImagen(antes));
  } catch (e) {
    return { ok: false as const, error: (e as Error).message };
  }
  if (!texto) return { ok: false as const, error: "La IA no pudo leer nada en la imagen." };

  await db.update(compras).set({ detalle: texto }).where(eq(compras.id, compraId));
  await registrarCambios(compraId, antes, { detalle: texto }, usuario);
  revalidatePath("/admin/compras");
  return { ok: true as const, detalle: texto };
}

// ---------------------------------------------------------------------------
// Recepción: de la foto del remito al stock
// ---------------------------------------------------------------------------
// El borrador (compra_lineas) es una zona de trabajo: se puede leer una foto,
// leer otra y sumarla, editar renglones, agregar los que la IA no vio y borrar
// los que sobran. NADA de eso toca el stock. El stock se mueve solamente en
// aplicarRecepcion(), y solo si se confirmó explícitamente.

type DatosLinea = {
  productoId?: number | null;
  crearNuevo?: boolean;
  descripcion?: string;
  codigo?: string;
  cantidad?: number;
  precioUnit?: number;
  precioVenta?: number;
  precioVentaExplicito?: boolean;
  unidadMedida?: UnidadMedida;
  modoStock?: ModoStock;
};

const MEDIA_TYPES: Record<string, ImagenEntrada["mediaType"]> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

/** Deja una línea de auditoría suelta (las que no son un cambio de campo). */
async function anotar(compraId: number, usuario: UsuarioActual, campo: string, despues: string) {
  await db.insert(compraHistorial).values({
    compraId,
    usuarioId: usuario.id || null,
    usuarioNombre: usuario.nombre,
    campo,
    antes: "",
    despues: recortar(despues),
  });
}

async function cargarImagen(compra: Compra): Promise<ImagenEntrada> {
  if (!compra.imagen) throw new Error("Esta compra todavía no tiene imagen.");
  const ext = path.extname(compra.imagen).toLowerCase().replace(".", "");
  const mediaType = MEDIA_TYPES[ext];
  if (!mediaType) throw new Error("El formato de la imagen no se puede leer.");
  const archivo = archivoDe(compra.imagen);
  if (!archivo) throw new Error("No se encontró el archivo de la imagen.");
  const buffer = await readFile(archivo);
  return { base64: buffer.toString("base64"), mediaType };
}

async function getLinea(lineaId: number): Promise<CompraLinea | null> {
  const [l] = await db.select().from(compraLineas).where(eq(compraLineas.id, lineaId));
  if (!l || !await getCompra(l.compraId)) return null;
  return l;
}

/** Renglones del borrador, los pendientes primero y en el orden en que entraron. */
export async function lineasCompra(compraId: number) {
  const usuario = await requireCargaStock();
  if (!await getCompra(compraId)) throw new Error("La compra no existe.");
  const config = await leerReglasStock();
  const lineas = await db.select().from(compraLineas).where(eq(compraLineas.compraId, compraId)).orderBy(asc(compraLineas.id));
  return lineas.map(linea => ({ ...linea, multiplicador: multiplicadorProducto(config, linea.productoId), permitePrecioManual: usuario.rol === "admin" }));
}
async function pendientesDe(compraId: number) {
  if (!await getCompra(compraId)) throw new Error("La compra no existe.");
  return db
    .select()
    .from(compraLineas)
    .where(and(eq(compraLineas.compraId, compraId), eq(compraLineas.aplicado, false))).orderBy(asc(compraLineas.id));
}

// Guarda la lectura en el borrador. `agregar` mantiene lo que ya había (sirve
// para el remito de varias hojas: una foto por hoja).
async function guardarLectura(
  compraId: number,
  items: (LineaClasificada | LineaConRegla)[],
  modo: "reemplazar" | "agregar"
) {
  if (items.length === 0) return;
  const configPrecios = await leerReglasStock();
  await db.transaction(async tx => {
    if (modo === "reemplazar") {
      // La sustitución es atómica: una importación fallida conserva el borrador.
      await tx.delete(compraLineas).where(and(eq(compraLineas.compraId, compraId), eq(compraLineas.aplicado, false)));
    }
    await tx.insert(compraLineas).values(items.map((it) => ({
      compraId,
      descripcion: it.descripcion,
      codigo: it.codigo,
      cantidad: it.cantidad,
      modoStock: it.modoStock ?? "sumar",
      unidadMedida: it.unidadMedida ?? "unidad",
      precioUnit: it.precioUnit,
      precioVenta: it.precioVenta ?? (it.estado === "nuevo" ? precioDesdeCosto(it.precioUnit, configPrecios.multiplicador ?? 2) : 0),
      precioVentaExplicito: it.precioVenta !== undefined,
      productoId: it.productoId,
      estado: it.estado,
      candidatos: JSON.stringify(it.candidatos),
      origen: "ia",
      ...("reglaId" in it ? {
        descripcionOriginal: it.descripcionOriginal, codigoOriginal: it.codigoOriginal,
        cantidadOriginal: it.cantidadOriginal, precioOriginal: it.precioOriginal,
        reglaId: it.reglaId, factor: it.factor,
      } : {}),
    })));
  });
}

function resumenLectura(items: (LineaClasificada | LineaConRegla)[]): string {
  const n = (e: string) => items.filter((i) => i.estado === e).length;
  const reglas = porRegla(items);
  return `${items.length} renglones · ${n("match")} ya en stock${reglas ? ` (${reglas} por regla)` : ""} · ${n("duda")} a revisar · ${n("nuevo")} nuevos`;
}

const porRegla = (items: (LineaClasificada | LineaConRegla)[]) => items.filter(i => "reglaId" in i && i.reglaId !== null).length;

// ---------------------------------------------------------------------------
// Base de conocimiento: formato del comprobante y reglas del proveedor
// ---------------------------------------------------------------------------

/** Qué se le indica a la IA al leer un comprobante de esta compra. */
async function opcionesLectura(compra: Compra): Promise<OpcionesLectura> {
  if (compra.formatoId !== null) {
    const [f] = await db.select({ formato: proveedorFormatos, proveedor: proveedores.nombre }).from(proveedorFormatos)
      .innerJoin(proveedores, eq(proveedores.id, proveedorFormatos.proveedorId))
      .where(eq(proveedorFormatos.id, compra.formatoId)).limit(1);
    if (f) {
      let campos: Record<string, { origen?: string } | undefined> = {};
      try { campos = JSON.parse(f.formato.campos || "{}"); } catch { /* formato viejo sin campos */ }
      return { formato: { proveedor: f.proveedor, nombre: f.formato.nombre, campos, instrucciones: f.formato.instrucciones, notas: f.formato.notas, codigoProveedor: f.formato.codigoProveedor } };
    }
  }
  // Sin formato guardado se pide la descripción para ofrecer guardarlo.
  return { describirFormato: compra.proveedorId !== null };
}

/** Cómo comparar lo leído con el stock según el formato de la carga. */
async function opcionesClasificacion(compra: Pick<Compra, "formatoId">): Promise<OpcionesClasificacion> {
  if (compra.formatoId === null) return {};
  const [f] = await db.select({ codigoProveedor: proveedorFormatos.codigoProveedor }).from(proveedorFormatos).where(eq(proveedorFormatos.id, compra.formatoId)).limit(1);
  return { codigoProveedor: f?.codigoProveedor ?? false };
}

/** Después de leer: marca el formato como usado o guarda el sugerido. */
async function registrarFormato(compra: Compra, formato?: FormatoDetectado) {
  if (compra.formatoId !== null) await db.update(proveedorFormatos).set({ ultimoUsoEn: new Date() }).where(eq(proveedorFormatos.id, compra.formatoId));
  else if (formato && compra.proveedorId !== null) await db.update(compras).set({ formatoSugerido: JSON.stringify(formato) }).where(eq(compras.id, compra.id));
}

/** Lee el formato sugerido por la IA para mostrar el aviso de "¿guardarlo?". */
export async function formatoSugeridoCompra(compraId: number) {
  await requireCargaStock();
  const compra = await getCompra(compraId);
  if (!compra?.formatoSugerido || compra.formatoId !== null || compra.proveedorId === null) return null;
  try { return { proveedor: compra.proveedor, ...(JSON.parse(compra.formatoSugerido) as FormatoDetectado) }; } catch { return null; }
}

export async function descartarFormatoSugerido(compraId: number) {
  await requireCargaStock();
  if (!await getCompra(compraId)) return { ok: false as const, error: "La carga no existe." };
  await db.update(compras).set({ formatoSugerido: "" }).where(eq(compras.id, compraId));
  return { ok: true as const };
}

const DIR_FORMATOS = path.join(process.cwd(), "uploads", "formatos");

/**
 * Guarda el formato detectado como formato de comprobante del proveedor. Lo
 * puede hacer quien carga stock (es un alta); editar o borrar queda para
 * quien tiene acceso a Compras.
 */
export async function guardarFormatoDetectado(compraId: number, datos: { nombre: string; instrucciones: string }) {
  const usuario = await requireCargaStock();
  const compra = await getCompra(compraId);
  if (!compra || compra.proveedorId === null) return { ok: false as const, error: "Elegí un proveedor registrado para guardar el formato." };
  if (compra.formatoId !== null) return { ok: false as const, error: "Esta carga ya usa un formato guardado." };
  const nombre = String(datos.nombre ?? "").trim().slice(0, 120);
  if (!nombre) return { ok: false as const, error: "Poné un nombre para el formato." };
  let sugerido: FormatoDetectado | null = null;
  try { sugerido = compra.formatoSugerido ? JSON.parse(compra.formatoSugerido) : null; } catch { /* se guarda solo lo escrito */ }
  let ejemplo = "";
  const original = compra.imagen ? archivoDe(compra.imagen) : null;
  if (original) {
    try {
      await mkdir(DIR_FORMATOS, { recursive: true });
      const archivo = `${compra.proveedorId}-${randomBytes(6).toString("hex")}${path.extname(original).toLowerCase()}`;
      await copyFile(original, path.join(DIR_FORMATOS, archivo));
      ejemplo = `/api/uploads/formatos/${archivo}`;
    } catch { /* sin foto de ejemplo: el formato igual sirve */ }
  }
  const notas = sugerido ? [sugerido.descripcion, sugerido.columnas && `Columnas: ${sugerido.columnas}`].filter(Boolean).join("\n") : "";
  const [formato] = await db.insert(proveedorFormatos).values({
    proveedorId: compra.proveedorId, nombre, clase: "comprobante", tipoArchivo: "imagen",
    campos: "{}", notas: notas.slice(0, 2000), instrucciones: String(datos.instrucciones ?? "").trim().slice(0, 2000),
    ejemplo, origen: "detectado", codigoProveedor: sugerido?.codigos === "proveedor", ultimoUsoEn: new Date(), actualizadoEn: new Date(),
  }).returning({ id: proveedorFormatos.id });
  await db.update(compras).set({ formatoId: formato.id, formatoSugerido: "" }).where(eq(compras.id, compraId));
  await anotar(compraId, usuario, "Formato guardado", `${nombre} (${compra.proveedor})`);
  revalidatePath("/admin/stock/conocimiento");
  return { ok: true as const };
}

/** Deja el renglón como se leyó, sin la regla, y lo vuelve a comparar con el catálogo. */
export async function quitarReglaLinea(lineaId: number) {
  await requireCargaStock();
  const linea = await getLinea(lineaId);
  if (!linea) return { ok: false as const, error: "El renglón no existe." };
  if (linea.aplicado) return { ok: false as const, error: "Ese renglón ya se cargó al stock." };
  if (linea.reglaId === null) return { ok: true as const };
  const leido = {
    descripcion: linea.descripcionOriginal || linea.descripcion, codigo: linea.codigoOriginal,
    cantidad: linea.cantidadOriginal ?? linea.cantidad, precioUnit: linea.precioOriginal ?? linea.precioUnit,
    modoStock: linea.modoStock as ModoStock, unidadMedida: "unidad" as const,
  };
  const compra = await getCompra(linea.compraId);
  const item = await reclasificar(leido, compra ? await opcionesClasificacion(compra) : {});
  // Igual que al leer: un producto nuevo trae el precio sugerido por el multiplicador.
  const precioVenta = linea.precioVentaExplicito ? linea.precioVenta : item.estado === "nuevo" ? precioDesdeCosto(leido.precioUnit, (await leerReglasStock()).multiplicador ?? 2) : 0;
  await db.update(compraLineas).set({
    ...leido, codigo: item.codigo, precioVenta, unidadMedida: item.unidadMedida ?? "unidad", productoId: item.productoId, estado: item.estado,
    candidatos: JSON.stringify(item.candidatos), confirmado: false, reglaId: null, factor: 1,
  }).where(eq(compraLineas.id, lineaId));
  return { ok: true as const };
}

/**
 * Unidades por bulto del renglón: la cantidad se multiplica y el costo se
 * divide. Se aprende al confirmar la carga, para el próximo comprobante.
 */
export async function cambiarFactorLinea(lineaId: number, factor: number) {
  await requireCargaStock();
  const linea = await getLinea(lineaId);
  if (!linea) return { ok: false as const, error: "El renglón no existe." };
  if (linea.aplicado) return { ok: false as const, error: "Ese renglón ya se cargó al stock." };
  if (linea.modoStock !== "sumar") return { ok: false as const, error: "Las unidades por bulto solo aplican a renglones que suman stock." };
  const invalido = validarFactor(factor, linea.unidadMedida);
  if (invalido) return { ok: false as const, error: invalido };
  const anterior = linea.factor > 0 ? linea.factor : 1;
  // Se parte de lo que hay ahora (puede estar corregido a mano), no de lo leído.
  const base = { cantidad: linea.cantidad / anterior, precioUnit: linea.precioUnit * anterior };
  const nuevo = aplicarFactor(base.cantidad, base.precioUnit, factor);
  if (!cantidadValida(nuevo.cantidad, linea.unidadMedida as UnidadMedida)) return { ok: false as const, error: "La cantidad resultante no es válida para esa unidad." };
  await db.update(compraLineas).set({ ...nuevo, factor }).where(eq(compraLineas.id, lineaId));
  return { ok: true as const };
}

/**
 * Lee la foto del remito y arma el borrador. No toca el stock ni la compra:
 * solo deja los renglones listos para revisar.
 */
export async function leerRemitoCompra(compraId: number, modo?: "reemplazar" | "agregar") {
  const usuario = await requireCargaStock();
  const compra = await getCompra(compraId);
  if (!compra) return { ok: false as const, error: "La compra no existe." };

  // Si ya hay borrador, preguntamos antes: puede ser la segunda hoja del remito
  // (agregar) o una foto mejor de la misma (reemplazar).
  if (!modo) {
    const pendientes = await pendientesDe(compraId);
    if (pendientes.length > 0) {
      return {
        ok: false as const,
        error: `Ya hay ${pendientes.length} renglones en el borrador.`,
        requiereConfirmacion: true as const,
        pendientes: pendientes.length,
      };
    }
    modo = "agregar";
  }

  let lectura;
  try {
    lectura = await leerRemitoImagen(await cargarImagen(compra), await opcionesLectura(compra));
  } catch (e) {
    return { ok: false as const, error: (e as Error).message };
  }
  if (lectura.items.length === 0) {
    return { ok: false as const, error: "No se reconoció ningún renglón de mercadería en la foto." };
  }

  const items = await clasificarConReglas(lectura.items, compra.proveedorId, await opcionesClasificacion(compra));
  await guardarLectura(compraId, items, modo);
  await registrarFormato(compra, lectura.formato);
  await anotar(compraId, usuario, "Lectura del remito", resumenLectura(items));
  revalidatePath("/admin/compras");
  return {
    ok: true as const,
    lineas: items.length,
    porRegla: porRegla(items),
    // Datos del comprobante que se leyeron de paso. Se muestran como sugerencia;
    // no se pisa la compra sin que alguien lo pida.
    sugerencias: { proveedor: lectura.proveedor, total: lectura.total },
  };
}

/**
 * Igual que la anterior pero partiendo del texto del detalle. Es la ruta que
 * anda siempre con DeepSeek (el modelo de texto), y también sirve para pegar
 * un remito escrito a mano.
 */
export async function analizarDetalleCompra(
  compraId: number,
  modo?: "reemplazar" | "agregar",
  texto?: string
) {
  const usuario = await requireCargaStock();
  const compra = await getCompra(compraId);
  if (!compra) return { ok: false as const, error: "La compra no existe." };

  const fuente = (texto ?? compra.detalle).trim();
  if (!fuente) return { ok: false as const, error: "No hay detalle para analizar." };

  if (!modo) {
    const pendientes = await pendientesDe(compraId);
    if (pendientes.length > 0) {
      return {
        ok: false as const,
        error: `Ya hay ${pendientes.length} renglones en el borrador.`,
        requiereConfirmacion: true as const,
        pendientes: pendientes.length,
      };
    }
    modo = "agregar";
  }

  let lectura;
  try {
    lectura = await leerRemitoTexto(fuente, await opcionesLectura(compra));
  } catch (e) {
    return { ok: false as const, error: (e as Error).message };
  }
  if (lectura.items.length === 0) {
    return { ok: false as const, error: "No se reconoció ningún renglón de mercadería en el detalle." };
  }

  const items = await clasificarConReglas(lectura.items, compra.proveedorId, await opcionesClasificacion(compra));
  await guardarLectura(compraId, items, modo);
  await registrarFormato(compra, lectura.formato);
  await anotar(compraId, usuario, "Lectura del detalle", resumenLectura(items));
  revalidatePath("/admin/compras");
  return {
    ok: true as const,
    lineas: items.length,
    porRegla: porRegla(items),
    sugerencias: { proveedor: lectura.proveedor, total: lectura.total },
  };
}

/** Renglón cargado a mano: el que estaba tachado, el que la IA no vio. */
export async function agregarLineaCompra(compraId: number, datos: DatosLinea) {
  const usuario = await requireCargaStock();
  if (usuario.rol !== "admin" && datos.precioVenta !== undefined) return { ok: false as const, error: "Solo el administrador puede fijar el precio de venta." };
  const compra = await getCompra(compraId);
  if (!compra) return { ok: false as const, error: "La compra no existe." };

  if ([datos.precioUnit, datos.precioVenta].some(v => v !== undefined && (!Number.isFinite(v) || v < 0))) return { ok: false as const, error: "Los precios deben ser números positivos o cero." };
  const [elegido] = datos.productoId == null ? [] : await db.select().from(productos).where(and(eq(productos.id, datos.productoId), eq(productos.activo, true))).limit(1);
  if (datos.productoId != null && !elegido) return { ok: false as const, error: "El producto elegido ya no está disponible." };
  const unidad = elegido?.unidadMedida === "kg" ? "kg" : elegido ? "unidad" : datos.unidadMedida ?? "unidad";
  if (datos.cantidad !== undefined && !cantidadValida(datos.cantidad, unidad, datos.modoStock === "fijar")) return { ok: false as const, error: "Revisá la cantidad y la unidad de medida." };
  const descripcion = elegido?.nombre ?? String(datos.descripcion || "").trim();
  if (!descripcion) return { ok: false as const, error: "Escribí qué producto es." };
  if (datos.crearNuevo && !elegido && datos.codigo?.trim()) {
    const [mismoCodigo] = await db.select({ id: productos.id }).from(productos).where(and(eq(productos.sku, datos.codigo.trim()), eq(productos.activo, true))).limit(1);
    if (mismoCodigo) return { ok: false as const, error: "Ese código ya pertenece a un producto. Elegilo de la lista." };
  }

  const item = elegido ? {
    descripcion: elegido.nombre, codigo: elegido.sku, cantidad: datos.cantidad ?? 1,
    modoStock: datos.modoStock ?? "sumar" as const,
    unidadMedida: unidad,
    precioUnit: montoPositivo(datos.precioUnit), productoId: elegido.id,
    estado: "match" as const,
    candidatos: [{ id: elegido.id, nombre: elegido.nombre, sku: elegido.sku, score: 1 }],
  } : datos.crearNuevo ? {
    descripcion, codigo: String(datos.codigo || "").trim(), cantidad: datos.cantidad ?? 1,
    modoStock: datos.modoStock ?? "sumar" as const, unidadMedida: unidad,
    precioUnit: montoPositivo(datos.precioUnit), productoId: null,
    estado: "nuevo" as const, candidatos: [],
  } : await reclasificar({
    descripcion,
    codigo: String(datos.codigo || "").trim(),
    cantidad: datos.cantidad ?? 1,
    modoStock: datos.modoStock ?? "sumar",
    unidadMedida: unidad,
    precioUnit: montoPositivo(datos.precioUnit),
  });

  const [linea] = await db
    .insert(compraLineas)
    .values({
      compraId,
      descripcion: item.descripcion,
      codigo: item.codigo,
      cantidad: item.cantidad,
      modoStock: item.modoStock ?? "sumar",
      unidadMedida: item.unidadMedida ?? "unidad",
      precioUnit: item.precioUnit,
      precioVenta: usuario.rol === "admin" ? montoPositivo(datos.precioVenta) : precioDesdeCosto(item.precioUnit, (await leerReglasStock()).multiplicador ?? 2),
      precioVentaExplicito: usuario.rol === "admin" && datos.precioVenta !== undefined,
      productoId: item.productoId,
      estado: item.estado,
      candidatos: JSON.stringify(item.candidatos),
      confirmado: Boolean(elegido),
      origen: "manual",
    })
    .returning({ id: compraLineas.id });

  return { ok: true as const, lineaId: linea.id };
}

export async function actualizarLineaCompra(lineaId: number, datos: DatosLinea) {
  const usuario = await requireCargaStock();
  const linea = await getLinea(lineaId);
  if (!linea) return { ok: false as const, error: "El renglón no existe." };
  if (linea.aplicado) return { ok: false as const, error: "Ese renglón ya se cargó al stock." };

  const modoStock = datos.modoStock ?? (linea.modoStock as ModoStock);
  const unidadMedida = datos.unidadMedida ?? (linea.unidadMedida as UnidadMedida);
  if (!["sumar", "fijar"].includes(modoStock) || !["unidad", "kg"].includes(unidadMedida) ||
    (datos.cantidad !== undefined && !cantidadValida(datos.cantidad, unidadMedida, modoStock === "fijar"))) return { ok: false as const, error: "Revisá la cantidad y la unidad de medida." };
  if ([datos.precioUnit, datos.precioVenta].some(v => v !== undefined && (!Number.isFinite(v) || v < 0))) return { ok: false as const, error: "Los precios deben ser números positivos o cero." };
  const descripcion = datos.descripcion !== undefined ? String(datos.descripcion).trim() : linea.descripcion;
  if (!descripcion) return { ok: false as const, error: "La descripción no puede quedar vacía." };
  const codigo = datos.codigo !== undefined ? String(datos.codigo).trim() : linea.codigo;

  const cambios: {
    descripcion: string;
    codigo: string;
    cantidad: number;
    modoStock: ModoStock;
    unidadMedida: UnidadMedida;
    precioUnit: number;
    precioVenta: number;
    precioVentaExplicito?: boolean;
    productoId?: number | null;
    estado?: string;
    candidatos?: string;
  } = {
    descripcion,
    codigo,
    cantidad: datos.cantidad ?? linea.cantidad,
    modoStock,
    unidadMedida,
    precioUnit: datos.precioUnit !== undefined ? montoPositivo(datos.precioUnit) : linea.precioUnit,
    precioVenta: datos.precioVenta !== undefined ? montoPositivo(datos.precioVenta) : linea.precioVenta,
  };

  if (usuario.rol === "admin" && datos.precioVentaExplicito !== undefined) cambios.precioVentaExplicito = datos.precioVentaExplicito;
  if (usuario.rol !== "admin") cambios.precioVenta = linea.precioVentaExplicito ? linea.precioVenta : cambios.precioUnit > 0 ? precioDesdeCosto(cambios.precioUnit, (await leerReglasStock()).multiplicador ?? 2) : linea.precioVenta;
  // Si cambió lo que identifica al producto, la clasificación anterior ya no
  // vale. Salvo que alguien haya elegido el producto a mano: ahí manda la
  // persona, no el algoritmo.
  const cambioIdentidad = descripcion !== linea.descripcion || codigo !== linea.codigo;
  if (cambioIdentidad && !linea.confirmado) {
    const item = await reclasificar({
      descripcion,
      codigo,
      cantidad: cambios.cantidad,
      modoStock: cambios.modoStock,
      unidadMedida: cambios.unidadMedida,
      precioUnit: cambios.precioUnit,
    });
    cambios.productoId = item.productoId;
    cambios.estado = item.estado;
    cambios.candidatos = JSON.stringify(item.candidatos);
  }

  await db.update(compraLineas).set(cambios).where(eq(compraLineas.id, lineaId));
  return { ok: true as const };
}

/**
 * Vincula el renglón a un producto del stock, o lo marca como producto nuevo
 * (productoId = null). Elegir a mano cuenta como confirmación.
 */
export async function vincularLineaCompra(lineaId: number, productoId: number | null) {
  await requireCargaStock();
  const linea = await getLinea(lineaId);
  if (!linea) return { ok: false as const, error: "El renglón no existe." };
  if (linea.aplicado) return { ok: false as const, error: "Ese renglón ya se cargó al stock." };

  if (productoId !== null) {
    const [p] = await db.select().from(productos).where(eq(productos.id, productoId));
    if (!p || !p.activo) return { ok: false as const, error: "Ese producto ya no está disponible." };
    await db
      .update(compraLineas)
      .set({
        productoId,
        // El renglón muestra el SKU del producto elegido; el código que vino
        // del proveedor queda en codigoOriginal para aprender la regla.
        codigo: p.sku,
        estado: "match",
        confirmado: true,
        // Elegido a mano: ya no es lo que decía la regla (al confirmar se corrige).
        reglaId: null,
        // Guardamos el elegido como candidato único: así la fila puede mostrar
        // el nombre del producto aunque se haya buscado a mano.
        candidatos: JSON.stringify([{ id: p.id, nombre: p.nombre, sku: p.sku, score: 1 }]),
      })
      .where(eq(compraLineas.id, lineaId));
    return { ok: true as const };
  }

  // La creación se revisa en la confirmación general de la carga. Un código
  // interno del proveedor no puede ser el SKU del producto nuevo.
  const compra = await getCompra(linea.compraId);
  const { codigoProveedor } = compra ? await opcionesClasificacion(compra) : {};
  const codigo = codigoProveedor ? "" : linea.codigoOriginal || linea.codigo;
  await db
    .update(compraLineas)
    .set({ productoId: null, codigo, estado: "nuevo", confirmado: false, reglaId: null })
    .where(eq(compraLineas.id, lineaId));
  return { ok: true as const };
}

/** El visto bueno por renglón (crear el producto nuevo / aceptar la duda). */
export async function confirmarLineaCompra(lineaId: number, confirmado: boolean) {
  await requireCargaStock();
  const linea = await getLinea(lineaId);
  if (!linea) return { ok: false as const, error: "El renglón no existe." };
  if (linea.aplicado) return { ok: false as const, error: "Ese renglón ya se cargó al stock." };
  await db.update(compraLineas).set({ confirmado }).where(eq(compraLineas.id, lineaId));
  return { ok: true as const };
}

export async function confirmarNuevosCompra(compraId: number) {
  await requireCargaStock();
  if (!await getCompra(compraId)) return { ok: false as const, error: "La carga no existe." };
  const r = await db.update(compraLineas).set({ confirmado: true })
    .where(and(eq(compraLineas.compraId, compraId), eq(compraLineas.aplicado, false), eq(compraLineas.estado, "nuevo"), isNull(compraLineas.productoId), eq(compraLineas.confirmado, false)));
  return { ok: true as const, cantidad: r.rowsAffected };
}

export async function ponerNegativosEnCero(compraId: number) {
  await requireCargaStock();
  if (!await getCompra(compraId)) return { ok: false as const, error: "La carga no existe." };
  const r = await db.update(compraLineas).set({ cantidad: 0 })
    .where(and(eq(compraLineas.compraId, compraId), eq(compraLineas.aplicado, false), eq(compraLineas.modoStock, "fijar"), lt(compraLineas.cantidad, 0)));
  return { ok: true as const, cantidad: r.rowsAffected };
}

export async function eliminarLineaCompra(lineaId: number) {
  await requireCargaStock();
  const linea = await getLinea(lineaId);
  if (!linea) return { ok: true as const };
  if (linea.aplicado) {
    return { ok: false as const, error: "Ese renglón ya se cargó al stock: no se puede borrar." };
  }
  await db.delete(compraLineas).where(eq(compraLineas.id, lineaId));
  return { ok: true as const };
}

export async function cancelarCargaStock(compraId: number) {
  const usuario = await requireCargaStock();
  if (!await getCompra(compraId)) return { ok: false as const, error: "La carga no existe." };
  try {
    await db.transaction(async tx => {
      const r = await tx.delete(compraLineas).where(and(eq(compraLineas.compraId, compraId), eq(compraLineas.aplicado, false)));
      await tx.insert(compraHistorial).values({ compraId, usuarioId: usuario.id || null,
        usuarioNombre: usuario.nombre, campo: "Carga cancelada", antes: "", despues: `${r.rowsAffected} renglones pendientes descartados` });
    });
    revalidatePath("/admin/stock/carga");
    revalidatePath("/admin/compras");
    return { ok: true as const };
  } catch { return { ok: false as const, error: "No se pudo cancelar la carga. Intentá nuevamente." }; }
}

export async function buscarProductosCompra(q: string) {
  await requireCargaStock();
  return buscarProductos(q);
}

function armarResumen(pendientes: CompraLinea[]): ResumenRecepcion {
  const conProducto = pendientes.filter((l) => l.productoId !== null);
  const sinProducto = pendientes.filter((l) => l.productoId === null);
  const cantidad = (l: CompraLinea) => l.modoStock === "fijar" ? stockDespues(0, l.cantidad, "fijar") : l.cantidad;
  const suma = (ls: CompraLinea[]) => ls.reduce((a, l) => a + cantidad(l), 0);
  return {
    pendientes: pendientes.length,
    existentes: { lineas: conProducto.length, unidades: suma(conProducto) },
    nuevos: {
      lineas: sinProducto.length,
      unidades: suma(sinProducto),
      nombres: sinProducto.map((l) => l.descripcion),
    },
    dudas: pendientes.filter((l) => l.estado === "duda" && !l.confirmado).length,
    sinConfirmar: sinProducto.filter((l) => l.estado !== "nuevo" && !l.confirmado).length,
    costo: pendientes.reduce((a, l) => a + cantidad(l) * l.precioUnit, 0),
    inventario: pendientes.filter(l => l.modoStock === "fijar").length,
    noPositivos: pendientes.filter(l => l.modoStock === "fijar" && l.cantidad <= 0).length,
  };
}

export async function unificarLineasCompra(compraId: number) {
  await requireCargaStock();
  if (!await getCompra(compraId)) throw new Error("La compra no existe.");
  return unificarBorrador(compraId);
}

/** Qué pasaría si se confirma. Es lo que se muestra en el cartel de confirmación. */
export async function resumenRecepcion(compraId: number): Promise<ResumenRecepcion> {
  await requireCargaStock();
  return armarResumen(await pendientesDe(compraId));
}

/**
 * Único punto donde la compra toca el stock.
 *
 * Suma unidades y actualiza costos si se eligió. La revalorización de venta
 * requiere selección individual; no toca publicación ni descripción web. Los productos
 * nuevos se crean sin publicar, para que aparecer en la tienda siga siendo una
 * decisión aparte.
 */
export async function aplicarRecepcion(
  compraId: number,
  opciones: { confirmado: boolean; aceptarNoPositivos?: boolean; actualizarCosto?: boolean; revalorizar?: number[]; impactos?: ImpactoLinea[] }
) {
  const usuario = await requireCargaStock();
  const compra = await getCompra(compraId);
  if (!compra) return { ok: false as const, error: "La compra no existe." };

  // El cartel de confirmación se puede saltear desde el cliente: la regla vive
  // acá, en el servidor.
  if (!opciones?.confirmado) {
    return { ok: false as const, error: "Hay que confirmar antes de cargar al stock." };
  }

  if (usuario.rol !== "admin" && opciones.revalorizar?.length) return { ok: false as const, error: "Solo el administrador puede elegir una revalorización manual." };
  const pendientes = await pendientesDe(compraId);
  if (pendientes.length === 0) {
    return { ok: false as const, error: "No hay renglones pendientes para cargar." };
  }

  const resumen = armarResumen(pendientes);
  if (resumen.dudas > 0) {
    return {
      ok: false as const,
      error: `Hay ${resumen.dudas} renglones a revisar. Elegí el producto o marcalos como nuevos antes de cargar.`,
    };
  }
  if (resumen.sinConfirmar > 0) {
    return {
      ok: false as const,
      error: `Hay ${resumen.sinConfirmar} productos nuevos sin confirmar. Revisá que no sean un producto que ya tenés escrito distinto.`,
    };
  }
  if (resumen.noPositivos > 0 && !opciones.aceptarNoPositivos) return { ok: false as const, error: "Confirmá expresamente los saldos en cero o negativos del inventario." };
  const invalidas = pendientes.filter((l) => !cantidadValida(l.cantidad, l.unidadMedida as UnidadMedida, l.modoStock === "fijar") || !Number.isFinite(l.precioUnit) || l.precioUnit < 0 || !l.descripcion.trim());
  if (invalidas.length > 0) {
    return { ok: false as const, error: "Hay renglones con descripción o cantidad inválida." };
  }

  const creados: string[] = [];

  // La mercadería entra al local que recibe el remito: el de la compra, o el que
  // esté abierto en el panel si la compra es anterior a las sucursales.
  const sucursalId = compra.sucursalId ?? (await sucursalOperativaId());

  try {
    creados.push(...await confirmarStockEnTransaccion({ compraId, pendientes: pendientes.slice(0, 20), sucursalId, usuario, opciones }));
  } catch (e) {
    return { ok: false as const, error: `No se cargó nada al stock: ${(e as Error).message}` };
  }

  const aplicadasAhora = pendientes.slice(0, 20);
  const unidades = aplicadasAhora.reduce((n, l) => n + l.cantidad, 0);

  revalidatePath("/admin/compras");
  revalidatePath("/admin/stock");
  revalidatePath("/admin/compras/diferencias-precios");
  revalidatePath("/tienda");
  revalidatePath("/");
  return {
    ok: true as const,
    lineas: aplicadasAhora.length,
    unidades,
    creados: creados.length,
    actualizados: aplicadasAhora.filter(l => l.productoId !== null).length,
    pendientesRestantes: Math.max(0, pendientes.length - aplicadasAhora.length),
  };
}

function montoPositivo(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}


export async function impactosRecepcion(compraId: number): Promise<ImpactoLinea[]> {
  await requireCargaStock();
  const compra = await getCompra(compraId);
  if (!compra) throw new Error("La compra no existe.");
  const sucursalId = compra.sucursalId ?? await sucursalOperativaId();
  const pendientes = await pendientesDe(compraId);
  const configPrecios = await leerReglasStock();
  const resultado: ImpactoLinea[] = [];
  for (const linea of pendientes) {
    const [p] = linea.productoId === null ? [] : await db.select().from(productos).where(eq(productos.id, linea.productoId));
    const [ultima] = p ? await db.select().from(compraItems).where(and(eq(compraItems.productoId, p.id), sql`${compraItems.precioUnit} > 0`)).orderBy(desc(compraItems.id)).limit(1) : [];
    const [local] = p && sucursalId ? await db.select().from(stockSucursal).where(and(eq(stockSucursal.productoId, p.id), eq(stockSucursal.sucursalId, sucursalId))) : [];
    const anterior = sucursalId ? (local?.cantidad ?? 0) : (p?.stock ?? 0);
    const costoAnterior = ultima?.precioUnit ?? p?.precioCompra ?? 0;
    const multiplicador = multiplicadorProducto(configPrecios, linea.productoId);
    resultado.push({ cantidad: linea.cantidad, modoStock: linea.modoStock as ModoStock, unidadMedida: linea.unidadMedida as UnidadMedida, multiplicador, precioExplicito: linea.precioVentaExplicito, ventaNueva: linea.precioVentaExplicito ? linea.precioVenta : multiplicador !== null && linea.precioUnit > 0 ? precioDesdeCosto(linea.precioUnit, multiplicador) : p?.precioVenta ?? linea.precioVenta, lineaId: linea.id, nombre: p?.nombre ?? linea.descripcion, codigo: p?.sku ?? linea.codigo,
      stockAnterior: anterior, stockNuevo: stockDespues(anterior, linea.cantidad, linea.modoStock as ModoStock), costoAnterior,
      costoNuevo: linea.precioUnit, ventaAnterior: p?.precioVenta ?? 0,
      ...diferenciaCosto(costoAnterior, linea.precioUnit, p?.precioVenta ?? 0, multiplicador) });
  }
  return resultado;
}

export async function importarArchivoCompra(compraId: number, formData: FormData, modo: "reemplazar" | "agregar" = "agregar") {
  const usuario = await requireCargaStock();
  const compra = await getCompra(compraId);
  if (!compra) return { ok: false as const, error: "La compra no existe." };
  const archivo = formData.get("archivo");
  if (!(archivo instanceof File)) return { ok: false as const, error: "Elegí un archivo." };
  try {
    const lectura = await extraerDocumentoStock(archivo, await opcionesLectura(compra));
    if (!lectura.items.length || lectura.items.length > 1000) throw new Error("Se permiten entre 1 y 1000 productos por archivo.");
    // Las planillas tienen columnas fijas: la base de conocimiento es para lo
    // que interpreta la IA (foto, DOCX, TXT).
    const items = lectura.porIA ? await clasificarConReglas(lectura.items, compra.proveedorId, await opcionesClasificacion(compra)) : await clasificarItems(lectura.items);
    await guardarLectura(compraId, items, modo);
    if (lectura.porIA) {
      await registrarFormato(compra, lectura.formato);
      // La foto queda en la carga (y sirve de ejemplo si se guarda el formato).
      if (!compra.imagen && TIPOS[archivo.type]) await guardarImagenCompra(compra, archivo, usuario);
    }
    await anotar(compraId, usuario, "Archivo importado", `${archivo.name}: ${resumenLectura(items)}`);
    revalidatePath("/admin/compras");
    return { ok: true as const, lineas: lectura.items.length, omitidos: lectura.omitidos ?? 0, porRegla: porRegla(items) };
  } catch (e) { return { ok: false as const, error: (e as Error).message }; }
}

export async function crearCargaStock(formData: FormData) {
  const usuario = await requireCargaStock();
  const { lista, activaId } = await getContextoSucursal();
  const sucursalId = activaId ?? Number(formData.get("sucursalId"));
  if (!lista.some(s => s.id === sucursalId)) return { ok: false as const, error: "Elegí una sucursal de destino activa." };
  // Se elige un proveedor registrado (o se da de alta en el momento) para que
  // apliquen sus reglas y formatos de la base de conocimiento.
  const proveedorElegido = Number(formData.get("proveedorId"));
  const nuevoNombre = String(formData.get("proveedorNuevo") ?? formData.get("proveedor") ?? "").trim().slice(0, 120);
  let prov: { id: number; nombre: string } | undefined;
  if (Number.isSafeInteger(proveedorElegido) && proveedorElegido > 0) {
    [prov] = await db.select({ id: proveedores.id, nombre: proveedores.nombre }).from(proveedores).where(and(eq(proveedores.id, proveedorElegido), eq(proveedores.activo, true))).limit(1);
    if (!prov) return { ok: false as const, error: "Ese proveedor ya no está disponible." };
  } else if (nuevoNombre) {
    const existente = await proveedorIdPorNombre(nuevoNombre);
    if (existente) prov = { id: existente, nombre: nuevoNombre };
    else [prov] = await db.insert(proveedores).values({ nombre: nuevoNombre }).returning({ id: proveedores.id, nombre: proveedores.nombre });
  } else return { ok: false as const, error: "Elegí el proveedor." };
  const formatoElegido = Number(formData.get("formatoId"));
  let formatoId: number | null = null;
  if (Number.isSafeInteger(formatoElegido) && formatoElegido > 0) {
    const [f] = await db.select({ id: proveedorFormatos.id }).from(proveedorFormatos).where(and(eq(proveedorFormatos.id, formatoElegido), eq(proveedorFormatos.proveedorId, prov.id), eq(proveedorFormatos.clase, "comprobante"))).limit(1);
    if (!f) return { ok: false as const, error: "Ese formato no es de este proveedor." };
    formatoId = f.id;
  }
  // Foto del comprobante subida al iniciar (opcional). Se valida antes de crear
  // la carga para no dejar un borrador a medias si el archivo no sirve.
  const imagen = formData.get("imagen");
  const conImagen = imagen instanceof File && imagen.size > 0;
  if (conImagen) { const invalida = errorImagen(imagen); if (invalida) return { ok: false as const, error: invalida }; }
  // Transcripción ya hecha al identificar: evita leer la misma foto dos veces.
  const detalle = conImagen ? String(formData.get("detalle") ?? "").trim().slice(0, 60_000) : "";
  let [compra] = await db.insert(compras).values({ proveedor: prov.nombre, proveedorId: prov.id, formatoId, sucursalId, estado: "falta_controlar", detalle }).returning();
  if (conImagen) {
    await guardarImagenCompra(compra, imagen, usuario);
    compra = (await getCompra(compra.id)) ?? compra;
  }
  revalidatePath("/admin/compras");
  return { ok: true as const, compra };
}

function errorImagen(archivo: FormDataEntryValue | null): string | null {
  if (!(archivo instanceof File) || archivo.size === 0) return "Elegí una foto del comprobante.";
  if (archivo.size > MAX_BYTES) return "La imagen no puede superar los 8 MB.";
  if (!TIPOS[archivo.type]) return "Formato no soportado. Usá JPG, PNG, WEBP o GIF.";
  return null;
}

/**
 * Lee la foto antes de crear la carga y propone proveedor y formato: primero
 * por CUIT exacto del emisor, después pidiéndole a la IA que elija entre los
 * formatos de comprobante guardados. No crea nada; quien carga confirma o
 * cambia la propuesta.
 */
export async function identificarComprobanteCarga(formData: FormData) {
  await requireCargaStock();
  const archivo = formData.get("imagen");
  const invalida = errorImagen(archivo);
  if (invalida || !(archivo instanceof File)) return { ok: false as const, error: invalida ?? "Elegí una foto del comprobante." };

  let texto: string;
  try {
    texto = await transcribirImagen({ base64: Buffer.from(await archivo.arrayBuffer()).toString("base64"), mediaType: TIPOS[archivo.type] });
  } catch (e) { return { ok: false as const, error: (e as Error).message }; }

  const cuits = [...new Set([...texto.matchAll(/\b(\d{2})[-\s.]?(\d{8})[-\s.]?(\d)\b/g)].map(m => m[1] + m[2] + m[3]))].slice(0, 10);
  const cuitNormalizado = sql<string>`replace(replace(replace(${proveedores.cuit}, '-', ''), ' ', ''), '.', '')`;
  const porCuit = cuits.length
    ? await db.select({ id: proveedores.id, nombre: proveedores.nombre, cuit: proveedores.cuit }).from(proveedores)
      .where(and(eq(proveedores.activo, true), inArray(cuitNormalizado, cuits))).limit(2)
    : [];

  const filas = await db.select({ formato: proveedorFormatos, proveedor: proveedores.nombre, cuit: proveedores.cuit }).from(proveedorFormatos)
    .innerJoin(proveedores, eq(proveedores.id, proveedorFormatos.proveedorId))
    .where(and(eq(proveedores.activo, true), eq(proveedorFormatos.clase, "comprobante")))
    .orderBy(sql`${proveedorFormatos.ultimoUsoEn} is null`, desc(proveedorFormatos.ultimoUsoEn)).limit(100);
  const candidatos: CandidatoFormato[] = filas.map(f => ({
    formatoId: f.formato.id, proveedorId: f.formato.proveedorId, proveedor: f.proveedor, cuit: f.cuit, nombre: f.formato.nombre,
    pistas: [f.formato.instrucciones, f.formato.notas].join(" ").replace(/\s+/g, " ").trim().slice(0, 300),
  }));

  // Si la IA falla igual sirve lo que se encontró por CUIT y la transcripción.
  let ia: Awaited<ReturnType<typeof identificarComprobante>> = { formatoId: null, proveedorId: null, emisor: "", cuit: "" };
  try { ia = await identificarComprobante(texto, candidatos); } catch { /* queda la elección manual */ }

  // El CUIT exacto manda sobre lo que proponga la IA (salvo que haya dos iguales).
  const proveedorId = porCuit.length === 1 ? porCuit[0].id : ia.proveedorId;
  let proveedor: { id: number; nombre: string; cuit: string } | null = null;
  if (proveedorId !== null) {
    proveedor = porCuit.find(p => p.id === proveedorId)
      ?? (await db.select({ id: proveedores.id, nombre: proveedores.nombre, cuit: proveedores.cuit }).from(proveedores).where(and(eq(proveedores.id, proveedorId), eq(proveedores.activo, true))).limit(1))[0]
      ?? null;
  }
  const formatoId = proveedor && candidatos.some(c => c.formatoId === ia.formatoId && c.proveedorId === proveedor.id) ? ia.formatoId : null;
  return { ok: true as const, proveedor, formatoId, emisor: ia.emisor, cuit: ia.cuit || (cuits[0] ?? ""), texto };
}

/** Buscador de proveedores al iniciar una carga (sin traer la lista entera). */
export async function buscarProveedoresCarga(q: string) {
  await requireCargaStock();
  const texto = q.trim().toLowerCase().slice(0, 60);
  return db.select({ id: proveedores.id, nombre: proveedores.nombre, cuit: proveedores.cuit }).from(proveedores)
    .where(and(eq(proveedores.activo, true), texto ? sql`lower(${proveedores.nombre}) like ${`%${texto.replace(/[%_\\]/g, "")}%`}` : undefined))
    .orderBy(asc(proveedores.nombre)).limit(20);
}

/** Formatos de comprobante del proveedor, el último usado primero. */
export async function formatosCarga(proveedorId: number) {
  await requireCargaStock();
  return db.select({ id: proveedorFormatos.id, nombre: proveedorFormatos.nombre, tipoArchivo: proveedorFormatos.tipoArchivo }).from(proveedorFormatos)
    .where(and(eq(proveedorFormatos.proveedorId, proveedorId), eq(proveedorFormatos.clase, "comprobante")))
    .orderBy(sql`${proveedorFormatos.ultimoUsoEn} is null`, desc(proveedorFormatos.ultimoUsoEn), asc(proveedorFormatos.nombre)).limit(50);
}
