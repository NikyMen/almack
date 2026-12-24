import { NextResponse } from "next/server";
import { getUsuarioActual } from "@/lib/auth";
import { tieneAcceso } from "@/lib/permisos";
import { sucursalOperativaId } from "@/lib/sucursal";
import { cajaAbierta } from "@/lib/caja";
import { cambiosCaja, operaTurno } from "@/lib/caja-sync";

export const dynamic = "force-dynamic";

// Catálogo de una caja abierta. `desde` es la versión que ya tiene el navegador.
export async function GET(req: Request) {
  const usuario = await getUsuarioActual();
  if (!usuario || !tieneAcceso(usuario, "caja")) return NextResponse.json({ error: "No autorizado." }, { status: 403 });
  const params = new URL(req.url).searchParams;
  const cajaId = Number(params.get("caja"));
  const desde = params.has("desde") ? Number(params.get("desde")) : null;
  if (!Number.isSafeInteger(cajaId) || cajaId <= 0 || (desde !== null && (!Number.isSafeInteger(desde) || desde < 0))) return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  const sucursalId = await sucursalOperativaId();
  const turno = sucursalId ? await cajaAbierta(sucursalId, undefined, cajaId) : null;
  if (!turno) return NextResponse.json({ error: "La caja está cerrada. Actualizá la pantalla." }, { status: 409 });
  if (!operaTurno(turno, usuario)) return NextResponse.json({ error: "La caja está asignada a otro responsable." }, { status: 403 });
  return NextResponse.json(await cambiosCaja(turno, desde, usuario.rol === "admin"), { headers: { "Cache-Control": "no-store" } });
}
