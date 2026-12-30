<img src="docs/icon.png" width="96" alt="">

# Suggestion Box for Jellyfin

[Español](README.es.md)

Lets your users suggest content from the search page. Under the search results they see
**“Can't find what you're looking for? Make a suggestion here”**.

![The link under the search results](docs/search.png)

- They search for movies, series, artists or albums, pick a result and send it. If it is not there, they send the text as it is.
- You get an e-mail and manage the list from the dashboard: pending, done or rejected.
- It uses the metadata providers your server already has, such as TMDB and MusicBrainz. No API keys.
- It needs no other plugin or service, and does not change any Jellyfin file.
- In English and Spanish, following each user's language.

It only collects suggestions: it does not download anything.

## Install

Requires **Jellyfin 12.4** or later.

1. Go to *Dashboard → Plugins → Manage repositories* and add this one:
   ```
   https://raw.githubusercontent.com/euskonet/jellyfin-plugin-suggestion-box/main/manifest.json
   ```
2. Install **Suggestion Box** from the plugin list and restart Jellyfin.
3. Reload the web page. To get e-mails, open *Dashboard → Suggestion Box*, fill in the mail server and press *Save and send a test e-mail*.

## Good to know

- **Where it appears:** in the web client and the apps that show it. Not in TV apps or other native apps.
- **Songs:** Jellyfin can only look up albums. Songs are sent as text. For albums, adding the artist finds more.
- **Posters** in the results are loaded by the browser from the provider's site, as in Jellyfin's own *Identify* window.
- **Limits:** 10 suggestions per user in 24 hours by default. The same thing cannot be suggested twice; delete it from the list to allow it again.
- **Your data** is in `data/suggestion-box` inside Jellyfin's data folder, and survives updates. The mail password is there too, unencrypted, readable only by the account that runs Jellyfin. It is never sent to a browser.
- **If an e-mail fails**, the suggestion is still saved, and the list shows the error with a button to send it again.

## Translate it

Copy [`en.json`](Jellyfin.Plugin.SuggestionBox/Web/i18n/en.json) to `xx.json` in the same folder, translate the texts and open a pull request. Nothing else is needed.

## Build and test

With the .NET 10 SDK: `scripts/package.sh 1.0.0` leaves the package in `dist/`.
The [tests](tests/e2e/run.cjs) install it in a real Jellyfin and use it in a browser. To publish a version, change `VERSION` on `main`.

## License

[GPL-3.0](LICENSE). It includes [MailKit and MimeKit](THIRD_PARTY_NOTICES.md) (MIT).
