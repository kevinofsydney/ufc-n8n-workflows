// Choose the events to export.
// - Scheduled: the active event, plus events that started in the last 4 days (grades land after the card).
// - On demand: { event_key } for one event, { all: true } for every event with a spreadsheet.
//   { dry_run: true } builds the files without reading or writing GitHub.
let input = null;

try {
  input = $('Run On Demand').first().json || {};
} catch {
  // Scheduled run: the on-demand trigger did not fire.
}

const now = Date.now();
const events = $('Get Events')
  .all()
  .map((item) => item.json)
  .filter((event) => event.event_key && event.spreadsheet_id && event.event_datetime_local);

let chosen;

if (input?.all === true) {
  chosen = events;
} else if (input?.event_key) {
  chosen = events.filter((event) => event.event_key === input.event_key);
} else {
  chosen = events.filter((event) => {
    const hoursSinceStart = (now - Date.parse(event.event_datetime_local)) / 3600000;
    return event.active === true || (hoursSinceStart >= 0 && hoursSinceStart <= 96);
  });
}

return chosen.map((event) => ({ json: { ...event, dry_run: input?.dry_run === true } }));
