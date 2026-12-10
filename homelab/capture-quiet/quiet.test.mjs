// Quiet capture notifications on the homelab. Run: node --test homelab/capture-quiet/quiet.test.mjs
// Applies build-homelab-import.py's patch to the sanitized capture snapshot, then runs both message
// builders with synthetic n8n context and no live service.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const patched = JSON.parse(execFileSync('python', ['-c', `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('b', 'scripts/build-homelab-import.py')
b = importlib.util.module_from_spec(spec); spec.loader.exec_module(b)
w = json.load(open('workflows/2-extract-picker-video-transcripts.json', encoding='utf-8'))
b.quiet_capture_notifications(w)
once = json.dumps(w, sort_keys=True); b.quiet_capture_notifications(w)
assert json.dumps(w, sort_keys=True) == once, 'patch is not idempotent'
sys.stdout.write(json.dumps(w))`], { cwd: root, env: { ...process.env, PYTHONUTF8: '1' }, maxBuffer: 1 << 26 }).toString());
const code = (name) => patched.nodes.find((n) => n.name === name).parameters.jsCode;
const summaryCode = code('Build Telegram Summary');
const idleCode = code('Build Capture Idle Summary');

const event = { event_key: 'ufc-335', event_name: 'UFC 335: Oliveira vs Lopes', spreadsheet_url: 'https://docs.google.com/x' };
const channelIds = JSON.parse(/const ids=(\[[^\]]*\])/.exec(summaryCode)[1]);
const scanOk = { expected: 15, checked: 15, loaded: 15, failed_count: 0, failed: [] };
const idleSource = { ...event, scan_stats: scanOk, already_recorded: 2, capture_run_state: 'idle', capture_run_summary: 'No new eligible videos to capture' };
const retry = { result_type: 'retry', event_name: event.event_name, spreadsheet_url: event.spreadsheet_url, channel_name: 'We Want Picks', video_id: 'r1', video_title: 'FULL CARD Predictions', attempt_count: 1 };
const captured = { ...retry, result_type: 'captured', video_id: 'c9', channel_name: 'Kunath MMA', video_title: 'UFC 335 breakdown' };

function run(source, { scheduled, input = [], shorts = 0, unverified = [], idle, store = {} }) {
 const nodes = {
  'Schedule Trigger': scheduled ? [{}] : null,
  'Event Ready': [event],
  'Get YouTube Upload Playlists': [{ items: channelIds.map((id) => ({ id, contentDetails: { relatedPlaylists: { uploads: 'U' + id } } })) }],
  'Exclude Shorts': idle ? null : [{ shorts_excluded_count: shorts, shorts_unverified: unverified, shorts_unverified_note: '' }],
  'Select Videos To Process': idle ? [idle] : null,
 };
 const $ = (name) => {
  const rows = name.startsWith('YouTube — ') ? [{ items: [] }] : nodes[name];
  const need = () => { if (rows == null) throw new Error('Referenced node is unexecuted: ' + name); return rows; };
  return { get isExecuted() { return rows != null; }, first: () => ({ json: need()[0] }), all: () => need().map((json) => ({ json })) };
 };
 const $input = { all: () => input.map((json) => ({ json })) };
 return new Function('$', '$input', '$getWorkflowStaticData', source)($, $input, () => store)[0].json;
}

test('scheduled run with nothing new is quiet, and still reports its state', () => {
 const out = run(idleCode, { scheduled: true, idle: { ...idleSource, shorts_excluded_count: 3 } });
 assert.equal(out.notify, false);
 assert.equal(out.capture_run_state, 'idle');
});

test('scheduled run with only a retry in progress is quiet', () => {
 const out = run(summaryCode, { scheduled: true, input: [retry], shorts: 3 });
 assert.equal(out.notify, false);
 assert.equal(out.retry_count, 1);
});

test('a capture is sent, without the Shorts line', () => {
 const out = run(summaryCode, { scheduled: true, input: [captured, retry], shorts: 3 });
 assert.equal(out.notify, true);
 assert.match(out.telegram_message, /Captured \(1\)/);
 assert.doesNotMatch(out.telegram_message, /Shorts\/short clips excluded/);
});

test('a video given up is sent', () => {
 const out = run(summaryCode, { scheduled: true, input: [{ ...retry, result_type: 'gave_up' }] });
 assert.equal(out.notify, true);
});

test('an unverified video is reported once, not every run', () => {
 const store = {};
 const unv = [{ video_id: 'live1', channel_name: 'BetSam', video_title: 'LIVE', reason: 'no_usable_duration' }];
 assert.equal(run(idleCode, { scheduled: true, idle: { ...idleSource, shorts_unverified: unv }, store }).notify, true);
 assert.equal(run(idleCode, { scheduled: true, idle: { ...idleSource, shorts_unverified: unv }, store }).notify, false);
 assert.ok(store.unverified_seen.live1);
});

test('a channel failure is sent', () => {
 const failedScan = { expected: 15, checked: 15, loaded: 14, failed_count: 1, failed: [{ channel: 'BetSam', error: 'quota' }] };
 const out = run(idleCode, { scheduled: true, idle: { ...idleSource, scan_stats: failedScan } });
 assert.equal(out.notify, true);
});

test('/capture always replies in full', () => {
 let out = run(idleCode, { scheduled: false, idle: { ...idleSource, shorts_excluded_count: 3 } });
 assert.equal(out.notify, true);
 assert.match(out.telegram_message, /3 Shorts\/short clips excluded/);
 out = run(summaryCode, { scheduled: false, input: [retry], shorts: 3 });
 assert.equal(out.notify, true);
 assert.match(out.telegram_message, /will retry/);
});

test('a gate before the sender passes only runs worth sending', () => {
 const gate = patched.nodes.find((n) => n.name === 'Send This Summary?');
 assert.equal(gate.parameters.conditions.conditions[0].leftValue, '={{ $json.notify !== false }}');
 for (const src of ['Build Telegram Summary', 'Build Capture Idle Summary']) {
  const targets = patched.connections[src].main.flat().map((e) => e.node);
  assert.ok(targets.includes('Send This Summary?') && !targets.includes('Send Telegram Summary'), src);
 }
 assert.deepEqual(patched.connections['Send This Summary?'].main[0].map((e) => e.node), ['Send Telegram Summary']);
});
