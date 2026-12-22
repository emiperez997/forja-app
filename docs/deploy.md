# Desplegar Forja

Neon guarda la base, Railway corre la API, Vercel sirve la web y Cloudinary guarda las imágenes.
Los límites, precios y nombres de los paneles son los de la documentación oficial al 21/12/2026.

> **Nunca pegues un secreto en un chat, un issue, un commit o una captura.** Eso incluye
> `DATABASE_URL`, `JWT_SECRET` y `CLOUDINARY_API_SECRET`. Van solo en el panel de Railway. Si alguno
> se filtró, [cambialo](#cambiar-un-secreto): borrar el mensaje no alcanza.

## Qué hay en el repo

| Archivo | Para qué |
| --- | --- |
| `.railway/railway.ts` | Build, migraciones, arranque, health check y réplicas de la API. **Railway no lo lee solo:** se aplica con su CLI |
| `vercel.json` | Build, rutas, caché y headers de seguridad de la web. Vercel lo lee en cada despliegue |
| `scripts/smoke.mjs` | Comprobación posterior al despliegue |

Railway reemplazó `railway.json` por `.railway/railway.ts`: los servicios nuevos ya no pueden usar el
anterior ([documentación](https://docs.railway.com/infrastructure-as-code)).

## Primer despliegue

**Antes de empezar, esta configuración tiene que estar mergeada en `main`:** Vercel y Railway
despliegan esa rama, y sin `vercel.json` ahí el build de la web no sabe qué hacer.

El orden importa: la web necesita la dirección de la API y la API necesita la de la web. Se resuelve
creando primero el dominio de Railway, sin desplegar nada ahí.

### 1. Neon: la base

1. Creá la cuenta en [neon.com](https://neon.com) y un proyecto con Postgres 16. La región no se
   puede cambiar después: elegí `aws-us-east-1` (Virginia), que queda cerca de Railway US East.
2. Tocá **Connect**, **apagá Connection pooling** y copiá la dirección. El host no tiene que decir
   `-pooler`.
3. Cambiale el final: donde dice `?sslmode=require&channel_binding=require` dejá
   `?sslmode=verify-full`. Así se verifica el certificado, y `pg` no muestra una advertencia.

Se usa la conexión directa para todo. Neon la pide para las migraciones, y la API es una sola
instancia con hasta 10 conexiones, lejos del límite de la base más chica (unas 105). El pooler sirve
cuando hay muchas instancias.

### 2. Cloudinary: las imágenes

Creá la cuenta en [cloudinary.com](https://cloudinary.com/users/register_free). En
**Settings > [API Keys](https://console.cloudinary.com/app/settings/api-keys)** están el cloud name,
la API key y el API secret.

### 3. Railway: servicio vacío y dominio

1. Creá la cuenta en [railway.com](https://railway.com) con GitHub, y dale a la app de Railway acceso
   solo a este repo.
2. En la configuración de la cuenta elegí **US East** como región preferida.
3. Creá un proyecto vacío (**Empty project**) llamado `forja`, y adentro un **Empty Service**
   llamado exactamente `api`. Confirmá con **Deploy**. No conectes el repo todavía.
4. En **Variables** agregá `PORT` con valor `8080`.
5. En **Settings > Networking > Public Networking** tocá **Generate Domain**, con puerto `8080`.
   Anotá la dirección, algo como `https://api-production-xxxx.up.railway.app`.

Si Railway no te deja generar el dominio antes del primer despliegue, hacé las secciones 5 y 6 con
`CORS_ORIGINS=https://pendiente.example.com`, generá el dominio, seguí con el paso 4 y después
corregí `CORS_ORIGINS`.

### 4. Vercel: la web

1. Creá la cuenta en [vercel.com](https://vercel.com) con GitHub e importá el repo.
2. Dejá **Root Directory** en la raíz del repo (`./`), no en `apps/web`. El resto sale de
   `vercel.json`.
3. Agregá la variable `API_URL` con la dirección del paso 3, sin barra final. Si te deja elegir el
   entorno, alcanza con **Production**. Si la carga en todos no pasa nada: no es secreta y las
   previews están apagadas.
4. Desplegá y anotá el dominio de producción, algo como `https://forja-app.vercel.app`. La web ya
   abre, pero todavía no se puede ingresar.

### 5. Railway: variables

En el servicio `api`, pestaña **Variables**:

| Variable | De dónde sale | Ejemplo (falso) |
| --- | --- | --- |
| `NODE_ENV` | Fijo | `production` |
| `PORT` | Fijo, ya está del paso 3 | `8080` |
| `DATABASE_URL` | Neon, paso 1 | `postgresql://usuario:CLAVE-FALSA@ep-ejemplo-123.us-east-1.aws.neon.tech/neondb?sslmode=verify-full` |
| `JWT_SECRET` | Generarlo en tu máquina: `openssl rand -base64 48` | `ejemplo-falso-no-usar-ejemplo-falso-no-usar` |
| `CORS_ORIGINS` | Dominio de Vercel, paso 4. Con `https://` y sin rutas; si hay varios, separados por coma | `https://forja-app.vercel.app` |
| `TRUST_PROXY` | Empezar con 1 y [comprobarlo](#comprobar-trust_proxy) | `1` |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary, paso 2 | `nube-falsa` |
| `CLOUDINARY_API_KEY` | Cloudinary, paso 2 | `000000000000000` |
| `CLOUDINARY_API_SECRET` | Cloudinary, paso 2 | `secreto-falso` |

`JWT_EXPIRES_IN` es opcional (por defecto `7d`). En Vercel la única variable es `API_URL`, que no es
secreta: queda a la vista en el código de la web.

Railway deja los cambios preparados pero sin aplicar: **confirmalos con Deploy** en el aviso que
aparece arriba, y revisá que no quede ninguno pendiente. Como el servicio todavía no tiene código, es
normal que no se despliegue nada o que ese despliegue falle. Lo que importa es que las variables
hayan quedado guardadas: el despliegue de verdad es el del paso 6.

### 6. Railway: configuración y primer despliegue

Instalá la CLI de Railway. Con [Homebrew](https://brew.sh):

```bash
brew install railway
```

Sin Homebrew, con npm (hay [más opciones](https://docs.railway.com/cli#installing-the-cli)):

```bash
npm i -g @railway/cli
```

Con el repo en `main`, actualizado, y sin cambios pendientes en el panel de Railway, entrá y conectá
la carpeta. `railway link` pregunta: elegí el proyecto `forja`, el entorno `production` y el servicio
`api`.

```bash
pnpm install
railway login
railway link
```

Mirá qué va a cambiar. Este comando no modifica nada:

```bash
railway config plan
```

Leé el plan antes de confirmar: tiene que **modificar** el servicio `api`. Si dice que crea otro o
que borra algo, no sigas y revisá el nombre del servicio. Las variables no aparecen porque el archivo
no las maneja.

Si está bien, aplicalo. Vuelve a mostrar el plan y pide confirmación:

```bash
railway config apply
```

Al aplicarlo se conecta el repo y arranca el despliegue: build, migraciones, arranque y health check.
Si algo falla, la versión nueva no recibe tráfico. Si preferís no usar la CLI, cargá a mano en
**Settings** los mismos valores de `.railway/railway.ts`.

De ahí en más, cada merge a `main` despliega solo. Railway espera a que pase el CI y se saltea los
cambios que no tocan la API. Si cambiás `.railway/railway.ts`, hay que volver a aplicarlo.

## Comprobar que anda

```bash
pnpm run smoke https://LA-API.up.railway.app https://LA-WEB.vercel.app
```

Revisa health, CORS, headers, links directos y que la web llame a la API correcta. No crea datos ni
pide secretos. Lo demás es a mano, en la web:

- [ ] Registrarse, salir y volver a ingresar.
- [ ] Crear una nota, escribir, esperar "Guardado" y recargar: el texto y la sesión siguen.
- [ ] Subir una imagen, recargar y verla.
- [ ] Mandar la nota a la papelera, abrir `/trash` pegando la dirección en otra pestaña y restaurarla.
- [ ] Mirar la consola del navegador: no tiene que haber errores de CORS ni de Content Security Policy.
- [ ] Comprobar `TRUST_PROXY`.

### Comprobar TRUST_PROXY

Railway documenta `X-Real-IP`, pero no cuántos proxies agrega a `X-Forwarded-For`, que es lo que usa
la API para limitar los intentos por IP. Por eso hay que medirlo: seguí la sección **Proxy** de
[`apps/api/README.md`](../apps/api/README.md). Si está mal, o se puede esquivar el límite, o todas
las personas comparten el mismo.

## Previews

Están apagadas: `vercel.json` solo despliega `main`. Cada preview tiene un dominio distinto, que
`CORS_ORIGINS` rechazaría, y la salida fácil (aceptar cualquier `*.vercel.app`) dejaría que otras
webs llamen a la API y que las pruebas escriban en la base real. Los PR se revisan con el CI y en
local. Si más adelante hacen falta, lo correcto es otra API con su propia rama de Neon.

En Railway, dejá apagados los **PR environments** por el mismo motivo.

## Planes gratuitos y costos

| Servicio | Plan gratuito | Qué tener en cuenta |
| --- | --- | --- |
| [Railway](https://docs.railway.com/pricing/free-plan) | Prueba de 30 días con US$ 5. Después, US$ 5 de uso por mes, 0,5 GB de RAM | Al terminar la prueba el servicio **se detiene** hasta que elijas un plan. En Free se duerme a los 5 a 10 minutos sin uso: el primer pedido tarda y [puede dar 502](https://docs.railway.com/deployments/serverless). Tampoco deja elegir la región |
| [Neon](https://neon.com/docs/introduction/plans) | 100 horas de cómputo (CU-hours), 1 GB y 5 GB de tráfico por mes | Se suspende a los 5 minutos sin uso y despierta sola. Si se agota el cupo, la base queda detenida hasta el mes siguiente |
| [Vercel](https://vercel.com/docs/plans/hobby) | 100 GB de tráfico y 1 millón de pedidos por mes | [Solo uso personal o no comercial](https://vercel.com/legal/terms) |
| [Cloudinary](https://cloudinary.com/documentation/pricing.md) | 25 créditos por mes | 1 crédito es 1 GB guardado, 1 GB servido o 1000 transformaciones |

Para usarla todos los días conviene [Railway Hobby](https://docs.railway.com/pricing/plans): US$ 5
por mes, que incluyen US$ 5 de uso, y no se duerme. Poné un tope de gasto en
[Usage](https://railway.com/workspace/usage).

## Volver atrás

**Web:** en Vercel, **Instant Rollback**. El plan gratuito vuelve solo a la versión anterior.
[Mientras tanto los merges no se publican](https://vercel.com/docs/instant-rollback): cuando esté el
arreglo, tocá **Manage** y promovelo.

**API:** en Railway, **Deployments**, los tres puntos de una versión anterior y **Rollback**. La
imagen se guarda [24 horas en Free y 72 en Hobby](https://docs.railway.com/pricing/plans#image-retention-policy);
después solo queda **Redeploy**, que la vuelve a construir.

**Las dos opciones usan las variables que tenía esa versión, no las actuales.** Si desde entonces
cambiaste un secreto, vuelve el anterior: con la clave vieja de la base la API no conecta, y con un
`JWT_SECRET` filtrado vuelve el problema que habías resuelto. En ese caso no uses ninguna de las dos:
deshacé el cambio en git con un PR (**Revert** en GitHub) y dejá que se despliegue desde `main`, que
usa las variables actuales. Tarda unos minutos más.

Si ya volviste atrás y quedó un secreto viejo:

1. Mergeá el PR que deshace el cambio, para que `main` tenga código que anda.
2. En **Variables** revisá una por una, cargá los valores actuales y confirmá con **Deploy**.
3. Desplegá el último commit de `main`: `Cmd/Ctrl + K`, **Deploy Latest Commit**.

**Base:** el rollback **no deshace las migraciones**, y no hay migraciones inversas. Por eso cada
migración tiene que servirle también a la versión anterior, que además sigue atendiendo durante el
despliegue: primero se agrega lo nuevo, y lo viejo se borra en un despliegue posterior.

Si una migración dañó datos, en Neon: **Backup & Restore > Restore from history**. Tiene hasta
**6 horas** de historia en el plan gratuito, y se pierde todo lo escrito después del momento elegido.
Antes de una migración delicada, sacá un snapshot.

Si falla una migración, el despliegue se frena y sigue la versión anterior. Las migraciones
pendientes corren en una transacción, así que no quedan a medias: corregí y volvé a desplegar.

## Cambiar un secreto

Después de cambiar una variable en Railway hay que confirmar con **Deploy**.

- **`JWT_SECRET`:** generá otro y reemplazalo. Se cierran todas las sesiones.
- **`DATABASE_URL`:** en Neon, **Reset password** en el rol. A la dirección nueva hacele el mismo
  cambio del final que en el paso 1.3 (`?sslmode=verify-full`). La clave anterior deja de servir en
  el momento, así que hay un corte hasta que Railway despliegue la nueva.
- **Cloudinary:** creá una segunda API key, cambiá las dos variables en Railway, probá subir una
  imagen y recién ahí desactivá la anterior.

Si cambia el dominio de la web, actualizá `CORS_ORIGINS`. Si cambia el de la API, actualizá `API_URL`
en Vercel y hacé **Redeploy**: el valor queda fijo en el build.

## Errores comunes

| Qué pasa | Por qué y cómo se arregla |
| --- | --- |
| El build de Vercel dice `Falta API_URL` o `API_URL no es válida` | Falta en el entorno **Production**, o tiene barra final, ruta o `http` |
| Vercel no encuentra `apps/web/dist/web/browser` | **Root Directory** tiene que ser la raíz del repo |
| La web dice "No hay conexión con el servidor" | Corré `pnpm run smoke`. Suele ser `CORS_ORIGINS` con otro dominio, o la API dormida o caída |
| La consola dice `violates the following Content Security Policy` | Se agregó un servicio externo: hay que permitirlo en `vercel.json`. Si es la API, `API_URL` apunta a otra |
| Railway: `Configuración inválida` | El log dice qué variable falta, sin mostrar su valor |
| Railway: `No se pudieron aplicar las migraciones` | Si dice que `DATABASE_URL` tiene que ser una URL, está mal pegada. Si falló una consulta, el log la muestra |
| Railway: no hay conexión con Neon aunque `DATABASE_URL` es correcta. Suele verse primero en las migraciones | Las cuentas de prueba sin verificar tienen [limitadas las conexiones salientes](https://docs.railway.com/pricing/free-plan#full-vs-limited-trial). Verificá la tuya en [railway.com/verify](https://railway.com/verify); si no la aprueba, hace falta el plan Hobby |
| Railway: falla el health check | Mirá el log de arranque. `PORT` y el puerto del dominio tienen que coincidir |
| Railway no despliega un cambio | Solo tocó archivos de la web, o falló el CI |
| No se suben imágenes, el resto anda | Alguna de las tres variables de Cloudinary es incorrecta. El motivo está en el log |
