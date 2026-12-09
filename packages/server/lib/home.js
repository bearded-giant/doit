import { isSequenced } from "@doit/core/sequence.js";

const PRIORITY_RANK = { critical: 4, urgent: 3, important: 2 };
const priorityRank = t => (typeof t.priorities === "string" && PRIORITY_RANK[t.priorities]) || 1;

// mirrors lua/doit/modules/todos/state/sorting.lua origin()
export function origin(t) {
    if (typeof t.source === "string" && t.source) return t.source === "mcp" ? "claude" : "mine";
    if (t.twin && typeof t.twin === "object") return "claude";
    const s = (t.text || "").trimStart();
    return /^claude:|^\[[^\[\]]+\]|^\d+[a-z]*\.\s/.test(s) ? "claude" : "mine";
}

// the nvim comparator: done last, mine before claude, in progress first, sequence, priority, order, due, age
function lessThan(a, b) {
    if (Boolean(a.done) !== Boolean(b.done)) return a.done ? 1 : -1;
    if (!a.done) {
        const am = origin(a) === "mine";
        const bm = origin(b) === "mine";
        if (am !== bm) return am ? -1 : 1;
    }
    if (Boolean(a.in_progress) !== Boolean(b.in_progress)) return a.in_progress ? -1 : 1;
    const as = isSequenced(a);
    const bs = isSequenced(b);
    if (as !== bs) return as ? -1 : 1;
    if (as && a.sequence !== b.sequence) return a.sequence - b.sequence;
    if (priorityRank(a) !== priorityRank(b)) return priorityRank(b) - priorityRank(a);
    if (a.order_index && b.order_index && a.order_index !== b.order_index) return a.order_index - b.order_index;
    if (a.due_date && b.due_date && a.due_date !== b.due_date) return a.due_date < b.due_date ? -1 : 1;
    if (a.due_date && !b.due_date) return -1;
    if (!a.due_date && b.due_date) return 1;
    return (a.created_at || 0) - (b.created_at || 0);
}

// nvim order with each subtree kept together under its parent
export function homeOrder(todos) {
    const byId = new Map(todos.map(t => [t.id, t]));
    const children = new Map();
    const roots = [];
    for (const t of todos) {
        const parent = t.parent_id ? byId.get(t.parent_id) : null;
        if (parent && parent !== t) {
            if (!children.has(t.parent_id)) children.set(t.parent_id, []);
            children.get(t.parent_id).push(t);
        } else roots.push(t);
    }
    roots.sort(lessThan);
    for (const g of children.values()) g.sort(lessThan);
    const out = [];
    const seen = new Set();
    const emit = (t, depth) => {
        if (seen.has(t.id)) return;
        seen.add(t.id);
        out.push({ todo: t, depth });
        for (const c of children.get(t.id) || []) emit(c, depth + 1);
    };
    for (const r of roots) emit(r, 0);
    for (const t of todos) if (!seen.has(t.id)) out.push({ todo: t, depth: 0 });
    return out;
}

export const title = t => (t.text || "").split("\n")[0].replace(/\s*\[id:[^\]]+\]\s*$/, "");

// split on line breaks so formatting stays whole, except in one overlong line
export function chunks(text, size) {
    const out = [];
    let cur = null;
    for (const line of text.split("\n")) {
        for (const part of line.match(new RegExp(`[\\s\\S]{1,${size}}`, "g")) || [""]) {
            if (cur !== null && cur.length + 1 + part.length > size) {
                out.push(cur);
                cur = part;
            } else cur = cur === null ? part : `${cur}\n${part}`;
        }
    }
    if (cur) out.push(cur);
    return out;
}
