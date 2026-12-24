type IdentidadProducto = { id: number; sku: string; nombre: string };

export type GrupoDuplicados = {
  tipo: "codigo" | "nombre";
  clave: string;
  ids: number[];
};

const normalizar = (valor: string) => valor.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().replace(/\s+/g, " ");
/**
 * Pares de nombres parecidos: las mismas palabras en otro orden, o al menos dos
 * en común que sean el 80 % del total. Comparar todos contra todos tardaba
 * minutos con miles de productos. Dos nombres así comparten por fuerza alguna
 * de sus palabras menos frecuentes, y solo se comparan los que coinciden ahí.
 */
function unirParecidos(nombres: string[], unir: (i: number, j: number) => void) {
  const listas = nombres.map(n => normalizar(n).split(" ").filter(Boolean).sort());
  const iguales = new Map<string, number>();
  const frecuencia = new Map<string, number>();
  const conjuntos = listas.map((palabras, i) => {
    const clave = palabras.join(" ");
    const primero = iguales.get(clave);
    if (primero === undefined) iguales.set(clave, i); else unir(primero, i);
    // Los repetidos ya quedaron unidos al primero: alcanza con comparar a ese.
    const conjunto = new Set(primero === undefined ? palabras : []);
    for (const p of conjunto) frecuencia.set(p, (frecuencia.get(p) ?? 0) + 1);
    return conjunto;
  });
  const porPalabra = new Map<string, number[]>();
  conjuntos.forEach((actual, i) => {
    if (actual.size < 2) return;
    const raras = [...actual].sort((a, b) => frecuencia.get(a)! - frecuencia.get(b)! || (a < b ? -1 : 1))
      .slice(0, actual.size - Math.ceil(0.8 * actual.size - 1e-9) + 1);
    const vistos = new Set<number>();
    for (const palabra of raras) {
      const anteriores = porPalabra.get(palabra) ?? [];
      for (const j of anteriores) {
        if (vistos.has(j)) continue;
        vistos.add(j);
        const otro = conjuntos[j];
        let comunes = 0;
        for (const p of actual) if (otro.has(p)) comunes++;
        if (comunes >= 2 && comunes / (actual.size + otro.size - comunes) >= 0.8) unir(j, i);
      }
      anteriores.push(i);
      porPalabra.set(palabra, anteriores);
    }
  });
}

export function agruparDuplicadosStock(productos: IdentidadProducto[]): GrupoDuplicados[] {
  const porCodigo = new Map<string, number[]>();
  for (const p of productos) {
    const codigo = normalizar(p.sku);
    // Los SKU generados automáticamente no representan un código de barras compartido.
    if (!codigo || /^sku \d+$/.test(codigo)) continue;
    porCodigo.set(codigo, [...(porCodigo.get(codigo) ?? []), p.id]);
  }
  const gruposCodigo = [...porCodigo].filter(([, ids]) => ids.length > 1)
    .map(([clave, ids]): GrupoDuplicados => ({ tipo: "codigo", clave, ids }))
    .sort((a, b) => b.ids.length - a.ids.length || a.clave.localeCompare(b.clave, "es"));

  // Los productos ya reunidos por código aparecen una sola vez. El resto se
  // agrupa por nombres iguales aunque cambie el orden de las palabras.
  const reunidos = new Set(gruposCodigo.flatMap(g => g.ids));
  const pendientes = productos.filter(p => !reunidos.has(p.id) && normalizar(p.nombre));
  const padre = pendientes.map((_, i) => i);
  const raiz = (i: number): number => padre[i] === i ? i : (padre[i] = raiz(padre[i]));
  unirParecidos(pendientes.map(p => p.nombre), (i, j) => { padre[raiz(j)] = raiz(i); });
  const porNombre = new Map<number, number[]>();
  pendientes.forEach((p, i) => {
    const r = raiz(i);
    const ids = porNombre.get(r);
    if (ids) ids.push(p.id); else porNombre.set(r, [p.id]);
  });
  const nombres = new Map(pendientes.map(p => [p.id, p.nombre]));
  const gruposNombre = [...porNombre.values()].filter(ids => ids.length > 1)
    .map((ids): GrupoDuplicados => ({ tipo: "nombre", clave: nombres.get(ids[0])!, ids }))
    .sort((a, b) => b.ids.length - a.ids.length || a.clave.localeCompare(b.clave, "es"));
  return [...gruposCodigo, ...gruposNombre];
}

/** Reparte la revisión en páginas sin partir grupos que entran completos. */
export function paginaGruposDuplicados(grupos: GrupoDuplicados[], pagina: number, tamano = 50) {
  const paginas: GrupoDuplicados[][] = [[]];
  let usados = 0;
  for (const grupo of grupos) {
    for (let inicio = 0; inicio < grupo.ids.length;) {
      const restantes = grupo.ids.length - inicio;
      if (usados && (restantes > tamano - usados) && restantes <= tamano) {
        paginas.push([]);
        usados = 0;
      }
      if (usados === tamano) {
        paginas.push([]);
        usados = 0;
      }
      const cantidad = Math.min(tamano - usados, restantes);
      paginas.at(-1)!.push({ ...grupo, ids: grupo.ids.slice(inicio, inicio + cantidad) });
      usados += cantidad;
      inicio += cantidad;
    }
  }
  const paginaActual = Math.min(Math.max(1, pagina), paginas.length);
  const visibles = paginas[paginaActual - 1];
  return { grupos: visibles, ids: visibles.flatMap(g => g.ids), paginaActual, paginas: paginas.length };
}
