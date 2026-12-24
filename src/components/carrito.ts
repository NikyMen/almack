"use client";

// Lógica de carrito compartida entre la Caja (POS) y el alta manual de venta.
// Normalmente valida stock contra lo que ya está cargado.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Producto } from "@/db/schema";
import { cantidadValida, redondearCantidad } from "@/lib/cantidades";

/** Lo mínimo que el carrito necesita de un producto. */
export type ProductoCarrito = Pick<Producto, "id" | "sku" | "nombre" | "categoria" | "precioVenta" | "unidadMedida" | "stock">;
export type Linea<P extends ProductoCarrito = Producto> = { producto: P; cantidad: number };

// `inicial`: cantidad al agregar un producto nuevo; `paso`: cuánto suma cada
// agregado posterior. La caja mayorista los usa para mínimos y bultos.
export type ReglasCantidad<P> = { inicial?: (p: P) => number; paso?: (p: P) => number };

export function useCarrito<P extends ProductoCarrito>(productos: P[], permitirSinStock = false, reglas?: ReglasCantidad<P>) {
  const [carrito, setCarrito] = useState<Linea<P>[]>([]);
  const reglasRef = useRef(reglas);
  useEffect(() => { reglasRef.current = reglas; }, [reglas]);
  const [error, setError] = useState("");
  useEffect(() => {
    const actualizados = new Map(productos.map(p => [p.id, p]));
    setCarrito(prev => prev.map(linea => ({ ...linea, producto: actualizados.get(linea.producto.id) ?? linea.producto })));
  }, [productos]);

  const enCarrito = useMemo(() => {
    const m = new Map<number, number>();
    for (const l of carrito) m.set(l.producto.id, l.cantidad);
    return m;
  }, [carrito]);

  const total = carrito.reduce((a, l) => a + l.producto.precioVenta * l.cantidad, 0);
  const unidades = carrito.reduce((a, l) => a + l.cantidad, 0);

  const agregar = useCallback((p: P, delta?: number) => {
    setError("");
    setCarrito((prev) => {
      const existe = prev.find((l) => l.producto.id === p.id);
      const actual = existe?.cantidad ?? 0;
      const r = reglasRef.current;
      const paso = delta ?? (existe ? r?.paso?.(p) : r?.inicial?.(p) ?? r?.paso?.(p)) ?? 1;
      const siguiente = redondearCantidad(actual + paso);
      if (!permitirSinStock && siguiente > p.stock) {
        setError(`Sin stock suficiente de "${p.nombre}" (quedan ${p.stock}).`);
        return prev;
      }
      if (siguiente <= 0) return prev.filter((l) => l.producto.id !== p.id);
      if (existe) return prev.map((l) => (l.producto.id === p.id ? { ...l, cantidad: siguiente } : l));
      return [...prev, { producto: p, cantidad: siguiente }];
    });
  }, [permitirSinStock]);

  const cambiarCantidad = useCallback((p: P, cantidad: number) => {
    setError("");
    if (!cantidadValida(cantidad, p.unidadMedida as "unidad" | "kg")) { setError("Ingresá unidades enteras o kilos con hasta tres decimales."); return; }
    if (!permitirSinStock && cantidad > p.stock) { setError(`Sin stock suficiente de "${p.nombre}" (quedan ${p.stock}).`); return; }
    setCarrito(prev => prev.map(l => l.producto.id === p.id ? { ...l, cantidad: redondearCantidad(cantidad) } : l));
  }, [permitirSinStock]);

  const quitar = useCallback((id: number) => {
    setCarrito((prev) => prev.filter((l) => l.producto.id !== id));
  }, []);

  const vaciar = useCallback(() => {
    setCarrito([]);
    setError("");
  }, []);

  /** Busca por nombre, SKU o categoría. Devuelve como máximo `limite` productos. */
  const buscar = useCallback(
    (q: string, limite = 24) => {
      const t = q.trim().toLowerCase();
      if (!t) return productos.slice(0, limite);
      return productos
        .filter((p) => `${p.nombre} ${p.sku} ${p.categoria}`.toLowerCase().includes(t))
        .slice(0, limite);
    },
    [productos]
  );

  /**
   * Entrada de lector/cámara: primero intenta match exacto de SKU y si no,
   * cae al primer resultado de la búsqueda. Devuelve el producto agregado.
   */
  const agregarPorCodigo = useCallback(
    (codigo: string) => {
      const t = codigo.trim().toLowerCase();
      if (!t) return null;
      const exacto = productos.find((p) => p.sku.toLowerCase() === t);
      const elegido = exacto ?? buscar(t, 1)[0];
      if (!elegido) {
        setError(`No se encontró ningún producto con el código "${codigo}".`);
        return null;
      }
      agregar(elegido);
      return elegido;
    },
    [productos, buscar, agregar]
  );

  const items = useCallback(
    () => carrito.map((l) => ({ productoId: l.producto.id, cantidad: l.cantidad })),
    [carrito]
  );

  return {
    carrito, error, setError,
    enCarrito, total, unidades,
    agregar, cambiarCantidad, quitar, vaciar, buscar, agregarPorCodigo, items,
  };
}
