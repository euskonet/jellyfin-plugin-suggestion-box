/*
 * End-to-end tests against a real Jellyfin, installing the plugin from a catalog as users do.
 *
 *   node tests/e2e/run.cjs dist/suggestion-box_1.0.0.0.zip dist/fake
 *
 * Needs IMAGE or ROOTFS (see server.sh). LIVE=1 also searches in TMDB and MusicBrainz.
 */
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const zlib = require('zlib');
const { chromium, devices } = require('playwright');
const smtp = require('./smtp.cjs');

const [zip, fakeProvider] = process.argv.slice(2).map(p => path.resolve(p));
const OUT = path.join(__dirname, 'out');
const DATA = path.join(OUT, 'data');
const ROOT = 'http://localhost:8096';
const CATALOG_PORT = 18099;
const MAIL = { tls: 18465, startTls: 18587 };
const ADMIN = { name: 'jefa', password: 'Admin-pass-1' };
const ANA = { name: 'Ana', password: 'Ana-pass-1' };
const VISITORS = [1, 2, 3, 4].map(n => ({ name: 'Visitor ' + n, password: 'Visitor-pass-1' }));
const LUIS = { name: 'Luis', password: 'Luis-pass-1' };

let base = '';
let failures = 0;

async function test(name, action) {
    try {
        await action();
        console.log('  ok    ' + name);
    } catch (error) {
        failures++;
        console.log('  FAIL  ' + name + '\n        ' + (error.stack || error).split('\n').slice(0, 6).join('\n        '));
    }
}

function equal(actual, expected, what = '') {
    const [a, e] = [actual, expected].map(v => JSON.stringify(v));
    if (a !== e) throw new Error(`${what} expected ${e} but got ${a}`);
}

function ok(value, what) {
    if (!value) throw new Error(what);
}

async function until(check, what, seconds = 20) {
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        const value = await Promise.resolve().then(check).catch(() => null);
        if (value) return value;
        await new Promise(resolve => setTimeout(resolve, 200));
    }
    throw new Error('Timed out: ' + what);
}

async function call(user, method, url, body) {
    const response = await fetch(ROOT + base + url, {
        method,
        headers: {
            Authorization: `MediaBrowser Client="test", Device="test", DeviceId="${user?.name || 'none'}", Version="1"` + (user?.token ? `, Token="${user.token}"` : ''),
            'Content-Type': 'application/json'
        },
        body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: response.status, json, text };
}

async function must(...args) {
    const result = await call(...args);
    ok(result.status < 300, `${args[1]} ${args[2]} gave ${result.status}: ${result.text.slice(0, 300)}`);
    return result.json;
}

async function login(user) {
    const result = await must({ name: user.name }, 'POST', '/Users/AuthenticateByName', { Username: user.name, Pw: user.password });
    user.token = result.AccessToken;
}

const server = action => execFileSync(path.join(__dirname, 'server.sh'), [action], { env: { ...process.env, DATA }, stdio: 'inherit' });

async function start() {
    server('start');
    // Not /System/Info/Public: a small start-up server already answers that one.
    await until(async () => Array.isArray(await (await fetch(`${ROOT}${base}/Users/Public`)).json()), 'Jellyfin did not start', 120);
}

/** `fetch` always decompresses; this shows what really travels. */
function raw(url, { method = 'GET', headers = {} } = {}) {
    return new Promise((resolve, reject) => {
        http.request(ROOT + url, { method, headers }, response => {
            const chunks = [];
            response.on('data', c => chunks.push(c)).on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
        }).on('error', reject).end();
    });
}

const suggest = (user, body) => call(user, 'POST', '/SuggestionBox/Suggestions', body);
const find = (user, kind, query, extra = '') => must(user, 'GET', `/SuggestionBox/Search?kind=${kind}&query=${encodeURIComponent(query)}${extra}`);
const list = () => must(ADMIN, 'GET', '/SuggestionBox/Suggestions');

/** With the real providers off, results are only those of FakeProvider and do not change (except for artists). */
async function useRealProviders(enabled) {
    const names = ['TheMovieDb', 'The Open Movie Database', 'MusicBrainz', 'TheAudioDB'];
    const configuration = await must(ADMIN, 'GET', '/System/Configuration');
    configuration.MetadataOptions = ['Movie', 'Series', 'MusicArtist', 'MusicAlbum'].map(type => ({
        ItemType: type,
        DisabledMetadataFetchers: enabled ? [] : names
    }));
    await must(ADMIN, 'POST', '/System/Configuration', configuration);
}

function setUp() {
    fs.rmSync(OUT, { recursive: true, force: true });
    const certs = path.join(DATA, 'certs');
    fs.mkdirSync(certs, { recursive: true });
    const ssl = (...args) => execFileSync('openssl', args, { cwd: certs, stdio: 'pipe' });
    ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-keyout', 'ca.key', '-out', 'ca.pem', '-subj', '/CN=Test CA');
    ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key.pem', '-out', 'req.pem', '-subj', '/CN=localhost');
    fs.writeFileSync(path.join(certs, 'ext'), 'subjectAltName=DNS:localhost');
    ssl('x509', '-req', '-in', 'req.pem', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'ext', '-out', 'cert.pem');
    fs.writeFileSync(path.join(certs, 'bundle.pem'), fs.readFileSync('/etc/ssl/certs/ca-certificates.crt', 'utf8') + fs.readFileSync(path.join(certs, 'ca.pem'), 'utf8'));
    fs.cpSync(fakeProvider, path.join(DATA, 'config/plugins/FakeProvider'), { recursive: true });

    const manifest = path.join(OUT, 'manifest.json');
    execFileSync('python3', [path.join(__dirname, '../../scripts/update_manifest.py'), manifest, zip, `http://localhost:${CATALOG_PORT}/plugin.zip`, 'test']);
    http.createServer((request, response) => {
        const file = { '/manifest.json': manifest, '/plugin.zip': zip }[request.url];
        response.writeHead(file ? 200 : 404, { 'Content-Type': request.url.endsWith('json') ? 'application/json' : 'application/zip' });
        response.end(file && fs.readFileSync(file));
    }).listen(CATALOG_PORT).unref();

    const mail = smtp.start({ key: fs.readFileSync(path.join(certs, 'key.pem')), cert: fs.readFileSync(path.join(certs, 'cert.pem')) }, MAIL);
    mail.servers.forEach(s => s.unref());
    return mail;
}

async function install() {
    await start();
    await until(async () => (await call(null, 'GET', '/Startup/User')).status === 200, 'start-up wizard', 60);
    await must(null, 'POST', '/Startup/Configuration', { UICulture: 'en-US', MetadataCountryCode: 'US', PreferredMetadataLanguage: 'en' });
    await must(null, 'POST', '/Startup/User', { Name: ADMIN.name, Password: ADMIN.password });
    await must(null, 'POST', '/Startup/Complete');
    await login(ADMIN);
    for (const user of [ANA, LUIS, ...VISITORS]) {
        await must(ADMIN, 'POST', '/Users/New', { Name: user.name, Password: user.password });
        await login(user);
    }
    await must(ADMIN, 'POST', '/Repositories', [{ Name: 'test', Url: `http://localhost:${CATALOG_PORT}/manifest.json`, Enabled: true }]);
    const packages = await must(ADMIN, 'GET', '/Packages');
    equal(packages.map(p => p.name), ['Suggestion Box'], 'catalog');
    await must(ADMIN, 'POST', `/Packages/Installed/${encodeURIComponent('Suggestion Box')}?assemblyGuid=${packages[0].guid}`);
    await until(async () => (await must(ADMIN, 'GET', '/Plugins')).some(p => p.Name === 'Suggestion Box' && p.Status === 'Restart'), 'install');
    await useRealProviders(false);
    // One film, so that searches can also find something.
    const film = 'Zyzzyva Test Film (2001)';
    const folder = path.join(DATA, 'config/media', film);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, film + '.mkv'), 'not a real film');
    const seenByServer = process.env.ROOTFS ? path.join(DATA, 'config/media') : '/config/media';
    await must(ADMIN, 'POST', `/Library/VirtualFolders?name=Films&collectionType=movies&refreshLibrary=true&paths=${encodeURIComponent(seenByServer)}`, {});
    await until(async () => (await must(ANA, 'GET', '/Items?recursive=true&includeItemTypes=Movie')).TotalRecordCount === 1, 'the film is not in the library', 60);
    server('stop');
    await start();
}

async function testServer(mail) {
    console.log('\nServer');
    let settings;
    const saveSettings = async changes => {
        settings = { ...(await must(ADMIN, 'GET', '/SuggestionBox/Settings')).Settings, ...changes };
        return call(ADMIN, 'POST', '/SuggestionBox/Settings', settings);
    };

    await test('the plugin is active', async () => {
        const plugin = (await must(ADMIN, 'GET', '/Plugins')).find(p => p.Name === 'Suggestion Box');
        equal(plugin.Status, 'Active');
        equal(plugin.Version, path.basename(zip, '.zip').split('_')[1]);
    });

    await test('the script is added once to the page, whatever the compression and the cache', async () => {
        for (const url of ['/web/', '/web/index.html']) {
            for (const encoding of ['identity', 'gzip, br']) {
                const page = await raw(url, { headers: { 'Accept-Encoding': encoding } });
                equal(page.status, 200, url);
                ok(!page.headers['content-encoding'], 'compressed page');
                equal(page.body.length, Number(page.headers['content-length']), 'length');
                equal(page.body.toString().split('SuggestionBox/client.js').length - 1, 1, url + ' scripts');
                equal(page.headers['cache-control'], 'no-cache');
                const again = await raw(url, { headers: { 'If-None-Match': page.headers.etag } });
                equal([again.status, again.body.length], [304, 0], 'same version');
            }
        }
        const old = await raw('/web/index.html', { headers: { 'If-None-Match': '"old"', 'If-Modified-Since': new Date().toUTCString(), Range: 'bytes=0-9' } });
        equal(old.status, 200, 'copy from before the plugin');
        ok(old.body.includes('SuggestionBox/client.js'), 'copy from before the plugin is not refreshed');
        equal((await raw('/web/index.html', { method: 'HEAD' })).status, 200, 'HEAD');
        const other = await raw('/web/config.json', { headers: { 'Accept-Encoding': 'gzip' } });
        equal(other.status, 200, 'other files');
        ok(zlib && !other.body.includes('SuggestionBox'), 'other files are untouched');
    });

    await test('nobody gets in without signing in, and only administrators manage', async () => {
        const id = crypto.randomUUID();
        const admin = [['GET', 'Suggestions'], ['POST', `Suggestions/${id}/Status`, { Status: 'Done' }], ['POST', `Suggestions/${id}/Notify`],
            ['DELETE', `Suggestions/${id}`], ['GET', 'Settings'], ['POST', 'Settings', {}], ['POST', 'Settings/Test']];
        const user = [['GET', 'Search?kind=Movie&query=dune'], ['POST', 'Suggestions', { Kind: 'Movie', Text: 'x' }]];
        for (const [method, url, body] of [...admin, ...user]) {
            equal((await call(null, method, '/SuggestionBox/' + url, body)).status, 401, `anonymous ${method} ${url}`);
        }
        for (const [method, url, body] of admin) {
            equal((await call(ANA, method, '/SuggestionBox/' + url, body)).status, 403, `user ${method} ${url}`);
        }
    });

    await test('settings are checked, and the password never comes back', async () => {
        equal((await saveSettings({ EmailEnabled: true })).json.Code, 'host');
        equal((await saveSettings({ EmailEnabled: true, SmtpHost: 'localhost', MailFrom: 'x', MailTo: '' })).json.Code, 'address');
        equal((await saveSettings({
            EmailEnabled: true, SmtpHost: 'localhost', SmtpPort: MAIL.startTls, SmtpSecurity: 'StartTls', SmtpUser: smtp.USER,
            NewPassword: smtp.PASSWORD, MailFrom: smtp.USER, MailTo: 'jefa@example.com, otra@example.com', MailLanguage: 'es', DailyLimit: 0
        })).status, 204);
        const seen = await call(ADMIN, 'GET', '/SuggestionBox/Settings');
        equal(seen.json.Settings.HasPassword, true);
        ok(!seen.text.includes('Secret'), 'the password was sent to the browser');
        for (const user of [ADMIN, ANA]) {
            const config = await call(user, 'GET', '/Plugins/c4a7d0c33f0e4f5b9a576b1d2e8f9034/Configuration');
            ok(!config.text.includes('Secret'), 'the password is in the plugin configuration');
        }
        const file = path.join(DATA, 'config/data/suggestion-box/settings.json');
        equal((fs.statSync(file).mode & 0o777).toString(8), '600', 'file mode');
    });

    await test('the test e-mail works with STARTTLS and with TLS', async () => {
        for (const [security, port] of [['StartTls', MAIL.startTls], ['Tls', MAIL.tls]]) {
            mail.messages.length = 0;
            equal((await saveSettings({ SmtpSecurity: security, SmtpPort: port })).status, 204);
            equal(await must(ADMIN, 'POST', '/SuggestionBox/Settings/Test'), { Ok: true }, security);
            equal(mail.messages.length, 1, security);
        }
    });

    await test('the test e-mail explains what is wrong', async () => {
        await saveSettings({ NewPassword: 'wrong' });
        const result = await must(ADMIN, 'POST', '/SuggestionBox/Settings/Test');
        equal(result.Ok, false);
        ok(/password|authentication/i.test(result.Error), result.Error);
        await saveSettings({ NewPassword: smtp.PASSWORD });
    });

    await test('a result is saved with a link made by the server, and an e-mail is sent', async () => {
        mail.messages.length = 0;
        const [dune] = await find(ANA, 'Movie', 'dune');
        equal((await suggest(ANA, { Key: dune.Key, Title: 'Fake', ImageUrl: 'https://evil.example', ProviderIds: { Tmdb: '666' }, Link: 'https://evil.example' })).status, 204);
        const [saved] = await list();
        equal([saved.Title, saved.Year, saved.UserName, saved.Status, saved.Link], ['Dune', 2021, 'Ana', 'Pending', 'https://www.themoviedb.org/movie/438631']);
        await until(async () => (await list())[0].Notice === 'Sent', 'e-mail state');
        equal(mail.messages.length, 1);
        ok(/^Subject: Nueva sugerencia: Dune \(2021\)$/m.test(mail.messages[0]), mail.messages[0]);
        ok(mail.messages[0].includes('https://www.themoviedb.org/movie/438631'), 'link in the e-mail');
        ok(/^To: jefa@example.com, otra@example.com$/m.test(mail.messages[0]), 'recipients');
    });

    await test('titles cannot add HTML to the e-mail, nor odd ids a link', async () => {
        mail.messages.length = 0;
        const hits = await find(ANA, 'Movie', 'dune');
        equal((await suggest(ANA, { Key: hits.find(h => h.Year === 1984).Key })).status, 204);
        await until(() => mail.messages.length === 1, 'e-mail');
        ok(mail.messages[0].includes('&lt;img'), 'escaped');
        equal((await suggest(ANA, { Key: hits.find(h => h.Title === 'Bad id').Key })).status, 204);
        equal((await list()).find(s => s.Title === 'Bad id').Link, undefined);
    });

    await test('providers turned off by the administrator are not used', async () => {
        // Not for artists: Jellyfin always uses every provider for those that are not in a library.
        for (const kind of ['Movie', 'Series', 'Music']) {
            equal([...new Set((await find(ANA, kind, 'dune')).map(h => h.Source))], ['Fake'], kind);
        }
    });

    await test('results belong to the user who searched', async () => {
        const [hit] = await find(ANA, 'Series', 'dune', '&language=es-ES');
        equal(hit.Overview, 'Language: es-ES');
        equal((await suggest(LUIS, { Key: hit.Key })).json.Code, 'expired');
        equal((await suggest(ANA, { Key: hit.Key })).status, 204);
    });

    await test('artists and albums work, with one result per album', async () => {
        const [artist] = await find(ANA, 'Artist', 'daft punk');
        equal((await suggest(ANA, { Key: artist.Key })).status, 204);
        const albums = await find(ANA, 'Music', 'random', '&artist=Daft');
        equal(albums.map(a => [a.Title, a.Artist, a.Year]), [['Random Access Memories', 'Daft', 2023]]);
        equal((await suggest(ANA, { Key: albums[0].Key })).status, 204);
        const links = (await list()).map(s => s.Link);
        ok(links.includes('https://musicbrainz.org/artist/056e4f3e-d505-4dad-8ec1-d04f521cbb56'), 'artist link');
        ok(links.includes('https://musicbrainz.org/release-group/aa997ea0-2936-40bd-884d-3af8a0e064dc'), 'album link');
    });

    await test('duplicates are refused, also at the same time and with other accents', async () => {
        const [dune] = await find(LUIS, 'Movie', 'dune');
        equal((await suggest(LUIS, { Key: dune.Key })).json.Code, 'duplicate');
        const results = await Promise.all(Array.from({ length: 8 }, () => suggest(LUIS, { Kind: 'Music', Text: 'Canción  del Mar', Artist: 'Zoé' })));
        equal(results.map(r => r.status).sort(), [204, 409, 409, 409, 409, 409, 409, 409]);
        equal((await suggest(ANA, { Kind: 'Music', Text: 'cancion del mar ', Artist: 'zoe' })).status, 409);
        equal((await suggest(ANA, { Kind: 'Series', Text: 'cancion del mar' })).status, 204, 'other type');
    });

    await test('bad requests are refused', async () => {
        for (const body of [{ Kind: 'Movie', Text: ' \n ' }, { Kind: 'Movie' }, { Kind: 'Nope', Text: 'x' }, { Kind: 99, Text: 'x' }, { Kind: 'Movie', Text: 'x'.repeat(201) }]) {
            equal((await suggest(LUIS, body)).status, 400, JSON.stringify(body).slice(0, 60));
        }
        equal((await call(ANA, 'GET', '/SuggestionBox/Search?kind=Movie&query=%20')).status, 400);
        equal((await call(ANA, 'GET', '/SuggestionBox/Search?kind=Movie&query=x&language=../..')).status, 400);
    });

    await test('the daily limit is per user', async () => {
        await saveSettings({ DailyLimit: 2 });
        equal((await suggest(LUIS, { Kind: 'Movie', Text: 'second' })).status, 204);
        const refused = await suggest(LUIS, { Kind: 'Movie', Text: 'third' });
        equal([refused.status, refused.json.Code], [429, 'limit']);
        await saveSettings({ DailyLimit: 0 });
    });

    await test('a failed e-mail does not lose the suggestion, and it can be sent again', async () => {
        mail.reject = true;
        mail.messages.length = 0;
        equal((await suggest(LUIS, { Kind: 'Movie', Text: 'Mail is down' })).status, 204);
        const failed = await until(async () => (await list()).find(s => s.Title === 'Mail is down' && s.Notice === 'Failed'), 'failure');
        ok(failed.NoticeError.includes('mailbox on fire'), failed.NoticeError);
        mail.reject = false;
        await must(ADMIN, 'POST', `/SuggestionBox/Suggestions/${failed.Id}/Notify`);
        equal((await list()).find(s => s.Id === failed.Id).Notice, 'Sent');
        equal(mail.messages.length, 1);
    });

    await test('status changes and deletions', async () => {
        const item = (await list()).find(s => s.Title === 'second');
        await must(ADMIN, 'POST', `/SuggestionBox/Suggestions/${item.Id}/Status`, { Status: 'Rejected' });
        equal((await list()).find(s => s.Id === item.Id).Status, 'Rejected');
        await must(ADMIN, 'DELETE', `/SuggestionBox/Suggestions/${item.Id}`);
        ok(!(await list()).some(s => s.Id === item.Id), 'still there');
        equal((await call(ADMIN, 'DELETE', `/SuggestionBox/Suggestions/${item.Id}`)).status, 404);
    });
}

async function testBrowser(browser, mail) {
    let pictures = 0;
    const COMBINATIONS = [
        { name: 'mobile-es', device: devices['Pixel 7'], locale: 'es-ES' },
        { name: 'desktop-en', viewport: { width: 1280, height: 800 }, locale: 'en-US' },
        { name: 'desktop-legacy-es', viewport: { width: 1280, height: 800 }, locale: 'es-ES', layout: 'desktop-legacy' },
        { name: 'mobile-fr', device: devices['iPhone SE'], locale: 'fr-FR' }
    ];

    async function open(user, { device = {}, viewport, locale, layout }) {
        const { defaultBrowserType, ...options } = device;
        const context = await browser.newContext({ ...options, ...(viewport && { viewport }), locale });
        context.setDefaultTimeout(15000);
        const page = await context.newPage();
        page.problems = [];
        page.on('pageerror', error => page.problems.push(error.stack));
        if (layout) await page.addInitScript(value => localStorage.setItem('layout', value), layout);
        await page.goto(`${ROOT}${base}/web/`);
        await page.waitForSelector('#txtManualName, .btnManual', { timeout: 60000 });
        if (!await page.locator('#txtManualName').isVisible()) await page.locator('.btnManual').click();
        await page.fill('#txtManualName', user.name);
        await page.fill('#txtManualPassword', user.password);
        await page.locator('.manualLoginForm button[type=submit]').click();
        // The sign-in page also has "home" in its address, as the place to go next.
        await page.waitForURL(url => url.hash.startsWith('#/home'));
        await page.locator('.homePage, #indexPage').first().waitFor({ state: 'attached' });
        await page.waitForLoadState('networkidle');
        return page;
    }

    /** What is still open belongs to a failed test: keep a picture of it. */
    async function closeAll() {
        for (const context of browser.contexts()) {
            for (const page of context.pages()) {
                console.log(`        failed-${++pictures}.png  ${page.problems.join('\n        ')}`);
                await page.screenshot({ path: path.join(OUT, `failed-${pictures}.png`) }).catch(() => {});
            }
            await context.close();
        }
    }

    const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
    const fits = async (page, what) => ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), what + ' is wider than the screen');

    console.log('\nBrowser');
    // Independent of each other: at the same time.
    await Promise.all(COMBINATIONS.map((combination, index) => {
        const id = index + 1;
        return test(`suggest from the search page (${combination.name})`, async () => {
            const es = combination.locale.startsWith('es');
            const text = es
                ? { link: '¿No encuentras lo que buscas? Haz tu sugerencia aquí', send: 'Enviar sugerencia', series: 'Series', music: 'Música', movies: 'Películas', artists: 'Artistas', thanks: 'Gracias', again: 'Sugerir otra cosa', dup: 'ya se ha sugerido', asIs: 'tal cual', none: 'No hay resultados' }
                : { link: 'Can\'t find what you\'re looking for? Make a suggestion here', send: 'Send suggestion', series: 'Series', music: 'Music', movies: 'Movies', artists: 'Artists', thanks: 'Thank you', again: 'Suggest something else', dup: 'already been suggested', asIs: 'as it is', none: 'Nothing found' };
            const page = await open(VISITORS[index], combination);
            const link = page.locator('#suggestionBoxLink');

            await page.goto(`${ROOT}${base}/web/#/search`);
            await page.waitForSelector('#searchTextInput');
            await page.waitForTimeout(500);
            equal(await link.count(), 0, 'links without a search');
            await page.fill('#searchTextInput', 'dun');
            await page.locator('#searchTextInput').pressSequentially('e', { delay: 50 });
            await page.waitForSelector('#searchPage .noItemsMessage');
            await link.waitFor();
            equal(await link.innerText(), text.link);
            const [message, box] = [await page.locator('#searchPage .noItemsMessage').boundingBox(), await link.boundingBox()];
            ok(box.y >= message.y + message.height - 1, 'the link is not under the results');
            await fits(page, 'search page');
            await shot(page, combination.name + '-1-search');

            await page.fill('#searchTextInput', 'zyzzyva');
            const found = page.locator('#searchPage .searchResults');
            await found.locator('.card').first().waitFor();
            const [results, below] = [await found.boundingBox(), await link.boundingBox()];
            ok(below.y >= results.y + results.height - 1, 'the link is not under the results');
            await shot(page, combination.name + '-1-found');

            // React repaints the page: the link must stay, once and at the end.
            for (const query of ['dune x', '', 'dune']) {
                await page.fill('#searchTextInput', query);
                await page.waitForTimeout(900);
                equal(await link.count(), query ? 1 : 0, `links after searching "${query}"`);
            }
            ok(await page.evaluate(() => document.querySelector('#searchPage').lastElementChild.id === 'suggestionBoxLink'), 'not the last element');

            await link.locator('button').click();
            const dialog = page.locator('dialog.sbx');
            await dialog.waitFor();
            equal(await dialog.getByRole('tab').allInnerTexts(), [text.movies, text.series, text.artists, text.music]);
            const hits = dialog.locator('.sbx-results li');
            await until(async () => await hits.count() === 20, 'results');
            ok((await hits.nth(1).innerText()).includes('<img src=x'), 'HTML shown as text');
            equal(await page.evaluate(() => window.hacked), undefined, 'injected code');
            const send = dialog.getByRole('button', { name: text.send });
            ok(await send.isDisabled(), 'can send without choosing');
            await hits.nth(3 + id).click();
            await shot(page, combination.name + '-2-dialog');
            equal(await dialog.evaluate(d => d.scrollTop + d.scrollLeft), 0, 'the dialog itself scrolled');
            ok(await dialog.getByRole('heading').isVisible(), 'heading');
            const size = await dialog.boundingBox();
            const view = page.viewportSize();
            ok(size.x >= 0 && size.y >= 0 && size.x + size.width <= view.width && size.y + size.height <= view.height, 'dialog out of the screen');
            const sendBox = await send.boundingBox();
            ok(sendBox.y + sendBox.height <= size.y + size.height, 'button out of the dialog');
            await send.click();
            await dialog.getByText(text.thanks).waitFor();
            await shot(page, combination.name + '-3-sent');
            await until(async () => (await list()).some(s => s.Title === `Dune, part ${1 + id}`), 'saved');

            // Again, now one that was already suggested, and plain text.
            await dialog.getByRole('button', { name: text.again }).click();
            await dialog.getByRole('tab', { name: text.series }).click();
            await dialog.locator('form input').first().fill('dune');
            await page.keyboard.press('Enter');
            await hits.first().click();
            await send.click();
            await dialog.getByText(text.dup).waitFor();
            await dialog.getByRole('tab', { name: text.music }).click();
            await dialog.locator('form input').first().fill('nothing');
            await dialog.locator('form input').nth(1).fill('Artist ' + id);
            await page.keyboard.press('Enter');
            await dialog.getByText(text.none).waitFor();
            await shot(page, combination.name + '-4-text');
            await dialog.getByRole('button', { name: text.asIs }).click();
            await dialog.getByText(text.thanks).waitFor();
            ok((await list()).some(s => s.Title === 'nothing' && s.Artist === 'Artist ' + id && !s.Link), 'text not saved');

            await page.keyboard.press('Escape');
            await until(async () => await dialog.count() === 0, 'dialog closed');
            await page.goto(`${ROOT}${base}/web/#/home`);
            await until(async () => await link.count() === 0, 'link gone on other pages');
            equal(page.problems.filter(p => /suggestion|sbx/i.test(p)), [], 'script errors');
            await page.context().close();
        });
    }));
    await closeAll();

    for (const combination of COMBINATIONS.slice(0, 2)) {
        await test(`administration page (${combination.name})`, async () => {
            const es = combination.locale.startsWith('es');
            const page = await open(ADMIN, combination);
            await page.goto(`${ROOT}${base}/web/#/configurationpage?name=SuggestionBox`);
            const items = page.locator('.sba-item');
            await items.first().waitFor();
            ok(await page.getByRole('heading', { name: es ? 'Sugerencias' : 'Suggestions' }).isVisible(), 'heading');
            ok(!/undefined|admin\./.test(await page.locator('#SuggestionBoxPage').innerText()), 'missing texts');
            await fits(page, 'administration page');
            await shot(page, combination.name + '-5-admin');

            const before = await items.count();
            await items.first().locator('select').selectOption('Done');
            await until(async () => await items.count() === before - 1, 'leaves the pending list');
            await page.selectOption('#sbaFilter', 'Done');
            await until(async () => await items.count() >= 1, 'done list');

            mail.messages.length = 0;
            equal(await page.inputValue('#sbaNewPassword'), '', 'password field');
            await page.locator('#sbaTest').click();
            await page.getByText(es ? 'Correo de prueba enviado' : 'Test e-mail sent').waitFor();
            equal(mail.messages.length, 1, 'test e-mails');
            await page.fill('#sbaSmtpHost', '');
            await page.locator('#sbaTest').click();
            await page.getByText(es ? 'Escribe el servidor de correo.' : 'Enter the mail server.').waitFor();
            await page.screenshot({ path: path.join(OUT, combination.name + '-6-settings.png'), fullPage: true });
            equal(page.problems.filter(p => /suggestion|sba/i.test(p)), [], 'script errors');
            await page.context().close();
        });
    }

    await closeAll();
    return { open };
}

async function testRestart(ui) {
    console.log('\nAfter a restart, with a base URL');
    const before = await list();
    const network = await must(ADMIN, 'GET', '/System/Configuration/network');
    await must(ADMIN, 'POST', '/System/Configuration/network', { ...network, BaseUrl: '/media' });
    server('stop');
    base = '/media';
    await start();

    await test('suggestions and settings are still there', async () => {
        equal(await list(), before);
        const { Settings: settings } = await must(ADMIN, 'GET', '/SuggestionBox/Settings');
        equal([settings.HasPassword, settings.MailTo], [true, 'jefa@example.com, otra@example.com']);
    });
    await test('the link works under the base URL', async () => {
        ok((await raw('/media/web/')).body.includes('SuggestionBox/client.js'), 'no script');
        const page = await ui.open(LUIS, { viewport: { width: 1280, height: 800 }, locale: 'en-US' });
        await page.goto(`${ROOT}/media/web/#/search?query=dune`);
        await page.locator('#suggestionBoxLink button').click();
        await page.locator('.sbx-results li').first().waitFor();
        await page.context().close();
    });
}

async function testLive() {
    console.log('\nReal providers');
    await useRealProviders(true);
    const real = async (kind, query, extra) => (await find(ANA, kind, query, extra)).filter(h => h.Source !== 'Fake');
    const expect = (kind, query, title, extra) => test(`${kind}: ${query}${extra ? ' ' + extra : ''}`, async () => {
        // MusicBrainz turns requests away when it is busy.
        const hits = await until(async () => {
            const some = await real(kind, query, extra);
            return some.length ? some : new Promise(resolve => setTimeout(resolve, 4000));
        }, 'results', 40);
        console.log('        ' + hits.slice(0, 3).map(h => `${h.Title} / ${h.Artist || ''} / ${h.Year || ''} (${h.Source})`).join('; '));
        const hit = hits.find(h => h.Title.toLowerCase().includes(title));
        ok(hit, `no "${title}" in ${hits.length} results`);
    });
    await expect('Movie', 'el laberinto del fauno', 'laberinto', '&language=es-ES');
    await expect('Series', 'breaking bad', 'breaking bad');
    await expect('Artist', 'daft punk', 'daft punk');
    await expect('Music', 'random access memories', 'random access memories', '&artist=daft%20punk');
    await expect('Music', 'random access memories', 'random access memories');
}

(async () => {
    const busy = await new Promise(resolve => net.connect(8096, 'localhost').on('connect', () => resolve(true)).on('error', () => resolve(false)));
    ok(!busy, 'Port 8096 is in use');
    const mail = setUp();
    const browser = await chromium.launch();
    try {
        await install();
        await testServer(mail);
        const ui = await testBrowser(browser, mail);
        await testRestart(ui);
        if (process.env.LIVE) await testLive();
    } finally {
        await browser.close();
        server('stop');
    }
    const log = fs.readFileSync(path.join(DATA, 'server.log'), 'utf8');
    await test('the server log never shows the password', () => ok(!log.includes('Secret'), 'found'));
    console.log(failures ? `\n${failures} failed` : '\nAll passed');
    process.exit(failures ? 1 : 0);
})().catch(error => {
    console.error(error);
    process.exit(1);
});
