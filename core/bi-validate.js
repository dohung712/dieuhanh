// Kiểm soát số liệu đọc từ ảnh BI. Kết quả OCR luôn là 'ocr_unverified' cho tới khi người có quyền xác nhận.
import { daysInMonth } from "./time.js";

const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));

/** Khóa nhận diện trùng: cùng đơn vị + kênh + ngày dữ liệu + số lũy kế */
export function dedupeKey(r) { return [r.store, r.channel, r.dataThrough, num(r.dtQd)].join("|"); }

/**
 * validate(record, ctx)
 *  record: {store, channel, month, dataThrough, capturedAt, elapsed, total, dtQd, target, pctTarget, forecast, fileHash}
 *  ctx   : {seenKeys:Set, seenHashes:Set, prevConfirmed: {dataThrough, dtQd} | null, now: Date}
 * Trả {status:'ok'|'duplicate'|'quarantine', issues:[{code,msg,severity}]}
 *  - 'duplicate'  : bỏ qua, không ghi
 *  - 'quarantine' : vào hàng chờ xử lý, KHÔNG được ghi đè số đã xác nhận
 *  - 'ok'         : được ghi với trạng thái xác nhận 'ocr_unverified'
 */
export function validate(r, ctx = {}) {
  const issues = [];
  const add = (code, msg, severity = "block") => issues.push({ code, msg, severity });
  const dt = num(r.dtQd), tg = num(r.target), el = num(r.elapsed), tot = num(r.total), fc = num(r.forecast), pct = num(r.pctTarget);

  if (ctx.seenHashes?.has(r.fileHash)) return { status: "duplicate", issues: [{ code: "dup_file", msg: "Ảnh trùng (cùng nội dung)", severity: "info" }] };
  if (ctx.seenKeys?.has(dedupeKey(r))) return { status: "duplicate", issues: [{ code: "dup_data", msg: "Đã có số cùng ngày và cùng giá trị", severity: "info" }] };

  for (const [k, v] of Object.entries({ dtQd: dt, target: tg, elapsed: el, total: tot })) if (v === null) add("missing_" + k, `Thiếu ${k}`);
  if (!r.dataThrough) add("missing_date", "Không xác định được ngày số liệu");
  if (!r.month) add("missing_month", "Không xác định được tháng");

  if (!issues.length) {
    if (dt < 0 || tg <= 0) add("range", "Doanh thu âm hoặc target ≤ 0");
    if (el > tot || el < 1) add("days", "Số ngày đã qua không hợp lệ");
    if (r.month && tot !== daysInMonth(r.month)) add("days_month", `Ảnh ghi ${tot} ngày nhưng tháng ${r.month} có ${daysInMonth(r.month)} ngày`);
    if (r.month && r.dataThrough && r.dataThrough.slice(0, 7) !== r.month) add("month_mismatch", "Ngày số liệu không thuộc tháng của ảnh");
    if (r.dataThrough && el && Number(r.dataThrough.slice(8, 10)) !== el) add("elapsed_vs_date", `Ngày số liệu (${r.dataThrough}) không khớp số ngày đã qua (${el})`, "warn");
    if (pct !== null && Math.abs((dt * 100) / tg - pct) > Math.max(1, pct * 0.02)) add("pct_mismatch", `% HT ảnh ghi ${pct}% nhưng DT/target = ${(dt * 100 / tg).toFixed(1)}%`);
    if (fc !== null && fc < dt) add("forecast_lt_actual", "Dự kiến nhỏ hơn thực đạt");
    if (fc !== null && fc > (dt / el) * tot * 2.5) add("forecast_huge", "Dự kiến lớn bất thường so với tốc độ bán");
    if (r.capturedAt && r.dataThrough) {
      const lag = (Date.parse(r.capturedAt) - Date.parse(r.dataThrough + "T00:00:00Z")) / 864e5;
      if (lag > 3) add("stale", `Ảnh chụp sau ngày số liệu ${Math.floor(lag)} ngày`, "warn");
    }
    const p = ctx.prevConfirmed;
    if (p && p.dataThrough <= r.dataThrough && dt < p.dtQd) add("regress", `Lũy kế giảm so với số đã xác nhận (${p.dtQd} → ${dt})`);
    if (p && p.dtQd > 0 && (dt / p.dtQd > 20 || dt / p.dtQd < 0.05) && r.dataThrough >= p.dataThrough) add("unit", "Chênh quá lớn so với số trước: nghi sai đơn vị tiền");
    if (p && p.dataThrough > r.dataThrough) add("older", "Ảnh cũ hơn số đã xác nhận: không dùng làm số hiện tại", "warn");
  }
  const blocking = issues.some((i) => i.severity === "block");
  return { status: blocking ? "quarantine" : "ok", issues, confirmation: "ocr_unverified" };
}

/** Quy tắc ghi: số đã xác nhận không bị ghi đè bởi số kém tin cậy */
export function decideWrite(existing, candidate, verdict) {
  if (verdict.status === "duplicate") return { action: "skip", reason: "trùng" };
  if (verdict.status === "quarantine") return { action: "queue", reason: "nghi sai: chờ người có quyền xử lý" };
  if (existing?.confirmation === "confirmed" && candidate.dataThrough <= existing.dataThrough) return { action: "queue", reason: "không ghi đè số đã xác nhận bằng số OCR cùng/ngược ngày" };
  return { action: "write", reason: "ok", confirmation: "ocr_unverified" };
}

/** Trộn nhiều kênh: từ chối trộn khác ngày mà không báo */
export function combineChannels(rows) {
  const dates = [...new Set(rows.map((r) => r.dataThrough))];
  return { mixedDates: dates.length > 1, dates, warning: dates.length > 1 ? `Các kênh có ngày số liệu khác nhau: ${dates.join(", ")}` : null };
}
