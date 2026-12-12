// Một việc = một luồng nhắc. Nhắc lần 2 KHÔNG tạo việc mới. Chống trùng bằng khóa xác định.
import { inQuietHours } from "./time.js";

export const DEFAULT_CFG = {
  preDueMin: 60,              // nhắc trước hạn
  overdueRepeatMin: 45,       // lặp lại khi quá hạn
  maxReminders: 3,            // trần số lần nhắc tới nhân viên
  escalateAfterMin: 60,       // quá hạn bao lâu thì chuyển cấp
  quiet: { from: "22:00", to: "06:30" },
  urgentBypassQuiet: false,
};
const STAGE_ACTIONS = {
  pre_due: ["Bắt đầu"], due: ["Nộp kết quả"], overdue: ["Nộp ngay", "Xin hỗ trợ", "Đề xuất gia hạn"], escalated: ["Hỗ trợ", "Gia hạn"],
};

/**
 * plan(task, now, history, cfg)
 *  history: [{key, stage, sentAt, status:'sent'|'failed'|'queued'}]  — lịch sử gửi của chính việc này
 * Trả {notify: {key, to, stage, actions, kind:'action'} | null, close: boolean, reason}
 */
export function plan(task, now, history = [], cfg = DEFAULT_CFG, ctx = {}) {
  const done = ["passed", "cancelled", "submitted", "reviewing"].includes(task.state);
  if (done) return { notify: null, close: true, reason: "đã xử lý: dừng nhắc" };
  const due = new Date(task.dueAt), min = (now - due) / 60000;
  const sent = history.filter((h) => h.status !== "failed");
  const reminders = sent.filter((h) => h.stage !== "escalated").length;
  const has = (stage, n = 0) => sent.some((h) => h.key === `${task.id}:${stage}:${n}`);

  // Mốc theo phút so với hạn: [-preDue,0) nhắc trước · [0,repeat) đến hạn · [repeat,escalate) quá hạn lần n · ≥escalate chuyển cấp
  let stage = null, n = 0, to = task.assignees.filter((a) => !["passed", "cancelled"].includes(a.state)).map((a) => a.staffId), kind = "action";
  if (min >= cfg.escalateAfterMin) { if (!has("escalated")) { stage = "escalated"; to = [ctx.supervisorId || task.reviewerId || "manager"]; } }
  else if (min >= cfg.overdueRepeatMin) { n = Math.floor(min / cfg.overdueRepeatMin); if (!has("overdue", n)) stage = "overdue"; }
  else if (min >= 0) { if (!has("due")) stage = "due"; }
  else if (-min <= cfg.preDueMin && !has("pre_due")) stage = "pre_due";

  if (!stage) return { notify: null, close: false, reason: "chưa tới mốc nhắc hoặc đã gửi" };
  if (stage !== "escalated" && reminders >= cfg.maxReminders) return { notify: null, close: false, reason: "đã đủ số lần nhắc tối đa" };
  if (inQuietHours(now, cfg.quiet) && !(cfg.urgentBypassQuiet && task.priority === "urgent")) return { notify: null, close: false, reason: "giờ yên lặng: hoãn" };
  if (stage !== "escalated" && ctx.onShift && !to.some((id) => ctx.onShift(id))) return { notify: null, close: false, reason: "người nhận không trong ca: hoãn" };
  return { notify: { key: `${task.id}:${stage}:${n}`, taskId: task.id, to, stage, kind, actions: STAGE_ACTIONS[stage] }, close: false, reason: "tới mốc" };
}

/** Gom thông báo cùng người nhận để giảm 99+ */
export function group(items) {
  const m = new Map();
  for (const it of items) for (const r of it.to) {
    if (!m.has(r)) m.set(r, { to: r, action: [], info: [] });
    (it.kind === "action" ? m.get(r).action : m.get(r).info).push(it);
  }
  return [...m.values()].map((g) => ({ ...g, summary: g.action.length > 1 ? `${g.action.length} việc cần xử lý` : g.action[0] ? "1 việc cần xử lý" : "Tham khảo" }));
}

/** Trạng thái gửi: chỉ 'queued'|'sent'|'failed'. KHÔNG có 'read' vì kênh ngoài không bảo đảm. */
export const DELIVERY = ["queued", "sent", "failed"];
export function recordDelivery(entry, result, now = new Date()) {
  if (!DELIVERY.includes(result.status)) throw new Error("Trạng thái gửi không hợp lệ");
  return { ...entry, status: result.status, error: result.error || null, at: now.toISOString(), attempts: (entry.attempts || 0) + 1 };
}
export const canRetry = (entry, max = 3) => entry.status === "failed" && (entry.attempts || 0) < max;
