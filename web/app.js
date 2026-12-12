import { createSandbox, createLive } from "./data.js?v=5";
import { progress, dayWeights, requiredPerDay, rankContests } from "../core/forecast.js";
import { rollup, freshness, dailyBrief, fmtNum, fmtMoney, fmtPct, fmtDate, fmtTime } from "../core/report.js";
import { flags, LABEL, outcomeLabel, RuleError } from "../core/task.js";
import { vn, addDays } from "../core/time.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const S = { api: null, ctx: null, store: null, page: "home", ov: null, tasks: [], filter: "mine", busy: false, error: null };

// ───────── Thành phần dùng chung ─────────
const CH = { ok: ["●", "Ổn"], warn: ["▲", "Cần chú ý"], bad: ["■", "Cần can thiệp"], none: ["○", "Chưa có"] };
const chip = (lvl, text) => `<span class="chip ${lvl}"><span aria-hidden="true">${CH[lvl][0]}</span>${esc(text ?? CH[lvl][1])}</span>`;
const stLevel = (s) => ({ passed: "ok", submitted: "ok", reviewing: "ok", in_progress: "ok", assigned: "none", needs_fix: "warn", blocked: "bad", cancelled: "none" }[s]);
function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 3200); }
const isMgr = () => S.ctx.user.role !== "employee";
const me = () => S.ctx.user;
const nowD = () => new Date();

function ask(title, fields, okLabel = "Xác nhận") {
  return new Promise((res) => {
    const d = $("#dlg"), f = $("#dlg-form");
    f.innerHTML = `<h2 id="dlg-title">${esc(title)}</h2>${fields.map((x) => x.html ?? `<label>${esc(x.label)}${x.type === "text" ? `<input type="text" name="${x.name}" ${x.required ? "required" : ""}>` : `<textarea name="${x.name}" rows="3" ${x.required ? "required" : ""}></textarea>`}</label>`).join("")}
      <div class="actions"><button type="button" value="cancel" id="dlg-x">Hủy</button><button class="primary" value="ok">${esc(okLabel)}</button></div>`;
    $("#dlg-x").onclick = () => d.close("cancel");
    d.onclose = () => { if (d.returnValue !== "ok") return res(null); const o = {}; for (const [k, v] of new FormData(f)) o[k] = o[k] ? [].concat(o[k], v) : v; o._form = f; res(o); };
    d.returnValue = ""; if (!d.open) d.showModal();
  });
}
async function run(fn, okMsg) {
  try { await fn(); if (okMsg) toast(okMsg); await load(false); render(); }
  catch (e) { toast(e instanceof RuleError || e.message ? e.message : "Có lỗi, thử lại"); }
}

// ───────── Khởi động ─────────
async function boot() {
  let cfg = null; try { cfg = (await import("./config.js?v=5")).default; } catch { /* chưa cấu hình */ }
  const q = new URLSearchParams(location.search);
  if (q.get("demo")) return start(createSandbox(q.get("demo") === "nv" ? "employee" : "manager"));
  if (cfg?.url && cfg?.anonKey) { const live = createLive(cfg); if (live.auth.signedIn()) return start(live); return loginScreen(live); }
  landing();
}
function landing() {
  $("#top").innerHTML = `<h1>Điều hành siêu thị</h1>`; $("#nav").innerHTML = "";
  $("#main").innerHTML = `<div class="card" style="max-width:640px;margin:24px auto"><h2>Chưa kết nối dữ liệu thật</h2>
    <p>Chưa có tệp <code>web/config.js</code> (địa chỉ Supabase + khóa công khai) hoặc chưa áp <code>sql/001–003</code>. Xem <code>README.md</code> mục “Triển khai”.</p>
    <p class="muted">Bạn có thể xem giao diện với <b>dữ liệu thử</b>. Mọi số trong chế độ này là số mẫu, không phải số của siêu thị.</p>
    <div class="actions" style="justify-content:flex-start"><button class="primary" data-demo="manager">Xem với vai trò Quản lý (dữ liệu thử)</button><button data-demo="employee">Xem với vai trò Nhân viên (dữ liệu thử)</button></div></div>`;
  $("#main").onclick = (e) => { const b = e.target.closest("[data-demo]"); if (b) start(createSandbox(b.dataset.demo)); };
}
function loginScreen(live) {
  $("#top").innerHTML = `<h1>Điều hành siêu thị</h1>`; $("#nav").innerHTML = "";
  $("#main").innerHTML = `<form class="card" id="lg" style="max-width:420px;margin:24px auto"><h2>Đăng nhập</h2><p class="muted small">Nhập email đã được cấp quyền. Đăng nhập bằng mật khẩu của tài khoản. Nếu quên, dùng link gửi qua email (hệ thống chỉ cho gửi rất ít email mỗi giờ).</p>
    <label>Email<input type="email" name="email" required autocomplete="email"></label><label>Mật khẩu<input type="password" name="pw" autocomplete="current-password"></label>
    <div class="actions"><button class="primary" id="lgb">Đăng nhập</button><button type="button" id="lgl">Gửi link qua email</button></div><p id="lgm" class="small" role="alert"></p></form>`;
  const f = $("#lg"); 
  f.onsubmit = async (e) => { e.preventDefault(); const em = f.email.value.trim(); try {
    if (!f.pw.value) { $("#lgm").textContent = "Nhập mật khẩu, hoặc bấm “Gửi link qua email”."; return; } $("#lgm").textContent = "Đang đăng nhập…"; await live.auth.password(em, f.pw.value); f.pw.value = ""; start(live);
  } catch (x) { $("#lgm").textContent = x.message; } };
  $("#lgl").onclick = async () => { const em = f.email.value.trim(); if (!em) { $("#lgm").textContent = "Nhập email trước."; return; } try { const r = await live.auth.sendCode(em); $("#lgm").textContent = r.status === 429 ? "Hệ thống đang giới hạn số email gửi mỗi giờ. Hãy đăng nhập bằng mật khẩu hoặc thử lại sau khoảng 1 giờ." : "Đã gửi email (nếu email có quyền). Bấm link trong email mới nhất."; } catch (x) { $("#lgm").textContent = x.message; } };
}
async function start(api) {
  S.api = api;
  try { S.ctx = await api.context(); S.store = S.ctx.stores[0]?.id; if (!S.store) throw new Error("Tài khoản chưa được gán siêu thị nào"); S.page = "home"; await load(true); }
  catch (e) { S.error = e.message; }
  if (!S.ctx) return fatal(api, S.error);
  render();
}
function fatal(api, msg) {   // không lấy được thông tin tài khoản: nói rõ lý do, cho đăng nhập lại (không treo ở "Đang tải…")
  $("#top").innerHTML = `<h1>Điều hành siêu thị</h1>`; $("#nav").innerHTML = ""; $("#banner").innerHTML = "";
  $("#main").innerHTML = `<div class="card" style="max-width:520px;margin:24px auto"><h2>Không vào được</h2><p role="alert">${esc(msg || "Lỗi không rõ")}</p>
    <p class="muted small">Nếu báo 401: phiên đăng nhập hết hạn hoặc không hợp lệ. Nếu báo “chưa được cấp quyền”: email này chưa có trong hệ thống Điều hành.</p>
    <div class="actions" style="justify-content:flex-start"><button class="primary" id="relog">Đăng nhập lại</button></div></div>`;
  $("#relog").onclick = () => { api.auth?.signOut?.(); location.reload(); };
}
async function load(first) {
  S.error = null;
  try { [S.ov, S.tasks] = await Promise.all([S.api.overview(S.store), S.api.tasks(S.store)]); }
  catch (e) { S.error = e.message || "Không tải được dữ liệu"; }
}

// ───────── Khung trang ─────────
const NAV_M = [["home", "Điều hành", "◧"], ["work", "Công việc", "☑"], ["biz", "Kinh doanh & thi đua", "▲"], ["team", "Đội ngũ", "☺"], ["ai", "Trợ lý", "✦"]];
const NAV_E = [["home", "Hôm nay", "◧"], ["work", "Công việc", "☑"], ["ai", "Trợ lý", "✦"]];
function render() {
  const sb = S.api.mode === "sandbox";
  $("#banner").innerHTML = sb ? `<b>DỮ LIỆU THỬ</b> · số liệu trong màn hình này là mẫu, không phải số của siêu thị.` : "";
  const nav = isMgr() ? NAV_M : NAV_E;
  if (!nav.some((n) => n[0] === S.page)) S.page = "home";
  $("#top").innerHTML = `<h1>${esc(S.ctx.stores.find((s) => s.id === S.store)?.name || "")}</h1>
    ${S.ctx.stores.length > 1 ? `<select id="st" aria-label="Chọn siêu thị">${S.ctx.stores.map((s) => `<option value="${esc(s.id)}" ${s.id === S.store ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select>` : ""}
    <span class="small">${esc(me().name)} · ${isMgr() ? "Quản lý" : "Nhân viên"}</span><button id="rf" aria-label="Tải lại dữ liệu">Tải lại</button>${S.api.mode === "sandbox" ? '<button id="out">Thoát</button>' : '<button id="out">Đăng xuất</button>'}`;
  $("#nav").innerHTML = nav.map(([k, l, i]) => `<button data-p="${k}" ${k === S.page ? 'aria-current="page"' : ""}><span class="ico" aria-hidden="true">${i}</span><span>${l}</span></button>`).join("");
  const m = $("#main");
  if (S.error) m.innerHTML = `<div class="err" role="alert"><b>Không tải được dữ liệu.</b> ${esc(S.error)}<div class="actions"><button id="rf2">Thử lại</button></div></div>`;
  else m.innerHTML = ({ home: isMgr() ? pageManager : pageEmployee, work: pageWork, biz: pageBiz, team: pageTeam, ai: pageAi })[S.page]();
  m.focus({ preventScroll: true });
}
document.addEventListener("click", (e) => {
  const t = e.target.closest("button, [data-act]"); if (!t || !S.api) return;
  if (t.dataset.act && t.closest("#dlg-form")) e.preventDefault();   // nút hành động trong hộp thoại không tự đóng hộp thoại
  if (t.dataset.p) { S.page = t.dataset.p; render(); window.scrollTo(0, 0); }
  else if (t.id === "rf" || t.id === "rf2") run(async () => {}, "Đã tải lại");
  else if (t.id === "out") { S.api.auth?.signOut(); location.search = ""; location.reload(); }
  else if (t.dataset.act) act(t.dataset.act, t.dataset);
});
document.addEventListener("change", (e) => { if (e.target.id === "st") { S.store = e.target.value; run(async () => {}); } if (e.target.dataset?.flt) { S[e.target.dataset.flt] = e.target.value; render(); } });

// ───────── Điều hành (quản lý) ─────────
const metricsOf = () => S.ov.metrics.map((m) => ({ ...m }));
function statusBar(roll) {
  const fr = freshness(roll.dataThrough, nowD()), lvl = fr.level === "missing" ? "none" : fr.level;
  const gen = new Date();
  return `<div class="bar-status">${chip(lvl, `Dữ liệu: ${fr.label}`)}<span class="small muted">Đồng bộ: ${fmtTime(S.ov.metrics[0]?.syncedAt)} · Báo cáo tạo: ${fmtTime(gen.toISOString())}</span>
    ${roll.unverified ? chip("warn", "Có số từ ảnh BI chưa xác nhận") : ""}${roll.mixedDates ? chip("warn", "Các kênh khác ngày số liệu") : ""}</div>`;
}
function pageManager() {
  const ov = S.ov, roll = rollup(metricsOf());
  const open = S.tasks.filter((t) => !["passed", "cancelled"].includes(t.state));
  const overdue = open.filter((t) => flags(t, nowD()).includes("overdue"));
  const pend = ov.proposals.filter((p) => p.status === "pending");
  const decisions = [];
  if (!ov.metrics.length) decisions.push(["bad", "Chưa có số liệu kinh doanh", "Nhập ảnh BI hoặc nguồn xuất để có số.", ["biz", "Mở Kinh doanh"]]);
  else { const fr = freshness(roll.dataThrough, nowD()); if (fr.level === "warn" || fr.level === "bad") decisions.push([fr.level, `Số liệu cũ: ${fr.label}`, "Dự báo và khoảng thiếu có thể lệch so với thực tế.", ["biz", "Xem số liệu"]]); }
  if (ov.queue.length) decisions.push(["bad", `${ov.queue.length} số nghi sai đang chờ xử lý`, "Số nghi sai chưa được dùng để tính.", ["biz", "Xử lý"]]);
  if (roll.ok && roll.unverified) decisions.push(["warn", "Số đọc từ ảnh BI chưa được xác nhận", "Đây là số đọc tự động, chưa phải số đã kiểm.", ["biz", "Xác nhận"]]);
  if (overdue.length) decisions.push(["bad", `${overdue.length} việc quá hạn`, overdue.slice(0, 2).map((t) => t.title).join(" · "), ["work", "Xem việc"]]);
  if (pend.length) decisions.push(["warn", `${pend.length} đề xuất của Agent chờ duyệt`, "Agent không tự thay đổi phân công/kế hoạch.", ["ai", "Duyệt"]]);
  const top3 = [...open].sort((a, b) => ({ urgent: 0, high: 1, normal: 2, low: 3 }[a.priority] - { urgent: 0, high: 1, normal: 2, low: 3 }[b.priority]) || new Date(a.dueAt) - new Date(b.dueAt)).slice(0, 3);
  const team = teamBuckets(open);
  const kpi = roll.ok ? (() => { const t = roll.total, lv = t.status === "at_risk" ? "bad" : t.status === "watch" ? "warn" : "ok"; return `
    <div class="grid k4">
      <div class="card kpi"><h3>Thực đạt / Mục tiêu</h3><div class="v num">${fmtMoney(t.actual)}</div><div class="s">trên ${fmtMoney(t.target)} · ${fmtPct(t.pct)}</div><div class="bar ${lv === "ok" ? "" : lv}"><i style="width:${Math.min(100, t.pct)}%"></i></div><div class="s">Kết quả thực tế đến hết ${fmtDate(roll.dataThrough)}</div></div>
      <div class="card kpi"><h3>Dự báo cuối kỳ</h3><div class="v num">${fmtMoney(t.forecast)}</div><div class="s">${fmtPct(t.forecastPct)} mục tiêu · ${chip(lv, t.status === "achieved" ? "Đã đạt" : t.status === "on_track" ? "Dự kiến đạt" : t.status === "watch" ? "Cần theo dõi" : "Có nguy cơ hụt")}</div><div class="s">${esc(t.forecastNote)}</div></div>
      <div class="card kpi"><h3>Khoảng thiếu</h3><div class="v num">${fmtMoney(t.gap[100])}</div><div class="s">tới 100% · tới mức phấn đấu 130%: ${fmtMoney(t.gap[130])}</div><div class="s">Còn ${t.daysLeft} ngày · bình quân đã đạt ${fmtMoney(t.pace)}/ngày</div></div>
      <div class="card kpi"><h3>Ngoại lệ cần xử lý</h3><div class="v num">${decisions.length}</div><div class="s">${decisions.length ? "Xem mục “Cần quyết ngay” bên dưới" : "Không có ngoại lệ"}</div></div></div>`; })()
    : `<div class="card"><h3>Chưa tính được kết quả</h3><p class="muted">${esc(roll.issues.join("; "))}</p></div>`;
  return `${statusBar(roll)}${kpi}
  <h2 style="margin:18px 0 8px">Cần quyết ngay</h2>
  ${decisions.length ? `<div class="card">${decisions.map(([l, t, s, [p, b]]) => `<div class="row"><div class="t">${chip(l)} <b>${esc(t)}</b><div class="small muted">${esc(s)}</div></div><button data-p="${p}">${b}</button></div>`).join("")}</div>` : `<div class="empty">Không có việc nào cần quyết ngay.</div>`}
  <h2 style="margin:18px 0 8px">Ba ưu tiên hôm nay</h2>
  ${top3.length ? `<div class="card">${top3.map((t) => taskRow(t, true)).join("")}</div>` : `<div class="empty">Chưa có việc ưu tiên. Tạo hoặc duyệt việc ở mục Công việc.</div>`}
  <h2 style="margin:18px 0 8px">Tiến độ đội ngũ</h2>
  <div class="grid k4">${[["ok", "Đúng tiến độ", team.ok], ["warn", "Có nguy cơ trễ", team.risk], ["bad", "Bị chặn", team.blocked], ["bad", "Cần hỗ trợ", team.help]].map(([l, t, n]) => `<div class="card kpi"><h3>${t}</h3><div class="v num">${n.length}</div><div class="s">${chip(l)} ${n.slice(0, 2).map((x) => esc(x.title)).join(" · ") || "—"}</div></div>`).join("")}</div>
  <details><summary>Bản tin đầu ngày (quy tắc, không dùng AI)</summary>${briefHtml()}</details>
  <details><summary>Phân tích chi tiết theo kênh</summary>${channelTable(roll)}</details>`;
}
function teamBuckets(open) {
  const b = { ok: [], risk: [], blocked: [], help: [] }, n = nowD();
  for (const t of open) {
    const f = flags(t, n);
    if (t.state === "blocked") b.blocked.push(t);
    else if (f.includes("overdue") || t.state === "needs_fix") b.help.push(t);
    else if (["assigned", "in_progress"].includes(t.state) && (new Date(t.dueAt) - n) / 6e4 < 120) b.risk.push(t);
    else b.ok.push(t);
  }
  return b;
}
function briefHtml() {
  const s = S.ctx.stores.find((x) => x.id === S.store), b = dailyBrief({ storeName: s.name, metrics: metricsOf(), tasks: S.tasks, now: nowD() });
  return `<p class="small muted">Tạo lúc ${fmtTime(b.generatedAt)} · Nguồn: ${esc(b.source)}</p><h3>Dữ kiện</h3><ul>${b.facts.map((f) => `<li>${esc(f)}</li>`).join("")}</ul><h3>Nhận định (theo quy tắc, có thể sai)</h3><ul>${b.judgments.map((f) => `<li>${esc(f)}</li>`).join("") || "<li>Chưa có.</li>"}</ul>`;
}
function channelTable(roll) {
  if (!roll.per?.length) return `<div class="empty">Chưa có số liệu.</div>`;
  return `<div class="tbl" tabindex="0" role="region" aria-label="Bảng theo kênh, cuộn ngang"><table><thead><tr><th>Kênh</th><th class="n">Thực đạt</th><th class="n">Mục tiêu</th><th class="n">% HT</th><th class="n">Dự báo</th><th>Cơ sở dự báo</th><th class="n">Thiếu 100%</th><th class="n">Thiếu 130%</th><th>Ngày số liệu</th><th>Xác nhận</th></tr></thead><tbody>${roll.per.map((x) => `<tr><td>${esc(x.channel)}</td><td class="n num">${fmtNum(x.actual)}</td><td class="n num">${fmtNum(x.target)}</td><td class="n num">${fmtPct(x.p.pct)}</td><td class="n num">${fmtNum(x.p.forecast)}</td><td>${x.p.forecastBasis === "bi" ? "Mô hình BI" : "Bình quân × ngày"}${x.p.diverges ? ` (bình quân cho ${fmtNum(x.p.forecastLinear)})` : ""}</td><td class="n num">${fmtNum(x.p.gap[100])}</td><td class="n num">${fmtNum(x.p.gap[130])}</td><td>${fmtDate(x.dataThrough)}</td><td>${x.confirmation === "confirmed" ? chip("ok", "Đã xác nhận") : chip("warn", "Số đọc từ ảnh, chưa xác nhận")}</td></tr>`).join("")}</tbody></table></div><p class="small muted">Đơn vị: triệu đồng. Dự báo chỉ cộng được khi các kênh cùng ngày số liệu.</p>`;
}

// ───────── Nhân viên: Hôm nay ─────────
function pageEmployee() {
  const mine = S.tasks.filter((t) => t.assignees.some((a) => a.staffId === me().staffCode)), open = mine.filter((t) => !["passed", "cancelled"].includes(t.state));
  const sh = S.ov.shifts?.[S.ov.today] || {}, slot = Object.entries(sh).find(([, l]) => l.includes(me().staffCode));
  const sorted = [...open].sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
  const fix = mine.filter((t) => t.assignees.find((a) => a.staffId === me().staffCode)?.state === "needs_fix");
  return `<div class="card"><h3>Ca làm hiện tại</h3>${slot ? `<div class="v" style="font-size:1.4rem;font-weight:700">Ca ${slot[0]}</div><div class="small muted">Cùng ca: ${esc(slot[1].filter((x) => x !== me().staffCode).join(", ") || "—")}</div>` : `<p class="muted">Hôm nay chưa có ca của bạn trong lịch (hoặc lịch ca chưa được nhập).</p>`}</div>
  <div class="card" style="margin-top:12px"><h3>Mục tiêu của bạn trong ca</h3><p class="muted">Chưa có mục tiêu cá nhân cho ca này. Quản lý sẽ giao khi có.</p></div>
  ${fix.length ? `<div class="note" role="alert"><b>Cần bổ sung:</b> ${fix.length} việc bị trả lại. Xem lý do trong từng việc.</div>` : ""}
  <h2 style="margin:18px 0 8px">Việc cần làm</h2>
  ${sorted.length ? `<div class="card">${sorted.map((t) => taskRow(t)).join("")}</div>` : `<div class="empty">Bạn không còn việc nào đang mở.</div>`}`;
}

// ───────── Công việc ─────────
function myState(t) { return t.assignees.find((a) => a.staffId === me().staffCode)?.state; }
function taskRow(t, showWho) {
  const f = flags(t, nowD()), as = t.assignees.find((a) => a.staffId === me().staffCode);
  const lvl = f.includes("overdue") ? "bad" : stLevel(t.state);
  const pb = primaryBtn(t, as);
  return `<div class="row"><div class="t"><b>${esc(t.title)}</b> ${f.includes("overdue") ? chip("bad", "Quá hạn") : ""}${t.priority === "urgent" || t.priority === "high" ? chip("warn", t.priority === "urgent" ? "Khẩn" : "Ưu tiên cao") : ""}<div class="small muted">Kết quả cần đạt: ${esc(t.outcome)}</div>
    <div class="small">${chip(lvl === "bad" && !f.includes("overdue") ? "bad" : stLevel(t.state), LABEL[t.state])} Hạn ${fmtTime(t.dueAt)}${showWho || isMgr() ? ` · ${esc(t.assignees.map((a) => a.staffId).join(", "))}` : ""}</div></div>
    <div class="split">${pb || ""}<button data-act="open" data-id="${t.id}">Chi tiết</button></div></div>`;
}
function primaryBtn(t, as) {
  if (!as) return "";
  const st = as.state;
  if (st === "assigned") return `<button class="primary" data-act="start" data-id="${t.id}">Bắt đầu</button>`;
  if (st === "in_progress") return `<button class="primary" data-act="submit" data-id="${t.id}">Nộp kết quả</button>`;
  if (st === "needs_fix") return `<button class="primary" data-act="submit" data-id="${t.id}">Bổ sung</button>`;
  return "";
}
function pageWork() {
  const f = S.filter, n = nowD();
  const list = S.tasks.filter((t) => ({ mine: t.assignees.some((a) => a.staffId === me().staffCode), all: true, overdue: flags(t, n).includes("overdue"), review: ["submitted", "reviewing"].includes(t.state), done: t.state === "passed" }[f])).sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
  const tabs = isMgr() ? [["mine", "Của tôi"], ["all", "Tất cả"], ["overdue", "Quá hạn"], ["review", "Chờ kiểm tra"], ["done", "Đã đạt"]] : [["mine", "Của tôi"], ["done", "Đã đạt"]];
  return `<div class="tabs" role="group" aria-label="Lọc công việc">${tabs.map(([k, l]) => `<button data-act="filter" data-f="${k}" aria-pressed="${f === k}">${l}</button>`).join("")}</div>
  ${list.length ? `<div class="card">${list.map((t) => taskRow(t, true)).join("")}</div>` : `<div class="empty">Không có việc nào trong mục này.</div>`}
  ${isMgr() ? `<p class="small muted">“Đã nộp” chưa phải “Đạt”: chỉ người kiểm tra mới chấm Đạt. “Đạt” cũng chưa có nghĩa là có hiệu quả kinh doanh.</p>` : ""}`;
}
async function openTask(id) {
  const t = S.tasks.find((x) => x.id == id), mgr = isMgr(), f = flags(t, nowD());
  const body = `<h2 id="dlg-title">${esc(t.title)}</h2><p>${chip(stLevel(t.state), LABEL[t.state])} ${f.includes("overdue") ? chip("bad", "Quá hạn") : ""} <span class="small muted">Hạn ${fmtTime(t.dueAt)}</span></p>
    <p><b>Kết quả cần đạt:</b> ${esc(t.outcome)}</p><p class="small"><b>Trạng thái:</b> ${esc(outcomeLabel(t))}${t.goalRef ? ` · Mục tiêu liên quan: ${esc(t.goalRef)}` : ""}</p>
    ${t.checklist.length ? `<h3>Tiêu chuẩn hoàn thành</h3><ul>${t.checklist.map((c) => `<li>${esc(c.text || c.id)}${c.required ? " (bắt buộc)" : ""}</li>`).join("")}</ul>` : ""}
    ${t.requiredEvidence.length ? `<p class="small">Bằng chứng yêu cầu: ${t.requiredEvidence.map((k) => (k === "photo" ? "ảnh" : esc(k))).join(", ")}</p>` : ""}
    <h3>Người thực hiện</h3>${t.assignees.map((a) => `<div class="row"><div class="t">${esc(a.staffId)} ${chip(stLevel(a.state), LABEL[a.state])}${a.blocked ? `<div class="small">Bị chặn: ${esc(a.blocked.reason)} (cần ${esc(a.blocked.helperId)} hỗ trợ)</div>` : ""}${(a.evidence || []).length ? `<div class="small muted">Đã nộp: ${a.evidence.map((e) => esc(e.name || e.kind)).join(", ")}</div>` : ""}</div>
      <div class="split">${mgr && ["submitted", "reviewing"].includes(a.state) ? `<button class="primary" data-act="pass" data-id="${t.id}" data-s="${esc(a.staffId)}">Đạt</button><button data-act="reject" data-id="${t.id}" data-s="${esc(a.staffId)}">Cần bổ sung</button>` : ""}${mgr && a.state === "blocked" ? `<button data-act="unblock" data-id="${t.id}" data-s="${esc(a.staffId)}">Mở chặn</button>` : ""}
      ${a.staffId === me().staffCode && ["assigned", "in_progress", "needs_fix"].includes(a.state) ? `<button data-act="block" data-id="${t.id}">Xin hỗ trợ</button>` : ""}</div></div>`).join("")}
    ${mgr && t.state === "passed" ? `<div class="note">Việc đã Đạt nhưng ${t.businessEffect === "confirmed" ? "đã được ghi nhận có hiệu quả kinh doanh" : "chưa đánh giá hiệu quả kinh doanh"}. <div class="split"><button data-act="effect" data-id="${t.id}" data-v="confirmed">Ghi nhận có hiệu quả</button><button data-act="effect" data-id="${t.id}" data-v="none">Ghi nhận không</button></div></div>` : ""}
    <div class="actions">${mgr && !["passed", "cancelled"].includes(t.state) ? `<button class="danger" data-act="cancel" data-id="${t.id}">Hủy việc</button>` : ""}<button data-act="close">Đóng</button></div>`;
  const d = $("#dlg"); $("#dlg-form").innerHTML = body; d.onclose = null; d.returnValue = ""; d.showModal();
}
async function act(a, ds) {
  const id = ds.id ? (isNaN(ds.id) ? ds.id : +ds.id) : null, t = S.tasks.find((x) => x.id === id);
  if (a === "filter") { S.filter = ds.f; return render(); }
  if (a === "close") return $("#dlg").close();
  if (a === "open") return openTask(id);
  const done = () => { if ($("#dlg").open) $("#dlg").close(); };
  if (a === "start") return run(() => S.api.transition(id, "start", {}), "Đã bắt đầu");
  if (a === "submit") {
    const live = S.api.mode === "live";
    const r = await ask(`Nộp kết quả: ${t.title}`, [
      ...(t.checklist.length ? [{ html: `<fieldset class="chk" style="border:0;padding:0"><legend><b>Checklist</b></legend>${t.checklist.map((c) => `<label class="chk"><input type="checkbox" name="checked" value="${esc(c.id)}">${esc(c.text || c.id)}${c.required ? " (bắt buộc)" : ""}</label>`).join("")}</fieldset>` }] : []),
      ...t.requiredEvidence.map((k) => ({ html: `<label>Bằng chứng: ${k === "photo" ? "ảnh" : esc(k)} ${live ? `<input type="text" name="ev_${esc(k)}" placeholder="Dán liên kết ảnh đã tải lên">` : `<input type="file" name="ev_${esc(k)}" accept="image/*" capture="environment">`}</label>` })),
      { label: "Ghi chú (nếu có)", name: "note" }], "Nộp");
    if (!r) return;
    const evidence = t.requiredEvidence.map((k) => { const v = r["ev_" + k]; const nm = v?.name ?? v; return nm ? { kind: k, name: nm } : null; }).filter(Boolean);
    const checked = [].concat(r.checked || []);
    return run(() => S.api.transition(id, "submit", { evidence, checked, note: r.note }), "Đã nộp. Chờ người kiểm tra xác nhận Đạt.");
  }
  if (a === "block") { const r = await ask("Xin hỗ trợ", [{ label: "Bạn đang vướng gì?", name: "reason", required: true }, { label: "Cần ai hỗ trợ (mã người)?", name: "helperId", type: "text", required: true }]); done(); if (r) return run(() => S.api.transition(id, "block", { reason: r.reason, helperId: r.helperId }), "Đã gửi yêu cầu hỗ trợ"); return; }
  if (a === "pass") { done(); return run(() => S.api.transition(id, "pass", { staffId: ds.s }), "Đã chấm Đạt"); }
  if (a === "reject") { const r = await ask("Yêu cầu bổ sung", [{ label: "Cần bổ sung gì?", name: "note", required: true }]); done(); if (r) return run(() => S.api.transition(id, "reject", { staffId: ds.s, note: r.note }), "Đã trả lại để bổ sung"); return; }
  if (a === "unblock") { done(); return run(() => S.api.transition(id, "unblock", { staffId: ds.s }), "Đã mở chặn"); }
  if (a === "cancel") { const r = await ask("Hủy việc", [{ label: "Lý do hủy", name: "reason", required: true }], "Hủy việc"); done(); if (r) return run(async () => { for (const as of t.assignees) if (!["passed", "cancelled"].includes(as.state)) await S.api.transition(id, "cancel", { staffId: as.staffId, reason: r.reason }); }, "Đã hủy việc"); return; }
  if (a === "effect") { done(); return run(() => S.api.recordEffect(id, ds.v), "Đã ghi nhận"); }
  if (a === "confirm") return run(() => S.api.confirmMetric(ds.id), "Đã xác nhận số liệu");
  if (a === "decide") return run(() => S.api.decideProposal(id, ds.v), ds.v === "approved" ? "Đã duyệt đề xuất" : "Đã từ chối đề xuất");
  if (a === "brief") { S.briefOpen = true; return render(); }
}

// ───────── Kinh doanh & thi đua ─────────
function pageBiz() {
  const ov = S.ov, roll = rollup(metricsOf());
  if (!ov.metrics.length) return `<div class="empty"><b>Chưa có số liệu kinh doanh.</b><br>Hệ thống chưa nhận được ảnh BI hoặc tệp xuất nào cho siêu thị này.</div>`;
  const t = roll.ok ? roll.total : null;
  let need = "";
  if (t) {
    const from = addDays(roll.dataThrough, 1), to = `${roll.dataThrough.slice(0, 8)}${String(t.total).padStart(2, "0")}`;
    const w = dayWeights({ fromDate: from, toDate: to, weekendFactor: 1 });   // chưa có lịch ca đủ cả tháng / hệ số cuối tuần: dùng mô hình cơ sở
    const r = requiredPerDay(t.gap[100], w), avg = r.perDay.length ? t.gap[100] / r.perDay.length : null;
    need = `<div class="card" style="margin-top:12px"><h3>Cần bán mỗi ngày còn lại để đạt 100%</h3><div class="v num" style="font-size:1.5rem;font-weight:700">${fmtMoney(avg)}/ngày</div><p class="small muted">Mô hình cơ sở: khoảng thiếu ${fmtMoney(t.gap[100])} chia đều ${r.perDay.length} ngày (${fmtDate(from)}–${fmtDate(to)}).</p><ul class="small muted">${r.assumptions.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`;
  }
  const ranked = rankContests(ov.contests || []);
  return `${roll.ok ? statusBar(roll) : ""}${channelTable(roll)}${need}
  ${ov.queue.length ? `<h2 style="margin:18px 0 8px">Hàng chờ số nghi sai</h2><div class="card">${ov.queue.map((q) => `<div class="row"><div class="t">${chip("bad", "Cách ly")} <b>${esc(q.channel || "")}</b> · ${fmtTime(q.when)}<ul class="small">${q.issues.map((i) => `<li>${esc(i.msg || i)}</li>`).join("")}</ul><span class="small muted">Số này chưa được dùng để tính. Cần người có quyền kiểm tra ảnh gốc.</span></div></div>`).join("")}</div>` : ""}
  <h2 style="margin:18px 0 8px">Môn thi đua</h2>
  ${ranked.length ? `<div class="card">${ranked.map((c) => `<div class="row"><div class="t"><b>${esc(c.name)}</b><div class="small muted">${esc(c.reasons.join(" · "))}</div></div>${chip(c.bucket === "hold" ? "ok" : c.bucket === "risk" ? "bad" : "warn", c.bucket === "hold" ? "Giữ" : c.bucket === "risk" ? "Rủi ro" : "Nên đẩy")}</div>`).join("")}</div>` : `<div class="empty">Chưa nhập thể lệ thi đua. Hệ thống không tự suy đoán thể lệ.</div>`}
  <p class="small muted">Xếp ưu tiên dựa trên khoảng thiếu, giá trị, khả năng đạt; thiếu dữ liệu nào thì ghi rõ giả định ở từng dòng.</p>`;
}

// ───────── Đội ngũ ─────────
function pageTeam() {
  const staff = S.ov.staff?.length ? S.ov.staff : [...new Set(S.tasks.flatMap((t) => t.assignees.map((a) => a.staffId)))].map((c) => ({ code: c, name: c }));
  if (!staff.length) return `<div class="empty">Chưa có dữ liệu nhân sự hoặc chưa có việc được giao.</div>`;
  const n = nowD(), sh = S.ov.shifts?.[S.ov.today] || {};
  const rows = staff.map((s) => {
    const ts = S.tasks.filter((t) => t.assignees.some((a) => a.staffId === s.code)), st = (x) => ts.filter((t) => t.assignees.find((a) => a.staffId === s.code).state === x).length;
    const od = ts.filter((t) => flags(t, n).includes("overdue")).length, slot = Object.entries(sh).find(([, l]) => l.includes(s.code));
    const lvl = st("blocked") ? "bad" : od || st("needs_fix") ? "warn" : "ok";
    return `<tr><td>${esc(s.name)} <span class="muted small">(${esc(s.code)})</span></td><td>${slot ? "Ca " + slot[0] : "—"}</td><td class="n num">${st("assigned") + st("in_progress")}</td><td class="n num">${st("submitted") + st("reviewing")}</td><td class="n num">${st("passed")}</td><td class="n num">${od}</td><td>${chip(lvl, st("blocked") ? "Bị chặn, cần hỗ trợ" : od ? "Có việc quá hạn" : st("needs_fix") ? "Cần bổ sung" : "Đúng tiến độ")}</td></tr>`;
  }).join("");
  return `<div class="tbl" tabindex="0" role="region" aria-label="Tiến độ đội ngũ, cuộn ngang"><table><thead><tr><th>Nhân viên</th><th>Ca hôm nay</th><th class="n">Đang làm</th><th class="n">Chờ kiểm tra</th><th class="n">Đã đạt</th><th class="n">Quá hạn</th><th>Tình trạng</th></tr></thead><tbody>${rows}</tbody></table></div><p class="small muted">Số việc đếm theo từng người. Việc nhiều người chỉ Đạt khi đủ theo quy tắc tổng hợp của việc đó.</p>`;
}

// ───────── Trợ lý ─────────
function pageAi() {
  const ov = S.ov, pend = ov.proposals.filter((p) => p.status === "pending");
  return `<div class="note">Trợ lý hỏi đáp tự do bằng AI <b>chưa được kết nối</b> (cần Edge Function và khóa AI phía máy chủ). Các mục dưới đây chạy bằng quy tắc xác định.</div>
  ${isMgr() ? `<h2 style="margin:12px 0 8px">Đề xuất chờ duyệt (${pend.length})</h2>${pend.length ? `<div class="card">${pend.map((p) => `<div class="row"><div class="t"><b>${esc(p.title)}</b><div class="small">${esc(p.rationale)}</div><div class="small muted">Agent: ${esc(p.agent)} · Căn cứ: ${esc(p.data)}</div></div><div class="split"><button class="primary" data-act="decide" data-id="${p.id}" data-v="approved">Duyệt</button><button data-act="decide" data-id="${p.id}" data-v="rejected">Từ chối</button></div></div>`).join("")}</div>` : `<div class="empty">Không có đề xuất nào chờ duyệt.</div>`}
  <h2 style="margin:18px 0 8px">Báo cáo nhanh</h2><div class="card">${briefHtml()}</div>
  <h2 style="margin:18px 0 8px">Nhật ký Agent</h2>${ov.log.length ? `<div class="tbl" tabindex="0" role="region" aria-label="Nhật ký Agent, cuộn ngang"><table><thead><tr><th>Thời điểm</th><th>Agent</th><th>Hành động</th><th>Mức</th><th>Căn cứ</th><th>Kết quả</th></tr></thead><tbody>${ov.log.map((l) => `<tr><td>${fmtTime(l.at)}</td><td>${esc(l.agent)}</td><td>${esc(l.action)}</td><td>${l.mode === "execute" ? "Đã thực hiện" : l.mode === "propose" ? "Đề xuất" : "Từ chối"}</td><td>${esc(l.rule)}<div class="small muted">${esc(l.data)}</div></td><td>${esc(l.result)}${l.approvedBy ? ` · duyệt: ${esc(l.approvedBy)}` : ""}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">Chưa có hoạt động nào của Agent.</div>`}`
    : `<div class="empty">Nhân viên xem việc của mình ở mục “Việc”. Khi cần hỗ trợ, bấm “Xin hỗ trợ” trong việc đó.</div>`}`;
}

boot();
