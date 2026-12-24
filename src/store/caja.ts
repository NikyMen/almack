"use client";
import { create } from "zustand";
import { aplicarCambios, type CambiosCaja, type DatosCaja } from "@/lib/caja-catalogo";

// Vive fuera de la pantalla: al volver a la caja se piden solo los cambios.
export const useDatosCaja = create<{ datos: DatosCaja | null; aplicar: (c: CambiosCaja) => void }>(set => ({
  datos: null,
  aplicar: c => set(s => ({ datos: aplicarCambios(s.datos, c) })),
}));

const fecha = (v: Date | string | null) => v ? new Date(v) : null;

export async function sincronizarCaja(cajaId: number, turnoId: number, cancelar: AbortSignal) {
  const { datos, aplicar } = useDatosCaja.getState();
  const desde = datos?.turnoId === turnoId ? `&desde=${datos.version}` : "";
  const r = await fetch(`/api/caja/catalogo?caja=${cajaId}${desde}`, { cache: "no-store", signal: AbortSignal.any([cancelar, AbortSignal.timeout(20_000)]) });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "No se pudo cargar el catálogo.");
  const c = await r.json() as CambiosCaja;
  // JSON trae las fechas como texto.
  if (c.estado) c.estado = { ...c.estado, abiertoEn: fecha(c.estado.abiertoEn), ultimas: c.estado.ultimas.map(v => ({ ...v, fecha: fecha(v.fecha) })) };
  cancelar.throwIfAborted();
  aplicar(c);
}
