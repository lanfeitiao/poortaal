import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { build } from 'vite';
import { practiceUsage } from './structured-fixtures.ts';
import { liveFixture } from './structured-live-fixture.ts';

test('Review continues with card ten and then thirteen after two cloud updates', async t => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const words = ['een', 'twee', 'drie', 'vier', 'vijf', 'zes', 'zeven', 'acht', 'negen', 'tien',
    'elf', 'twaalf', 'dertien', 'veertien', 'vijftien', 'zestien', 'zeventien', 'achttien', 'negentien', 'twintig'];
  const history = words.map((word, index) => ({ word, timestamp: 1, wordData: {
    word, type: 'telwoord', meaning_nl: word, meaning_en: 'number',
    examples: [{ nl: `Ik tel tot ${word}.`, en: `I count to ${index + 1}.` }], usage: [],
  } }));
  const rows = history.map(({ word, wordData }) => ({ word, last_seen: 1, reviews: [] as number[], word_data: wordData }));
  const cloudHistory = Promise.withResolvers<{ data: { word: string; timestamp: number; word_data: object }[]; error: null }>();
  const historyRequested = Promise.withResolvers<void>();
  const delayedSave = Promise.withResolvers<void>();
  const wordRead = { eq: () => wordRead, maybeSingle: async () => ({ data: null, error: null }) };
  const signedIn = { data: { user: { id: 'learner' } } };
  let auth = Promise.resolve(signedIn);
  const location = { hash: '#review', href: 'http://localhost/poortaal/#review' };
  const supabase = { createClient: () => ({
    auth: { getUser: () => auth, onAuthStateChange: () => {} },
    from: (table: string) => table === 'user_words' ? {
      select: (columns: string) => columns === '*' ? { eq: async () => ({ data: rows, error: null }) } : wordRead,
      insert: (data: { word: string; word_data: object }) => ({ select: () => ({ maybeSingle: async () => {
        if (data.word !== 'twaalf') return { data, error: null };
        await delayedSave.promise;
        return { data: { ...data, word_data: { ...data.word_data, meaning_en: 'twelve' } }, error: null };
      } }) }),
    } : { select: () => ({ eq: () => { historyRequested.resolve(); return cloudHistory.promise; } }) },
  }) };
  const storage = new Map([
    ['poortaal_history', JSON.stringify(history)],
    ['poortaal_word_stats', JSON.stringify(Object.fromEntries(rows.map(({ word, last_seen, reviews }) =>
      [word, { lookups: 1, practices: 0, level: 0, lastSeen: last_seen, reviews }])))],
  ]);
  t.mock.method(globalThis, 'fetch', async () => Response.json([]));
  const result = await build({ configFile: false, logLevel: 'silent', build: { write: false } });
  const output = Array.isArray(result) ? result[0].output : 'output' in result ? result.output : [];
  const code = output.find(chunk => chunk.type === 'chunk');
  assert.ok(code && 'code' in code);
  const appModule = `data:text/javascript;base64,${Buffer.from(code.code).toString('base64')}`;
  const scrollTo = t.mock.fn();

  async function bootReview() {
    const { document, window: dom } = parseHTML(html);
    const events = Object.assign(new EventTarget(), { location, supabase, scrollTo });
    for (const [key, value] of Object.entries({ document, window: events, MutationObserver: dom.MutationObserver,
      CSS: { escape: (value: string) => value },
      localStorage: { getItem: (k: string) => storage.get(k) ?? null,
        setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) } })) {
      Object.defineProperty(globalThis, key, { value, configurable: true });
    }
    await import(`${appModule}#${crypto.randomUUID()}`);
    document.dispatchEvent(new dom.Event('DOMContentLoaded'));
    return { document, events };
  }

  let { document, events } = await bootReview();
  await historyRequested.promise;

  const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click();
  const assertCard = (card: number) => {
    assert.equal(document.getElementById('reviewHomeSection')!.style.display, 'none');
    assert.equal(document.getElementById('reviewSessionSection')!.style.display, '');
    assert.equal(document.querySelector('.review-progress-text')?.textContent, `${card} / 20`);
    assert.equal(document.querySelector('.review-card-cue')?.textContent, `I count to ${card}.`);
  };
  const gradeCards = (first: number, last: number) => {
    for (let card = first; card <= last; card++) {
      assertCard(card);
      click('#reviewFrontCard');
      click('#reviewBtnKnow');
    }
  };
  click('[data-action="start-review"]');
  scrollTo.mock.resetCalls();
  gradeCards(1, 9);
  assertCard(10);
  assert.equal(scrollTo.mock.callCount(), 9);
  assert.deepEqual(scrollTo.mock.calls.at(-1)?.arguments, [0, 0]);
  // Let the writes finish before releasing a download that predates those grades.
  await new Promise(setImmediate);
  cloudHistory.resolve({ data: history.map(({ word, timestamp, wordData }) => ({ word, timestamp, word_data: wordData })), error: null });
  await new Promise(setImmediate);
  assert.ok(!document.getElementById('syncIndicator')!.classList.contains('syncing'));
  assertCard(10);

  gradeCards(10, 12);
  assertCard(13);
  delayedSave.resolve();
  await new Promise(setImmediate);
  assert.equal(JSON.parse(storage.get('poortaal_word_cache_v4')!).twaalf.meaning_en, 'twelve');
  assertCard(13);
  const stats = JSON.parse(storage.get('poortaal_word_stats')!);
  assert.ok(words.slice(0, 12).every(word => stats[word].reviews.length === 1));

  location.hash = '#home'; events.dispatchEvent(new Event('hashchange'));
  location.hash = '#review'; events.dispatchEvent(new Event('hashchange'));
  assertCard(13);

  click('#reviewFrontCard');
  for (const row of rows) {
    row.reviews = stats[row.word].reviews;
    row.last_seen = stats[row.word].lastSeen;
  }
  const pendingAuth = Promise.withResolvers<typeof signedIn>();
  auth = pendingAuth.promise;
  ({ document, events } = await bootReview());
  assert.ok(!document.querySelector('[data-action="start-review"]'), 'Review waits for the checkpoint owner');
  pendingAuth.resolve(signedIn);
  await new Promise(setImmediate);
  assertCard(13);
  assert.ok(document.getElementById('reviewCardAnswer')!.classList.contains('revealed'));
  assert.equal(document.querySelector('#reviewCardAnswer .answer-nl')?.textContent, 'Ik tel tot dertien.');
  gradeCards(13, 20);
  assert.ok(document.querySelector('.review-summary-stat')?.textContent?.includes('20 wist je'));
  const checkpointKey = 'poortaal_review_session:learner';
  assert.ok(!storage.has(checkpointKey));
  await new Promise(setImmediate);

  // A previous version saved completed rounds under the same checkpoint key.
  storage.set(checkpointKey, JSON.stringify({ words, index: words.length, know: 20, again: 0, revealed: false }));
  ({ document, events } = await bootReview());
  await new Promise(setImmediate);
  assert.ok(!storage.has(checkpointKey));
  assert.ok(!document.querySelector('.review-summary'));
  assert.equal(document.getElementById('reviewHomeSection')!.style.display, '');
});

test('Review shows the completed batch and keeps the remaining count in sync with the badge', async t => {
  const f = await liveFixture(t);
  let now = new Date(2026, 9, 20, 12).getTime();
  t.mock.method(Date, 'now', () => now);
  const dueTimes = [...Array(24).fill(0), ...Array(7).fill(now + 60_000), now + 120_000];
  const expressions = dueTimes.map((dueAt, index) => {
    const dutch = `Ik heb ${index + 1} boeken.`;
    return {
      id: `sentence-${index}`, level: 0, dueAt,
      card: { kind: 'useful', dutch, quote: dutch, english: `I have ${index + 1} books.`, explanation: 'Counting books.' },
    };
  });
  f.storage.set('poortaal_daily_chat_review:guest', JSON.stringify(expressions));
  (f.events.location as { hash: string }).hash = '#review';
  f.events.dispatchEvent(new Event('hashchange'));
  await f.wait(() => Boolean(f.document.querySelector('[data-action="start-review"]')));
  const text = (selector: string) => f.document.querySelector(selector)?.textContent;
  f.click('[data-action="start-review"]');
  assert.equal(text('.review-progress-text'), '1 / 25');
  now += 60_000;
  for (let index = 0; index < 25; index++) {
    f.click('#reviewFrontCard');
    f.click(index < 5 ? '#reviewBtnKnow' : '#reviewBtnAgain');
  }
  assert.equal(text('.review-summary-total'), '25 kaarten beoordeeld');
  assert.deepEqual([...f.document.querySelectorAll('.review-summary-stat')].map(stat => stat.textContent),
    ['🌳 5 wist je', '🥀 20 keer ‘Opnieuw’ gekozen']);
  assert.equal(text('#reviewSummaryRemaining'), 'Vandaag nog 7 kaarten te herhalen');
  assert.equal(text('#navReviewBadge'), '7');

  now += 60_000;
  f.events.dispatchEvent(new Event('poortaal:expression-saved'));
  assert.equal(text('#reviewSummaryRemaining'), 'Vandaag nog 8 kaarten te herhalen');
  assert.equal(text('#navReviewBadge'), '8');
  assert.equal(text('.review-summary-total'), '25 kaarten beoordeeld');
  f.click('[data-action="end-review"]');
  assert.equal(text('.review-count-num'), '8');
  assert.equal(text('#navReviewBadge'), '8');
  f.click('[data-action="start-review"]');
  assert.equal(text('.review-progress-text'), '1 / 8');
});

test('Review shows the current queue on return and keeps an unfinished card in place', async t => {
  const f = await liveFixture(t);
  let now = new Date(2026, 9, 20, 12).getTime();
  t.mock.method(Date, 'now', () => now);
  const expressions = [1, 2, 3].map(index => ({
    id: `later-${index}`, level: 0, dueAt: now + index * 60_000,
    card: { kind: 'useful', dutch: `Ik heb ${index} boeken.`, quote: `Ik heb ${index} boeken.`,
      english: `I have ${index} books.`, explanation: 'Counting books.' },
  }));
  f.storage.set('poortaal_daily_chat_review:guest', JSON.stringify(expressions));
  const setRoute = (hash: string) => {
    (f.events.location as { hash: string }).hash = hash;
    f.events.dispatchEvent(new Event('hashchange'));
  };
  const setVisibility = (visibilityState: DocumentVisibilityState) => {
    Object.defineProperty(f.document, 'visibilityState', { value: visibilityState, configurable: true });
    f.document.dispatchEvent(new f.document.defaultView!.Event('visibilitychange'));
  };
  const text = (selector: string) => f.document.querySelector(selector)?.textContent;

  setRoute('#review');
  await f.wait(() => text('.review-count-num') === '1');
  f.click('[data-action="start-review"]');
  f.click('#reviewFrontCard');
  const card = f.document.getElementById('reviewFrontCard');
  setVisibility('hidden');
  setVisibility('visible');
  f.click('#nav-review');
  assert.equal(f.document.getElementById('reviewFrontCard'), card);
  assert.ok(f.document.querySelector('#reviewCardAnswer.revealed'));
  f.click('#reviewBtnKnow');

  const returns = [
    () => { setVisibility('hidden'); setVisibility('visible'); },
    () => f.click('#nav-review'),
    () => f.events.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })),
  ];
  for (const [index, reopen] of returns.entries()) {
    assert.ok(f.document.querySelector('.review-summary'));
    now += 60_000;
    reopen();
    assert.ok(!f.document.querySelector('.review-summary'));
    assert.equal(text('.review-count-num'), '1');
    assert.equal(text('#navReviewBadge'), '1');
    f.click('[data-action="start-review"]');
    assert.equal(text('.review-card-cue'), expressions[index].card.english);
    f.click('#reviewFrontCard');
    f.click('#reviewBtnKnow');
  }

  setRoute('#home');
  setRoute('#review');
  assert.ok(!f.document.querySelector('.review-summary'));
  assert.equal(text('.review-empty-title'), 'Alles fris voor vandaag');
  assert.ok(f.document.getElementById('navReviewBadge')?.hidden);
});

test('Review plays the complete example sentence and keeps the current card', async t => {
  const f = await liveFixture(t);
  const speech: Record<string, string>[] = [];
  let played = false;
  t.mock.method(globalThis, 'fetch', async url => {
    const { pathname, searchParams } = new URL(String(url));
    speech.push({ path: pathname, ...Object.fromEntries(searchParams) });
    return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } });
  });
  Object.defineProperty(globalThis, 'Audio', { configurable: true, value: class {
    onended?: () => void;
    async play() { played = true; this.onended?.(); }
  } });
  t.after(() => Reflect.deleteProperty(globalThis, 'Audio'));
  f.storage.set('poortaal_word_stats', JSON.stringify({ afspraak: { level: 1, lastSeen: 1, reviews: [1] } }));
  (f.events.location as { hash: string }).hash = '#review';
  f.events.dispatchEvent(new Event('hashchange'));
  await f.wait(() => Boolean(f.document.querySelector('[data-action="start-review"]')));
  f.click('[data-action="start-review"]');
  assert.equal(f.document.querySelector('.review-card-task')?.textContent, 'Say the sentence in Dutch.');
  assert.equal(f.document.querySelector('.review-card-cue')?.textContent, practiceUsage.example_en);
  const answer = f.document.getElementById('reviewCardAnswer')!;
  assert.ok(!answer.classList.contains('revealed'));
  f.click('#reviewFrontCard');
  assert.equal(answer.querySelectorAll('.review-example').length, 1);
  assert.equal(answer.querySelector('.review-example span')?.textContent, practiceUsage.example_nl);
  assert.ok(!answer.textContent?.includes('One possible answer'));

  const card = f.document.getElementById('reviewFrontCard')!;
  let captured = false;
  card.setPointerCapture = () => { captured = true; };
  const speaker = answer.querySelector<HTMLButtonElement>('.review-example button')!;
  speaker.dispatchEvent(new f.document.defaultView!.Event('pointerdown', { bubbles: true }));
  assert.equal(captured, false);
  Object.defineProperty(f.document, 'activeElement', { value: speaker });
  for (const key of ['Enter', ' ']) {
    const activate = Object.assign(new Event('keydown', { cancelable: true }), { key });
    f.events.dispatchEvent(activate);
    assert.equal(activate.defaultPrevented, false);
  }
  speaker.click();
  await f.wait(() => played);
  assert.deepEqual(speech, [{ path: '/tts', q: practiceUsage.example_nl, tl: 'nl' }]);
  assert.ok(answer.classList.contains('revealed'));
  assert.equal(f.document.getElementById('reviewFrontCard'), card);
});
