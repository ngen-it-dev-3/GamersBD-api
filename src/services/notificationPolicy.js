const PROMOTIONAL_DAILY_LIMIT = 3;
const NOTIFICATION_TIME_ZONE = "Asia/Dhaka";
const NOTIFICATION_QUIET_HOURS = { start: 21, end: 8 };

const getDhakaParts = (date) => {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: NOTIFICATION_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(
    parts
      .filter(({ type }) => type !== "literal")
      .map(({ type, value }) => [type, Number(value)]),
  );
};

const dhakaLocalTimeToUtc = ({ year, month, day, hour = 0 }) =>
  new Date(Date.UTC(year, month - 1, day, hour - 6));

const getDhakaDayBounds = (date = new Date()) => {
  const { year, month, day } = getDhakaParts(date);
  return {
    start: dhakaLocalTimeToUtc({ year, month, day }),
    end: dhakaLocalTimeToUtc({ year, month, day: day + 1 }),
  };
};

const getDhakaDateKey = (date = new Date()) => {
  const { year, month, day } = getDhakaParts(date);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
};

const isQuietHours = (date = new Date()) => {
  const { hour } = getDhakaParts(date);
  return hour >= NOTIFICATION_QUIET_HOURS.start || hour < NOTIFICATION_QUIET_HOURS.end;
};

const getNextAllowedPromotionalTime = (date = new Date()) => {
  const { year, month, day } = getDhakaParts(date);
  const releaseDay = isQuietHours(date) && getDhakaParts(date).hour < 8
    ? day
    : day + 1;
  return dhakaLocalTimeToUtc({
    year,
    month,
    day: releaseDay,
    hour: NOTIFICATION_QUIET_HOURS.end,
  });
};

const getRetryDelayMs = (attempts) =>
  Math.min(60 * 60 * 1000, 30 * 1000 * 2 ** Math.max(0, attempts - 1));

module.exports = {
  getDhakaDayBounds,
  getDhakaDateKey,
  getNextAllowedPromotionalTime,
  getRetryDelayMs,
  isQuietHours,
  NOTIFICATION_QUIET_HOURS,
  NOTIFICATION_TIME_ZONE,
  PROMOTIONAL_DAILY_LIMIT,
};
