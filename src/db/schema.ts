export { stockConfiguracion, stockReglas } from "./stock-config-schema";
export { cajaTurnos, cajaMovimientos, cajaSeguridad, cajaIntentos, cajaExtracciones, cajaTraspasos, cajaRevisiones, cajaSaldoMovimientos, cajaPerfiles, cajaConfigAuditoria, cajaAlertas, cajaRendiciones, cajaAccesos } from "./caja-schema";
import { cajaTurnos } from "./caja-schema";
import { sqliteTable, text, integer, real } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

const now = sql`(strftime('%s','now'))`;

// Registro de cambios que escriben los triggers (ver revision-ddl.ts).
export const revisionProductos = sqliteTable("revision_productos", {
  productoId: integer("producto_id").primaryKey(),
  version: integer("version").notNull(),
});

export const stockRespaldos = sqliteTable("stock_respaldos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  motivo: text("motivo").notNull(),
  compraId: integer("compra_id"),
  usuarioNombre: text("usuario_nombre").notNull(),
  productos: integer("productos").notNull(),
  datos: text("datos").notNull(),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

// ---------------------------------------------------------------------------
// Sucursales (locales)
// ---------------------------------------------------------------------------
// Cada local con stock propio. El panel arranca en "Todas" (sin sucursal
// elegida) y desde el logo se entra a una en particular; ver src/lib/sucursal.ts.
export const sucursales = sqliteTable("sucursales", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nombre: text("nombre").notNull(),
  direccion: text("direccion").notNull().default(""),
  telefono: text("telefono").notNull().default(""),
  activo: integer("activo", { mode: "boolean" }).notNull().default(true),
  orden: integer("orden").notNull().default(0),
  esDeposito: integer("es_deposito", { mode: "boolean" }).notNull().default(false),
  esPuntoVenta: integer("es_punto_venta", { mode: "boolean" }).notNull().default(true),
  esMayorista: integer("es_mayorista", { mode: "boolean" }).notNull().default(false),
  depositoId: integer("deposito_id"),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

export const cajas = sqliteTable("cajas", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sucursalId: integer("sucursal_id").notNull().references(() => sucursales.id),
  numero: integer("numero").notNull(),
  activa: integer("activa", { mode: "boolean" }).notNull().default(true),
  perfilId: integer("perfil_id"),
});

// ---------------------------------------------------------------------------
// Productos / Stock
// ---------------------------------------------------------------------------
export const productos = sqliteTable("productos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sku: text("sku").notNull(),
  nombre: text("nombre").notNull(),
  descripcion: text("descripcion").default(""),
  categoria: text("categoria").default("General"),
  precioVenta: real("precio_venta").notNull().default(0),
  precioCompra: real("precio_compra").notNull().default(0),
  stock: real("stock").notNull().default(0),
  unidadMedida: text("unidad_medida").notNull().default("unidad"),
  activo: integer("activo", { mode: "boolean" }).notNull().default(true),
  stockMinimo: real("stock_minimo").notNull().default(5),
  imagen: text("imagen").default(""),
  // Tienda online
  publicado: integer("publicado", { mode: "boolean" }).notNull().default(false),
  descripcionWeb: text("descripcion_web").default(""),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

// Metadatos visuales de la tienda: no alteran el stock ni los datos contables.
export const tiendaProductoMeta = sqliteTable("tienda_producto_meta", {
  productoId: integer("producto_id")
    .primaryKey()
    .references(() => productos.id),
  precioAnterior: real("precio_anterior"),
  badge: text("badge").default(""),
  ofertaDelDia: integer("oferta_del_dia", { mode: "boolean" }).notNull().default(false),
});

// Condiciones de venta en cajas mayoristas. `escalas` es JSON
// [{ desde, precio }] ordenado por cantidad: se cobra el precio de la escala
// más alta alcanzada y, por debajo de la primera, el precio de venta.
// `unidadesBulto` 0 = sin bulto; con `soloBulto` solo se venden bultos cerrados.
export const productoMayorista = sqliteTable("producto_mayorista", {
  productoId: integer("producto_id")
    .primaryKey()
    .references(() => productos.id),
  escalas: text("escalas").notNull().default("[]"),
  minimo: real("minimo").notNull().default(0),
  unidadesBulto: real("unidades_bulto").notNull().default(0),
  soloBulto: integer("solo_bulto", { mode: "boolean" }).notNull().default(false),
  actualizadoPor: text("actualizado_por").notNull().default(""),
  actualizadoEn: integer("actualizado_en", { mode: "timestamp" }).default(now),
});

// Desglose del stock disponible por local. `productos.stock` es la suma
// disponible de la empresa (lo usan la caja y la tienda) y esta tabla
// dice cuánto de ese total está en cada sucursal. Las dos se escriben juntas
// desde src/lib/stock.ts: nunca tocar una sin la otra.
export const stockSucursal = sqliteTable("stock_sucursal", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  productoId: integer("producto_id").notNull().references(() => productos.id),
  sucursalId: integer("sucursal_id").notNull().references(() => sucursales.id),
  cantidad: real("cantidad").notNull().default(0),
});

// Mercadería enviada y todavía no aceptada por la sucursal de destino.
// Se muestra como "Tránsito — <sucursal>" y no está disponible para vender.
export const stockTransito = sqliteTable("stock_transito", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  productoId: integer("producto_id").notNull().references(() => productos.id),
  sucursalId: integer("sucursal_id").notNull().references(() => sucursales.id),
  cantidad: real("cantidad").notNull().default(0),
});

// Remito interno: al despachar se descuenta del origen y queda en tránsito
// del destino. La recepción acredita lo verificado o registra un rechazo.
export const stockMovimientos = sqliteTable("stock_movimientos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  origenId: integer("origen_id").notNull().references(() => sucursales.id),
  destinoId: integer("destino_id").notNull().references(() => sucursales.id),
  usuarioId: integer("usuario_id").references(() => usuarios.id),
  // Snapshot del nombre: el movimiento tiene que seguir siendo legible aunque
  // el usuario se dé de baja (mismo criterio que compra_historial).
  usuarioNombre: text("usuario_nombre").notNull().default(""),
  nota: text("nota").notNull().default(""),
  unidades: integer("unidades").notNull().default(0),
  estado: text("estado").notNull().default("recibido"), // en_transito | rechazado | recibido | devuelto
  recibidoPor: text("recibido_por").notNull().default(""),
  recepcionNota: text("recepcion_nota").notNull().default(""),
  recibidoEn: integer("recibido_en", { mode: "timestamp" }),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

export const stockMovimientoItems = sqliteTable("stock_movimiento_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  movimientoId: integer("movimiento_id").notNull().references(() => stockMovimientos.id),
  productoId: integer("producto_id").notNull().references(() => productos.id),
  descripcion: text("descripcion").notNull().default(""), // snapshot del nombre
  cantidad: integer("cantidad").notNull().default(1),
  cantidadVerificada: integer("cantidad_verificada"),
  cantidadRecibida: integer("cantidad_recibida").notNull().default(0),
});

// Gastos operativos. Nacieron para el flete de un traslado (nafta, peaje, changa)
// pero sirven para cualquier gasto suelto de una sucursal.
export const gastos = sqliteTable("gastos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sucursalId: integer("sucursal_id").references(() => sucursales.id),
  // Si el gasto salió de un traslado, queda enganchado para poder ver el costo
  // real de mover la mercadería.
  movimientoId: integer("movimiento_id").references(() => stockMovimientos.id),
  concepto: text("concepto").notNull().default(""),
  categoria: text("categoria").notNull().default("otros"), // ver src/lib/gastos.ts
  monto: real("monto").notNull().default(0),
  fecha: integer("fecha", { mode: "timestamp" }).default(now),
});

// ---------------------------------------------------------------------------
// Clientes
// ---------------------------------------------------------------------------
export const clientes = sqliteTable("clientes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sucursalId: integer("sucursal_id").references(() => sucursales.id),
  nombre: text("nombre").notNull(),
  email: text("email").default(""),
  telefono: text("telefono").default(""),
  cuit: text("cuit").default(""),
  direccion: text("direccion").default(""),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

// ---------------------------------------------------------------------------
// Ventas
// ---------------------------------------------------------------------------
export const ventas = sqliteTable("ventas", {
  cajaTurnoId: integer("caja_turno_id"),
  cajero: text("cajero").notNull().default(""),
  id: integer("id").primaryKey({ autoIncrement: true }),
  clienteId: integer("cliente_id").references(() => clientes.id),
  // Local donde se hizo la venta. Null = anterior a las sucursales (o venta
  // online sin local asignado).
  sucursalId: integer("sucursal_id").references(() => sucursales.id),
  total: real("total").notNull().default(0),
  estado: text("estado").notNull().default("completada"), // completada | pendiente | cancelada | devuelta
  canal: text("canal").notNull().default("local"), // local | online
  medioPago: text("medio_pago").notNull().default("efectivo"), // efectivo | qr | tarjeta | mercadopago
  efectivoRecibido: real("efectivo_recibido"),
  vuelto: real("vuelto"),
  efectivoAntes: real("efectivo_antes"),
  efectivoDespues: real("efectivo_despues"),
  // Id del pago en la pasarela (MercadoPago) para conciliación/idempotencia.
  referencia: text("referencia").notNull().default(""),
  facturada: integer("facturada", { mode: "boolean" }).notNull().default(false),
  // Cobrada en una caja con perfil mayorista (precios por escala).
  mayorista: integer("mayorista", { mode: "boolean" }).notNull().default(false),
  fecha: integer("fecha", { mode: "timestamp" }).default(now),
});

export const ventaDevoluciones = sqliteTable("venta_devoluciones", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ventaId: integer("venta_id").notNull().unique().references(() => ventas.id),
  turnoId: integer("turno_id").notNull().references(() => cajaTurnos.id),
  motivo: text("motivo").notNull(),
  referencia: text("referencia").notNull().default(""),
  repuestoStock: integer("repuesto_stock", { mode: "boolean" }).notNull().default(true),
  usuario: text("usuario").notNull(),
  fecha: integer("fecha", { mode: "timestamp" }).default(now),
});

export const promociones = sqliteTable("promociones", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nombre: text("nombre").notNull(),
  tipo: text("tipo").notNull(), // envio_gratis | combo | seleccionados | segunda_unidad | total | precio_fijo
  activa: integer("activa", { mode: "boolean" }).notNull().default(false),
  porcentaje: real("porcentaje").notNull().default(0),
  productoIds: text("producto_ids").notNull().default("[]"),
  precioFijo: real("precio_fijo"),
  cantidades: text("cantidades").notNull().default("{}"),
  alcance: text("alcance").notNull().default("productos"),
  cantidadCombo: integer("cantidad_combo").notNull().default(2),
  modo: text("modo").notNull().default("continua"), // unica | dias | semanal | continua
  fechaUnica: text("fecha_unica").notNull().default(""),
  mes: text("mes").notNull().default(""), // YYYY-MM
  dias: text("dias").notNull().default("[]"),
  diaSemana: integer("dia_semana").notNull().default(6),
  creadaEn: integer("creada_en", { mode: "timestamp" }).default(now),
});

export const cambiosPrecio = sqliteTable("cambios_precio", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ventaId: integer("venta_id").notNull().references(() => ventas.id),
  sucursalId: integer("sucursal_id").notNull().references(() => sucursales.id),
  usuario: text("usuario").notNull(),
  medioPago: text("medio_pago").notNull(),
  tipo: text("tipo").notNull(),
  detalle: text("detalle").notNull(),
  totalAnterior: real("total_anterior").notNull(),
  totalNuevo: real("total_nuevo").notNull(),
  fecha: integer("fecha", { mode: "timestamp" }).default(now),
});

// Datos propios del checkout público, vinculados a la venta existente.
export const tiendaPedidos = sqliteTable("tienda_pedidos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ventaId: integer("venta_id")
    .notNull()
    .unique()
    .references(() => ventas.id),
  checkoutId: text("checkout_id").notNull().unique(),
  nombre: text("nombre").notNull().default(""),
  telefono: text("telefono").notNull().default(""),
  direccion: text("direccion").notNull().default(""),
  franjaEntrega: text("franja_entrega").notNull().default(""),
  fechaEntrega: text("fecha_entrega").notNull().default(""),
  lat: real("lat"),
  lng: real("lng"),
  estadoEntrega: text("estado_entrega").notNull().default("pendiente"),
  codigoEntrega: text("codigo_entrega").notNull().default(""),
  preferenciaMp: text("preferencia_mp").notNull().default(""),
  initPointMp: text("init_point_mp").notNull().default(""),
  pagoMp: text("pago_mp").notNull().default(""),
  notas: text("notas").notNull().default(""),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
  actualizadoEn: integer("actualizado_en", { mode: "timestamp" }).default(now),
});

export const ventaItems = sqliteTable("venta_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ventaId: integer("venta_id").notNull().references(() => ventas.id),
  productoId: integer("producto_id").notNull().references(() => productos.id),
  cantidad: real("cantidad").notNull().default(1),
  precioUnit: real("precio_unit").notNull().default(0),
});

// ---------------------------------------------------------------------------
// Compras
// ---------------------------------------------------------------------------
export const proveedores = sqliteTable("proveedores", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nombre: text("nombre").notNull(),
  cuit: text("cuit").notNull().default(""),
  contacto: text("contacto").notNull().default(""),
  telefono: text("telefono").notNull().default(""),
  email: text("email").notNull().default(""),
  direccion: text("direccion").notNull().default(""),
  notas: text("notas").notNull().default(""),
  activo: integer("activo", { mode: "boolean" }).notNull().default(true),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

export const proveedorArticulos = sqliteTable("proveedor_articulos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  proveedorId: integer("proveedor_id").notNull().references(() => proveedores.id),
  codigo: text("codigo").notNull(),
  nombre: text("nombre").notNull(),
  marca: text("marca").notNull().default(""),
  categoria: text("categoria").notNull().default(""),
  unidad: text("unidad").notNull().default("unidad"),
  precio: real("precio").notNull().default(0),
  moneda: text("moneda").notNull().default("ARS"),
  activo: integer("activo", { mode: "boolean" }).notNull().default(true),
  actualizadoEn: integer("actualizado_en", { mode: "timestamp" }).default(now),
});

export const proveedorFormatos = sqliteTable("proveedor_formatos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  proveedorId: integer("proveedor_id").notNull().references(() => proveedores.id),
  nombre: text("nombre").notNull(),
  clase: text("clase").notNull().default("catalogo"), // catalogo | comprobante
  tipoArchivo: text("tipo_archivo").notNull().default("csv"),
  hoja: text("hoja").notNull().default(""),
  filaEncabezado: integer("fila_encabezado").notNull().default(1),
  separador: text("separador").notNull().default("auto"),
  campos: text("campos").notNull().default("{}"), // campo -> { origen, transformacion }
  notas: text("notas").notNull().default(""),
  // Base de conocimiento de la carga por foto: texto que se le pasa a la IA al
  // leer este comprobante y una foto de ejemplo (ruta en /api/uploads/formatos).
  instrucciones: text("instrucciones").notNull().default(""),
  ejemplo: text("ejemplo").notNull().default(""),
  origen: text("origen").notNull().default("manual"), // manual | detectado
  // El código de los renglones es interno del proveedor (no el SKU / código de
  // barras de los productos): no se busca por SKU ni se usa como SKU nuevo.
  codigoProveedor: integer("codigo_proveedor", { mode: "boolean" }).notNull().default(false),
  ultimoUsoEn: integer("ultimo_uso_en", { mode: "timestamp" }),
  actualizadoEn: integer("actualizado_en", { mode: "timestamp" }).default(now),
});

// Base de conocimiento de la carga de stock: qué producto es cada renglón que
// manda un proveedor. Se aprende al confirmar cargas y se edita en
// /admin/stock/conocimiento. Ver docs/base-conocimiento-stock.md.
export const stockConocimiento = sqliteTable("stock_conocimiento", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  proveedorId: integer("proveedor_id").notNull().references(() => proveedores.id),
  // c:<código> o d:<descripción normalizada>; única por proveedor.
  clave: text("clave").notNull(),
  codigoOrigen: text("codigo_origen").notNull().default(""),
  descripcionOrigen: text("descripcion_origen").notNull().default(""),
  productoId: integer("producto_id").notNull().references(() => productos.id),
  // Unidades de stock por cada unidad del comprobante (caja x12 → 12).
  factor: real("factor").notNull().default(1),
  unidadMedida: text("unidad_medida").notNull().default("unidad"),
  origen: text("origen").notNull().default("aprendida"), // aprendida | manual
  activa: integer("activa", { mode: "boolean" }).notNull().default(true),
  usos: integer("usos").notNull().default(0),
  ultimoUsoEn: integer("ultimo_uso_en", { mode: "timestamp" }),
  creadoPor: text("creado_por").notNull().default(""),
  actualizadoPor: text("actualizado_por").notNull().default(""),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
  actualizadoEn: integer("actualizado_en", { mode: "timestamp" }).default(now),
});

export const compras = sqliteTable("compras", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  proveedor: text("proveedor").notNull().default(""),
  proveedorId: integer("proveedor_id").references(() => proveedores.id),
  // Sucursal que recibe la mercadería: es a la que se le suma el stock al
  // confirmar la recepción del remito.
  sucursalId: integer("sucursal_id").references(() => sucursales.id),
  total: real("total").notNull().default(0),
  // pedido | falta_controlar | verificado (legacy: recibida | pendiente)
  estado: text("estado").notNull().default("pedido"),
  stockRevertido: integer("stock_revertido", { mode: "boolean" }).notNull().default(false),
  // Foto del remito/factura del proveedor (ruta pública en /uploads/compras)
  imagen: text("imagen").notNull().default(""),
  // Detalle en texto: se puede escribir a mano o transcribir la imagen con IA
  detalle: text("detalle").notNull().default(""),
  // Formato de comprobante elegido al iniciar la carga, y el que describió la
  // IA cuando no había ninguno (JSON), para ofrecer guardarlo.
  formatoId: integer("formato_id").references(() => proveedorFormatos.id),
  formatoSugerido: text("formato_sugerido").notNull().default(""),
  fecha: integer("fecha", { mode: "timestamp" }).default(now),
});

// Auditoría de cambios de una compra: quién tocó qué, cuándo y con qué valores.
export const compraHistorial = sqliteTable("compra_historial", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  compraId: integer("compra_id").notNull().references(() => compras.id),
  usuarioId: integer("usuario_id").references(() => usuarios.id),
  // Snapshot del nombre: el historial tiene que seguir siendo legible aunque
  // el usuario se dé de baja.
  usuarioNombre: text("usuario_nombre").notNull().default(""),
  campo: text("campo").notNull().default(""),
  antes: text("antes").notNull().default(""),
  despues: text("despues").notNull().default(""),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

// Borrador de recepción: lo que se leyó de la foto del remito (o se agregó a
// mano) ANTES de tocar el stock. Vive aparte de compra_items porque una línea
// puede todavía no tener producto: puede ser uno nuevo, o uno dudoso que una
// persona tiene que resolver. Recién al confirmar se mueve el stock, y ahí
// se escriben los compra_items.
export const compraLineas = sqliteTable("compra_lineas", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  compraId: integer("compra_id").notNull().references(() => compras.id),
  descripcion: text("descripcion").notNull().default(""),
  codigo: text("codigo").notNull().default(""), // SKU / código de barras del remito
  cantidad: real("cantidad").notNull().default(1),
  modoStock: text("modo_stock").notNull().default("sumar"), // sumar | fijar (inventario)
  unidadMedida: text("unidad_medida").notNull().default("unidad"), // unidad | kg
  precioUnit: real("precio_unit").notNull().default(0), // costo unitario
  precioVenta: real("precio_venta").notNull().default(0),
  precioVentaExplicito: integer("precio_venta_explicito", { mode: "boolean" }).notNull().default(false),
  productoId: integer("producto_id").references(() => productos.id),
  // match | duda | nuevo (ver src/lib/recepcion.ts)
  estado: text("estado").notNull().default("nuevo"),
  // JSON con los productos parecidos y su puntaje, para el menú de "Revisar"
  candidatos: text("candidatos").notNull().default("[]"),
  origen: text("origen").notNull().default("ia"), // ia | manual
  // Una persona confirmó explícitamente esta línea (obligatorio para crear un
  // producto nuevo o para aceptar un match dudoso).
  confirmado: integer("confirmado", { mode: "boolean" }).notNull().default(false),
  // Ya se aplicó al stock: la línea queda como historia y no se vuelve a sumar.
  aplicado: integer("aplicado", { mode: "boolean" }).notNull().default(false),
  aplicadoEn: integer("aplicado_en", { mode: "timestamp" }),
  // Lo que se leyó del comprobante antes de reglas y ediciones: es lo que se
  // aprende al confirmar. Vacío en renglones a mano o de archivos.
  descripcionOriginal: text("descripcion_original").notNull().default(""),
  codigoOriginal: text("codigo_original").notNull().default(""),
  cantidadOriginal: real("cantidad_original"),
  precioOriginal: real("precio_original"),
  // Regla de stock_conocimiento aplicada y unidades por bulto.
  reglaId: integer("regla_id"),
  factor: real("factor").notNull().default(1),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

export const diferenciasPrecios = sqliteTable("diferencias_precios", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  compraId: integer("compra_id").notNull(),
  productoId: integer("producto_id").notNull(),
  sucursalId: integer("sucursal_id"),
  nombre: text("nombre").notNull(),
  codigo: text("codigo").notNull(),
  costoAnterior: real("costo_anterior").notNull(),
  costoNuevo: real("costo_nuevo").notNull(),
  porcentaje: real("porcentaje").notNull(),
  ventaAnterior: real("venta_anterior").notNull(),
  ventaSugerida: real("venta_sugerida"),
  ventaNueva: real("venta_nueva").notNull(),
  revalorizado: integer("revalorizado", { mode: "boolean" }).notNull().default(false),
  usuarioNombre: text("usuario_nombre").notNull(),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

export const compraItems = sqliteTable("compra_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  compraId: integer("compra_id").notNull().references(() => compras.id),
  productoId: integer("producto_id").notNull().references(() => productos.id),
  cantidad: real("cantidad").notNull().default(1),
  precioUnit: real("precio_unit").notNull().default(0),
});

// ---------------------------------------------------------------------------
// Facturación
// ---------------------------------------------------------------------------
export const facturas = sqliteTable("facturas", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  numero: text("numero").notNull(),
  ventaId: integer("venta_id").references(() => ventas.id),
  clienteId: integer("cliente_id").references(() => clientes.id),
  tipo: text("tipo").notNull().default("B"), // A | B | C
  subtotal: real("subtotal").notNull().default(0),
  iva: real("iva").notNull().default(0),
  total: real("total").notNull().default(0),
  estado: text("estado").notNull().default("emitida"), // emitida | pagada | anulada
  fecha: integer("fecha", { mode: "timestamp" }).default(now),
});

// ---------------------------------------------------------------------------
// Usuarios / Equipo (login + permisos)
// ---------------------------------------------------------------------------
export const usuarios = sqliteTable("usuarios", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nombre: text("nombre").notNull(),
  usuario: text("usuario").notNull().unique(), // handle de login
  email: text("email").notNull().default(""),
  passwordHash: text("password_hash").notNull().default(""), // scrypt: salt:hash
  rol: text("rol").notNull().default("miembro"), // admin | miembro
  sucursalId: integer("sucursal_id").references(() => sucursales.id),
  permisos: text("permisos").notNull().default("[]"), // JSON: módulos permitidos
  activo: integer("activo", { mode: "boolean" }).notNull().default(true),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

// ---------------------------------------------------------------------------
// WhatsApp — CRM Kanban
// ---------------------------------------------------------------------------
// Etapas = columnas del tablero kanban (Leads entrantes, Contactados, …)
export const waEtapas = sqliteTable("wa_etapas", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nombre: text("nombre").notNull(),
  color: text("color").notNull().default("slate"), // clave de color del badge
  orden: integer("orden").notNull().default(0),
  // Etapa de "venta exitosa": mover una card aquí exige un presupuesto cargado.
  esExito: integer("es_exito", { mode: "boolean" }).notNull().default(false),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

// Contactos = cada card del kanban (un usuario de WhatsApp)
export const waContactos = sqliteTable("wa_contactos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  jid: text("jid").notNull().unique(), // 549111234567@s.whatsapp.net
  // jid alterno @lid de la cuenta (WhatsApp LID). Permite matchear las
  // respuestas entrantes que llegan como XXXX@lid con el contacto creado al
  // enviar (que está como telefono@s.whatsapp.net). "" si no se conoce.
  lid: text("lid").notNull().default(""),
  telefono: text("telefono").notNull().default(""),
  numeroLead: text("numero_lead").notNull().default(""), // nº de lead único (L-0001)
  nombre: text("nombre").notNull().default(""),
  avatar: text("avatar").default(""),
  email: text("email").notNull().default(""),
  notas: text("notas").notNull().default(""),
  responsableId: integer("responsable_id").references(() => usuarios.id),
  etapaId: integer("etapa_id").references(() => waEtapas.id),
  orden: integer("orden").notNull().default(0), // posición dentro de la columna
  ultimoMensaje: text("ultimo_mensaje").notNull().default(""),
  ultimoMensajeEn: integer("ultimo_mensaje_en", { mode: "timestamp" }).default(now),
  noLeidos: integer("no_leidos").notNull().default(0),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

// Presupuestos = cotización con ítems del stock para un lead. Tener uno con
// total > 0 es requisito para mover la card a la etapa de "venta exitosa".
export const waPresupuestos = sqliteTable("wa_presupuestos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contactoId: integer("contacto_id").notNull().references(() => waContactos.id),
  estado: text("estado").notNull().default("borrador"), // borrador | enviado | aprobado
  total: real("total").notNull().default(0),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

export const waPresupuestoItems = sqliteTable("wa_presupuesto_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  presupuestoId: integer("presupuesto_id").notNull().references(() => waPresupuestos.id),
  productoId: integer("producto_id").references(() => productos.id),
  descripcion: text("descripcion").notNull().default(""), // snapshot del nombre
  cantidad: integer("cantidad").notNull().default(1),
  precioUnit: real("precio_unit").notNull().default(0),
});

// Mensajes = historial de chat por contacto
export const waMensajes = sqliteTable("wa_mensajes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  contactoId: integer("contacto_id").notNull().references(() => waContactos.id),
  waId: text("wa_id").default(""), // id del mensaje en WhatsApp (dedup)
  desdeMi: integer("desde_mi", { mode: "boolean" }).notNull().default(false),
  texto: text("texto").notNull().default(""),
  tipo: text("tipo").notNull().default("texto"), // texto | imagen | audio | video | documento | otro
  timestamp: integer("timestamp", { mode: "timestamp" }).default(now),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

// ---------------------------------------------------------------------------
// Asistente IA — historial de conversaciones
// ---------------------------------------------------------------------------
export const iaConversaciones = sqliteTable("ia_conversaciones", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  usuarioId: integer("usuario_id").references(() => usuarios.id),
  titulo: text("titulo").notNull().default("Nueva conversación"),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
  actualizadoEn: integer("actualizado_en", { mode: "timestamp" }).default(now),
});

export const iaMensajes = sqliteTable("ia_mensajes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  conversacionId: integer("conversacion_id").notNull().references(() => iaConversaciones.id),
  rol: text("rol").notNull().default("user"), // user | assistant
  texto: text("texto").notNull().default(""),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(now),
});

export type Sucursal = typeof sucursales.$inferSelect;
export type StockSucursal = typeof stockSucursal.$inferSelect;
export type StockTransito = typeof stockTransito.$inferSelect;
export type StockMovimiento = typeof stockMovimientos.$inferSelect;
export type StockMovimientoItem = typeof stockMovimientoItems.$inferSelect;
export type Gasto = typeof gastos.$inferSelect;
export type Promocion = typeof promociones.$inferSelect;
export type Producto = typeof productos.$inferSelect;
export type TiendaProductoMeta = typeof tiendaProductoMeta.$inferSelect;
export type ProductoMayorista = typeof productoMayorista.$inferSelect;
export type TiendaPedido = typeof tiendaPedidos.$inferSelect;
export type IaConversacion = typeof iaConversaciones.$inferSelect;
export type IaMensaje = typeof iaMensajes.$inferSelect;
export type Cliente = typeof clientes.$inferSelect;
export type Venta = typeof ventas.$inferSelect;
export type Compra = typeof compras.$inferSelect;
export type CompraHistorial = typeof compraHistorial.$inferSelect;
export type CompraLinea = typeof compraLineas.$inferSelect;
export type Factura = typeof facturas.$inferSelect;
export type Usuario = typeof usuarios.$inferSelect;
export type WaEtapa = typeof waEtapas.$inferSelect;
export type WaContacto = typeof waContactos.$inferSelect;
export type WaMensaje = typeof waMensajes.$inferSelect;
export type WaPresupuesto = typeof waPresupuestos.$inferSelect;
export type WaPresupuestoItem = typeof waPresupuestoItems.$inferSelect;
