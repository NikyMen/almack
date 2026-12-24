import { Suspense } from "react";
import Link from "next/link";
import { db, cajas, cajaTurnos } from "@/db";
import { and, asc, eq } from "drizzle-orm";
import { requireAcceso } from "@/lib/auth";
import { tieneAcceso } from "@/lib/permisos";
import { getContextoSucursal } from "@/lib/sucursal";
import { cajaAbierta, configDeTurno, cajasConAcceso, estadoCaja } from "@/lib/caja";
import { operaTurno } from "@/lib/caja-sync";
import { PageHeader } from "@/components/ui";
import { CajaPOS } from "@/components/caja-pos";
import { EstadoCaja } from "@/components/estado-caja";
import { CajaOperacionPanel } from "@/components/caja-operacion-panel";
export default async function CajaPage({ searchParams }: { searchParams: Promise<{ caja?: string }> }) {
  const usuario = await requireAcceso("caja");
  const contexto = await getContextoSucursal();
  const sucursal = contexto.activa ?? contexto.lista[0];
  if (!sucursal) return <><PageHeader title="Caja" subtitle="Apertura y ventas" /><div className="card p-6">Creá una sucursal desde el selector de locales antes de abrir la caja.</div></>;
  const esAdmin = usuario.rol === "admin";
  const [activas, habilitadas, aCargo] = await Promise.all([
    db.select().from(cajas).where(and(eq(cajas.sucursalId, sucursal.id), eq(cajas.activa, true))).orderBy(asc(cajas.numero)),
    cajasConAcceso(sucursal.id, esAdmin ? undefined : usuario.id),
    // Quien tiene una caja a cargo la sigue viendo para poder cerrarla aunque le quiten el acceso.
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
  const config = turno ? configDeTurno(turno) : null;
  // Administración puede cobrar y cerrar en el turno de cualquier responsable.
  const operando = !!turno && operaTurno(turno, usuario);
  const esMayorista = config?.venta === "mayorista";
  // El catálogo no viaja con la página: lo pide CajaPOS una sola vez por turno.
  // Solo administración ve el estado: el efectivo esperado condicionaría el conteo del cierre.
  const estado = operando && esAdmin ? await estadoCaja(turno) : null;
  const puedeConfigurar = tieneAcceso(usuario, "cajas_config");
  return <><div className="relative mb-3"><div className="mb-2 hidden items-center gap-3 xl:flex"><h1 className="text-lg font-bold">Caja</h1><p className="text-sm text-slate-500">{sucursal.nombre}{esMayorista ? " · venta mayorista" : ""}</p>{puedeConfigurar && <Link href={enlaceConfig} className="ml-auto text-sm font-medium text-navy underline">Configurar cajas</Link>}</div><nav aria-label="Cajas de la sucursal" className="flex flex-wrap gap-2">{disponibles.map(c => <Link key={c.id} href={`/admin/caja?caja=${c.id}`} aria-current={c.id === caja.id ? "page" : undefined} className={`rounded-lg border px-4 py-2 text-sm font-semibold ${c.id === caja.id ? "border-emerald-700 bg-emerald-900 text-white" : "border-slate-200 bg-white text-slate-700"}`}>Caja {c.numero}</Link>)}{puedeConfigurar && <Link href={enlaceConfig} className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 xl:hidden">Configurar cajas</Link>}{estado && turno && <EstadoCaja key={turno.id} turnoId={turno.id} inicial={estado} />}</nav></div><CajaOperacionPanel key={`${caja.id}-${turno?.id ?? "cerrada"}`} cajaId={caja.id} turno={turno ? { id: turno.id, responsable: turno.responsable } : null} titulo={`${sucursal.nombre} · Caja ${caja.numero}`} puedeCerrar={operando} />{operando && <Suspense fallback={<div className="card p-6">Cargando caja…</div>}><CajaPOS key={turno.id} cajaId={caja.id} turnoId={turno.id} minimoCompra={esMayorista ? config!.minimoCompra : null} /></Suspense>}</>;
}
