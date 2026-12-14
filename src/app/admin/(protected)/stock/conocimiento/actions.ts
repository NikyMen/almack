"use server";

import path from "node:path";
import { randomBytes } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, compras, productos, proveedores, proveedorFormatos, stockConocimiento } from "@/db";
import { requireAcceso } from "@/lib/auth";
import { buscarProductos } from "@/lib/matching";
import { claveRenglon, validarFactor } from "@/lib/conocimiento-stock";

// La base de conocimiento la edita quien tiene acceso a Compras. Quien solo
// carga stock la alimenta al confirmar cargas (ver src/lib/conocimiento-stock.ts).
const RUTA = "/admin/stock/conocimiento";
const DIR_FORMATOS = path.join(process.cwd(), "uploads", "formatos");
const URL_FORMATOS = "/api/uploads/formatos";
const EXTENSIONES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif" };
const error = (mensaje: string) => ({ ok: false as const, error: mensaje });
const texto = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

export async function buscarProductosRegla(q: string) {
  await requireAcceso("compras");
  return buscarProductos(q, 10);
}

export async function guardarRegla(datos: { id?: number; proveedorId: number; codigo: string; descripcion: string; productoId: number; factor: number; unidadMedida: string }) {
  const usuario = await requireAcceso("compras");
  const codigo = texto(datos.codigo, 60);
  const descripcion = texto(datos.descripcion, 200);
  const clave = claveRenglon(codigo, descripcion);
  if (!clave || !descripcion) return error("Escribí cómo figura el producto en el comprobante.");
  const unidadMedida = datos.unidadMedida === "kg" ? "kg" : "unidad";
  const invalido = validarFactor(Number(datos.factor), unidadMedida);
  if (invalido) return error(invalido);
  const [prov] = await db.select({ id: proveedores.id }).from(proveedores).where(eq(proveedores.id, datos.proveedorId)).limit(1);
  if (!prov) return error("Elegí un proveedor.");
  const [producto] = await db.select({ id: productos.id }).from(productos).where(and(eq(productos.id, datos.productoId), eq(productos.activo, true))).limit(1);
  if (!producto) return error("Elegí un producto activo del stock.");
  const [otra] = await db.select({ id: stockConocimiento.id }).from(stockConocimiento).where(and(eq(stockConocimiento.proveedorId, prov.id), eq(stockConocimiento.clave, clave))).limit(1);
  if (otra && otra.id !== datos.id) return error("Ya hay una regla para ese renglón de este proveedor. Editá esa.");
  const ahora = new Date();
  const valores = { proveedorId: prov.id, clave, codigoOrigen: codigo, descripcionOrigen: descripcion, productoId: producto.id, factor: Number(datos.factor), unidadMedida, actualizadoPor: usuario.nombre, actualizadoEn: ahora };
  if (datos.id) {
    const r = await db.update(stockConocimiento).set(valores).where(eq(stockConocimiento.id, datos.id));
    if (!r.rowsAffected) return error("La regla ya no existe.");
  } else await db.insert(stockConocimiento).values({ ...valores, origen: "manual", creadoPor: usuario.nombre, creadoEn: ahora });
  revalidatePath(RUTA);
  return { ok: true as const };
}

export async function activarRegla(id: number, activa: boolean) {
  const usuario = await requireAcceso("compras");
  await db.update(stockConocimiento).set({ activa, actualizadoPor: usuario.nombre, actualizadoEn: new Date() }).where(eq(stockConocimiento.id, id));
  revalidatePath(RUTA);
  return { ok: true as const };
}

export async function borrarRegla(id: number) {
  await requireAcceso("compras");
  await db.delete(stockConocimiento).where(eq(stockConocimiento.id, id));
  revalidatePath(RUTA);
  return { ok: true as const };
}

async function borrarEjemplo(ruta: string) {
  const nombre = path.basename(ruta);
  if (!ruta.startsWith(`${URL_FORMATOS}/`) || !nombre || nombre.includes("..")) return;
  await unlink(path.join(DIR_FORMATOS, nombre)).catch(() => undefined);
}

/** Alta o edición de un formato de comprobante, con foto de ejemplo opcional. */
export async function guardarFormatoComprobante(fd: FormData) {
  await requireAcceso("compras");
  const id = Number(fd.get("id")) || undefined;
  const proveedorId = Number(fd.get("proveedorId"));
  const nombre = texto(fd.get("nombre"), 120);
  if (!nombre) return error("Poné un nombre para el formato.");
  const [prov] = await db.select({ id: proveedores.id }).from(proveedores).where(eq(proveedores.id, proveedorId)).limit(1);
  if (!prov) return error("Elegí un proveedor.");
  const [anterior] = id ? await db.select().from(proveedorFormatos).where(and(eq(proveedorFormatos.id, id), eq(proveedorFormatos.clase, "comprobante"))).limit(1) : [];
  if (id && !anterior) return error("El formato ya no existe.");
  let ejemplo = anterior?.ejemplo ?? "";
  const foto = fd.get("ejemplo");
  if (foto instanceof File && foto.size > 0) {
    const ext = EXTENSIONES[foto.type];
    if (!ext) return error("La foto de ejemplo tiene que ser JPG, PNG, WEBP o GIF.");
    if (foto.size > 8 * 1024 * 1024) return error("La foto de ejemplo no puede superar los 8 MB.");
    await mkdir(DIR_FORMATOS, { recursive: true });
    const archivo = `${prov.id}-${randomBytes(6).toString("hex")}.${ext}`;
    await writeFile(path.join(DIR_FORMATOS, archivo), Buffer.from(await foto.arrayBuffer()));
    if (ejemplo) await borrarEjemplo(ejemplo);
    ejemplo = `${URL_FORMATOS}/${archivo}`;
  } else if (fd.get("quitarEjemplo") === "1" && ejemplo) {
    await borrarEjemplo(ejemplo);
    ejemplo = "";
  }
  const valores = {
    proveedorId: prov.id, nombre, clase: "comprobante", tipoArchivo: anterior?.tipoArchivo ?? "imagen",
    instrucciones: texto(fd.get("instrucciones"), 2000), notas: texto(fd.get("notas"), 2000), ejemplo,
    codigoProveedor: fd.get("codigoProveedor") === "1", actualizadoEn: new Date(),
  };
  if (anterior) await db.update(proveedorFormatos).set(valores).where(eq(proveedorFormatos.id, anterior.id));
  else await db.insert(proveedorFormatos).values({ ...valores, origen: "manual" });
  revalidatePath(RUTA);
  return { ok: true as const };
}

export async function borrarFormatoComprobante(id: number) {
  await requireAcceso("compras");
  const [formato] = await db.select().from(proveedorFormatos).where(and(eq(proveedorFormatos.id, id), eq(proveedorFormatos.clase, "comprobante"))).limit(1);
  if (!formato) return { ok: true as const };
  await db.transaction(async tx => {
    // Las cargas viejas que lo usaron quedan sin formato; su historia no cambia.
    await tx.update(compras).set({ formatoId: null }).where(eq(compras.formatoId, id));
    await tx.delete(proveedorFormatos).where(eq(proveedorFormatos.id, id));
  });
  if (formato.ejemplo) await borrarEjemplo(formato.ejemplo);
  revalidatePath(RUTA);
  return { ok: true as const };
}
