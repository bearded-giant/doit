import { isSequenced } from "@doit/core/sequence.js";
import { isMineList, stripFooter } from "@doit/core/tools.js";
import { button, clip, currentName, discordApi, env, esc, rows } from "./discord.js";
import { loadPgStore } from "./pgStore.js";
import { getSetting, setSetting } from "./settings.js";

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

export const V2 = 1 << 15;
const PAGE = 25;
// 40 components per message: header, 10 rows of section + text + button, the other rows as one text, two selects, one button row
const DONE_ROWS = 10;
const TEXT_MAX = 4000;
const NOTES_MAX = 4000;
const LOCK = "select pg_advisory_xact_lock(4244)";
const PRIORITY_CHOICES = ["none", "important", "urgent", "critical"];

const option = (label, value, picked = false) => ({ label: String(label).slice(0, 100) || "?", value, ...(picked ? { default: true } : {}) });

// first, then the owner's lists, then the rest; a select holds 25 options and a value 100 chars
export function listOptions(store, first) {
    const names = store.listNames();
    const mine = names.filter(n => n !== first && isMineList(n, store.getList(n)));
    return [first, ...mine, ...names.filter(n => n !== first && !mine.includes(n))]
        .filter(n => names.includes(n) && n.length <= 100)
        .slice(0, 25)
        .map(n => option(n, n, n === first));
}

const notesOf = t => stripFooter(t.description || "").trim();

function line(t, n, depth) {
    const facts = [t.due_date && `due ${t.due_date}`, t.twin && `owed ${esc(t.twin.list)}`, notesOf(t) && "has notes"].filter(Boolean);
    const pri = t.priorities && PRIORITY_CHOICES.includes(t.priorities) ? `**${t.priorities}** ` : "";
    return `${"\u2003".repeat(depth)}${n}\\. ${t.in_progress ? "▶ " : ""}${pri}${esc(title(t).slice(0, 120))}${facts.map(f => ` · ${f}`).join("")}`;
}

export function boardMessage(store, listName, offset = 0) {
    const todos = store.getList(listName)?.todos || [];
    const pending = homeOrder(todos.filter(t => !t.done));
    const start = offset > 0 && offset < pending.length ? offset : 0;
    const page = pending.slice(start, start + PAGE).map(({ todo, depth }, i) => ({ todo, text: line(todo, start + i + 1, depth) }));
    const head = [`## ${esc(listName)}`, `${pending.length} pending, ${todos.length - pending.length} done`, ...(page.length ? [] : ["Nothing pending."])].join("\n");
    const quick = page.slice(0, DONE_ROWS);
    const rest = page.slice(DONE_ROWS).map(r => r.text).join("\n");
    const room = TEXT_MAX - head.length - quick.reduce((n, r) => n + r.text.length, 0);
    const lists = listOptions(store, listName);
    const nav = [
        button("Add item", "board:add", 1),
        start + PAGE < pending.length && button(`Show more (${pending.length - start - PAGE})`, `board:more:${start + PAGE}`),
        button(start > 0 ? "Back to top" : "Refresh", "board:refresh"),
    ].filter(Boolean);
    return {
        flags: V2,
        components: [
            { type: 10, content: head },
            ...quick.map(r => ({ type: 9, components: [{ type: 10, content: r.text }], accessory: button("Done", `board:done:${r.todo.id}`, 3) })),
            ...(rest && room > 50 ? [{ type: 10, content: clip(rest, room) }] : []),
            ...(lists.length ? [{ type: 1, components: [{ type: 3, custom_id: "board:list", placeholder: "Switch list", options: lists }] }] : []),
            ...(page.length ? [{ type: 1, components: [{ type: 3, custom_id: "board:item", placeholder: "Open an item", options: page.map((r, i) => option(`${start + i + 1}. ${title(r.todo)}`, r.todo.id)) }] }] : []),
            ...rows(nav),
        ],
    };
}

// edits the stored board message; none stored, or one deleted in Discord, posts a new one.
// `changed` limits it to writes that touched the board's list (the setting, or daily it fell back to).
export async function publishBoard(pool, { offset = 0, changed } = {}) {
    const { token, board } = env();
    if (!token || !board || (changed && !changed.length)) return null;
    const client = await pool.connect();
    try {
        await client.query("begin");
        await client.query(LOCK);
        const name = await currentName(client);
        if (changed && !changed.includes(name) && !changed.includes(await getSetting(client, "home_list", "daily"))) {
            await client.query("commit");
            return null;
        }
        const msg = boardMessage(await loadPgStore(client), name, offset);
        const stored = await getSetting(client, "board_message");
        let r = stored?.channel === board ? await discordApi("PATCH", `/channels/${board}/messages/${stored.id}`, msg) : null;
        if (!r || r.status === 404) {
            r = await discordApi("POST", `/channels/${board}/messages`, msg);
            if (r.ok && r.json.id) await setSetting(client, "board_message", { channel: board, id: r.json.id });
        }
        await client.query("commit");
        return r;
    } catch (err) {
        await client.query("rollback").catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

// a private card: title, facts, every line of the notes (the rest in follow-ups), and the item's buttons
export function itemCard(list, todo) {
    const facts = [esc(list), todo.twin && `owed · ${esc(todo.twin.list)}`, todo.done ? "done" : todo.in_progress && "in progress", `priority ${todo.priorities || "none"}`, todo.due_date && `due ${todo.due_date}`];
    const [first, ...rest] = chunks(`**${esc(title(todo))}**\n${facts.filter(Boolean).join(" · ")}\n\n${notesOf(todo) || "No notes."}`, 2000);
    const id = todo.id;
    const buttons = todo.done ? [] : [button("Done", `item:done:${id}`, 3), button(todo.in_progress ? "Stop" : "Start", `item:${todo.in_progress ? "stop" : "start"}:${id}`)];
    return { first: { content: first, components: rows([...buttons, button("Edit", `item:edit:${id}`), button("Delete", `item:delete:${id}`, 4)]) }, rest };
}

const field = (label, component) => ({ type: 18, label, component });
const input = (custom_id, value, extra) => ({ type: 4, custom_id, style: 1, ...(value ? { value } : {}), ...extra });

// add, edit, and Save to doit share one form; notes past the input's 4000 chars show as text and save keeps them
export function itemModal(store, { list = "daily", todo = {}, notes, edit = false } = {}) {
    const description = notes ?? notesOf(todo);
    const keep = edit && description.length > NOTES_MAX;
    const priority = PRIORITY_CHOICES.includes(todo.priorities) ? todo.priorities : "none";
    return {
        type: 9,
        data: {
            custom_id: edit ? `item:edit:${todo.id}${keep ? ":k" : ""}` : "item:add",
            title: edit ? "Edit item" : "Add item",
            components: [
                field("Title", input("title", title(todo).slice(0, 200), { max_length: 200, required: true })),
                field("List", { type: 3, custom_id: "list", options: listOptions(store, list) }),
                field("Priority", { type: 3, custom_id: "priority", options: PRIORITY_CHOICES.map(p => option(p, p, p === priority)) }),
                field("Due", input("due", todo.due_date, { max_length: 10, required: false, placeholder: "YYYY-MM-DD" })),
                keep
                    ? { type: 10, content: `Notes run ${description.length} chars, past Discord's ${NOTES_MAX}-char input. Edit them in nvim or tmux; saving here keeps them.` }
                    : field("Notes", input("notes", description, { style: 2, max_length: NOTES_MAX, required: false })),
            ],
        },
    };
}

// a modal submission's values by custom_id, from labels or legacy action rows
export function modalValues(components = []) {
    const out = {};
    const walk = list => {
        for (const c of list || []) {
            if (c.custom_id) out[c.custom_id] = c.values ? c.values[0] : c.value;
            walk(c.components);
            if (c.component) walk([c.component]);
        }
    };
    walk(components);
    return out;
}
