# Miralú | L’Atelier des Couleurs

La tienda, el checkout de muestra y el panel de inventario están en [Miralú en Sites](https://miralu-la-tienda.goldkey4.chatgpt.site). Los datos del inventario se guardan en Sites. El repositorio contiene el código y las migraciones SQL.

## Compilar

- Cloudflare Worker para Sites: `node scripts/build.mjs`
- Frontend estático para GitHub Pages: `node scripts/build-pages.mjs`

En el repositorio de GitHub, abre **Settings → Pages** y selecciona **GitHub Actions** en Build and deployment. El workflow publica el frontend al actualizar `main`. La versión de GitHub Pages usa el catálogo y la cotización públicos de Sites. Su enlace de administración abre el panel en Sites, con el acceso que ya existe ahí.

GitHub Pages solo publica la tienda. Las cuentas de clientas, los pedidos en línea, el panel de ventas y las compras sin terminar necesitan que el servidor (Sites o Cloudflare) tenga esta misma versión y las migraciones de `drizzle/`. Mientras no la tenga, la tienda oculta «Mi cuenta» y «Mi pedido», y el carrito arma un mensaje para enviar.

## Ver la muestra en este computador

Doble clic en `ver-demo.cmd`, o `node scripts/demo.mjs`. Usa datos inventados en memoria: no toca la tienda real y se borra al cerrarla.

## Pruebas

Con Node 22 o superior, desde la raíz del repositorio: `node --test`. No requiere instalar dependencias ni conexión a internet. Las pruebas compilan el Worker y usan una base SQLite en memoria; no tocan los datos de Sites.
