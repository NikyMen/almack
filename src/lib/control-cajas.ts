import { and, desc, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import { db, cajas, cajaMovimientos, cajaTurnos, ventas } from "@/db";

// Control de cajas para administración. Todo se suma en la base y se pide por
// páginas: al navegador solo llega lo que se ve.
export const SESIONES_POR_PAGINA = 20;
export const DIAS_POR_PAGINA = 10;
export const MESES_POR_PAGINA = 6;

export type FiltroCajas = { sucursalId?: number; cajaId?: number };
const redondear = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// --- Fechas de Argentina (UTC-3, sin horario de verano) ---------------------
export const diaLocal = (d: Date) => new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 10);
export const inicioDia = (dia: string) => new Date(`${dia}T03:00:00Z`);
export const sumarDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export const sumarMeses = (mes: string, n: number) => {
  const [a, m] = mes.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7);
};
export const fechaValida = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v ? v : "";

/** Días que cubre una página: desde `desde` inclusive hasta `fin` exclusive. */
export function rangoPagina(vista: "dia" | "mes", desde: string, hasta: string, pagina: number) {
  const [inicio, fin] = vista === "dia"
    ? [sumarDias(hasta, 1 - DIAS_POR_PAGINA * pagina), sumarDias(hasta, 1 - DIAS_POR_PAGINA * (pagina - 1))]
    : [`${sumarMeses(hasta.slice(0, 7), 1 - MESES_POR_PAGINA * pagina)}-01`, pagina === 1 ? sumarDias(hasta, 1) : `${sumarMeses(hasta.slice(0, 7), 1 - MESES_POR_PAGINA * (pagina - 1))}-01`];
  return { inicio: desde && desde > inicio ? desde : inicio, fin };
}
export function paginasDePeriodo(vista: "dia" | "mes", primero: string, hasta: string) {
  if (primero > hasta) return 1;
  if (vista === "dia") return Math.ceil(((Date.parse(hasta) - Date.parse(primero)) / 86_400_000 + 1) / DIAS_POR_PAGINA);
  const meses = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
  return Math.ceil((meses(hasta) - meses(primero) + 1) / MESES_POR_PAGINA);
}

// --- Sesiones ---------------------------------------------------------------
const previo = alias(cajaTurnos, "previo");
const deFiltro = (f: FiltroCajas) => [f.sucursalId ? eq(cajaTurnos.sucursalId, f.sucursalId) : undefined, f.cajaId ? eq(cajaTurnos.cajaId, f.cajaId) : undefined];
const deFechas = (desde: string, hasta: string) => [desde ? gte(cajaTurnos.abiertoEn, inicioDia(desde)) : undefined, hasta ? lt(cajaTurnos.abiertoEn, inicioDia(sumarDias(hasta, 1))) : undefined];

// Cada sesión viene con el cierre anterior de la misma caja: lo que tenía antes de abrir.
const consultaSesiones = () => db.select({
  id: cajaTurnos.id, sucursalId: cajaTurnos.sucursalId, cajaId: cajaTurnos.cajaId, estado: cajaTurnos.estado, responsable: cajaTurnos.responsable,
  abiertoEn: cajaTurnos.abiertoEn, fondoInicial: cajaTurnos.fondoInicial, fondoContado: cajaTurnos.fondoContado,
  cerradoEn: cajaTurnos.cerradoEn, cerradoPor: cajaTurnos.cerradoPor, contado: cajaTurnos.efectivoContado, esperado: cajaTurnos.efectivoEsperado,
  diferencia: cajaTurnos.diferencia, automatico: cajaTurnos.cierreAutomatico,
  previoId: previo.id, previoContado: previo.efectivoContado, previoCerradoEn: previo.cerradoEn, previoCerradoPor: previo.cerradoPor, previoAutomatico: previo.cierreAutomatico,
}).from(cajaTurnos).leftJoin(previo, sql`${previo.id} = (select p.id from caja_turnos p where p.caja_id = ${cajaTurnos.cajaId} and p.id < ${cajaTurnos.id} and p.estado = 'cerrada' order by p.id desc limit 1)`);
type Fila = Awaited<ReturnType<typeof consultaSesiones>>[number];

async function completar(filas: Fila[]) {
  const ids = [...new Set(filas.map(f => f.id))];
  if (!ids.length) return [];
  const [cobros, movimientos] = await Promise.all([
    // El `+` evita el índice por estado: con varias sesiones SQLite lo prefería y recorría todas las ventas.
    db.select({
      turnoId: ventas.cajaTurnoId, medio: ventas.medioPago,
      vendido: sql<number>`sum(case when ${ventas.estado} = 'completada' then ${ventas.total} else 0 end)`,
      cantidad: sql<number>`sum(${ventas.estado} = 'completada')`,
      // Lo devuelto entró a la caja y su reintegro figura como retiro.
      cobrado: sql<number>`sum(${ventas.total})`,
      devueltas: sql<number>`sum(${ventas.estado} = 'devuelta')`,
    }).from(ventas).where(and(inArray(ventas.cajaTurnoId, ids), sql`+${ventas.estado} in ('completada', 'devuelta')`)).groupBy(ventas.cajaTurnoId, ventas.medioPago),
    db.select({
      turnoId: cajaMovimientos.turnoId,
      retiros: sql<number>`sum(case when ${cajaMovimientos.tipo} = 'retiro' then ${cajaMovimientos.monto} else 0 end)`,
      ingresos: sql<number>`sum(case when ${cajaMovimientos.tipo} = 'retiro' then 0 else ${cajaMovimientos.monto} end)`,
    }).from(cajaMovimientos).where(inArray(cajaMovimientos.turnoId, ids)).groupBy(cajaMovimientos.turnoId),
  ]);
  return filas.map(f => {
    const propios = cobros.filter(c => c.turnoId === f.id);
    const mov = movimientos.find(m => m.turnoId === f.id);
    const abierta = f.estado === "abierta";
    const inicial = f.fondoContado ?? f.fondoInicial;
    const antes = f.previoId === null ? null : { contado: f.previoAutomatico ? null : f.previoContado, en: f.previoCerradoEn, por: f.previoCerradoPor };
    const contado = abierta || f.automatico ? null : f.contado;
    const enCaja = redondear(f.fondoInicial + (propios.find(c => c.medio === "efectivo")?.cobrado ?? 0) + (mov?.ingresos ?? 0) - (mov?.retiros ?? 0));
    const esperado = abierta ? enCaja : f.esperado;
    return {
      id: f.id, sucursalId: f.sucursalId, cajaId: f.cajaId, abierta, responsable: f.responsable, abiertoEn: f.abiertoEn, inicial,
      antes, cambioAlAbrir: antes?.contado == null ? null : redondear(inicial - antes.contado),
      cerradoEn: f.cerradoEn, cerradoPor: f.cerradoPor, contado, esperado,
      diferencia: contado === null || esperado === null ? null : redondear(contado - esperado),
      vendido: redondear(propios.reduce((a, c) => a + c.vendido, 0)), cantidad: propios.reduce((a, c) => a + c.cantidad, 0), devueltas: propios.reduce((a, c) => a + c.devueltas, 0),
      medios: propios.filter(c => c.cantidad > 0).map(c => ({ medio: c.medio, total: redondear(c.vendido) })),
      ingresos: redondear(mov?.ingresos ?? 0), retiros: redondear(mov?.retiros ?? 0),
    };
  });
}
export type SesionCaja = Awaited<ReturnType<typeof completar>>[number];

/** Una página de sesiones, de la más nueva a la más vieja. */
export async function sesionesDeCaja(filtro: FiltroCajas, desde: string, hasta: string, pagina: number) {
  const donde = and(...deFiltro(filtro), ...deFechas(desde, hasta));
  const [[{ total }], filas] = await Promise.all([
    db.select({ total: sql<number>`count(*)` }).from(cajaTurnos).where(donde),
    consultaSesiones().where(donde).orderBy(desc(cajaTurnos.id)).limit(SESIONES_POR_PAGINA).offset((pagina - 1) * SESIONES_POR_PAGINA),
  ]);
  return { total, paginas: Math.max(1, Math.ceil(total / SESIONES_POR_PAGINA)), sesiones: await completar(filas) };
}

/** Cómo está cada caja ahora: su última sesión, abierta o cerrada. */
export async function cajasAhora(filtro: FiltroCajas) {
  const filas = await consultaSesiones().where(and(...deFiltro(filtro), sql`${cajaTurnos.id} in (select (select t.id from caja_turnos t where t.caja_id = c.id order by t.id desc limit 1) from cajas c)`));
  return new Map((await completar(filas)).map(s => [s.cajaId, s]));
}

export const listaCajas = () => db.select({ id: cajas.id, sucursalId: cajas.sucursalId, numero: cajas.numero, activa: cajas.activa }).from(cajas).orderBy(cajas.sucursalId, cajas.numero);

// --- Por día y por mes ------------------------------------------------------
export type PeriodoCaja = {
  cajaId: number; vendido: number; cantidad: number; medios: { medio: string; total: number }[];
  aperturas: number; apertura: { en: Date; monto: number; por: string } | null;
  cierres: number; cierre: { en: Date; monto: number | null; por: string | null } | null;
  faltante: number; sobrante: number;
};

/**
 * Suma por período y caja. Cada venta cuenta en su propio día (no en el de la
 * apertura), así una caja que queda abierta varios días no los junta.
 */
export async function periodosDeCaja(filtro: FiltroCajas, vista: "dia" | "mes", inicio: string, fin: string) {
  const formato = vista === "dia" ? "%Y-%m-%d" : "%Y-%m";
  const periodo = (columna: SQL) => sql`strftime(${formato}, ${columna} - 10800, 'unixepoch')`;
  const a = inicioDia(inicio).getTime() / 1000, b = inicioDia(fin).getTime() / 1000;
  const caja = sql.join([filtro.sucursalId ? sql` and t.sucursal_id = ${filtro.sucursalId}` : sql``, filtro.cajaId ? sql` and t.caja_id = ${filtro.cajaId}` : sql``]);
  const [cobros, aperturas, cierres, [primero]] = await Promise.all([
    db.all<{ periodo: string; caja: number; medio: string; n: number; total: number }>(sql`select ${periodo(sql`v.fecha`)} periodo, t.caja_id caja, v.medio_pago medio, count(*) n, sum(v.total) total from ventas v join caja_turnos t on t.id = v.caja_turno_id where v.estado = 'completada' and v.fecha >= ${a} and v.fecha < ${b}${caja} group by 1, 2, 3`),
    // Con un solo min()/max(), SQLite toma las demás columnas de esa misma fila.
    db.all<{ periodo: string; caja: number; n: number; en: number; monto: number; por: string }>(sql`select ${periodo(sql`t.abierto_en`)} periodo, t.caja_id caja, count(*) n, min(t.abierto_en) en, coalesce(t.fondo_contado, t.fondo_inicial) monto, t.responsable por from caja_turnos t where t.abierto_en >= ${a} and t.abierto_en < ${b}${caja} group by 1, 2`),
    db.all<{ periodo: string; caja: number; n: number; en: number; monto: number | null; por: string | null; faltante: number; sobrante: number }>(sql`select ${periodo(sql`t.cerrado_en`)} periodo, t.caja_id caja, count(*) n, max(t.cerrado_en) en, case when t.cierre_automatico then null else t.efectivo_contado end monto, t.cerrado_por por, sum(case when t.cierre_automatico or t.diferencia is null or t.diferencia > 0 then 0 else -t.diferencia end) faltante, sum(case when t.cierre_automatico or t.diferencia is null or t.diferencia < 0 then 0 else t.diferencia end) sobrante from caja_turnos t where t.estado = 'cerrada' and t.cerrado_en >= ${a} and t.cerrado_en < ${b}${caja} group by 1, 2`),
    db.select({ en: sql<number | null>`min(${cajaTurnos.abiertoEn})` }).from(cajaTurnos).where(and(...deFiltro(filtro))),
  ]);
  const mapa = new Map<string, Map<number, PeriodoCaja>>();
  const fila = (p: string, id: number) => {
    if (!mapa.has(p)) mapa.set(p, new Map());
    const cajasDelPeriodo = mapa.get(p)!;
    if (!cajasDelPeriodo.has(id)) cajasDelPeriodo.set(id, { cajaId: id, vendido: 0, cantidad: 0, medios: [], aperturas: 0, apertura: null, cierres: 0, cierre: null, faltante: 0, sobrante: 0 });
    return cajasDelPeriodo.get(id)!;
  };
  for (const c of cobros) { const f = fila(c.periodo, c.caja); f.vendido = redondear(f.vendido + c.total); f.cantidad += c.n; f.medios.push({ medio: c.medio, total: redondear(c.total) }); }
  for (const x of aperturas) Object.assign(fila(x.periodo, x.caja), { aperturas: x.n, apertura: { en: new Date(x.en * 1000), monto: x.monto, por: x.por } });
  for (const x of cierres) Object.assign(fila(x.periodo, x.caja), { cierres: x.n, cierre: { en: new Date(x.en * 1000), monto: x.monto, por: x.por }, faltante: redondear(x.faltante), sobrante: redondear(x.sobrante) });
  return {
    primero: primero?.en ? diaLocal(new Date(Number(primero.en) * 1000)) : null,
    periodos: [...mapa].sort(([x], [y]) => x < y ? 1 : -1).map(([clave, m]) => ({ clave, cajas: [...m.values()].sort((x, y) => x.cajaId - y.cajaId) })),
  };
}
