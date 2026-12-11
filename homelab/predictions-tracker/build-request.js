// Build the OpenRouter request that reads a UFC Predictions Tracker transcript.
// The model only transcribes the numbers the narrator states; parse-extraction.js works out
// which fighter each group of predictors favours.
const video = $('Select Tracker Video').first().json;
const event = $('Get Active Event').first().json;

const parts = $('Read Transcript Rows')
  .all()
  .map((item) => item.json)
  .filter((row) => String(row.video_id || '').trim() === video.video_id && String(row.transcript_text || '').trim())
  .sort((a, b) => Number(a.part_number || 1) - Number(b.part_number || 1));
if (parts.length === 0) throw new Error(`No transcript rows for tracker video ${video.video_id}`);
const transcript = parts.map((row) => String(row.transcript_text).trim()).join('\n\n');

const card = $('Read Fight Card')
  .all()
  .map((item) => item.json)
  .filter((row) => row.fighter_a && row.fighter_b)
  .sort((a, b) => Number(a.fight_order || 999) - Number(b.fight_order || 999));
if (card.length === 0) throw new Error('The Fight Card tab is empty');

const cardContext = card
  .map((fight) =>
    [
      `Fight ${fight.fight_order}: ${fight.fighter_a} vs ${fight.fighter_b}`,
      fight.fighter_a_aliases ? `  ${fight.fighter_a} aliases: ${fight.fighter_a_aliases}` : null,
      fight.fighter_b_aliases ? `  ${fight.fighter_b} aliases: ${fight.fighter_b_aliases}` : null,
      fight.weight_class ? `  Weight class: ${fight.weight_class}` : null,
    ]
      .filter(Boolean)
      .join('\n')
  )
  .join('\n');

const SYSTEM_PROMPT = `You read the transcript of a "UFC Predictions Tracker" YouTube video. The narrator makes no picks of their own. For each bout they report statistics gathered from many YouTube prediction channels. Return one JSON object matching the schema.

For every bout the narrator covers, record only numbers the narrator states:
- channels: winner picks by all YouTube prediction channels ("picked by 68 out of 78 channels").
- best_predictors: picks by "the best predictors".
- best_favourite_predictors: picks by "the best favorite predictors".
- best_underdog_predictors: picks by "the best underdog predictors".
- channel_methods: method-of-victory predictions by all channels: one entry per fighter and method the narrator gives a count for, plus channel_methods_total when a total is stated ("24 out of 54").
- best_mov: method-of-victory picks by "the best method of victory predictors" (also "best MoV predictors"): one entry per fighter and method with a stated count, plus best_mov_total.

Rules:
- Use the exact fighter names from the fight card below, even when the transcript misspells them ("Chanel Dyer" is "Shanelle Dyer"). fight_order is the card's fight number.
- A stat object records the fighter the narrator's number is about, and that number. "The underdog Hill is picked by the best underdog predictors three out of eight" is {fighter: "Angela Hill", count: 3, total: 8}. Do not convert it to the other fighter.
- "All but one ... seven out of eight" is count 7, total 8. "All of them, six out of six" is 6 of 6. "100%" or "all of them" with no count: percent 100, count and total null.
- When one sentence covers several groups ("they pick him all but one for seven out of eight, five out of six and seven out of eight" after naming the best predictors and the best favorite and underdog predictors), give each group its own numbers in that order.
- If a percentage is stated, put it in percent as a number (87.5). Otherwise percent is null.
- If the narrator gives no number for a group in a bout, set fighter to "" and count, total and percent to null.
- A method entry with no count ("all of the best method of victory predictors pick his KO/TKO") has count null and percent 100.
- Methods: KO_TKO (KO, TKO, "KO Tokyo", knockout), SUBMISSION, DECISION ("goes to the scorecards", "goes the distance"). Leave out methods with zero or no stated count.
- odds_favourite is the betting favourite the narrator names ("" if not stated).
- note: one short sentence with the narrator's conclusion for the bout, in your own words ("" if none).
- best_bets: the fighters in the narrator's "best betting opportunities" section, in order, each with a short note on the suggested bet. Empty array if there is no such section.
- Leave out bouts the narrator does not cover. Never invent numbers.`;

const stat = {
  type: 'object',
  properties: {
    fighter: { type: 'string' },
    count: { type: ['integer', 'null'] },
    total: { type: ['integer', 'null'] },
    percent: { type: ['number', 'null'] },
  },
  required: ['fighter', 'count', 'total', 'percent'],
  additionalProperties: false,
};
const methodVote = {
  type: 'object',
  properties: {
    fighter: { type: 'string' },
    method: { type: 'string', enum: ['KO_TKO', 'SUBMISSION', 'DECISION'] },
    count: { type: ['integer', 'null'] },
    percent: { type: ['number', 'null'] },
  },
  required: ['fighter', 'method', 'count', 'percent'],
  additionalProperties: false,
};
const SCHEMA = {
  type: 'object',
  properties: {
    fights: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          fight_order: { type: 'integer' },
          fighter_a: { type: 'string' },
          fighter_b: { type: 'string' },
          odds_favourite: { type: 'string' },
          channels: stat,
          best_predictors: stat,
          best_favourite_predictors: stat,
          best_underdog_predictors: stat,
          channel_methods: { type: 'array', items: methodVote },
          channel_methods_total: { type: ['integer', 'null'] },
          best_mov: { type: 'array', items: methodVote },
          best_mov_total: { type: ['integer', 'null'] },
          note: { type: 'string' },
        },
        required: [
          'fight_order', 'fighter_a', 'fighter_b', 'odds_favourite', 'channels', 'best_predictors',
          'best_favourite_predictors', 'best_underdog_predictors', 'channel_methods', 'channel_methods_total',
          'best_mov', 'best_mov_total', 'note',
        ],
        additionalProperties: false,
      },
    },
    best_bets: {
      type: 'array',
      items: {
        type: 'object',
        properties: { fighter: { type: 'string' }, note: { type: 'string' } },
        required: ['fighter', 'note'],
        additionalProperties: false,
      },
    },
  },
  required: ['fights', 'best_bets'],
  additionalProperties: false,
};

const userMessage = `Event: ${event.event_name}
Video: ${video.video_title}

Fight card:
${cardContext}

Transcript:
${transcript}`;

const MODEL = 'openai/gpt-6-luna-pro';
return [
  {
    json: {
      ...video,
      event_key: event.event_key,
      event_name: event.event_name,
      spreadsheet_id: event.spreadsheet_id,
      spreadsheet_url: event.spreadsheet_url,
      card,
      input_characters: transcript.length,
      openrouter_payload: {
        model: MODEL,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userMessage },
        ],
        max_tokens: 16000,
        stream: false,
        // Same models and price ceiling as workflow 3's extraction.
        models: [MODEL, 'deepseek/deepseek-v4.1-flash-1017'],
        provider: { max_price: { completion: 0.66 }, require_parameters: true, allow_fallbacks: true },
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'ufc_predictions_tracker', strict: true, schema: SCHEMA },
        },
      },
    },
  },
];
