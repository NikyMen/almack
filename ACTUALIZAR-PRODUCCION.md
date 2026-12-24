# Actualizar producción con un release (VPS + PM2)

Supone la instalación de [DEPLOY.md](DEPLOY.md): repo clonado en `/var/www/almack`,
proceso PM2 `almack` en el puerto 3400 y base en archivo. Hacelo con el local cerrado:
el sitio queda caído unos minutos.

## 1. Crear el release en GitHub

1. Abrir https://github.com/NikyMen/almack/releases/new
2. **Choose a tag** → escribir `v1.1.0` → **Create new tag**.
3. **Target**: `main`. Título: `v1.1.0 - Caja simplificada`.
4. **Publish release**.

## 2. Entrar al VPS y mirar qué hay

```bash
ssh -p 22022 root@143.95.186.116
```

```bash
pm2 describe almack | grep -E "status|exec cwd"
```

Si no aparece, la app corre con otro usuario (ver DEPLOY.md). Entrá a la carpeta que muestra
`exec cwd`; en esta guía es `/var/www/almack`:

```bash
cd /var/www/almack
```

```bash
git status --short
```

No debería listar archivos modificados. Si lista alguno, frená y revisalo antes de seguir.

```bash
git rev-parse HEAD | tee ~/almack-version-anterior.txt
```

Es la versión a la que volvés si algo falla.

```bash
grep TURSO_DATABASE_URL .env
```

Si no muestra nada o muestra `file:gestoria.db`, la base es `gestoria.db`. Si apunta a
otro archivo, respaldá ese en el paso 3. Si apunta a una base remota (`libsql://`),
respaldala desde su panel.

## 3. Parar la app y respaldar

```bash
pm2 stop almack
```

```bash
mkdir -p ~/respaldos/antes-v1.1.0 && cp -a gestoria.db* .env ~/respaldos/antes-v1.1.0/
```

```bash
ls -lh ~/respaldos/antes-v1.1.0
```

Confirmá que `gestoria.db` esté y no pese 0.

## 4. Traer el release e instalar

```bash
git fetch origin --tags
```

```bash
git checkout v1.1.0
```

Git avisa que quedás en "detached HEAD": es lo esperado al publicar un tag.

```bash
npx -y pnpm@10 install --frozen-lockfile
```

Se usa pnpm 10 para no depender de la versión instalada en el VPS. Los `overrides` están en
`pnpm-workspace.yaml`, que también lee pnpm 11.

```bash
node --env-file=.env --import tsx src/db/migrate.ts
```

Obligatorio: crea las tablas, índices y triggers que falten. Sin este paso la caja no carga el
catálogo. No borra datos y se puede repetir.

```bash
npx -y pnpm@10 build
```

Si falla, **no arranques**: seguí "Volver atrás".

## 5. Arrancar y verificar

```bash
pm2 start ecosystem.config.cjs --only almack && pm2 save
```

```bash
pm2 logs almack --lines 50
```

(Ctrl+C sale de los logs sin parar la app.)

```bash
curl -sSI http://127.0.0.1:3400/tienda | head -3
```

Después, en el navegador (recargá con Ctrl+F5):

- [ ] Entrar al panel.
- [ ] Caja: solo pide el conteo para abrir.
- [ ] Cobrar una venta real.
- [ ] Cerrar con el conteo del cajón.
- [ ] Ventas → Historial de caja muestra el turno.

Los turnos que estaban abiertos antes de actualizar siguen abiertos y se pueden cobrar y cerrar
normalmente.

## Volver atrás

```bash
cd /var/www/almack && pm2 stop almack
```

```bash
git checkout $(cat ~/almack-version-anterior.txt)
```

```bash
npx -y pnpm@10 install --frozen-lockfile && npx -y pnpm@10 build
```

```bash
pm2 start ecosystem.config.cjs --only almack
```

**No restaures la base** para volver atrás: lo que agrega la actualización no molesta a la
versión anterior, y perderías las ventas hechas desde entonces. El respaldo es para el caso de que la base se dañe.
