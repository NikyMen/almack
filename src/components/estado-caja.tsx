"use client";
import { useState } from "react";
import { ChevronDown, Lock, Receipt, TrendingUp, Wallet, X, type LucideIcon } from "lucide-react";
import type { EstadoCaja as Estado } from "@/lib/caja";
import { useDatosCaja } from "@/store/caja";
import { money, moneyPreciso } from "@/lib/format";
import { ETIQUETA_MEDIO, type MedioPago } from "@/lib/medios-pago";

const hora = (d: Date | null) => d ? new Intl.DateTimeFormat("es-AR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Argentina/Buenos_Aires" }).format(d) : "—";
// Los centavos se muestran solo cuando los hay, para que el panel no crezca de más.
const importe = (n: number) => Number.isInteger(n) ? money(n) : moneyPreciso(n);
const etiqueta = (medio: string) => ETIQUETA_MEDIO[medio as MedioPago] ?? medio;
const COLOR_MEDIO: Record<string, string> = { efectivo: "bg-emerald-500", qr: "bg-sky-500", tarjeta: "bg-violet-500" };
const colorMedio = (medio: string) => COLOR_MEDIO[medio] ?? "bg-slate-400";

// Se ubica sobre la franja superior de Caja (el contenedor `relative` de la página),
// sin fondo bloqueante: se puede seguir vendiendo con el panel abierto.
// Sobresale 2px y usa el mismo radio que los botones de caja para taparlos sin que asomen las esquinas.
// Las animaciones (globals.css) se repiten solo cuando cambia el dato, por las `key`.
export function EstadoCaja({ turnoId, inicial }: { turnoId: number; inicial: Estado }) {
  // La caja lo mantiene al día con cada venta; `inicial` es el del primer render.
  const estado = useDatosCaja(s => s.datos?.turnoId === turnoId ? s.datos.estado : null) ?? inicial;
  const [abierto, setAbierto] = useState(false);
  const ingreso = Math.round((estado.fondoActual - estado.fondoInicial) * 100) / 100;
  return <>
    <button type="button" onClick={() => setAbierto(a => !a)} aria-expanded={abierto} aria-controls="estado-caja" className="ml-auto inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Estado caja <ChevronDown className="h-4 w-4" /></button>
    {abierto && <section id="estado-caja" aria-label="Estado de caja" className="caja-panel absolute -right-0.5 -top-0.5 z-20 grid w-[calc(100%+4px)] grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg lg:flex lg:w-auto lg:max-w-[calc(100%+4px)]">
      <Tarjeta orden={0} icono={TrendingUp} titulo="Ventas" extra={estado.cantidad} tono="border-orange-200 bg-orange-50" tonoIcono="bg-lime text-white">
        <Monto valor={estado.vendido} />
        <div className="flex h-1 gap-px overflow-hidden rounded-full bg-orange-100" aria-hidden="true">
          <div key={estado.vendido} className="caja-barra flex w-full gap-px">{estado.vendido > 0 && estado.medios.map(m => <span key={m.medio} className={colorMedio(m.medio)} style={{ width: `${m.total / estado.vendido * 100}%` }} />)}</div>
        </div>
        <div className="mt-0.5 flex flex-col text-[11px] leading-3.5 text-slate-600 lg:flex-row lg:gap-2">
          {estado.medios.length ? estado.medios.map(m => <span key={m.medio} className="flex items-center gap-1 whitespace-nowrap"><i className={`h-1.5 w-1.5 shrink-0 rounded-full ${colorMedio(m.medio)}`} />{etiqueta(m.medio)} {money(m.total)}</span>) : "Sin ventas todavía"}
        </div>
      </Tarjeta>
      <Tarjeta orden={1} icono={Lock} titulo="Fondo inicial" tono="border-sky-200 bg-sky-50" tonoIcono="bg-sky-600 text-white caja-candado">
        <Monto valor={estado.fondoInicial} />
        <p className="mt-1 text-[11px] leading-3.5 text-slate-600">Abrió {hora(estado.abiertoEn)}</p>
      </Tarjeta>
      <Tarjeta orden={2} icono={Wallet} titulo="Fondo actual" tono="border-emerald-200 bg-emerald-50" tonoIcono="bg-emerald-700 text-white">
        <Monto valor={estado.fondoActual} />
        <p className="mt-1 whitespace-nowrap text-[11px] font-medium leading-3.5 text-emerald-800">{ingreso === 0 ? "Efectivo en caja" : `${ingreso > 0 ? "+" : "−"}${importe(Math.abs(ingreso))} efectivo`}</p>
      </Tarjeta>
      <Tarjeta orden={3} icono={Receipt} titulo="Últimas 3 ventas" tono="border-violet-200 bg-violet-50" tonoIcono="bg-violet-600 text-white">
        {estado.ultimas.length ? <ul className="text-xs leading-3.5 text-navy">{estado.ultimas.map((v, i) => <li key={v.id} className="caja-fila flex items-center gap-1.5 whitespace-nowrap">
          <i className={`h-1.5 w-1.5 shrink-0 rounded-full ${i === 0 ? "caja-pulso bg-violet-600" : "bg-violet-200"}`} />
          <span className="text-slate-600">{hora(v.fecha)}</span>
          <span className={`ml-auto pl-2 tabular-nums ${i === 0 ? "font-bold" : "font-medium"}`}>{importe(v.total)}</span>
        </li>)}</ul> : <p className="text-[11px] text-slate-600">Sin ventas todavía</p>}
      </Tarjeta>
      <button type="button" onClick={() => setAbierto(false)} aria-label="Cerrar estado de caja" className="absolute left-1/2 top-full -mt-px flex h-4 w-14 -translate-x-1/2 items-center justify-center rounded-b-lg border border-t-0 border-slate-200 bg-white text-slate-600 shadow-md transition-colors after:absolute after:inset-x-0 after:-top-2.5 after:bottom-0 hover:bg-slate-100 hover:text-navy lg:h-5"><X className="h-3.5 w-3.5" strokeWidth={2.5} /></button>
    </section>}
  </>;
}

function Tarjeta({ orden, icono: Icono, titulo, extra, tono, tonoIcono, children }: { orden: number; icono: LucideIcon; titulo: string; extra?: number; tono: string; tonoIcono: string; children: React.ReactNode }) {
  return <div className={`caja-tarjeta min-w-0 rounded-md border px-2.5 py-1 ${tono}`} style={{ animationDelay: `${orden * 60}ms` }}>
    <p className="mb-0.5 flex items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold leading-4 text-slate-700">
      <span className={`grid h-4 w-4 shrink-0 place-items-center rounded ${tonoIcono}`}><Icono className="h-2.5 w-2.5" strokeWidth={2.75} /></span>
      {titulo}
      {extra !== undefined && <span key={extra} className="caja-salto ml-auto rounded-full bg-white px-1.5 text-[10px] font-bold tabular-nums text-navy">{extra}</span>}
    </p>
    {children}
  </div>;
}

function Monto({ valor }: { valor: number }) {
  return <p key={valor} className="caja-salto origin-left whitespace-nowrap text-base font-bold leading-5 tabular-nums text-navy">{importe(valor)}</p>;
}
