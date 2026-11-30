import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { getSucursales } from "@/lib/sucursal";
import { procesarCajasVencidas } from "@/lib/caja";
import { listarAlertas, listarRendiciones } from "@/lib/caja-control";
import { ListaAlertas, ListaRendiciones } from "@/components/control-caja";

type Params = { vista?: string; sucursal?: string; estado?: string; desde?: string; hasta?: string; antes?: string };
const fechaValida = (v?: string) => v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
// Las fechas del filtro son días de Argentina (UTC-3, sin horario de verano).
const inicioDia = (v: string, dias = 0) => new Date(new Date(`${v}T00:00:00-03:00`).getTime() + dias * 86_400_000);

export default async function ControlCaja({ searchParams }: { searchParams: Promise<Params> }) {
  await requireAdmin();
  await procesarCajasVencidas();
  const p = await searchParams;
  const sucursales = await getSucursales();
  const sucursal = sucursales.find(s => s.id === Number(p.sucursal)) ?? null;
  const vista = p.vista === "rendiciones" ? "rendiciones" : "alertas";
  const antes = Number(p.antes);
  const cursor = Number.isSafeInteger(antes) && antes > 0 ? antes : null;
  const desde = fechaValida(p.desde), hasta = fechaValida(p.hasta);
  const estadoAlertas = p.estado === "vistas" || p.estado === "todas" ? p.estado : "pendientes";
  const estadoRendiciones = p.estado === "rendida" ? "rendida" : "pendiente";
  const [alertas, rendiciones] = vista === "alertas"
    ? [await listarAlertas({ sucursalId: sucursal?.id, estado: estadoAlertas, desde: desde ? inicioDia(desde) : null, hasta: hasta ? inicioDia(hasta, 1) : null, antes: cursor }), null]
    : [null, await listarRendiciones({ sucursalId: sucursal?.id, estado: estadoRendiciones, antes: cursor })];
  const ultimo = alertas ? alertas.alertas.at(-1)?.id : rendiciones?.rendiciones.at(-1)?.id;
  const hayMas = alertas ? alertas.hayMas : rendiciones!.hayMas;
  const siguiente = new URLSearchParams(Object.entries({ vista, sucursal: sucursal ? String(sucursal.id) : "", estado: vista === "alertas" ? estadoAlertas : estadoRendiciones, desde, hasta, antes: String(ultimo ?? "") }).filter(([, v]) => v));
  const pestaña = (v: string, texto: string) => <Link href={`/admin/caja/control?vista=${v}`} aria-current={vista === v ? "page" : undefined} className={`rounded-lg border px-4 py-2 text-sm font-semibold ${vista === v ? "border-emerald-700 bg-emerald-900 text-white" : "border-slate-200 bg-white text-slate-700"}`}>{texto}</Link>;
  return <main className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-xl font-bold text-navy">Control de caja</h1><p className="text-sm text-slate-500">Alertas de diferencias y horarios, y efectivo pendiente de rendir.</p></div><Link href="/admin/caja" className="btn-ghost">Volver a caja</Link></div>
    <nav className="flex flex-wrap gap-2">{pestaña("alertas", "Alertas")}{pestaña("rendiciones", "Efectivo a rendir")}</nav>
    <form method="get" className="card flex flex-wrap items-end gap-3 p-4">
      <input type="hidden" name="vista" value={vista} />
      <div className="min-w-40 flex-1"><label className="label" htmlFor="sucursal">Sucursal</label><select id="sucursal" name="sucursal" defaultValue={sucursal?.id ?? ""} className="input"><option value="">Todas</option>{sucursales.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></div>
      <div className="min-w-40 flex-1"><label className="label" htmlFor="estado">Estado</label>{vista === "alertas"
        ? <select id="estado" name="estado" defaultValue={estadoAlertas} className="input"><option value="pendientes">Sin ver</option><option value="vistas">Vistas</option><option value="todas">Todas</option></select>
        : <select id="estado" name="estado" defaultValue={estadoRendiciones} className="input"><option value="pendiente">Pendientes</option><option value="rendida">Rendidas</option></select>}</div>
      {vista === "alertas" && <><div className="min-w-36 flex-1"><label className="label" htmlFor="desde">Desde</label><input id="desde" name="desde" type="date" defaultValue={desde} className="input" /></div>
        <div className="min-w-36 flex-1"><label className="label" htmlFor="hasta">Hasta</label><input id="hasta" name="hasta" type="date" defaultValue={hasta} className="input" /></div></>}
      <button className="btn-primary">Filtrar</button>
    </form>
    {alertas ? <ListaAlertas alertas={alertas.alertas} /> : <ListaRendiciones rendiciones={rendiciones!.rendiciones} />}
    <div className="flex flex-wrap gap-2">
      {cursor && <Link className="btn-ghost inline-flex" href={`/admin/caja/control?${new URLSearchParams([...siguiente].filter(([k]) => k !== "antes")).toString()}`}>Volver al inicio</Link>}
      {hayMas && <Link className="btn-ghost inline-flex" href={`/admin/caja/control?${siguiente.toString()}`}>Ver anteriores</Link>}
    </div>
  </main>;
}
