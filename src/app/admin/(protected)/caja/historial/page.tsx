import Link from "next/link";
import { and, desc, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import { db, cajas, cajaTurnos, ventas } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { getSucursales } from "@/lib/sucursal";
import { money } from "@/lib/format";
import { ETIQUETA_MEDIO, type MedioPago } from "@/lib/medios-pago";

type Params = { sucursal?: string; caja?: string; antes?: string; desde?: string; hasta?: string; turno?: string };
const POR_PAGINA = 50;
const fecha = (value: Date | null) => value ? new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(value) : "—";
const fechaValida = (v?: string) => v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
// Días de Argentina (UTC-3, sin horario de verano).
const inicioDia = (v: string, dias = 0) => new Date(new Date(`${v}T00:00:00-03:00`).getTime() + dias * 86_400_000);

export default async function HistorialCaja({ searchParams }: { searchParams: Promise<Params> }) {
  await requireAdmin();
  const params = await searchParams;
  const sucursales = await getSucursales();
  const sucursalId = Number(params.sucursal);
  const sucursal = sucursales.find(s => s.id === sucursalId);
  const listaCajas = await db.select().from(cajas);
  const caja = listaCajas.find(c => c.id === Number(params.caja) && (!sucursal || c.sucursalId === sucursal.id));
  const antes = Number(params.antes);
  const turnoId = Number(params.turno);
  const desde = fechaValida(params.desde), hasta = fechaValida(params.hasta);
  const filtros: SQL[] = [];
  if (Number.isSafeInteger(turnoId) && turnoId > 0) filtros.push(eq(cajaTurnos.id, turnoId));
  if (sucursal) filtros.push(eq(cajaTurnos.sucursalId, sucursal.id));
  if (caja) filtros.push(eq(cajaTurnos.cajaId, caja.id));
  if (Number.isSafeInteger(antes) && antes > 0) filtros.push(lt(cajaTurnos.id, antes));
  if (desde) filtros.push(gte(cajaTurnos.abiertoEn, inicioDia(desde)));
  if (hasta) filtros.push(lt(cajaTurnos.abiertoEn, inicioDia(hasta, 1)));
  const registros = await db.select().from(cajaTurnos).where(filtros.length ? and(...filtros) : undefined).orderBy(desc(cajaTurnos.id)).limit(POR_PAGINA + 1);
  const mas = registros.length > POR_PAGINA;
  const visibles = registros.slice(0, POR_PAGINA);
  const ids = visibles.map(t => t.id);
  // Total cobrado por turno y medio de pago, sumado en la base.
  const totales = ids.length ? await db.select({ turnoId: ventas.cajaTurnoId, medio: ventas.medioPago, total: sql<number>`sum(${ventas.total})` })
    .from(ventas).where(and(inArray(ventas.cajaTurnoId, ids), eq(ventas.estado, "completada"))).groupBy(ventas.cajaTurnoId, ventas.medioPago) : [];
  const siguiente = new URLSearchParams();
  if (sucursal) siguiente.set("sucursal", String(sucursal.id));
  if (caja) siguiente.set("caja", String(caja.id));
  if (desde) siguiente.set("desde", desde);
  if (hasta) siguiente.set("hasta", hasta);
  if (mas) siguiente.set("antes", String(visibles.at(-1)?.id));

  return <main className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-xl font-bold text-navy">Historial de caja</h1><p className="text-sm text-slate-500">Quién abrió y cerró cada caja, con sus conteos y ventas.</p></div><Link href="/admin/caja" className="btn-ghost">Volver a caja</Link></div>
    <form method="get" className="card flex flex-wrap items-end gap-3 p-4">
      <div className="min-w-40 flex-1"><label className="label" htmlFor="sucursal">Sucursal</label><select id="sucursal" name="sucursal" defaultValue={sucursal?.id ?? ""} className="input"><option value="">Todas</option>{sucursales.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></div>
      <div className="min-w-40 flex-1"><label className="label" htmlFor="caja">Caja</label><select id="caja" name="caja" defaultValue={caja?.id ?? ""} className="input"><option value="">Todas</option>{listaCajas.filter(c => !sucursal || c.sucursalId === sucursal.id).map(c => <option key={c.id} value={c.id}>{sucursales.find(s => s.id === c.sucursalId)?.nombre ?? "Sucursal archivada"} · Caja {c.numero}{c.activa ? "" : " (inactiva)"}</option>)}</select></div>
      <div className="min-w-36 flex-1"><label className="label" htmlFor="desde">Abiertas desde</label><input id="desde" name="desde" type="date" defaultValue={desde} className="input" /></div>
      <div className="min-w-36 flex-1"><label className="label" htmlFor="hasta">Hasta</label><input id="hasta" name="hasta" type="date" defaultValue={hasta} className="input" /></div>
      <button className="btn-primary">Filtrar</button>
    </form>
    <div className="space-y-3">{visibles.length === 0 && <div className="card p-5 text-sm text-slate-500">No hay registros para este filtro.</div>}{visibles.map(t => {
      const cobrado = totales.filter(x => x.turnoId === t.id);
      return <article key={t.id} className="card p-4"><strong>Turno #{t.id} · {sucursales.find(s => s.id === t.sucursalId)?.nombre ?? "Sucursal archivada"} · Caja {listaCajas.find(c => c.id === t.cajaId)?.numero ?? 1}</strong><div className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
        <div className="rounded-lg bg-slate-50 p-3"><p className="font-semibold">Apertura · {fecha(t.abiertoEn)}</p><p>Conteo: {money(t.fondoContado ?? t.fondoInicial)}</p><p className="text-slate-500">{t.responsable}</p></div>
        <div className="rounded-lg bg-slate-50 p-3">{t.estado === "abierta" ? <p className="font-semibold">Caja abierta</p> : <><p className="font-semibold">Cierre · {fecha(t.cerradoEn)}</p><p>Conteo: {t.efectivoContado === null || t.cierreAutomatico ? "Sin conteo" : money(t.efectivoContado)}</p><p className="text-slate-500">{t.cerradoPor}</p></>}</div>
        <div className="rounded-lg bg-slate-50 p-3"><p className="font-semibold">Ventas</p>{cobrado.length === 0 ? <p className="text-slate-500">Sin ventas.</p> : cobrado.map(x => <p key={x.medio}>{ETIQUETA_MEDIO[x.medio as MedioPago] ?? x.medio}: {money(x.total)}</p>)}</div>
      </div></article>; })}</div>
    {mas && <Link className="btn-ghost inline-flex" href={`/admin/caja/historial?${siguiente.toString()}`}>Ver registros anteriores</Link>}
  </main>;
}
