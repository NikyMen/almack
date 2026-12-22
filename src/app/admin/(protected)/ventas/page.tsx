import { BarChart3, History, TicketPercent, Vault } from "lucide-react";
import { SectionCards } from "@/components/section-cards";
import { requireAcceso } from "@/lib/auth";
import { PageHeader } from "@/components/ui";

export default async function VentasPage() {
  const usuario = await requireAcceso("ventas");
  return <><PageHeader title="Ventas" subtitle="Elegí qué querés consultar o configurar." /><SectionCards items={[
    ...(usuario.rol === "admin" ? [{ href: "/admin/ventas/metricas", title: "Métricas de ventas", description: "Ventas por local, caja y categoría, productos con más ganancia y stock sin movimiento.", icon: BarChart3 }] : []),
    ...(usuario.rol === "admin" ? [{ href: "/admin/ventas/historial", title: "Ventas históricas", description: "Consultá todas las operaciones por fecha, sucursal y usuario.", icon: History }] : []),
    ...(usuario.rol === "admin" ? [{ href: "/admin/caja/historial", title: "Historial de apertura y cierre de caja", description: "Revisá quién abrió y cerró cada caja, con sus conteos y ventas.", icon: Vault }] : []),
    ...(usuario.rol === "admin" ? [{ href: "/admin/ventas/promociones", title: "Promociones", description: "Configurá descuentos, combos y sus fechas de vigencia.", icon: TicketPercent }] : []),
  ]} />{usuario.rol !== "admin" && <div className="card p-5 text-sm text-slate-600">Los reportes y totales de ventas son exclusivos de administración. Para cobrar, usá la caja asignada a tu usuario.</div>}</>;
}
