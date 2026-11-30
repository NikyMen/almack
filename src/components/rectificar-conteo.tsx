"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil } from "lucide-react";
import { rectificarConteoCaja } from "@/app/admin/(protected)/caja/control-actions";

export function RectificarConteo({ sucursalId, turnoId, tipo }: { sucursalId: number; turnoId: number; tipo: "apertura" | "cierre" }) {
  const [abierto, setAbierto] = useState(false);
  const [error, setError] = useState("");
  const [ocupado, iniciar] = useTransition();
  const router = useRouter();
  return <div className="mt-2">
    <button type="button" className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy underline" aria-expanded={abierto} onClick={() => setAbierto(a => !a)}><Pencil className="h-3.5 w-3.5" /> Rectificar {tipo === "apertura" ? "apertura" : "cierre"}</button>
    {abierto && <form className="mt-2 space-y-2 rounded-lg border border-slate-200 bg-white p-3" action={fd => { setError(""); iniciar(async () => {
      const r = await rectificarConteoCaja({ sucursalId, turnoId, tipo, monto: Number(fd.get("monto")), motivo: String(fd.get("motivo") ?? "") });
      if (!r.ok) setError(r.error); else { setAbierto(false); router.refresh(); }
    }); }}>
      <label className="label">Monto contado correcto<input className="input mt-1" name="monto" type="number" min="0" step="0.01" required /></label>
      <label className="label">Motivo de la corrección<input className="input mt-1" name="motivo" maxLength={500} required /></label>
      {tipo === "cierre" && <p className="text-xs text-slate-500">Se recalcula el fondo de la apertura siguiente o el efectivo a rendir.</p>}
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <button className="btn-primary" disabled={ocupado}>Guardar corrección</button>
    </form>}
  </div>;
}
