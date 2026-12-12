// Báo cáo tự động bằng QUY TẮC XÁC ĐỊNH (không cần AI). Tách rõ "Dữ kiện" (có nguồn) và "Nhận định" (quy tắc, có thể sai).
import { progress } from "./forecast.js";
import { flags } from "./task.js";
import { vn } from "./time.js";

export const fmtNum = (v, d = 0) => (v === null || v === undefined ? "—" : new Intl.NumberFormat("vi-VN", { maximumFractionDigits: d, minimumFractionDigits: d }).format(v));
export const fmtMoney = (v) => (v === null || v === undefined ? "—" : `${fmtNum(v)} triệu`);
export const fmtPct = (v) => (v === null || v === undefined ? "—" : `${fmtNum(v, 1)}%`);
export const fmtDate = (d) => (d ? d.slice(8, 10) + "/" + d.slice(5, 7) : "—");
export function fmtTime(iso) { if (!iso) return "—"; const v = vn(new Date(iso)); return `${v.date.slice(8, 10)}/${v.date.slice(5, 7)} ${String(v.hour).padStart(2, "0")}:${String(v.minute).padStart(2, "0")}`; }

/** Độ mới của dữ liệu so với hôm nay (giờ VN). Số liệu "đến hết ngày D" bình thường là hôm qua. */
export function freshness(dataThrough, now = new Date()) {
  if (!dataThrough) return { level: "missing", label: "Chưa có số liệu", days: null };
  const today = vn(now).date, lag = Math.round((Date.parse(today) - Date.parse(dataThrough)) / 864e5);
  if (lag <= 1) return { level: "ok", label: `Mới (đến hết ${fmtDate(dataThrough)})`, days: lag };
  if (lag <= 3) return { level: "warn", label: `Cũ ${lag} ngày (đến hết ${fmtDate(dataThrough)})`, days: lag };
  return { level: "bad", label: `Quá cũ ${lag} ngày (đến hết ${fmtDate(dataThrough)})`, days: lag };
}

/** Tổng hợp nhiều kênh: chỉ cộng khi cùng ngày số liệu; khác ngày thì báo, không trộn ngầm. */
export function rollup(metrics) {
  const dates = [...new Set(metrics.map((m) => m.dataThrough))];
  const per = metrics.map((m) => ({ ...m, p: progress({ actual: m.actual, target: m.target, elapsed: m.elapsed, total: m.total, biForecast: m.forecastBi }) }));
  const bad = per.filter((x) => !x.p.ok);
  if (!per.length || bad.length) return { ok: false, per, issues: bad.length ? bad.map((b) => `${b.channel}: ${b.p.issues.join(", ")}`) : ["chưa có số liệu"] };
  const allBi = per.every((x) => x.p.forecastBasis === "bi");
  const sum = (f) => per.reduce((s, x) => s + f(x), 0);
  const total = progress({
    actual: sum((x) => x.actual), target: sum((x) => x.target), elapsed: Math.min(...per.map((x) => x.elapsed)), total: per[0].total,
    biForecast: allBi ? sum((x) => x.p.forecast) : null,
  });
  return { ok: true, per, total, mixedDates: dates.length > 1, dates, dataThrough: dates.sort().pop(), unverified: per.some((x) => x.confirmation !== "confirmed") };
}

/** Báo cáo đầu ngày: trả khối cấu trúc để giao diện và Telegram dùng chung */
export function dailyBrief({ storeName, metrics, tasks, now = new Date(), generatedAt = now }) {
  const roll = rollup(metrics), facts = [], judgments = [];
  if (roll.ok) {
    const t = roll.total;
    facts.push(`Thực đạt ${fmtMoney(t.actual)} / mục tiêu ${fmtMoney(t.target)} (${fmtPct(t.pct)}), số liệu đến hết ${fmtDate(roll.dataThrough)}.`);
    facts.push(`Dự báo cuối kỳ ${fmtMoney(t.forecast)} (${fmtPct(t.forecastPct)} mục tiêu). ${t.forecastNote}`);
    facts.push(`Khoảng thiếu: ${fmtMoney(t.gap[100])} tới 100%, ${fmtMoney(t.gap[130])} tới mức phấn đấu 130%.`);
    if (roll.unverified) facts.push("Lưu ý: có số đọc từ ảnh BI chưa được người có quyền xác nhận.");
    if (roll.mixedDates) judgments.push(`Các kênh có ngày số liệu khác nhau (${roll.dates.join(", ")}): tổng chỉ mang tính tham khảo.`);
    judgments.push(t.status === "achieved" ? "Đã đạt mục tiêu tháng." : t.status === "on_track" ? "Theo dự báo hiện tại sẽ đạt mục tiêu 100%." : t.status === "watch" ? "Dự báo thấp hơn mục tiêu dưới 10%: cần theo dõi." : "Dự báo thấp hơn mục tiêu trên 10%: cần can thiệp.");
  } else facts.push(`Chưa tính được kết quả: ${roll.issues.join("; ")}.`);
  const open = tasks.filter((x) => !["passed", "cancelled"].includes(x.state));
  const overdue = open.filter((x) => flags(x, now).includes("overdue"));
  facts.push(`Công việc: ${open.length} đang mở, ${overdue.length} quá hạn, ${tasks.filter((x) => x.state === "submitted" || x.state === "reviewing").length} chờ kiểm tra.`);
  return { title: `Báo cáo đầu ngày · ${storeName}`, generatedAt: generatedAt.toISOString(), facts, judgments, source: "Quy tắc xác định (không dùng AI)" };
}
