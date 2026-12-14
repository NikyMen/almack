"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { vistaPreviaReversion, revertirCargaStock, type LineaReversion, type DecisionReversion } from "@/app/admin/(protected)/compras/revertir-stock";
import Link from "next/link";
import { PackagePlus, Loader2, BookOpen, Camera, X } from "lucide-react";
import type { Compra, Sucursal } from "@/db/schema";
import { crearCargaStock, buscarProveedoresCarga, formatosCarga, identificarComprobanteCarga } from "@/app/admin/(protected)/compras/actions";
import { CompraRecepcion } from "@/components/compra-recepcion";

export function CargaStock({ sucursales, activaId, borradores, cargas, permiteCompras = false, permitePrecioManual = false }: { permiteCompras?: boolean; permitePrecioManual?: boolean; sucursales: Sucursal[]; activaId: number | null; borradores: Compra[]; cargas: Compra[] }) {
  const router = useRouter();
  const [reversion, setReversion] = useState<{ id: number; lineas: LineaReversion[] } | null>(null);
  const [decisiones, setDecisiones] = useState<Record<number, { modo: DecisionReversion["modo"] | ""; cantidad: string }>>({});
  const [modoGeneral, setModoGeneral] = useState<"negativo" | "cero" | "">("");
  const [revirtiendo, setRevirtiendo] = useState(false);
  const [errorReversion, setErrorReversion] = useState("");
  async function revisar(id: number) {
    setErrorReversion("");
    const r = await vistaPreviaReversion(id);
    if (!r.ok) { setErrorReversion(r.error); return; }
    setReversion({ id, lineas: r.lineas });
    setDecisiones({});
    setModoGeneral("");
  }
  function aplicarATodos(modo: "negativo" | "cero" | "") {
    if (!reversion) return;
    setModoGeneral(modo);
    setDecisiones(Object.fromEntries(reversion.lineas.filter(l => l.quedaria < 0).map(l => [l.productoId, { modo, cantidad: "" }])));
    setErrorReversion("");
  }
  async function revertir() {
    if (!reversion) return;
    const faltantes = reversion.lineas.filter(l => l.quedaria < 0 && !decisiones[l.productoId]?.modo);
    if (faltantes.length) { setErrorReversion(`Elegí qué hacer con los ${faltantes.length} productos que quedarían en negativo.`); return; }
    setRevirtiendo(true); setErrorReversion("");
    const r = await revertirCargaStock(reversion.id, reversion.lineas.map(l => ({
      productoId: l.productoId, actual: l.actual,
      modo: l.quedaria >= 0 ? "negativo" : decisiones[l.productoId].modo as DecisionReversion["modo"],
      cantidad: decisiones[l.productoId]?.modo === "manual" && decisiones[l.productoId]?.cantidad !== "" ? Number(decisiones[l.productoId].cantidad) : undefined,
    })));
    setRevirtiendo(false);
    if (!r.ok) { setErrorReversion(r.error); return; }
    setReversion(null); router.refresh();
  }
  const [compra, setCompra] = useState<Compra | null>(null);
  const [error, setError] = useState("");
  const [creando, setCreando] = useState(false);
  const [leerAlAbrir, setLeerAlAbrir] = useState(false);
  const fotoRef = useRef<HTMLInputElement>(null);
  const [foto, setFoto] = useState<string>("");
  const [identificando, setIdentificando] = useState(false);
  const [identificacion, setIdentificacion] = useState<Identificacion | null>(null);
  const [errorFoto, setErrorFoto] = useState("");
  async function identificar(archivo: File | undefined) {
    setIdentificacion(null); setErrorFoto(""); setFoto(archivo?.name ?? "");
    if (!archivo) return;
    const fd = new FormData(); fd.set("imagen", archivo);
    setIdentificando(true);
    try {
      const r = await identificarComprobanteCarga(fd);
      if (r.ok) setIdentificacion({ ...r, n: Date.now() });
      else setErrorFoto(r.error);
    } catch { setErrorFoto("No se pudo leer la foto. Podés elegir el proveedor a mano."); }
    finally { setIdentificando(false); }
  }
  function quitarFoto() {
    if (fotoRef.current) fotoRef.current.value = "";
    setFoto(""); setIdentificacion(null); setErrorFoto("");
  }
  const negativos = reversion?.lineas.filter(l => l.quedaria < 0) ?? [];
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center gap-3 text-sm">
      {permiteCompras && <Link className="btn-ghost" href="/admin/compras/diferencias-precios">Diferencias de precios</Link>}
      {permiteCompras && <Link className="btn-ghost" href="/admin/compras?vista=historial">Ver compras e historial</Link>}
      {permiteCompras && <Link className="btn-ghost" href="/admin/stock/conocimiento"><BookOpen className="h-4 w-4" /> Base de conocimiento</Link>}
    </div>
    <div className="grid gap-3 text-sm sm:grid-cols-3">
      {["1 · Subí el comprobante", "2 · Corregí y revisá el impacto", "3 · Confirmá stock y precios"].map(t => <div key={t} className="rounded-xl border border-slate-200 bg-white p-4 font-medium">{t}</div>)}
    </div>
    {!compra ? <>
      <form className="rounded-xl border border-slate-200 bg-white p-5" onSubmit={async e => {
        e.preventDefault(); const fd = new FormData(e.currentTarget); setCreando(true); setError("");
        try { const r = await crearCargaStock(fd); if (r.ok) { setLeerAlAbrir(Boolean(r.compra.imagen)); setCompra(r.compra); quitarFoto(); } else setError(r.error); }
        catch { setError("No se pudo iniciar la carga."); } finally { setCreando(false); }
      }}>
        <h2 className="mb-4 text-lg font-semibold">Nueva entrada de mercadería</h2>
        <div className="mb-4 rounded-lg border border-dashed border-slate-300 p-4 text-sm">
          <div className="flex flex-wrap items-center gap-3">
            <label className="btn-ghost cursor-pointer">
              {identificando ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
              {foto ? "Cambiar foto" : "Subir foto del comprobante"}
              <input ref={fotoRef} type="file" name="imagen" className="sr-only" accept=".jpg,.jpeg,.png,.webp,.gif" capture="environment" disabled={identificando || creando} onChange={e => identificar(e.target.files?.[0])} />
            </label>
            {foto && <span className="flex items-center gap-1 text-slate-600"><span className="max-w-56 truncate">{foto}</span><button type="button" className="rounded p-1 hover:bg-slate-100" aria-label="Quitar foto" disabled={identificando} onClick={quitarFoto}><X className="h-3.5 w-3.5" /></button></span>}
          </div>
          {identificacion && <input type="hidden" name="detalle" value={identificacion.texto} />}
          <p className="mt-2 text-xs text-slate-500" role="status">{identificando ? "Leyendo la foto e identificando el proveedor…"
            : identificacion ? (identificacion.proveedor
              ? `Reconocido: ${identificacion.proveedor.nombre}${identificacion.formatoId ? " con un formato guardado" : ", sin un formato guardado que coincida"}. Revisalo abajo antes de iniciar.`
              : `No se reconoció el proveedor${identificacion.emisor ? ` (en el comprobante dice «${identificacion.emisor}»${identificacion.cuit ? `, CUIT ${identificacion.cuit}` : ""})` : ""}. Elegilo o crealo abajo.`)
            : "Opcional: con la foto se identifica el proveedor y su formato, y se leen los productos al iniciar."}</p>
          {errorFoto && <p className="mt-2 text-xs text-rose-600" role="alert">{errorFoto}</p>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <ProveedorYFormato sugerencia={identificacion} />
          <label className="text-sm">Sucursal de destino<select name="sucursalId" className="input mt-1" defaultValue={activaId ?? ""} disabled={activaId !== null} required><option value="" disabled>Elegí dónde ingresa</option>{sucursales.map(s => <option key={s.id} value={s.id}>{s.nombre}</option>)}</select></label>
        </div>
        {error && <p className="mt-3 text-sm text-rose-600" role="alert">{error}</p>}
        <button className="btn-primary mt-4" disabled={creando || identificando || !sucursales.length}>{creando ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackagePlus className="h-4 w-4" />} Iniciar carga</button>
      </form>
      {cargas.length > 0 && <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold">Revertir una carga ya aplicada</h2>
        <p className="mt-1 text-xs text-slate-500">Descuenta las unidades de esa carga. Las ventas y demás movimientos quedan registrados.</p>
        <div className="mt-3 flex flex-wrap gap-2">{cargas.map(c => <button className="btn-ghost" key={c.id} onClick={() => revisar(c.id)}>Revisar carga #{c.id} · {c.proveedor} · {sucursales.find(s => s.id === c.sucursalId)?.nombre}</button>)}</div>
      </div>}
      {reversion && <div className="rounded-xl border border-amber-300 bg-amber-50 p-5">
        <h2 className="font-semibold">Revertir carga #{reversion.id}</h2>
        <p className="mt-1 text-sm">Se descontarán {reversion.lineas.reduce((n,l) => n+l.cargado,0)} unidades de {reversion.lineas.length} productos. Las ventas no se borran.</p>
        {negativos.length > 0 && <>
          <p className="mt-3 font-medium text-amber-900">{negativos.length} productos quedarían en negativo por movimientos posteriores. Elegí qué hacer con todos:</p>
          <label className="mt-2 block text-sm font-medium">Aplicar a todos los saldos negativos
            <select className="input mt-1 max-w-sm" value={modoGeneral} onChange={e => aplicarATodos(e.target.value as "negativo" | "cero" | "")}>
              <option value="">Elegí una opción</option><option value="negativo">Dejar el saldo negativo calculado</option><option value="cero">Dejar 0</option>
            </select>
          </label>
          <details className="mt-3"><summary className="cursor-pointer text-sm font-medium text-amber-900">Ver productos y cambiar casos individuales ({negativos.length})</summary>
          <div className="mt-2 max-h-72 space-y-2 overflow-y-auto">{negativos.map(l => <div key={l.productoId} className="rounded-lg bg-white p-3 text-sm">
            <div className="font-medium">{l.nombre} · actual {l.actual} − carga {l.cargado} = {l.quedaria}</div>
            <div className="mt-2 flex flex-wrap gap-2"><select className="input max-w-52" value={decisiones[l.productoId]?.modo ?? ""} onChange={e => setDecisiones(v => ({ ...v, [l.productoId]: { modo: e.target.value as DecisionReversion["modo"], cantidad: v[l.productoId]?.cantidad ?? "" } }))}>
              <option value="">Elegí una opción</option><option value="negativo">Dejar {l.quedaria}</option><option value="cero">Dejar 0</option><option value="manual">Otra cantidad</option>
            </select>{decisiones[l.productoId]?.modo === "manual" && <input className="input max-w-32" type="number" min="0" step="1" placeholder="Cantidad" value={decisiones[l.productoId]?.cantidad ?? ""} onChange={e => setDecisiones(v => ({ ...v, [l.productoId]: { modo: "manual", cantidad: e.target.value } }))} />}</div>
          </div>)}</div></details>
        </>}
        {errorReversion && <p role="alert" className="mt-3 text-sm text-rose-600">{errorReversion}</p>}
        <div className="mt-4 flex gap-2"><button className="btn-primary" disabled={revirtiendo} onClick={revertir}>{revirtiendo ? "Revirtiendo…" : "Confirmar reversión"}</button><button className="btn-ghost" onClick={() => setReversion(null)}>Cancelar</button></div>
      </div>}
      {!reversion && errorReversion && <p role="alert" className="text-sm text-rose-600">{errorReversion}</p>}
      {borradores.length > 0 && <div className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Retomar una carga pendiente</h2><div className="mt-3 flex flex-wrap gap-2">{borradores.map(c => <button className="btn-ghost" key={c.id} onClick={() => { setLeerAlAbrir(false); setCompra(c); }}>#{c.id} · {c.proveedor}</button>)}</div></div>}
    </> : <div className="rounded-xl bg-white p-4">
      <div className="mb-4 flex items-center justify-between gap-3"><h2 className="font-semibold">Carga #{compra.id} · {compra.proveedor} · {sucursales.find(s => s.id === compra.sucursalId)?.nombre}</h2><button className="btn-ghost" onClick={() => setCompra(null)}>Otra carga</button></div>
      <CompraRecepcion key={compra.id} compra={compra} leerAlAbrir={leerAlAbrir} onCambio={() => router.refresh()} onCancelar={() => setCompra(null)} permitePrecioManual={permitePrecioManual} />
    </div>}
  </div>;
}

type ProveedorOpcion = { id: number; nombre: string; cuit: string };
type FormatoOpcion = { id: number; nombre: string; tipoArchivo: string };
type Identificacion = { proveedor: ProveedorOpcion | null; formatoId: number | null; emisor: string; cuit: string; texto: string; n: number };

// Proveedor de la lista (o uno nuevo) y su formato de comprobante: con eso se
// aplican las reglas y formatos de la base de conocimiento al leer la foto.
function ProveedorYFormato({ sugerencia }: { sugerencia: Identificacion | null }) {
  const [texto, setTexto] = useState("");
  const [opciones, setOpciones] = useState<ProveedorOpcion[]>([]);
  const [elegido, setElegido] = useState<ProveedorOpcion | null>(null);
  const [nuevo, setNuevo] = useState(false);
  const [formatos, setFormatos] = useState<FormatoOpcion[] | null>(null);
  const [formatoId, setFormatoId] = useState("");
  const [buscando, setBuscando] = useState(false);
  // undefined: sin preferencia (último usado); null: ningún formato coincidió.
  const formatoPreferido = useRef<number | null | undefined>(undefined);

  // Lo que se reconoció en la foto: proveedor y formato elegidos, o el nombre
  // leído en el buscador para elegirlo o crearlo a mano.
  const aplicada = useRef(0);
  useEffect(() => {
    if (!sugerencia || aplicada.current === sugerencia.n) return;
    aplicada.current = sugerencia.n;
    formatoPreferido.current = sugerencia.formatoId;
    setNuevo(false);
    if (sugerencia.proveedor) { setElegido(sugerencia.proveedor); setTexto(sugerencia.proveedor.nombre); }
    else { setElegido(null); setTexto(sugerencia.emisor); }
  }, [sugerencia]);

  useEffect(() => {
    if (elegido || nuevo) return;
    let vigente = true;
    const t = window.setTimeout(async () => {
      setBuscando(true);
      try { const r = await buscarProveedoresCarga(texto); if (vigente) setOpciones(r); }
      finally { if (vigente) setBuscando(false); }
    }, 200);
    return () => { vigente = false; window.clearTimeout(t); };
  }, [texto, elegido, nuevo]);

  useEffect(() => {
    if (!elegido) { setFormatos(null); setFormatoId(""); return; }
    let vigente = true;
    formatosCarga(elegido.id).then(f => {
      if (!vigente) return;
      const pref = formatoPreferido.current;
      formatoPreferido.current = undefined;
      const elegidoFormato = pref === undefined ? f[0] : f.find(x => x.id === pref);
      setFormatos(f); setFormatoId(elegidoFormato ? String(elegidoFormato.id) : "");
    });
    return () => { vigente = false; };
  }, [elegido]);

  const exacto = opciones.some(o => o.nombre.trim().toLowerCase() === texto.trim().toLowerCase());
  if (elegido || nuevo) return <>
    <div className="text-sm">Proveedor
      <div className="input mt-1 flex items-center justify-between gap-2">
        <span className="truncate">{elegido ? elegido.nombre : <>{texto.trim()} <span className="text-xs text-violet-700">(nuevo)</span></>}</span>
        <button type="button" className="text-xs underline" onClick={() => { setElegido(null); setNuevo(false); }}>Cambiar</button>
      </div>
      {elegido ? <input type="hidden" name="proveedorId" value={elegido.id} /> : <input type="hidden" name="proveedorNuevo" value={texto.trim()} />}
    </div>
    <label className="text-sm sm:col-span-2">Formato del comprobante
      <select name="formatoId" className="input mt-1" value={formatoId} onChange={e => setFormatoId(e.target.value)} disabled={elegido !== null && formatos === null}>
        {formatos?.map(f => <option key={f.id} value={f.id}>{f.nombre}</option>)}
        <option value="">Sin formato: leer y ofrecer guardarlo</option>
      </select>
      <span className="mt-1 block text-xs text-slate-500">{elegido === null ? "Proveedor nuevo: al leer el primer comprobante se ofrece guardar su formato." : formatos === null ? "Buscando formatos…" : formatos.length ? "Se usan las indicaciones del formato y las reglas aprendidas de este proveedor." : "Este proveedor todavía no tiene formatos guardados. Igual se aplican sus reglas."}</span>
    </label>
  </>;
  return <div className="relative text-sm">
    <label htmlFor="buscar-proveedor">Proveedor</label>
    <input id="buscar-proveedor" className="input mt-1" value={texto} onChange={e => setTexto(e.target.value)} placeholder="Buscar proveedor" autoComplete="off" required />
    <div className="mt-1 max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white">
      {buscando && !opciones.length && <p className="p-2 text-xs text-slate-500">Buscando…</p>}
      {opciones.map(o => <button key={o.id} type="button" className="block w-full px-3 py-2 text-left hover:bg-slate-50" onClick={() => setElegido(o)}>{o.nombre}{o.cuit && <span className="ml-2 text-xs text-slate-500">{o.cuit}</span>}</button>)}
      {texto.trim() && !exacto && <button type="button" className="block w-full px-3 py-2 text-left text-violet-700 hover:bg-violet-50" onClick={() => setNuevo(true)}>+ Crear proveedor «{texto.trim()}»</button>}
      {!buscando && !opciones.length && !texto.trim() && <p className="p-2 text-xs text-slate-500">No hay proveedores cargados. Escribí el nombre para crear uno.</p>}
    </div>
  </div>;
}
