import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { db, cajas, cajaPerfiles, cajaAccesos, usuarios, sucursales } from "@/db";
import { leerConfigCaja } from "@/lib/caja-config";
import { parsePermisos } from "@/lib/permisos";
import type { CajaConfigurable, MiembroCaja, PerfilCaja } from "@/components/configuracion-cajas";

// Perfiles, cajas (con su perfil y sus miembros habilitados) y miembros de las sucursales pedidas.
export async function datosConfiguracionCajas(sucursalIds: number[], soloActivas = false) {
  const [perfiles, listaCajas, locales] = await Promise.all([
    db.select().from(cajaPerfiles).orderBy(desc(cajaPerfiles.porDefecto), asc(cajaPerfiles.nombre)),
    sucursalIds.length ? db.select().from(cajas).where(and(inArray(cajas.sucursalId, sucursalIds), soloActivas ? eq(cajas.activa, true) : undefined)).orderBy(asc(cajas.sucursalId), asc(cajas.numero)) : Promise.resolve([]),
    sucursalIds.length ? db.select({ id: sucursales.id, nombre: sucursales.nombre }).from(sucursales).where(inArray(sucursales.id, sucursalIds)) : Promise.resolve([]),
  ]);
  const [accesos, miembros] = await Promise.all([
    listaCajas.length ? db.select().from(cajaAccesos).where(inArray(cajaAccesos.cajaId, listaCajas.map(c => c.id))) : Promise.resolve([]),
    sucursalIds.length ? db.select({ id: usuarios.id, nombre: usuarios.nombre, usuario: usuarios.usuario, sucursalId: usuarios.sucursalId, permisos: usuarios.permisos }).from(usuarios).where(and(eq(usuarios.rol, "miembro"), eq(usuarios.activo, true), inArray(usuarios.sucursalId, sucursalIds))).orderBy(asc(usuarios.nombre)) : Promise.resolve([]),
  ]);
  const porDefecto = perfiles.find(p => p.porDefecto) ?? perfiles[0];
  const perfilesVista: PerfilCaja[] = perfiles.map(p => ({ id: p.id, nombre: p.nombre, porDefecto: p.porDefecto, config: leerConfigCaja(p.config), cajas: listaCajas.filter(c => (c.perfilId ?? porDefecto?.id) === p.id).length }));
  const cajasVista: CajaConfigurable[] = listaCajas.map(c => ({
    id: c.id, sucursalId: c.sucursalId, numero: c.numero,
    nombre: `${locales.find(s => s.id === c.sucursalId)?.nombre ?? "Sucursal"} · Caja ${c.numero}${c.activa ? "" : " (inactiva)"}`,
    perfilId: c.perfilId ?? porDefecto?.id ?? null,
    accesos: accesos.filter(a => a.cajaId === c.id).map(a => a.usuarioId),
  }));
  const miembrosVista: MiembroCaja[] = miembros.map(m => ({ id: m.id, nombre: m.nombre, usuario: m.usuario, sucursalId: m.sucursalId!, conPermiso: parsePermisos(m.permisos).includes("caja") }));
  return { perfiles: perfilesVista, cajas: cajasVista, miembros: miembrosVista };
}
