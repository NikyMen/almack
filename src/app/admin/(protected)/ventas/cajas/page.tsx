import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { getContextoSucursal } from "@/lib/sucursal";
import { PageHeader } from "@/components/ui";
import { TarjetaPeriodo, TarjetaSesion } from "@/components/control-cajas";
import { cajasAhora, diaLocal, fechaValida, listaCajas, paginasDePeriodo, periodosDeCaja, rangoPagina, sesionesDeCaja, sumarDias, sumarMeses } from "@/lib/control-cajas";

type Vista = "sesion" | "dia" | "mes";
type Params = { vista?: string; sucursal?: string; caja?: string; desde?: string; hasta?: string; pagina?: string };
const VISTAS: { id: Vista; texto: string }[] = [{ id: "sesion", texto: "Por sesión" }, { id: "dia", texto: "Por día" }, { id: "mes", texto: "Por mes" }];
const RUTA = "/admin/ventas/cajas";
const tituloDia = (d: string) => new Intl.DateTimeFormat("es-AR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${d}T12:00:00Z`));
const tituloMes = (m: string) => new Intl.DateTimeFormat("es-AR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${m}-01T12:00:00Z`));

export default async function ControlCajas({ searchParams }: { searchParams: Promise<Params> }) {
  await requireAdmin();
  const params = await searchParams;
  const vista: Vista = params.vista === "dia" || params.vista === "mes" ? params.vista : "sesion";
  const [{ lista: sucursales, activaId }, todas] = await Promise.all([getContextoSucursal(), listaCajas()]);
  // Sin elegir nada vale el local activo del menú; "Todas" llega como vacío.
  const sucursal = sucursales.find(s => s.id === (params.sucursal === undefined ? activaId : Number(params.sucursal)));
  const caja = todas.find(c => c.id === Number(params.caja) && (!sucursal || c.sucursalId === sucursal.id));
  const desde = fechaValida(params.desde), hasta = fechaValida(params.hasta), hoy = diaLocal(new Date());
  const pedida = Number(params.pagina);
  const pagina = Number.isSafeInteger(pedida) && pedida > 0 ? Math.min(pedida, 10_000) : 1;
  const filtro = { sucursalId: sucursal?.id, cajaId: caja?.id };
  const tope = hasta && hasta < hoy ? hasta : hoy;

  const historial = vista === "sesion"
    ? sesionesDeCaja(filtro, desde, hasta, pagina).then(r => ({ sesiones: r.sesiones, total: r.total, periodos: [], paginas: r.paginas }))
    : (() => {
      const { inicio, fin } = rangoPagina(vista, desde, tope, pagina);
      return periodosDeCaja(filtro, vista, inicio, fin).then(r => {
        const primero = desde && (!r.primero || desde > r.primero) ? desde : r.primero;
        return { sesiones: [], total: 0, periodos: r.periodos, paginas: primero ? paginasDePeriodo(vista, primero, tope) : 1 };
      });
    })();
  const [ahora, datos] = await Promise.all([cajasAhora(filtro), historial]);

  const nombreCaja = (id: number) => {
    const c = todas.find(x => x.id === id);
    if (!c) return "Caja eliminada";
    return `${sucursal ? "" : `${sucursales.find(s => s.id === c.sucursalId)?.nombre ?? "Sucursal archivada"} · `}Caja ${c.numero}`;
  };
  const enlace = (cambios: Partial<Record<keyof Params, string | number>>) => {
    const q = new URLSearchParams({ vista, sucursal: String(sucursal?.id ?? "") });
    for (const [k, v] of Object.entries({ caja: caja?.id, desde, hasta, ...cambios })) if (v) q.set(k, String(v)); else if (k !== "sucursal") q.delete(k);
    return `${RUTA}?${q}`;
  };
  const visibles = todas.filter(c => (!sucursal || c.sucursalId === sucursal.id) && (!caja || c.id === caja.id) && (c.activa || ahora.get(c.id)?.abierta) && sucursales.some(s => s.id === c.sucursalId));
  const vacio = vista === "sesion" ? !datos.sesiones.length : !datos.periodos.length;

  return <>
    <PageHeader title="Cajas" subtitle={`Estado, aperturas y cierres · ${sucursal?.nombre ?? "Todas las sucursales"}`} action={<Link href="/admin/ventas" className="btn-ghost">← Opciones de ventas</Link>} />

    <section aria-labelledby="ahora" className="mb-6 space-y-3">
      <h2 id="ahora" className="text-lg font-semibold text-navy">Ahora</h2>
      {visibles.map(c => {
        const s = ahora.get(c.id);
        return s ? <TarjetaSesion key={c.id} sesion={s} titulo={nombreCaja(c.id)} enlace={caja ? undefined : `${enlace({ vista: "sesion", caja: c.id, desde: "", hasta: "" })}#historial`} />
          : <div key={c.id} className="card p-4 text-sm text-slate-500"><strong className="text-navy">{nombreCaja(c.id)}</strong> · Todavía no se abrió nunca.</div>;
      })}
      {!visibles.length && <div className="card p-5 text-sm text-slate-500">No hay cajas activas para este filtro.</div>}
    </section>

    <section aria-labelledby="historial" className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="historial" className="scroll-mt-20 text-lg font-semibold text-navy">Historial</h2>
        <nav aria-label="Agrupar el historial" className="flex rounded-lg border border-slate-200 bg-white p-1">{VISTAS.map(v => <Link key={v.id} href={`${enlace({ vista: v.id })}#historial`} aria-current={v.id === vista ? "page" : undefined} className={`rounded-md px-3 py-1.5 text-sm font-semibold ${v.id === vista ? "bg-navy text-white" : "text-slate-600 hover:bg-slate-50"}`}>{v.texto}</Link>)}</nav>
      </div>
      <form key={enlace({})} method="get" action={RUTA} className="card flex flex-wrap items-end gap-3 p-4">
        <input type="hidden" name="vista" value={vista} />
        <label className="label min-w-40 flex-1">Sucursal<select name="sucursal" defaultValue={sucursal?.id ?? ""} className="input mt-1"><option value="">Todas</option>{sucursales.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>
        <label className="label min-w-40 flex-1">Caja<select name="caja" defaultValue={caja?.id ?? ""} className="input mt-1"><option value="">Todas</option>{todas.filter(c => !sucursal || c.sucursalId === sucursal.id).map(c => <option key={c.id} value={c.id}>{nombreCaja(c.id)}{c.activa ? "" : " (inactiva)"}</option>)}</select></label>
        <label className="label min-w-36 flex-1">Desde<input name="desde" type="date" defaultValue={desde} className="input mt-1" /></label>
        <label className="label min-w-36 flex-1">Hasta<input name="hasta" type="date" defaultValue={hasta} className="input mt-1" /></label>
        <button className="btn-primary">Filtrar</button>
        {(desde || hasta || caja) && <Link href={enlace({ caja: "", desde: "", hasta: "" })} className="btn-ghost">Limpiar</Link>}
      </form>

      {vacio && <div className="card p-5 text-sm text-slate-500">{pagina > 1 && pagina < datos.paginas ? "No hubo movimientos en estas fechas. Podés seguir con las anteriores." : "No hay registros para este filtro."}</div>}
      {datos.sesiones.map(s => <TarjetaSesion key={s.id} sesion={s} titulo={nombreCaja(s.cajaId)} conNumero />)}
      {datos.periodos.map(p => {
        const mes = vista === "mes";
        const finMes = sumarDias(`${sumarMeses(p.clave.slice(0, 7), 1)}-01`, -1);
        return <TarjetaPeriodo key={p.clave} titulo={mes ? tituloMes(p.clave) : tituloDia(p.clave)} cajas={p.cajas} nombre={nombreCaja} conDia={mes}
          enlace={`${mes ? enlace({ vista: "dia", desde: `${p.clave}-01`, hasta: finMes }) : enlace({ vista: "sesion", desde: p.clave, hasta: p.clave })}#historial`}
          textoEnlace={mes ? "Ver sus días" : "Ver sesiones abiertas ese día"} />;
      })}
      {datos.paginas > 1 && <nav className="flex items-center justify-center gap-3 pt-2" aria-label="Páginas del historial de cajas">
        {pagina > 1 && <Link className="btn-ghost" href={`${enlace({ pagina: Math.min(pagina - 1, datos.paginas) })}#historial`}>← Más nuevos</Link>}
        <span className="text-sm">{pagina} / {datos.paginas}</span>
        {pagina < datos.paginas && <Link className="btn-ghost" href={`${enlace({ pagina: pagina + 1 })}#historial`}>Más viejos →</Link>}
      </nav>}
    </section>
  </>;
}
