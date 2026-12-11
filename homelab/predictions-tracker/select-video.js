// Pick the active event's UFC Predictions Tracker video that still needs a tracker read.
// The tracker is not a capper: it reports what other YouTube channels predict. Workflow 3 skips
// its videos, so this workflow owns their analysis_* fields in ufc_videos.
// On demand: {"video_id": "..."} re-reads that video whatever its state.
// A video read by any tracker-v1 prompt is not read again; tracker-v1.1 lets method votes carry a percent.
const PROMPT_FAMILY = 'tracker-v1';
const PROMPT_VERSION = 'tracker-v1.1';
const MAX_ATTEMPTS = 3;
const STALE_MS = 60 * 60 * 1000;

const isTracker = (row) =>
  row.analysis_profile === 'predictions_tracker' || /ufc predictions tracker/i.test(String(row.channel_name || ''));

let request = {};
try {
  request = $('Run On Demand').first().json || {};
} catch {}
const target = String(request.video_id || '').trim();

const needsWork = (row) => {
  if (target) return row.video_id === target;
  const version = String(row.analysis_prompt_version || '');
  if (!version.startsWith(PROMPT_FAMILY)) return true; // never read as a tracker, or by an older prompt
  const status = String(row.analysis_status || '').toUpperCase();
  const attempts = Number(row.analysis_attempt_count || 0);
  if (status === 'COMPLETED' || attempts >= MAX_ATTEMPTS) return false;
  if (status === 'PROCESSING') {
    const started = Date.parse(row.last_attempt_at || row.updatedAt || '');
    return !Number.isFinite(started) || Date.now() - started >= STALE_MS;
  }
  return true;
};

const candidates = $input
  .all()
  .map((item) => item.json)
  .filter((row) => row.video_id && isTracker(row) && needsWork(row))
  .sort((a, b) => String(b.published_at || b.createdAt || '').localeCompare(String(a.published_at || a.createdAt || '')));

if (candidates.length === 0) return [];
const video = candidates[0];
const sameVersion = String(video.analysis_prompt_version || '').startsWith(PROMPT_FAMILY);
return [
  {
    json: {
      video_id: video.video_id,
      channel_name: video.channel_name,
      video_title: video.video_title,
      published_at: video.published_at || null,
      prompt_version: PROMPT_VERSION,
      next_attempt_count: target || !sameVersion ? 1 : Number(video.analysis_attempt_count || 0) + 1,
    },
  },
];
