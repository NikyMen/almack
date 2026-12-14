"use client";
import { Overlay } from "@/components/overlay";

import { createPortal } from "react-dom";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import {
  ScanText, Plus, Trash2, Loader2, Search, AlertTriangle, PackagePlus,
  CheckCircle2, X, Link2, ListChecks, Save, ArrowRight, Upload, BookOpen, Undo2,
} from "lucide-react";
import type { ImpactoLinea } from "@/lib/precios-stock";
import { money } from "@/lib/format";
import {
  ETIQUETA_LINEA, ESTILO_LINEA, parseCandidatos,
  type Candidato, type EstadoLinea, type ResumenRecepcion,
} from "@/lib/recepcion";
import type { Compra, CompraLinea } from "@/db/schema";
import {
  unificarLineasCompra, cancelarCargaStock, impactosRecepcion, importarArchivoCompra, lineasCompra, leerRemitoCompra, analizarDetalleCompra, agregarLineaCompra,
  actualizarLineaCompra, vincularLineaCompra,
  eliminarLineaCompra, buscarProductosCompra, resumenRecepcion, aplicarRecepcion,
  quitarReglaLinea, cambiarFactorLinea, formatoSugeridoCompra, guardarFormatoDetectado, descartarFormatoSugerido,
} from "@/app/admin/(protected)/compras/actions";

type LineaVista = CompraLinea & { multiplicador?: number | null; permitePrecioManual?: boolean };
type Modo = "reemplazar" | "agregar";

/**
 * Borrador de recepción de una compra: acá se arma y se corrige lo que se va a
 * cargar al stock. Todo lo de esta pantalla es reversible; lo único que no lo
 * es está detrás del botón "Cargar al stock", que siempre pide confirmación.
 */
export function CompraRecepcion({ compra, onCambio, onCancelar, permitePrecioManual = false, leerAlAbrir = false }: { compra: Compra; onCambio: () => void; onCancelar?: () => void; permitePrecioManual?: boolean; leerAlAbrir?: boolean }) {
  const [lineas, setLineas] = useState<LineaVista[] | null>(null);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [leyendo, setLeyendo] = useState(false);
  const [guardandoLineas, setGuardandoLineas] = useState(0);
  const guardadores = useRef(new Map<number, () => Promise<boolean>>());
  const [guardandoTodos, setGuardandoTodos] = useState(false);
  const [cancelando, setCancelando] = useState(false);
  const [agregando, setAgregando] = useState(false);
  const [impactos, setImpactos] = useState<ImpactoLinea[]>([]);
  const [resumen, setResumen] = useState<ResumenRecepcion | null>(null);
  const [sugerido, setSugerido] = useState<Awaited<ReturnType<typeof formatoSugeridoCompra>>>(null);
  const [, startTransition] = useTransition();
  const revisarFormato = useCallback(async () => { setSugerido(await formatoSugeridoCompra(compra.id)); }, [compra.id]);
  useEffect(() => { revisarFormato(); }, [revisarFormato]);

  const cargar = useCallback(async () => {
    setLineas(await lineasCompra(compra.id));
  }, [compra.id]);

  useEffect(() => {
    let vigente = true;
    lineasCompra(compra.id).then((l) => vigente && setLineas(l));
    return () => { vigente = false; };
  }, [compra.id]);

  const pendientes = (lineas ?? []).filter((l) => !l.aplicado);
  const aplicadas = (lineas ?? []).filter((l) => l.aplicado);
  const cuenta = (e: EstadoLinea) => pendientes.filter((l) => l.estado === e).length;

  // Las dos lecturas (foto y detalle) comparten el mismo ida y vuelta: si ya
  // hay borrador, preguntamos si es otra hoja del remito o una foto mejor.
  async function leer(fuente: "imagen" | "detalle", modo?: Modo) {
    setError(""); setAviso(""); setLeyendo(true);
    const r = fuente === "imagen"
      ? await leerRemitoCompra(compra.id, modo)
      : await analizarDetalleCompra(compra.id, modo);
    setLeyendo(false);

    if (!r.ok) {
      if ("requiereConfirmacion" in r && r.requiereConfirmacion) {
        const sumar = confirm(
          `${r.error}\n\nAceptar = sumar lo nuevo al borrador (otra hoja del remito).\n` +
          `Cancelar = elegir si querés reemplazarlo.`
        );
        if (sumar) return leer(fuente, "agregar");
        if (confirm("¿Reemplazar el borrador pendiente por esta lectura?")) return leer(fuente, "reemplazar");
        return;
      }
      return setError(r.error);
    }

    await cargar(); await revisarFormato();
    const s = r.sugerencias;
    const extra = s?.proveedor || s?.total
      ? ` En el comprobante dice: ${s.proveedor || "sin proveedor"}${s.total ? ` · total ${money(s.total)}` : ""}.`
      : "";
    setAviso(`Se leyeron ${r.lineas} renglones${r.porRegla ? `, ${r.porRegla} resueltos por reglas guardadas` : ""}. Revisalos antes de cargar al stock.${extra}`);
  }

  // Carga recién creada con la foto del comprobante: se leen los productos sin
  // otro clic. Si la foto ya se transcribió al identificar, se usa ese texto.
  const leidaAlAbrir = useRef(false);
  useEffect(() => {
    if (!leerAlAbrir || leidaAlAbrir.current) return;
    leidaAlAbrir.current = true;
    leer(compra.detalle.trim() ? "detalle" : "imagen");
  }, [leerAlAbrir]);

  async function guardarTodos() {
    setGuardandoTodos(true); setError(""); setAviso("");
    try {
      for (const guardar of Array.from(guardadores.current.values())) {
        if (!await guardar()) return;
      }
      const unificadas = await unificarLineasCompra(compra.id);
      await cargar();
      await abrirConfirmacion();
      if (unificadas) setAviso(`Se agruparon ${unificadas} renglones repetidos sumando sus cantidades. Revisá las unidades antes de confirmar: si subiste el mismo comprobante varias veces, corregí la cantidad.`);
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudieron guardar todos los registros."); }
    finally { setGuardandoTodos(false); }
  }

  async function abrirConfirmacion() {
    setError(""); setAviso("");
    try {
      setImpactos(await impactosRecepcion(compra.id));
      setResumen(await resumenRecepcion(compra.id));
    } catch (e) { setError((e as Error).message); }
  }

  async function cancelar() {
    if (!confirm("¿Cancelar la carga y descartar todos los registros pendientes? Los registros ya aplicados se conservan.")) return;
    setCancelando(true); setError(""); setAviso("");
    try {
      const r = await cancelarCargaStock(compra.id);
      if (!r.ok) { setError(r.error); return; }
      setResumen(null); setAgregando(false);
      await cargar(); onCambio(); onCancelar?.();
      setAviso("Carga cancelada. Se descartaron los registros pendientes.");
    } catch { setError("No se pudo cancelar la carga. Intentá nuevamente."); }
    finally { setCancelando(false); }
  }

  const ocupado = leyendo || guardandoTodos || guardandoLineas > 0 || cancelando || resumen !== null;
  const botonesCarga = <div className="flex flex-wrap gap-2">
    <button className="btn-primary gap-2" disabled={ocupado || !pendientes.length} onClick={guardarTodos}>
      {guardandoTodos ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Guardar todos y revisar carga <ArrowRight className="h-4 w-4" />
    </button>
    <button className="btn-ghost text-rose-600" disabled={ocupado || lineas === null} onClick={cancelar}>
      {cancelando ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />} Cancelar carga
    </button>
  </div>;

  async function aplicar(actualizarCosto: boolean, revalorizar: number[], aceptarNoPositivos: boolean) {
    setError(""); setAviso("");
    let aplicados = 0;
    let creados = 0;
    let actualizados = 0;
    let impactosActuales = impactos;
    try {
      for (let intento = 0; intento < 100; intento++) {
        const r = await aplicarRecepcion(compra.id, { confirmado: true, aceptarNoPositivos, actualizarCosto, revalorizar, impactos: impactosActuales });
        if (!r.ok) { setResumen(null); await cargar(); setError(`${r.error} ${aplicados ? `Se aplicaron ${aplicados} renglones; los restantes siguen en el borrador.` : ""}`); return; }
        aplicados += r.lineas; creados += r.creados; actualizados += r.actualizados;
        setAviso(`Aplicando inventario… ${aplicados} renglones listos, ${r.pendientesRestantes} pendientes.`);
        if (!r.pendientesRestantes) {
          setResumen(null); await cargar(); onCambio();
          setAviso(`Listo: ${aplicados} renglones aplicados · ${actualizados} productos existentes · ${creados} productos nuevos (sin publicar).`);
          return;
        }
        impactosActuales = await impactosRecepcion(compra.id);
      }
      throw new Error("La carga no terminó. Volvé a abrir el borrador para continuar.");
    } catch (e) { setResumen(null); await cargar(); setError(`${e instanceof Error ? e.message : "Falló la conexión."} ${aplicados ? `Se aplicaron ${aplicados} renglones; los restantes siguen pendientes.` : ""}`); }
  }

  return (
    <section className="rounded-xl border border-slate-200 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="label mb-0 flex items-center gap-1.5">
          <ListChecks className="h-3.5 w-3.5" /> Carga al stock
        </p>
        {pendientes.length > 0 && (
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <span className={`badge ${ESTILO_LINEA.match}`}>{cuenta("match")} ya en stock</span>
            <span className={`badge ${ESTILO_LINEA.duda}`}>{cuenta("duda")} a revisar</span>
            <span className={`badge ${ESTILO_LINEA.nuevo}`}>{cuenta("nuevo")} nuevos</span>
          </div>
        )}
      </div>

      {(pendientes.length > 0 || onCancelar) && <div className="mb-4">{botonesCarga}</div>}

      <div className="mb-3 block rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 text-sm font-medium">
        <span className="block">Subir ticket o documento</span>
        <label className="btn-primary mt-3 cursor-pointer gap-2 transition hover:-translate-y-0.5 hover:shadow-md focus-within:ring-2 focus-within:ring-emerald-600">
          {leyendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          {leyendo ? "Procesando comprobante…" : "Elegir comprobante"}
        <input type="file" className="sr-only" accept=".jpg,.jpeg,.png,.webp,.gif,.xlsx,.csv,.tsv,.docx,.txt" disabled={ocupado}
          onChange={async e => {
            const archivo = e.target.files?.[0]; if (!archivo) return;
            const fd = new FormData(); fd.set("archivo", archivo);
            setLeyendo(true); setError(""); setAviso("");
            try {
              const modo = pendientes.length ? (confirm(`Hay ${pendientes.length} renglones pendientes. ¿Reemplazarlos por este archivo? Cancelar deja el borrador intacto.`) ? "reemplazar" : null) : "agregar";
              if (!modo) { setLeyendo(false); e.target.value = ""; return; }
              const r = await importarArchivoCompra(compra.id, fd, modo);
              if (!r.ok) setError(r.error);
              else { await cargar(); await revisarFormato(); setAviso(`${r.lineas} productos extraídos${r.porRegla ? ` (${r.porRegla} por reglas guardadas)` : ""}. Los saldos negativos se convertirán a 0 al confirmar; los SKU sin coincidencia se crearán como productos nuevos.`); }
            } catch { setError("No se pudo procesar el archivo. Intentá nuevamente."); }
            finally { setLeyendo(false); e.target.value = ""; }
          }} />
        </label>
        <span className="mt-2 block text-xs font-normal text-slate-500">Foto, Excel (.xlsx), CSV, Word (.docx) o TXT · hasta 8 MB. Excel/CSV: Nombre, Código y Cantidad; Costo unitario es opcional. Si dice “Stock actual”, fija el saldo final de cada producto; los negativos pasan a 0. Nada se aplica sin confirmar.</span>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-ghost" disabled={!compra.imagen || ocupado} onClick={() => leer("imagen")}>
          {leyendo ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanText className="h-4 w-4" />}
          Leer productos de la foto
        </button>
        <button className="btn-ghost" disabled={!compra.detalle.trim() || ocupado} onClick={() => leer("detalle")}>
          <ScanText className="h-4 w-4" /> Analizar detalle
        </button>
        <button className="btn-ghost" disabled={ocupado} onClick={() => setAgregando((v) => !v)}>
          <Plus className="h-4 w-4" /> Agregar a mano
        </button>
      </div>
      <p className="mt-2 text-xs text-slate-400">
        Nada de esto toca el stock todavía. Los remitos suman; una planilla con “Stock actual” fija el saldo revisado al confirmar.
      </p>

      {error && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-600">{error}</p>}
      {aviso && <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{aviso}</p>}
      {sugerido && <FormatoSugerido compraId={compra.id} sugerido={sugerido} onListo={(mensaje) => { setSugerido(null); if (mensaje) setAviso(mensaje); onCambio(); }} onError={setError} />}

      {agregando && (
        <NuevaLinea
          compraId={compra.id}
          permitePrecioManual={permitePrecioManual}
          onDone={async (ok) => {
            setAgregando(false);
            if (ok) await cargar();
          }}
        />
      )}

      <div className="mt-4 space-y-2">
        {lineas === null ? (
          <p className="flex items-center gap-2 text-sm text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Cargando renglones…
          </p>
        ) : pendientes.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 p-4 text-center text-sm text-slate-400">
            No hay nada pendiente de cargar. Sacá la foto del remito y tocá “Leer productos de la foto”.
          </p>
        ) : (
          pendientes.map((l) => (
            <Fila
              key={l.id}
              linea={l}
              repetidas={pendientes.filter(p => l.codigo.trim() && p.codigo.trim() === l.codigo.trim()).length}
              bloqueado={guardandoTodos || leyendo || cancelando || resumen !== null}
              registrar={(id, guardar) => { if (guardar) guardadores.current.set(id, guardar); else guardadores.current.delete(id); }}
              onGuardando={delta => setGuardandoLineas(n => n + delta)}
              onCambio={cargar}
              onError={setError}
              startTransition={startTransition}
            />
          ))
        )}
      </div>

      {pendientes.length > 0 && (
        <div className="mt-4">{botonesCarga}</div>
      )}

      {aplicadas.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-xs text-slate-500">
            {aplicadas.length} renglones ya cargados al stock
          </summary>
          <ul className="mt-2 space-y-1 text-xs text-slate-500">
            {aplicadas.map((l) => (
              <li key={l.id} className="flex items-center gap-2">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span className="truncate">{l.descripcion}</span>
                <span className="ml-auto shrink-0 tabular-nums">{l.modoStock === "fijar" ? `Saldo ${Math.max(0, l.cantidad)}` : `+${l.cantidad}`}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      {resumen && createPortal(
        <ConfirmarCarga permitePrecioManual={Boolean(lineas?.some(l => l.permitePrecioManual))} impactos={impactos} resumen={resumen} onCancelar={() => setResumen(null)} onConfirmar={aplicar} />, document.body
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------

function NuevaLinea({
  compraId,
  onDone,
  permitePrecioManual,
}: {
  compraId: number;
  onDone: (ok: boolean) => void;
  permitePrecioManual: boolean;
}) {
  const [guardando, setGuardando] = useState(false);
  const [descripcion, setDescripcion] = useState("");
  const [codigo, setCodigo] = useState("");
  const [cantidad, setCantidad] = useState("1");
  const [unidadMedida, setUnidadMedida] = useState<"unidad" | "kg">("unidad");
  const [modoStock, setModoStock] = useState<"sumar" | "fijar">("sumar");
  const [precioUnit, setPrecioUnit] = useState("");
  const [precioVenta, setPrecioVenta] = useState("");
  const [elegido, setElegido] = useState<Candidato | null>(null);
  const [crearNuevo, setCrearNuevo] = useState(false);
  const [candidatos, setCandidatos] = useState<Candidato[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [errorLocal, setErrorLocal] = useState("");
  const consulta = codigo.trim() || descripcion.trim();

  useEffect(() => {
    if (elegido || crearNuevo || !consulta) { setCandidatos([]); setBuscando(false); return; }
    let vigente = true;
    const timer = window.setTimeout(async () => {
      setBuscando(true);
      try {
        const encontrados = await buscarProductosCompra(consulta);
        if (vigente) setCandidatos(encontrados);
      } catch {
        if (vigente) setErrorLocal("No se pudo buscar en stock. Intentá nuevamente.");
      } finally {
        if (vigente) setBuscando(false);
      }
    }, 250);
    return () => { vigente = false; window.clearTimeout(timer); };
  }, [consulta, elegido, crearNuevo]);

  function seleccionar(c: Candidato) {
    setElegido(c); setCrearNuevo(false); setCandidatos([]); setErrorLocal("");
    setDescripcion(c.nombre); setCodigo(c.sku);
    setUnidadMedida(c.unidadMedida === "kg" ? "kg" : "unidad");
    setPrecioUnit(c.precioCompra ? String(c.precioCompra) : "");
    setPrecioVenta("");
  }

  function editarDescripcion(valor: string) {
    setDescripcion(valor); setElegido(null); setCrearNuevo(false); setErrorLocal("");
  }

  function editarCodigo(valor: string) {
    setCodigo(valor); setElegido(null); setCrearNuevo(false); setErrorLocal("");
  }

  return (
    <form
      className="mt-3 space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!elegido && !crearNuevo) { setErrorLocal("Elegí un producto de la lista o indicá que es uno nuevo."); return; }
        setErrorLocal("");
        setGuardando(true);
        try {
          const r = await agregarLineaCompra(compraId, {
            productoId: elegido?.id ?? null,
            crearNuevo,
            descripcion, codigo, cantidad: Number(cantidad), unidadMedida,
            modoStock, precioUnit: Number(precioUnit || 0),
            ...(permitePrecioManual && precioVenta.trim() ? { precioVenta: Number(precioVenta) } : {}),
          });
          if (!r.ok) { setErrorLocal(r.error); return; }
          onDone(true);
        } catch { setErrorLocal("No se pudo agregar el producto. Intentá nuevamente."); }
        finally { setGuardando(false); }
      }}
    >
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-xs font-medium text-slate-600">Producto / descripción
          <input className="input mt-1" value={descripcion} onChange={e => editarDescripcion(e.target.value)} placeholder="Buscar por nombre o descripción" required autoFocus />
        </label>
        <label className="text-xs font-medium text-slate-600">Código / SKU
          <input className="input mt-1 font-mono" value={codigo} onChange={e => editarCodigo(e.target.value)} placeholder="Escribir o escanear código" />
        </label>
      </div>
      {!elegido && !crearNuevo && consulta && <div className="rounded-lg border border-slate-200 bg-white p-2">
        <p className="mb-1 text-xs font-semibold text-slate-600">{buscando ? "Buscando productos…" : candidatos.length ? "Elegí el producto existente" : "Sin coincidencias visibles"}</p>
        {candidatos.length > 0 && <div className="max-h-48 space-y-1 overflow-y-auto">{candidatos.map(c => <button key={c.id} type="button" className="flex w-full items-start justify-between gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-lime/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime" onClick={() => seleccionar(c)}><span><strong className="block">{c.nombre}</strong>{c.descripcion && <span className="block text-xs text-slate-500">{c.descripcion}</span>}</span><span className="shrink-0 font-mono text-xs text-slate-500">{c.sku}</span></button>)}</div>}
        <button type="button" className="mt-2 text-xs font-medium text-slate-600 underline hover:text-navy" onClick={() => { setCrearNuevo(true); setCandidatos([]); setErrorLocal(""); }}>No es ninguno: crear producto nuevo</button>
      </div>}
      {elegido && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Se sumará a <strong>{elegido.nombre}</strong> · {elegido.sku} <button type="button" className="ml-2 underline" onClick={() => setElegido(null)}>Cambiar</button></p>}
      {crearNuevo && <p className="rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-800">Se creará un producto nuevo al confirmar la carga. <button type="button" className="underline" onClick={() => setCrearNuevo(false)}>Buscar existente</button></p>}
      <div className={`grid gap-2 sm:grid-cols-2 ${permitePrecioManual ? "lg:grid-cols-5" : "lg:grid-cols-4"}`}>
        <label className="text-xs font-medium text-slate-600">Cantidad<input type="number" min={modoStock === "fijar" ? 0 : 0.001} step={unidadMedida === "kg" ? "0.001" : "1"} className="input mt-1" value={cantidad} onChange={e => setCantidad(e.target.value)} required /></label>
        <label className="text-xs font-medium text-slate-600">Unidad<select className="input mt-1" value={unidadMedida} onChange={e => setUnidadMedida(e.target.value as "unidad" | "kg")} disabled={Boolean(elegido)}><option value="unidad">Unidad</option><option value="kg">Peso (kg)</option></select></label>
        <label className="text-xs font-medium text-slate-600">Aplicar stock<select className="input mt-1" value={modoStock} onChange={e => setModoStock(e.target.value as "sumar" | "fijar")}><option value="sumar">Sumar cantidad</option><option value="fijar">Fijar saldo final</option></select></label>
        <label className="text-xs font-medium text-slate-600">Costo unitario ($)<input type="number" min="0" step="0.01" inputMode="decimal" className="input mt-1" value={precioUnit} onChange={e => setPrecioUnit(e.target.value)} placeholder="0" /></label>
        {permitePrecioManual && <label className="text-xs font-medium text-slate-600">Precio de venta ($) · opcional<input type="number" min="0" step="0.01" inputMode="decimal" className="input mt-1" value={precioVenta} onChange={e => setPrecioVenta(e.target.value)} placeholder="Automático" /></label>}
      </div>
      {errorLocal && <p role="alert" className="text-xs text-rose-600">{errorLocal}</p>}
      <div className="flex gap-2"><button type="submit" className="btn-primary" disabled={guardando}>
        {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Agregar al borrador
      </button><button type="button" className="btn-ghost" onClick={() => onDone(false)} disabled={guardando}>Cancelar</button></div>
    </form>
  );
}

// ---------------------------------------------------------------------------

function Fila({
  linea,
  onCambio,
  onError,
  startTransition,
  onGuardando,
  registrar,
  bloqueado,
  repetidas,
}: {
  linea: LineaVista;
  onCambio: () => Promise<void>;
  onError: (e: string) => void;
  startTransition: (fn: () => void) => void;
  onGuardando: (delta: number) => void;
  registrar: (id: number, guardar: (() => Promise<boolean>) | null) => void;
  bloqueado: boolean;
  repetidas: number;
}) {
  // Los borradores locales se conservan cuando se guarda otra fila.
  const [codigo, setCodigo] = useState(linea.codigo);
  const [descripcion, setDescripcion] = useState(linea.descripcion);
  const [cantidad, setCantidad] = useState(String(linea.cantidad));
  const [unidadMedida, setUnidadMedida] = useState(linea.unidadMedida);
  const [modoStock, setModoStock] = useState(linea.modoStock);
  const [precioUnit, setPrecioUnit] = useState(String(linea.precioUnit || ""));
  const recomendado = Math.round(Number(precioUnit || 0) * (linea.multiplicador ?? 2) * 100) / 100;
  const [ventaManual, setVentaManual] = useState(linea.precioVentaExplicito);
  const calculaAutomatico = !ventaManual && linea.multiplicador != null && Number(precioUnit) > 0;
  const [precioVenta, setPrecioVenta] = useState(linea.precioVentaExplicito ? String(linea.precioVenta) : String(linea.precioVenta || (linea.estado === "nuevo" ? linea.precioUnit * (linea.multiplicador ?? 2) : "")));
  const [buscando, setBuscando] = useState(false);
  const estado = linea.estado as EstadoLinea;
  const candidatos = parseCandidatos(linea.candidatos);

  const [guardando, setGuardando] = useState(false);
  const [guardado, setGuardado] = useState(false);
  const snapshot = JSON.stringify([codigo, descripcion, cantidad, precioUnit, precioVenta, unidadMedida, modoStock, ventaManual]);
  const ultimoGuardado = useRef(JSON.stringify([linea.codigo, linea.descripcion, String(linea.cantidad), String(linea.precioUnit || ""), linea.precioVentaExplicito ? String(linea.precioVenta) : String(linea.precioVenta || ""), linea.unidadMedida, linea.modoStock, linea.precioVentaExplicito]));
  const modificado = snapshot !== ultimoGuardado.current;
  useEffect(() => {
    // Una actualización de otra fila no debe borrar este borrador local.
    if (snapshot !== ultimoGuardado.current) return;
    const venta = linea.precioVentaExplicito ? String(linea.precioVenta) : String(linea.precioVenta || "");
    setCodigo(linea.codigo); setDescripcion(linea.descripcion);
    setCantidad(String(linea.cantidad)); setPrecioUnit(String(linea.precioUnit || ""));
    setUnidadMedida(linea.unidadMedida); setModoStock(linea.modoStock);
    setPrecioVenta(venta); setVentaManual(linea.precioVentaExplicito);
    ultimoGuardado.current = JSON.stringify([linea.codigo, linea.descripcion, String(linea.cantidad), String(linea.precioUnit || ""), venta, linea.unidadMedida, linea.modoStock, linea.precioVentaExplicito]);
  }, [linea]);
  useEffect(() => {
    registrar(linea.id, () => guardar(false));
    return () => registrar(linea.id, null);
  });

  async function guardar(refrescar = true): Promise<boolean> {
    if (!modificado) return true;
    setGuardando(true); setGuardado(false);
    onGuardando(1);
    try {
      const r = await actualizarLineaCompra(linea.id, {
        descripcion,
        codigo,
        cantidad: Number(cantidad),
        unidadMedida: unidadMedida as "unidad" | "kg",
        modoStock: modoStock as "sumar" | "fijar",
        precioUnit: Number(precioUnit),
        precioVenta: calculaAutomatico ? recomendado : Number(precioVenta),
        precioVentaExplicito: ventaManual,
      });
      if (!r.ok) { onError(r.error); return false; }
      ultimoGuardado.current = snapshot;
      setGuardado(true);
      if (refrescar) await onCambio();
      return true;
    } catch { onError("No se pudo guardar el renglón."); return false; }
    finally { setGuardando(false); onGuardando(-1); }
  }

  async function vincular(productoId: number | null) {
    if (!await guardar(false)) return;
    const r = await vincularLineaCompra(linea.id, productoId);
    setBuscando(false);
    if (!r.ok) return onError(r.error);
    await onCambio();
  }

  const vinculado = candidatos.find((c) => c.id === linea.productoId);

  return (
    <div className={`rounded-xl border p-3 ${estado === "duda" ? "border-amber-200 bg-amber-50/40" : "border-slate-200"}`}>
      <label className="mb-3 block text-xs font-medium text-slate-600">Código / SKU<input disabled={bloqueado || guardando} className="input mt-1 font-mono text-xs" value={codigo} onChange={e => setCodigo(e.target.value)}  placeholder="Código / SKU" aria-label="Código del producto" /></label>
      <div className="grid gap-2 sm:grid-cols-[1fr_7rem_9rem_auto] sm:items-end">
        <label className="text-xs font-medium text-slate-600">Producto / descripción
        <input
          className="input mt-1" disabled={bloqueado || guardando}
          value={descripcion}
          onChange={(e) => setDescripcion(e.target.value)}

          aria-label="Producto"
        />
        </label>
        <label className="text-xs font-medium text-slate-600">Cantidad ({unidadMedida === "kg" ? "kg" : "unidades"})
        <input
          className="input mt-1" disabled={bloqueado || guardando}
          type="number"
          step={unidadMedida === "kg" ? "0.001" : "1"}
          value={cantidad}
          onChange={(e) => setCantidad(e.target.value)}

          aria-label="Cantidad"
        />
        </label>
        <label className="text-xs font-medium text-slate-600">Costo unitario ($)
        <input
          className="input mt-1" disabled={bloqueado || guardando}
          type="number"
          step="0.01"
          inputMode="decimal"
          value={precioUnit}
          onChange={(e) => { setPrecioUnit(e.target.value); if (!ventaManual && estado === "nuevo" && Number(e.target.value) > 0) setPrecioVenta(String(Math.round(Number(e.target.value) * (linea.multiplicador ?? 2) * 100) / 100)); }}

          placeholder="Costo"
          aria-label="Costo unitario"
        />
        </label>
        <button
          className="btn-ghost px-2 py-1 text-rose-600"
          title="Sacar del borrador"
          aria-label={`Eliminar ${descripcion}`}
          disabled={bloqueado || guardando}
          onClick={() =>
            startTransition(async () => {
              const r = await eliminarLineaCompra(linea.id);
              if (!r.ok) return onError(r.error);
              await onCambio();
            })
          }
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="mt-2 flex flex-wrap gap-3 text-xs"><label>Se vende por <select className="input mt-1" disabled={bloqueado || guardando} value={unidadMedida} onChange={e => setUnidadMedida(e.target.value)}><option value="unidad">Unidad</option><option value="kg">Peso (kg)</option></select></label><label>Cómo aplicar <select className="input mt-1" disabled={bloqueado || guardando} value={modoStock} onChange={e => setModoStock(e.target.value)}><option value="sumar">Sumar cantidad</option><option value="fijar">Fijar saldo final</option></select></label></div>
      {modoStock === "fijar" && Number(cantidad) <= 0 && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">{Number(cantidad) < 0 ? `Stock negativo (${cantidad}): la cantidad en stock se pasará a 0 al confirmar la carga.` : "Stock en 0: quedará sin disponibilidad para vender."}</p>}
      {Number(precioUnit) === 0 && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">Precio de costo no cargado. Se podrá cargar el stock sin calcular el precio de venta por multiplicador.</p>}
      {repetidas > 1 && <p className="mt-2 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">Este código aparece en {repetidas} renglones. Al continuar se agrupan como un solo producto y se suman sus unidades. Si repetiste la foto, eliminá los renglones de más.</p>}
      {(linea.reglaId !== null || linea.factor !== 1 || linea.modoStock === "sumar") && <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        {linea.reglaId !== null && <span className="badge bg-sky-50 text-sky-700" title="Se aplicó una regla de la base de conocimiento"><BookOpen className="mr-1 inline h-3 w-3" />Por regla{linea.factor !== 1 ? ` · bulto ×${linea.factor}` : ""}</span>}
        {linea.reglaId === null && linea.factor !== 1 && <span className="badge bg-slate-100 text-slate-700">Bulto ×{linea.factor}</span>}
        {linea.reglaId !== null && linea.descripcionOriginal && <span className="text-slate-500">Leído: “{linea.descripcionOriginal}”{linea.cantidadOriginal != null && linea.factor !== 1 ? ` · ${linea.cantidadOriginal} bultos` : ""}</span>}
        {linea.reglaId !== null && <button type="button" className="btn-ghost px-2 py-0.5 text-xs" disabled={bloqueado || guardando} onClick={() => startTransition(async () => { const r = await quitarReglaLinea(linea.id); if (!r.ok) return onError(r.error); await onCambio(); })}><Undo2 className="h-3 w-3" /> No aplicar</button>}
        {linea.modoStock === "sumar" && <Bulto linea={linea} bloqueado={bloqueado || guardando || modificado} onCambio={onCambio} onError={onError} />}
      </div>}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        <span className={`badge ${ESTILO_LINEA[estado]}`}>{ETIQUETA_LINEA[estado]}</span>

        {linea.productoId !== null && (
          <span className="flex items-center gap-1 text-slate-500">
            <Link2 className="h-3 w-3" />
            {vinculado ? vinculado.nombre : `producto #${linea.productoId}`} · {linea.modoStock === "fijar" ? "saldo final" : "suma"} {linea.cantidad} {linea.unidadMedida === "kg" ? "kg" : "u"}
          </span>
        )}


        <button className="btn-ghost px-2 py-0.5 text-xs" disabled={bloqueado || guardando} onClick={() => setBuscando((v) => !v)}>
          <Search className="h-3 w-3" /> {linea.productoId !== null ? "Cambiar producto" : "Buscar en stock"}
        </button>

        {linea.productoId !== null && (
          <button className="btn-ghost px-2 py-0.5 text-xs" disabled={bloqueado || guardando} onClick={() => vincular(null)}>
            Es uno nuevo
          </button>
        )}
      </div>

      {/* Los parecidos que encontró el sistema: acá se elige cuál era. */}
      {estado === "duda" && candidatos.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1 text-xs text-amber-700">
            <AlertTriangle className="h-3.5 w-3.5" /> ¿Es alguno de estos?
          </span>
          {candidatos.map((c) => (
            <button
              key={c.id}
              className="badge border border-amber-300 bg-white px-2 py-1 text-xs hover:bg-amber-100"
              disabled={bloqueado || guardando}
              onClick={() => vincular(c.id)}
            >
              {c.nombre} <span className="text-slate-400">{Math.round(c.score * 100)}%</span>
            </button>
          ))}
        </div>
      )}

      {(estado === "nuevo" || linea.precioVentaExplicito) && (
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500">
          <span>{estado === "nuevo" ? "Se va a crear sin publicar. Precio de venta ($):" : "Precio de venta indicado en el archivo ($):"}</span>
          <input
            className="input w-28 py-1" disabled={bloqueado || guardando || calculaAutomatico || !linea.permitePrecioManual}
            type="number"
            step="0.01"
            inputMode="decimal"
            value={calculaAutomatico ? recomendado : precioVenta}
            onChange={(e) => { setVentaManual(true); setPrecioVenta(e.target.value); }}

            placeholder="0"
            aria-label="Precio de venta del producto"
          />
          <button type="button" className="btn-ghost px-2 py-1 text-xs" disabled={bloqueado || guardando || Number(precioUnit) <= 0} onClick={() => { setVentaManual(false); setPrecioVenta(String(recomendado)); }}>Usar recomendado: {money(recomendado)} (costo × {linea.multiplicador ?? 2})</button>
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
        <span className={`text-xs ${modificado ? "text-amber-700" : "text-emerald-700"}`} role="status">
          {guardando ? "Guardando…" : modificado ? "Cambios sin guardar" : guardado ? "Cambios guardados" : "Sin cambios pendientes"}
        </span>
        <button type="button" className="btn-ghost gap-2 transition hover:border-emerald-400 hover:bg-emerald-50 hover:shadow-sm" disabled={!modificado || bloqueado || guardando} onClick={() => guardar()}>
          {guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Guardar registro
        </button>
      </div>
      {buscando && <BuscadorProducto onElegir={vincular} onCerrar={() => setBuscando(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------

function BuscadorProducto({
  onElegir,
  onCerrar,
}: {
  onElegir: (id: number) => void;
  onCerrar: () => void;
}) {
  const [q, setQ] = useState("");
  const [resultados, setResultados] = useState<Candidato[]>([]);
  const [buscando, setBuscando] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) { setResultados([]); return; }
    let vigente = true;
    // Pequeño respiro para no consultar en cada tecla.
    const t = setTimeout(async () => {
      setBuscando(true);
      const r = await buscarProductosCompra(q);
      if (vigente) { setResultados(r); setBuscando(false); }
    }, 250);
    return () => { vigente = false; clearTimeout(t); };
  }, [q]);

  return (
    <div className="mt-2 rounded-lg border border-slate-200 bg-white p-2">
      <div className="flex items-center gap-2">
        <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        <input
          autoFocus
          className="input py-1 text-sm"
          placeholder="Buscar producto del stock…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className="btn-ghost px-2 py-1" onClick={onCerrar} aria-label="Cerrar buscador">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {buscando && <p className="mt-2 text-xs text-slate-400">Buscando…</p>}
      {!buscando && q.trim().length >= 2 && resultados.length === 0 && (
        <p className="mt-2 text-xs text-slate-400">No hay ningún producto parecido.</p>
      )}
      <ul className="mt-1 max-h-48 overflow-auto">
        {resultados.map((c) => (
          <li key={c.id}>
            <button
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-slate-50"
              onClick={() => onElegir(c.id)}
            >
              <span className="truncate">{c.nombre}</span>
              <span className="ml-auto shrink-0 font-mono text-xs text-slate-400">{c.sku}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------

function ConfirmarCarga({
  permitePrecioManual, impactos,
  resumen,
  onCancelar,
  onConfirmar,
}: {
  permitePrecioManual: boolean;
  impactos: ImpactoLinea[];
  resumen: ResumenRecepcion;
  onCancelar: () => void;
  onConfirmar: (actualizarCosto: boolean, revalorizar: number[], aceptarNoPositivos: boolean) => Promise<void>;
}) {
  const [actualizarCosto, setActualizarCosto] = useState(true);
  const [revalorizar, setRevalorizar] = useState<number[]>([]);
  const [aplicando, setAplicando] = useState(false);
  const [aceptarNoPositivos, setAceptarNoPositivos] = useState(false);
  const bloqueado = resumen.dudas > 0 || resumen.sinConfirmar > 0 || (resumen.noPositivos > 0 && !aceptarNoPositivos);

  return (
    <Overlay className="overlay" onClick={() => !aplicando && onCancelar()}>
      <div className="sheet sm:max-w-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="border-b border-slate-100 px-5 py-4">
          <h3 className="text-lg font-semibold">Confirmá antes de cargar</h3>
          <p className="text-sm text-slate-500">Los registros ya están guardados. Revisá el saldo final y confirmá para aplicarlos al inventario.</p>
        </div>

        <div className="space-y-4 p-5 text-sm">
          <p className="rounded-lg bg-emerald-50 p-3 text-emerald-800">Revisá las cantidades. Los remitos suman; las filas de inventario fijan el saldo final mostrado abajo.</p>
          <ul className="space-y-1.5">
            <li className="flex justify-between gap-3">
              <span>Productos que ya tenés</span>
              <b className="tabular-nums">
                {resumen.existentes.lineas} · {resumen.existentes.unidades}
              </b>
            </li>
            <li className="flex justify-between gap-3">
              <span>Productos nuevos a crear</span>
              <b className="tabular-nums">
                {resumen.nuevos.lineas} · {resumen.nuevos.unidades}
              </b>
            </li>
            <li className="flex justify-between gap-3 border-t border-slate-100 pt-1.5">
              <span>{resumen.inventario ? "Valor según archivo" : "Costo total de lo que entra"}</span>
              <b className="tabular-nums">{money(resumen.costo)}</b>
            </li>
          </ul>

          <div className="max-h-72 space-y-2 overflow-auto">
            {impactos.map(i => <div key={i.lineaId} className="rounded-xl border border-slate-200 p-3">
              <p className="font-semibold">{i.nombre} <span className="font-mono text-xs text-slate-400">{i.codigo}</span></p>
              <p className="mt-1 text-xs text-slate-500">Stock en destino: {i.stockAnterior} → {i.stockNuevo} {i.unidadMedida === "kg" ? "kg" : "u"} · {i.modoStock === "fijar" ? "saldo final" : "ingreso"} · Costo: {money(i.costoAnterior)} → {money(i.costoNuevo)}</p>
              {i.modoStock === "fijar" && (i.cantidad ?? 0) < 0 && <p className="mt-2 text-xs text-amber-900">Stock negativo en el archivo ({i.cantidad}): se guardará en 0.</p>}
              {i.costoNuevo === 0 && <p className="mt-2 text-xs text-amber-900">Precio de costo no cargado. Se conserva el precio de venta mostrado, sin aplicar el multiplicador.</p>}
              {i.precioExplicito && <p className="mt-2 rounded-lg bg-lime/15 p-2 text-sm font-medium text-navy">Precio de venta del archivo: {money(i.ventaNueva ?? 0)}. Se aplicará al cargar.</p>}
              {!i.precioExplicito && i.multiplicador != null && i.costoNuevo > 0 && <p className="mt-2 rounded-lg bg-lime/15 p-2 text-sm font-medium text-navy">Precio automático: {money(i.costoNuevo)} × {i.multiplicador} = {money(i.ventaNueva ?? 0)}. Se aplicará al cargar.</p>}
              {!i.precioExplicito && (i.multiplicador == null || i.costoNuevo === 0) && i.ventaAnterior === 0 && i.ventaNueva !== undefined && <p className="mt-2 text-sm">Precio de venta al crear: {money(i.ventaNueva)}</p>}
              {!i.precioExplicito && i.multiplicador == null && i.porcentaje !== null && Math.abs(i.porcentaje) > 0.000001 && <>
                <p className={`mt-2 text-sm ${i.porcentaje > 0 ? "text-amber-700" : "text-emerald-700"}`}>
                  {i.porcentaje > 0 ? "Aumentó" : "Bajó"} un {Math.abs(i.porcentaje).toFixed(2)} % respecto de la anterior carga.
                  {i.sugerido !== null ? ` Para mantener el margen porcentual, el precio de venta sería ${money(i.sugerido)}.` : " Sin precio anterior de venta no se puede calcular un margen."}
                </p>
                {permitePrecioManual && i.sugerido !== null && <label className="mt-2 flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={revalorizar.includes(i.lineaId)} onChange={e => setRevalorizar(prev => e.target.checked ? [...prev, i.lineaId] : prev.filter(id => id !== i.lineaId))} />
                  Revalorizar de {money(i.ventaAnterior)} a {money(i.sugerido)}
                </label>}
              </>}
            </div>)}
          </div>
          {resumen.nuevos.nombres.length > 0 && (
            <div className="rounded-lg bg-violet-50 p-3">
              <p className="flex items-center gap-1.5 font-medium text-violet-800">
                <AlertTriangle className="h-4 w-4" /> Se van a crear estos productos
              </p>
              <ul className="mt-1.5 list-disc pl-5 text-violet-900">
                {resumen.nuevos.nombres.slice(0, 20).map((n, i) => <li key={i}>{n}</li>)}{resumen.nuevos.nombres.length > 20 && <li>Y {resumen.nuevos.nombres.length - 20} más…</li>}
              </ul>
              <p className="mt-2 text-xs text-violet-700">
                Si alguno ya existía escrito distinto, cancelá y vinculalo al producto correcto:
                si no, te queda duplicado en el stock.
              </p>
            </div>
          )}

          {bloqueado && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-rose-600">
              {resumen.dudas > 0 && `Quedan ${resumen.dudas} renglones a revisar. `}
              {resumen.sinConfirmar > 0 && `Quedan ${resumen.sinConfirmar} productos nuevos sin confirmar.`}
            </p>
          )}

          {resumen.noPositivos > 0 && <label className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-950">
            <input type="checkbox" className="mt-1" checked={aceptarNoPositivos} onChange={e => setAceptarNoPositivos(e.target.checked)} />
            <span><strong>Confirmo {resumen.noPositivos} saldos que quedarán en 0.</strong><span className="block text-xs">Los negativos del archivo se convertirán automáticamente a 0, como muestra la vista previa.</span></span>
          </label>}

          <label className="flex items-start gap-2 text-slate-600">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={actualizarCosto}
              onChange={(e) => setActualizarCosto(e.target.checked)}
            />
            <span>
              Actualizar también el precio de compra de los productos que ya existen.
              <span className="block text-xs text-slate-400">
                Los productos con multiplicador actualizan su costo y venta automáticamente. Los demás permiten elegir la revalorización arriba.
              </span>
            </span>
          </label>
        </div>

        <div className="flex gap-2 border-t border-slate-100 px-5 py-4">
          <button
            className="btn-primary flex-1 justify-center gap-2 transition hover:-translate-y-0.5 hover:shadow-md focus-visible:ring-2 focus-visible:ring-emerald-600"
            disabled={bloqueado || aplicando}
            onClick={async () => { setAplicando(true); try { await onConfirmar(actualizarCosto, revalorizar, aceptarNoPositivos); } finally { setAplicando(false); } }}
          >
            {aplicando ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackagePlus className="h-4 w-4" />}
            Confirmar y cargar stock
          </button>
          <button className="btn-ghost" onClick={onCancelar} disabled={aplicando}>
            Cancelar
          </button>
        </div>
      </div>
    </Overlay>
  );
}

// Unidades por bulto del renglón (caja x12 → 12). Se guarda al aplicar y la
// base de conocimiento lo aprende al confirmar la carga.
function Bulto({ linea, bloqueado, onCambio, onError }: { linea: LineaVista; bloqueado: boolean; onCambio: () => Promise<void>; onError: (e: string) => void }) {
  const [abierto, setAbierto] = useState(false);
  const [valor, setValor] = useState(String(linea.factor));
  const [guardando, setGuardando] = useState(false);
  if (!abierto) return <button type="button" className="btn-ghost px-2 py-0.5 text-xs" disabled={bloqueado} title={bloqueado ? "Guardá el registro antes de cambiar el bulto" : undefined} onClick={() => { setValor(String(linea.factor)); setAbierto(true); }}>Unidades por bulto{linea.factor !== 1 ? `: ${linea.factor}` : ""}</button>;
  return <span className="flex items-center gap-1">
    <label className="flex items-center gap-1">Unidades por bulto<input className="input w-20 py-1" type="number" min={linea.unidadMedida === "kg" ? 0.001 : 1} step={linea.unidadMedida === "kg" ? "0.001" : "1"} value={valor} onChange={e => setValor(e.target.value)} autoFocus /></label>
    <button type="button" className="btn-ghost px-2 py-0.5 text-xs" disabled={guardando} onClick={async () => {
      setGuardando(true);
      try { const r = await cambiarFactorLinea(linea.id, Number(valor)); if (!r.ok) { onError(r.error); return; } setAbierto(false); await onCambio(); }
      catch { onError("No se pudieron cambiar las unidades por bulto."); } finally { setGuardando(false); }
    }}>{guardando ? <Loader2 className="h-3 w-3 animate-spin" /> : "Aplicar"}</button>
    <button type="button" className="px-1 text-slate-500" aria-label="Cancelar" onClick={() => setAbierto(false)}><X className="h-3 w-3" /></button>
  </span>;
}

// El comprobante no tenía formato guardado: la IA lo describió y se ofrece
// guardarlo en la base de conocimiento del proveedor.
function FormatoSugerido({ compraId, sugerido, onListo, onError }: { compraId: number; sugerido: NonNullable<Awaited<ReturnType<typeof formatoSugeridoCompra>>>; onListo: (mensaje?: string) => void; onError: (e: string) => void }) {
  const tipo = { ticket: "Ticket", remito: "Remito", factura: "Factura" }[sugerido.tipo] ?? "Comprobante";
  const [nombre, setNombre] = useState(`${tipo} ${sugerido.proveedor}`.slice(0, 120));
  const [instrucciones, setInstrucciones] = useState(sugerido.notas);
  const [guardando, setGuardando] = useState(false);
  return <div className="mt-3 rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm">
    <p className="flex items-center gap-1.5 font-semibold text-sky-900"><BookOpen className="h-4 w-4" /> Formato nuevo de {sugerido.proveedor}: ¿lo guardamos?</p>
    <p className="mt-1 text-xs text-sky-900/80">La próxima carga de este proveedor lo va a leer con estas indicaciones. {sugerido.descripcion}{sugerido.columnas ? ` Columnas: ${sugerido.columnas}.` : ""}</p>
    <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <label className="text-xs font-medium text-slate-700">Nombre<input className="input mt-1" value={nombre} onChange={e => setNombre(e.target.value)} maxLength={120} /></label>
      <label className="text-xs font-medium text-slate-700">Indicaciones para la IA<textarea className="input mt-1 min-h-20" value={instrucciones} onChange={e => setInstrucciones(e.target.value)} maxLength={2000} placeholder="Ej.: la descripción ocupa dos renglones; ignorá la columna Bonif." /></label>
    </div>
    <div className="mt-3 flex gap-2">
      <button type="button" className="btn-primary" disabled={guardando} onClick={async () => {
        setGuardando(true);
        try { const r = await guardarFormatoDetectado(compraId, { nombre, instrucciones }); if (!r.ok) { onError(r.error); return; } onListo(`Formato “${nombre}” guardado. Se usará en las próximas cargas de este proveedor.`); }
        catch { onError("No se pudo guardar el formato."); } finally { setGuardando(false); }
      }}>{guardando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Guardar formato</button>
      <button type="button" className="btn-ghost" disabled={guardando} onClick={async () => { await descartarFormatoSugerido(compraId); onListo(); }}>Ahora no</button>
    </div>
  </div>;
}
