// Lớp dữ liệu. Hai bộ chuyển đổi cùng một giao diện:
//  - sandbox: dữ liệu THỬ trong bộ nhớ, luôn có biển báo; dùng đúng core/task.js nên quy tắc y như thật.
//  - live   : gọi Supabase (schema dh) bằng REST. Cần web/config.js (URL + khóa công khai anon) và đã áp sql/001-003.
import { apply, RuleError } from "../core/task.js";
import { vn, addDays, atVn } from "../core/time.js";

const iso = (d) => d.toISOString();

// ───────────────────────── SANDBOX ─────────────────────────
export function createSandbox(role = "manager") {
  const now = new Date(), today = vn(now).date, yday = addDays(today, -1);
  const at = (hhmm, off = 0) => iso(atVn(addDays(today, off), hhmm));
  const staff = [
    { code: "NV01", name: "Nhân viên A", dept: "TGDĐ" }, { code: "NV02", name: "Nhân viên B", dept: "TGDĐ" },
    { code: "NV03", name: "Nhân viên C", dept: "Topzone" }, { code: "NV04", name: "Nhân viên D", dept: "Topzone" },
  ];
  const me = role === "manager" ? { id: "QL01", name: "Quản lý (thử)", role: "manager", staffCode: "QL01" } : { id: "NV01", name: "Nhân viên A", role: "employee", staffCode: "NV01" };
  const mk = (id, title, outcome, dueAt, who, extra = {}) => ({
    id, title, outcome, dueAt, priority: "normal", state: "assigned", businessEffect: "unknown", storeId: "S1", source: "manual",
    assignees: who.map((s) => ({ staffId: s, state: extra.state || "assigned", history: [] })), requiredEvidence: ["photo"], checklist: [{ id: "c1", text: "Lau sạch kệ và bảng giá", required: true }, { id: "c2", text: "Đúng vị trí trưng bày", required: true }], ...extra,
  });
  const tasks = [
    mk(1, "Hoàn tất trưng bày iPhone tầng 1", "Mặt tiền đúng bố cục, đủ bảng giá", at("10:00"), ["NV01"], { priority: "high", goalRef: "Môn trưng bày" }),
    mk(2, "Chốt danh sách khách hẹn trả máy", "Danh sách đủ tên + số điện thoại", at("09:00"), ["NV02"], { priority: "high", state: "in_progress" }),
    mk(3, "Vệ sinh quầy tính tiền", "Quầy sạch, không bụi", at("21:00"), ["NV03", "NV04"], { requiredEvidence: ["photo"] }),
    mk(4, "Báo cáo hàng tồn Apple Watch", "Số lượng thực tế khớp phần mềm", at("08:00"), ["NV04"], { state: "blocked", priority: "urgent" }),
    mk(5, "Đối chiếu bảng giá khuyến mãi", "Giá khớp chương trình tuần", at("17:00", -1), ["NV02"], { state: "submitted" }),
    mk(6, "Họp đầu ca 1", "Ghi nhận mục tiêu ca", at("07:30"), ["NV01", "NV03"], { state: "passed", requiredEvidence: [], checklist: [] }),
  ];
  tasks[3].assignees[0].blocked = { reason: "Chờ kho kiểm đếm", helperId: "QL01" };
  tasks[4].assignees[0].evidence = [{ kind: "photo", name: "bang-gia.jpg" }];
  const log = [{ at: iso(now), agent: "report", action: "report.compose", mode: "execute", rule: "Báo cáo đầu ngày (quy tắc)", data: "dữ liệu thử", result: "ok" }];
  const proposals = [
    { id: 1, agent: "orchestrator", action: "task.reassign", title: "Chuyển việc #4 sang NV03 (đang trong ca, rảnh)", rationale: "NV04 đang bị chặn từ 08:00; NV03 cùng ca và chưa có việc quá hạn.", status: "pending", data: "Lịch ca thử + việc #4" },
    { id: 2, agent: "goal", action: "plan.change", title: "Đẩy môn Phụ kiện tuần này, giữ môn iPhone", rationale: "Phụ kiện thiếu 18% so với mức cần, iPhone đã đạt. (Giả định: xác suất 50% vì chưa có dữ liệu lịch sử)", status: "pending", data: "BI thử" },
  ];
  const state = { tasks, proposals, log, staff };
  const metrics = [
    { id: "m1", channel: "AAR", actual: 1200, target: 2600, elapsed: 10, total: 31, forecastBi: 3550, dataThrough: yday, syncedAt: iso(now), confirmation: "ocr_unverified" },
    { id: "m2", channel: "TGD", actual: 450, target: 900, elapsed: 10, total: 31, forecastBi: 1380, dataThrough: yday, syncedAt: iso(now), confirmation: "confirmed" },
  ];
  const queue = [{ id: "q1", channel: "AAR", issues: [{ msg: "Lũy kế giảm so với số đã xác nhận (1.200 → 980)" }], when: iso(now) }];
  const contests = [
    { id: 1, name: "Môn Phụ kiện", gap: 18, value: 10, probability: null, mandatory: false },
    { id: 2, name: "Môn iPhone", achieved: true },
    { id: 3, name: "Môn Bán kèm", gap: 40, value: 8, probability: 0.08 },
  ];
  const shifts = { [today]: { 1: ["NV01", "NV02"], 2: ["NV03", "NV04"] } };
  return {
    mode: "sandbox",
    async context() { return { user: me, stores: [{ id: "S1", name: "Siêu thị (dữ liệu thử)" }], mode: "sandbox" }; },
    async overview() { return { metrics, queue, contests, shifts, today, proposals: state.proposals, log: state.log, health: [{ key: "data", status: "ok", detail: "Dữ liệu thử, không phải số thật" }], staff }; },
    async tasks() { return structuredClone(state.tasks); },
    async transition(taskId, action, payload) {
      const i = state.tasks.findIndex((t) => t.id === taskId), actor = { id: me.id, role: me.role };
      state.tasks[i] = apply(state.tasks[i], action, actor, payload, new Date());
      return state.tasks[i];
    },
    async recordEffect(taskId, effect) { const t = state.tasks.find((x) => x.id === taskId); if (t.state !== "passed") throw new RuleError("state", "Chỉ ghi nhận hiệu quả cho việc đã Đạt"); t.businessEffect = effect; },
    async decideProposal(id, decision) { const p = state.proposals.find((x) => x.id === id); p.status = decision; state.log.unshift({ at: iso(new Date()), agent: p.agent, action: p.action, mode: "execute", rule: "duyệt đề xuất", data: p.data, result: decision, approvedBy: me.name }); },
    async confirmMetric(id) { const m = metrics.find((x) => x.id === id); m.confirmation = "confirmed"; },
  };
}

// ───────────────────────── LIVE (Supabase, schema dh) ─────────────────────────
export function createLive(cfg) {
  const S = { token: JSON.parse(localStorage.getItem("dh.session") || "null") };
  const base = cfg.url.replace(/\/$/, "");
  // Bấm link trong email: Supabase chuyển về trang này kèm #access_token=... → nhận phiên rồi xóa khỏi thanh địa chỉ
  if (location.hash.includes("access_token=")) {
    const p = new URLSearchParams(location.hash.slice(1));
    if (p.get("access_token")) { S.token = { access_token: p.get("access_token"), refresh_token: p.get("refresh_token"), expires_at: Number(p.get("expires_at")) || null }; localStorage.setItem("dh.session", JSON.stringify(S.token)); }
    history.replaceState(null, "", location.pathname + location.search);
  }
  const home = () => location.origin + location.pathname;
  const h = (profile, w) => ({ apikey: cfg.anonKey, Authorization: `Bearer ${S.token?.access_token || cfg.anonKey}`, "Content-Type": "application/json", ...(w ? { "Content-Profile": "dh" } : { "Accept-Profile": "dh" }) });
  const get = async (path) => { const r = await fetch(`${base}/rest/v1/${path}`, { headers: h() }); if (!r.ok) throw new Error(`Không đọc được ${path.split("?")[0]} (${r.status})`); return r.json(); };
  const rpc = async (fn, body) => { const r = await fetch(`${base}/rest/v1/rpc/${fn}`, { method: "POST", headers: h(null, true), body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new RuleError("server", j.message || `Lỗi ${r.status}`); return j; };
  const auth = {
    sendCode: (email) => fetch(`${base}/auth/v1/otp?redirect_to=${encodeURIComponent(home())}`, { method: "POST", headers: { apikey: cfg.anonKey, "Content-Type": "application/json" }, body: JSON.stringify({ email, create_user: false }) }),
    async password(email, password) {   // đăng nhập bằng mật khẩu sẵn có của tài khoản (không gửi email, không bị giới hạn email)
      const r = await fetch(`${base}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: cfg.anonKey, "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) });
      if (!r.ok) throw new Error(r.status === 400 ? "Email hoặc mật khẩu không đúng" : `Không đăng nhập được (${r.status})`);
      S.token = await r.json(); localStorage.setItem("dh.session", JSON.stringify(S.token)); return true;
    },
    async verify(email, token) {
      const r = await fetch(`${base}/auth/v1/verify`, { method: "POST", headers: { apikey: cfg.anonKey, "Content-Type": "application/json" }, body: JSON.stringify({ type: "email", email, token }) });
      if (!r.ok) throw new Error("Mã không đúng hoặc đã hết hạn"); S.token = await r.json(); localStorage.setItem("dh.session", JSON.stringify(S.token)); return true;
    },
    signedIn: () => !!S.token, signOut() { S.token = null; localStorage.removeItem("dh.session"); },
  };
  const mapTask = (t, asg) => ({
    id: t.id, title: t.title, outcome: t.outcome, dueAt: t.due_at, priority: t.priority, state: t.state, businessEffect: t.business_effect, storeId: t.store_id, source: t.source,
    requiredEvidence: t.required_evidence || [], checklist: t.checklist || [], reviewerId: t.reviewer_id, rule: t.aggregate_rule,
    assignees: asg.filter((a) => a.task_id === t.id).map((a) => ({ staffId: a.staff_code, state: a.state, evidence: a.evidence, blocked: a.blocked_reason ? { reason: a.blocked_reason, helperId: a.helper_code } : null, history: [] })),
  });
  return {
    mode: "live", auth,
    async context() {
      const me = (await get("members?select=*&limit=1"))[0]; if (!me) throw new Error("Tài khoản chưa được cấp quyền trong hệ thống Điều hành");
      const stores = await get("stores?select=id,name&active=eq.true");
      return { user: { id: me.user_id, name: me.full_name, role: me.role === "employee" ? "employee" : me.role === "owner" ? "owner" : "manager", staffCode: me.staff_code }, stores, mode: "live" };
    },
    async overview(storeId) {
      const [m, q, p, l, hl] = await Promise.all([
        get(`metric_snapshots?store_id=eq.${storeId}&select=*&order=data_through.desc&limit=40`).catch(() => []), get(`review_queue?store_id=eq.${storeId}&status=eq.open&select=*`).catch(() => []),
        get(`agent_proposals?store_id=eq.${storeId}&select=*&order=created_at.desc&limit=50`).catch(() => []), get("agent_log?select=*&order=at.desc&limit=30").catch(() => []), get("system_health?select=*").catch(() => []),
      ]);
      const latest = new Map(); for (const r of m) { const k = r.channel; if (!latest.has(k)) latest.set(k, r); }
      return {
        metrics: [...latest.values()].map((r) => ({ id: r.id, channel: r.channel, actual: +r.actual, target: +r.target, elapsed: r.elapsed, total: r.total, forecastBi: r.forecast_bi === null ? null : +r.forecast_bi, dataThrough: r.data_through, syncedAt: r.synced_at, confirmation: r.confirmation })),
        queue: q.map((r) => ({ id: r.id, channel: r.candidate?.channel, issues: r.issues || [], when: r.created_at })),
        contests: [], shifts: {}, today: vn(new Date()).date,
        proposals: p.map((r) => ({ id: r.id, agent: r.agent, action: r.action, title: r.title, rationale: r.rationale, status: r.status, data: JSON.stringify(r.data_versions) })),
        log: l.map((r) => ({ at: r.at, agent: r.agent, action: r.action, mode: r.mode, rule: r.rule, data: JSON.stringify(r.data_versions), result: r.result })),
        health: hl.map((r) => ({ key: r.key, status: r.status, detail: r.detail })), staff: [],
      };
    },
    async tasks(storeId) { const [t, a] = await Promise.all([get(`tasks?store_id=eq.${storeId}&select=*&order=due_at.desc&limit=200`), get("task_assignees?select=*&limit=1000")]); return t.map((x) => mapTask(x, a)); },
    async transition(taskId, action, payload) { const staff = payload.staffId || null; await rpc("task_transition", { p_task: taskId, p_action: action, p_staff: staff, p_payload: payload }); },
    async recordEffect(taskId, effect) { await rpc("record_effect", { p_task: taskId, p_effect: effect, p_note: "" }); },
    async decideProposal(id, decision) { await rpc("decide_proposal", { p_id: id, p_decision: decision }); },
    async confirmMetric(id) { await rpc("confirm_metric", { p_id: id }); },
  };
}
