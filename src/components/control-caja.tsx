"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { BellRing, Check, HandCoins } from "lucide-react";
import { confirmarRendicionCaja, marcarAlertaCajaVista } from "@/app/admin/(protected)/caja/control-actions";
import { money } from "@/lib/format";

export type AlertaCaja = { id: number; tipo: string; detalle: string; creadaEn: string | null; vistaPor: string | null; vistaEn: string | null; turnoId: number; sucursal: string; caja: number };
export type RendicionCaja = { id: number; monto: number; estado: string; creadaEn: string | null; turnoOrigenId: number; turnoAperturaId: number; sucursal: string; caja: number; destino: string | null; recibidoPor: string | null; confirmadoPor: string | null; confirmadoEn: string | null };

const TIPOS: Record<string, string> = {
  diferencia_apertura: "Diferencia en la apertura",
  diferencia_cierre: "Diferencia en el cierre",
  caja_sin_cerrar: "Caja abierta fuera de horario",
  cierre_automatico: "Cierre automático",
};
export const fechaCaja = (iso: string | null) => iso ? new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date(iso)) : "—";

export function ListaAlertas({ alertas }: { alertas: AlertaCaja[] }) {
  const [error, setError] = useState("");
  const [ocupado, iniciar] = useTransition();
  const router = useRouter();
  if (!alertas.length) return <p className="rounded-xl border border-dashed border-slate-300 px-4 py-5 text-sm text-slate-500">No hay alertas para mostrar.</p>;
  return <div className="space-y-2">
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {alertas.map(a => <article key={a.id} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 p-3 text-sm">
      <div className="min-w-0">
        <p className="font-semibold text-navy">{TIPOS[a.tipo] ?? a.tipo} · {a.sucursal} · Caja {a.caja}</p>
        <p className="text-slate-700">{a.detalle}</p>
        <p className="text-xs text-slate-500">{fechaCaja(a.creadaEn)} · <Link className="underline" href={`/admin/caja/historial?turno=${a.turnoId}`}>Turno #{a.turnoId}</Link>{a.vistaEn ? ` · Vista por ${a.vistaPor} el ${fechaCaja(a.vistaEn)}` : ""}</p>
      </div>
      {!a.vistaEn && <button type="button" disabled={ocupado} className="btn-ghost inline-flex shrink-0 items-center gap-1.5 border border-slate-200" onClick={() => { setError(""); iniciar(async () => { const r = await marcarAlertaCajaVista(a.id); if (!r.ok) setError(r.error); else router.refresh(); }); }}><Check className="h-4 w-4" /> Marcar vista</button>}
    </article>)}
  </div>;
}

export function ListaRendiciones({ rendiciones }: { rendiciones: RendicionCaja[] }) {
  const [abierta, setAbierta] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [ocupado, iniciar] = useTransition();
  const router = useRouter();
  if (!rendiciones.length) return <p className="rounded-xl border border-dashed border-slate-300 px-4 py-5 text-sm text-slate-500">No hay efectivo pendiente de rendir.</p>;
  return <div className="space-y-2">
    {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
    {rendiciones.map(r => <article key={r.id} className="rounded-xl border border-slate-200 p-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold text-navy">{r.monto > 0 ? `${money(r.monto)} a rendir` : `${money(-r.monto)} faltantes para el fondo fijo`} · {r.sucursal} · Caja {r.caja}</p>
          <p className="text-xs text-slate-500">{fechaCaja(r.creadaEn)} · Cierre <Link className="underline" href={`/admin/caja/historial?turno=${r.turnoOrigenId}`}>#{r.turnoOrigenId}</Link> → apertura #{r.turnoAperturaId}</p>
          {r.estado === "rendida" && <p className="text-slate-700">{r.monto > 0 ? "Destino" : "Repuesto desde"}: {r.destino} · Recibió: {r.recibidoPor} · Confirmó {r.confirmadoPor} el {fechaCaja(r.confirmadoEn)}</p>}
        </div>
        {r.estado === "pendiente" && <button type="button" className="btn-ghost inline-flex shrink-0 items-center gap-1.5 border border-slate-200" aria-expanded={abierta === r.id} onClick={() => setAbierta(abierta === r.id ? null : r.id)}><HandCoins className="h-4 w-4" /> Confirmar destino</button>}
      </div>
      {abierta === r.id && <form className="mt-3 grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" action={fd => { setError(""); iniciar(async () => { const res = await confirmarRendicionCaja({ rendicionId: r.id, destino: String(fd.get("destino") ?? ""), recibidoPor: String(fd.get("recibido") ?? "") }); if (!res.ok) setError(res.error); else { setAbierta(null); router.refresh(); } }); }}>
        <label className="label">{r.monto > 0 ? "Dónde quedó (caja fuerte, banco…)" : "De dónde se repuso"}<input name="destino" required maxLength={200} className="input mt-1" /></label>
        <label className="label">{r.monto > 0 ? "Quién lo recibió" : "Quién lo entregó"}<input name="recibido" required maxLength={100} className="input mt-1" /></label>
        <button disabled={ocupado} className="btn-primary">Confirmar</button>
      </form>}
    </article>)}
  </div>;
}

export function ResumenControlCaja({ alertas, totalAlertas, rendiciones, totalRendiciones }: { alertas: AlertaCaja[]; totalAlertas: number; rendiciones: RendicionCaja[]; totalRendiciones: number }) {
  return <section id="control-caja" className="card mb-6 overflow-hidden scroll-mt-6" aria-labelledby="titulo-control-caja">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-navy px-5 py-4 text-white">
      <div className="flex items-center gap-3"><span className="rounded-xl bg-white/10 p-2"><BellRing className="h-5 w-5 text-lime" /></span><div><h2 id="titulo-control-caja" className="font-semibold">Control de caja</h2><p className="text-sm text-slate-300">Diferencias fuera de tolerancia, cajas sin cerrar y efectivo a rendir</p></div></div>
      <Link href="/admin/caja/control" className="rounded-full bg-white/10 px-3 py-1 text-sm font-semibold hover:bg-white/20">{totalAlertas} alerta{totalAlertas === 1 ? "" : "s"} · {totalRendiciones} a rendir</Link>
    </div>
    <div className="grid gap-5 p-5 lg:grid-cols-2">
      <div className="space-y-2"><h3 className="text-sm font-semibold text-navy">Alertas sin ver</h3><ListaAlertas alertas={alertas} />{totalAlertas > alertas.length && <Link href="/admin/caja/control" className="text-sm underline">Ver todas</Link>}</div>
      <div className="space-y-2"><h3 className="text-sm font-semibold text-navy">Efectivo pendiente de rendir</h3><ListaRendiciones rendiciones={rendiciones} />{totalRendiciones > rendiciones.length && <Link href="/admin/caja/control?vista=rendiciones" className="text-sm underline">Ver todo</Link>}</div>
    </div>
  </section>;
}
