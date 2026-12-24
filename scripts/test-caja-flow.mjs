import assert from 'node:assert/strict';
if (!/^file:caja-test-[a-f0-9-]+\.db$/.test(process.env.TURSO_DATABASE_URL ?? "")) throw new Error("Usá pnpm test:caja: requiere una base temporal aislada.");


const { db, client, sucursales, cajas, productos, stockSucursal, ventas, promociones, cambiosPrecio, ventaItems, cajaPerfiles, cajaAccesos, cajaTraspasos, productoMayorista } = await import('../src/db/index.ts');
const { validarCondiciones, precioMayorista, problemaLinea } = await import('../src/lib/mayorista.ts');
const { cajaDDL } = await import('../src/db/caja-ddl.ts');
const { abrirCaja, cerrarCaja, cajasConAcceso, tieneAccesoCaja, devolverVenta, venderEnCaja, resumenCaja, estadoCaja, validarMonto, cajaAbierta } = await import('../src/lib/caja.ts');
const { validarConfigCaja, leerConfigCaja } = await import('../src/lib/caja-config.ts');
const { eq } = await import('drizzle-orm');
const turnoDe = async id => (await client.execute(`SELECT * FROM caja_turnos WHERE id=${id}`)).rows[0];

try {
  await client.executeMultiple(`CREATE TABLE sucursales(id INTEGER PRIMARY KEY, nombre TEXT NOT NULL, direccion TEXT DEFAULT '', telefono TEXT DEFAULT '', activo INTEGER DEFAULT 1, orden INTEGER DEFAULT 0, es_deposito INTEGER NOT NULL DEFAULT 0, es_punto_venta INTEGER NOT NULL DEFAULT 1, es_mayorista INTEGER NOT NULL DEFAULT 0, deposito_id INTEGER, creado_en INTEGER);
CREATE TABLE usuarios(id INTEGER PRIMARY KEY, nombre TEXT NOT NULL DEFAULT '', usuario TEXT NOT NULL DEFAULT '');
INSERT INTO usuarios(id) VALUES (7),(8),(9),(20),(21);
CREATE TABLE cajas(id INTEGER PRIMARY KEY, sucursal_id INTEGER NOT NULL, numero INTEGER NOT NULL, activa INTEGER NOT NULL DEFAULT 1, perfil_id INTEGER, UNIQUE(sucursal_id, numero));
CREATE TABLE productos(id INTEGER PRIMARY KEY, sku TEXT, nombre TEXT, descripcion TEXT, categoria TEXT, precio_venta REAL, precio_compra REAL, stock REAL, unidad_medida TEXT NOT NULL DEFAULT 'unidad', activo INTEGER NOT NULL DEFAULT 1, stock_minimo INTEGER, imagen TEXT, publicado INTEGER, descripcion_web TEXT, creado_en INTEGER);
CREATE TABLE stock_sucursal(id INTEGER PRIMARY KEY, producto_id INTEGER, sucursal_id INTEGER, cantidad INTEGER, UNIQUE(producto_id, sucursal_id));
CREATE TABLE ventas(id INTEGER PRIMARY KEY, cliente_id INTEGER, sucursal_id INTEGER, caja_turno_id INTEGER, cajero TEXT, total REAL, estado TEXT, canal TEXT, medio_pago TEXT, efectivo_recibido REAL, vuelto REAL, efectivo_antes REAL, efectivo_despues REAL, referencia TEXT, facturada INTEGER, mayorista INTEGER NOT NULL DEFAULT 0, fecha INTEGER);
CREATE TABLE producto_mayorista(producto_id INTEGER PRIMARY KEY, escalas TEXT NOT NULL DEFAULT '[]', minimo REAL NOT NULL DEFAULT 0, unidades_bulto REAL NOT NULL DEFAULT 0, solo_bulto INTEGER NOT NULL DEFAULT 0, actualizado_por TEXT NOT NULL DEFAULT '', actualizado_en INTEGER);
CREATE TABLE venta_items(id INTEGER PRIMARY KEY, venta_id INTEGER, producto_id INTEGER, cantidad INTEGER, precio_unit REAL);
CREATE TABLE venta_devoluciones(id INTEGER PRIMARY KEY, venta_id INTEGER NOT NULL UNIQUE, turno_id INTEGER NOT NULL, motivo TEXT NOT NULL, referencia TEXT NOT NULL DEFAULT '', repuesto_stock INTEGER NOT NULL DEFAULT 1, usuario TEXT NOT NULL, fecha INTEGER);
CREATE TABLE promociones(id INTEGER PRIMARY KEY, nombre TEXT NOT NULL, tipo TEXT NOT NULL, activa INTEGER NOT NULL DEFAULT 0, porcentaje REAL NOT NULL DEFAULT 0, producto_ids TEXT NOT NULL DEFAULT '[]', precio_fijo REAL, cantidades TEXT NOT NULL DEFAULT '{}', alcance TEXT NOT NULL DEFAULT 'productos', cantidad_combo INTEGER NOT NULL DEFAULT 2, modo TEXT NOT NULL DEFAULT 'continua', fecha_unica TEXT NOT NULL DEFAULT '', mes TEXT NOT NULL DEFAULT '', dias TEXT NOT NULL DEFAULT '[]', dia_semana INTEGER NOT NULL DEFAULT 6, creada_en INTEGER);
CREATE TABLE cambios_precio(id INTEGER PRIMARY KEY, venta_id INTEGER NOT NULL, sucursal_id INTEGER NOT NULL, usuario TEXT NOT NULL, medio_pago TEXT NOT NULL, tipo TEXT NOT NULL, detalle TEXT NOT NULL, total_anterior REAL NOT NULL, total_nuevo REAL NOT NULL, fecha INTEGER);`);
  for (const ddl of cajaDDL) await client.execute(ddl);
  await db.insert(sucursales).values([{id:1,nombre:'Centro'}, {id:2,nombre:'Otra'}]);
  await db.insert(cajas).values([{ id: 1, sucursalId: 1, numero: 1 }, { id: 2, sucursalId: 2, numero: 1 }]);
  await db.insert(productos).values([{id:1,sku:'A',nombre:'Arroz',precioVenta:25,stock:10},{id:3,sku:'SIN',nombre:'Sin carga',precioVenta:50,stock:0}]);
  await db.insert(stockSucursal).values({productoId:1,sucursalId:1,cantidad:10});
  assert.throws(() => validarMonto(NaN));
  assert.throws(() => validarMonto(-1));
  assert.throws(() => validarMonto(1.001));
  // Los perfiles guardados con horarios, fondo fijo y demás se siguen leyendo.
  assert.deepEqual(leerConfigCaja(JSON.stringify({ venta:'mayorista', minimoCompra:200, olvido:'bloqueo', tolerancia:5 })), { venta:'mayorista', minimoCompra:200 });

  // Apertura, ventas y cierre.
  await assert.rejects(venderEnCaja(1,'Ana',[{productoId:1,cantidad:1}],'efectivo'), /Abrí/);
  await assert.rejects(abrirCaja(1,'Ana',NaN), /importe válido/);
  const turno = await abrirCaja(1,'Ana',100);
  assert.deepEqual([turno.fondoInicial,turno.fondoContado,turno.venceEn],[100,100,null]);
  await assert.rejects(abrirCaja(1,'Ana',0), /ya tiene/);
  const efectivo = await venderEnCaja(1,'Ana',[{productoId:1,cantidad:2}],'efectivo',{efectivoRecibido:100});
  assert.deepEqual([efectivo.vuelto,efectivo.efectivoAntes,efectivo.efectivoDespues],[50,100,150]);
  await venderEnCaja(1,'Ana',[{productoId:1,cantidad:1}],'qr');
  await assert.rejects(venderEnCaja(1,'Luis',[{productoId:1,cantidad:1}],'efectivo',{usuario:'luis',cajaId:1}), /otro responsable/);
  await venderEnCaja(1,'Admin',[{productoId:1,cantidad:1}],'tarjeta',{usuario:'admin',administrador:true,cajaId:1});
  // Estado de caja: suma todos los medios, pero solo el efectivo mueve el fondo.
  const verEstado = async () => { const e = await estadoCaja(await cajaAbierta(1)); return [e.fondoInicial,e.fondoActual,e.vendido,e.cantidad,e.ultimas.length]; };
  assert.deepEqual(await verEstado(),[100,150,100,3,3]);
  await devolverVenta(1,efectivo.ventaId,'Ana','Producto devuelto');
  assert.equal((await resumenCaja(await cajaAbierta(1))).esperado,100);
  // La venta devuelta deja de figurar en el estado de caja y su efectivo sale del fondo.
  assert.deepEqual(await verEstado(),[100,100,50,2,2]);
  await assert.rejects(cerrarCaja(1,turno.id,'Ana',NaN), /importe válido/);
  await assert.rejects(cerrarCaja(1,turno.id,'Luis',90), /otro responsable/);
  // Cierra con diferencia, sin motivo ni alertas.
  await cerrarCaja(1,turno.id,'Ana',90);
  let cerrado = await turnoDe(turno.id);
  assert.deepEqual([cerrado.estado,cerrado.efectivo_contado,cerrado.diferencia],['cerrada',90,-10]);
  assert.equal((await client.execute('SELECT count(*) n FROM caja_alertas')).rows[0].n,0);
  await assert.rejects(cerrarCaja(1,turno.id,'Ana',90), /cambió/);
  // Se abre con cualquier conteo, distinto del cierre anterior.
  const nuevo = await abrirCaja(1,'Luis',37);
  assert.deepEqual([nuevo.fondoInicial,nuevo.fondoEsperado,nuevo.diferenciaApertura],[37,null,null]);
  assert.equal((await client.execute('SELECT count(*) n FROM caja_rendiciones')).rows[0].n,0);
  // Administración puede cerrar la caja de otra persona.
  await cerrarCaja(1,nuevo.id,'Admin',500,'admin',true);
  cerrado = await turnoDe(nuevo.id);
  assert.deepEqual([cerrado.estado,cerrado.cerrado_por,cerrado.efectivo_contado],['cerrada','Admin',500]);

  // Turno que quedó abierto de la versión anterior: vencido, en arqueo y con un traspaso pendiente.
  const viejo = await abrirCaja(1,'Ana',10);
  await client.execute(`UPDATE caja_turnos SET vence_en=1, arqueo_en=1, perfil_config='{"olvido":"bloqueo","traspaso":"doble_conteo"}' WHERE id=${viejo.id}`);
  await db.insert(cajaTraspasos).values({ turnoId: viejo.id, saliente:'Ana', salienteUsuario:'Ana', contadoSalida:10, detalleSalida:'{}', esperado:10 });
  await venderEnCaja(1,'Ana',[{productoId:1,cantidad:1}],'efectivo');
  await cerrarCaja(1,viejo.id,'Ana',35);
  assert.deepEqual([(await turnoDe(viejo.id)).estado,(await turnoDe(viejo.id)).arqueo_en],['cerrada',null]);
  assert.equal((await db.select().from(cajaTraspasos).where(eq(cajaTraspasos.turnoId,viejo.id)))[0].estado,'cancelado');

  // Stock, promociones y cambios de precio desde la caja.
  await abrirCaja(1,'Ana',39);
  await assert.rejects(venderEnCaja(1,'Ana',[{productoId:3,cantidad:1}],'efectivo'), /Sin stock/);
  const base = { permitirSinStock:true };
  const correccion = await venderEnCaja(1,'Ana',[{productoId:3,cantidad:1}],'qr',{...base,ajustePrecio:{tipo:'producto',productoId:3,precio:40,actualizarStock:true}});
  assert.equal(correccion.total,40);
  assert.equal((await db.select().from(productos).where(eq(productos.id,3)))[0].precioVenta,40);
  const promo = await venderEnCaja(1,'Ana',[{productoId:3,cantidad:1}],'tarjeta',{...base,ajustePrecio:{tipo:'producto',productoId:3,precio:20,actualizarStock:false,nombrePromocion:'Oferta'}});
  assert.equal(promo.total,20);
  assert.equal((await db.select().from(cambiosPrecio)).length,2);

  // Acceso por caja.
  await db.insert(sucursales).values({id:5,nombre:'Accesos'});
  await db.insert(cajas).values({ id:12, sucursalId:5, numero:1 });
  assert.equal(await tieneAccesoCaja(12,7),true);
  await db.insert(cajaAccesos).values({ cajaId:12, usuarioId:7 });
  await assert.rejects(abrirCaja(5,'Otro',0,{usuario:'otro',usuarioId:8,cajaId:12}), /No tenés acceso/);
  await abrirCaja(5,'Ema',5,{usuario:'ema',usuarioId:7,cajaId:12});
  assert.deepEqual([...await cajasConAcceso(5,7)],[12]);
  assert.deepEqual([...await cajasConAcceso(5,8)],[]);

  // Caja mayorista: escalas por cantidad, mínimo por producto, bulto cerrado y compra mínima.
  assert.throws(() => validarCondiciones({ escalas:[{desde:12,precio:20},{desde:48,precio:21}] }), /precio menor/);
  assert.throws(() => validarCondiciones({ soloBulto:true }), /unidades trae el bulto/);
  assert.equal(precioMayorista(25,[{desde:12,precio:20},{desde:48,precio:18}],11),25);
  assert.equal(precioMayorista(25,[{desde:12,precio:20},{desde:48,precio:18}],12),20);
  assert.equal(precioMayorista(25,[{desde:12,precio:20},{desde:48,precio:18}],60),18);
  assert.equal(problemaLinea('X',4,{minimo:6,unidadesBulto:0,soloBulto:false}),'"X" se vende desde 6 en mayorista.');
  await db.insert(sucursales).values({id:9,nombre:'Mayorista',esMayorista:true,esPuntoVenta:false});
  const [perfilMayorista] = await db.insert(cajaPerfiles).values({ nombre:'Caja mayorista', config: JSON.stringify(validarConfigCaja({ venta:'mayorista', minimoCompra:200 })) }).returning();
  await db.insert(cajas).values({ id:90, sucursalId:9, numero:1, perfilId: perfilMayorista.id });
  await db.insert(productos).values([{id:90,sku:'M1',nombre:'Fideos',precioVenta:25,stock:500},{id:91,sku:'M2',nombre:'Sal',precioVenta:10,stock:500}]);
  await db.insert(stockSucursal).values([{productoId:90,sucursalId:9,cantidad:500},{productoId:91,sucursalId:9,cantidad:500}]);
  await db.insert(productoMayorista).values({ productoId:90, escalas: JSON.stringify([{desde:12,precio:20},{desde:48,precio:18}]), minimo:6, unidadesBulto:6, soloBulto:true });
  await db.insert(promociones).values({ nombre:'Promo minorista', tipo:'seleccionados', activa:true, porcentaje:50, productoIds:'[90,91]' });
  await abrirCaja(9,'Mia',0,{usuario:'mia',cajaId:90});
  const vm = {usuario:'mia',cajaId:90};
  await assert.rejects(venderEnCaja(9,'Mia',[{productoId:90,cantidad:3}],'efectivo',vm), /se vende desde 6/);
  await assert.rejects(venderEnCaja(9,'Mia',[{productoId:90,cantidad:8}],'efectivo',vm), /bulto cerrado de 6/);
  await assert.rejects(venderEnCaja(9,'Mia',[{productoId:90,cantidad:6}],'efectivo',vm), /compra mayorista mínima/);
  await assert.rejects(venderEnCaja(9,'Mia',[{productoId:90,cantidad:12}],'efectivo',{...vm,ajustePrecio:{tipo:'producto',productoId:90,precio:1,actualizarStock:true}}), /escalas/);
  // 12 x 20 (escala) + 3 x 10 (sin condiciones, precio de venta); la promoción minorista no aplica.
  const ventaMayorista = await venderEnCaja(9,'Mia',[{productoId:90,cantidad:12},{productoId:91,cantidad:3}],'efectivo',vm);
  assert.equal(ventaMayorista.total,270);
  assert.equal(ventaMayorista.mayorista,true);
  const [filaMayorista] = await db.select().from(ventas).where(eq(ventas.id,ventaMayorista.ventaId));
  assert.equal(filaMayorista.mayorista,true);
  assert.deepEqual((await db.select().from(ventaItems).where(eq(ventaItems.ventaId,ventaMayorista.ventaId))).map(i => i.precioUnit).sort((a,b)=>a-b),[10,20]);
  assert.equal((await venderEnCaja(9,'Mia',[{productoId:90,cantidad:48}],'efectivo',vm)).total,864);
  console.log('Caja: apertura y cierre por conteo, turnos anteriores, cobros, devoluciones, acceso por caja y venta mayorista OK.');
} finally {
  client.close();
}
