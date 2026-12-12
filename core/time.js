// Múi giờ cố định Asia/Ho_Chi_Minh (UTC+7, không có giờ mùa hè). Mọi nơi dùng chung file này.
export const TZ = "Asia/Ho_Chi_Minh";
const OFFSET_MS = 7 * 3600e3;

/** Date -> {date:'YYYY-MM-DD', hour, minute, dow(0=CN)} theo giờ VN */
export function vn(d = new Date()) {
  const t = new Date((d instanceof Date ? d.getTime() : Date.parse(d)) + OFFSET_MS);
  return { date: t.toISOString().slice(0, 10), hour: t.getUTCHours(), minute: t.getUTCMinutes(), dow: t.getUTCDay(), month: t.toISOString().slice(0, 7) };
}
/** 'YYYY-MM-DD' + 'HH:MM' (giờ VN) -> Date (UTC instant) */
export function atVn(date, hhmm = "00:00") {
  return new Date(Date.parse(`${date}T${hhmm}:00Z`) - OFFSET_MS);
}
export function daysInMonth(month /* 'YYYY-MM' */) {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}
export function addDays(date, n) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
}
export function dowOf(date) { return new Date(`${date}T00:00:00Z`).getUTCDay(); }
export function isWeekend(date) { const d = dowOf(date); return d === 0 || d === 6; }
/** Giờ yên lặng [from,to) theo giờ VN, hỗ trợ qua nửa đêm, vd 22:00–06:30 */
export function inQuietHours(now, quiet = { from: "22:00", to: "06:30" }) {
  const { hour, minute } = vn(now);
  const cur = hour * 60 + minute;
  const [fh, fm] = quiet.from.split(":").map(Number), [th, tm] = quiet.to.split(":").map(Number);
  const f = fh * 60 + fm, t = th * 60 + tm;
  return f <= t ? cur >= f && cur < t : cur >= f || cur < t;
}
