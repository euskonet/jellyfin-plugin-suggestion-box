<img src="docs/icon.png" width="96" alt="">

# Suggestion Box para Jellyfin

[English](README.md)

Un buzón para que tus usuarios sugieran contenido desde el buscador. Debajo de los resultados ven
**«¿No encuentras lo que buscas? Haz tu sugerencia aquí»**.

- Buscan películas, series, artistas o álbumes, eligen un resultado y lo envían. Si no está, envían el texto tal cual.
- Te llega un correo y gestionas la lista desde el panel de control: pendiente, hecha o rechazada.
- Usa los proveedores de metadatos que ya tiene tu servidor, como TMDB y MusicBrainz. Sin claves API.
- No necesita otros plugins ni servicios, y no modifica ningún archivo de Jellyfin.
- En español e inglés, según el idioma de cada usuario.

Solo recoge sugerencias: no descarga nada.

## Instalación

Requiere **Jellyfin 12.4** o posterior.

1. En *Panel de control → Plugins → Administrar repositorios*, añade este:
   ```
   https://raw.githubusercontent.com/euskonet/jellyfin-plugin-suggestion-box/main/manifest.json
   ```
2. Instala **Suggestion Box** desde la lista de plugins y reinicia Jellyfin.
3. Recarga la página web. Para recibir correos, abre *Panel de control → Suggestion Box*, rellena el servidor de correo y pulsa *Guardar y enviar un correo de prueba*.

## Conviene saber

- **Dónde aparece:** en la web y en las apps que la muestran. No aparece en las apps de TV ni en otras nativas.
- **Canciones:** Jellyfin solo sabe buscar álbumes. Las canciones se envían como texto. En los álbumes, añadir el artista mejora la búsqueda.
- **Las carátulas** de los resultados las carga el navegador desde la web del proveedor, igual que en la ventana *Identificar* de Jellyfin.
- **Límites:** 10 sugerencias por usuario en 24 horas, ajustable. No se puede sugerir dos veces lo mismo; si lo eliminas de la lista, se podrá volver a sugerir.
- **Tus datos** están en `data/suggestion-box`, dentro de la carpeta de datos de Jellyfin, y sobreviven a las actualizaciones. Ahí está también la contraseña del correo, sin cifrar, y solo puede leerla la cuenta que ejecuta Jellyfin. Nunca se envía a un navegador.
- **Si falla un correo**, la sugerencia queda guardada y la lista muestra el error con un botón para reenviarlo.

## Traducirlo

Copia [`en.json`](Jellyfin.Plugin.SuggestionBox/Web/i18n/en.json) como `xx.json` en la misma carpeta, traduce los textos y abre un *pull request*. No hace falta nada más.

## Compilar y probar

Con el SDK de .NET 10, `scripts/package.sh 1.0.0` deja el paquete en `dist/`.
Las [pruebas](tests/e2e/run.cjs) lo instalan en un Jellyfin real y lo usan en un navegador. Para publicar una versión, cambia `VERSION` en `main`.

## Licencia

[GPL-3.0](LICENSE). Incluye [MailKit y MimeKit](THIRD_PARTY_NOTICES.md) (MIT).
