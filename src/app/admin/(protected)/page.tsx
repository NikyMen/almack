import { getMetricas } from "@/lib/queries";
import { requireAcceso } from "@/lib/auth";
import { getContextoSucursal } from "@/lib/sucursal";
import { PanelPersonalizable } from "@/components/panel-personalizable";
import { ResumenControlCaja } from "@/components/control-caja";
import { procesarCajasVencidas } from "@/lib/caja";
import { contarAlertas, contarRendiciones, listarAlertas, listarRendiciones } from "@/lib/caja-control";

export default async function Panel() {
  const usuario = await requireAcceso("panel");
  if (usuario.rol !== "admin") return <div className="card p-6 text-sm text-slate-600">Los indicadores de ventas y dinero están disponibles solo para administración. Usá Caja para operar tu turno.</div>;
  const contexto = await getContextoSucursal();
  await procesarCajasVencidas();
  const sucursalId = contexto.activaId;
  const [metricas, { alertas }, totalAlertas, { rendiciones }, totalRendiciones] = await Promise.all([
    getMetricas(contexto.activaId),
    listarAlertas({ sucursalId, estado: "pendientes" }, 5),
    contarAlertas({ sucursalId, estado: "pendientes" }),
    listarRendiciones({ sucursalId }, 5),
    contarRendiciones(sucursalId),
  ]);
  return <PanelPersonalizable metricas={metricas} sucursales={contexto.lista.map(s => ({ id: s.id, nombre: s.nombre }))} activaId={contexto.activaId} administrador={usuario.rol === "admin"} usuarioId={usuario.id} controlCaja={<ResumenControlCaja alertas={alertas} totalAlertas={totalAlertas} rendiciones={rendiciones} totalRendiciones={totalRendiciones} />} />;
}
