// The chat loop end to end: real handler, real Gemini SDK, fake network.
// Asserting on the request bodies pins what the model is actually sent, which
// is what the bill is made of.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.GOOGLE_AI_API_KEY = 'test-key';
const { handleMiliChat, registerToolHandlers, configureLimits, MAX_RESULT_SIZE } =
  await import('../../dist/server.mjs');

const CHART = {
  id: 'shot-diet',
  kind: 'bar',
  title: 'Shot diet',
  subtitle: 'Share of attempts',
  categories: ['Rim', 'Three'],
  series: [{ name: 'Knicks', color: '#E5B94A', values: [31.5, 42.25] }],
};

const realFetch = globalThis.fetch;
const realError = console.error;
let requests = [];
let replies = [];

/** One streamed Gemini reply: a chunk per entry, as server-sent events. */
function sse(...chunks) {
  const body = chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join('');
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

const chunk = (part, usageMetadata) => ({ candidates: [{ content: { role: 'model', parts: [part] } }], usageMetadata });
const callTool = (name, usage) => sse(chunk({ functionCall: { id: '1', name, args: {} } }, usage));

before(() => {
  globalThis.fetch = async (url, init) => {
    assert.match(String(url), /generativelanguage\.googleapis\.com/, 'tests must not reach any other host');
    requests.push(JSON.parse(init.body));
    return replies.shift()();
  };
  console.error = () => {};
  registerToolHandlers({
    get_team_dashboard: async () => ({ summary: 'Knicks attack the rim.', visualizations: [CHART] }),
    get_elo_ratings: async () => ({
      teams: Array.from({ length: 4000 }, (_, i) => ({ rank: i + 1, name: `Team ${i + 1}`, elo: 1500 })),
      visualizations: [CHART],
    }),
  });
});

after(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
});

beforeEach(() => {
  requests = [];
  replies = [];
  configureLimits({});
});

/** Ask one question and collect everything the client and the host see. */
async function ask(userId, { dailyCount = 0, tier = 'pro', stopAfter } = {}) {
  const seen = { events: [], logged: [], usage: [] };
  let finished;
  const settled = new Promise(resolve => { finished = resolve; });
  const response = handleMiliChat({ message: 'How do the Knicks score?' }, {
    userId, tier, dailyCount,
    onQueryComplete: async data => { seen.logged.push(data); },
    onUsage: (usage, outcome) => { seen.usage.push({ ...usage, outcome }); finished(); },
  });
  seen.status = response.status;
  if (response.status !== 200) return seen;

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    for (const frame of decoder.decode(value).split('\n\n').filter(Boolean)) {
      seen.events.push(JSON.parse(frame.slice('data: '.length)));
    }
    if (stopAfter && seen.events.some(event => event.type === stopAfter)) {
      await reader.cancel();
      await settled;
      break;
    }
  }
  return seen;
}

const toolResponseSentToModel = () =>
  requests[1].contents.at(-1).parts[0].functionResponse.response;

test('the client gets the full chart; the model gets only its numbers', async () => {
  replies = [() => callTool('get_team_dashboard'), () => sse(chunk({ text: 'They live at the rim.' }))];
  const { events } = await ask('chart-user');

  const drawn = events.find(event => event.type === 'visualization');
  assert.deepEqual(drawn.visualizations, [CHART]);

  const sent = toolResponseSentToModel();
  assert.equal(sent.summary, 'Knicks attack the rim.');
  assert.deepEqual(sent.charts, [
    { title: 'Shot diet', axes: ['Rim', 'Three'], series: [{ name: 'Knicks', values: [31.5, 42.25] }] },
  ]);
  assert.ok(!JSON.stringify(requests[1].contents).includes('#E5B94A'), 'no styling in the model context');
});

test('a chart survives a result that is over the size cap', async () => {
  replies = [() => callTool('get_elo_ratings'), () => sse(chunk({ text: 'Here are the ratings.' }))];
  const { events } = await ask('big-result-user');

  assert.ok(events.some(event => event.type === 'visualization'), 'chart must still reach the client');
  const sent = toolResponseSentToModel();
  assert.equal(sent._truncated, true);
  assert.match(sent._note, /teams/);
  assert.ok(sent.teams.length > 100 && sent.teams[0].rank === 1);
  const { charts, ...data } = sent;
  assert.ok(JSON.stringify(data).length <= MAX_RESULT_SIZE);
  assert.equal(charts.length, 1);
});

test('tokens are summed over every call in the loop, without double-counting chunks', async () => {
  replies = [
    () => callTool('get_team_dashboard', { promptTokenCount: 18000, candidatesTokenCount: 20, thoughtsTokenCount: 100 }),
    () => sse(
      chunk({ text: 'They live ' }, { promptTokenCount: 19000, cachedContentTokenCount: 16000, candidatesTokenCount: 5 }),
      chunk({ text: 'at the rim.' }, { promptTokenCount: 19000, cachedContentTokenCount: 16000, candidatesTokenCount: 40, thoughtsTokenCount: 60 }),
    ),
  ];
  const { logged, usage } = await ask('usage-user');

  assert.equal(usage.length, 1);
  const { outcome, model, ...counts } = usage[0];
  assert.equal(outcome, 'complete');
  assert.ok(model);
  assert.deepEqual(counts, { calls: 2, inputTokens: 37000, cachedTokens: 16000, outputTokens: 220 });
  assert.deepEqual(logged[0].usage, { model, ...counts });
});

test('closing the stream stops the loop, and the question still counts', async () => {
  replies = [() => callTool('get_team_dashboard', { promptTokenCount: 18000 })];
  const { logged, usage } = await ask('cancel-user', { stopAfter: 'tool_call' });

  assert.equal(requests.length, 1, 'no further Gemini calls after the user leaves');
  assert.equal(usage[0].outcome, 'cancelled');
  assert.equal(usage[0].inputTokens, 18000);
  assert.equal(logged.length, 1);
});

test('a failed answer is measured but not charged to the user', async () => {
  configureLimits({ proDailyLimit: 1 });
  replies = [
    () => callTool('get_team_dashboard', { promptTokenCount: 18000 }),
    () => new Response('{"error":{"message":"boom"}}', { status: 400 }),
    () => sse(chunk({ text: 'Second try works.' })),
  ];
  const failed = await ask('error-user');
  assert.ok(failed.events.some(event => event.type === 'error'));
  assert.equal(failed.usage[0].outcome, 'error');
  assert.equal(failed.usage[0].inputTokens, 18000);
  assert.equal(failed.logged.length, 0);

  assert.equal((await ask('error-user')).status, 200, 'the failure must not use up the daily limit');
});

test('the Pro cap holds even when the host reports no daily count', async () => {
  configureLimits({ proDailyLimit: 2 });
  replies = Array.from({ length: 3 }, () => () => sse(chunk({ text: 'Answer.' })));

  assert.equal((await ask('capped-user')).status, 200);
  assert.equal((await ask('capped-user')).status, 200);
  assert.equal((await ask('capped-user')).status, 429);
  assert.equal(requests.length, 2, 'a capped question must not reach Gemini');
  assert.equal((await ask('host-counted-user', { dailyCount: 2 })).status, 429);
});
