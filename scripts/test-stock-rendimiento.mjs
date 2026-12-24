// Las versiones rápidas de stock tienen que dar exactamente lo mismo que calcular todo de cero.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
if (!process.env.TURSO_DATABASE_URL?.startsWith("file:stock-import-test-")) throw new Error("Usá pnpm test:stock-import: requiere una base temporal.");
const migracion = spawnSync(process.execPath, ["--import", "tsx", "src/db/migrate.ts"], { env: process.env, encoding: "utf8" });
assert.equal(migracion.status, 0, migracion.stderr || migracion.stdout);
const { db, client, productos, stockSucursal, stockTransito, sucursales, stockRespaldos } = await import("../src/db/index.ts");
const { eq } = await import("drizzle-orm");
const { similitud, normalizar, UMBRAL_MATCH } = await import("../src/lib/recepcion.ts");
const { buscarProductos, clasificarItem, clasificarItems, reclasificar } = await import("../src/lib/matching.ts");
const { agruparDuplicadosStock } = await import("../src/lib/duplicados-stock.ts");
const { guardarRespaldoStock } = await import("../src/lib/respaldos-stock.ts");

let semilla = 7;
const azar = n => (semilla = (semilla * 16807) % 2147483647) % n;
const PALABRAS = ["alfajor", "galletita", "gaseosa", "cola", "Ñandú", "café", "leche", "milka", "de", "la", "500", "1,5 L", "12 u", "300g", "x"];
const nombre = () => Array.from({ length: 1 + azar(6) }, () => PALABRAS[azar(PALABRAS.length)]).join(" ");
for (let i = 0; i < 400; i++) await db.insert(productos).values({ sku: i % 9 ? `P-${i}` : `R ${i % 5}`, nombre: nombre(), descripcion: i % 4 ? "" : nombre(), precioVenta: i / 7, precioCompra: 0.1 + 0.2, activo: i % 11 > 0, unidadMedida: i % 13 ? "unidad" : "kg", stock: 0.3 });
await client.execute("insert into stock_sucursal (producto_id, sucursal_id, cantidad) select id, (select min(id) from sucursales), id / 3.0 from productos");
await client.execute("update productos set creado_en = null, descripcion = null, imagen = 'a\"b\\c' where id = 3");

// Buscador: igual que recorrer y normalizar el catálogo entero, también después de cada cambio.
const buscarDeCero = async q => {
  const n = normalizar(q);
  return (await db.select().from(productos).where(eq(productos.activo, true)).orderBy(productos.id)).map(p => {
    const [a, b, c] = [p.nombre, p.descripcion ?? "", p.sku].map(normalizar);
    const s = Math.max(similitud(q, p.nombre), similitud(q, p.descripcion ?? ""), c === n ? 1 : 0, a.startsWith(n) || c.startsWith(n) ? UMBRAL_MATCH + 0.2 : 0, a.includes(n) || b.includes(n) || c.includes(n) ? 0.65 : 0);
    return { id: p.id, nombre: p.nombre, sku: p.sku, score: Math.round(s * 100) / 100, descripcion: p.descripcion, unidadMedida: p.unidadMedida, precioCompra: p.precioCompra, precioVenta: p.precioVenta };
  }).filter(c => c.score > 0.15).sort((a, b) => b.score - a.score).slice(0, 12);
};
const igual = async () => { for (const q of ["alfajor", "GAL milka 300 g", "R 2", "p-1", "cafe de la", "zzz"]) assert.deepEqual(await buscarProductos(q), await buscarDeCero(q), q); };
await igual();
for (const cambio of [
  "update productos set nombre = 'Alfajor Único' where id = 10",
  "update productos set activo = 0 where id = 12",
  "update productos set activo = 1 where id = 1",
  "update productos set precio_venta = 77, stock = 5 where id = 20",
  "insert into productos (sku, nombre) values ('NUEVO', 'alfajor recién cargado')",
  "delete from stock_sucursal where producto_id = 30", "delete from productos where id = 30",
  "update app_revision set version = 1", // base restaurada a una versión anterior
]) { await client.execute(cambio); await igual(); }
// Pedidos simultáneos con cambios en el medio no dejan datos viejos.
await Promise.all(Array.from({ length: 8 }, async (_, i) => { await client.execute(`update productos set nombre = 'simultaneo ${i}' where id = ${40 + i}`); await buscarProductos("simultaneo"); }));
await igual();

const catalogo = await db.select().from(productos).where(eq(productos.activo, true)).orderBy(productos.id);
const items = Array.from({ length: 60 }, (_, i) => ({ descripcion: nombre(), codigo: i % 3 ? "" : `P-${i}`, cantidad: 1, precioUnit: 1 }));
for (const opciones of [{}, { codigoProveedor: true }]) {
  assert.deepEqual(await clasificarItems(items, opciones), items.map(i => clasificarItem(i, catalogo, opciones)));
  assert.deepEqual(await reclasificar(items[1], opciones), clasificarItem(items[1], catalogo, opciones));
}

// Duplicados: los mismos grupos que comparar todos contra todos.
const norm = v => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
const parecidos = (a, b) => {
  const [pa, pb] = [a, b].map(v => norm(v).split(" ").filter(Boolean).sort());
  if (pa.length < 2 || pb.length < 2) return norm(a) === norm(b);
  if (pa.join(" ") === pb.join(" ")) return true;
  const [aa, bb] = [new Set(pa), new Set(pb)], comunes = [...aa].filter(p => bb.has(p)).length;
  return comunes >= 2 && comunes / new Set([...aa, ...bb]).size >= 0.8;
};
for (let vuelta = 0; vuelta < 12; vuelta++) {
  const ps = Array.from({ length: 150 }, (_, id) => ({ id: id + 1, sku: "", nombre: Array.from({ length: 1 + azar(9) }, () => `w${azar(vuelta + 4)}`).join(" ") }));
  const grupo = ps.map((_, i) => i);
  for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) if (parecidos(ps[i].nombre, ps[j].nombre)) { const [de, a] = [grupo[j], grupo[i]]; grupo.forEach((g, k) => { if (g === de) grupo[k] = a; }); }
  const esperado = [...new Set(grupo)].map(g => ps.filter((_, i) => grupo[i] === g).map(p => p.id)).filter(ids => ids.length > 1);
  const orden = grupos => grupos.map(ids => ids.join()).sort();
  assert.deepEqual(orden(agruparDuplicadosStock(ps).map(g => g.ids)), orden(esperado));
}

// Respaldo: idéntico, dato por dato, a leer las tablas y serializarlas.
const id = await db.transaction(tx => guardarRespaldoStock(tx, "prueba", "x"));
const [respaldo] = await db.select().from(stockRespaldos).where(eq(stockRespaldos.id, id));
const leido = JSON.parse(respaldo.datos), plano = v => JSON.parse(JSON.stringify(v));
const [p, s, t, u] = [await db.select().from(productos), await db.select().from(stockSucursal), await db.select().from(stockTransito), await db.select().from(sucursales)];
assert.deepEqual({ ...leido, fecha: "" }, plano({ version: 1, fecha: "", productos: p, stockSucursal: s, stockTransito: t, sucursales: u, carga: null }));
assert.equal(respaldo.productos, p.length);
console.log("Rendimiento de stock: buscador, clasificación, duplicados y respaldo dan el mismo resultado que el cálculo completo.");
