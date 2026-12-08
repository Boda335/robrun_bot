'use strict';

const AMOUNT_PATTERN = /^(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+)\s*([kmb])?$/i;

function parseAmount(input) {
  const raw = String(input ?? '').trim();
  const match = AMOUNT_PATTERN.exec(raw);
  if (!match) throw new Error('Enter a valid amount, such as 500, 500k, or 1.5m.');
  const text = raw.replace(/,/g, '');
  const numeric = Number(text.replace(/[kmb]$/i, '').trim());
  const scale = { k: 1e3, m: 1e6, b: 1e9 }[String(match[1] || '').toLowerCase()] || 1;
  const value = numeric * scale;
  if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
    throw new Error('The amount must be a valid positive number.');
  }
  return value;
}

function trimDecimal(value) {
  return value.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
}

function formatAmount(amount, locale = 'en') {
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) return '—';
  const unit = [[1e9, 'b'], [1e6, 'm'], [1e3, 'k']];
  const found = unit.find(([threshold]) => value >= threshold);
  return found ? `${trimDecimal(value / found[0])} ${found[1]}` : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(value);
}

function zonedParts(epochMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(epochMs));
  return Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
}

function localTimeToEpoch({ year, month, day, hour, minute }, timeZone) {
  // Resolve the IANA zone offset iteratively, then verify the wall clock. The
  // verification rejects local times skipped by a daylight-saving transition.
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let candidate = targetUtc;
  for (let pass = 0; pass < 4; pass++) {
    const local = zonedParts(candidate, timeZone);
    const localAsUtc = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second);
    candidate = targetUtc - (localAsUtc - candidate);
  }
  const resolved = zonedParts(candidate, timeZone);
  if (resolved.year !== year || resolved.month !== month || resolved.day !== day || resolved.hour !== hour || resolved.minute !== minute) {
    throw new Error('That time does not exist in the selected time zone because of a daylight saving time change.');
  }
  return candidate;
}

function parseScheduledTime(input, now = Date.now(), timeZone = 'Africa/Cairo') {
  const text = String(input ?? '').trim().toLowerCase().replace(/\s+/g, '');
  if (!text) throw new Error('Enter a valid selling time.');
  // Validate the configured IANA timezone before either parsing branch.
  zonedParts(now, timeZone);

  const relative = /^(\d+(?:\.\d+)?)(m|h|d)$/.exec(text);
  if (relative) {
    const amount = Number(relative[1]);
    const multiplier = { m: 60_000, h: 3_600_000, d: 86_400_000 }[relative[2]];
    const epochMs = now + amount * multiplier;
    if (!Number.isFinite(epochMs) || amount <= 0) throw new Error('A relative duration must be greater than zero.');
    return { epochMs, unixSeconds: Math.ceil(epochMs / 1000), input: text, timeZone, relative: true };
  }

  let hour;
  let minute;
  let clock = /^(\d{1,2})(?::([0-5]\d))?(am|pm)$/.exec(text);
  if (clock) {
    hour = Number(clock[1]);
    minute = Number(clock[2] || 0);
    if (hour < 1 || hour > 12) throw new Error('Enter a valid 12-hour time, such as 10pm or 10:30pm.');
    hour = (hour % 12) + (clock[3] === 'pm' ? 12 : 0);
  } else {
    clock = /^(\d{1,2}):([0-5]\d)$/.exec(text);
    if (!clock) throw new Error('Invalid time format. Use 30m, 2h, 10pm, or 08:30.');
    hour = Number(clock[1]);
    minute = Number(clock[2]);
    if (hour > 23) throw new Error('The hour must be between 00 and 23.');
  }

  const today = zonedParts(now, timeZone);
  const epochMs = localTimeToEpoch({ year: today.year, month: today.month, day: today.day, hour, minute }, timeZone);
  if (epochMs <= now) throw new Error('That time has already passed today. Use a relative duration or choose a later time.');
  return { epochMs, unixSeconds: Math.ceil(epochMs / 1000), input: text, timeZone, relative: false };
}

module.exports = { formatAmount, parseAmount, parseScheduledTime };
