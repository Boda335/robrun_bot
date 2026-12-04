'use strict';

const { formatAmount, parseAmount, parseScheduledTime } = require('../src/core/formatters');

describe('shared amount formatting', () => {
  it.each([
    ['500', 500], ['20k', 20_000], ['500m', 500_000_000], ['1.5m', 1_500_000], ['1,250', 1250],
  ])('parses %s', (text, expected) => expect(parseAmount(text)).toBe(expected));
  it.each(['', 'abc', '-1m', '2x', '1.2.3m', '1e3', '1,2,3'])('rejects malformed amount %s', text => expect(() => parseAmount(text)).toThrow());
  it('formats amounts with English units by default', () => {
    expect(formatAmount(500_000)).toBe('500 k');
    expect(formatAmount(1_500_000)).toBe('1.5 m');
  });
});

describe('shared selling time parser', () => {
  const now = Date.UTC(2026, 0, 1, 8, 0);
  it.each([['30m', 30], ['2h', 120], ['1d', 1440]])('parses relative time %s', (text, minutesAhead) => {
    const parsed = parseScheduledTime(text, now, 'UTC');
    expect(parsed.unixSeconds).toBe(Math.ceil((now + minutesAhead * 60_000) / 1000));
    expect(parsed.relative).toBe(true);
  });
  it.each([['10pm', 22], ['10:30pm', 22.5], ['12pm', 12], ['10:30', 10.5]])('parses specific time %s in UTC', (text, hour) => {
    const parsed = parseScheduledTime(text, now, 'UTC');
    expect(parsed.unixSeconds).toBe((Date.UTC(2026, 0, 1) / 1000) + hour * 3600);
    expect(parsed.relative).toBe(false);
  });
  it('rejects past clock times and malformed expressions', () => {
    expect(() => parseScheduledTime('7am', now, 'UTC')).toThrow(/already passed/i);
    expect(() => parseScheduledTime('25pm', now, 'UTC')).toThrow();
    expect(() => parseScheduledTime('0m', now, 'UTC')).toThrow();
  });
});
