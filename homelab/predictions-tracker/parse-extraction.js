// Turn the tracker extraction into one sheet row per bout and a Telegram summary.
// The narrator states numbers for one fighter ("the underdog is picked by the best underdog
// predictors 3 of 8"); this works out which fighter each group favours (5 of 8 for the other).
const request = $('Build Tracker Request').first().json;
const response = $input.first().json;

if (response?.error) throw new Error(`OpenRouter error: ${JSON.stringify(response.error).slice(0, 2000)}`);
const choice = response?.choices?.[0];
if (!choice) throw new Error(`OpenRouter returned no choices: ${JSON.stringify(response).slice(0, 2000)}`);
if (String(choice.finish_reason || '') !== 'stop') {
  throw new Error(`Tracker extraction did not finish normally (finish_reason=${choice.finish_reason || 'missing'})`);
}
let extracted = choice.message?.content;
if (typeof extracted === 'string') {
  const cleaned = extracted.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    extracted = JSON.parse(cleaned);
  } catch (error) {
    throw new Error(`Could not parse tracker JSON: ${error.message}. Begins: ${cleaned.slice(0, 500)}`);
  }
}
if (!extracted || !Array.isArray(extracted.fights)) throw new Error('Tracker extraction has no fights array');

const norm = (name) =>
  String(name ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const surname = (name) => {
  const words = String(name || '').trim().split(/\s+/).filter((w) => !/^(jr|sr|ii|iii|iv)\.?$/i.test(w));
  return words[words.length - 1] || String(name || '');
};
const escapeHtml = (value) => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const METHOD = { KO_TKO: 'KO/TKO', SUBMISSION: 'SUB', DECISION: 'DEC' };

const card = request.card;
const warnings = [];

// Which card fighter a name refers to: exact, alias, or surname match.
function side(name, fight) {
  const n = norm(name);
  if (!n) return null;
  for (const key of ['a', 'b']) {
    const full = norm(fight[`fighter_${key}`]);
    const aliases = String(fight[`fighter_${key}_aliases`] || '').split(',').map(norm).filter(Boolean);
    if (n === full || aliases.includes(n)) return key;
  }
  const last = norm(surname(name));
  const matches = ['a', 'b'].filter((key) => norm(surname(fight[`fighter_${key}`])) === last);
  return matches.length === 1 ? matches[0] : null;
}

// The fighter a group of predictors favours, with that fighter's count and share.
function lean(stat, fight) {
  if (!stat || !stat.fighter) return null;
  const s = side(stat.fighter, fight);
  if (!s) {
    warnings.push(`fight ${fight.fight_order}: unknown fighter "${stat.fighter}"`);
    return null;
  }
  const { count, total, percent } = stat;
  const hasCounts = Number.isInteger(count) && Number.isInteger(total) && total > 0 && count >= 0 && count <= total;
  const share = hasCounts ? count / total : Number.isFinite(percent) ? percent / 100 : null;
  if (share === null || share < 0 || share > 1) return null;
  const other = s === 'a' ? 'b' : 'a';
  if (Math.abs(share - 0.5) < 1e-9) return { pick: '', count: hasCounts ? count : null, total: hasCounts ? total : null, share: 0.5 };
  const mine = share > 0.5;
  return {
    pick: fight[`fighter_${mine ? s : other}`],
    count: hasCounts ? (mine ? count : total - count) : null,
    total: hasCounts ? total : null,
    share: mine ? share : 1 - share,
  };
}

// The most-picked fighter and method; a tie at the top is a split. A vote may give only a percent.
function topMethod(votes, total, fight) {
  const resolved = (votes || [])
    .map((v) => ({ ...v, s: side(v.fighter, fight), count: Number.isInteger(v.count) ? v.count : null, percent: Number.isFinite(v.percent) ? v.percent : null }))
    .filter((v) => v.s && METHOD[v.method] && ((v.count ?? 0) > 0 || (v.count === null && (v.percent ?? 0) > 0)));
  if (resolved.length === 0) return null;
  const counted = resolved.some((v) => v.count !== null);
  const score = (v) => (counted ? v.count ?? 0 : v.percent);
  resolved.sort((x, y) => score(y) - score(x));
  const best = resolved[0];
  const tied = resolved.filter((v) => score(v) === score(best));
  const t = counted && Number.isInteger(total) && total >= best.count ? total : null;
  const amount = { count: counted ? best.count : null, total: t, percent: counted ? null : best.percent };
  if (tied.length > 1) {
    return { pick: '', method: '', ...amount, text: 'split: ' + tied.map((v) => `${surname(fight[`fighter_${v.s}`])} ${METHOD[v.method]}`).join(' / ') };
  }
  return { pick: fight[`fighter_${best.s}`], method: METHOD[best.method], ...amount, text: `${surname(fight[`fighter_${best.s}`])} ${METHOD[best.method]}` };
}

const byOrder = new Map(card.map((fight) => [Number(fight.fight_order), fight]));
const done = new Set();
const bouts = [];
for (const f of extracted.fights) {
  // The fight number if either fighter matches it; otherwise the one card bout either name matches.
  const named = (c) => Boolean(side(f.fighter_a, c) || side(f.fighter_b, c));
  let fight = byOrder.get(Number(f.fight_order));
  if (!fight || !named(fight)) {
    const matches = card.filter(named);
    fight = matches.length === 1 ? matches[0] : null;
  }
  if (!fight) {
    warnings.push(`no card bout for ${f.fighter_a} vs ${f.fighter_b}`);
    continue;
  }
  const order = Number(fight.fight_order);
  if (done.has(order)) continue;
  done.add(order);
  const favSide = side(f.odds_favourite, fight);
  bouts.push({
    fight,
    favourite: favSide ? fight[`fighter_${favSide}`] : '',
    channels: lean(f.channels, fight),
    best: lean(f.best_predictors, fight),
    fav: lean(f.best_favourite_predictors, fight),
    dog: lean(f.best_underdog_predictors, fight),
    mov: topMethod(f.best_mov, f.best_mov_total, fight),
    channelMov: topMethod(f.channel_methods, f.channel_methods_total, fight),
    note: String(f.note || '').trim(),
  });
}
if (bouts.length === 0) throw new Error(`Tracker extraction matched no card bouts. ${warnings.join('; ')}`.slice(0, 2000));
bouts.sort((x, y) => Number(x.fight.fight_order) - Number(y.fight.fight_order));

const fraction = (l) => (l.count !== null && l.total !== null ? `${l.count}/${l.total}` : `${Math.round(l.share * 100)}%`);
const leanText = (l) => (l ? (l.pick ? `${surname(l.pick)} ${fraction(l)}` : `split ${fraction(l)}`) : '–');
const movText = (m) =>
  m ? `${m.text}${m.total !== null ? ` ${m.count}/${m.total}` : m.count !== null ? ` (${m.count})` : ` ${Math.round(m.percent)}%`}` : '–';
const leanCell = (l, key) => (l ? (key === 'pick' ? l.pick || 'split' : key === 'share' ? Math.round(l.share * 1000) / 10 : l[key] ?? '') : '');

const extractedAt = new Date().toISOString();
const rows = bouts.map((b) => ({
  tracker_row_id: `${request.event_key}|${b.fight.bout_id || b.fight.fight_order}`,
  event_key: request.event_key,
  fight_order: b.fight.fight_order,
  bout_id: b.fight.bout_id || '',
  fighter_a: b.fight.fighter_a,
  fighter_b: b.fight.fighter_b,
  odds_favourite: b.favourite,
  channels_pick: leanCell(b.channels, 'pick'),
  channels_count: leanCell(b.channels, 'count'),
  channels_total: leanCell(b.channels, 'total'),
  channels_pct: leanCell(b.channels, 'share'),
  best_pick: leanCell(b.best, 'pick'),
  best_count: leanCell(b.best, 'count'),
  best_total: leanCell(b.best, 'total'),
  best_fav_pick: leanCell(b.fav, 'pick'),
  best_fav_count: leanCell(b.fav, 'count'),
  best_fav_total: leanCell(b.fav, 'total'),
  best_dog_pick: leanCell(b.dog, 'pick'),
  best_dog_count: leanCell(b.dog, 'count'),
  best_dog_total: leanCell(b.dog, 'total'),
  best_mov: b.mov ? movText(b.mov) : '',
  best_mov_pick: b.mov ? b.mov.pick || 'split' : '',
  best_mov_method: b.mov ? b.mov.method : '',
  channels_mov: b.channelMov ? movText(b.channelMov) : '',
  narrator_note: b.note,
  video_id: request.video_id,
  video_title: request.video_title,
  prompt_version: request.prompt_version,
  extracted_at: extractedAt,
}));

// Telegram: one block per bout; the headline says whether every group agrees.
const lines = [
  `<b>Predictions Tracker — ${escapeHtml(request.event_name)}</b>`,
  `<i>${escapeHtml(request.video_title)}</i>`,
  'Channels = all YouTube predictors · Best = best predictors · Fav/Dog = best favourite/underdog predictors · MoV = best method-of-victory predictors',
  '',
];
for (const b of bouts) {
  const picks = [b.channels, b.best, b.fav, b.dog, b.mov].filter(Boolean).map((l) => l.pick);
  const agreed = picks.length > 0 && picks.every((p) => p && p === picks[0]);
  const verdict = agreed ? `all on <b>${escapeHtml(surname(picks[0]))}</b>` : 'split';
  lines.push(`${b.fight.fight_order}. ${escapeHtml(b.fight.fighter_a)} vs ${escapeHtml(b.fight.fighter_b)} — ${verdict}`);
  lines.push(`   Channels ${escapeHtml(leanText(b.channels))}${b.channels ? ` (${Math.round(b.channels.share * 100)}%)` : ''} · Best ${escapeHtml(leanText(b.best))} · Fav ${escapeHtml(leanText(b.fav))} · Dog ${escapeHtml(leanText(b.dog))}`);
  lines.push(`   MoV ${escapeHtml(movText(b.mov))}${b.channelMov ? ` · channels ${escapeHtml(movText(b.channelMov))}` : ''}`);
}
const missing = card.filter((fight) => !done.has(Number(fight.fight_order))).map((fight) => fight.fight_order);
if (missing.length) lines.push('', `<i>Not covered in the video: fight ${missing.join(', ')}.</i>`);
const bets = (extracted.best_bets || []).filter((b) => b && b.fighter);
if (bets.length) {
  lines.push('', '<b>Tracker’s best bets</b>');
  for (const bet of bets) lines.push(`• ${escapeHtml(bet.fighter)}${bet.note ? ` — ${escapeHtml(bet.note)}` : ''}`);
}
const cost = Number(response?.usage?.cost);
lines.push('', `<i>Not counted as a capper. Saved to the Predictions Tracker tab${Number.isFinite(cost) ? ` · $${cost.toFixed(3)}` : ''}.</i>`);
if (request.spreadsheet_url) lines.push(`<a href="${escapeHtml(request.spreadsheet_url)}">Open spreadsheet</a>`);

const messages = [];
let current = '';
for (const line of lines) {
  if (current && current.length + line.length + 1 > 3800) {
    messages.push(current.trim());
    current = '';
  }
  current = current ? `${current}\n${line}` : line;
}
if (current.trim()) messages.push(current.trim());

return [
  {
    json: {
      video_id: request.video_id,
      spreadsheet_id: request.spreadsheet_id,
      prompt_version: request.prompt_version,
      model_name: response.model || request.openrouter_payload.model,
      cost_usd: Number.isFinite(cost) ? cost : null,
      bout_count: bouts.length,
      missing_fights: missing,
      warnings,
      rows,
      messages,
    },
  },
];
