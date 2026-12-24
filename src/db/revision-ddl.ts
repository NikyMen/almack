import type { Client } from "@libsql/client";

// Registro de cambios de la base. Cada escritura avanza `app_revision` y deja
// anotado en qué tabla fue; las que afectan al catálogo de la caja anotan
// además el producto. Así cada pantalla se refresca solo por lo que muestra y
// la caja pide solo los productos que cambiaron desde su última versión.
export const revisionDDL = [
  `CREATE TABLE IF NOT EXISTS app_revision (id INTEGER PRIMARY KEY CHECK(id = 1), version INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS revision_tablas (tabla TEXT PRIMARY KEY, version INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS revision_productos (producto_id INTEGER PRIMARY KEY, version INTEGER NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS idx_revision_productos_version ON revision_productos(version)`,
  `INSERT OR IGNORE INTO app_revision (id, version) VALUES (1, 0)`,
];

const SIN_SEGUIMIENTO = ["app_revision", "revision_tablas", "revision_productos", "caja_intentos", "caja_seguridad"];
const COLUMNA_PRODUCTO: Record<string, string> = { productos: "id", stock_sucursal: "producto_id", producto_mayorista: "producto_id" };
const VERSION = "(SELECT version FROM app_revision WHERE id = 1)";

/** Crea los triggers de todas las tablas. Se puede repetir: reemplaza los anteriores. */
export async function instalarRevision(client: Client) {
  await client.batch(revisionDDL, "write");
  const { rows } = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
  const sentencias: string[] = [];
  for (const tabla of rows.map(r => String(r.name)).filter(t => !SIN_SEGUIMIENTO.includes(t))) {
    const id = tabla.replaceAll('"', '""'), texto = tabla.replaceAll("'", "''");
    sentencias.push(`INSERT OR IGNORE INTO revision_tablas (tabla, version) VALUES ('${texto}', ${VERSION})`);
    for (const operacion of ["INSERT", "UPDATE", "DELETE"]) {
      const nombre = `"rev_${id}_${operacion.toLowerCase()}"`;
      const columna = COLUMNA_PRODUCTO[tabla];
      const producto = columna
        ? ` INSERT INTO revision_productos (producto_id, version) VALUES (${operacion === "DELETE" ? "OLD" : "NEW"}.${columna}, ${VERSION}) ON CONFLICT(producto_id) DO UPDATE SET version = excluded.version;`
        : "";
      sentencias.push(`DROP TRIGGER IF EXISTS ${nombre}`);
      sentencias.push(`CREATE TRIGGER ${nombre} AFTER ${operacion} ON "${id}" BEGIN UPDATE app_revision SET version = version + 1 WHERE id = 1; UPDATE revision_tablas SET version = ${VERSION} WHERE tabla = '${texto}';${producto} END`);
    }
  }
  // Todo junto: la app en marcha nunca ve la base a medio cambiar.
  await client.batch(sentencias, "write");
}
