"use server";
import { requireAcceso } from "@/lib/auth";
import { sucursalOperativaId } from "@/lib/sucursal";
import { abrirCaja, cerrarCaja } from "@/lib/caja";
import { revalidatePath } from "next/cache";
export async function operarCaja(datos: { operacion: "abrir" | "cerrar"; monto: number; cajaId?: number; turnoId?: number }) {
  const usuario = await requireAcceso("caja");
  const sucursal = await sucursalOperativaId();
  if (!sucursal) return { ok: false, error: "Creá una sucursal antes de abrir la caja." };
  const esAdmin = usuario.rol === "admin";
  try {
    const contado = typeof datos.monto === "number" ? datos.monto : NaN;
    // Administración opera cualquier caja; los miembros, las que tienen habilitadas.
    if (datos.operacion === "abrir") await abrirCaja(sucursal, usuario.nombre, contado, { usuario: usuario.usuario, usuarioId: esAdmin ? undefined : usuario.id, cajaId: datos.cajaId });
    else if (datos.operacion === "cerrar") await cerrarCaja(sucursal, datos.turnoId ?? 0, usuario.nombre, contado, usuario.usuario, esAdmin);
    else throw new Error("Operación inválida.");
    revalidatePath("/admin/caja");
    revalidatePath("/admin");
    return { ok: true, error: "" };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "No se pudo guardar la operación." }; }
}
