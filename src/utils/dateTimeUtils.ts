import {
  fromUnixTime,
  formatDistanceToNow,
  isSameDay,
  isYesterday,
  format,
  differenceInDays,
  differenceInHours,
  differenceInMinutes,
  differenceInYears,
} from 'date-fns';
import i18n from '@/i18n';
import { UnixTimestamp } from '@/types';
import { formatDayAndMonth, formatInAppLanguage, getDateLocale } from './dateLocale';

// The clock of the server can be slightly ahead of the clock of the phone.
const fromPastUnixTime = (time: UnixTimestamp) =>
  new Date(Math.min(fromUnixTime(time).getTime(), Date.now()));

export const formatRelativeTime = (time: number) => {
  return formatDistanceToNow(fromPastUnixTime(time), { addSuffix: true });
};

export const formatTimeToShortForm = (time: string, withAgo = false) => {
  const suffix = withAgo ? ' ago' : '';
  const timeMappings: { [key: string]: string } = {
    'less than a minute ago': 'now',
    'a minute ago': `1m${suffix}`,
    'an hour ago': `1h${suffix}`,
    'a day ago': `1d${suffix}`,
    'a month ago': `1mo${suffix}`,
    'a year ago': `1y${suffix}`,
  };
  // Check if the time string is one of the specific cases
  if (timeMappings[time]) {
    return timeMappings[time];
  }
  const convertToShortTime = time
    .replace(/about|over|almost|/g, '')
    .replace(' minute ago', `m${suffix}`)
    .replace(' minutes ago', `m${suffix}`)
    .replace(' hour ago', `h${suffix}`)
    .replace(' hours ago', `h${suffix}`)
    .replace(' day ago', `d${suffix}`)
    .replace(' days ago', `d${suffix}`)
    .replace(' month ago', `mo${suffix}`)
    .replace(' months ago', `mo${suffix}`)
    .replace(' year ago', `y${suffix}`)
    .replace(' years ago', `y${suffix}`);
  return convertToShortTime;
};

/** The time of a list row, kept short to leave room for the name. */
export const formatListTime = (time: UnixTimestamp, withAgo = false) => {
  const locale = getDateLocale();
  if (!locale) return formatTimeToShortForm(formatRelativeTime(time), withAgo);

  const now = new Date();
  const date = fromPastUnixTime(time);
  const minutes = differenceInMinutes(now, date);
  if (minutes < 1) return i18n.t('RELATIVE_TIME.NOW');
  if (minutes < 60) return i18n.t('RELATIVE_TIME.MINUTES', { count: minutes });
  if (isSameDay(date, now)) {
    return i18n.t('RELATIVE_TIME.HOURS', { count: differenceInHours(now, date) });
  }
  if (isYesterday(date)) return i18n.t('CONVERSATION.YESTERDAY').toLowerCase();
  return differenceInYears(now, date) < 1
    ? formatDayAndMonth(date, locale)
    : format(date, 'P', { locale });
};

export const formatDate = (date: UnixTimestamp) => {
  const dateObj = fromUnixTime(date);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);

  if (isSameDay(dateObj, today)) {
    return i18n.t('CONVERSATION.TODAY');
  }
  if (isSameDay(dateObj, yesterday)) {
    return i18n.t('CONVERSATION.YESTERDAY');
  }
  return formatInAppLanguage(dateObj, 'MMM dd, yyyy', 'PP');
};

export const unixTimestampToReadableTime = (unixTimestamp: number) =>
  formatInAppLanguage(fromUnixTime(unixTimestamp), 'hh:mm a', 'p');

export const getDayDifferenceFromNow = (now: Date, timestampInSeconds: UnixTimestamp) => {
  return differenceInDays(now, fromUnixTime(timestampInSeconds));
};

export const hasOneDayPassed = (timestamp: UnixTimestamp) => {
  if (!timestamp) return true;
  return getDayDifferenceFromNow(new Date(), timestamp) >= 1;
};

export const messageStamp = ({
  time,
  dateFormat = 'h:mm a',
}: {
  time: number;
  dateFormat?: string;
}) => {
  const unixTime = fromUnixTime(time);
  return format(unixTime, dateFormat);
};
