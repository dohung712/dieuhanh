// Vòng đời công việc. Đã nộp ≠ Đạt ≠ Có hiệu quả kinh doanh. Quá hạn là CỜ cảnh báo, không phải trạng thái.
export const STATES = ["assigned", "in_progress", "submitted", "reviewing", "passed", "needs_fix", "blocked", "cancelled"];
export const LABEL = { assigned: "Được giao", in_progress: "Đang làm", submitted: "Đã nộp", reviewing: "Đang kiểm tra", passed: "Đạt", needs_fix: "Cần bổ sung", blocked: "Bị chặn", cancelled: "Đã hủy" };
const FINAL = new Set(["passed", "cancelled"]);

// action -> {from:[...], to, who:'assignee'|'reviewer'|'manager', need:[trường bắt buộc]}
export const ACTIONS = {
  start:    { from: ["assigned", "needs_fix"], to: "in_progress", who: "assignee" },
  submit:   { from: ["in_progress", "assigned", "needs_fix"], to: "submitted", who: "assignee", need: ["evidenceOrChecklist"] },
  review:   { from: ["submitted"], to: "reviewing", who: "reviewer" },
  pass:     { from: ["submitted", "reviewing"], to: "passed", who: "reviewer" },
  reject:   { from: ["submitted", "reviewing"], to: "needs_fix", who: "reviewer", need: ["note"] },
  block:    { from: ["assigned", "in_progress", "needs_fix"], to: "blocked", who: "assignee", need: ["reason", "helperId"] },
  unblock:  { from: ["blocked"], to: "in_progress", who: "manager" },
  cancel:   { from: ["assigned", "in_progress", "submitted", "reviewing", "needs_fix", "blocked"], to: "cancelled", who: "manager", need: ["reason"] },
};

export class RuleError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

/** Người này có đóng vai `who` với việc này không? (kiểm tra thật phải lặp lại ở máy chủ/RLS) */
export function hasRole(task, actor, who) {
  if (who === "assignee") return task.assignees.some((a) => a.staffId === actor.id);
  if (who === "reviewer") return actor.role === "manager" || actor.role === "owner" || (task.reviewerId && task.reviewerId === actor.id);
  if (who === "manager") return actor.role === "manager" || actor.role === "owner";
  return false;
}

/** Việc nhiều người: trạng thái riêng từng người; trạng thái chung do quy tắc tổng hợp. */
export function aggregate(task) {
  const st = task.assignees.map((a) => a.state);
  const rule = task.rule || "all";
  const ok = st.filter((s) => s === "passed").length, active = st.filter((s) => s !== "cancelled");
  const need = rule === "any" ? 1 : rule.startsWith?.("quorum:") ? Number(rule.split(":")[1]) : active.length;
  if (!active.length) return "cancelled";
  if (ok >= need && need > 0) return "passed";
  const order = ["needs_fix", "blocked", "reviewing", "submitted", "in_progress", "assigned"];
  return order.find((s) => st.includes(s)) || "assigned";
}

/** Thực hiện một hành động. Trả BẢN SAO mới; ném RuleError nếu vi phạm. Không sửa tại chỗ. */
export function apply(task, action, actor, payload = {}, now = new Date()) {
  const def = ACTIONS[action];
  if (!def) throw new RuleError("unknown_action", `Hành động không tồn tại: ${action}`);
  if (!hasRole(task, actor, def.who)) throw new RuleError("forbidden", "Bạn không có quyền thực hiện thao tác này");
  const t = structuredClone(task);
  // Hành động của người thực hiện tác động lên phần của chính họ; của người kiểm tra/quản lý tác động lên người được chỉ định
  const targetId = def.who === "assignee" ? actor.id : payload.staffId;
  const slot = t.assignees.find((a) => a.staffId === targetId);
  if (!slot) throw new RuleError("no_assignee", "Chưa chỉ định người cần tác động (staffId)");
  if (FINAL.has(slot.state)) throw new RuleError("final", `Việc đã ở trạng thái cuối: ${LABEL[slot.state]}`);
  if (!def.from.includes(slot.state)) throw new RuleError("bad_transition", `Không thể "${action}" khi đang ở "${LABEL[slot.state]}"`);
  for (const n of def.need || []) {
    if (n === "evidenceOrChecklist") {
      const miss = (t.requiredEvidence || []).filter((k) => !(payload.evidence || []).some((e) => e.kind === k));
      if (miss.length) throw new RuleError("evidence", `Thiếu bằng chứng: ${miss.map((k) => (k === "photo" ? "ảnh" : k)).join(", ")}`);
      const items = t.checklist || [];
      if (items.some((c) => c.required && !(payload.checked || []).includes(c.id))) throw new RuleError("checklist", "Chưa hoàn tất mục bắt buộc trong checklist");
    } else if (!payload[n] || !String(payload[n]).trim()) throw new RuleError("need_" + n, `Bắt buộc có: ${n}`);
  }
  const prev = slot.state;
  slot.state = def.to;
  slot.history = [...(slot.history || []), { at: now.toISOString(), by: actor.id, action, from: prev, to: def.to, note: payload.note || payload.reason || null }];
  if (action === "submit") { slot.submittedAt = now.toISOString(); slot.evidence = payload.evidence || []; }
  if (action === "pass") { slot.passedAt = now.toISOString(); slot.reviewedBy = actor.id; }
  if (action === "block") { slot.blocked = { reason: payload.reason, helperId: payload.helperId }; }
  t.state = aggregate(t);
  // "Có hiệu quả kinh doanh" không bao giờ tự suy ra từ "Đạt": phải do người có quyền ghi nhận riêng.
  t.businessEffect = t.businessEffect || "unknown";
  return t;
}

/** Cờ cảnh báo, không đổi trạng thái */
export function flags(task, now = new Date()) {
  const f = [];
  const done = FINAL.has(task.state) || task.state === "submitted" || task.state === "reviewing";
  if (!done && task.dueAt && now > new Date(task.dueAt)) f.push("overdue");
  if (task.state === "blocked") f.push("needs_help");
  if (task.state === "needs_fix") f.push("needs_fix");
  return f;
}

/** Người dùng cuối thấy nhãn nào: tách rõ 3 khái niệm */
export function outcomeLabel(task) {
  const base = LABEL[task.state];
  const eff = task.businessEffect === "confirmed" ? "Đã ghi nhận hiệu quả" : "Chưa đánh giá hiệu quả kinh doanh";
  return task.state === "passed" ? `${base} · ${eff}` : base;
}
