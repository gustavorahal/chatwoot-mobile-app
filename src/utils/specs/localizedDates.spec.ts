import { getUnixTime } from 'date-fns';

import { LANGUAGES } from '@/constants';
import i18n from '@/i18n';
import { formatDate, formatListTime, unixTimestampToReadableTime } from '@/utils/dateTimeUtils';

// Months count from 0, in the time zone of the phone.
const at = (...parts: [number, number, number, number?, number?, number?]) =>
  getUnixTime(new Date(...parts));

const setNow = (...parts: [number, number, number, number?, number?, number?]) =>
  jest.useFakeTimers({ now: new Date(...parts) });

describe('dates in the language of the app', () => {
  beforeEach(() => {
    i18n.locale = 'pt_BR';
    setNow(2027, 0, 15, 14, 30);
  });

  afterEach(() => {
    i18n.locale = 'en';
    jest.useRealTimers();
  });

  it('shows the time of a message', () => {
    expect(unixTimestampToReadableTime(at(2027, 0, 15, 14, 30))).toBe('14:30');
    expect(unixTimestampToReadableTime(at(2027, 0, 15, 0, 5))).toBe('00:05');
    i18n.locale = 'en';
    expect(unixTimestampToReadableTime(at(2027, 0, 15, 14, 30))).toBe('02:30 PM');
    expect(unixTimestampToReadableTime(at(2027, 0, 15, 0, 5))).toBe('12:05 AM');
  });

  it('shows the day of a group of messages', () => {
    expect(formatDate(at(2027, 0, 15))).toBe('Hoje');
    expect(formatDate(at(2027, 0, 14))).toBe('Ontem');
    expect(formatDate(at(2026, 11, 31))).toBe('31 de dez. de 2026');
    i18n.locale = 'en';
    expect(formatDate(at(2026, 11, 31))).toBe('Dec 31, 2026');
  });

  it.each([
    ['a server clock that is ahead', at(2027, 0, 15, 14, 30, 45), 'agora'],
    ['59 seconds', at(2027, 0, 15, 14, 29, 1), 'agora'],
    ['1 minute', at(2027, 0, 15, 14, 29), '1 min'],
    ['59 minutes', at(2027, 0, 15, 13, 31), '59 min'],
    ['1 hour', at(2027, 0, 15, 13, 30), '1 h'],
    ['the start of today', at(2027, 0, 15), '14 h'],
    ['the end of yesterday', at(2027, 0, 14, 23, 59), 'ontem'],
    ['the start of yesterday', at(2027, 0, 14), 'ontem'],
    ['2 days ago', at(2027, 0, 13, 23, 59), '13/01'],
    ['last month, in another year', at(2026, 11, 5), '05/12'],
    ['more than a year ago', at(2026, 0, 15), '15/01/2026'],
  ])('shows %s in a list', (_case, time, expected) => {
    expect(formatListTime(time)).toBe(expected);
  });

  it('counts minutes across midnight', () => {
    setNow(2027, 0, 15, 0, 10);
    expect(formatListTime(at(2027, 0, 14, 23, 50))).toBe('20 min');
    expect(formatListTime(at(2027, 0, 14, 23, 0))).toBe('ontem');
  });

  it('keeps the English list times', () => {
    i18n.locale = 'en';
    expect(formatListTime(at(2027, 0, 15, 14, 30, 45))).toBe('now');
    expect(formatListTime(at(2027, 0, 15, 14, 25))).toBe('5m');
    expect(formatListTime(at(2027, 0, 15, 14, 25), true)).toBe('5m ago');
    expect(formatListTime(at(2027, 0, 13, 14, 0))).toBe('2d');
  });

  it.each(Object.keys(LANGUAGES))('can show every kind of date in %s', locale => {
    i18n.locale = locale;
    const twoDaysAgo = formatListTime(at(2027, 0, 13, 14, 0));
    expect(twoDaysAgo).toMatch(/^\d+\D+\d+\.?$|^2d$/);
    expect(twoDaysAgo).not.toContain('27');
    expect(formatListTime(at(2025, 0, 13))).toBeTruthy();
    expect(formatDate(at(2026, 11, 31))).toContain('26');
    expect(unixTimestampToReadableTime(at(2027, 0, 15, 14, 30))).toContain('30');
  });
});
