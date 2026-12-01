// The fight-week card check and grading run every second hour (even hours, Sydney time), as their own
// 2-hour schedules did. An empty item makes 7. Grade Picks behave as a scheduled run, not a /grade request.
return $now.setZone('Australia/Sydney').hour % 2 === 0 ? [{ json: {} }] : [];
