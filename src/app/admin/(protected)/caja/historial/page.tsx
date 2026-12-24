import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";

// El historial pasó a Ventas → Cajas. Se conserva para los enlaces guardados.
export default async function HistorialCaja({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const q = new URLSearchParams();
  for (const [clave, valor] of Object.entries(await searchParams)) if (["sucursal", "caja", "desde", "hasta"].includes(clave) && typeof valor === "string") q.set(clave, valor);
  redirect(`/admin/ventas/cajas${q.size ? `?${q}` : ""}`);
}
