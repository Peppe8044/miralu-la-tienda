# Miralú | L’Atelier des Couleurs

La tienda, el checkout de muestra y el panel de inventario están en [Miralú en Sites](https://miralu-la-tienda.goldkey4.chatgpt.site). Los datos del inventario se guardan en Sites. El repositorio contiene el código y las migraciones SQL.

## Compilar

- Cloudflare Worker para Sites: `node scripts/build.mjs`
- Frontend estático para GitHub Pages: `node scripts/build-pages.mjs`

En el repositorio de GitHub, abre **Settings → Pages** y selecciona **GitHub Actions** en Build and deployment. El workflow publica el frontend al actualizar `main`. La versión de GitHub Pages usa el catálogo y la cotización públicos de Sites. Su enlace de administración abre el panel en Sites. El checkout sigue en modo demostración.
