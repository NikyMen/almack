import { stockDDL } from "./stock-config-schema";
import { cajaDDL } from "./caja-ddl";
import { CONFIG_POR_DEFECTO } from "../lib/caja-config";
import { randomBytes, scryptSync } from "node:crypto";
import { client, db } from "./index";
import { guardarRespaldoStock } from "../lib/respaldos-stock";

// Hash de contraseña (scrypt nativo, sin dependencias). Mismo formato salt:hash
// que verifyPassword en src/lib/usuarios.ts.
function hashPassword(pass: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pass, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

const MODULOS = [
  "panel", "caja", "stock", "movimientos", "ventas", "compras", "clientes",
  "facturacion", "tienda", "whatsapp", "ia", "equipo",
];

const statements = [
  `CREATE TABLE IF NOT EXISTS cajas (id INTEGER PRIMARY KEY AUTOINCREMENT, sucursal_id INTEGER NOT NULL REFERENCES sucursales(id), numero INTEGER NOT NULL, activa INTEGER NOT NULL DEFAULT 1, UNIQUE(sucursal_id, numero))`,
  `CREATE TABLE IF NOT EXISTS proveedores (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL,
    cuit TEXT NOT NULL DEFAULT '', contacto TEXT NOT NULL DEFAULT '',
    telefono TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '',
    direccion TEXT NOT NULL DEFAULT '', notas TEXT NOT NULL DEFAULT '',
    activo INTEGER NOT NULL DEFAULT 1, creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS proveedor_articulos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, proveedor_id INTEGER NOT NULL REFERENCES proveedores(id),
    codigo TEXT NOT NULL, nombre TEXT NOT NULL, marca TEXT NOT NULL DEFAULT '',
    categoria TEXT NOT NULL DEFAULT '', unidad TEXT NOT NULL DEFAULT 'unidad',
    precio REAL NOT NULL DEFAULT 0, moneda TEXT NOT NULL DEFAULT 'ARS',
    activo INTEGER NOT NULL DEFAULT 1, actualizado_en INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(proveedor_id, codigo)
  )`,
  `CREATE TABLE IF NOT EXISTS proveedor_formatos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, proveedor_id INTEGER NOT NULL REFERENCES proveedores(id),
    nombre TEXT NOT NULL, clase TEXT NOT NULL DEFAULT 'catalogo',
    tipo_archivo TEXT NOT NULL DEFAULT 'csv', hoja TEXT NOT NULL DEFAULT '',
    fila_encabezado INTEGER NOT NULL DEFAULT 1, separador TEXT NOT NULL DEFAULT 'auto',
    campos TEXT NOT NULL DEFAULT '{}', notas TEXT NOT NULL DEFAULT '',
    actualizado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS stock_conocimiento (
    id INTEGER PRIMARY KEY AUTOINCREMENT, proveedor_id INTEGER NOT NULL REFERENCES proveedores(id),
    clave TEXT NOT NULL, codigo_origen TEXT NOT NULL DEFAULT '', descripcion_origen TEXT NOT NULL DEFAULT '',
    producto_id INTEGER NOT NULL REFERENCES productos(id), factor REAL NOT NULL DEFAULT 1,
    unidad_medida TEXT NOT NULL DEFAULT 'unidad', origen TEXT NOT NULL DEFAULT 'aprendida',
    activa INTEGER NOT NULL DEFAULT 1, usos INTEGER NOT NULL DEFAULT 0, ultimo_uso_en INTEGER,
    creado_por TEXT NOT NULL DEFAULT '', actualizado_por TEXT NOT NULL DEFAULT '',
    creado_en INTEGER DEFAULT (strftime('%s','now')), actualizado_en INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(proveedor_id, clave)
  )`,
  `CREATE TABLE IF NOT EXISTS promociones (
    id INTEGER PRIMARY KEY AUTOINCREMENT, nombre TEXT NOT NULL, tipo TEXT NOT NULL,
    activa INTEGER NOT NULL DEFAULT 0, porcentaje REAL NOT NULL DEFAULT 0,
    producto_ids TEXT NOT NULL DEFAULT '[]', cantidad_combo INTEGER NOT NULL DEFAULT 2,
    modo TEXT NOT NULL DEFAULT 'continua', fecha_unica TEXT NOT NULL DEFAULT '',
    mes TEXT NOT NULL DEFAULT '', dias TEXT NOT NULL DEFAULT '[]',
    dia_semana INTEGER NOT NULL DEFAULT 6, creada_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS cambios_precio (id INTEGER PRIMARY KEY AUTOINCREMENT, venta_id INTEGER NOT NULL REFERENCES ventas(id), sucursal_id INTEGER NOT NULL REFERENCES sucursales(id), usuario TEXT NOT NULL, medio_pago TEXT NOT NULL, tipo TEXT NOT NULL, detalle TEXT NOT NULL, total_anterior REAL NOT NULL, total_nuevo REAL NOT NULL, fecha INTEGER DEFAULT (strftime('%s','now')))`,
  `CREATE TABLE IF NOT EXISTS venta_devoluciones (id INTEGER PRIMARY KEY AUTOINCREMENT, venta_id INTEGER NOT NULL UNIQUE REFERENCES ventas(id), turno_id INTEGER NOT NULL REFERENCES caja_turnos(id), motivo TEXT NOT NULL, referencia TEXT NOT NULL DEFAULT '', repuesto_stock INTEGER NOT NULL DEFAULT 1, usuario TEXT NOT NULL, fecha INTEGER DEFAULT (strftime('%s','now')))`,
  `CREATE TABLE IF NOT EXISTS stock_respaldos (
    id INTEGER PRIMARY KEY AUTOINCREMENT, motivo TEXT NOT NULL, compra_id INTEGER,
    usuario_nombre TEXT NOT NULL, productos INTEGER NOT NULL, datos TEXT NOT NULL,
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  ...cajaDDL,
  ...stockDDL,
  `CREATE TABLE IF NOT EXISTS app_revision (id INTEGER PRIMARY KEY CHECK(id = 1), version INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS diferencias_precios (
    id INTEGER PRIMARY KEY AUTOINCREMENT, compra_id INTEGER NOT NULL,
    producto_id INTEGER NOT NULL, sucursal_id INTEGER,
    nombre TEXT NOT NULL, codigo TEXT NOT NULL,
    costo_anterior REAL NOT NULL, costo_nuevo REAL NOT NULL,
    porcentaje REAL NOT NULL, venta_anterior REAL NOT NULL,
    venta_sugerida REAL, venta_nueva REAL NOT NULL,
    revalorizado INTEGER NOT NULL DEFAULT 0, usuario_nombre TEXT NOT NULL,
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS sucursales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    direccion TEXT NOT NULL DEFAULT '',
    telefono TEXT NOT NULL DEFAULT '',
    activo INTEGER NOT NULL DEFAULT 1,
    orden INTEGER NOT NULL DEFAULT 0,
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS productos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sku TEXT NOT NULL,
    nombre TEXT NOT NULL,
    descripcion TEXT DEFAULT '',
    categoria TEXT DEFAULT 'General',
    precio_venta REAL NOT NULL DEFAULT 0,
    precio_compra REAL NOT NULL DEFAULT 0,
    stock REAL NOT NULL DEFAULT 0,
    unidad_medida TEXT NOT NULL DEFAULT 'unidad',
    activo INTEGER NOT NULL DEFAULT 1,
    stock_minimo REAL NOT NULL DEFAULT 5,
    imagen TEXT DEFAULT '',
    publicado INTEGER NOT NULL DEFAULT 0,
    descripcion_web TEXT DEFAULT '',
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS clientes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sucursal_id INTEGER REFERENCES sucursales(id),
    nombre TEXT NOT NULL,
    email TEXT DEFAULT '',
    telefono TEXT DEFAULT '',
    cuit TEXT DEFAULT '',
    direccion TEXT DEFAULT '',
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS ventas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cliente_id INTEGER REFERENCES clientes(id),
    total REAL NOT NULL DEFAULT 0,
    estado TEXT NOT NULL DEFAULT 'completada',
    canal TEXT NOT NULL DEFAULT 'local',
    medio_pago TEXT NOT NULL DEFAULT 'efectivo',
    efectivo_recibido REAL,
    vuelto REAL,
    efectivo_antes REAL,
    efectivo_despues REAL,
    referencia TEXT NOT NULL DEFAULT '',
    facturada INTEGER NOT NULL DEFAULT 0,
    fecha INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS venta_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    venta_id INTEGER NOT NULL REFERENCES ventas(id),
    producto_id INTEGER NOT NULL REFERENCES productos(id),
    cantidad REAL NOT NULL DEFAULT 1,
    precio_unit REAL NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS tienda_producto_meta (
    producto_id INTEGER PRIMARY KEY REFERENCES productos(id),
    precio_anterior REAL,
    badge TEXT DEFAULT '',
    oferta_del_dia INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS producto_mayorista (
    producto_id INTEGER PRIMARY KEY REFERENCES productos(id),
    escalas TEXT NOT NULL DEFAULT '[]',
    minimo REAL NOT NULL DEFAULT 0,
    unidades_bulto REAL NOT NULL DEFAULT 0,
    solo_bulto INTEGER NOT NULL DEFAULT 0,
    actualizado_por TEXT NOT NULL DEFAULT '',
    actualizado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS tienda_pedidos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    venta_id INTEGER NOT NULL UNIQUE REFERENCES ventas(id),
    checkout_id TEXT NOT NULL UNIQUE,
    nombre TEXT NOT NULL DEFAULT '',
    telefono TEXT NOT NULL DEFAULT '',
    direccion TEXT NOT NULL DEFAULT '',
    franja_entrega TEXT NOT NULL DEFAULT '',
    fecha_entrega TEXT NOT NULL DEFAULT '',
    lat REAL,
    lng REAL,
    estado_entrega TEXT NOT NULL DEFAULT 'pendiente',
    codigo_entrega TEXT NOT NULL DEFAULT '',
    preferencia_mp TEXT NOT NULL DEFAULT '',
    init_point_mp TEXT NOT NULL DEFAULT '',
    pago_mp TEXT NOT NULL DEFAULT '',
    notas TEXT NOT NULL DEFAULT '',
    creado_en INTEGER DEFAULT (strftime('%s','now')),
    actualizado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS compras (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    proveedor TEXT NOT NULL DEFAULT '',
    total REAL NOT NULL DEFAULT 0,
    estado TEXT NOT NULL DEFAULT 'pedido',
    stock_revertido INTEGER NOT NULL DEFAULT 0,
    imagen TEXT NOT NULL DEFAULT '',
    detalle TEXT NOT NULL DEFAULT '',
    fecha INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS compra_historial (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    compra_id INTEGER NOT NULL REFERENCES compras(id),
    usuario_id INTEGER REFERENCES usuarios(id),
    usuario_nombre TEXT NOT NULL DEFAULT '',
    campo TEXT NOT NULL DEFAULT '',
    antes TEXT NOT NULL DEFAULT '',
    despues TEXT NOT NULL DEFAULT '',
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS ia_conversaciones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    usuario_id INTEGER REFERENCES usuarios(id),
    titulo TEXT NOT NULL DEFAULT 'Nueva conversación',
    creado_en INTEGER DEFAULT (strftime('%s','now')),
    actualizado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS ia_mensajes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    conversacion_id INTEGER NOT NULL REFERENCES ia_conversaciones(id),
    rol TEXT NOT NULL DEFAULT 'user',
    texto TEXT NOT NULL DEFAULT '',
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS compra_lineas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    compra_id INTEGER NOT NULL REFERENCES compras(id),
    descripcion TEXT NOT NULL DEFAULT '',
    codigo TEXT NOT NULL DEFAULT '',
    cantidad REAL NOT NULL DEFAULT 1,
    precio_unit REAL NOT NULL DEFAULT 0,
    precio_venta REAL NOT NULL DEFAULT 0,
    precio_venta_explicito INTEGER NOT NULL DEFAULT 0,
    producto_id INTEGER REFERENCES productos(id),
    estado TEXT NOT NULL DEFAULT 'nuevo',
    candidatos TEXT NOT NULL DEFAULT '[]',
    origen TEXT NOT NULL DEFAULT 'ia',
    modo_stock TEXT NOT NULL DEFAULT 'sumar',
    unidad_medida TEXT NOT NULL DEFAULT 'unidad',
    confirmado INTEGER NOT NULL DEFAULT 0,
    aplicado INTEGER NOT NULL DEFAULT 0,
    aplicado_en INTEGER,
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS compra_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    compra_id INTEGER NOT NULL REFERENCES compras(id),
    producto_id INTEGER NOT NULL REFERENCES productos(id),
    cantidad REAL NOT NULL DEFAULT 1,
    precio_unit REAL NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS facturas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    numero TEXT NOT NULL,
    venta_id INTEGER REFERENCES ventas(id),
    cliente_id INTEGER REFERENCES clientes(id),
    tipo TEXT NOT NULL DEFAULT 'B',
    subtotal REAL NOT NULL DEFAULT 0,
    iva REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL DEFAULT 0,
    estado TEXT NOT NULL DEFAULT 'emitida',
    fecha INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS usuarios (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    usuario TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL DEFAULT '',
    rol TEXT NOT NULL DEFAULT 'miembro',
    sucursal_id INTEGER REFERENCES sucursales(id),
    permisos TEXT NOT NULL DEFAULT '[]',
    activo INTEGER NOT NULL DEFAULT 1,
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS wa_etapas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    nombre TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT 'slate',
    orden INTEGER NOT NULL DEFAULT 0,
    es_exito INTEGER NOT NULL DEFAULT 0,
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS wa_contactos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    jid TEXT NOT NULL UNIQUE,
    telefono TEXT NOT NULL DEFAULT '',
    numero_lead TEXT NOT NULL DEFAULT '',
    nombre TEXT NOT NULL DEFAULT '',
    avatar TEXT DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    notas TEXT NOT NULL DEFAULT '',
    responsable_id INTEGER REFERENCES usuarios(id),
    etapa_id INTEGER REFERENCES wa_etapas(id),
    orden INTEGER NOT NULL DEFAULT 0,
    ultimo_mensaje TEXT NOT NULL DEFAULT '',
    ultimo_mensaje_en INTEGER DEFAULT (strftime('%s','now')),
    no_leidos INTEGER NOT NULL DEFAULT 0,
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS wa_mensajes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contacto_id INTEGER NOT NULL REFERENCES wa_contactos(id),
    wa_id TEXT DEFAULT '',
    desde_mi INTEGER NOT NULL DEFAULT 0,
    texto TEXT NOT NULL DEFAULT '',
    tipo TEXT NOT NULL DEFAULT 'texto',
    timestamp INTEGER DEFAULT (strftime('%s','now')),
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS wa_presupuestos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    contacto_id INTEGER NOT NULL REFERENCES wa_contactos(id),
    estado TEXT NOT NULL DEFAULT 'borrador',
    total REAL NOT NULL DEFAULT 0,
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS wa_presupuesto_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    presupuesto_id INTEGER NOT NULL REFERENCES wa_presupuestos(id),
    producto_id INTEGER REFERENCES productos(id),
    descripcion TEXT NOT NULL DEFAULT '',
    cantidad REAL NOT NULL DEFAULT 1,
    precio_unit REAL NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS stock_sucursal (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    producto_id INTEGER NOT NULL REFERENCES productos(id),
    sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
    cantidad REAL NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS stock_transito (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    producto_id INTEGER NOT NULL REFERENCES productos(id),
    sucursal_id INTEGER NOT NULL REFERENCES sucursales(id),
    cantidad REAL NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS stock_movimientos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    origen_id INTEGER NOT NULL REFERENCES sucursales(id),
    destino_id INTEGER NOT NULL REFERENCES sucursales(id),
    usuario_id INTEGER REFERENCES usuarios(id),
    usuario_nombre TEXT NOT NULL DEFAULT '',
    nota TEXT NOT NULL DEFAULT '',
    unidades INTEGER NOT NULL DEFAULT 0,
    estado TEXT NOT NULL DEFAULT 'recibido',
    recibido_por TEXT NOT NULL DEFAULT '',
    recepcion_nota TEXT NOT NULL DEFAULT '',
    recibido_en INTEGER,
    creado_en INTEGER DEFAULT (strftime('%s','now'))
  )`,
  `CREATE TABLE IF NOT EXISTS stock_movimiento_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    movimiento_id INTEGER NOT NULL REFERENCES stock_movimientos(id),
    producto_id INTEGER NOT NULL REFERENCES productos(id),
    descripcion TEXT NOT NULL DEFAULT '',
    cantidad INTEGER NOT NULL DEFAULT 1,
    cantidad_verificada INTEGER,
    cantidad_recibida INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS gastos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sucursal_id INTEGER REFERENCES sucursales(id),
    movimiento_id INTEGER REFERENCES stock_movimientos(id),
    concepto TEXT NOT NULL DEFAULT '',
    categoria TEXT NOT NULL DEFAULT 'otros',
    monto REAL NOT NULL DEFAULT 0,
    fecha INTEGER DEFAULT (strftime('%s','now'))
  )`,
];

// ALTER idempotentes para DBs ya existentes (SQLite no soporta ADD COLUMN IF
// NOT EXISTS → si la columna ya existe, el execute tira error y lo ignoramos).
const alters = [
  `ALTER TABLE caja_turnos ADD COLUMN apertura_usuario TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE caja_turnos ADD COLUMN caja_id INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE caja_turnos ADD COLUMN perfil_config TEXT NOT NULL DEFAULT '{}'`,
  `ALTER TABLE caja_turnos ADD COLUMN fondo_origen TEXT NOT NULL DEFAULT 'ultimo_cierre'`,
  `ALTER TABLE caja_turnos ADD COLUMN fondo_caso TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE caja_turnos ADD COLUMN franja TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE caja_turnos ADD COLUMN vence_en INTEGER`,
  `ALTER TABLE caja_turnos ADD COLUMN motivo_cierre_requerido INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE caja_turnos ADD COLUMN cierre_automatico INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE cajas ADD COLUMN perfil_id INTEGER REFERENCES caja_perfiles(id)`,
  `ALTER TABLE sucursales ADD COLUMN es_deposito INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE sucursales ADD COLUMN es_punto_venta INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE sucursales ADD COLUMN es_mayorista INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE sucursales ADD COLUMN deposito_id INTEGER REFERENCES sucursales(id)`,
  `ALTER TABLE caja_turnos ADD COLUMN apertura_estado TEXT NOT NULL DEFAULT 'aprobada'`,
  `ALTER TABLE caja_turnos ADD COLUMN apertura_revisada_por TEXT`,
  `ALTER TABLE caja_turnos ADD COLUMN apertura_revisada_en INTEGER`,
  `ALTER TABLE caja_turnos ADD COLUMN anulacion_motivo TEXT`,
  `ALTER TABLE caja_revisiones ADD COLUMN tipo TEXT NOT NULL DEFAULT 'cierre'`,
  `ALTER TABLE caja_turnos ADD COLUMN responsable_usuario TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE caja_turnos ADD COLUMN fondo_contado REAL`,
  `ALTER TABLE caja_turnos ADD COLUMN detalle_apertura TEXT NOT NULL DEFAULT '{}'`,
  `ALTER TABLE caja_turnos ADD COLUMN detalle_cierre TEXT NOT NULL DEFAULT '{}'`,
  `ALTER TABLE caja_turnos ADD COLUMN declarado_cierre REAL`,
  `ALTER TABLE caja_turnos ADD COLUMN aprobado_por TEXT`,
  `ALTER TABLE caja_turnos ADD COLUMN aprobado_en INTEGER`,
  `ALTER TABLE caja_turnos ADD COLUMN motivo_apertura TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE caja_turnos ADD COLUMN arqueo_en INTEGER`,
  `ALTER TABLE caja_turnos ADD COLUMN fondo_esperado REAL`,
  `ALTER TABLE caja_turnos ADD COLUMN diferencia_apertura REAL`,
  `ALTER TABLE caja_extracciones ADD COLUMN saldo_restante REAL`,
  `ALTER TABLE caja_extracciones ADD COLUMN entregado_a TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE venta_devoluciones ADD COLUMN repuesto_stock INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE promociones ADD COLUMN precio_fijo REAL`,
  `ALTER TABLE promociones ADD COLUMN cantidades TEXT NOT NULL DEFAULT '{}'`,
  `ALTER TABLE promociones ADD COLUMN alcance TEXT NOT NULL DEFAULT 'productos'`,
  `ALTER TABLE ventas ADD COLUMN caja_turno_id INTEGER REFERENCES caja_turnos(id)`,
  `ALTER TABLE ventas ADD COLUMN cajero TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wa_contactos ADD COLUMN numero_lead TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wa_contactos ADD COLUMN email TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wa_contactos ADD COLUMN notas TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wa_contactos ADD COLUMN responsable_id INTEGER REFERENCES usuarios(id)`,
  `ALTER TABLE wa_contactos ADD COLUMN lid TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE wa_etapas ADD COLUMN es_exito INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE ventas ADD COLUMN medio_pago TEXT NOT NULL DEFAULT 'efectivo'`,
  `ALTER TABLE ventas ADD COLUMN efectivo_recibido REAL`,
  `ALTER TABLE ventas ADD COLUMN vuelto REAL`,
  `ALTER TABLE ventas ADD COLUMN efectivo_antes REAL`,
  `ALTER TABLE ventas ADD COLUMN efectivo_despues REAL`,
  `ALTER TABLE ventas ADD COLUMN referencia TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE compras ADD COLUMN imagen TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE compras ADD COLUMN detalle TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE ventas ADD COLUMN sucursal_id INTEGER REFERENCES sucursales(id)`,
  `ALTER TABLE compras ADD COLUMN sucursal_id INTEGER REFERENCES sucursales(id)`,
  `ALTER TABLE compras ADD COLUMN proveedor_id INTEGER REFERENCES proveedores(id)`,
  `ALTER TABLE usuarios ADD COLUMN sucursal_id INTEGER REFERENCES sucursales(id)`,
  `ALTER TABLE clientes ADD COLUMN sucursal_id INTEGER REFERENCES sucursales(id)`,
  `ALTER TABLE compras ADD COLUMN stock_revertido INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE ventas ADD COLUMN mayorista INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE compras ADD COLUMN formato_id INTEGER REFERENCES proveedor_formatos(id)`,
  `ALTER TABLE compras ADD COLUMN formato_sugerido TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE proveedor_formatos ADD COLUMN instrucciones TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE proveedor_formatos ADD COLUMN ejemplo TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE proveedor_formatos ADD COLUMN origen TEXT NOT NULL DEFAULT 'manual'`,
  `ALTER TABLE proveedor_formatos ADD COLUMN ultimo_uso_en INTEGER`,
  `ALTER TABLE proveedor_formatos ADD COLUMN codigo_proveedor INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE compra_lineas ADD COLUMN descripcion_original TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE compra_lineas ADD COLUMN codigo_original TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE compra_lineas ADD COLUMN cantidad_original REAL`,
  `ALTER TABLE compra_lineas ADD COLUMN precio_original REAL`,
  `ALTER TABLE compra_lineas ADD COLUMN regla_id INTEGER`,
  `ALTER TABLE compra_lineas ADD COLUMN factor REAL NOT NULL DEFAULT 1`,
  `ALTER TABLE productos ADD COLUMN activo INTEGER NOT NULL DEFAULT 1`,
  `ALTER TABLE productos ADD COLUMN unidad_medida TEXT NOT NULL DEFAULT 'unidad'`,
  `ALTER TABLE compra_lineas ADD COLUMN modo_stock TEXT NOT NULL DEFAULT 'sumar'`,
  `ALTER TABLE compra_lineas ADD COLUMN unidad_medida TEXT NOT NULL DEFAULT 'unidad'`,
  `ALTER TABLE compra_lineas ADD COLUMN precio_venta_explicito INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE stock_movimientos ADD COLUMN estado TEXT NOT NULL DEFAULT 'recibido'`,
  `ALTER TABLE stock_movimientos ADD COLUMN recibido_por TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE stock_movimientos ADD COLUMN recepcion_nota TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE stock_movimientos ADD COLUMN recibido_en INTEGER`,
  `ALTER TABLE stock_movimiento_items ADD COLUMN cantidad_recibida INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE stock_movimiento_items ADD COLUMN cantidad_verificada INTEGER`,
];

// Índices que importan para las listas más consultadas
const indices = [
  `CREATE INDEX IF NOT EXISTS idx_cambios_precio_sucursal ON cambios_precio(sucursal_id, id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_proveedores_nombre ON proveedores(lower(nombre))`,
  `CREATE INDEX IF NOT EXISTS idx_proveedor_articulos_proveedor ON proveedor_articulos(proveedor_id)`,
  `CREATE INDEX IF NOT EXISTS idx_proveedor_formatos_proveedor ON proveedor_formatos(proveedor_id)`,
  `CREATE INDEX IF NOT EXISTS idx_stock_conocimiento_proveedor ON stock_conocimiento(proveedor_id, actualizado_en)`,
  `CREATE INDEX IF NOT EXISTS idx_stock_conocimiento_producto ON stock_conocimiento(producto_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ia_mensajes_conv ON ia_mensajes(conversacion_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ia_conv_usuario ON ia_conversaciones(usuario_id)`,
  `CREATE INDEX IF NOT EXISTS idx_compra_hist_compra ON compra_historial(compra_id)`,
  `CREATE INDEX IF NOT EXISTS idx_compra_lineas_compra ON compra_lineas(compra_id)`,
  `CREATE INDEX IF NOT EXISTS idx_tienda_pedidos_estado ON tienda_pedidos(estado_entrega)`,
  `CREATE INDEX IF NOT EXISTS idx_tienda_meta_oferta ON tienda_producto_meta(oferta_del_dia)`,
  // Un producto tiene una sola fila por sucursal: el UNIQUE es lo que hace
  // seguro el upsert de src/lib/stock.ts.
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_sucursal_par ON stock_sucursal(producto_id, sucursal_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_transito_par ON stock_transito(producto_id, sucursal_id)`,
  `CREATE INDEX IF NOT EXISTS idx_stock_transito_suc ON stock_transito(sucursal_id)`,
  `CREATE INDEX IF NOT EXISTS idx_mov_estado_destino ON stock_movimientos(estado, destino_id)`,
  `CREATE INDEX IF NOT EXISTS idx_stock_sucursal_suc ON stock_sucursal(sucursal_id)`,
  `CREATE INDEX IF NOT EXISTS idx_mov_items_mov ON stock_movimiento_items(movimiento_id)`,
  `CREATE INDEX IF NOT EXISTS idx_gastos_sucursal ON gastos(sucursal_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ventas_sucursal ON ventas(sucursal_id)`,
  `CREATE INDEX IF NOT EXISTS idx_ventas_sucursal_fecha ON ventas(sucursal_id, fecha DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_ventas_fecha ON ventas(fecha DESC, id DESC)`,
  // Métricas de ventas: filtran por estado y rango de fecha (con o sin local),
  // y cruzan las líneas por venta, producto y turno de caja.
  `CREATE INDEX IF NOT EXISTS idx_ventas_estado_fecha ON ventas(estado, fecha)`,
  `CREATE INDEX IF NOT EXISTS idx_ventas_estado_sucursal_fecha ON ventas(estado, sucursal_id, fecha)`,
  `CREATE INDEX IF NOT EXISTS idx_ventas_turno ON ventas(caja_turno_id)`,
  `CREATE INDEX IF NOT EXISTS idx_venta_items_venta ON venta_items(venta_id)`,
  `CREATE INDEX IF NOT EXISTS idx_venta_items_producto ON venta_items(producto_id)`,
  `CREATE INDEX IF NOT EXISTS idx_caja_aperturas_pendientes ON caja_turnos(apertura_estado, sucursal_id, id)`,
  `CREATE INDEX IF NOT EXISTS idx_caja_cierres_pendientes ON caja_turnos(estado, sucursal_id, id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS idx_caja_abierta ON caja_turnos(caja_id) WHERE estado = 'abierta'`,
  `CREATE INDEX IF NOT EXISTS idx_caja_turnos_caja ON caja_turnos(caja_id, id DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_caja_turnos_vencimiento ON caja_turnos(estado, vence_en)`,
  `CREATE INDEX IF NOT EXISTS idx_caja_turnos_apertura ON caja_turnos(caja_id, abierto_en)`,
  `CREATE INDEX IF NOT EXISTS idx_caja_turnos_motivo ON caja_turnos(caja_id, responsable_usuario, motivo_cierre_requerido)`,
  `CREATE INDEX IF NOT EXISTS idx_compras_sucursal ON compras(sucursal_id)`,
];

// Etapas por defecto del kanban (se siembran solo si la tabla está vacía)
const etapasDefault: [string, string][] = [
  ["Leads entrantes", "blue"],
  ["Contactados", "amber"],
  ["En negociación", "violet"],
  ["Ganados", "emerald"],
  ["Perdidos", "rose"],
];

async function migrate() {
  console.log("Creando tablas…");
  for (const sql of statements) {
    await client.execute(sql);
  }
  // La autorización por clave de cambios de precio fue retirada; eliminar el hash anterior.
  await client.execute("DROP TABLE IF EXISTS precio_seguridad");
  await client.execute("DELETE FROM caja_intentos WHERE usuario LIKE 'precio:%'");

  // Migración de columnas para DBs ya creadas (idempotente)
  let nuevaColumnaRecibida = false;
  for (const sql of alters) {
    try {
      await client.execute(sql);
      if (sql.includes("stock_movimiento_items ADD COLUMN cantidad_recibida")) nuevaColumnaRecibida = true;
    } catch (error) {
      // Solo se tolera una columna existente; un error real bloquea el despliegue.
      if (!(error instanceof Error) || !error.message.toLowerCase().includes("duplicate column name")) throw error;
    }
  }
  await client.execute("DROP INDEX IF EXISTS idx_caja_turno_activo");
  await client.execute("DROP INDEX IF EXISTS idx_caja_abierta");
  await client.execute("INSERT OR IGNORE INTO cajas (sucursal_id, numero) SELECT id, 1 FROM sucursales");
  await client.execute("UPDATE caja_turnos SET caja_id = (SELECT id FROM cajas WHERE sucursal_id = caja_turnos.sucursal_id AND numero = 1) WHERE caja_id = 0");
  // Perfiles de caja: las cajas sin perfil usan "Por defecto", que reproduce el funcionamiento anterior.
  await client.execute({ sql: "INSERT INTO caja_perfiles (nombre, config, por_defecto) SELECT 'Por defecto', ?, 1 WHERE NOT EXISTS (SELECT 1 FROM caja_perfiles)", args: [JSON.stringify(CONFIG_POR_DEFECTO)] });
  // Las aperturas y los cierres ya no se aprueban: lo pendiente se da por aprobado y queda anotado.
  await client.execute("UPDATE caja_turnos SET apertura_estado = 'aprobada', apertura_revisada_por = 'Migración: sin aprobación', apertura_revisada_en = strftime('%s','now') WHERE apertura_estado = 'pendiente'");
  await client.execute("UPDATE caja_turnos SET estado = 'cerrada', aprobado_por = 'Migración: sin aprobación', aprobado_en = strftime('%s','now') WHERE estado = 'pendiente'");
  if (nuevaColumnaRecibida) {
    await client.execute("UPDATE stock_movimiento_items SET cantidad_recibida = cantidad");
  }
  await client.execute("UPDATE stock_movimiento_items SET cantidad_verificada = cantidad WHERE cantidad_verificada IS NULL AND movimiento_id IN (SELECT id FROM stock_movimientos WHERE estado = 'recibido')");

  for (const sql of indices) {
    await client.execute(sql);
  }

  await client.execute("INSERT OR IGNORE INTO app_revision (id, version) VALUES (1, 0)");
  const { rows: tablas } = await client.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('app_revision', 'caja_intentos', 'caja_seguridad')");
  const tablasEnVivo = tablas.map(row => String(row.name));
  for (const tabla of tablasEnVivo) {
    const nombreSeguro = tabla.replaceAll('"', '""');
    for (const operacion of ["INSERT", "UPDATE", "DELETE"]) {
      await client.execute(`CREATE TRIGGER IF NOT EXISTS "rev_${nombreSeguro}_${operacion.toLowerCase()}" AFTER ${operacion} ON "${nombreSeguro}" BEGIN UPDATE app_revision SET version = version + 1 WHERE id = 1; END`);
    }
  }

  // Estados viejos de compras → nuevo flujo de control
  await client.execute("UPDATE compras SET estado = 'pedido' WHERE estado = 'pendiente'");
  await client.execute("UPDATE compras SET estado = 'verificado' WHERE estado = 'recibida'");

  // Sembrar etapas del kanban de WhatsApp si aún no existen
  const { rows } = await client.execute("SELECT COUNT(*) AS n FROM wa_etapas");
  if (Number(rows[0]?.n ?? 0) === 0) {
    console.log("Sembrando etapas de WhatsApp…");
    for (let i = 0; i < etapasDefault.length; i++) {
      const [nombre, color] = etapasDefault[i];
      await client.execute({
        sql: "INSERT INTO wa_etapas (nombre, color, orden) VALUES (?, ?, ?)",
        args: [nombre, color, i],
      });
    }
  }

  // La etapa "Ganados" es la de "venta exitosa" (requiere presupuesto)
  await client.execute("UPDATE wa_etapas SET es_exito = 1 WHERE nombre = 'Ganados'");

  // Backfill del nº de lead para contactos previos a esta columna
  await client.execute(
    "UPDATE wa_contactos SET numero_lead = 'L-' || printf('%04d', id) WHERE numero_lead IS NULL OR numero_lead = ''"
  );

  // Primera sucursal: hasta ahora todo el stock era de un solo local, así que
  // se crea "Casa Central" y se le adjudica lo que ya había cargado.
  const { rows: sucs } = await client.execute("SELECT COUNT(*) AS n FROM sucursales");
  if (Number(sucs[0]?.n ?? 0) === 0) {
    console.log("Sembrando sucursal inicial…");
    await client.execute({
      sql: "INSERT INTO sucursales (nombre, direccion, activo, orden) VALUES (?, '', 1, 0)",
      args: [process.env.SUCURSAL_INICIAL || "Casa Central"],
    });
  }
  await client.execute("INSERT OR IGNORE INTO cajas (sucursal_id, numero) SELECT id, 1 FROM sucursales");
  await client.execute("UPDATE cajas SET perfil_id = (SELECT id FROM caja_perfiles ORDER BY por_defecto DESC, id LIMIT 1) WHERE perfil_id IS NULL");

  // La sucursal más vieja es la que absorbe los datos previos a esta migración.
  const { rows: base } = await client.execute(
    "SELECT id FROM sucursales ORDER BY orden, id LIMIT 1"
  );
  const sucursalBase = Number(base[0]?.id ?? 0);
  if (sucursalBase) {
    await client.execute({ sql: "UPDATE usuarios SET sucursal_id = ? WHERE rol = 'miembro' AND sucursal_id IS NULL", args: [sucursalBase] });
    // Backfill del desglose: todo producto sin filas por sucursal arranca con
    // su stock total en la sucursal base.
    await client.execute({
      sql: `INSERT INTO stock_sucursal (producto_id, sucursal_id, cantidad)
            SELECT p.id, ?, p.stock FROM productos p
            WHERE p.activo = 1 AND NOT EXISTS (SELECT 1 FROM stock_sucursal s WHERE s.producto_id = p.id)`,
      args: [sucursalBase],
    });
    await client.execute({
      sql: "UPDATE ventas SET sucursal_id = ? WHERE sucursal_id IS NULL AND canal <> 'online'",
      args: [sucursalBase],
    });
    await client.execute({
      sql: "UPDATE compras SET sucursal_id = ? WHERE sucursal_id IS NULL",
      args: [sucursalBase],
    });
  }

  await client.execute("UPDATE compras SET proveedor_id = (SELECT id FROM proveedores WHERE lower(nombre) = lower(compras.proveedor) ORDER BY id LIMIT 1) WHERE proveedor_id IS NULL AND proveedor <> ''");

  await client.execute("UPDATE clientes SET sucursal_id = (SELECT v.sucursal_id FROM ventas v WHERE v.cliente_id = clientes.id AND v.sucursal_id IS NOT NULL ORDER BY v.id DESC LIMIT 1) WHERE sucursal_id IS NULL AND EXISTS (SELECT 1 FROM ventas v WHERE v.cliente_id = clientes.id AND v.sucursal_id IS NOT NULL)");

  // Sembrar usuario admin si la tabla está vacía (login DB desde el arranque;
  // el admin por env sigue funcionando como respaldo)
  const { rows: us } = await client.execute("SELECT COUNT(*) AS n FROM usuarios");
  if (Number(us[0]?.n ?? 0) === 0) {
    const handle = process.env.AUTH_USER || "admin";
    const pass = process.env.AUTH_PASSWORD || "admin";
    console.log(`Sembrando usuario admin (${handle})…`);
    await client.execute({
      sql: "INSERT INTO usuarios (nombre, usuario, password_hash, rol, permisos, activo) VALUES (?, ?, ?, 'admin', ?, 1)",
      args: ["Administrador", handle, hashPassword(pass), JSON.stringify(MODULOS)],
    });
  }

  const { rows: respaldos } = await client.execute("SELECT COUNT(*) AS n FROM stock_respaldos");
  if (Number(respaldos[0]?.n ?? 0) === 0) {
    await db.transaction(tx => guardarRespaldoStock(tx, "Respaldo inicial", "Sistema"));
  }

  console.log("Esquema de base de datos listo.");
}

migrate();
