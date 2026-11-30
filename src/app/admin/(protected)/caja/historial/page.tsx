import Link from "next/link";
import { and, desc, eq, gte, inArray, lt, ne, or, type SQL } from "drizzle-orm";
import { db, cajas, cajaTurnos, cajaTraspasos, cajaRevisiones, cajaSaldoMovimientos, cajaRendiciones } from "@/db";
import { requireAdmin } from "@/lib/auth";
import { getSucursales } from "@/lib/sucursal";
import { money } from "@/lib/format";
import { RectificarConteo } from "@/components/rectificar-conteo";

type Params = { sucursal?: string; caja?: string; diferencia?: string; antes?: string; desde?: string; hasta?: string; turno?: string };
const POR_PAGINA = 50;
const fecha = (value: Date | null) => value ? new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(value) : "—";
const fechaValida = (v?: string) => v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
// Días de Argentina (UTC-3, sin horario de verano).
const inicioDia = (v: string, dias = 0) => new Date(new Date(`${v}T00:00:00-03:00`).getTime() + dias * 86_400_000);
const ORIGEN: Record<string, string> = { fijo: "Fondo fijo", ultimo_cierre: "Saldo del último cierre", inicial: "Primera apertura" };
const MEDIO: Record<string, string> = { tarjeta: "Tarjeta", qr: "QR" };
function mediosDeclarados(json: string) {
  try { return Object.entries((JSON.parse(json) as { medios?: Record<string, { declarado: number; esperado: number; diferencia: number }> }).medios ?? {}); } catch { return []; }
}

export default async function HistorialCaja({ searchParams }: { searchParams: Promise<Params> }) {
  await requireAdmin();
  const params = await searchParams;
  const sucursales = await getSucursales();
  const sucursalId = Number(params.sucursal);
  const sucursal = sucursales.find(s => s.id === sucursalId);
  const listaCajas = await db.select().from(cajas);
  const caja = listaCajas.find(c => c.id === Number(params.caja) && (!sucursal || c.sucursalId === sucursal.id));
  const diferencia = ["apertura", "cierre", "ambas"].includes(params.diferencia ?? "") ? params.diferencia : "todas";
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
  if (diferencia === "apertura") filtros.push(ne(cajaTurnos.diferenciaApertura, 0));
  if (diferencia === "cierre") filtros.push(ne(cajaTurnos.diferencia, 0));
  if (diferencia === "ambas") filtros.push(or(ne(cajaTurnos.diferenciaApertura, 0), ne(cajaTurnos.diferencia, 0))!);
  const registros = await db.select().from(cajaTurnos).where(filtros.length ? and(...filtros) : undefined).orderBy(desc(cajaTurnos.id)).limit(POR_PAGINA + 1);
  const mas = registros.length > POR_PAGINA;
  const visibles = registros.slice(0, POR_PAGINA);
  const ids = visibles.map(t => t.id);
  const [traspasos, revisiones, ingresosCerrada, rendiciones] = ids.length ? await Promise.all([
    db.select().from(cajaTraspasos).where(inArray(cajaTraspasos.turnoId, ids)).orderBy(desc(cajaTraspasos.id)),
    db.select().from(cajaRevisiones).where(inArray(cajaRevisiones.turnoId, ids)).orderBy(desc(cajaRevisiones.id)),
    db.select().from(cajaSaldoMovimientos).where(inArray(cajaSaldoMovimientos.turnoId, ids)).orderBy(desc(cajaSaldoMovimientos.id)),
    db.select().from(cajaRendiciones).where(inArray(cajaRendiciones.turnoAperturaId, ids)),
  ]) : [[], [], [], []];
  const siguiente = new URLSearchParams();
  if (sucursal) siguiente.set("sucursal", String(sucursal.id));
  if (caja) siguiente.set("caja", String(caja.id));
  if (diferencia !== "todas") siguiente.set("diferencia", diferencia!);
  if (desde) siguiente.set("desde", desde);
  if (hasta) siguiente.set("hasta", hasta);
  if (mas) siguiente.set("antes", String(visibles.at(-1)?.id));

  return <main className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-xl font-bold text-navy">Historial de caja</h1><p className="text-sm text-slate-500">Conteos de apertura y cierre, con sus diferencias y correcciones.</p></div><Link href="/admin/caja" className="btn-ghost">Volver a caja</Link></div>
    <form method="get" className="card flex flex-wrap items-end gap-3 p-4">
      <div className="min-w-40 flex-1"><label className="label" htmlFor="sucursal">Sucursal</label><select id="sucursal" name="sucursal" defaultValue={sucursal?.id ?? ""} className="input"><option value="">Todas</option>{sucursales.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></div>
      <div className="min-w-40 flex-1"><label className="label" htmlFor="caja">Caja</label><select id="caja" name="caja" defaultValue={caja?.id ?? ""} className="input"><option value="">Todas</option>{listaCajas.filter(c => !sucursal || c.sucursalId === sucursal.id).map(c => <option key={c.id} value={c.id}>{sucursales.find(s => s.id === c.sucursalId)?.nombre ?? "Sucursal archivada"} · Caja {c.numero}{c.activa ? "" : " (inactiva)"}</option>)}</select></div>
      <div className="min-w-40 flex-1"><label className="label" htmlFor="diferencia">Filtrar diferencias</label><select id="diferencia" name="diferencia" defaultValue={diferencia} className="input"><option value="todas">Todas</option><option value="apertura">En apertura</option><option value="cierre">En cierre</option><option value="ambas">En cualquiera</option></select></div>
      <div className="min-w-36 flex-1"><label className="label" htmlFor="desde">Abiertas desde</label><input id="desde" name="desde" type="date" defaultValue={desde} className="input" /></div>
      <div className="min-w-36 flex-1"><label className="label" htmlFor="hasta">Hasta</label><input id="hasta" name="hasta" type="date" defaultValue={hasta} className="input" /></div>
      <button className="btn-primary">Filtrar</button>
    </form>
    <div className="space-y-3">{visibles.length === 0 && <div className="card p-5 text-sm text-slate-500">No hay registros para este filtro.</div>}{visibles.map(t => {
      const rendicion = rendiciones.find(r => r.turnoAperturaId === t.id);
      const medios = mediosDeclarados(t.detalleCierre);
      return <article key={t.id} className="card p-4"><div className="flex flex-wrap items-center justify-between gap-2"><strong>Turno #{t.id} · {sucursales.find(s => s.id === t.sucursalId)?.nombre ?? "Sucursal archivada"} · Caja {listaCajas.find(c => c.id === t.cajaId)?.numero ?? 1}{t.franja ? ` · ${t.franja}` : ""}</strong><span className="text-xs text-slate-500">{t.estado === "abierta" ? "Abierta" : t.estado === "anulada" ? "Cierre anulado" : `${t.cierreAutomatico ? "Cierre automático" : "Cerrada"} ${fecha(t.cerradoEn)}`}</span></div><div className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
        <div className="rounded-lg bg-slate-50 p-3"><p className="font-semibold">Apertura · {fecha(t.abiertoEn)}</p>
          <p>Fondo: {money(t.fondoInicial)} · {ORIGEN[t.fondoOrigen] ?? t.fondoOrigen}{t.fondoCaso ? ` (${t.fondoCaso})` : ""}</p>
          <p>Contado: {t.fondoContado === null ? "Sin conteo" : money(t.fondoContado)}</p>
          <p className={t.diferenciaApertura ? "font-semibold text-rose-700" : "text-slate-600"}>Diferencia: {t.diferenciaApertura === null ? "No disponible" : money(t.diferenciaApertura)}</p>
          {t.motivoApertura && <p className="mt-1">Motivo del responsable: {t.motivoApertura}</p>}
          {t.aperturaRevisadaPor && <p className="text-slate-500">Revisó: {t.aperturaRevisadaPor} · {fecha(t.aperturaRevisadaEn)}</p>}
          {rendicion && <p className="mt-1 text-amber-800">{rendicion.monto > 0 ? `${money(rendicion.monto)} a rendir del cierre anterior` : `Faltaron ${money(-rendicion.monto)} para el fondo fijo`} · {rendicion.estado === "rendida" ? `${rendicion.destino} (recibió ${rendicion.recibidoPor})` : "pendiente"}</p>}
          <p className="text-slate-500">{t.responsable}</p>
          <RectificarConteo sucursalId={t.sucursalId} turnoId={t.id} tipo="apertura" />
        </div>
        <div className="rounded-lg bg-slate-50 p-3"><p className="font-semibold">Cierre</p>{t.estado !== "abierta" ? <>
          {t.declaradoCierre !== null && t.declaradoCierre !== t.efectivoContado && <p>Enviado: {money(t.declaradoCierre)}</p>}
          <p>Contado{t.declaradoCierre !== null && t.declaradoCierre !== t.efectivoContado ? " vigente" : ""}: {t.cierreAutomatico ? "Sin conteo (se asumió el esperado)" : money(t.efectivoContado ?? 0)}</p>
          <p>Esperado: {money(t.efectivoEsperado ?? 0)}</p>
          <p className={t.diferencia ? "font-semibold text-rose-700" : "text-slate-600"}>Diferencia: {t.diferencia === null ? "No disponible" : money(t.diferencia)}</p>
          {medios.map(([m, d]) => <p key={m} className={d.diferencia ? "text-rose-700" : "text-slate-600"}>{MEDIO[m] ?? m}: declarado {money(d.declarado)} · registrado {money(d.esperado)} · diferencia {money(d.diferencia)}</p>)}
          <p className="text-slate-500">Cerró: {t.cerradoPor}{t.aprobadoPor ? ` · Aprobó: ${t.aprobadoPor}` : ""}</p>
          {t.observaciones && <p className="mt-1">Motivo del responsable: {t.observaciones}</p>}
          {t.motivoCierreRequerido && !t.observaciones && <p className="mt-1 text-amber-800">Falta el motivo del responsable.</p>}
          {t.anulacionMotivo && <p>Motivo de anulación: {t.anulacionMotivo}</p>}
          {t.estado === "cerrada" && t.efectivoEsperado !== null && <RectificarConteo sucursalId={t.sucursalId} turnoId={t.id} tipo="cierre" />}
        </> : <p className="text-slate-500">Turno en curso{t.venceEn ? ` · debe cerrarse antes de ${fecha(t.venceEn)}` : ""}.</p>}</div></div>
      {traspasos.filter(x => x.turnoId === t.id).map(x => { const sinConteo = x.detalleSalida.includes("sinConteo"); return <div key={x.id} className="mt-2 rounded-lg border border-slate-200 p-3 text-sm"><p className="font-semibold">Traspaso{sinConteo ? " sin conteo" : ""} · {fecha(x.iniciadoEn)} · {x.estado}</p>{sinConteo ? <p>{x.saliente} entregó · {x.entrante ?? "Sin receptor"} recibió · Esperado en ese momento: {money(x.esperado)}</p> : <><p>{x.saliente} entregó {money(x.contadoSalida)} · {x.entrante ?? "Sin receptor"} recibió {x.contadoEntrada === null ? "pendiente" : money(x.contadoEntrada)}</p><p>Esperado: {money(x.esperado)} · Diferencia en la recepción: {x.contadoEntrada === null ? "pendiente" : money(x.contadoEntrada - x.esperado)}</p></>}{x.motivoCancelacion && <p>Canceló {x.canceladoPor}: {x.motivoCancelacion}</p>}</div>; })}
      {revisiones.filter(x => x.turnoId === t.id).map(x => <p key={x.id} className="mt-2 text-sm">{x.tipo === "apertura" ? "Rectificación de apertura" : x.tipo === "apertura_anulada" ? "Anulación de apertura" : x.tipo === "cierre_anulado" ? "Anulación de cierre" : "Rectificación de cierre"} · {fecha(x.fecha)} · {x.administrador}: {money(x.contadoAnterior)} → {money(x.contadoNuevo)}. Motivo: {x.motivo}</p>)}
      {ingresosCerrada.filter(x => x.turnoId === t.id).map(x => <p key={x.id} className="mt-2 text-sm">{x.tipo === "ajuste" ? "Ajuste aprobado" : "Ingreso con caja cerrada"} · {money(x.monto)} · {x.motivo} · {x.responsable}</p>)}
    </article>; })}</div>
    {mas && <Link className="btn-ghost inline-flex" href={`/admin/caja/historial?${siguiente.toString()}`}>Ver registros anteriores</Link>}
  </main>;
}
