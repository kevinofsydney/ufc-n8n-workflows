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

const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const event = { event_key: 'ufc-335', event_name: 'UFC 335: Oliveira vs Lopes', spreadsheet_url: 'https://docs.google.com/x' };
const channelIds = JSON.parse(/const ids=(\[[^\]]*\])/.exec(summaryCode)[1]);
const recorded = [
 { video_id: 'old1', event_key: 'ufc-335', status: 'CAPTURED_AUTO', channel_name: 'BetSam', video_title: 'Old one', completed_at: hoursAgo(40) },
 { video_id: 'new1', event_key: 'ufc-335', status: 'CAPTURED_AUTO', channel_name: 'Artem MMA', video_title: 'Full card picks', completed_at: hoursAgo(3) },
 { video_id: 'r1', event_key: 'ufc-335', status: 'RETRY_LATER', channel_name: 'We Want Picks', video_title: 'FULL CARD Predictions', attempt_count: 1, last_attempt_at: hoursAgo(1) },
 { video_id: 'other', event_key: 'ufc-334', status: 'CAPTURED_AUTO', channel_name: 'X', video_title: 'Other event', completed_at: hoursAgo(2) },
];
const scanOk = { expected: 15, checked: 15, loaded: 15, failed_count: 0, failed: [] };
const idleSource = { ...event, scan_stats: scanOk, already_recorded: 2, capture_run_state: 'idle', capture_run_summary: 'No new eligible videos to capture' };
const retry = { result_type: 'retry', event_name: event.event_name, spreadsheet_url: event.spreadsheet_url, channel_name: 'We Want Picks', video_id: 'r1', video_title: 'FULL CARD Predictions', attempt_count: 1 };
const captured = { ...retry, result_type: 'captured', video_id: 'c9', channel_name: 'Kunath MMA', video_title: 'UFC 335 breakdown' };

function run(source, { scheduled, hour, input = [], shorts = 0, unverified = [], idle, store = {} }) {
 const nodes = {
  'Schedule Trigger': scheduled ? [{}] : null,
  'Event Ready': [event],
  'Get Recorded Videos': scheduled ? recorded : null,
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
 const $now = { setZone: () => ({ hour }) };
 return new Function('$', '$input', '$now', '$getWorkflowStaticData', source)($, $input, $now, () => store)[0].json;
}

test('scheduled run with nothing new is quiet, and still reports its state', () => {
 const out = run(idleCode, { scheduled: true, hour: 12, idle: { ...idleSource, shorts_excluded_count: 3 } });
 assert.equal(out.notify, false);
 assert.equal(out.capture_run_state, 'idle');
});

test('scheduled run with only a retry in progress is quiet', () => {
 const out = run(summaryCode, { scheduled: true, hour: 14, input: [retry], shorts: 3 });
 assert.equal(out.notify, false);
 assert.equal(out.retry_count, 1);
});

test('a capture is sent with sound, without the Shorts line', () => {
 const out = run(summaryCode, { scheduled: true, hour: 14, input: [captured, retry], shorts: 3 });
 assert.deepEqual([out.notify, out.silent], [true, false]);
 assert.match(out.telegram_message, /Captured \(1\)/);
 assert.doesNotMatch(out.telegram_message, /Shorts\/short clips excluded/);
});

test('a video given up is sent', () => {
 const out = run(summaryCode, { scheduled: true, hour: 14, input: [{ ...retry, result_type: 'gave_up' }] });
 assert.deepEqual([out.notify, out.silent], [true, false]);
});

test('an unverified video is reported once, not every run', () => {
 const store = {};
 const unv = [{ video_id: 'live1', channel_name: 'BetSam', video_title: 'LIVE', reason: 'no_usable_duration' }];
 assert.equal(run(idleCode, { scheduled: true, hour: 10, idle: { ...idleSource, shorts_unverified: unv }, store }).notify, true);
 assert.equal(run(idleCode, { scheduled: true, hour: 12, idle: { ...idleSource, shorts_unverified: unv }, store }).notify, false);
 assert.ok(store.unverified_seen.live1);
});

test('a channel failure is sent with sound', () => {
 const failedScan = { expected: 15, checked: 15, loaded: 14, failed_count: 1, failed: [{ channel: 'BetSam', error: 'quota' }] };
 const out = run(idleCode, { scheduled: true, hour: 12, idle: { ...idleSource, scan_stats: failedScan } });
 assert.deepEqual([out.notify, out.silent], [true, false]);
});

test('the quiet 18:00 run sends the roll-up alone, silently', () => {
 const out = run(idleCode, { scheduled: true, hour: 18, idle: { ...idleSource, shorts_excluded_count: 3 } });
 assert.deepEqual([out.notify, out.silent], [true, true]);
 assert.match(out.telegram_message, /^<b>Daily capture roll-up<\/b>/);
 assert.match(out.telegram_message, /Captured: 1<\/b> \(2 for this event so far\)\n• Artem MMA — Full card picks/);
 assert.match(out.telegram_message, /Waiting to retry: 1<\/b>\n• We Want Picks — FULL CARD Predictions \(attempt 1 of 3\)/);
 assert.match(out.telegram_message, /Short clips skipped in this week's uploads: 3/);
 assert.doesNotMatch(out.telegram_message, /Other event|Old one/);
});

test('an 18:00 run with news adds the roll-up, counting this run, with sound', () => {
 const out = run(summaryCode, { scheduled: true, hour: 18, input: [captured], shorts: 2 });
 assert.deepEqual([out.notify, out.silent], [true, false]);
 assert.match(out.telegram_message, /^<b>UFC transcript run complete[\s\S]*Daily capture roll-up[\s\S]*Captured: 2<\/b> \(3 for this event so far\)/);
 assert.equal(out.telegram_message.match(/<b>Event:<\/b>/g).length, 1);
});

test('/capture always replies in full, with no roll-up', () => {
 let out = run(idleCode, { scheduled: false, hour: 18, idle: { ...idleSource, shorts_excluded_count: 3 } });
 assert.deepEqual([out.notify, out.silent], [true, false]);
 assert.match(out.telegram_message, /3 Shorts\/short clips excluded/);
 assert.doesNotMatch(out.telegram_message, /roll-up/);
 out = run(summaryCode, { scheduled: false, hour: 14, input: [retry], shorts: 3 });
 assert.equal(out.notify, true);
 assert.match(out.telegram_message, /will retry/);
});

test('the gate passes notify through and the sender goes silent on silent', () => {
 const gate = patched.nodes.find((n) => n.name === 'Send This Summary?');
 assert.equal(gate.parameters.conditions.conditions[0].leftValue, '={{ $json.notify !== false }}');
 const send = patched.nodes.find((n) => n.name === 'Send Telegram Summary');
 assert.equal(send.parameters.additionalFields.disable_notification, '={{ $json.silent === true }}');
 for (const src of ['Build Telegram Summary', 'Build Capture Idle Summary']) {
  const targets = patched.connections[src].main.flat().map((e) => e.node);
  assert.ok(targets.includes('Send This Summary?') && !targets.includes('Send Telegram Summary'), src);
 }
 assert.deepEqual(patched.connections['Send This Summary?'].main[0].map((e) => e.node), ['Send Telegram Summary']);
});
