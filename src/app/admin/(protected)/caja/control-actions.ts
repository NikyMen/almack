"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { getContextoSucursal } from "@/lib/sucursal";
import { confirmarRendicion, marcarAlertaVista, rectificarApertura, rectificarCierre } from "@/lib/caja";

type Resultado = { ok: true; error: "" } | { ok: false; error: string };
const error = (e: unknown, texto: string): Resultado => ({ ok: false, error: e instanceof Error ? e.message : texto });
async function sucursalesPermitidas() {
  return (await getContextoSucursal()).lista.map(s => s.id);
}
function revalidar() {
  for (const ruta of ["/admin", "/admin/caja", "/admin/caja/historial", "/admin/caja/control"]) revalidatePath(ruta);
}

export async function rectificarConteoCaja(datos: { sucursalId: number; turnoId: number; tipo: "apertura" | "cierre"; monto: number; motivo: string }): Promise<Resultado> {
  const admin = await requireAdmin();
  try {
    if (!Number.isSafeInteger(datos.turnoId) || datos.turnoId <= 0) throw new Error("Turno inválido.");
    if (!(await sucursalesPermitidas()).includes(datos.sucursalId)) throw new Error("La sucursal ya no está disponible.");
    if (datos.tipo === "apertura") await rectificarApertura(datos.sucursalId, datos.turnoId, admin.usuario, datos.monto, datos.motivo ?? "");
    else if (datos.tipo === "cierre") await rectificarCierre(datos.sucursalId, datos.turnoId, admin.usuario, datos.monto, datos.motivo ?? "");
    else throw new Error("Rectificación inválida.");
    revalidar();
    return { ok: true, error: "" };
  } catch (e) { return error(e, "No se pudo rectificar el conteo."); }
}

export async function marcarAlertaCajaVista(alertaId: number): Promise<Resultado> {
  const admin = await requireAdmin();
  try {
    await marcarAlertaVista(alertaId, admin.usuario, await sucursalesPermitidas());
    revalidar();
    return { ok: true, error: "" };
  } catch (e) { return error(e, "No se pudo marcar la alerta."); }
}

export async function confirmarRendicionCaja(datos: { rendicionId: number; destino: string; recibidoPor: string }): Promise<Resultado> {
  const admin = await requireAdmin();
  try {
    await confirmarRendicion(datos.rendicionId, admin.usuario, datos.destino ?? "", datos.recibidoPor ?? "", await sucursalesPermitidas());
    revalidar();
    return { ok: true, error: "" };
  } catch (e) { return error(e, "No se pudo confirmar la rendición."); }
}
