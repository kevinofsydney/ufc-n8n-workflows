// The tracker is not a capper. Run: node --test homelab/predictions-tracker/consumers.test.mjs
// Applies build-homelab-import.py's tracker patches to the sanitized snapshots of workflows 3, 6, 7
// and 8, then runs the patched Code nodes with synthetic n8n context and no live service.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const patched = JSON.parse(execFileSync('python', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('b', 'scripts/build-homelab-import.py')
b = importlib.util.module_from_spec(spec); spec.loader.exec_module(b)
out = {}
for key, path, fn in [
    ('analyse', 'workflows/3-analyse-picker-video-transcripts.json', b.skip_tracker_analysis),
    ('consensus', 'workflows/6-ufc-consensus-picks-weighted.json', b.consensus_tracker),
    ('grade', 'workflows/7-grade-picks.json', b.skip_tracker_grading),
    ('leaderboard', 'workflows/8-picker-leaderboard.json', b.skip_tracker_leaderboard)]:
    w = json.load(open(path, encoding='utf-8'))
    w = w.get('workflow', w)
    fn(w)
    once = json.dumps(w, sort_keys=True); fn(w)
    assert json.dumps(w, sort_keys=True) == once, key + ' patch is not idempotent'
    out[key] = w
sys.stdout.write(json.dumps(out))`], { cwd: root, env: { ...process.env, PYTHONUTF8: '1' }, maxBuffer: 1 << 26 }).toString());
const code = (wf, name) => patched[wf].nodes.find((n) => n.name === name).parameters.jsCode;

function run(source, nodes, input = []) {
  const $ = (name) => {
    const rows = nodes[name];
    const need = () => {
      if (rows == null) throw new Error('Referenced node is unexecuted: ' + name);
      return rows;
    };
    return { first: () => ({ json: need()[0] }), all: () => need().map((json) => ({ json })), item: { json: need()[0] } };
  };
  const $input = { all: () => input.map((json) => ({ json })), first: () => ({ json: input[0] }) };
  return new Function('$', '$input', source)($, $input).map((item) => item.json);
}

test('analysis leaves tracker videos alone', () => {
  const event = { event_key: 'ufc-335', event_name: 'UFC 335: Oliveira vs Lopes' };
  const videos = [
    { video_id: 't1', channel_name: 'UFC Predictions Tracker', analysis_profile: 'predictions_tracker', video_title: 'Overview of ALL PREDICTIONS UFC 335: Oliveira vs. Lopes' },
    { video_id: 'k1', channel_name: 'Kunath MMA', analysis_profile: 'standard_capper', video_title: 'UFC 335 Oliveira vs Lopes predictions' },
  ];
  const out = run(code('analyse', 'Keep Videos Needing Analysis'), { 'One Active Event Only': [event], 'Get UFC Events For Matching': [event] }, videos);
  assert.deepEqual(out.map((v) => v.video_id), ['k1']);
});

test('grading skips tracker picks', () => {
  const evt = { event_key: 'ufc-335' };
  const picks = [
    { pick_id: 'p1', channel_name: 'UFC Predictions Tracker', picked_fighter: 'Shanelle Dyer', fighter_a: 'Angela Hill', fighter_b: 'Shanelle Dyer', fight_order: 2, event_key: 'ufc-335' },
    { pick_id: 'p2', channel_name: 'Kunath MMA', picked_fighter: 'Shanelle Dyer', fighter_a: 'Angela Hill', fighter_b: 'Shanelle Dyer', fight_order: 2, event_key: 'ufc-335' },
  ];
  const source = code('grade', 'Grade Picks');
  assert.match(source, /ufc predictions tracker/);
  const out = run(source, { 'Pick Event To Grade': [evt], 'Read Picks': picks, 'Build Fight Results': [{ fight_order: 2, fighter_a: 'Angela Hill', fighter_b: 'Shanelle Dyer', winner: 'Shanelle Dyer', method: 'DEC' }] });
  assert.deepEqual(out.filter((g) => g.pick_id).map((g) => g.channel_name), ['Kunath MMA']);
});

test('the leaderboard leaves out the tracker’s older grades', () => {
  const source = code('leaderboard', 'Build Leaderboard');
  assert.match(source, /filter\(\(row\) => row\.pick_id && !\/ufc predictions tracker\/i/);
  assert.match(source, /filter\(\(row\) => row\.prop_id && !\/ufc predictions tracker\/i/);
});

test('consensus reads the tracker tab and counts no tracker picks', () => {
  const w = patched.consensus;
  const read = w.nodes.find((n) => n.name === 'Read Predictions Tracker');
  assert.equal(read.parameters.sheetName.value, 'Predictions Tracker');
  assert.equal(read.onError, 'continueRegularOutput');
  assert.equal(w.connections['Read Fight Analysis'].main[0][0].node, 'Read Predictions Tracker');
  assert.equal(w.connections['Read Predictions Tracker'].main[0][0].node, 'Get Pick Grades');
  const build = code('consensus', 'Build Weighted Consensus');
  assert.equal((build.match(/ufc predictions tracker/g) || []).length, 4);
});

test('the consensus message shows the tracker line under its bout', () => {
  const base = {
    chat_id: 'C', event_key: 'ufc-335', event_name: 'UFC 335', plain: false, is_digest: false, picker_count: 9, video_count: 9,
    fights: [
      { order: 2, winner: 'Shanelle Dyer', loser: 'Angela Hill', share: 0.9, count: 8, total: 9, methodText: '' },
      { order: 3, winner: 'Malcolm Wellmaker', loser: 'John Yannis', share: 0.6, count: 5, total: 9, methodText: '' },
    ],
    explanations: { 2: 'Dyer is younger.' },
  };
  const tracker = [
    { event_key: 'ufc-335', fighter_a: 'Angela Hill', fighter_b: 'Shanelle Dyer', channels_pick: 'Shanelle Dyer', channels_pct: 87.5,
      best_pick: 'Shanelle Dyer', best_count: 6, best_total: 8, best_fav_pick: 'Shanelle Dyer', best_fav_count: 5, best_fav_total: 6,
      best_dog_pick: 'Shanelle Dyer', best_dog_count: 5, best_dog_total: 8, best_mov: 'Dyer DEC 5/6' },
    { event_key: 'ufc-old', fighter_a: 'Malcolm Wellmaker', fighter_b: 'John Yannis', channels_pick: 'John Yannis' },
  ];
  const [msg] = run(code('consensus', 'Format Consensus'), { 'Build Weighted Consensus': [base], 'Read Predictions Tracker': tracker });
  assert.match(msg.text, /Dyer is younger\.\n {3}📊 Tracker: channels Dyer 88% · best Dyer 6\/8 · fav Dyer 5\/6 · dog Dyer 5\/8 · MoV Dyer DEC 5\/6/);
  assert.ok(!/Tracker: channels Yannis/.test(msg.text), 'another event’s row is ignored');
});

test('the consensus message still works without a tracker tab', () => {
  const base = { chat_id: 'C', event_key: 'e', event_name: 'E', plain: true, is_digest: false, picker_count: 1, video_count: 1,
    fights: [{ order: 1, winner: 'A B', loser: 'C D', share: 1, count: 1, total: 1, methodText: '' }] };
  const [msg] = run(code('consensus', 'Format Consensus'), { 'Build Weighted Consensus': [base], 'Read Predictions Tracker': [{ error: { message: 'Sheet not found' } }] });
  assert.ok(!msg.text.includes('Tracker'));
});
