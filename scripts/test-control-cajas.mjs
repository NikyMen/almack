// Ventas → Cajas: sesiones, días y meses con sus totales.
import assert from "node:assert/strict";
if (!/^file:caja-test-[a-f0-9-]+\.db$/.test(process.env.TURSO_DATABASE_URL ?? "")) throw new Error("Usá pnpm test:caja: requiere una base temporal aislada.");
const { client } = await import("../src/db/index.ts");
await import("../src/db/migrate.ts");
for (let i = 0; i < 200 && !(await client.execute("select 1 from sqlite_master where name='rev_ventas_delete'")).rows.length; i++) await new Promise(r => setTimeout(r, 50));
await new Promise(r => setTimeout(r, 300));
const c = await import("../src/lib/control-cajas.ts");
const { estadoCaja, cajaAbierta } = await import("../src/lib/caja.ts");
const t = s => Date.parse(`${s}-03:00`) / 1000;

await client.executeMultiple(`insert into sucursales(id,nombre) values(50,'Prueba'),(51,'Otra');
insert into cajas(id,sucursal_id,numero) values(50,50,1),(51,50,2),(52,51,1);
insert into caja_turnos(id,sucursal_id,caja_id,responsable,estado,fondo_inicial,fondo_contado,abierto_en,cerrado_en,cerrado_por,efectivo_contado,efectivo_esperado,diferencia) values
 (101,50,50,'Ana','cerrada',1000,1000,${t("2026-11-30T09:00:00")},${t("2026-11-30T23:30:00")},'Ana',1400,1500,-100),
 (102,50,51,'Leo','cerrada',0,0,${t("2026-11-30T10:00:00")},${t("2026-11-30T20:00:00")},'Leo',50,0,50),
 (103,50,50,'Eva','abierta',1300,1300,${t("2026-12-01T09:00:00")},null,null,null,null,null),
 (104,51,52,'Sol','cerrada',10,10,${t("2026-12-01T09:00:00")},${t("2026-12-01T10:00:00")},'Sol',10,10,0);
insert into ventas(sucursal_id,caja_turno_id,total,estado,medio_pago,fecha) values
 (50,101,500,'completada','efectivo',${t("2026-11-30T23:10:00")}),
 (50,101,300,'completada','qr',${t("2026-11-30T12:00:00")}),
 (50,103,200,'completada','efectivo',${t("2026-12-01T12:00:00")}),
 (50,103,70,'devuelta','efectivo',${t("2026-12-01T12:30:00")}),
 (50,103,40.5,'completada','efectivo',${t("2026-12-02T00:30:00")}),
 (50,null,9999,'completada','mercadopago',${t("2026-12-01T12:00:00")});
insert into caja_movimientos(turno_id,tipo,monto,motivo,responsable) values(103,'retiro',70,'Devolución','Eva');`);

// Sesiones: estado previo, conteos, diferencia y efectivo actual.
let r = await c.sesionesDeCaja({ sucursalId: 50 }, "", "", 1);
assert.deepEqual([r.total, r.sesiones.map(s => s.id)], [3, [103, 102, 101]]);
const [abierta, segunda, primera] = r.sesiones;
assert.equal(primera.antes, null);
assert.deepEqual([primera.vendido, primera.cantidad, primera.diferencia, primera.esperado], [800, 2, -100, 1500]);
assert.equal(segunda.antes, null, "el cierre anterior es de la misma caja");
assert.equal(abierta.antes.contado, 1400);
assert.equal(abierta.cambioAlAbrir, -100);
assert.deepEqual([abierta.vendido, abierta.cantidad, abierta.devueltas, abierta.retiros], [240.5, 2, 1, 70]);
// Mismo efectivo y mismas ventas que "Estado caja".
const estado = await estadoCaja(await cajaAbierta(50, undefined, 50));
assert.deepEqual([abierta.esperado, abierta.vendido, abierta.cantidad], [estado.fondoActual, estado.vendido, estado.cantidad]);
assert.equal(abierta.esperado, 1540.5);

// Filtros por fecha (días de Argentina) y por caja.
assert.deepEqual((await c.sesionesDeCaja({}, "2026-11-30", "2026-11-30", 1)).sesiones.map(s => s.id), [102, 101]);
assert.deepEqual((await c.sesionesDeCaja({ cajaId: 50 }, "2026-12-01", "", 1)).sesiones.map(s => s.id), [103]);
const ahora = await c.cajasAhora({});
assert.deepEqual([ahora.get(50).id, ahora.get(51).id, ahora.get(52).id], [103, 102, 104]);
assert.deepEqual([...(await c.cajasAhora({ sucursalId: 51 })).keys()], [52]);

// Por día: cada venta cae en su día aunque la caja siga abierta.
const dias = await c.periodosDeCaja({ sucursalId: 50 }, "dia", "2026-11-01", "2026-12-03");
assert.equal(dias.primero, "2026-11-30");
assert.deepEqual(dias.periodos.map(p => [p.clave, p.cajas.map(x => [x.cajaId, x.vendido, x.aperturas, x.cierres])]), [
  ["2026-12-02", [[50, 40.5, 0, 0]]], ["2026-12-01", [[50, 200, 1, 0]]], ["2026-11-30", [[50, 800, 1, 1], [51, 0, 1, 1]]]]);
const treinta = dias.periodos[2].cajas;
assert.deepEqual([treinta[0].apertura.monto, treinta[0].cierre.monto, treinta[0].faltante, treinta[0].sobrante, treinta[1].sobrante], [1000, 1400, 100, 0, 50]);

// Por mes: los mismos totales que sumando los días.
const meses = await c.periodosDeCaja({ sucursalId: 50 }, "mes", "2026-11-01", "2026-12-03");
assert.deepEqual(meses.periodos.map(p => [p.clave, p.cajas.reduce((a, x) => a + x.vendido, 0)]), [["2026-12", 240.5], ["2026-11", 800]]);

// Páginas: contiguas, sin repetir ni saltear fechas.
for (const vista of ["dia", "mes"]) for (const hasta of ["2026-12-24", "2026-03-31", "2028-02-29"]) for (let p = 1; p < 8; p++)
  assert.equal(c.rangoPagina(vista, "", hasta, p).inicio, c.rangoPagina(vista, "", hasta, p + 1).fin);
assert.deepEqual(c.rangoPagina("dia", "", "2026-12-24", 1), { inicio: "2026-12-15", fin: "2026-12-25" });
assert.deepEqual(c.rangoPagina("mes", "", "2026-12-24", 1), { inicio: "2026-07-01", fin: "2026-12-25" });
assert.deepEqual([c.paginasDePeriodo("dia", "2026-12-15", "2026-12-24"), c.paginasDePeriodo("dia", "2026-12-14", "2026-12-24"), c.paginasDePeriodo("mes", "2026-07-31", "2026-12-24"), c.paginasDePeriodo("mes", "2026-06-30", "2026-12-24")], [1, 2, 1, 2]);
await client.execute("insert into caja_turnos(sucursal_id,caja_id,responsable,estado,fondo_inicial,abierto_en) with recursive n(i) as (select 1 union all select i+1 from n where i<45) select 51,52,'Sol','cerrada',0,1700000000+i from n");
const p1 = await c.sesionesDeCaja({ cajaId: 52 }, "", "", 1), p3 = await c.sesionesDeCaja({ cajaId: 52 }, "", "", 3);
assert.deepEqual([p1.paginas, p1.sesiones.length, p3.sesiones.length], [3, 20, 6]);
assert.equal(c.fechaValida("2026-02-30"), "");
console.log("Cajas: sesiones, días, meses y páginas correctos.");
process.exit(0);
