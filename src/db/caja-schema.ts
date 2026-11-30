import { sqliteTable, integer, text, real } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
export const cajaTurnos = sqliteTable("caja_turnos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sucursalId: integer("sucursal_id").notNull(),
  cajaId: integer("caja_id").notNull(),
  responsable: text("responsable").notNull(),
  responsableUsuario: text("responsable_usuario").notNull().default(""),
  aperturaUsuario: text("apertura_usuario").notNull().default(""),
  aperturaEstado: text("apertura_estado").notNull().default("aprobada"),
  aperturaRevisadaPor: text("apertura_revisada_por"),
  aperturaRevisadaEn: integer("apertura_revisada_en", { mode: "timestamp" }),
  anulacionMotivo: text("anulacion_motivo"),
  fondoContado: real("fondo_contado"),
  detalleApertura: text("detalle_apertura").notNull().default("{}"),
  detalleCierre: text("detalle_cierre").notNull().default("{}"),
  declaradoCierre: real("declarado_cierre"),
  aprobadoPor: text("aprobado_por"),
  aprobadoEn: integer("aprobado_en", { mode: "timestamp" }),
  cerradoPor: text("cerrado_por"),
  fondoInicial: real("fondo_inicial").notNull(),
  fondoEsperado: real("fondo_esperado"),
  diferenciaApertura: real("diferencia_apertura"),
  motivoApertura: text("motivo_apertura").notNull().default(""),
  arqueoEn: integer("arqueo_en", { mode: "timestamp" }),
  estado: text("estado").notNull().default("abierta"),
  abiertoEn: integer("abierto_en", { mode: "timestamp" }).default(sql`(strftime('%s','now'))`),
  cerradoEn: integer("cerrado_en", { mode: "timestamp" }),
  efectivoEsperado: real("efectivo_esperado"),
  efectivoContado: real("efectivo_contado"),
  diferencia: real("diferencia"),
  resumen: text("resumen"),
  observaciones: text("observaciones").notNull().default(""),
  // Configuración del perfil vigente al abrir: los cambios de perfil aplican desde la próxima apertura.
  perfilConfig: text("perfil_config").notNull().default("{}"),
  fondoOrigen: text("fondo_origen").notNull().default("ultimo_cierre"),
  fondoCaso: text("fondo_caso").notNull().default(""),
  franja: text("franja").notNull().default(""),
  venceEn: integer("vence_en", { mode: "timestamp" }),
  motivoCierreRequerido: integer("motivo_cierre_requerido", { mode: "boolean" }).notNull().default(false),
  cierreAutomatico: integer("cierre_automatico", { mode: "boolean" }).notNull().default(false),
});
export const cajaMovimientos = sqliteTable("caja_movimientos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  turnoId: integer("turno_id").notNull().references(() => cajaTurnos.id),
  tipo: text("tipo").notNull(),
  monto: real("monto").notNull(),
  motivo: text("motivo").notNull(),
  responsable: text("responsable").notNull(),
  fecha: integer("fecha", { mode: "timestamp" }).default(sql`(strftime('%s','now'))`),
});
export const cajaSeguridad = sqliteTable("caja_seguridad", {
  id: integer("id").primaryKey(),
  claveHash: text("clave_hash").notNull(),
  actualizadoPor: text("actualizado_por").notNull(),
  actualizadoEn: integer("actualizado_en", { mode: "timestamp" }).notNull(),
});
export const cajaIntentos = sqliteTable("caja_intentos", {
  usuario: text("usuario").primaryKey(),
  fallos: integer("fallos").notNull().default(0),
  bloqueadoHasta: integer("bloqueado_hasta").notNull().default(0),
});
export const cajaExtracciones = sqliteTable("caja_extracciones", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  solicitudId: text("solicitud_id").notNull().unique(),
  sucursalId: integer("sucursal_id").notNull(),
  turnoId: integer("turno_id").notNull().references(() => cajaTurnos.id),
  estadoCaja: text("estado_caja").notNull(),
  monto: real("monto").notNull(),
  saldoRestante: real("saldo_restante"),
  motivo: text("motivo").notNull(),
  entregadoA: text("entregado_a").notNull().default(""),
  responsable: text("responsable").notNull(),
  fecha: integer("fecha", { mode: "timestamp" }).default(sql`(strftime('%s','now'))`),
});
export const cajaTraspasos = sqliteTable("caja_traspasos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  turnoId: integer("turno_id").notNull().references(() => cajaTurnos.id),
  saliente: text("saliente").notNull(),
  salienteUsuario: text("saliente_usuario").notNull(),
  entrante: text("entrante"),
  entranteUsuario: text("entrante_usuario"),
  contadoSalida: real("contado_salida").notNull(),
  contadoEntrada: real("contado_entrada"),
  detalleSalida: text("detalle_salida").notNull().default("{}"),
  detalleEntrada: text("detalle_entrada"),
  esperado: real("esperado").notNull(),
  estado: text("estado").notNull().default("pendiente"),
  iniciadoEn: integer("iniciado_en", { mode: "timestamp" }).default(sql`(strftime('%s','now'))`),
  recibidoEn: integer("recibido_en", { mode: "timestamp" }),
  canceladoPor: text("cancelado_por"),
  canceladoEn: integer("cancelado_en", { mode: "timestamp" }),
  motivoCancelacion: text("motivo_cancelacion"),
});
export const cajaRevisiones = sqliteTable("caja_revisiones", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  turnoId: integer("turno_id").notNull().references(() => cajaTurnos.id),
  administrador: text("administrador").notNull(),
  contadoAnterior: real("contado_anterior").notNull(),
  contadoNuevo: real("contado_nuevo").notNull(),
  motivo: text("motivo").notNull(),
  tipo: text("tipo").notNull().default("cierre"),
  fecha: integer("fecha", { mode: "timestamp" }).default(sql`(strftime('%s','now'))`),
});
export const cajaSaldoMovimientos = sqliteTable("caja_saldo_movimientos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  turnoId: integer("turno_id").notNull().references(() => cajaTurnos.id),
  tipo: text("tipo").notNull(),
  monto: real("monto").notNull(),
  motivo: text("motivo").notNull(),
  responsable: text("responsable").notNull(),
  fecha: integer("fecha", { mode: "timestamp" }).default(sql`(strftime('%s','now'))`),
});
export const cajaPerfiles = sqliteTable("caja_perfiles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  nombre: text("nombre").notNull(),
  config: text("config").notNull().default("{}"),
  porDefecto: integer("por_defecto", { mode: "boolean" }).notNull().default(false),
  creadoEn: integer("creado_en", { mode: "timestamp" }).default(sql`(strftime('%s','now'))`),
  actualizadoEn: integer("actualizado_en", { mode: "timestamp" }).default(sql`(strftime('%s','now'))`),
});
export const cajaConfigAuditoria = sqliteTable("caja_config_auditoria", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  entidad: text("entidad").notNull(),
  entidadId: integer("entidad_id").notNull(),
  usuario: text("usuario").notNull(),
  anterior: text("anterior"),
  nuevo: text("nuevo").notNull(),
  fecha: integer("fecha", { mode: "timestamp" }).default(sql`(strftime('%s','now'))`),
});
export const cajaAlertas = sqliteTable("caja_alertas", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sucursalId: integer("sucursal_id").notNull(),
  cajaId: integer("caja_id").notNull(),
  turnoId: integer("turno_id").notNull().references(() => cajaTurnos.id),
  tipo: text("tipo").notNull(),
  detalle: text("detalle").notNull(),
  monto: real("monto"),
  creadaEn: integer("creada_en", { mode: "timestamp" }).default(sql`(strftime('%s','now'))`),
  vistaPor: text("vista_por"),
  vistaEn: integer("vista_en", { mode: "timestamp" }),
});
export const cajaRendiciones = sqliteTable("caja_rendiciones", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sucursalId: integer("sucursal_id").notNull(),
  cajaId: integer("caja_id").notNull(),
  turnoOrigenId: integer("turno_origen_id").notNull().references(() => cajaTurnos.id),
  turnoAperturaId: integer("turno_apertura_id").notNull().references(() => cajaTurnos.id),
  // Positivo: efectivo que sobró y hay que rendir. Negativo: faltante para completar el fondo fijo.
  monto: real("monto").notNull(),
  estado: text("estado").notNull().default("pendiente"),
  destino: text("destino"),
  recibidoPor: text("recibido_por"),
  confirmadoPor: text("confirmado_por"),
  confirmadoEn: integer("confirmado_en", { mode: "timestamp" }),
  creadaEn: integer("creada_en", { mode: "timestamp" }).default(sql`(strftime('%s','now'))`),
});
// Miembros que pueden operar cada caja. Una caja sin filas la usan todos los miembros
// de su sucursal con permiso de Caja; administración siempre puede.
export const cajaAccesos = sqliteTable("caja_accesos", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cajaId: integer("caja_id").notNull(),
  usuarioId: integer("usuario_id").notNull(),
});
