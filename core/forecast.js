// MỘT bộ công thức duy nhất cho mục tiêu / dự báo / khoảng thiếu. Mọi màn hình và Agent phải gọi file này.
// Đơn vị tiền: triệu đồng. Không tự suy đoán thể lệ: chỉ tính từ số đầu vào được truyền vào.
import { addDays, isWeekend, daysInMonth } from "./time.js";

const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const r1 = (v) => (v === null ? null : Math.round(v * 10) / 10);

/**
 * progress(): kết quả thực tế vs mục tiêu, tách rạch ròi:
 *  - actual        : thực đạt lũy kế (từ nguồn, kèm ngày dữ liệu)
 *  - forecast      : dự báo cuối kỳ, kèm `basis` ('bi' = số dự kiến do ảnh BI cung cấp; 'linear' = tốc độ bình quân × số ngày)
 *  - forecastLinear: luôn tính thêm để đối chiếu; `diverges` = true nếu lệch > 8% so với forecast
 *  - gap[level]    : khoảng thiếu tới từng mức (100% và mức phấn đấu, vd 130%)
 * elapsed = số ngày đã có số liệu (ví dụ ảnh "10/31 ngày" => 10).
 */
export function progress({ actual, target, elapsed, total, biForecast = null, levels = [100, 130] }) {
  const a = num(actual), t = num(target), el = num(elapsed), tot = num(total), bf = num(biForecast);
  const issues = [];
  if (a === null) issues.push("thiếu thực đạt");
  if (t === null || t <= 0) issues.push("thiếu mục tiêu");
  if (el === null || tot === null || el < 0 || tot <= 0 || el > tot) issues.push("số ngày không hợp lệ");
  if (issues.length) return { ok: false, issues };

  const pace = el > 0 ? a / el : null;                  // bình quân/ngày đã qua
  const forecastLinear = pace !== null ? pace * tot : null;
  const basis = bf !== null ? "bi" : "linear";
  const forecast = bf !== null ? bf : forecastLinear;
  const diverges = forecast !== null && forecastLinear !== null && forecast > 0 && Math.abs(forecast - forecastLinear) / forecast > 0.08;
  const left = Math.max(0, tot - el);
  const gap = {};
  for (const L of levels) gap[L] = Math.max(0, (t * L) / 100 - a);
  const out = {
    ok: true, actual: a, target: t, pct: r1((a * 100) / t),
    elapsed: el, total: tot, daysLeft: left,
    pace: r1(pace), forecast: r1(forecast), forecastBasis: basis, forecastLinear: r1(forecastLinear),
    forecastPct: forecast === null ? null : r1((forecast * 100) / t),
    diverges, gap: Object.fromEntries(Object.entries(gap).map(([k, v]) => [k, r1(v)])),
    // Câu giải thích bắt buộc hiển thị cạnh số dự báo, tránh hiểu nhầm "421/ngày × 31 ≠ dự kiến"
    forecastNote: basis === "bi"
      ? `Dự báo theo mô hình của BI (không phải bình quân × số ngày).${diverges ? ` Bình quân hiện tại cho ${r1(forecastLinear)}.` : ""}`
      : "Dự báo = bình quân/ngày đã qua × số ngày của kỳ (mô hình cơ sở, chưa tính mùa vụ).",
  };
  out.status = a >= t ? "achieved" : out.forecastPct !== null && out.forecastPct >= 100 ? "on_track" : out.forecastPct !== null && out.forecastPct >= 90 ? "watch" : "at_risk";
  return out;
}

/**
 * Trọng số từng ngày còn lại. Mô hình cơ sở minh bạch: cuối tuần × weekendFactor, nhân theo số người đi ca nếu có lịch ca.
 * Trả kèm `assumptions` để hiển thị.
 */
export function dayWeights({ fromDate, toDate, staffPerDay = null, weekendFactor = 1.0 }) {
  const days = [];
  for (let d = fromDate; d <= toDate; d = addDays(d, 1)) {
    let w = isWeekend(d) ? weekendFactor : 1;
    if (staffPerDay) { const s = staffPerDay[d]; if (s !== undefined) w *= s; }
    days.push({ date: d, weight: w });
  }
  const assumptions = [];
  assumptions.push(weekendFactor === 1 ? "Chưa có hệ số cuối tuần: các ngày coi như bằng nhau." : `Cuối tuần × ${weekendFactor} (giả định, cần xác nhận bằng số liệu lịch sử).`);
  assumptions.push(staffPerDay ? "Có nhân theo số nhân viên đi ca từng ngày." : "Chưa có lịch ca: không điều chỉnh theo nhân sự.");
  assumptions.push("Chưa xét nguồn hàng, nguồn khách, chương trình bán (chưa có dữ liệu).");
  return { days, assumptions };
}

/** Chia khoảng thiếu theo trọng số ngày. Tổng các ngày luôn = gap (không lệch làm tròn). */
export function requiredPerDay(gap, weighted) {
  const sum = weighted.days.reduce((s, d) => s + d.weight, 0);
  if (!(gap > 0)) return { perDay: weighted.days.map((d) => ({ date: d.date, need: 0 })), assumptions: weighted.assumptions };
  if (!(sum > 0)) return { perDay: [], assumptions: [...weighted.assumptions, "Không còn ngày bán nào trong kỳ."], impossible: true };
  let acc = 0;
  const perDay = weighted.days.map((d, i) => {
    const need = i === weighted.days.length - 1 ? Math.round((gap - acc) * 10) / 10 : Math.round(((gap * d.weight) / sum) * 10) / 10;
    acc += need; return { date: d.date, need };
  });
  return { perDay, assumptions: weighted.assumptions };
}

/**
 * Xếp ưu tiên môn thi đua: chỉ dùng tiêu chí khai báo; trả điểm + lý do để truy ngược.
 * Mỗi môn: {id,name,gap,value(điểm/giá trị),probability(0..1 hoặc null),mandatory,daysLeft}
 */
export function rankContests(items) {
  return items.map((c) => {
    const reasons = [];
    let bucket;
    if (c.achieved) { bucket = "hold"; reasons.push("Đã đạt: giữ"); }
    else if (c.probability !== null && c.probability !== undefined && c.probability < 0.15) { bucket = "risk"; reasons.push("Khả năng đạt thấp (<15%)"); }
    else if (c.mandatory) { bucket = "push"; reasons.push("Điều kiện bắt buộc"); }
    else { bucket = "push"; reasons.push("Còn khả năng đạt"); }
    const p = c.probability ?? 0.5;
    const score = c.achieved ? 0 : (c.value ?? 1) * p / Math.max(1, (c.gap ?? 1));
    if (c.probability === null || c.probability === undefined) reasons.push("Chưa có dữ liệu xác suất: dùng 50% làm giả định");
    return { ...c, bucket, score: Math.round(score * 1000) / 1000, reasons };
  }).sort((x, y) => (x.bucket === "risk") - (y.bucket === "risk") || y.score - x.score);
}

export { daysInMonth };
