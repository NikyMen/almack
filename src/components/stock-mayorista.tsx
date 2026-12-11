"use client";
import { Overlay } from "@/components/overlay";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, Trash2 } from "lucide-react";
import type { ProductoConStock } from "@/components/stock-manager";
import { guardarCondicionesMayoristas, leerCondicionesMayoristas } from "@/app/stock-actions";
import { money } from "@/lib/format";

type FilaEscala = { desde: string; precio: string };

// Escalas de precio, mínimo y bulto que usa la caja mayorista.
export function CondicionesMayoristas({ producto: p, cerrar }: { producto: ProductoConStock; cerrar: () => void }) {
  const [cargando, setCargando] = useState(true);
  const [escalas, setEscalas] = useState<FilaEscala[]>([]);
  const [minimo, setMinimo] = useState("0");
  const [bulto, setBulto] = useState("0");
  const [soloBulto, setSoloBulto] = useState(false);
  const [error, setError] = useState("");
  const [pendiente, iniciar] = useTransition();
  const router = useRouter();
  const unidad = p.unidadMedida === "kg" ? "kg" : "u";
  const paso = p.unidadMedida === "kg" ? "0.001" : "1";

  useEffect(() => {
    let vigente = true;
    leerCondicionesMayoristas(p.id).then(c => {
      if (!vigente) return;
      setEscalas(c.escalas.map(e => ({ desde: String(e.desde), precio: String(e.precio) })));
      setMinimo(String(c.minimo)); setBulto(String(c.unidadesBulto)); setSoloBulto(c.soloBulto);
      setCargando(false);
    }).catch(() => { if (vigente) { setError("No se pudieron leer las condiciones."); setCargando(false); } });
    return () => { vigente = false; };
  }, [p.id]);

  const set = (i: number, cambios: Partial<FilaEscala>) => setEscalas(l => l.map((e, j) => j === i ? { ...e, ...cambios } : e));
  const bultoNum = Number(bulto) || 0;

  function guardar(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    iniciar(async () => {
      const r = await guardarCondicionesMayoristas(p.id, {
        escalas: escalas.map(x => ({ desde: Number(x.desde), precio: Number(x.precio) })),
        minimo: Number(minimo) || 0, unidadesBulto: bultoNum, soloBulto: bultoNum > 0 && soloBulto,
      });
      if (!r.ok) { setError(r.error); return; }
      cerrar(); router.refresh();
    });
  }

  return <Overlay className="overlay"><form className="sheet max-h-[90dvh] overflow-y-auto p-5 sm:max-w-xl" role="dialog" aria-modal="true" aria-labelledby="condiciones-mayoristas" onSubmit={guardar}>
    <h2 id="condiciones-mayoristas" className="text-lg font-semibold">Condiciones mayoristas</h2>
    <p className="mt-1 font-medium text-slate-600">{p.nombre}</p>
    <p className="mt-2 text-sm text-slate-500">Solo aplican en cajas con perfil mayorista. Precio de venta: {money(p.precioVenta)} / {unidad} · Costo: {money(p.precioCompra)}</p>
    {cargando ? <p className="mt-5 flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Cargando…</p> : <div className="mt-5 space-y-5">
      <fieldset className="space-y-2">
        <legend className="font-semibold text-navy">Escalas de precio</legend>
        <p className="text-xs text-slate-500">Se cobra el precio de la escala más alta que alcanza la cantidad de la línea. Por debajo de la primera escala se cobra el precio de venta. Cada escala debe ser más barata que la anterior.</p>
        {escalas.map((x, i) => <div key={i} className="flex flex-wrap items-end gap-2">
          <label className="label w-36">Desde ({unidad})<input className="input mt-1" type="number" min={paso} step={paso} required value={x.desde} onChange={e => set(i, { desde: e.target.value })} /></label>
          <label className="label min-w-36 flex-1">Precio por {unidad}<input className="input mt-1" type="number" min="0.01" step="0.01" required value={x.precio} onChange={e => set(i, { precio: e.target.value })} /></label>
          {Number(x.precio) > 0 && p.precioCompra > 0 && Number(x.precio) < p.precioCompra && <p className="w-full text-xs text-amber-700">Este precio está por debajo del costo.</p>}
          <button type="button" className="btn-ghost border border-slate-200" aria-label={`Quitar escala desde ${x.desde}`} onClick={() => setEscalas(l => l.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
        </div>)}
        {escalas.length < 10 && <button type="button" className="btn-ghost inline-flex items-center gap-1.5 border border-slate-200" onClick={() => setEscalas(l => [...l, { desde: String(l.length ? Number(l[l.length - 1].desde) * 2 || 1 : (bultoNum || 1)), precio: "" }])}><Plus className="h-4 w-4" /> Agregar escala</button>}
      </fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-2 font-semibold text-navy">Mínimos y bultos</legend>
        <label className="label block">Cantidad mínima por venta ({unidad}, 0 = sin mínimo)<input className="input mt-1" type="number" min="0" step={paso} required value={minimo} onChange={e => setMinimo(e.target.value)} /></label>
        <label className="label block">Unidades por bulto (0 = sin bulto)<input className="input mt-1" type="number" min="0" step={paso} required value={bulto} onChange={e => setBulto(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" disabled={bultoNum <= 0} checked={bultoNum > 0 && soloBulto} onChange={e => setSoloBulto(e.target.checked)} />Vender solo bultos cerrados{bultoNum > 0 ? ` (múltiplos de ${bultoNum})` : ""}</label>
        <p className="text-xs text-slate-500 sm:col-span-2">Con bulto cargado, la caja mayorista suma y resta de a un bulto.</p>
      </fieldset>
    </div>}
    {error && <p role="alert" className="mt-3 text-sm text-rose-600">{error}</p>}
    <div className="mt-5 flex gap-2"><button disabled={pendiente || cargando} className="btn-primary">{pendiente ? "Guardando…" : "Guardar condiciones"}</button><button type="button" disabled={pendiente} className="btn-ghost" onClick={cerrar}>Cancelar</button></div>
  </form></Overlay>;
}
