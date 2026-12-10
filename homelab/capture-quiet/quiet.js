// Homelab quiet mode (owner decision, 10 December 2026). Capture runs every 2 hours, so a scheduled run
// messages only when something changed: a video captured or given up, a YouTube channel failure, or a
// video newly unverified. Retries in progress, short clips and empty scans wait for the daily roll-up,
// which the 18:00 run sends silently. /capture and /addvideo runs always reply in full.
// Prepended to Build Telegram Summary and Build Capture Idle Summary by scripts/build-homelab-import.py.
function homelabQuietStart() {
 let scheduled = false;
 try { scheduled = $('Schedule Trigger').isExecuted === true; } catch {}
 const rollup = scheduled && $now.setZone('Australia/Sydney').hour === 18;
 return { scheduled, rollup };
}

function homelabQuietFinish(quiet, run) {
 const unverifiedIds = (run.unverified || []).map((v) => String(v.video_id));
 let newUnverified = unverifiedIds.length;
 if (quiet.scheduled) {
  // A live or premiere video stays unverified for hours: report it once, not every run.
  const store = $getWorkflowStaticData('global');
  const seen = store.unverified_seen || {};
  const cutoff = Date.now() - 7 * 24 * 3600e3;
  for (const id of Object.keys(seen)) if (!(Date.parse(seen[id]) >= cutoff)) delete seen[id];
  newUnverified = unverifiedIds.filter((id) => !seen[id]).length;
  for (const id of unverifiedIds) seen[id] = seen[id] || new Date().toISOString();
  store.unverified_seen = seen;
 }
 const notable = run.captured > 0 || run.gaveUp > 0 || run.failed > 0 || newUnverified > 0;
 const rollupOnly = quiet.scheduled && !notable && quiet.rollup;
 // Added under a run message, the roll-up skips its own Event line.
 const rollupLines = quiet.rollup ? homelabRollup(run).filter((line, i) => rollupOnly || (i !== 2 && i !== 3)) : [];
 return { notify: !quiet.scheduled || notable || quiet.rollup, silent: quiet.scheduled && !notable, rollupOnly, rollupLines };
}

function homelabRollup(run) {
 const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
 let event = {};
 try { event = $('Event Ready').first().json; } catch {}
 let rows = [];
 try { rows = $('Get Recorded Videos').all().map((i) => i.json); } catch {}
 const videos = new Map();
 for (const r of rows) if (r.video_id && (!event.event_key || r.event_key === event.event_key)) videos.set(String(r.video_id), r);
 // The table was read before this run's captures; add what this run just recorded.
 const nowIso = new Date().toISOString();
 for (const r of run.results || []) {
  if (!r.video_id) continue;
  const prev = videos.get(String(r.video_id)) || {};
  const status = r.result_type === 'captured' ? 'CAPTURED_AUTO' : r.result_type === 'gave_up' ? 'NO_ENGLISH_TRANSCRIPT' : 'RETRY_LATER';
  videos.set(String(r.video_id), {
   ...prev, video_id: r.video_id, channel_name: r.channel_name, video_title: r.video_title, status,
   attempt_count: r.attempt_count ?? prev.attempt_count,
   completed_at: status === 'CAPTURED_AUTO' ? nowIso : prev.completed_at, last_attempt_at: nowIso,
  });
 }
 const since = Date.now() - 24 * 3600e3;
 const recent = (value) => Date.parse(value) >= since;
 const all = [...videos.values()];
 const captured = all.filter((v) => v.status === 'CAPTURED_AUTO' && recent(v.completed_at));
 const gaveUp = all.filter((v) => v.status === 'NO_ENGLISH_TRANSCRIPT' && recent(v.last_attempt_at));
 const waiting = all.filter((v) => v.status === 'RETRY_LATER');
 const total = all.filter((v) => v.status === 'CAPTURED_AUTO').length;
 const list = (items, extra = () => '') => items.slice(0, 8)
  .map((v) => '• ' + esc(v.channel_name) + ' — ' + esc(v.video_title) + extra(v))
  .concat(items.length > 8 ? ['… and ' + (items.length - 8) + ' more.'] : []);
 const lines = ['<b>Daily capture roll-up</b> (last 24 hours)', '', '<b>Event:</b> ' + esc(event.event_name || run.eventName || 'UFC event'), ''];
 lines.push('<b>Captured: ' + captured.length + '</b> (' + total + ' for this event so far)', ...list(captured));
 if (gaveUp.length) lines.push('', '<b>Gave up, no English transcript: ' + gaveUp.length + '</b>', ...list(gaveUp));
 lines.push('', '<b>Waiting to retry: ' + waiting.length + '</b>', ...list(waiting, (v) => ' (attempt ' + (Number(v.attempt_count) || 0) + ' of 3)'));
 lines.push('', 'Short clips skipped in this week\'s uploads: ' + (Number(run.shortsExcluded) || 0) + ' (15 minutes or shorter).');
 const scan = run.scan || {};
 if (scan.expected) lines.push(scan.failed_count
  ? 'YouTube channels: ' + scan.failed_count + ' of ' + scan.expected + ' failed on the latest scan.'
  : 'YouTube channels: all ' + scan.expected + ' checked on the latest scan.');
 return lines;
}

const quiet = homelabQuietStart();
