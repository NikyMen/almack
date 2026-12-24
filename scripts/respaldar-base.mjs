// Copia la base configurada (Turso o archivo) a un archivo SQLite local y la verifica.
// Uso: node --env-file=.env.production scripts/respaldar-base.mjs <destino.db>
// Solo lee la base de origen. No pisa un respaldo existente.
import { chmodSync, closeSync, openSync, statSync } from "node:fs";
import { createClient } from "@libsql/client";

const destino = process.argv[2];
const url = process.env.TURSO_DATABASE_URL?.trim();
if (!destino || !url) throw new Error("Indicá el archivo de destino y cargá TURSO_DATABASE_URL con --env-file.");
closeSync(openSync(destino, "wx", 0o600)); // falla si ya existe

const origen = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN?.trim(), intMode: "bigint" });
const copia = createClient({ url: `file:${destino}`, intMode: "bigint" });
const id = nombre => `"${String(nombre).replaceAll('"', '""')}"`;
const esquema = (await origen.execute("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'libsql_%'")).rows;
const tablas = esquema.filter(o => o.type === "table");
if (!tablas.length) throw new Error("La base de origen no tiene tablas.");
await copia.execute("PRAGMA foreign_keys = OFF");
await copia.execute("PRAGMA synchronous = OFF"); // si se corta, se descarta y se repite
for (const t of tablas) await copia.execute(String(t.sql));

async function guardar(tabla, columnas, valores) {
  // Varias filas por sentencia, sin pasar el límite de parámetros de SQLite.
  const porTanda = Math.max(1, Math.floor(900 / columnas.length)), tandas = [];
  const hueco = `(${columnas.map(() => "?").join(", ")})`;
  for (let i = 0; i < valores.length; i += porTanda) {
    const parte = valores.slice(i, i + porTanda);
    tandas.push({ sql: `INSERT INTO ${id(tabla)} (${columnas.map(id).join(", ")}) VALUES ${parte.map(() => hueco).join(", ")}`, args: parte.flat() });
  }
  await copia.batch(tandas, "write");
}

// Avanza con cada escritura de la app: sirve para saber si la base cambió durante la copia.
const revision = async () => tablas.some(t => t.name === "app_revision")
  ? String((await origen.execute("SELECT version FROM app_revision WHERE id = 1")).rows[0]?.version) : null;

const antes = await revision();
const filas = new Map();
for (const t of tablas) {
  // De a páginas: Turso rechaza respuestas muy grandes. Los respaldos de stock pesan varios MB cada uno.
  let desde = null, total = 0, pagina = t.name === "stock_respaldos" ? 1 : 2000;
  for (;;) {
    let r;
    try {
      r = await origen.execute({ sql: `SELECT rowid AS __fila, * FROM ${id(t.name)} ${desde === null ? "" : "WHERE rowid > ?"} ORDER BY rowid LIMIT ${pagina}`, args: desde === null ? [] : [desde] });
    } catch (error) {
      if (pagina === 1 || !/too large|too big/i.test(String(error?.message))) throw error;
      pagina = Math.max(1, Math.floor(pagina / 5));
      continue;
    }
    if (!r.rows.length) break;
    desde = r.rows.at(-1)[0];
    total += r.rows.length;
    await guardar(t.name, r.columns.slice(1), r.rows.map(f => r.columns.slice(1).map((_, c) => f[c + 1])));
    if (r.rows.length < pagina) break;
  }
  filas.set(t.name, total);
}
for (const o of esquema.filter(o => o.type !== "table")) await copia.execute(String(o.sql));

// Contadores de AUTOINCREMENT: sin esto, una base restaurada podría reutilizar IDs borrados.
if (tablas.some(t => /autoincrement/i.test(String(t.sql)))) {
  const contadores = (await origen.execute("SELECT name, seq FROM sqlite_sequence")).rows.filter(c => filas.has(c.name));
  await copia.batch(["DELETE FROM sqlite_sequence", ...contadores.map(c => ({ sql: "INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)", args: [c.name, c.seq] }))], "write");
}

for (const [tabla, esperadas] of filas) {
  const n = Number((await copia.execute(`SELECT count(*) AS n FROM ${id(tabla)}`)).rows[0].n);
  if (n !== esperadas) throw new Error(`La tabla ${tabla} quedó con ${n} filas de ${esperadas}.`);
}
const estado = (await copia.execute("PRAGMA integrity_check")).rows[0][0];
if (estado !== "ok") throw new Error(`El respaldo no pasó el control: ${estado}`);
const cambio = antes !== await revision();
copia.close(); origen.close();
chmodSync(destino, 0o600);
console.log(`Respaldo OK: ${destino} · ${filas.size} tablas · ${[...filas.values()].reduce((a, b) => a + b, 0)} filas · ${(statSync(destino).size / 1024 / 1024).toFixed(1)} MB`);
if (cambio) console.warn("Atención: hubo escrituras durante la copia. Para un respaldo exacto, repetilo con el local cerrado.");
