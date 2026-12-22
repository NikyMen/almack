# Rediseño del funcionamiento de caja

> **Documento histórico.** La caja se simplificó después: ver [CAJA-PROCEDIMIENTO.md](../CAJA-PROCEDIMIENTO.md).

Estado: diseño acordado con el cliente e implementado (28/11/2026). El procedimiento operativo actualizado está en `CAJA-PROCEDIMIENTO.md`.

## Principios

- Las aperturas y los cierres **no se aprueban**. Quedan registrados con fecha, hora, usuario, monto esperado, monto contado y diferencia.
- Casi todo el comportamiento se configura por caja mediante **perfiles reutilizables**.
- Administración se entera de los problemas con **alertas**, no con revisiones obligatorias.

## Dónde se configura

En el **Panel de sucursal**, al abrir un local, la pestaña **Cajas: condiciones y acceso** reúne el perfil y los miembros habilitados de cada caja, junto con la gestión de perfiles. Caja mantiene un atajo **Configurar cajas** que abre esa pestaña.

## Miembros con acceso

Cada caja puede quedar abierta a todos los miembros de su sucursal con permiso de Caja (valor inicial) o restringida a miembros elegidos. Administración siempre tiene acceso. El acceso se controla al abrir, al recibir un traspaso y al vender; quien ya tiene la caja a cargo puede cerrarla o entregarla aunque se le quite el acceso. Los cambios quedan auditados.

## Perfiles de caja

- Un perfil agrupa la configuración (ej.: "Caja mostrador", "Caja mayorista"). Cada caja usa un perfil; si se cambia el perfil, cambian todas las cajas que lo usan.
- Solo puede crear o editar perfiles y asignarlos quien tenga el nuevo permiso **"Configurar cajas"**, que se asigna desde Equipo. Cada cambio de configuración queda auditado (quién, cuándo, valor anterior y nuevo).

Cada perfil define:

| Opción | Valores |
|---|---|
| Franjas horarias | Lista de turnos con nombre y horario (ej.: Mañana 8–14, Tarde 14–21). Se definen por caja/perfil. |
| Casos de fondo fijo | Lista ordenada de casos (ver abajo). |
| Conteo en apertura con fondo fijo | Abrir sin conteo / exigir conteo. |
| Modo de conteo en cierre | A ciegas con motivo si falta / a ciegas sin motivo / muestra esperado y diferencia. |
| Medios a declarar en cierre | Cualquier combinación de efectivo, tarjeta y QR. Cada medio declarado se compara con lo registrado. |
| Cambio de responsable | Doble conteo (saliente y entrante) / cerrar y abrir nueva / traspaso sin conteo. |
| Caja olvidada abierta | Solo alerta / alerta y bloqueo hasta cerrar con conteo / cierre automático sin conteo (marcado y alertado). |
| Tolerancia de diferencia | Monto (ej.: $500). Una diferencia mayor genera alerta. |
| Tipo de venta | Minorista / mayorista (escalas de precio por cantidad, mínimos y bultos por producto, compra mínima por venta). Ver "Venta mayorista" en `CAJA-PROCEDIMIENTO.md`. |

## Apertura

1. El sistema calcula el **fondo de apertura**:
   - Recorre los **casos de fondo fijo** en orden. Cada caso tiene un monto y un conjunto de condiciones que **deben cumplirse todas**. Gana el primer caso que se cumple.
   - Condiciones disponibles: primera apertura del día de esa caja, días de la semana, franja horaria/turno, hubo un retiro de administración después del último cierre.
   - Si ningún caso se cumple, el fondo es el **saldo del último cierre** (más/menos extracciones e ingresos de administración posteriores).
   - Ejemplo: caso 1 "lunes + turno Mañana → $50.000", caso 2 "primera del día → $30.000".
2. Si se aplicó un fondo fijo y la apertura se configuró **sin conteo**, la caja abre directamente con ese monto.
3. En cualquier otro caso el responsable cuenta y carga el monto. Se registra la diferencia contra el fondo calculado. **Ya no se pide motivo de diferencia en la apertura.**
4. La apertura no requiere aprobación. Se elimina la sección "Revisión de aperturas de caja".

## Efectivo pendiente de rendir

- Si se aplica un fondo fijo y el último cierre tenía más efectivo, el excedente (ej.: cierre $180.000, fondo $30.000 → $150.000) queda como **efectivo pendiente de rendir**, vinculado al cierre que lo originó.
- Si el último cierre tenía menos que el fondo fijo, la diferencia se registra como faltante a reponer, en la misma lista y con signo contrario. Al confirmarlo se indica de dónde se repuso y quién lo entregó.
- Administración ve la lista de pendientes en el Panel y **confirma el destino**: quién lo recibió o dónde se depositó (caja fuerte, banco, dueño, etc.), con fecha y hora. El registro queda auditado.

## Durante el turno

- Solo administración registra extracciones e ingresos para cambio (como hoy, con su clave y motivo).
- Ventas y devoluciones sin cambios.

## Cambio de responsable

Según el perfil:

- **Doble conteo**: como hoy; el saliente cuenta, la caja se bloquea y el entrante vuelve a contar.
- **Cerrar y abrir nueva**: el saliente hace un cierre completo y el entrante una apertura nueva (aplican los casos de fondo fijo).
- **Traspaso sin conteo**: solo se registra el cambio de responsable con fecha y hora.

## Cierre

1. El responsable elige **Contar y cerrar**. Mientras cuenta no se permiten ventas ni movimientos.
2. Declara los medios configurados en el perfil (efectivo y, si corresponde, tarjeta y/o QR).
3. Según el modo de conteo: a ciegas con motivo obligatorio si el efectivo es menor al esperado, a ciegas sin motivo, o viendo esperado y diferencia antes de confirmar.
4. El cierre queda **cerrado** sin revisión. Se elimina la sección "Revisión de cierres de caja".

## Correcciones

- Administración puede **rectificar** el conteo de una apertura o un cierre con motivo obligatorio. Se guarda el valor original, el nuevo, quién y cuándo (tabla `caja_revisiones`, ya existente).
- Rectificar un cierre recalcula el fondo de la apertura siguiente cuando esa apertura usó el saldo del último cierre, y el efectivo pendiente de rendir que haya generado.

## Alertas en el Panel

Se generan alertas, visibles hasta que administración las marque como vistas, cuando:

- La diferencia de una apertura o un cierre (por cualquier medio declarado) supera la tolerancia del perfil.
- Una caja sigue abierta después de su franja horaria o del día (según el perfil).
- Hubo un cierre automático.

El efectivo pendiente de rendir tiene su propia lista junto a las alertas, hasta que se confirma su destino. El Panel muestra las cinco más recientes de cada lista; la página **Control de caja** las lista paginadas (50 por página) y filtrables por sucursal, estado y fecha, según `AGENTS.md`.

No hay una tarea programada: las cajas vencidas se detectan al cargar Caja, el Panel o Control de caja. Con "alerta y bloqueo", la caja no deja vender ni devolver desde que vence. Con "cierre automático", se cierra sin conteo asumiendo el efectivo esperado; si estaba en arqueo o traspaso, solo alerta.

## Migración

- Las aperturas y los cierres que hoy están pendientes de revisión se marcan como **aprobados automáticamente** con una nota de migración. El historial se conserva.
- Se crea un perfil "Por defecto" que reproduce lo más parecido al comportamiento actual (sin casos de fondo fijo, cierre a ciegas con motivo, solo efectivo, doble conteo en traspaso, solo alerta si queda abierta) y se asigna a todas las cajas existentes.

## Decisiones de implementación

- Zona horaria: America/Argentina/Buenos_Aires para "primera apertura del día", días, franjas y filtros por fecha.
- Sin franja, la caja vence a la medianoche del día en que abrió.
- El efectivo siempre se cuenta al cerrar; tarjeta y QR se declaran además, según el perfil. Lo declarado se compara con lo cobrado por ese medio en el turno, sin las ventas devueltas.
- Cada turno guarda la configuración del perfil con la que abrió: cambiar un perfil no afecta a los turnos ya abiertos.
- Solo administración ve alertas, efectivo a rendir y rectificaciones. El permiso "Configurar cajas" solo habilita editar perfiles y asignarlos a las cajas de las sucursales del usuario.
- Si la rendición de una apertura con fondo fijo ya se confirmó, no se puede rectificar el cierre que la originó con otro importe.
