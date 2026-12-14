import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { and, eq } from "drizzle-orm";

if (!process.env.TURSO_DATABASE_URL?.startsWith("file:conocimiento-test-")) throw new Error("Se requiere una base temporal.");
const migration = spawnSync(process.execPath, ["--import", "tsx", "src/db/migrate.ts"], { env: process.env, encoding: "utf8" });
assert.equal(migration.status, 0, migration.stderr || migration.stdout);
const { db, client, productos, proveedores, compras, compraLineas, stockConocimiento, stockSucursal } = await import("../src/db/index.ts");
const { clasificarConReglas, claveRenglon, aplicarFactor, validarFactor } = await import("../src/lib/conocimiento-stock.ts");
const { confirmarStockEnTransaccion } = await import("../src/lib/confirmar-stock.ts");
const { leerRemitoTexto } = await import("../src/lib/ai.ts");

// --- Claves y bultos -------------------------------------------------------
assert.equal(claveRenglon(" AB-12 ", "lo que sea"), "c:ab-12");
assert.equal(claveRenglon("", "Gall. Traviata  X3"), "d:gall traviata x3");
assert.equal(claveRenglon("", "  "), null);
assert.deepEqual(aplicarFactor(2, 1200, 12), { cantidad: 24, precioUnit: 100 });
assert.equal(validarFactor(12, "unidad"), null);
assert.match(validarFactor(1.5, "unidad"), /entero/);
assert.equal(validarFactor(0.5, "kg"), null);
assert.match(validarFactor(0, "unidad"), /mayores a cero/);

// --- Datos ------------------------------------------------------------------
const sucursalId = Number((await client.execute("SELECT id FROM sucursales LIMIT 1")).rows[0].id);
const [provA] = await db.insert(proveedores).values({ nombre: "Distribuidora A" }).returning();
const [provB] = await db.insert(proveedores).values({ nombre: "Distribuidora B" }).returning();
const [galletitas] = await db.insert(productos).values({ sku: "GAL-303", nombre: "Galletitas Traviata 303 g", precioCompra: 90, precioVenta: 180 }).returning();
const [gaseosa] = await db.insert(productos).values({ sku: "779000111", nombre: "Gaseosa Cola 1,5 L", precioCompra: 1000, precioVenta: 2000 }).returning();
const usuario = { id: 0, nombre: "Tester" };

async function cargar(proveedorId, items, decidir = l => l) {
  const [compra] = await db.insert(compras).values({ proveedor: "x", proveedorId, sucursalId }).returning();
  const clasificadas = await clasificarConReglas(items, proveedorId);
  await db.insert(compraLineas).values(clasificadas.map(it => decidir({
    compraId: compra.id, descripcion: it.descripcion, codigo: it.codigo, cantidad: it.cantidad, precioUnit: it.precioUnit,
    unidadMedida: it.unidadMedida ?? "unidad", productoId: it.productoId, estado: it.estado, candidatos: JSON.stringify(it.candidatos),
    confirmado: it.estado !== "duda", descripcionOriginal: it.descripcionOriginal, codigoOriginal: it.codigoOriginal,
    cantidadOriginal: it.cantidadOriginal, precioOriginal: it.precioOriginal, reglaId: it.reglaId, factor: it.factor,
  }, it)));
  return { compra, clasificadas };
}

async function confirmar(compra) {
  const pendientes = await db.select().from(compraLineas).where(and(eq(compraLineas.compraId, compra.id), eq(compraLineas.aplicado, false))).orderBy(compraLineas.id);
  const impactos = [];
  for (const l of pendientes) {
    if (l.productoId === null) { impactos.push({ lineaId: l.id, nombre: l.descripcion, codigo: l.codigo, stockAnterior: 0, stockNuevo: l.cantidad, costoAnterior: 0, costoNuevo: l.precioUnit, ventaAnterior: 0, porcentaje: null, sugerido: null }); continue; }
    const [p] = await db.select().from(productos).where(eq(productos.id, l.productoId));
    const [local] = await db.select().from(stockSucursal).where(and(eq(stockSucursal.productoId, p.id), eq(stockSucursal.sucursalId, sucursalId)));
    const anterior = local?.cantidad ?? 0;
    const ultima = (await client.execute({ sql: "SELECT precio_unit FROM compra_items WHERE producto_id = ? AND precio_unit > 0 ORDER BY id DESC LIMIT 1", args: [p.id] })).rows[0];
    impactos.push({ lineaId: l.id, nombre: p.nombre, codigo: p.sku, stockAnterior: anterior, stockNuevo: anterior + l.cantidad, costoAnterior: ultima ? Number(ultima.precio_unit) : p.precioCompra, costoNuevo: l.precioUnit, ventaAnterior: p.precioVenta, porcentaje: null, sugerido: null });
  }
  return confirmarStockEnTransaccion({ compraId: compra.id, pendientes, sucursalId, usuario, opciones: { impactos } });
}
const reglas = () => db.select().from(stockConocimiento).orderBy(stockConocimiento.id);

// --- Primera carga: sin reglas, se resuelve a mano y se aprende ----------------
const primera = await cargar(provA.id, [
  { descripcion: "GALL. TRAVIATA X3", codigo: "", cantidad: 2, precioUnit: 1080 },   // caja x12 → se elige a mano
  { descripcion: "COLA 1.5", codigo: "779000111", cantidad: 6, precioUnit: 1000 },     // por código
  { descripcion: "Yerba Suave 500", codigo: "", cantidad: 3, precioUnit: 1500 },       // producto nuevo
  { descripcion: "Algo agregado a mano", codigo: "", cantidad: 1, precioUnit: 10 },
], (fila, it) => {
  assert.equal(it.reglaId, null, "sin reglas todavía");
  if (fila.descripcionOriginal === "GALL. TRAVIATA X3") return { ...fila, productoId: galletitas.id, estado: "match", confirmado: true, cantidad: 24, precioUnit: 90, factor: 12 };
  if (fila.descripcionOriginal === "Yerba Suave 500") return { ...fila, productoId: null, estado: "nuevo", confirmado: true, descripcion: "Yerba Suave 500 g" };
  if (fila.descripcionOriginal === "Algo agregado a mano") return { ...fila, productoId: null, estado: "nuevo", confirmado: true, descripcionOriginal: "", origen: "manual", descripcion: "Producto manual" };
  return fila;
});
assert.equal(primera.clasificadas[1].productoId, gaseosa.id);
await confirmar(primera.compra);
let aprendidas = await reglas();
assert.equal(aprendidas.length, 3, "el renglón manual no genera regla");
const yerba = (await db.select().from(productos).where(eq(productos.nombre, "Yerba Suave 500 g")))[0];
assert.ok(yerba, "se creó el producto nuevo");
const porClave = Object.fromEntries(aprendidas.map(r => [r.clave, r]));
assert.equal(porClave["d:gall traviata x3"].productoId, galletitas.id);
assert.equal(porClave["d:gall traviata x3"].factor, 12);
assert.equal(porClave["c:779000111"].productoId, gaseosa.id);
assert.equal(porClave["d:yerba suave 500"].productoId, yerba.id, "aprende el producto recién creado");
assert.ok(aprendidas.every(r => r.proveedorId === provA.id && r.usos === 1 && r.origen === "aprendida" && r.creadoPor === "Tester"));
let [stockGall] = await db.select().from(stockSucursal).where(and(eq(stockSucursal.productoId, galletitas.id), eq(stockSucursal.sucursalId, sucursalId)));
assert.equal(stockGall.cantidad, 24);

// --- Segunda carga del mismo proveedor: se resuelve sola ------------------------
const segunda = await cargar(provA.id, [
  { descripcion: "Gall Traviata x3", codigo: "", cantidad: 1, precioUnit: 1200 },
  { descripcion: "Cola 1,5 lts", codigo: "779000111", cantidad: 2, precioUnit: 1100 },
  { descripcion: "Yerba suave 500", codigo: "", cantidad: 1, precioUnit: 1600 },
]);
const [g2, c2, y2] = segunda.clasificadas;
assert.equal(g2.productoId, galletitas.id); assert.equal(g2.estado, "match"); assert.ok(g2.reglaId);
assert.equal(g2.cantidad, 12, "1 caja × 12"); assert.equal(g2.precioUnit, 100, "1200 / 12");
assert.equal(g2.cantidadOriginal, 1); assert.equal(g2.precioOriginal, 1200); assert.equal(g2.descripcionOriginal, "Gall Traviata x3");
assert.equal(c2.productoId, gaseosa.id); assert.ok(c2.reglaId);
assert.equal(y2.productoId, yerba.id); assert.ok(y2.reglaId);
await confirmar(segunda.compra);
aprendidas = await reglas();
assert.equal(aprendidas.length, 3, "no duplica reglas");
assert.ok(aprendidas.every(r => r.usos === 2));
[stockGall] = await db.select().from(stockSucursal).where(and(eq(stockSucursal.productoId, galletitas.id), eq(stockSucursal.sucursalId, sucursalId)));
assert.equal(stockGall.cantidad, 36);

// --- Alcance por proveedor -------------------------------------------------------
const otro = await clasificarConReglas([{ descripcion: "GALL. TRAVIATA X3", codigo: "", cantidad: 1, precioUnit: 1200 }], provB.id);
assert.equal(otro[0].reglaId, null, "las reglas de A no se aplican a B");
assert.equal(otro[0].cantidad, 1);
const sinProveedor = await clasificarConReglas([{ descripcion: "GALL. TRAVIATA X3", codigo: "", cantidad: 1, precioUnit: 1200 }], null);
assert.equal(sinProveedor[0].reglaId, null);
// Un código distinto no se resuelve por el texto aunque coincida.
const otroCodigo = await clasificarConReglas([{ descripcion: "GALL. TRAVIATA X3", codigo: "999", cantidad: 1, precioUnit: 1 }], provA.id);
assert.equal(otroCodigo[0].reglaId, null);

// --- Corrección: si se elige otro producto, la regla se actualiza -------------------
const [galletitas2] = await db.insert(productos).values({ sku: "GAL-500", nombre: "Galletitas Traviata 500 g", precioCompra: 150, precioVenta: 300 }).returning();
const tercera = await cargar(provA.id, [{ descripcion: "GALL. TRAVIATA X3", codigo: "", cantidad: 1, precioUnit: 1200 }],
  fila => ({ ...fila, productoId: galletitas2.id, reglaId: null, cantidad: 6, precioUnit: 200, factor: 6 }));
await confirmar(tercera.compra);
const corregida = (await reglas()).find(r => r.clave === "d:gall traviata x3");
assert.equal(corregida.productoId, galletitas2.id); assert.equal(corregida.factor, 6); assert.equal(corregida.usos, 3);

// --- Desactivada o producto inactivo: no se aplica; aprender no la reactiva --------
await db.update(stockConocimiento).set({ activa: false }).where(eq(stockConocimiento.id, corregida.id));
let r = await clasificarConReglas([{ descripcion: "gall traviata x3", codigo: "", cantidad: 1, precioUnit: 1200 }], provA.id);
assert.equal(r[0].reglaId, null);
const cuarta = await cargar(provA.id, [{ descripcion: "gall traviata x3", codigo: "", cantidad: 1, precioUnit: 1200 }], fila => ({ ...fila, productoId: galletitas2.id, estado: "match", confirmado: true }));
await confirmar(cuarta.compra);
assert.equal((await reglas()).find(x => x.id === corregida.id).activa, false);
await db.update(productos).set({ activo: false }).where(eq(productos.id, yerba.id));
r = await clasificarConReglas([{ descripcion: "Yerba Suave 500", codigo: "", cantidad: 1, precioUnit: 1 }], provA.id);
assert.equal(r[0].reglaId, null, "regla con producto inactivo no se aplica");

// --- La IA recibe el formato y devuelve su descripción --------------------------------
const originalFetch = globalThis.fetch;
let sistema = "";
globalThis.fetch = async (_url, init) => {
  sistema = JSON.parse(init.body).messages[0].content;
  return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ proveedor: "A", total: 10, items: [{ descripcion: "Cola", codigo: "", cantidad: 1, precioUnit: 10 }], formato: { tipo: "Remito", descripcion: "Remito con logo azul", columnas: "Cant | Detalle | Neto", notas: "Precios sin IVA" } }) } }] }), { status: 200 });
};
try {
  const conFormato = await leerRemitoTexto("1 Cola 10", { formato: { proveedor: "Distribuidora A", nombre: "Remito A", campos: { cantidad: { origen: "Columna Cant." } }, instrucciones: "Ignorá la columna Bonif.", notas: "" } });
  assert.match(sistema, /FORMATO CONOCIDO/); assert.match(sistema, /Ignorá la columna Bonif\./); assert.match(sistema, /Cantidad: Columna Cant\./);
  assert.doesNotMatch(sistema, /"formato":\{/);
  assert.equal(conFormato.items.length, 1);
  const detectado = await leerRemitoTexto("1 Cola 10", { describirFormato: true });
  assert.match(sistema, /"formato":\{/); assert.doesNotMatch(sistema, /FORMATO CONOCIDO/);
  assert.deepEqual(detectado.formato, { tipo: "remito", descripcion: "Remito con logo azul", columnas: "Cant | Detalle | Neto", notas: "Precios sin IVA", codigos: "" });
} finally { globalThis.fetch = originalFetch; }

// Códigos internos del proveedor (p. ej. 02162 en una factura de mayorista).
{
  const [fideos] = await db.insert(productos).values({ sku: "7791595000461", nombre: "Fideos Galletti 10x400g", precioCompra: 1000, precioVenta: 1500 }).returning();
  await db.insert(productos).values({ sku: "577", nombre: "Detergente Magistral Limón 300 ml", precioCompra: 1, precioVenta: 2 });
  const renglon = { descripcion: "FIDEOS GALLETTI 10X400G", codigo: "02162", cantidad: 1, precioUnit: 11500 };
  // Sin la opción, un código que no es SKU se toma como producto nuevo.
  let c = await clasificarConReglas([renglon], provA.id);
  assert.equal(c[0].estado, "nuevo");
  // Con la opción se reconoce por nombre, el renglón muestra el SKU del stock
  // y el código del proveedor queda guardado para la regla.
  c = await clasificarConReglas([renglon], provA.id, { codigoProveedor: true });
  assert.equal(c[0].productoId, fideos.id);
  assert.equal(c[0].codigo, "7791595000461");
  assert.equal(c[0].codigoOriginal, "02162");
  assert.equal(claveRenglon(c[0].codigoOriginal, c[0].descripcionOriginal), "c:02162");
  // Un código del proveedor que coincide con el SKU de otro producto no lo vincula.
  c = await clasificarConReglas([{ ...renglon, codigo: "577" }], provA.id, { codigoProveedor: true });
  assert.equal(c[0].productoId, fideos.id);
  // Sin parecido por nombre queda nuevo y sin código: nunca se usa como SKU.
  c = await clasificarConReglas([{ descripcion: "QUESO CREMOSO 1 KG", codigo: "5890", cantidad: 1, precioUnit: 5699 }], provA.id, { codigoProveedor: true });
  assert.equal(c[0].estado, "nuevo");
  assert.equal(c[0].codigo, "");
  assert.equal(c[0].codigoOriginal, "5890");
}

console.log("Base de conocimiento: reglas por proveedor, bultos, aprendizaje, correcciones y formatos correctos.");
