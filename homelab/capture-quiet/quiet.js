// Homelab quiet mode (owner decisions, 10 December 2026). Capture runs every 2 hours, so a scheduled run
// messages only when something changed: a video captured or given up, a YouTube channel failure, or a
// video newly unverified. Empty scans, short clips and retries in progress send nothing.
// /capture and /addvideo runs always reply in full.
// Prepended to Build Telegram Summary and Build Capture Idle Summary by scripts/build-homelab-import.py.
function homelabQuietStart() {
 let scheduled = false;
 try { scheduled = $('Schedule Trigger').isExecuted === true; } catch {}
 return { scheduled };
}

function homelabQuietNotify(quiet, run) {
 if (!quiet.scheduled) return true;
 // A live or premiere video stays unverified for hours: report it once, not every run.
 const unverifiedIds = (run.unverified || []).map((v) => String(v.video_id));
 const store = $getWorkflowStaticData('global');
 const seen = store.unverified_seen || {};
 const cutoff = Date.now() - 7 * 24 * 3600e3;
 for (const id of Object.keys(seen)) if (!(Date.parse(seen[id]) >= cutoff)) delete seen[id];
 const newUnverified = unverifiedIds.filter((id) => !seen[id]).length;
 for (const id of unverifiedIds) seen[id] = seen[id] || new Date().toISOString();
 store.unverified_seen = seen;
 return run.captured > 0 || run.gaveUp > 0 || run.failed > 0 || newUnverified > 0;
}

const quiet = homelabQuietStart();
