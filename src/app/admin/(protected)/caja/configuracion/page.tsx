import Link from "next/link";
import { desc } from "drizzle-orm";
import { db, cajaConfigAuditoria } from "@/db";
import { requireAcceso } from "@/lib/auth";
import { getContextoSucursal } from "@/lib/sucursal";
import { datosConfiguracionCajas } from "@/lib/caja-configuracion";
import { ConfiguracionCajas } from "@/components/configuracion-cajas";

const fecha = (value: Date | null) => value ? new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(value) : "—";

// Atajo para quien tiene el permiso "Configurar cajas" sin ser administrador: la misma
// configuración que el Panel de sucursal, limitada a su sucursal.
export default async function ConfiguracionCajasPage() {
  const usuario = await requireAcceso("cajas_config");
  const { lista } = await getContextoSucursal();
  const [datos, auditoria] = await Promise.all([
    datosConfiguracionCajas(lista.map(s => s.id)),
    db.select().from(cajaConfigAuditoria).orderBy(desc(cajaConfigAuditoria.id)).limit(20),
  ]);
  const nombrePerfil = (id: number | null) => datos.perfiles.find(p => p.id === id)?.nombre ?? "—";
  const nombreCaja = (id: number) => datos.cajas.find(c => c.id === id)?.nombre ?? `Caja #${id}`;
  const nombreMiembro = (id: number) => datos.miembros.find(m => m.id === id)?.nombre ?? `#${id}`;
  const describir = (a: typeof auditoria[number]) => {
    try {
      const nuevo = JSON.parse(a.nuevo), anterior = JSON.parse(a.anterior ?? "{}");
      if (a.entidad === "caja") return `${nombreCaja(a.entidadId)}: ${nombrePerfil(anterior.perfilId ?? null)} → ${nombrePerfil(nuevo.perfilId)}`;
      if (a.entidad === "caja_accesos") return `${nombreCaja(a.entidadId)}: acceso de ${nuevo.usuarioIds.length ? nuevo.usuarioIds.map(nombreMiembro).join(", ") : "todos los miembros con permiso de Caja"}`;
      if (nuevo.eliminado) return `Perfil eliminado: ${anterior.nombre ?? a.entidadId}`;
      return `${a.anterior ? "Perfil modificado" : "Perfil creado"}: ${nuevo.nombre}`;
    } catch { return `${a.entidad} #${a.entidadId}`; }
  };
  return <main className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-xl font-bold text-navy">Configurar cajas</h1><p className="text-sm text-slate-500">Perfil y miembros con acceso de cada caja. Los cambios de perfil aplican desde la próxima apertura.</p></div><div className="flex gap-2">{usuario.rol === "admin" && <Link href="/admin/sucursales" className="btn-ghost">Panel de sucursal</Link>}<Link href="/admin/caja" className="btn-ghost">Volver a caja</Link></div></div>
    <ConfiguracionCajas {...datos} />
    <section className="card p-4">
      <h2 className="mb-2 font-semibold text-navy">Últimos cambios de configuración</h2>
      {auditoria.length === 0 ? <p className="text-sm text-slate-500">Todavía no hay cambios registrados.</p> : <ul className="space-y-1 text-sm">{auditoria.map(a => <li key={a.id} className="border-b border-slate-100 py-1.5">{fecha(a.fecha)} · {a.usuario} · {describir(a)}</li>)}</ul>}
    </section>
  </main>;
}
