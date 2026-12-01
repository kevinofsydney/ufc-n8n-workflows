// OpenRouter credit check at 09:00 and 21:00 Sydney, as its own schedule did. scheduled: true keeps the
// scheduled notification rules (alert only when low).
const hour = $now.setZone('Australia/Sydney').hour;
return hour === 9 || hour === 21 ? [{ json: { scheduled: true } }] : [];
