import { Suspense } from "react";
import Link from "next/link";
import { db, cajas, productos, cajaExtracciones, cajaTurnos, cambiosPrecio, productoMayorista } from "@/db";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { requireAcceso } from "@/lib/auth";
import { tieneAcceso } from "@/lib/permisos";
import { getContextoSucursal } from "@/lib/sucursal";
import { stockDeSucursal } from "@/lib/stock";
import { cajaAbierta, traspasoPendiente, resumenCaja, planApertura, configDeTurno, procesarCajasVencidas, turnoVencido, cajasConAcceso } from "@/lib/caja";
import { PageHeader } from "@/components/ui";
import { CajaPOS, type MayoristaPOS } from "@/components/caja-pos";
import { leerEscalas } from "@/lib/mayorista";
import { CajaOperacionPanel } from "@/components/caja-operacion-panel";
export default async function CajaPage({ searchParams }: { searchParams: Promise<{ caja?: string }> }) {
  const usuario = await requireAcceso("caja");
  const contexto = await getContextoSucursal();
  const sucursal = contexto.activa ?? contexto.lista[0];
  if (!sucursal) return <><PageHeader title="Caja" subtitle="Apertura, ventas y arqueo" /><div className="card p-6">Creá una sucursal desde el selector de locales antes de abrir la caja.</div></>;
  await procesarCajasVencidas();
  const esAdmin = usuario.rol === "admin";
  const [activas, habilitadas, aCargo] = await Promise.all([
    db.select().from(cajas).where(and(eq(cajas.sucursalId, sucursal.id), eq(cajas.activa, true))).orderBy(asc(cajas.numero)),
    cajasConAcceso(sucursal.id, esAdmin ? undefined : usuario.id),
    // Quien tiene una caja a cargo la sigue viendo para poder cerrarla o entregarla aunque le quiten el acceso.
    db.select({ cajaId: cajaTurnos.cajaId }).from(cajaTurnos).where(and(eq(cajaTurnos.sucursalId, sucursal.id), eq(cajaTurnos.estado, "abierta"), eq(cajaTurnos.responsableUsuario, usuario.usuario))),
  ]);
  const disponibles = activas.filter(c => habilitadas.has(c.id) || aCargo.some(t => t.cajaId === c.id));
  // La configuración se gestiona en el Panel de sucursal; quien solo tiene el permiso usa la página propia.
  const enlaceConfig = esAdmin ? `/admin/sucursales?local=${sucursal.id}&vista=cajas` : "/admin/caja/configuracion";
  const solicitado = Number((await searchParams).caja);
  const caja = disponibles.find(c => c.id === solicitado) ?? disponibles[0];
  if (!caja && activas.length) return <><PageHeader title="Caja" subtitle={sucursal.nombre} /><div className="card p-6">No tenés cajas habilitadas en esta sucursal. Pedile a administración que te habilite una.</div></>;
  if (!caja) return <><PageHeader title="Caja" subtitle={sucursal.nombre} /><div className="card p-6">Esta sucursal no tiene cajas operativas. {usuario.rol === "admin" && <Link href="/admin/sucursales" className="underline">Configurarlas en el Panel de sucursal</Link>}</div></>;
  const turno = await cajaAbierta(sucursal.id, db, caja.id);
  const [plan, traspaso, extracciones, resumen, cambios, cierrePorMotivar] = await Promise.all([
    turno ? Promise.resolve(null) : planApertura(sucursal.id, caja.id),
    turno ? traspasoPendiente(turno.id) : Promise.resolve(null),
    esAdmin ? db.select().from(cajaExtracciones).where(sql`${cajaExtracciones.turnoId} IN (SELECT id FROM caja_turnos WHERE caja_id = ${caja.id})`).orderBy(desc(cajaExtracciones.id)).limit(20) : Promise.resolve([]),
    turno ? resumenCaja(turno) : Promise.resolve(null),
    esAdmin ? db.select().from(cambiosPrecio).where(eq(cambiosPrecio.sucursalId, sucursal.id)).orderBy(desc(cambiosPrecio.id)).limit(100) : Promise.resolve([]),
    db.select({ id: cajaTurnos.id }).from(cajaTurnos).where(and(eq(cajaTurnos.cajaId, caja.id), eq(cajaTurnos.responsableUsuario, usuario.usuario), eq(cajaTurnos.estado, "cerrada"), eq(cajaTurnos.motivoCierreRequerido, true), eq(cajaTurnos.observaciones, ""))).orderBy(desc(cajaTurnos.id)).limit(1).then(r => r[0] ?? null),
  ]);
  const config = turno ? configDeTurno(turno) : null;
  const esResponsable = !!turno && (turno.responsableUsuario || turno.responsable) === (turno.responsableUsuario ? usuario.usuario : usuario.nombre);
  // El responsable solo ve el esperado si su perfil cierra con "muestra esperado y diferencia", y únicamente durante el arqueo.
  const esperadoVisible = !!turno?.arqueoEn && esResponsable && config?.modoCierre === "visible";
  const resumenVisible = esAdmin ? resumen : esperadoVisible && resumen ? { ...resumen, movimientos: [], cobros: [] } : null;
  const turnoVisible = esAdmin || !turno ? turno : { ...turno, fondoInicial: 0, fondoEsperado: null, diferenciaApertura: null, fondoContado: null, efectivoEsperado: null, efectivoContado: null, diferencia: null, resumen: null, detalleApertura: "{}", detalleCierre: "{}", perfilConfig: "{}" };
  const traspasoVisible = esAdmin || !traspaso ? traspaso : { ...traspaso, esperado: 0, contadoSalida: traspaso.salienteUsuario === usuario.usuario ? traspaso.contadoSalida : 0, detalleSalida: traspaso.detalleSalida.includes("sinConteo") ? traspaso.detalleSalida : "{}", contadoEntrada: null, detalleEntrada: null };
  // Lo que ve quien abre: si tiene que contar y, solo cuando no cuenta, el fondo fijo con el que arranca.
  const apertura = plan ? {
    requiereConteo: plan.requiereConteo,
    fondoFijo: plan.caso && !plan.requiereConteo ? plan.caso.monto : null,
    caso: plan.caso?.nombre ?? null,
    franja: plan.franja?.nombre ?? null,
    ...(esAdmin ? { fondo: plan.fondo, origen: plan.origen, aRendir: plan.aRendir, anterior: plan.anterior } : {}),
  } : null;
  const esMayorista = config?.venta === "mayorista";
  const reglas = config ? { modoCierre: config.modoCierre, mediosCierre: config.mediosCierre, traspaso: config.traspaso, olvido: config.olvido, vencido: turnoVencido(turno!), venceEn: turno!.venceEn?.toISOString() ?? null } : null;
  const bloqueada = !!reglas?.vencido && reglas.olvido !== "alerta";
  // Administración puede cobrar en el turno de cualquier responsable.
  const operando = !!turno && (esResponsable || esAdmin) && !traspaso && !turno.arqueoEn && !bloqueada;
  // Las condiciones mayoristas solo se leen cuando se opera una caja mayorista.
  const [items, stock, condiciones] = operando ? await Promise.all([db.select().from(productos).where(eq(productos.activo, true)).orderBy(asc(productos.nombre)), stockDeSucursal(sucursal.id), esMayorista ? db.select().from(productoMayorista) : Promise.resolve([])]) : [[], new Map<number, number>(), []];
  const mayorista: MayoristaPOS | null = operando && esMayorista ? { minimoCompra: config!.minimoCompra, condiciones: Object.fromEntries(condiciones.map(c => [c.productoId, { escalas: leerEscalas(c.escalas), minimo: c.minimo, unidadesBulto: c.unidadesBulto, soloBulto: c.soloBulto }])) } : null;
  const catalogo = items.map(p => ({ ...p, stock: stock.get(p.id) ?? 0 }));
  return <><div className="mb-2 hidden items-center gap-3 xl:flex"><h1 className="text-lg font-bold">Caja</h1><p className="text-sm text-slate-500">Apertura, ventas y arqueo · {sucursal.nombre}{esMayorista ? " · venta mayorista" : ""}</p>{tieneAcceso(usuario, "cajas_config") && <Link href={enlaceConfig} className="ml-auto text-sm font-medium text-navy underline">Configurar cajas</Link>}</div><nav aria-label="Cajas de la sucursal" className="mb-3 flex flex-wrap gap-2">{disponibles.map(c => <Link key={c.id} href={`/admin/caja?caja=${c.id}`} aria-current={c.id === caja.id ? "page" : undefined} className={`rounded-lg border px-4 py-2 text-sm font-semibold ${c.id === caja.id ? "border-emerald-700 bg-emerald-900 text-white" : "border-slate-200 bg-white text-slate-700"}`}>Caja {c.numero}</Link>)}{tieneAcceso(usuario, "cajas_config") && <Link href={enlaceConfig} className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 xl:hidden">Configurar cajas</Link>}</nav><CajaOperacionPanel key={`${caja.id}-${turno?.id ?? "cerrada"}`} cajaId={caja.id} apertura={apertura} reglas={reglas} cierrePorMotivarId={cierrePorMotivar?.id ?? null} traspaso={traspasoVisible} usuario={usuario.usuario} esResponsable={esResponsable} extracciones={extracciones} turno={turnoVisible} resumen={resumenVisible} cambios={cambios} sucursal={`${sucursal.nombre} · Caja ${caja.numero}`} esAdmin={esAdmin} />{operando && <Suspense fallback={<div className="card p-6">Cargando caja…</div>}><CajaPOS productos={catalogo} cajaId={caja.id} mayorista={mayorista} /></Suspense>}</>;
}
