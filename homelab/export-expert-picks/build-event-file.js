// Build one event's expert-picks file for the Fight Analyser (schema_version 1, see the
// ufc-expert-picks README). Per channel and bout the latest extraction wins and VOID rows are
// left out, as in the consensus. Bouts are keyed by their fighters, not fight_order, so a pick
// made before a card change stays with the bout it was about.
const event = $('Loop Over Events').first().json;

const rows = (name) => {
  try {
    return $(name)
      .all()
      .map((item) => item.json)
      .filter((row) => row && !row.error && Object.keys(row).length > 0);
  } catch {
    return [];
  }
};

// A failed read (rate limit, outage) must not overwrite a good file with an empty one: skip the
// event and keep what GitHub has. A missing tab is fine: older spreadsheets lack Fight Analysis.
const readErrors = ['Read Picks', 'Read Fight Analysis', 'Read Props', 'Read Fight Card', 'Get Pick Grades', 'Get Fight Results']
  .flatMap((name) => {
    try {
      return $(name).all().map((item) => item.json?.error).filter(Boolean).map((error) => `${name}: ${String(error.message || error).slice(0, 120)}`);
    } catch {
      return [];
    }
  })
  .filter((message) => !/not found/i.test(message));
if (readErrors.length > 0) {
  return [{ json: { event_key: event.event_key, skip: true, skip_reason: readErrors.join('; '), dry_run: event.dry_run === true } }];
}

// The UFC Predictions Tracker is not a capper (11 December 2026): its older capper-style rows are left out.
const live = (row) => !String(row.review_status || '').startsWith('VOID') && !/ufc predictions tracker/i.test(String(row.channel_name || ''));
const ofEvent = (row) => !row.event_key || row.event_key === event.event_key;
const isTrue = (value) => String(value).toLowerCase() !== 'false';
const text = (value) => {
  const s = String(value ?? '').trim();
  return s && s.toLowerCase() !== 'null' ? s : null;
};
const num = (value) => {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const norm = (name) =>
  String(name ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const pairKey = (a, b) => [norm(a), norm(b)].sort().join(' vs ');
const surname = (name) => norm(name).split(' ').pop();

function latestByChannelAndBout(list) {
  const latest = new Map();
  for (const row of list) {
    const key = `${row.channel_name}|${pairKey(row.fighter_a, row.fighter_b)}`;
    const existing = latest.get(key);
    if (!existing || String(row.extracted_at || '') > String(existing.extracted_at || '')) {
      latest.set(key, row);
    }
  }
  return latest;
}

const picks = latestByChannelAndBout(
  rows('Read Picks').filter(
    (r) => live(r) && ofEvent(r) && r.channel_name && r.fighter_a && r.fighter_b && text(r.picked_fighter) && isTrue(r.is_official_pick)
  )
);
const analysis = latestByChannelAndBout(
  rows('Read Fight Analysis').filter((r) => live(r) && ofEvent(r) && r.channel_name && r.fighter_a && r.fighter_b)
);

// Props from each channel's latest extraction for that bout.
const propRows = rows('Read Props').filter((r) => live(r) && ofEvent(r) && r.channel_name && r.fighter_a && r.fighter_b && r.market);
const latestPropRun = new Map();
for (const row of propRows) {
  const key = `${row.channel_name}|${pairKey(row.fighter_a, row.fighter_b)}`;
  if (String(row.extracted_at || '') > String(latestPropRun.get(key) || '')) latestPropRun.set(key, String(row.extracted_at || ''));
}
const props = new Map();
for (const row of propRows) {
  const key = `${row.channel_name}|${pairKey(row.fighter_a, row.fighter_b)}`;
  if (String(row.extracted_at || '') !== latestPropRun.get(key)) continue;
  if (!props.has(key)) props.set(key, []);
  props.get(key).push({
    market: text(row.market),
    selection: text(row.selection),
    fighter: text(row.fighter),
    method: text(row.method),
    round: text(row.round),
    recommendation_strength: text(row.recommendation_strength),
  });
}

const grades = new Map(rows('Get Pick Grades').filter((g) => g.pick_id).map((g) => [g.pick_id, g.result || null]));
const results = rows('Get Fight Results').filter((r) => r.fighter_a && r.fighter_b);

function resultFor(a, b) {
  const key = pairKey(a, b);
  const surnames = [surname(a), surname(b)].sort().join('|');
  const found =
    results.find((r) => pairKey(r.fighter_a, r.fighter_b) === key) ||
    results.find((r) => [surname(r.fighter_a), surname(r.fighter_b)].sort().join('|') === surnames);
  if (!found) return null;
  return { winner: text(found.winner), method: text(found.method), method_detail: text(found.method_detail), round: num(found.round), clock: text(found.clock) };
}

// Bouts: the current card first, then any bout that only picks or analysis mention.
const bouts = new Map();
for (const row of rows('Read Fight Card')) {
  if (!row.fighter_a || !row.fighter_b) continue;
  bouts.set(pairKey(row.fighter_a, row.fighter_b), {
    fight_order: num(row.fight_order),
    fighter_a: text(row.fighter_a),
    fighter_b: text(row.fighter_b),
    weight_class: text(row.weight_class),
    on_card: true,
  });
}
for (const row of [...picks.values(), ...analysis.values()]) {
  const key = pairKey(row.fighter_a, row.fighter_b);
  if (!bouts.has(key)) {
    bouts.set(key, { fight_order: num(row.fight_order), fighter_a: text(row.fighter_a), fighter_b: text(row.fighter_b), weight_class: null, on_card: false });
  }
}

// Fighter contexts follow the bout's fighter_a / fighter_b, whatever order the row used.
function contexts(row, bout) {
  if (!row) return { a: null, b: null };
  const swapped = norm(row.fighter_a) === norm(bout.fighter_b) && norm(row.fighter_b) === norm(bout.fighter_a);
  return swapped
    ? { a: text(row.fighter_b_context), b: text(row.fighter_a_context) }
    : { a: text(row.fighter_a_context), b: text(row.fighter_b_context) };
}

const output = [];
for (const [key, bout] of bouts) {
  const channels = new Set();
  for (const map of [picks, analysis]) {
    for (const mapKey of map.keys()) {
      const [channel, pair] = [mapKey.slice(0, mapKey.indexOf('|')), mapKey.slice(mapKey.indexOf('|') + 1)];
      if (pair === key) channels.add(channel);
    }
  }
  const pickers = [...channels].map((channel) => {
    const pick = picks.get(`${channel}|${key}`) || null;
    const fa = analysis.get(`${channel}|${key}`) || null;
    const source = pick || fa;
    const ctx = contexts(fa, bout);
    return {
      channel_name: channel,
      video_id: text(source.video_id),
      video_url: source.video_id ? `https://www.youtube.com/watch?v=${source.video_id}` : null,
      video_title: text(source.video_title),
      picked_fighter: pick ? text(pick.picked_fighter) : null,
      confidence_label: pick ? text(pick.confidence_label) : null,
      confidence_score: pick ? num(pick.confidence_score) : null,
      props: props.get(`${channel}|${key}`) || [],
      reasoning_summary: pick ? text(pick.reasoning_summary) : null,
      fighter_a_context: ctx.a,
      fighter_b_context: ctx.b,
      fight_outlook: fa ? text(fa.fight_outlook) : null,
      grade: pick && pick.pick_id ? grades.get(pick.pick_id) || null : null,
      extracted_at: text(source.extracted_at),
    };
  });
  pickers.sort(
    (x, y) =>
      Number(Boolean(y.picked_fighter)) - Number(Boolean(x.picked_fighter)) ||
      (y.confidence_score ?? -1) - (x.confidence_score ?? -1) ||
      x.channel_name.localeCompare(y.channel_name)
  );
  output.push({ ...bout, result: resultFor(bout.fighter_a, bout.fighter_b), pickers });
}
output.sort((x, y) => Number(y.on_card) - Number(x.on_card) || (x.fight_order ?? 99) - (y.fight_order ?? 99));

// cyrb53: a stable hash of the content, so unchanged files are not committed again.
function hash(str) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

function base64(str) {
  if (typeof Buffer !== 'undefined') return Buffer.from(str, 'utf8').toString('base64');
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

const body = {
  schema_version: 1,
  event_key: event.event_key,
  event_name: event.event_name,
  event_start_utc: event.event_datetime_local,
  graded_at: event.graded_at || null,
  bouts: output,
};
const contentHash = hash(JSON.stringify(body));
const file = { schema_version: 1, event_key: body.event_key, event_name: body.event_name, event_start_utc: body.event_start_utc, graded_at: body.graded_at, exported_at: new Date().toISOString(), content_hash: contentHash, bouts: output };
const content = JSON.stringify(file, null, 1) + '\n';

return [
  {
    json: {
      event_key: event.event_key,
      path: `events/${String(event.event_datetime_local).slice(0, 10)}_${event.event_key}.json`,
      content_hash: contentHash,
      content_b64: base64(content),
      bout_count: output.length,
      picker_entries: output.reduce((n, bout) => n + bout.pickers.length, 0),
      dry_run: event.dry_run === true,
      preview: event.dry_run === true ? file : undefined,
    },
  },
];
