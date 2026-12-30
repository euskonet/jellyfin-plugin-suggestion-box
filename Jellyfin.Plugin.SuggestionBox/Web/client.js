/* Suggestion Box: adds a link under the search results that opens a dialog to send suggestions. */
(function () {
    'use strict';

    if (window.__suggestionBox) return;
    window.__suggestionBox = true;

    const KINDS = ['Movie', 'Series', 'Artist', 'Music'];
    const LINK_ID = 'suggestionBoxLink';
    const version = new URL(document.currentScript.src).search;

    const CSS = `
#${LINK_ID} { text-align: center; padding: 1em 1em 6em; }
#${LINK_ID} button, .sbx .sbx-text { background: none; border: 0; padding: .5em .1em; font: inherit; color: var(--jf-palette-primary-main, #00a4dc); text-decoration: underline; cursor: pointer; overflow-wrap: anywhere; }
#searchPage .searchResults { padding-bottom: 0 !important; }
#searchPage .noItemsMessage { padding-bottom: 1em; }
.sbx { box-sizing: border-box; width: min(42em, 100vw - 2em); height: min(46em, 100vh - 2em); height: min(46em, 100dvh - 2em); max-width: none; max-height: none; margin: auto; padding: 0; border: 0; border-radius: .5em; overflow: hidden; font: inherit; color: var(--jf-palette-text-primary, #fff); background: var(--jf-palette-background-paper, #202020); }
.sbx::backdrop { background: rgba(0, 0, 0, .7); }
.sbx *, .sbx *::before { box-sizing: border-box; }
.sbx-body { display: flex; flex-direction: column; height: 100%; }
.sbx [hidden] { display: none !important; }
.sbx header { display: flex; align-items: center; justify-content: space-between; padding: .75em 1em 0; }
.sbx h2 { margin: 0; font-size: 1.3em; }
.sbx-close { width: 2.75em; height: 2.75em; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
.sbx-close::before { content: '✕'; font-size: 1.2em; }
.sbx-tabs { display: flex; padding: 0 1em; border-bottom: 1px solid rgba(128, 128, 128, .4); }
.sbx-tabs button { flex: 1; min-width: 0; padding: .8em .2em; border: 0; border-bottom: 3px solid transparent; background: none; color: inherit; font: inherit; cursor: pointer; }
.sbx-tabs [aria-selected=true] { border-color: var(--jf-palette-primary-main, #00a4dc); font-weight: bold; }
.sbx form { display: flex; flex-wrap: wrap; align-items: end; gap: .75em; padding: 1em; }
.sbx form label { flex: 1 1 12em; font-size: .9em; }
.sbx form input { display: block; width: 100%; margin-top: .3em; padding: .7em; border: 1px solid rgba(128, 128, 128, .6); border-radius: .25em; font: inherit; font-size: 16px; color: inherit; background: rgba(128, 128, 128, .15); }
.sbx-button { padding: .8em 1.3em; border: 0; border-radius: .25em; font: inherit; font-weight: bold; color: var(--jf-palette-primary-contrastText, rgba(0, 0, 0, .87)); background: var(--jf-palette-primary-main, #00a4dc); cursor: pointer; }
.sbx-button:disabled { opacity: .4; cursor: default; }
.sbx-status { padding: 0 1em .5em; }
.sbx-status:empty { display: none; }
.sbx-results { flex: 1; min-height: 0; margin: 0; padding: 0 1em; overflow-y: auto; list-style: none; }
.sbx-results label { position: relative; display: flex; gap: .8em; padding: .5em; border: 2px solid transparent; border-radius: .4em; cursor: pointer; }
.sbx-results label:hover { background: rgba(128, 128, 128, .15); }
.sbx-results input { position: absolute; opacity: 0; }
.sbx-results label:has(:checked) { border-color: var(--jf-palette-primary-main, #00a4dc); background: rgba(128, 128, 128, .2); }
.sbx-results label:has(:focus-visible), .sbx button:focus-visible, .sbx form input:focus-visible, #${LINK_ID} button:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
.sbx-art { flex: none; width: 3.5em; height: 5.25em; border-radius: .25em; background: rgba(128, 128, 128, .3) center / cover no-repeat; }
.sbx-square .sbx-art { height: 3.5em; }
.sbx-info { min-width: 0; overflow-wrap: anywhere; }
.sbx-info small { display: -webkit-box; margin-top: .3em; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; opacity: .75; }
.sbx footer { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5em; padding: .75em 1em; border-top: 1px solid rgba(128, 128, 128, .4); }
.sbx footer .sbx-text { flex: 1 1 10em; text-align: left; }
.sbx-done { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.5em; padding: 1em; text-align: center; font-size: 1.1em; }
`;

    /** Creates an element. Texts are never parsed as HTML. */
    function el(tag, props, ...children) {
        const node = document.createElement(tag);
        for (const [key, value] of Object.entries(props || {})) {
            if (key in node) node[key] = value;
            else node.setAttribute(key, value);
        }
        node.append(...children);
        return node;
    }

    async function api(path, options) {
        const client = window.ApiClient;
        const response = await fetch(client.getUrl('SuggestionBox/' + path), {
            ...options,
            headers: {
                Authorization: `MediaBrowser Token="${client.accessToken()}"`,
                'Content-Type': 'application/json'
            }
        });
        if (!response.ok) {
            const error = new Error(`HTTP ${response.status}`);
            error.code = await response.json().then(body => body.Code, () => undefined);
            throw error;
        }
        return response.status === 204 ? null : response.json();
    }

    const texts = {};
    let loading;

    const culture = () => document.documentElement.lang || navigator.language || 'en';

    /** Loads the texts for the language Jellyfin is shown in, once per language. */
    function loadTexts() {
        const lang = culture();
        if (loading?.lang !== lang) {
            loading = { lang };
            loading.promise = fetch(window.ApiClient.getUrl('SuggestionBox/Texts/' + encodeURIComponent(lang)) + version)
                .then(response => {
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    return response.json();
                })
                .then(loaded => {
                    Object.assign(texts, loaded);
                    document.getElementById(LINK_ID)?.remove();
                    loading.ready = true;
                    schedule();
                })
                .catch(error => console.error('Suggestion Box: could not load its texts', error));
        }
        return loading.ready;
    }

    const t = (key, values) => Object.entries(values || {})
        .reduce((text, [name, value]) => text.replace(`{${name}}`, () => value), texts[key]);

    function openDialog(initialQuery) {
        let kind = 'Movie';
        let search = null;

        const query = el('input', { type: 'text', maxLength: 200, value: initialQuery, required: true, autocomplete: 'off', enterKeyHint: 'search' });
        const queryLabel = el('span');
        const artist = el('input', { type: 'text', maxLength: 200, autocomplete: 'off', enterKeyHint: 'search' });
        const artistField = el('label', {}, t('dialog.artist'), artist);
        const status = el('div', { className: 'sbx-status', role: 'status' });
        const results = el('ul', { className: 'sbx-results' });
        const send = el('button', { type: 'button', className: 'sbx-button', textContent: t('dialog.send'), disabled: true });
        const sendText = el('button', { type: 'button', className: 'sbx-text' });
        const form = el('form', {},
            el('label', {}, queryLabel, query),
            artistField,
            el('button', { type: 'submit', className: 'sbx-button', textContent: t('dialog.search') }));
        const footer = el('footer', {}, sendText, send);
        const tabs = KINDS.map(name => el('button', {
            type: 'button',
            role: 'tab',
            textContent: t('tab.' + name),
            onclick: () => selectKind(name)
        }));
        const tabList = el('div', { className: 'sbx-tabs', role: 'tablist' }, ...tabs);
        const again = el('button', { type: 'button', className: 'sbx-button', textContent: t('dialog.another') });
        const done = el('div', { className: 'sbx-done', role: 'status', hidden: true });
        const title = el('h2', { id: 'sbxTitle', textContent: t('dialog.title') });
        const dialog = el('dialog', { className: 'sbx', 'aria-labelledby': 'sbxTitle' },
            el('div', { className: 'sbx-body' },
                el('header', {}, title,
                    el('button', { type: 'button', className: 'sbx-close', 'aria-label': t('dialog.close'), onclick: () => dialog.close() })),
                tabList, form, status, results, footer, done));

        const picked = () => results.querySelector('input:checked')?.value;

        function updateButtons() {
            const text = query.value.trim();
            sendText.hidden = !text;
            sendText.textContent = t('dialog.sendText', {
                text: kind === 'Music' && artist.value.trim() ? `${text} – ${artist.value.trim()}` : text
            });
            send.disabled = !picked();
        }

        function selectKind(name) {
            kind = name;
            KINDS.forEach((k, i) => tabs[i].setAttribute('aria-selected', k === kind));
            queryLabel.textContent = t(kind === 'Music' ? 'dialog.album' : 'dialog.query');
            artistField.hidden = kind !== 'Music';
            results.classList.toggle('sbx-square', kind === 'Artist' || kind === 'Music');
            runSearch();
        }

        function renderHit(hit) {
            const art = el('span', { className: 'sbx-art' });
            if (hit.ImageUrl) art.style.backgroundImage = `url("${hit.ImageUrl.replace(/["\\\n]/g, encodeURIComponent)}")`;
            const info = el('span', { className: 'sbx-info' }, el('b', { textContent: hit.Title }));
            if (hit.Year) info.append(` (${hit.Year})`);
            if (hit.Artist) info.append(el('br'), hit.Artist);
            if (hit.Overview) info.append(el('small', { textContent: hit.Overview }));
            return el('li', {}, el('label', {},
                el('input', { type: 'radio', name: 'sbxHit', value: hit.Key, onchange: updateButtons }), art, info));
        }

        async function runSearch() {
            search?.abort();
            search = null;
            results.replaceChildren();
            status.textContent = '';
            updateButtons();
            const text = query.value.trim();
            if (!text) return;

            const current = search = new AbortController();
            status.textContent = t('dialog.searching');
            const params = new URLSearchParams({ kind, query: text });
            if (/^[a-z]{2,3}(-[a-z0-9]{2,4})?$/i.test(culture())) params.set('language', culture());
            if (kind === 'Music' && artist.value.trim()) params.set('artist', artist.value.trim());
            try {
                const hits = await api('Search?' + params, { signal: current.signal });
                if (search !== current) return;
                results.replaceChildren(...hits.map(renderHit));
                results.scrollTop = 0;
                status.textContent = t(hits.length ? 'dialog.pick' : 'dialog.empty')
                    + (kind === 'Music' ? ' ' + t('dialog.songs') : '');
            } catch {
                if (search === current) status.textContent = t('error.search');
            }
        }

        async function submit(body) {
            const buttons = [send, sendText];
            buttons.forEach(button => { button.disabled = true; });
            try {
                await api('Suggestions', { method: 'POST', body: JSON.stringify(body) });
                showDone(true);
            } catch (error) {
                status.textContent = t(['duplicate', 'limit', 'expired'].includes(error.code) ? 'error.' + error.code : 'error.send');
            } finally {
                sendText.disabled = false;
                updateButtons();
            }
        }

        function showDone(isDone) {
            [tabList, form, status, results, footer].forEach(part => { part.hidden = isDone; });
            done.hidden = !isDone;
            // Filled in after it is visible so that screen readers announce it.
            done.replaceChildren(...isDone ? [t('dialog.sent'), again] : []);
            (isDone ? again : query).focus();
        }

        send.onclick = () => submit({ Key: picked() });
        sendText.onclick = () => submit({ Kind: kind, Text: query.value.trim(), Artist: artist.value.trim() || null });
        again.onclick = () => {
            query.value = artist.value = '';
            showDone(false);
            runSearch();
        };
        query.oninput = artist.oninput = updateButtons;
        form.onsubmit = event => {
            event.preventDefault();
            runSearch();
        };

        // Keep Jellyfin's keyboard shortcuts out of the dialog.
        dialog.addEventListener('keydown', event => event.stopPropagation());
        dialog.addEventListener('click', event => {
            if (event.target === dialog) dialog.close();
        });
        const onLeave = () => dialog.close();
        window.addEventListener('popstate', onLeave);
        dialog.addEventListener('close', () => {
            search?.abort();
            window.removeEventListener('popstate', onLeave);
            dialog.remove();
        });

        document.body.append(dialog);
        dialog.showModal();
        selectKind(kind);
        if (!initialQuery) query.focus();
    }

    /** Keeps the link as the last thing on the search page, however often React repaints it. */
    function update() {
        const page = document.querySelector('#searchPage:not(.hide)');
        const query = page?.querySelector('#searchTextInput')?.value.trim();
        const link = document.getElementById(LINK_ID);
        if (!query || !window.ApiClient?.accessToken() || !loadTexts()) {
            link?.remove();
            return;
        }
        if (link && link === page.lastElementChild) return;

        page.append(link || el('div', { id: LINK_ID }, t('link.question') + ' ', el('button', {
            type: 'button',
            textContent: t('link.action'),
            onclick: () => openDialog(document.getElementById('searchTextInput')?.value.trim() || '')
        })));
    }

    let scheduled = false;
    function schedule() {
        if (scheduled) return;
        scheduled = true;
        requestAnimationFrame(() => {
            scheduled = false;
            update();
        });
    }

    document.head.append(el('style', { textContent: CSS }));
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('input', schedule);
    schedule();
})();
