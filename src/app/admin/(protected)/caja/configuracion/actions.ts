"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, ne } from "drizzle-orm";
import { db, cajas, cajaPerfiles, cajaConfigAuditoria, cajaAccesos, usuarios } from "@/db";
import { requireAcceso } from "@/lib/auth";
import { getContextoSucursal } from "@/lib/sucursal";
import { validarConfigCaja } from "@/lib/caja-config";

type Resultado = { ok: true; error: ""; id?: number } | { ok: false; error: string };
const fallo = (e: unknown, texto: string): Resultado => ({ ok: false, error: e instanceof Error ? e.message : texto });
function revalidar() {
  revalidatePath("/admin/caja/configuracion");
  revalidatePath("/admin/caja");
  revalidatePath("/admin/sucursales");
}

// Los cambios de perfil aplican desde la próxima apertura de cada caja que lo usa.
export async function guardarPerfilCaja(datos: { id?: number; nombre: string; config: unknown }): Promise<Resultado> {
  const usuario = await requireAcceso("cajas_config");
  try {
    const nombre = (datos.nombre ?? "").trim();
    if (!nombre || nombre.length > 60) throw new Error("Poné un nombre de hasta 60 caracteres.");
    const config = validarConfigCaja(datos.config);
    const json = JSON.stringify(config);
    const id = await db.transaction(async tx => {
      const [repetido] = await tx.select({ id: cajaPerfiles.id }).from(cajaPerfiles).where(and(eq(cajaPerfiles.nombre, nombre), datos.id ? ne(cajaPerfiles.id, datos.id) : undefined)).limit(1);
      if (repetido) throw new Error("Ya existe un perfil con ese nombre.");
      if (datos.id) {
        const [actual] = await tx.select().from(cajaPerfiles).where(eq(cajaPerfiles.id, datos.id));
        if (!actual) throw new Error("El perfil ya no existe.");
        await tx.update(cajaPerfiles).set({ nombre, config: json, actualizadoEn: new Date() }).where(eq(cajaPerfiles.id, actual.id));
        await tx.insert(cajaConfigAuditoria).values({ entidad: "perfil", entidadId: actual.id, usuario: usuario.usuario, anterior: JSON.stringify({ nombre: actual.nombre, config: JSON.parse(actual.config) }), nuevo: JSON.stringify({ nombre, config }) });
        return actual.id;
      }
      const [nuevo] = await tx.insert(cajaPerfiles).values({ nombre, config: json }).returning({ id: cajaPerfiles.id });
      await tx.insert(cajaConfigAuditoria).values({ entidad: "perfil", entidadId: nuevo.id, usuario: usuario.usuario, anterior: null, nuevo: JSON.stringify({ nombre, config }) });
      return nuevo.id;
    });
    revalidar();
    return { ok: true, error: "", id };
  } catch (e) { return fallo(e, "No se pudo guardar el perfil."); }
}

export async function eliminarPerfilCaja(id: number): Promise<Resultado> {
  const usuario = await requireAcceso("cajas_config");
  try {
    await db.transaction(async tx => {
      const [perfil] = await tx.select().from(cajaPerfiles).where(eq(cajaPerfiles.id, id));
      if (!perfil) throw new Error("El perfil ya no existe.");
      if (perfil.porDefecto) throw new Error("El perfil por defecto no se puede eliminar.");
      const [enUso] = await tx.select({ id: cajas.id }).from(cajas).where(eq(cajas.perfilId, id)).limit(1);
      if (enUso) throw new Error("Hay cajas usando este perfil. Asignales otro antes de eliminarlo.");
      await tx.delete(cajaPerfiles).where(eq(cajaPerfiles.id, id));
      await tx.insert(cajaConfigAuditoria).values({ entidad: "perfil", entidadId: id, usuario: usuario.usuario, anterior: JSON.stringify({ nombre: perfil.nombre, config: JSON.parse(perfil.config) }), nuevo: JSON.stringify({ eliminado: true }) });
    });
    revalidar();
    return { ok: true, error: "" };
  } catch (e) { return fallo(e, "No se pudo eliminar el perfil."); }
}

export async function asignarPerfilCaja(datos: { cajaId: number; perfilId: number }): Promise<Resultado> {
  const usuario = await requireAcceso("cajas_config");
  try {
    const permitidas = (await getContextoSucursal()).lista.map(s => s.id);
    await db.transaction(async tx => {
      const [caja] = await tx.select().from(cajas).where(eq(cajas.id, datos.cajaId));
      if (!caja || !permitidas.includes(caja.sucursalId)) throw new Error("La caja no está disponible.");
      const [perfil] = await tx.select({ id: cajaPerfiles.id }).from(cajaPerfiles).where(eq(cajaPerfiles.id, datos.perfilId));
      if (!perfil) throw new Error("El perfil ya no existe.");
      if (caja.perfilId === perfil.id) return;
      await tx.update(cajas).set({ perfilId: perfil.id }).where(eq(cajas.id, caja.id));
      await tx.insert(cajaConfigAuditoria).values({ entidad: "caja", entidadId: caja.id, usuario: usuario.usuario, anterior: JSON.stringify({ perfilId: caja.perfilId }), nuevo: JSON.stringify({ perfilId: perfil.id }) });
    });
    revalidar();
    return { ok: true, error: "" };
  } catch (e) { return fallo(e, "No se pudo asignar el perfil."); }
}

// Miembros habilitados para operar una caja. Lista vacía: todos los miembros de la sucursal con permiso de Caja.
export async function asignarAccesoCaja(datos: { cajaId: number; usuarioIds: number[] }): Promise<Resultado> {
  const usuario = await requireAcceso("cajas_config");
  try {
    const ids = [...new Set(datos.usuarioIds ?? [])];
    if (ids.some(id => !Number.isSafeInteger(id) || id <= 0) || ids.length > 200) throw new Error("Revisá los miembros elegidos.");
    const permitidas = (await getContextoSucursal()).lista.map(s => s.id);
    await db.transaction(async tx => {
      const [caja] = await tx.select().from(cajas).where(eq(cajas.id, datos.cajaId));
      if (!caja || !permitidas.includes(caja.sucursalId)) throw new Error("La caja no está disponible.");
      if (ids.length) {
        const validos = await tx.select({ id: usuarios.id }).from(usuarios).where(and(inArray(usuarios.id, ids), eq(usuarios.rol, "miembro"), eq(usuarios.activo, true), eq(usuarios.sucursalId, caja.sucursalId)));
        if (validos.length !== ids.length) throw new Error("Solo podés habilitar miembros activos de la sucursal de esta caja.");
      }
      const anteriores = (await tx.select({ usuarioId: cajaAccesos.usuarioId }).from(cajaAccesos).where(eq(cajaAccesos.cajaId, caja.id))).map(a => a.usuarioId).sort((a, b) => a - b);
      const nuevos = [...ids].sort((a, b) => a - b);
      if (anteriores.join(",") === nuevos.join(",")) return;
      await tx.delete(cajaAccesos).where(eq(cajaAccesos.cajaId, caja.id));
      if (nuevos.length) await tx.insert(cajaAccesos).values(nuevos.map(usuarioId => ({ cajaId: caja.id, usuarioId })));
      await tx.insert(cajaConfigAuditoria).values({ entidad: "caja_accesos", entidadId: caja.id, usuario: usuario.usuario, anterior: JSON.stringify({ usuarioIds: anteriores }), nuevo: JSON.stringify({ usuarioIds: nuevos }) });
    });
    revalidar();
    return { ok: true, error: "" };
  } catch (e) { return fallo(e, "No se pudo guardar el acceso a la caja."); }
}
