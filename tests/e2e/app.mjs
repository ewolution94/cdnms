// What Folio's browser-test runner needs to know about CDNMS (folio/e2e/README.md). From development/:
//   node folio/e2e/run.mjs cdnms           [--grep words] [--browser webkit]
// Local only, never in CI. The rules, the rooms and the bots are tested in tests/*.mjs; here is what only
// shows in a browser.
import assert from 'node:assert/strict';

const json = { 'content-type': 'application/json' };
const api = async (base, path, body, token) => {
  const r = await fetch(`${base}/api/rooms${path}`, { method: 'POST', headers: { ...json, ...(token ? { 'x-cdnms-token': token } : {}) }, body: JSON.stringify(body ?? {}) });
  const answer = r.status === 204 ? null : await r.json();
  if (!r.ok) throw new Error(`${path}: ${r.status} ${answer?.error}`);
  return answer;
};

/**
 * A room made on the server. The people sit in this order: team 0's spymaster and operative, team 1's
 * spymaster and operative, more operatives in turn; Anna (the host) takes the seat `anna` names.
 */
const SEATS = [[0, 'spy'], [0, 'op'], [1, 'spy'], [1, 'op'], [0, 'op'], [1, 'op']];
async function table(base, { people = ['Anna'], start = false, settings } = {}) {
  const host = await api(base, '', { name: people[0], avatar: [1, 2, 3, 4, 5] });
  const seats = [host];
  const act = (action, body, seat = host) => api(base, `/${host.code}/${action}`, body, seat.token);
  for (const name of people.slice(1)) seats.push(await api(base, `/${host.code}/join`, { name, avatar: [4, 5, 6, 1, 2] }));
  if (people.length > 3) {
    for (const s of seats) await act('seat', { team: null }, s);
    for (const [i, s] of seats.entries()) await act('seat', { team: SEATS[i][0], role: SEATS[i][1] }, s);
  }
  await act('settings', { lang: 'en', ...settings });
  if (start) await act('start');
  return { code: host.code, seats, act };
}
/** Everyone's own view, kept open: a seat without a page would be played by the bot after 12 s. */
async function sit(base, tb) {
  const views = [];
  await Promise.all(
    tb.seats.map(async (seat, i) => {
      const r = await fetch(`${base}/api/rooms/${tb.code}/events?p=${encodeURIComponent(seat.player)}`);
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let text = '';
      const read = async () => {
        const { done, value } = await reader.read();
        if (done) return false;
        text += value;
        for (let end; (end = text.indexOf('\n\n')) >= 0; text = text.slice(end + 2)) {
          const data = /^event: view\ndata: (.*)$/m.exec(text.slice(0, end));
          if (data) views[i] = JSON.parse(data[1]);
        }
        return true;
      };
      while (!views[i]) await read();
      void (async () => { while (await read()); })().catch(() => {});
    }),
  );
  return views;
}
/** What a page keeps to come back to its seat. */
const seatOf = (seat) => ({ [`cdnms:seat:${seat.code}`]: JSON.stringify({ player: seat.player, token: seat.token, at: Date.now() }) });
const PEOPLE = ['Anna', 'Ben', 'Cem', 'Dora'];
/** A started game with every seat taken; `spy` and `op` are the indexes of the team whose turn it is. */
async function game(t, more = {}) {
  const tb = await table(t.base, { people: PEOPLE, start: true, ...more });
  const views = await sit(t.base, tb);
  const now = () => (views[0].game.turn.team === 0 ? { spy: 0, op: 1, other: 2 } : { spy: 2, op: 3, other: 0 });
  const synced = async (n) => { await t.until(() => views.every((v) => v.version === views[0].version && (n === undefined || v.game.turn?.phase === n)), 'every view'); };
  /** The hidden cards of a kind: 'mine' (the team's in turn), 'b', 'a', 'theirs'. */
  const cards = (kind) => {
    const g = views[now().spy].game;
    const want = kind === 'mine' ? g.turn.team : kind === 'theirs' ? 1 - g.turn.team : kind;
    return g.key.flatMap((k, i) => (k === want && !g.revealed[i] ? [i] : []));
  };
  const clue = async (word = 'Quasar', number = 2) => { await tb.act('clue', { word, number, cards: cards('mine').slice(0, 2) }, tb.seats[now().spy]); await synced('guess'); };
  return { tb, views, now, cards, clue, synced };
}
const kept = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
/** A page of someone with a seat, at its table. */
async function at(t, tb, i = 0, options = {}) {
  const page = await t.page({ storage: seatOf(tb.seats[i]), ...options });
  await page.goto(`${options.base ?? t.base}/${tb.code}`);
  return page;
}
const NAME = { 'cdnms:name': 'Anna' };
const settings = (page) => page.locator('ewo-settings-button button').first();
/** Two taps on the same spot, as a finger does by accident on a phone. */
const tapTwice = async (page, locator) => { const b = await locator.boundingBox(); await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2, { delay: 30 }); };
const CARD = '.board .card';
const middle = async (locator) => { const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
/** Holds a button for `ms`. */
const hold = async (page, locator, ms = 800) => { const { x, y } = await middle(locator); await page.mouse.move(x, y); await page.mouse.down(); await page.waitForTimeout(ms); await page.mouse.up(); };

export default {
  seed: { ...NAME },
  themes: ['light'],
  async setup({ base }) {
    const people = ['Anna', 'Benedikt der Gro', 'Christiane-Marie', 'Wilhelmine Weiß', 'Ben', 'Cem'];
    const [lobby, empty, spy, guess, end, screen] = await Promise.all([
      table(base, { people: [...people, 'Zuschauer Zoe'].slice(0, 6) }),
      table(base),
      table(base, { people, start: true }),
      table(base, { people, start: true }),
      table(base, { people, start: true, settings: { cards: 'mixed' } }),
      table(base, { people, start: true, settings: { cards: 'pictures' } }),
    ]);
    const all = { lobby, empty, spy, guess, end, screen };
    const views = Object.fromEntries(await Promise.all(Object.entries(all).map(async ([k, tb]) => [k, await sit(base, tb)])));
    // The seat whose turn it is opens the page: the spymaster writing, the operative guessing.
    const team = (k) => views[k][0].game.turn.team;
    this.seed = { ...this.seed, ...seatOf(lobby.seats[0]), ...seatOf(end.seats[0]), ...seatOf(spy.seats[team('spy') * 2]), ...seatOf(guess.seats[team('guess') * 2 + 1]) };
    for (const k of ['guess', 'end', 'screen']) {
      const spyAt = team(k) * 2;
      const g = views[k][spyAt].game;
      const mine = g.key.flatMap((x, i) => (x === g.turn.team ? [i] : []));
      await all[k].act('clue', { word: 'Quasar', number: 3, cards: mine.slice(0, 3) }, all[k].seats[spyAt]);
      const op = all[k].seats[spyAt + 1];
      await all[k].act('mark', { card: mine[0] }, op);
      await all[k].act('reveal', { card: mine[0] }, op);
      await all[k].act('mark', { card: mine[1] }, op);
    }
    await end.act('stop');
    return all;
  },
  align: ['.bar', 'main'],
  pages: [
    { name: 'home', path: '/', ready: '.home h1' },
    { name: 'join', path: (d) => `/${d.empty.code}`, ready: '.join h1', offline: false },
    { name: 'lobby', path: (d) => `/${d.lobby.code}`, ready: '.lobby .player', offline: false },
    { name: 'the spymaster', align: 'the table fills the screen', path: (d) => `/${d.spy.code}`, ready: '.board .k0', offline: false },
    { name: 'the operative', align: 'the table fills the screen', path: (d) => `/${d.guess.code}`, ready: '.board .card.mine', offline: false },
    { name: 'the end', path: (d) => `/${d.end.code}`, ready: '.final .verdict h1', offline: false },
    { name: 'the big screen', align: 'a big screen, read from across the room', path: (d) => `/${d.screen.code}/screen`, ready: '.screen .board .card, .small .code', offline: false },
  ],
  storage: [
    { key: 'cdnms:agent', value: [3, 4, 5, 1, 2], id: () => 'an agent' },
    { key: 'cdnms:custom', value: 'Stammtisch\nKantine\nBeamer', precious: true },
  ],
  sheets: [
    { name: 'settings', opener: settings },
    { name: 'your agent', page: 'lobby', opener: (page) => page.locator('.player.me') },
    { name: 'a player’s sheet', page: 'lobby', opener: (page) => page.locator('.player:not(.me)').first() },
    { name: 'settings in the game', page: 'the operative', opener: settings },
    { name: 'the log', page: 'the operative', phone: true, opener: (page) => page.locator('.logbtn') },
  ],
  // The big screen is made for 1280 × 720 to 1920 × 1080: a projector, or a window shared in a call.
  layoutSkip: ['.screen *'],
  skip: { 'blocked storage': 'a seat lives in the storage, so rooms ask for a name again; own test below' },
  tests: {
    'the big screen on a phone says where it belongs, and leads back': async (t) => {
      const page = await t.page({ viewport: { width: 390, height: 844 } });
      const asked = [];
      page.on('request', (r) => r.url().includes('/events') && asked.push(r.url()));
      await page.goto(`${t.base}/${t.data.screen.code}/screen`);
      await page.locator('.small .code').waitFor();
      assert.equal(await page.locator('.small .code').innerText(), t.data.screen.code);
      assert.equal(await page.locator('.screen').count(), 0);
      assert.deepEqual(asked, [], 'no live connection for a page that only points elsewhere');
      // On a bigger window it's the big screen again, and the other way round.
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.locator('.screen .board .card').first().waitFor();
      await page.setViewportSize({ width: 844, height: 390 });
      await page.locator('.small .btn').click();
      await page.locator('.join h1, .lobby, .board').first().waitFor();
      assert.equal(new URL(page.url()).pathname, `/${t.data.screen.code}`);
    },
    'the key is only in the spymasters’ views': async (t) => {
      const { tb, views, clue } = await game(t);
      await clue();
      assert.ok(views[0].game.key && views[2].game.key);
      assert.equal(views[1].game.key, null);
      const page = await at(t, tb, 1);
      await page.locator(CARD).first().waitFor();
      const seen = await page.evaluate(async (code) => {
        const view = (q) => new Promise((done) => {
          const es = new EventSource(`/api/rooms/${code}/events${q}`);
          es.addEventListener('view', (e) => (es.close(), done(JSON.parse(e.data))));
        });
        const out = [];
        for (const { id } of (await view('')).players) { const { game } = await view(`?p=${encodeURIComponent(id)}`); out.push([game.key, game.clues[0].intended]); }
        return out;
      }, tb.code);
      for (const s of seen) assert.deepEqual(s, [null, null]);
    },
    'a round: the clue with its cards, the pointer, the hold, the end of the turn': async (t) => {
      const { tb, views, now, cards } = await game(t);
      const who = now();
      const [spy, op] = [await at(t, tb, who.spy), await at(t, tb, who.op)];
      const mine = cards('mine');
      for (const i of mine.slice(0, 2)) await spy.locator(CARD).nth(i).click();
      assert.equal(await spy.locator('.num.stencil').last().textContent(), '2');
      await spy.locator('.input.clue').fill('Quasar');
      await spy.locator('.send').click();
      await t.until(() => views[who.op].game.turn.phase === 'guess', 'the clue', 8000);
      assert.deepEqual(views[who.spy].game.clues[0].intended?.slice().sort(), mine.slice(0, 2).sort());
      await op.locator(CARD).nth(mine[0]).click();
      await op.locator('.hold:not([disabled])').waitFor();
      await hold(op, op.locator('.hold'), 250);
      await op.waitForTimeout(700);
      assert.equal(views[0].game.revealed[mine[0]], null, 'a short hold turned the card');
      await hold(op, op.locator('.hold'));
      await t.until(() => views[0].game.revealed[mine[0]], 'the card turned over');
      await op.getByRole('button', { name: /End/ }).last().click();
      await t.until(() => views[0].game.turn.n === 2, 'the next turn');
    },
    'a held key lets go when the window does': async (t) => {
      const { tb, views, now, cards, clue } = await game(t);
      await clue();
      const op = await at(t, tb, now().op);
      const [c] = cards('mine');
      await op.locator(CARD).nth(c).click();
      await op.locator('.hold:not([disabled])').waitFor();
      await op.waitForTimeout(300);
      await op.locator('.hold').focus();
      await op.keyboard.down('Space');
      await op.waitForTimeout(150);
      await op.evaluate(() => document.activeElement.blur()); // another window in front: no keyup comes
      await op.waitForTimeout(900);
      assert.equal(views[0].game.revealed[c], null, 'the card turned over');
      await op.keyboard.up('Space');
      await op.locator('.hold').focus();
      await op.keyboard.down('Space');
      await t.until(() => views[0].game.revealed[c], 'a full hold on the keyboard');
      await op.keyboard.up('Space');
    },
    'a card someone else turned over while you pointed at it lets your pointer go': async (t) => {
      const { tb, views, now, cards, clue } = await game(t, { people: [...PEOPLE, 'Emil', 'Frida'] });
      await clue();
      const { op } = now();
      const second = tb.seats[op === 1 ? 4 : 5];
      const page = await at(t, tb, op);
      const [c] = cards('mine');
      await page.locator(CARD).first().waitFor();
      // The pointer's answer takes its time; meanwhile the other operative turns the card over.
      await page.route('**/mark', async (route) => { await new Promise((r) => setTimeout(r, 900)); await route.continue().catch(() => {}); });
      t.quiet(/409|400/);
      await page.locator(CARD).nth(c).click();
      await tb.act('mark', { card: c }, second);
      await tb.act('reveal', { card: c }, second);
      await t.until(() => views[0].game.revealed[c], 'the card turned over');
      await page.locator('.hold').waitFor({ state: 'detached', timeout: 600 });
    },
    'the spymaster’s key: hidden, and a peek with the finger or the keyboard': async (t) => {
      const { tb, now } = await game(t);
      const page = await at(t, tb, now().spy);
      const keyed = page.locator('.board :is(.k0, .k1, .kb, .ka)');
      await keyed.first().waitFor();
      await page.locator('.keyctl ewo-switch').click();
      await t.until(async () => (await keyed.count()) === 0, 'the key hidden');
      const { x, y } = await middle(page.locator('.peek'));
      await page.mouse.move(x, y);
      await page.mouse.down();
      await t.until(async () => (await keyed.count()) > 20, 'the peek');
      await page.mouse.up();
      await t.until(async () => (await keyed.count()) === 0, 'hidden again');
      await page.locator('.peek').focus();
      await page.keyboard.down('Space');
      await t.until(async () => (await keyed.count()) > 20, 'the peek from the keyboard');
      await page.keyboard.up('Space');
      await t.until(async () => (await keyed.count()) === 0, 'hidden again');
    },
    'own words typed right before the start are in the game': async (t) => {
      const tb = await table(t.base, { people: PEOPLE });
      const views = await sit(t.base, tb);
      const page = await at(t, tb);
      await page.locator('.custom summary').click();
      await page.locator('.custom ewo-segmented').getByRole('radio', { name: /only/i }).click();
      await t.until(() => views[0].settings.mix === 'only', 'only own words');
      const own = Array.from({ length: 30 }, (_, i) => `Kantine${String.fromCharCode(97 + (i % 26))}${i < 26 ? 'x' : 'y'}`);
      await page.locator('.custom textarea').fill(own.join('\n'));
      await page.locator('.go .btn.primary').click();
      await page.locator(CARD).first().waitFor();
      assert.ok(views[0].game.cards.every((c) => own.some((w) => w.toLowerCase() === c.text.toLowerCase())), JSON.stringify(views[0].game.cards.slice(0, 4)));
    },
    'the smallest phone holds the whole board and the desk': async (t) => {
      const { tb, now } = await game(t);
      const page = await at(t, tb, now().spy, { viewport: { width: 320, height: 568 } });
      await page.locator(CARD).first().waitFor();
      await page.waitForTimeout(400);
      const out = await page.evaluate(() => [...document.querySelectorAll('.board .card, .dock, .dock *, .top > *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).map((e) => e.className));
      assert.deepEqual(out, []);
    },
    'a long clue is readable in full on a phone': async (t) => {
      const { tb, now, clue } = await game(t, { settings: { clock: 'quick' } });
      await clue('Weltmeisterschaften', 3);
      for (const width of [320, 390, 1280]) {
        const page = await at(t, tb, now().op, { viewport: { width, height: 700 } });
        const word = page.locator('.clue .word');
        await word.waitFor();
        await page.waitForTimeout(600);
        const cut = await word.evaluate((e) => {
          const range = document.createRange();
          range.selectNodeContents(e);
          const [text, bar, end] = [range.getBoundingClientRect(), e.closest('.cluebar').getBoundingClientRect(), document.querySelector('.cluebar .end').getBoundingClientRect()];
          return { wide: e.scrollWidth - e.clientWidth, past: Math.max(0, text.right - end.left), low: Math.max(0, text.bottom - bar.bottom, bar.top - text.top) };
        });
        assert.ok(cut.wide <= 1 && cut.past === 0 && cut.low === 0, `${width}: ${JSON.stringify(cut)}`);
      }
    },
    'the host’s objection is settled once': async (t) => {
      const { tb, views, now, clue } = await game(t);
      await clue();
      await tb.act('object', undefined, tb.seats[now().other]);
      const page = await at(t, tb, 0);
      await page.locator('.rule .btn').first().click();
      await page.locator('.objection').waitFor({ state: 'detached' });
      assert.equal(views[0].game.clues[0].objected, 'rejected');
    },
    'the end, and again with the next spymasters': async (t) => {
      const { tb, views, now, cards, clue } = await game(t);
      await clue();
      const page = await at(t, tb, 0);
      await page.locator(CARD).first().waitFor();
      const [a] = cards('a');
      await tb.act('mark', { card: a }, tb.seats[now().op]);
      await tb.act('reveal', { card: a }, tb.seats[now().op]);
      await page.locator('.final h1').waitFor();
      await page.locator('.final .btn.primary').click();
      await page.locator('.stage .board').waitFor();
      assert.equal(views[0].game.n, 2);
    },
    'a slow server doesn’t cost you your seat': async (t) => {
      const { tb } = await game(t);
      const page = await t.page({ storage: seatOf(tb.seats[0]) });
      let times = 0;
      await page.route('**/join', (route) => (++times <= 2 ? route.fulfill({ status: 502, contentType: 'text/html', body: 'Bad gateway' }) : route.continue()));
      t.quiet(/502/);
      await page.goto(`${t.base}/${tb.code}`);
      await page.locator(CARD).first().waitFor({ timeout: 12_000 });
    },
    'Back while a table opens stays on the page before': async (t) => {
      const { tb } = await game(t);
      const page = await t.page({ storage: seatOf(tb.seats[0]) });
      await page.goto(t.base);
      await page.locator('.home h1').waitFor();
      await page.route('**/join', async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue().catch(() => {}); });
      await page.locator('.input.code').fill(tb.code);
      await page.locator('.join .btn').click();
      await page.waitForTimeout(300);
      await page.goBack();
      await page.locator('.home h1').waitFor();
      await page.waitForTimeout(2600);
      assert.equal(new URL(page.url()).pathname, '/');
      assert.ok(await page.locator('.home h1').isVisible());
    },
    'Back, Forward and a reload at a table': async (t) => {
      const { tb } = await game(t);
      const page = await t.page({ storage: seatOf(tb.seats[0]) });
      await page.goto(t.base);
      await page.locator('.input.code').fill(tb.code);
      await page.locator('.join .btn').click();
      await page.locator(CARD).first().waitFor();
      await page.goBack();
      await page.locator('.home h1').waitFor();
      await page.goForward();
      await page.locator(CARD).first().waitFor();
      await page.reload();
      await page.locator(CARD).first().waitFor();
    },
    'the connection drops and comes back': async (t) => {
      const { tb } = await game(t);
      const gate = await t.gate();
      t.quiet(/^console: Failed to load resource/); // the cut stream itself
      const page = await at(t, tb, 0, { base: gate.base });
      await page.locator(CARD).first().waitFor();
      const card = await page.locator(CARD).first().getAttribute('aria-label');
      gate.cut();
      await page.locator('ewo-connection[state=reconnecting]').waitFor({ state: 'attached', timeout: 8000 });
      gate.restore();
      await page.locator('ewo-connection[state=online]').waitFor({ state: 'attached', timeout: 20_000 });
      assert.equal(await page.locator(CARD).first().getAttribute('aria-label'), card);
    },
    'a table with the storage blocked': async (t) => {
      const page = await t.page({ prefs: false });
      await page.addInitScript(() => {
        for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { get: () => { throw new DOMException('e2e', 'SecurityError'); } });
      });
      await page.goto(t.base);
      await page.locator('input[autocomplete=nickname]').fill('Anna');
      await page.locator('.home .btn.primary').click();
      await page.locator('.lobby').waitFor();
      await page.locator('.lobby .player').first().waitFor();
    },
    'the host leaves, the game goes on; the next host ends it': async (t) => {
      const { tb } = await game(t);
      const [anna, ben] = [await at(t, tb, 0, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), await at(t, tb, 1)];
      await ben.locator(CARD).first().waitFor();
      await anna.locator(CARD).first().waitFor();
      await settings(anna).click();
      // "Yes, end it" comes up where "End the game" was: a double tap only asks.
      await anna.waitForTimeout(600);
      await tapTwice(anna, anna.locator('ewo-sheet[open] .game .pair button').first());
      await anna.waitForTimeout(700);
      await anna.getByRole('button', { name: 'Keep playing' }).click();
      await anna.locator('ewo-sheet[open]').getByRole('button', { name: /Leave/ }).first().click();
      await anna.waitForTimeout(600);
      await anna.locator('.danger-fill').click();
      await anna.locator('.home h1').waitFor();
      assert.equal(await kept(anna, `cdnms:seat:${tb.code}`), null);
      await settings(ben).click();
      await ben.locator('ewo-sheet[open]').getByRole('button', { name: /End/ }).first().click();
      await ben.waitForTimeout(600);
      await ben.locator('.danger-fill').click();
      await ben.locator('.final').waitFor();
    },
    'a room that is gone says so': async (t) => {
      const page = await t.page({ storage: seatOf({ code: 'BCDF', player: 'x', token: 'y' }) });
      t.quiet(/404/);
      await page.goto(`${t.base}/BCDF`);
      await page.locator('.gone .btn').click();
      await page.locator('.home h1').waitFor();
    },
  },
};
