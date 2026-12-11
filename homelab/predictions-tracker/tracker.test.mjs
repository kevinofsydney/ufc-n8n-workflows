// Predictions Tracker read. Run: node --test homelab/predictions-tracker/tracker.test.mjs
// Runs the workflow's Code files with synthetic n8n context and a model reply modelled on the
// UFC 335 tracker video (December 2026). No live service is called.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const code = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const event = { event_key: 'ufc-335', event_name: 'UFC 335: Oliveira vs Lopes', spreadsheet_id: 'S', spreadsheet_url: 'https://docs.google.com/x' };
const card = [
  { fight_order: 1, fighter_a: 'Rocky Conceição', fighter_b: 'Nilson Roas', bout_id: 'b1' },
  { fight_order: 2, fighter_a: 'Angela Hill', fighter_b: 'Shanelle Dyer', fighter_b_aliases: 'Chanel Dyer', bout_id: 'b2' },
  { fight_order: 3, fighter_a: 'Malcolm Wellmaker', fighter_b: 'John Yannis', bout_id: 'b3' },
  { fight_order: 4, fighter_a: 'Jacqueline Cavalcanti', fighter_b: 'Michelle Montague', bout_id: 'b4' },
  { fight_order: 5, fighter_a: 'Charles Oliveira', fighter_b: 'Diego Lopes', bout_id: 'b5' },
];
const stat = (fighter, count, total, percent = null) => ({ fighter, count, total, percent });
const none = stat('', null, null);
const extraction = {
  fights: [
    { fight_order: 1, fighter_a: 'Rocky Conceição', fighter_b: 'Nilson Roas', odds_favourite: 'Rocky Conceição',
      channels: stat('Rocky Conceição', 68, 78, 87), best_predictors: stat('Rocky Conceição', 7, 8),
      best_favourite_predictors: stat('Rocky Conceição', 6, 6, 100), best_underdog_predictors: stat('Nilson Roas', 2, 8),
      channel_methods: [{ fighter: 'Rocky Conceição', method: 'KO_TKO', count: 16, percent: null }, { fighter: 'Nilson Roas', method: 'KO_TKO', count: 3, percent: null }],
      channel_methods_total: null, best_mov: [{ fighter: 'Rocky Conceição', method: 'KO_TKO', count: 3, percent: null }], best_mov_total: 5, note: 'Most expect a Conceição finish.' },
    // The narrator gives the underdog's share for the best underdog predictors: 3 of 8 for Hill is 5 of 8 for Dyer.
    { fight_order: 2, fighter_a: 'Angela Hill', fighter_b: 'Shanelle Dyer', odds_favourite: 'Shanelle Dyer',
      channels: stat('Shanelle Dyer', 70, 80, 87.5), best_predictors: stat('Shanelle Dyer', 6, 8, 75),
      best_favourite_predictors: stat('Shanelle Dyer', 5, 6, 83), best_underdog_predictors: stat('Angela Hill', 3, 8),
      channel_methods: [{ fighter: 'Shanelle Dyer', method: 'DECISION', count: 49 }, { fighter: 'Angela Hill', method: 'DECISION', count: 4 }, { fighter: 'Shanelle Dyer', method: 'KO_TKO', count: 3 }],
      channel_methods_total: 56, best_mov: [{ fighter: 'Chanel Dyer', method: 'DECISION', count: 5 }], best_mov_total: 6, note: 'Expected to go to the scorecards.' },
    // Wrong fight number from the model: the names win.
    { fight_order: 9, fighter_a: 'Malcolm Wellmaker', fighter_b: 'John Jance', odds_favourite: 'Malcolm Wellmaker',
      channels: stat('Malcolm Wellmaker', 46, 77, 60), best_predictors: stat('Malcolm Wellmaker', 6, 8, 75),
      best_favourite_predictors: stat('Malcolm Wellmaker', 4, 6, 67), best_underdog_predictors: stat('John Yannis', 1, 7),
      channel_methods: [], channel_methods_total: null,
      best_mov: [{ fighter: 'Malcolm Wellmaker', method: 'KO_TKO', count: 3 }, { fighter: 'Malcolm Wellmaker', method: 'DECISION', count: 2 }], best_mov_total: 6, note: '' },
    { fight_order: 4, fighter_a: 'Jacqueline Cavalcanti', fighter_b: 'Michelle Montague', odds_favourite: 'Michelle Montague',
      channels: stat('Michelle Montague', 50, 78, 64), best_predictors: stat('Michelle Montague', 5, 8, 62.5),
      best_favourite_predictors: stat('Michelle Montague', null, null, 100), best_underdog_predictors: none,
      channel_methods: [{ fighter: 'Michelle Montague', method: 'DECISION', count: null, percent: 100 }], channel_methods_total: null,
      best_mov: [{ fighter: 'Jacqueline Cavalcanti', method: 'DECISION', count: 2 }, { fighter: 'Michelle Montague', method: 'DECISION', count: 2 }], best_mov_total: 4, note: '' },
  ],
  best_bets: [{ fighter: 'Rocky Conceição', note: 'money line' }],
};

function context(nodes, input) {
  const $ = (name) => {
    const rows = nodes[name];
    const need = () => {
      if (rows == null) throw new Error('Referenced node is unexecuted: ' + name);
      return rows;
    };
    return { first: () => ({ json: need()[0] }), all: () => need().map((json) => ({ json })) };
  };
  return { $, $input: { all: () => input.map((json) => ({ json })), first: () => ({ json: input[0] }) } };
}
const run = (file, nodes, input = []) => {
  const { $, $input } = context(nodes, input);
  return new Function('$', '$input', code(file))($, $input).map((item) => item.json);
};

const video = (over) => ({ video_id: 'v1', channel_name: 'UFC Predictions Tracker', analysis_profile: 'predictions_tracker', published_at: '2026-12-10T10:00:00Z', ...over });

test('selects the tracker video that was only read as a capper', () => {
  const rows = [video({ analysis_status: 'COMPLETED', analysis_prompt_version: 'ufc-pick-extraction-v9', analysis_attempt_count: 1 }),
    { video_id: 'k1', channel_name: 'Kunath MMA', analysis_profile: 'standard_capper' }];
  const out = run('select-video.js', {}, rows);
  assert.equal(out.length, 1);
  assert.equal(out[0].video_id, 'v1');
  assert.equal(out[0].next_attempt_count, 1);
});

test('skips completed, exhausted and freshly processing tracker reads', () => {
  const now = new Date().toISOString();
  assert.deepEqual(run('select-video.js', {}, [video({ analysis_status: 'COMPLETED', analysis_prompt_version: 'tracker-v1' })]), []);
  assert.deepEqual(run('select-video.js', {}, [video({ analysis_status: 'PROCESSING', analysis_prompt_version: 'tracker-v1', analysis_attempt_count: 3 })]), []);
  assert.deepEqual(run('select-video.js', {}, [video({ analysis_status: 'PROCESSING', analysis_prompt_version: 'tracker-v1', analysis_attempt_count: 1, last_attempt_at: now })]), []);
  const stale = run('select-video.js', {}, [video({ analysis_status: 'PROCESSING', analysis_prompt_version: 'tracker-v1', analysis_attempt_count: 1, last_attempt_at: '2026-01-01T00:00:00Z' })]);
  assert.equal(stale[0].next_attempt_count, 2);
});

test('an on-demand video_id is re-read even when complete', () => {
  const out = run('select-video.js', { 'Run On Demand': [{ video_id: 'v1' }] }, [video({ analysis_status: 'COMPLETED', analysis_prompt_version: 'tracker-v1' })]);
  assert.equal(out[0].video_id, 'v1');
});

const selected = { video_id: 'v1', channel_name: 'UFC Predictions Tracker', video_title: 'Overview of ALL PREDICTIONS UFC 335', prompt_version: 'tracker-v1', next_attempt_count: 1 };
const transcriptRows = [
  { video_id: 'v1', part_number: 2, transcript_text: 'second part' },
  { video_id: 'v1', part_number: 1, transcript_text: 'first part' },
  { video_id: 'other', part_number: 1, transcript_text: 'not this one' },
];
const request = run('build-request.js', { 'Select Tracker Video': [selected], 'Get Active Event': [event], 'Read Transcript Rows': transcriptRows, 'Read Fight Card': card })[0];

test('the request carries the card, the ordered transcript and a strict schema', () => {
  const user = request.openrouter_payload.messages[1].content;
  assert.ok(user.indexOf('first part') < user.indexOf('second part'));
  assert.ok(!user.includes('not this one'));
  assert.match(user, /Fight 2: Angela Hill vs Shanelle Dyer/);
  assert.equal(request.openrouter_payload.response_format.json_schema.strict, true);
});

const reply = { model: 'openai/gpt-6-luna-pro', usage: { cost: 0.0123 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(extraction) } }] };
const parsed = run('parse-extraction.js', { 'Build Tracker Request': [request] }, [reply])[0];
const row = (order) => parsed.rows.find((r) => Number(r.fight_order) === order);

test('each group resolves to the fighter it favours', () => {
  const dyer = row(2);
  assert.equal(dyer.channels_pick, 'Shanelle Dyer');
  assert.equal(dyer.channels_count, 70);
  assert.equal(dyer.best_pick, 'Shanelle Dyer');
  assert.equal(dyer.best_fav_pick, 'Shanelle Dyer');
  assert.equal(dyer.best_dog_pick, 'Shanelle Dyer');
  assert.equal(dyer.best_dog_count, 5);
  assert.equal(dyer.best_dog_total, 8);
  assert.equal(dyer.best_mov, 'Dyer DEC 5/6');
  assert.equal(dyer.best_mov_pick, 'Shanelle Dyer');
  assert.equal(dyer.channels_mov, 'Dyer DEC 49/56');
  assert.equal(dyer.tracker_row_id, 'ufc-335|b2');
});

test('names win over a wrong fight number, and a percent alone still counts', () => {
  assert.equal(row(3).best_dog_pick, 'Malcolm Wellmaker');
  assert.equal(row(3).best_dog_count, 6);
  assert.equal(row(3).best_mov, 'Wellmaker KO/TKO 3/6');
  assert.equal(row(4).best_fav_pick, 'Michelle Montague');
  assert.equal(row(4).best_fav_count, '');
  assert.equal(row(4).best_dog_pick, '');
});

test('a tie among the best method predictors is a split', () => {
  assert.equal(row(4).best_mov_pick, 'split');
  assert.equal(row(4).best_mov, 'split: Cavalcanti DEC / Montague DEC 2/4');
});

test('a method vote with only a percent still counts', () => {
  assert.equal(row(4).channels_mov, 'Montague DEC 100%');
});

test('the Telegram summary flags agreement, gaps and best bets', () => {
  const text = parsed.messages.join('\n');
  assert.match(text, /2\. Angela Hill vs Shanelle Dyer — all on <b>Dyer<\/b>/);
  assert.match(text, /Channels Dyer 70\/80 \(88%\) · Best Dyer 6\/8 · Fav Dyer 5\/6 · Dog Dyer 5\/8/);
  assert.match(text, /4\. Jacqueline Cavalcanti vs Michelle Montague — split/);
  assert.match(text, /Not covered in the video: fight 5/);
  assert.match(text, /Rocky Conceição — money line/);
  assert.equal(parsed.bout_count, 4);
});

test('a truncated reply fails the run', () => {
  const bad = { choices: [{ finish_reason: 'length', message: { content: '{' } }] };
  assert.throws(() => run('parse-extraction.js', { 'Build Tracker Request': [request] }, [bad]), /did not finish normally/);
});
