// Sincronización de la caja: solo viaja lo que cambió y nada se pierde.
import assert from "node:assert/strict";
if (!/^file:caja-test-[a-f0-9-]+\.db$/.test(process.env.TURSO_DATABASE_URL ?? "")) throw new Error("Usá pnpm test:caja: requiere una base temporal aislada.");
const { client } = await import("../src/db/index.ts");
await import("../src/db/migrate.ts");
for (let i = 0; i < 200 && !(await client.execute("select 1 from sqlite_master where name='rev_ventas_delete'")).rows.length; i++) await new Promise(r => setTimeout(r, 50));
const { instalarRevision } = await import("../src/db/revision-ddl.ts");
const { abrirCaja, venderEnCaja, cajaAbierta } = await import("../src/lib/caja.ts");
const { cambiosCaja, operaTurno } = await import("../src/lib/caja-sync.ts");
const { aplicarCambios } = await import("../src/lib/caja-catalogo.ts");
const { afectaRuta } = await import("../src/lib/revision-rutas.ts");
const { mejorPromocion } = await import("../src/lib/promociones.ts");
const { elegirPromocion } = await import("../src/lib/promocion-calculo.ts");
const q = sql => client.execute(sql);
const tabla = async t => Number((await q(`select version v from revision_tablas where tabla='${t}'`)).rows[0].v);
await new Promise(r => setTimeout(r, 300));

await client.executeMultiple(`insert into sucursales(id,nombre) values(50,'Prueba'),(51,'Otra');
insert into cajas(id,sucursal_id,numero) values(50,50,1);
insert into productos(id,sku,nombre,precio_venta,precio_compra,stock) values(1,'A','Arroz',100,50,30),(2,'B','Bizcocho',200,0,5),(3,'C','Cacao',300,90,5);
insert into stock_sucursal(producto_id,sucursal_id,cantidad) values(1,50,10),(1,51,20),(2,50,5);`);
await abrirCaja(50, "Ana", 0, { usuario: "ana", cajaId: 50 });
const turno = await cajaAbierta(50, undefined, 50);
const pedir = async d => { const c = await cambiosCaja(turno, d?.version ?? null, true); return [c, aplicarCambios(d, c)]; };

let [c, d] = await pedir(null);
assert.equal(c.completo, true);
assert.deepEqual(d.productos.map(p => [p.id, p.stock, p.sinCosto]), [[1, 10, false], [2, 5, true], [3, 0, false]]);
assert.ok(!("precioCompra" in d.productos[0]), "el costo no viaja al navegador");

// Sin novedades no viaja ningún producto y la lista conserva su identidad.
let [vacio, igual] = await pedir(d);
assert.equal(vacio.productos.length, 0);
assert.equal(igual.productos, d.productos);

// La venta trae solo lo vendido y avanza por encima de sus propios cambios.
const antes = d;
await venderEnCaja(50, "Ana", [{ productoId: 1, cantidad: 3 }], "efectivo", { usuario: "ana", cajaId: 50 });
[c, d] = await pedir(d);
assert.deepEqual(c.productos.map(p => [p.id, p.stock]), [[1, 7]]);
assert.equal(d.estado.vendido, 300);
for (const t of ["ventas", "productos", "stock_sucursal"]) assert.ok(await tabla(t) <= d.version);

// Una respuesta vieja que llega tarde no pisa el stock nuevo.
assert.equal(aplicarCambios(d, { ...vacio, productos: antes.productos }), d);

// Precio, nombre, alta, baja y condiciones mayoristas.
await q("update productos set precio_venta=150, nombre='Zapallo' where id=1");
await q("update productos set activo=0 where id=2");
await q("insert into productos(id,sku,nombre,precio_venta) values(4,'D','Avena',80)");
[c, d] = await pedir(d);
assert.deepEqual(d.productos.map(p => [p.id, p.precioVenta]), [[4, 80], [3, 300], [1, 150]]);
await q("delete from stock_sucursal where producto_id=1 and sucursal_id=50");
[c, d] = await pedir(d);
assert.equal(d.productos.find(p => p.id === 1).stock, 0);
const mayor = { ...turno, perfilConfig: JSON.stringify({ venta: "mayorista", minimoCompra: 0 }) };
await q("insert into producto_mayorista(producto_id,minimo) values(3,6)");
let m = aplicarCambios(d, await cambiosCaja(mayor, d.version, true));
assert.equal(m.condiciones[3].minimo, 6);
await q("delete from producto_mayorista where producto_id=3");
m = aplicarCambios(m, await cambiosCaja(mayor, m.version, true));
assert.equal(m.condiciones[3], undefined);

// Una base restaurada (versión menor) devuelve el catálogo completo.
c = await cambiosCaja(turno, d.version + 100000, true);
assert.equal(c.completo, true);
assert.equal(aplicarCambios({ ...d, version: d.version + 100000 }, c).productos.length, 3);

// La promoción calculada en la caja es la misma que la del servidor.
await q("insert into promociones(nombre,tipo,activa,porcentaje) values('Diez','total',1,10),('Veinte','total',1,20),('Vieja','total',0,90)");
[c, d] = await pedir(d);
const local = elegirPromocion(d.promociones, [{ productoId: 1, cantidad: 2, precio: 150 }]).quote;
assert.deepEqual(local, (await mejorPromocion([{ productoId: 1, cantidad: 2 }])).quote);
assert.equal(local.total, 240);

// Quien no es administrador recibe el catálogo pero nunca el estado de la caja.
c = await cambiosCaja(turno, null, false);
assert.equal(c.estado, null);
assert.equal(c.productos.length, 3);
assert.equal(aplicarCambios(d, { ...await cambiosCaja(turno, d.version, false) }).estado, null);

// Permisos y repetición de la instalación.
assert.equal(operaTurno(turno, { rol: "miembro", usuario: "luis", nombre: "Ana" }), false);
assert.equal(operaTurno(turno, { rol: "miembro", usuario: "ana", nombre: "x" }), true);
assert.equal(operaTurno(turno, { rol: "admin", usuario: "jefe", nombre: "x" }), true);
const v = d.version; await instalarRevision(client);
await q("update productos set stock=1 where id=3");
assert.equal(Number((await q("select version v from app_revision")).rows[0].v), v + 1);

// Refrescos por pantalla.
assert.equal(afectaRuta("/admin/caja", ["ventas", "productos", "stock_sucursal", "wa_mensajes"]), false);
assert.equal(afectaRuta("/admin/caja", ["caja_turnos"]), true);
assert.equal(afectaRuta("/admin/stock", ["wa_mensajes", "ventas"]), false);
assert.equal(afectaRuta("/admin/stock", ["stock_sucursal"]), true);
assert.equal(afectaRuta("/admin/stock/mover/8", ["stock_movimientos"]), true);
assert.equal(afectaRuta("/admin/ventas/historial", ["ventas"]), true);
assert.equal(afectaRuta("/admin/clientes", ["usuarios"]), true);
assert.equal(afectaRuta("/admin/pantalla-nueva", ["wa_mensajes"]), true);
console.log("Caja: catálogo, cambios, promociones y refrescos correctos.");
process.exit(0);
