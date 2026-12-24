# Actualizar producción (VPS + systemd)

Cada versión va en su propia carpeta dentro de `releases/`. La versión nueva se prepara al lado de la
que está funcionando y al final se cambia el servicio: el corte es solo el reinicio. Los datos del
servidor están en [DEPLOY.md](DEPLOY.md).

Hacelo con el local cerrado, así el respaldo queda exacto.

## 1. Entrar

```bash
ssh -p 22022 root@143.95.186.116
```

```bash
su - deploy
```

## 2. Preparar la versión nueva (el sitio sigue andando)

Swap temporal, para que la compilación no deje sin memoria a las otras apps del servidor:

```bash
sudo fallocate -l 2G /swap-almack && sudo chmod 600 /swap-almack && sudo mkswap /swap-almack && sudo swapon /swap-almack && free -m
```

Poné el nombre de la versión en la primera línea y pegá el bloque siguiente entero. Si un paso falla, se detiene.

```bash
V=2026-12-24-caja-stock
```

```bash
(
set -e
cd /home/deploy/apps/almack
git clone --branch main https://github.com/NikyMen/almack.git "releases/$V"
cd "releases/$V"
ln -s ../../shared/.env.production .env.production
ln -s ../../shared/.wa-auth .wa-auth
ln -s ../../shared/uploads uploads
pnpm install --frozen-lockfile
node --env-file=.env.production scripts/respaldar-base.mjs "../../backups/antes-$V.db"
node --env-file=.env.production --import tsx src/db/migrate.ts
pnpm build
echo "VERSIÓN LISTA: $V"
)
```

- El respaldo copia la base de Turso a `backups/` y la verifica. Tiene datos del negocio: no lo compartas.
- La migración crea lo que falte y se puede repetir. La versión anterior sigue andando con esos cambios.
- La compilación usa más de 1 GB de memoria: por eso el paso 2 activa antes un swap temporal.

Si no termina en `VERSIÓN LISTA`, no sigas: el sitio quedó en la versión anterior. Para reintentar, usá
otro nombre en `V`.

## 3. Pasar a la versión nueva

```bash
(
set -e
NUEVA="/home/deploy/apps/almack/releases/${V:?Falta V}"
ANTERIOR=$(systemctl show -p WorkingDirectory --value almack)
test -f "$NUEVA/.next/BUILD_ID"
test "$NUEVA" != "$ANTERIOR"
echo "$ANTERIOR" > ~/almack-version-anterior.txt
sudo sed -i "s#$ANTERIOR#$NUEVA#g" /etc/systemd/system/almack.service
sudo systemctl daemon-reload
sudo systemctl restart almack
sleep 8
systemctl show -p WorkingDirectory --value almack
curl -sS -o /dev/null -w "HTTP %{http_code}\n" http://127.0.0.1:3400/tienda
)
```

Tiene que mostrar la carpeta nueva y `HTTP 200`.

## 4. Verificar

```bash
sudo journalctl -u almack -n 50 --no-pager
```

Recargá con Ctrl+F5 todos los dispositivos que tengan el panel abierto y probá:

- [ ] Entrar al panel y abrir la caja.
- [ ] Cobrar una venta real y ver el ticket.
- [ ] Buscar un producto en una carga de stock.
- [ ] WhatsApp sigue conectado.

Al final, sacá el swap temporal:

```bash
sudo swapoff /swap-almack && sudo rm /swap-almack
```

## Volver atrás

```bash
(
set -e
ANTERIOR=$(cat ~/almack-version-anterior.txt)
ACTUAL=$(systemctl show -p WorkingDirectory --value almack)
test -f "$ANTERIOR/.next/BUILD_ID"
sudo sed -i "s#$ACTUAL#$ANTERIOR#g" /etc/systemd/system/almack.service
sudo systemctl daemon-reload
sudo systemctl restart almack
systemctl show -p WorkingDirectory --value almack
)
```

**No restaures la base** para volver atrás: perderías las ventas hechas desde la actualización. El
respaldo es para el caso de que los datos se dañen.
