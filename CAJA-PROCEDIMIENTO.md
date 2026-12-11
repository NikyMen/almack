# Procedimiento de caja

Una caja física tiene un solo responsable activo. Cada persona ingresa con su usuario y no comparte credenciales. Las aperturas y los cierres **no se aprueban**: quedan registrados con fecha, hora, usuario, monto esperado, monto contado y diferencia, y administración se entera de los problemas por **alertas**.

## Configuración de sucursales y cajas

1. Administración abre **Panel de sucursal** y marca las funciones de cada local: depósito, punto de venta y/o mayorista. Un local puede combinar varias funciones; un depósito exclusivo no necesita caja.
2. Si el local se abastece desde un depósito, selecciona ese depósito. En **Mover stock**, al administrar ese local, el depósito queda propuesto como origen del traslado.
3. Define la cantidad de cajas físicas. Cada caja tiene un número, responsable, turnos, ventas, saldo y arqueo independientes. Los empleados eligen la caja que están usando antes de abrirla o cobrar.
4. Para reducir la cantidad de cajas, primero cierra los turnos de las cajas que se desactivarán. El historial de esas cajas se conserva y puede reactivarlas más adelante.

## Perfiles de caja

La configuración de cajas se gestiona en **Panel de sucursal → (local) → Más detalles → pestaña Cajas**. Desde Caja, el enlace **Configurar cajas** lleva directo ahí. Quien tiene el permiso **Configurar cajas** (se asigna en Equipo) sin ser administrador la gestiona desde Caja → Configurar cajas, limitada a su sucursal.

Para cada caja se define:

- **Perfil** (ver abajo).
- **Miembros con acceso**: todos los miembros de la sucursal con permiso de Caja, o solo los elegidos. Administración siempre puede operar todas las cajas. Un miembro sin acceso no ve la caja, no puede abrirla, recibirla en un traspaso ni vender en ella; si ya la tenía a cargo, puede cerrarla o entregarla.

Los perfiles son reutilizables: se crean en la misma pestaña y se asignan a cada caja. Las cajas nuevas usan el perfil **Por defecto**. Cada cambio queda registrado. Un turno conserva la configuración con la que abrió: los cambios aplican desde la próxima apertura.

Cada perfil define:

- **Franjas horarias** (ej.: Mañana 08:00–14:00). Pueden cruzar la medianoche.
- **Casos de fondo fijo**, en orden. Cada caso tiene un monto y condiciones que se tienen que cumplir todas: primera apertura del día, días de la semana, franja, o que administración haya retirado efectivo después del último cierre. Gana el primer caso que se cumple; si ninguno se cumple, la caja arranca con el saldo del último cierre.
- Si la apertura con fondo fijo **se cuenta o no**.
- **Conteo al cerrar**: a ciegas con motivo si falta, a ciegas sin motivo, o mostrando el esperado y la diferencia.
- **Medios que se declaran al cerrar**: el efectivo siempre; además tarjeta (cierre de lote) y/o QR.
- **Cambio de responsable**: doble conteo, cerrar y abrir nueva, o traspaso sin conteo.
- **Si queda abierta fuera de horario**: solo alerta, alerta y bloqueo de ventas hasta cerrar, o cierre automático sin conteo.
- **Tolerancia**: una diferencia mayor genera alerta.
- **Tipo de venta**: minorista o mayorista. Una caja mayorista tiene además un **monto mínimo de compra** por venta (0 = sin mínimo).

Las fechas y horarios se toman en hora de Argentina. Sin franja, la caja debería cerrarse antes de la medianoche del día en que abrió.

## Apertura

1. El sistema calcula el fondo: el caso de fondo fijo que corresponda o el saldo del último cierre (más o menos lo que administración ingresó o extrajo con la caja cerrada). En la primera apertura de una caja, el conteo establece el fondo inicial.
2. Si el perfil abre sin conteo con fondo fijo, el responsable ve el monto y abre directamente. En los demás casos cuenta el efectivo y carga un único monto, sin ver el esperado.
3. No se pide motivo por diferencias de apertura. Si la diferencia supera la tolerancia, se genera una alerta.
4. Con fondo fijo, la diferencia entre el saldo del último cierre y el fondo queda como **efectivo pendiente de rendir** (si sobra) o como faltante para completar el fondo.

## Durante el turno

- Registrar cada venta, devolución, ingreso para cambio y extracción en el momento en que ocurre.
- Solo administración registra ingresos para cambio (con motivo) y extracciones (con su clave). El responsable verifica físicamente cada entrega o retiro.
- El empleado ve los importes de las operaciones que realiza, pero no el saldo esperado ni los acumulados, salvo que su perfil cierre mostrando el esperado (solo durante el arqueo).

## Venta mayorista

Una caja con perfil mayorista cobra con las condiciones de cada producto, que administración carga en **Stock → (producto) → Condiciones mayoristas**:

- **Escalas de precio**: precio por unidad o kg según la cantidad de la línea (ej.: desde 4 u $5.800, desde 12 u $5.400). Se cobra la escala más alta alcanzada; por debajo de la primera, el precio de venta. Cada escala tiene que ser más barata que la anterior.
- **Cantidad mínima** por venta.
- **Unidades por bulto** y, opcionalmente, **solo bultos cerrados** (la cantidad tiene que ser múltiplo del bulto). Con bulto cargado, los botones + y − suman o restan un bulto.

Los productos sin condiciones se venden al precio de venta y sin mínimo. En la caja mayorista no se aplican promociones automáticas ni cambios de precio en el pedido: los precios se corrigen en Stock. Si el pedido no cumple un mínimo, un bulto o la compra mínima, la caja lo avisa y no deja cobrar; el servidor vuelve a controlarlo al registrar la venta.

Cada venta queda marcada como mayorista. Las **Métricas de ventas** usan esa marca para el segmento mayorista; las ventas anteriores se clasifican por el local (mayorista sin punto de venta).

## Cambio de responsable

Según el perfil de la caja:

- **Doble conteo**: el saliente elige **Entregar caja**, cuenta y envía un monto; la caja se bloquea. El entrante vuelve a contar y confirma la recepción. Administración ve ambos conteos y puede cancelar un traspaso con motivo.
- **Cerrar y abrir nueva**: no hay traspaso. El saliente cierra la caja y el entrante hace una apertura nueva.
- **Traspaso sin conteo**: el saliente entrega y el entrante recibe sin contar; queda registrado quién era responsable en cada momento.

## Cierre

1. El responsable elige **Contar y cerrar**. Mientras cuenta, no se permiten ventas ni movimientos.
2. Declara el efectivo y los medios que pida el perfil. Según el perfil, cuenta a ciegas o ve el esperado y la diferencia mientras carga.
3. La caja queda **cerrada** sin revisión. Si el perfil pide motivo y falta efectivo, después del envío se le pide el motivo.
4. Si alguna diferencia supera la tolerancia, se genera una alerta.

## Control de administración

- **Panel → Control de caja** y **Caja → Alertas y efectivo a rendir** muestran las alertas sin ver (diferencias, cajas fuera de horario y cierres automáticos) y el efectivo pendiente de rendir. Las alertas se marcan como vistas; el efectivo se da por rendido indicando dónde quedó y quién lo recibió.
- En el **Historial de caja**, administración puede **rectificar** el conteo de una apertura o de un cierre con un motivo. Se guarda el valor original, el nuevo, quién y cuándo. Rectificar un cierre recalcula el fondo de la apertura siguiente o, si esa apertura usó fondo fijo, el efectivo a rendir (salvo que ya se haya confirmado su rendición).
- Con la caja cerrada, administración puede registrar extracciones o ingresos para cambio. Cada acción cambia el saldo de la próxima apertura que use el último cierre.

Si dos personas usan el mismo cajón, deben completar el traspaso (o el cierre y la nueva apertura) antes de que la siguiente persona cobre.
