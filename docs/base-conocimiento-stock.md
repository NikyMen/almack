# Base de conocimiento para la carga de stock con fotos — propuesta

Estado: **implementado** (aprobado el 2026-12-11). Las indicaciones del formato se pasan solo al paso de DeepSeek que separa los renglones; la transcripción de Gemini sigue siendo literal.

## Lo que ya existe

- `/admin/stock/carga`: se inicia una carga con el proveedor escrito a mano, se sube la foto, **Gemini transcribe** y **DeepSeek separa los renglones** (`src/lib/ai.ts`). Después `src/lib/matching.ts` compara cada renglón contra el catálogo por SKU o por parecido de nombre (match / revisar / nuevo). El stock solo se mueve en `aplicarRecepcion`.
- `proveedor_formatos` (clase `comprobante`) guarda dónde está cada dato y notas por proveedor, pero **la lectura no lo usa**. La UI ya filtra `tipoArchivo = "imagen"`.
- Cuando alguien vincula a mano un renglón con un producto, **no se recuerda**: la próxima foto del mismo proveedor vuelve a caer en "Revisar".
- El margen ya está resuelto con el multiplicador global y por producto (`stock_reglas`), así que queda fuera de esta base.

## Decisiones tomadas

| Tema | Decisión |
|---|---|
| Reglas | Nombre o código del proveedor → producto; unidades y bultos; instrucciones libres a la IA |
| Aplicación | Automática y marcada "por regla", corregible antes de confirmar |
| Aprendizaje | Se aprende al confirmar la carga al stock |
| Formato desconocido | Se lee de forma genérica y al terminar se ofrece guardar el formato detectado |
| Quién edita | Quien tiene acceso a Compras. Quien solo carga stock genera reglas al confirmar y puede guardar un formato nuevo, pero no edita ni borra |
| Proveedor | Se elige de la lista al iniciar la carga, más el formato si tiene varios (el último usado queda preseleccionado) |
| Alcance | Las reglas son por proveedor |
| Pantalla | Propia: Stock › Base de conocimiento |

## Modelo de datos

**Nueva tabla `stock_conocimiento`**: una regla por renglón conocido de un proveedor.

| columna | uso |
|---|---|
| `proveedor_id` | obligatorio |
| `clave` | `c:<código>` si el renglón trae código, si no `d:<descripción normalizada>` (`normalizar()` de `recepcion.ts`). `UNIQUE(proveedor_id, clave)` |
| `codigo_origen`, `descripcion_origen` | tal como vino en el comprobante, para mostrarlo |
| `producto_id` | producto al que corresponde |
| `factor` | unidades por cada unidad del comprobante (caja x12 → 12). Cantidad × factor, costo ÷ factor. Por defecto 1 |
| `unidad_medida` | `unidad` o `kg` |
| `origen` | `aprendida` o `manual` |
| `activa`, `usos`, `ultimo_uso_en` | para desactivar sin borrar y para ordenar |
| `creado_por`, `actualizado_por`, `creado_en`, `actualizado_en` | trazabilidad |

Índices: `(proveedor_id, actualizado_en)` y `(producto_id)`.

**`proveedor_formatos`** (se reutiliza para formatos de comprobante por foto, `clase = comprobante`, `tipo_archivo = imagen`). Columnas nuevas:
- `instrucciones`: texto libre que se le pasa a la IA ("la descripción ocupa dos renglones", "ignorá la columna Bonif.", "los precios incluyen IVA: usá la columna Neto").
- `ejemplo`: ruta de una foto de ejemplo, en `uploads/formatos/`, servida detrás del login.
- `origen` (`manual` o `detectado`) y `ultimo_uso_en`.

**`compras`**: se agregan `formato_id` y `formato_sugerido` (JSON con lo que describió la IA cuando no había formato).

**`compra_lineas`**: se agregan `descripcion_original`, `codigo_original` y `cantidad_original` (lo leído antes de reglas y ediciones; es lo que se aprende), además de `regla_id` y `factor`.

## Flujo

1. **Iniciar carga**: selector de proveedor con búsqueda contra el servidor, y "Nuevo proveedor" en el mismo lugar. Al elegirlo se piden sus formatos de comprobante (solo id y nombre) y queda preseleccionado el último usado. "Sin formato" también se puede elegir.
2. **Leer la foto**: si hay formato, sus campos e instrucciones se agregan a ambos prompts como contexto del negocio, separados del texto del documento, que sigue tratándose como datos.
3. **Aplicar reglas** (`src/lib/conocimiento-stock.ts`, antes de `clasificarItems`): para cada renglón se busca una coincidencia exacta de clave en las reglas activas del proveedor, primero por código y después por descripción. Si hay regla y el producto está activo:
   - se vincula el producto (`match`) y se aplican factor y unidad;
   - la línea queda con la etiqueta **"Por regla"** y se ve qué hizo ("Caja x12 → ×12");
   - "No aplicar" vuelve a los valores leídos y reclasifica con el algoritmo de siempre.
   Sin regla, sigue el matching actual por parecido.
4. **Bultos**: el editor de la línea suma un campo opcional "Unidades por bulto". Al cargarlo, la cantidad se multiplica y el costo se divide. El factor se aprende solo de este campo, nunca de una cantidad corregida a mano, para no confundir un error de lectura con un bulto.
5. **Aprender al confirmar**: dentro de la misma transacción de `confirmarStockEnTransaccion`, cada línea aplicada que vino de la foto o del texto, de una compra con proveedor, hace un upsert de su regla. Incluye los productos nuevos recién creados y las correcciones (si se eligió otro producto, la regla se actualiza). Las líneas agregadas a mano no generan reglas.
6. **Formato desconocido**: sin formato elegido, el paso de DeepSeek también devuelve una descripción breve del comprobante (tipo, columnas, si trae IVA, particularidades). Al terminar aparece "Formato nuevo de <proveedor>: ¿guardarlo?", con nombre e instrucciones editables, y la foto queda como ejemplo.

## Pantalla Stock › Base de conocimiento

Ruta `/admin/stock/conocimiento`, con permiso de Compras para editar.

- **Reglas**: tabla paginada en el servidor (50 por página) con filtros por proveedor, texto y origen. Columnas: renglón del proveedor → producto, factor, usos, último uso y quién la creó o modificó. Se puede editar (el buscador de productos carga al abrir la edición), desactivar o borrar, y también crear una regla a mano.
- **Formatos**: formatos de comprobante por proveedor, con foto de ejemplo, campos e instrucciones. Se pueden crear, editar y borrar.
- Link desde `/admin/stock/carga`.

La pantalla de proveedor sigue manejando los catálogos de precios como hoy.

## Pruebas

- Script `scripts/test-conocimiento-stock.mjs` (sin IA, contra la base local): aplicar reglas por código y por descripción, factor y unidad, "No aplicar", aprender al confirmar (también producto nuevo y corrección), alcance por proveedor y permisos.
- Prueba manual en local con `pnpm dev`: carga con foto (si `GEMINI_API_KEY` y `DEEPSEEK_API_KEY` están en `.env.local`), revisar las etiquetas "Por regla", confirmar, una segunda carga del mismo proveedor que se resuelve sola, y la pantalla de la base.
- `tsc --noEmit` y lint.

## Fuera de alcance

Detectar el proveedor desde la foto (CUIT), reglas globales entre proveedores, márgenes por proveedor y aplicar reglas a la importación de XLSX/CSV (se puede sumar después: el hook es el mismo).
