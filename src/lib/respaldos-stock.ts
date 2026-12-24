import { db, productos, stockSucursal, stockTransito, sucursales, compras, compraLineas, compraItems, compraHistorial, diferenciasPrecios, stockRespaldos } from "@/db";
import { eq, getTableColumns, sql, type SQL } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * La tabla entera como JSON, armado por la base. Traer las filas para
 * serializarlas acá tardaba casi un segundo con la base bloqueada. El contenido
 * es el mismo: nombres del esquema, booleanos, fechas ISO y decimales exactos.
 */
function tablaJson(tabla: SQLiteTable & { id: unknown }): SQL {
  const campos = Object.entries(getTableColumns(tabla)).map(([nombre, col]) => {
    const tipo = col.getSQLType();
    const valor = col.dataType === "boolean" ? sql`json(case when ${col} is null then 'null' when ${col} = 1 then 'true' else 'false' end)`
      : col.dataType === "date" ? sql`strftime('%Y-%m-%dT%H:%M:%S.000Z', ${col}, 'unixepoch')`
      : tipo === "real" ? sql`json(coalesce(printf('%!.17g', ${col}), 'null'))`
      : sql`${col}`;
    return sql`${sql.raw(`'${nombre}'`)}, ${valor}`;
  });
  return sql`(select json_group_array(json_object(${sql.join(campos, sql`, `)})) from ${tabla})`;
}

export async function guardarRespaldoStock(tx: Tx, motivo: string, usuarioNombre: string, compraId: number | null = null) {
  const carga = compraId === null ? null : {
    compra: (await tx.select().from(compras).where(eq(compras.id, compraId)))[0],
    lineas: await tx.select().from(compraLineas).where(eq(compraLineas.compraId, compraId)),
    items: await tx.select().from(compraItems).where(eq(compraItems.compraId, compraId)),
    historial: await tx.select().from(compraHistorial).where(eq(compraHistorial.compraId, compraId)),
    diferenciasPrecios: await tx.select().from(diferenciasPrecios).where(eq(diferenciasPrecios.compraId, compraId)),
  };
  const datos = sql<string>`json_object('version', 1, 'fecha', ${new Date().toISOString()}, 'productos', ${tablaJson(productos)}, 'stockSucursal', ${tablaJson(stockSucursal)}, 'stockTransito', ${tablaJson(stockTransito)}, 'sucursales', ${tablaJson(sucursales)}, 'carga', json(${JSON.stringify(carga)}))`;
  const [respaldo] = await tx.insert(stockRespaldos).values({ motivo, usuarioNombre, compraId, productos: sql`(select count(*) from ${productos})`, datos }).returning({ id: stockRespaldos.id });
  return respaldo.id;
}
