// Sinh việc định kỳ: mỗi kỳ một bản ghi riêng, chạy lại không trùng (khóa xác định), gắn đúng người theo lịch ca.
import { addDays, dowOf } from "./time.js";

/** Khóa duy nhất: template + kỳ + ca. DB đặt UNIQUE trên khóa này => chạy lại vô hại. */
export const occurrenceKey = (templateId, date, slot = "") => `${templateId}:${date}:${slot}`;

/** Kỳ nào áp dụng cho ngày này? rule: {freq:'daily'|'weekly'|'monthly', dow?:[0..6], dom?:[1..31], slots?:[1..6]} */
export function matchesDate(rule, date) {
  if (rule.freq === "daily") return true;
  if (rule.freq === "weekly") return (rule.dow || []).includes(dowOf(date));
  if (rule.freq === "monthly") return (rule.dom || []).includes(Number(date.slice(8, 10)));
  return false;
}

/**
 * generate({templates, from, to, roster, existingKeys, absent})
 *  templates: [{id, version, active, rule, role, perSlot, dueTime, title, ...}]
 *  roster   : {[date]: {[slot]: [{staffId, role}]}}   (lịch ca)
 *  absent   : Set 'date|staffId'  (nghỉ/đổi ca)
 * Trả {created:[...], skipped:[{key,reason}], unassigned:[...]}
 * - Việc đã tồn tại (existingKeys) KHÔNG bị tạo lại và KHÔNG bị sửa theo mẫu mới (lịch sử đã chốt giữ nguyên).
 * - Mỗi bản ghi lưu `templateVersion` + bản chụp `snapshot` để đổi mẫu sau này không sửa ngược.
 */
export function generate({ templates, from, to, roster = {}, existingKeys = new Set(), absent = new Set() }) {
  const created = [], skipped = [], unassigned = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    for (const tpl of templates) {
      if (!tpl.active || !matchesDate(tpl.rule, d)) continue;
      const slots = tpl.perSlot ? tpl.rule.slots || [] : [""];
      for (const slot of slots) {
        const key = occurrenceKey(tpl.id, d, slot);
        if (existingKeys.has(key)) { skipped.push({ key, reason: "đã có" }); continue; }
        const pool = (tpl.perSlot ? roster[d]?.[slot] : Object.values(roster[d] || {}).flat()) || [];
        const eligible = pool.filter((p) => (!tpl.role || p.role === tpl.role) && !absent.has(`${d}|${p.staffId}`));
        const uniq = [...new Map(eligible.map((p) => [p.staffId, p])).values()];
        const pick = tpl.assignAll ? uniq : uniq.slice(0, 1);
        if (!pick.length) { unassigned.push({ key, date: d, slot, title: tpl.title, reason: pool.length ? "người trong ca đang nghỉ/không đủ vai trò" : "chưa có lịch ca" }); continue; }
        created.push({
          key, templateId: tpl.id, templateVersion: tpl.version, date: d, slot,
          title: tpl.title, dueAt: `${d}T${tpl.dueTime || "21:00"}`, assignees: pick.map((p) => ({ staffId: p.staffId, state: "assigned" })),
          snapshot: { checklist: tpl.checklist || [], requiredEvidence: tpl.requiredEvidence || [], rule: tpl.aggregate || "all" },
          source: "recurrence",
        });
        existingKeys.add(key);
      }
    }
  }
  return { created, skipped, unassigned };
}

/** Bàn giao khi người được giao nghỉ/đổi ca: chuyển cho người trong ca cùng vai trò; ghi lại để truy vết. */
export function handover(task, { absentStaffId, roster, date, slot, now = new Date() }) {
  const pool = (roster[date]?.[slot] || []).filter((p) => p.staffId !== absentStaffId && !task.assignees.some((a) => a.staffId === p.staffId));
  const slotIdx = task.assignees.findIndex((a) => a.staffId === absentStaffId);
  if (slotIdx < 0 || ["passed", "cancelled", "submitted", "reviewing"].includes(task.assignees[slotIdx].state)) return { changed: false, reason: "không cần bàn giao" };
  if (!pool.length) return { changed: false, reason: "không có người thay thế trong ca", escalate: true };
  const t = structuredClone(task);
  t.assignees[slotIdx] = { staffId: pool[0].staffId, state: "assigned", handoverFrom: absentStaffId, handoverAt: now.toISOString() };
  return { changed: true, task: t, to: pool[0].staffId };
}
