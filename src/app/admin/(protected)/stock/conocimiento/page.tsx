import Link from "next/link";
import { and, asc, count, desc, eq, like, or, sql } from "drizzle-orm";
import { db, productos, proveedores, proveedorFormatos, stockConocimiento } from "@/db";
import { requireAcceso } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { StockConocimiento } from "@/components/stock-conocimiento";

const POR_PAGINA = 50;

export default async function ConocimientoPage({ searchParams }: { searchParams: Promise<{ vista?: string; proveedor?: string; q?: string; origen?: string; estado?: string; pagina?: string }> }) {
  await requireAcceso("compras");
  const p = await searchParams;
  const vista = p.vista === "formatos" ? "formatos" : "reglas";
  const proveedorId = Number(p.proveedor) > 0 ? Number(p.proveedor) : null;
  const q = (p.q ?? "").trim().slice(0, 80);
  const origen = p.origen === "manual" || p.origen === "aprendida" ? p.origen : "";
  const estado = p.estado === "inactivas" ? "inactivas" : p.estado === "todas" ? "todas" : "activas";
  const numero = Number(p.pagina);
  const pedida = Number.isSafeInteger(numero) && numero > 0 ? numero : 1;
  const patron = `%${q.toLowerCase().replace(/[%_\\]/g, "")}%`;

  const listaProveedores = await db.select({ id: proveedores.id, nombre: proveedores.nombre }).from(proveedores).where(eq(proveedores.activo, true)).orderBy(asc(proveedores.nombre));

  if (vista === "formatos") {
    const filtro = and(eq(proveedorFormatos.clase, "comprobante"), proveedorId ? eq(proveedorFormatos.proveedorId, proveedorId) : undefined,
      q ? or(like(sql`lower(${proveedorFormatos.nombre})`, patron), like(sql`lower(${proveedorFormatos.instrucciones})`, patron)) : undefined);
    const [{ total }] = await db.select({ total: count() }).from(proveedorFormatos).where(filtro);
    const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
    const pagina = Math.min(pedida, paginas);
    const formatos = await db.select({ formato: proveedorFormatos, proveedor: proveedores.nombre }).from(proveedorFormatos)
      .innerJoin(proveedores, eq(proveedores.id, proveedorFormatos.proveedorId)).where(filtro)
      .orderBy(asc(proveedores.nombre), asc(proveedorFormatos.nombre)).limit(POR_PAGINA).offset((pagina - 1) * POR_PAGINA);
    return <Pantalla>
      <StockConocimiento vista="formatos" proveedores={listaProveedores} filtros={{ proveedorId, q, origen, estado }} total={total} pagina={pagina} paginas={paginas}
        formatos={formatos.map(f => ({ ...f.formato, proveedor: f.proveedor, ultimoUsoEn: f.formato.ultimoUsoEn?.toISOString() ?? null, actualizadoEn: f.formato.actualizadoEn?.toISOString() ?? null }))} reglas={[]} />
    </Pantalla>;
  }

  const filtro = and(
    proveedorId ? eq(stockConocimiento.proveedorId, proveedorId) : undefined,
    origen ? eq(stockConocimiento.origen, origen) : undefined,
    estado === "todas" ? undefined : eq(stockConocimiento.activa, estado === "activas"),
    q ? or(like(sql`lower(${stockConocimiento.descripcionOrigen})`, patron), like(sql`lower(${stockConocimiento.codigoOrigen})`, patron), like(sql`lower(${productos.nombre})`, patron), like(sql`lower(${productos.sku})`, patron)) : undefined,
  );
  const [{ total }] = await db.select({ total: count() }).from(stockConocimiento).innerJoin(productos, eq(productos.id, stockConocimiento.productoId)).where(filtro);
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const pagina = Math.min(pedida, paginas);
  const reglas = await db.select({ regla: stockConocimiento, proveedor: proveedores.nombre, producto: productos.nombre, sku: productos.sku, productoActivo: productos.activo })
    .from(stockConocimiento).innerJoin(productos, eq(productos.id, stockConocimiento.productoId)).innerJoin(proveedores, eq(proveedores.id, stockConocimiento.proveedorId))
    .where(filtro).orderBy(desc(stockConocimiento.actualizadoEn), desc(stockConocimiento.id)).limit(POR_PAGINA).offset((pagina - 1) * POR_PAGINA);
  return <Pantalla>
    <StockConocimiento vista="reglas" proveedores={listaProveedores} filtros={{ proveedorId, q, origen, estado }} total={total} pagina={pagina} paginas={paginas} formatos={[]}
      reglas={reglas.map(r => ({ ...r.regla, proveedor: r.proveedor, producto: r.producto, sku: r.sku, productoActivo: r.productoActivo,
        ultimoUsoEn: r.regla.ultimoUsoEn?.toISOString() ?? null, creadoEn: r.regla.creadoEn?.toISOString() ?? null, actualizadoEn: r.regla.actualizadoEn?.toISOString() ?? null }))} />
  </Pantalla>;
}

function Pantalla({ children }: { children: React.ReactNode }) {
  return <>
    <Link href="/admin/stock/carga" className="btn-ghost mb-4">← Carga de stock</Link>
    <PageHeader title="Base de conocimiento" subtitle="Reglas y formatos de comprobante por proveedor que se aplican al cargar stock desde una foto." />
    {children}
  </>;
}
