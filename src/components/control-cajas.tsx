import Link from "next/link";
import { ArrowRight, History, Lock, TrendingUp, Wallet, type LucideIcon } from "lucide-react";
import type { PeriodoCaja, SesionCaja } from "@/lib/control-cajas";
import { diaLocal } from "@/lib/control-cajas";
import { money, moneyPreciso } from "@/lib/format";
import { ETIQUETA_MEDIO, type MedioPago } from "@/lib/medios-pago";

// Piezas de Ventas → Cajas. Se arman en el servidor: no suman código al navegador.
const ZONA = "America/Argentina/Buenos_Aires";
const HORA = { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: ZONA } as const;
const formatoFechaHora = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", year: "2-digit", ...HORA });
const formatoHora = new Intl.DateTimeFormat("es-AR", HORA);
const formatoDia = new Intl.DateTimeFormat("es-AR", { day: "2-digit", month: "2-digit", timeZone: ZONA });
const fechaHora = (d: Date | null) => d ? formatoFechaHora.format(d) : "—";
const hora = (d: Date) => formatoHora.format(d);
const diaMes = (d: Date) => formatoDia.format(d);
const importe = (n: number) => Number.isInteger(n) ? money(n) : moneyPreciso(n);
const conSigno = (n: number) => `${n > 0 ? "+" : "−"}${importe(Math.abs(n))}`;
const etiqueta = (medio: string) => ETIQUETA_MEDIO[medio as MedioPago] ?? medio;
const COLOR: Record<string, string> = { efectivo: "bg-emerald-500", qr: "bg-sky-500", tarjeta: "bg-violet-500" };

const diasAbierta = (s: SesionCaja) => s.abierta && s.abiertoEn ? Math.round((Date.parse(diaLocal(new Date())) - Date.parse(diaLocal(s.abiertoEn))) / 86_400_000) : 0;

function Dato({ icono: Icono, titulo, valor, tono, tonoIcono, children }: { icono: LucideIcon; titulo: string; valor: string; tono: string; tonoIcono: string; children?: React.ReactNode }) {
  return <div className={`min-w-0 rounded-lg border px-3 py-2 ${tono}`}>
    <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-700"><span className={`grid h-5 w-5 shrink-0 place-items-center rounded ${tonoIcono}`}><Icono className="h-3 w-3" strokeWidth={2.75} aria-hidden="true" /></span>{titulo}</p>
    <p className="mt-1 break-words text-lg font-bold leading-6 tabular-nums text-navy">{valor}</p>
    <div className="mt-0.5 space-y-0.5 text-xs text-slate-600">{children}</div>
  </div>;
}

function Medios({ medios }: { medios: { medio: string; total: number }[] }) {
  return <div className="flex flex-wrap gap-x-3 gap-y-0.5">{medios.map(m => <span key={m.medio} className="flex items-center gap-1 whitespace-nowrap"><i className={`h-1.5 w-1.5 rounded-full ${COLOR[m.medio] ?? "bg-slate-400"}`} />{etiqueta(m.medio)} {importe(m.total)}</span>)}</div>;
}

function Diferencia({ valor }: { valor: number | null }) {
  if (valor === null) return null;
  if (valor === 0) return <p className="font-semibold text-emerald-800">Coincide con lo esperado</p>;
  return <p className={`font-semibold ${valor < 0 ? "text-rose-700" : "text-amber-800"}`}>{valor < 0 ? "Faltó" : "Sobró"} {importe(Math.abs(valor))}</p>;
}

export function TarjetaSesion({ sesion: s, titulo, enlace, conNumero }: { sesion: SesionCaja; titulo: string; enlace?: string; conNumero?: boolean }) {
  const dias = diasAbierta(s);
  return <article className="card p-3 sm:p-4">
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <h3 className="font-semibold text-navy">{titulo}</h3>
      <span className={`badge ${s.abierta ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{s.abierta ? "Abierta" : "Cerrada"}</span>
      {dias > 0 && <span className="badge bg-amber-50 text-amber-800">Abierta desde hace {dias} {dias === 1 ? "día" : "días"}</span>}
      {conNumero && <span className="text-xs text-slate-500">Sesión #{s.id}</span>}
      {enlace && <Link href={enlace} className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-navy underline">Ver sus sesiones <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" /></Link>}
    </div>
    <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2 xl:grid-cols-4">
      <Dato icono={History} titulo="Antes de abrir" valor={!s.antes ? "—" : s.antes.contado === null ? "Sin conteo" : importe(s.antes.contado)} tono="border-slate-200 bg-slate-50" tonoIcono="bg-slate-500 text-white">
        {s.antes ? <><p>Cierre anterior · {fechaHora(s.antes.en)}</p>{s.antes.por && <p>{s.antes.por}</p>}</> : <p>Primera sesión de la caja</p>}
      </Dato>
      <Dato icono={Lock} titulo="Apertura" valor={importe(s.inicial)} tono="border-sky-200 bg-sky-50" tonoIcono="bg-sky-600 text-white">
        <p>{fechaHora(s.abiertoEn)} · {s.responsable}</p>
        {s.cambioAlAbrir !== null && s.cambioAlAbrir !== 0 && <p className="font-semibold text-amber-800">{conSigno(s.cambioAlAbrir)} que en el cierre anterior</p>}
      </Dato>
      <Dato icono={TrendingUp} titulo={`Ventas · ${s.cantidad}`} valor={importe(s.vendido)} tono="border-orange-200 bg-orange-50" tonoIcono="bg-orange-600 text-white">
        {s.medios.length ? <Medios medios={s.medios} /> : <p>Sin ventas</p>}
        {s.devueltas > 0 && <p>{s.devueltas} {s.devueltas === 1 ? "venta devuelta" : "ventas devueltas"}</p>}
      </Dato>
      <Dato icono={Wallet} titulo={s.abierta ? "Efectivo ahora" : "Cierre"} valor={s.abierta ? importe(s.esperado ?? 0) : s.contado === null ? "Sin conteo" : importe(s.contado)} tono="border-emerald-200 bg-emerald-50" tonoIcono="bg-emerald-700 text-white">
        {s.abierta ? <p>Lo que debería haber en la caja</p> : <><p>{fechaHora(s.cerradoEn)}{s.cerradoPor ? ` · ${s.cerradoPor}` : ""}</p>{s.esperado !== null && <p>Esperado: {importe(s.esperado)}</p>}<Diferencia valor={s.diferencia} /></>}
        {(s.ingresos > 0 || s.retiros > 0) && <p>{[s.ingresos > 0 && `Ingresos ${importe(s.ingresos)}`, s.retiros > 0 && `Retiros ${importe(s.retiros)}`].filter(Boolean).join(" · ")}</p>}
      </Dato>
    </div>
  </article>;
}

export function TarjetaPeriodo({ titulo, enlace, textoEnlace, cajas, nombre, conDia }: { titulo: string; enlace: string; textoEnlace: string; cajas: PeriodoCaja[]; nombre: (cajaId: number) => string; conDia: boolean }) {
  const suma = (f: (c: PeriodoCaja) => number) => Math.round(cajas.reduce((a, c) => a + f(c), 0) * 100) / 100;
  const cuando = (d: Date) => conDia ? `${diaMes(d)} ${hora(d)}` : hora(d);
  return <article className="card overflow-hidden">
    <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-200 bg-slate-50 px-4 py-3">
      <h3 className="font-semibold text-navy first-letter:uppercase">{titulo}</h3>
      <p className="text-sm text-slate-600"><strong className="tabular-nums text-navy">{importe(suma(c => c.vendido))}</strong> en {suma(c => c.cantidad)} ventas</p>
      <Link href={enlace} className="ml-auto text-sm font-medium text-navy underline">{textoEnlace}</Link>
    </header>
    <ul className="divide-y divide-slate-100">{cajas.map(c => <li key={c.cajaId} className="grid gap-x-4 gap-y-2 px-4 py-3 text-sm sm:grid-cols-2 xl:grid-cols-[1.1fr_1.2fr_1.6fr_1.2fr]">
      <div className="font-medium text-navy">{nombre(c.cajaId)}<p className="text-xs font-normal text-slate-500">{c.aperturas} {c.aperturas === 1 ? "apertura" : "aperturas"} · {c.cierres} {c.cierres === 1 ? "cierre" : "cierres"}</p></div>
      <div><p className="text-xs font-semibold text-slate-500">{conDia ? "Primera apertura" : "Apertura"}</p>{c.apertura ? <><p className="font-semibold tabular-nums">{importe(c.apertura.monto)}</p><p className="text-xs text-slate-500">{cuando(c.apertura.en)} · {c.apertura.por}</p></> : <p className="text-slate-500">Venía abierta de antes</p>}</div>
      <div><p className="text-xs font-semibold text-slate-500">Ventas · {c.cantidad}</p><p className="font-semibold tabular-nums">{importe(c.vendido)}</p><div className="text-xs text-slate-600"><Medios medios={c.medios} /></div></div>
      <div><p className="text-xs font-semibold text-slate-500">{conDia ? "Último cierre" : "Cierre"}</p>{c.cierre ? <><p className="font-semibold tabular-nums">{c.cierre.monto === null ? "Sin conteo" : importe(c.cierre.monto)}</p><p className="text-xs text-slate-500">{cuando(c.cierre.en)}{c.cierre.por ? ` · ${c.cierre.por}` : ""}</p>{c.faltante > 0 && <p className="text-xs font-semibold text-rose-700">Faltó {importe(c.faltante)}{c.cierres > 1 ? " en total" : ""}</p>}{c.sobrante > 0 && <p className="text-xs font-semibold text-amber-800">Sobró {importe(c.sobrante)}{c.cierres > 1 ? " en total" : ""}</p>}</> : <p className="text-slate-500">Sin cierre</p>}</div>
    </li>)}</ul>
  </article>;
}
