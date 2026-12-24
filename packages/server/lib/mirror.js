import { randomUUID } from "crypto";
import { OWED_LIST, isMirrored, stripFooter } from "@doit/core/tools.js";
import { DEP_SUFFIX, parseDeps, parseTodoText } from "@doit/core/todo-text.js";
import { discordApi, env, uuidv5 } from "./discord.js";
import { logError } from "./http.js";
import { botId, notionApi, notionEnv, notionReady, queryAll } from "./notion.js";
import { bodyKey, fromNotion, mergeBody, tidy, toNotion } from "./notionText.js";
import { applyOps } from "./runner.js";
import { secretsIn } from "./secrets.js";
import { getSetting, setSetting } from "./settings.js";

const RUN_LOCK = 4245;
const WAIT_LOCK = 4246;
const DEBOUNCE_MS = 2000;
const BUDGET_MS = 200000;
const PARALLEL = 3;
const DONE_DAYS = 7;
const MAX_DELETES = 5;
// last_edited_time is rounded down to the minute, so a body read inside that minute may miss a later edit in it
const SETTLED_MS = 90000;
const SECURITY_LIST = "security-tickets";
const HIDDEN_TITLE = "Hidden: the title holds a credential";
const PRIORITIES = ["critical", "urgent", "important"];
const OPEN = "Open";
const DOING = "In progress";
const DONE = "Done";
const STATUS_TOOLS = { [OPEN]: "revert_todo", [DOING]: "start_todo", [DONE]: "complete_todo" };

const ITEM_COLUMNS = ["Title", "List", "Type", "Status", "Priority", "Due", "doit id"];
const LIST_COLUMNS = ["Name", "Mirror", "Open count", "doit id"];
const ITEM_FIELDS = ["title", "list", "type", "status", "priority", "due", "id"];
const LIST_FIELDS = ["name", "mirror", "count", "id"];

const sleep = ms => new Promise(r => setTimeout(r, ms));
const clean = s => String(s || "").replace(/\s+/g, " ").trim();
const words = prop => clean((prop?.title || prop?.rich_text || []).map(t => t.plain_text).join(""));
const rich = s => (s ? [{ type: "text", text: { content: s.slice(0, 2000) } }] : []);
const differs = (fields, a, b) => fields.filter(f => a[f] !== b[f]);

function check(m) {
    if (m.lost) throw new Error("the pass lost its lock");
    if (Date.now() > m.until) throw new Error("the pass ran out of time");
}

// nothing is still writing when this returns or throws
async function each(m, items, fn) {
    let next = 0;
    const done = await Promise.allSettled(Array.from({ length: PARALLEL }, async () => {
        while (next < items.length) {
            try {
                check(m);
                await fn(items[next++]);
            } catch (err) {
                next = items.length;
                throw err;
            }
        }
    }));
    const failed = done.find(d => d.status === "rejected");
    if (failed) throw failed.reason;
}

// One pass runs and at most one waits. A caller that finds one waiting leaves: the waiting pass has read nothing yet,
// so it sees this caller's change too. Locks sit in their own transactions; rows are written outside them, so a pass
// cut short keeps what it did.
export async function runMirror(pool, { force = false, debounce = DEBOUNCE_MS } = {}) {
    if (!notionReady()) return 0;
    if (force) await setSetting(pool, "notion_due", true);
    const m = { pool, applied: 0, failed: 0, skip: new Set(), lost: false, until: Date.now() + BUDGET_MS };
    const lost = () => {
        m.lost = true;
    };
    const waiter = await pool.connect();
    waiter.on("error", lost);
    let runner;
    try {
        await waiter.query("begin");
        if (!(await waiter.query("select pg_try_advisory_xact_lock($1) as ok", [WAIT_LOCK])).rows[0].ok) return 0;
        await sleep(debounce);
        runner = await pool.connect();
        runner.on("error", lost);
        await runner.query("begin");
        await runner.query("select pg_advisory_xact_lock($1)", [RUN_LOCK]);
        await waiter.query("commit");
        return Date.now() > m.until ? 0 : await pass(m);
    } finally {
        for (const client of [waiter, runner].filter(Boolean)) {
            await client.query("rollback").catch(() => {});
            client.off("error", lost);
            client.release(m.lost);
        }
    }
}

async function pass(m) {
    const { pool } = m;
    const due = await getSetting(pool, "notion_due", false);
    if (!due && (await topSeq(pool)) <= Number(await getSetting(pool, "notion_cursor", 0))) return 0;
    if (due) await setSetting(pool, "notion_due", false);
    try {
        m.bot = await botId();
        m.rows = new Map((await pool.query("select page_id, kind, doit_id, seen, edited from notion_rows")).rows.map(r => [r.page_id, r]));
        await loadLists(m);
        const { lists, items } = notionEnv();
        const listPages = await queryAll(lists, LIST_COLUMNS);
        const itemPages = await queryAll(items, ITEM_COLUMNS);
        await pullLists(m, listPages);
        await pullItems(m, itemPages);
        const cursor = await topSeq(pool);
        await loadLists(m);
        await pushLists(m);
        await pushItems(m);
        if (m.failed) await setSetting(pool, "notion_due", true);
        else await setSetting(pool, "notion_cursor", cursor);
    } catch (err) {
        await setSetting(pool, "notion_due", true);
        logError("notion", err);
    }
    return m.applied;
}

async function topSeq(pool) {
    const r = await pool.query(
        `select coalesce(max(change_seq), 0) as seq from lists where name = $1 or doc->'_metadata'->>'mirror' = 'true'
         or id::text in (select doit_id from notion_rows where kind = 'list')`,
        [OWED_LIST],
    );
    return Number(r.rows[0].seq);
}

async function loadLists(m) {
    const { rows } = await m.pool.query("select id, name, doc from lists where deleted_at is null order by name");
    m.lists = new Map(rows.map(r => [r.id, r]));
    m.todos = new Map(rows.flatMap(list => (list.doc.todos || []).map(todo => [todo.id, { todo, list }])));
}

const listNamed = (m, name) => [...m.lists.values()].find(l => l.name === name);
const rowOf = (m, kind, doitId) => [...m.rows.values()].find(r => r.kind === kind && r.doit_id === doitId);

// adds repeat safely because their op id comes from the page; every other op sets a state and may run twice
async function op(m, tool, args, opId = randomUUID()) {
    check(m);
    const [r] = await applyOps(m.pool, [{ op_id: opId, ts: Date.now(), tz: env().tz, source: "user", tool, args }], { host: "notion" });
    if (r.retry) throw new Error(r.error);
    if (r.status === "failed") logError("notion:op", new Error(r.error), { tool });
    if (r.status === "applied") m.applied++;
    return r;
}

async function saveRow(m, row) {
    m.rows.set(row.page_id, row);
    await m.pool.query(
        `insert into notion_rows (page_id, kind, doit_id, seen, edited) values ($1, $2, $3, $4, $5)
         on conflict (page_id) do update set seen = excluded.seen, edited = excluded.edited`,
        [row.page_id, row.kind, row.doit_id, JSON.stringify(row.seen), row.edited ?? null],
    );
}

async function dropRow(m, row) {
    m.rows.delete(row.page_id);
    await m.pool.query("delete from notion_rows where page_id = $1", [row.page_id]);
}

const trash = pageId => notionApi("PATCH", `/pages/${pageId}`, { in_trash: true });

async function readBody(pageId) {
    const page = await notionApi("GET", `/pages/${pageId}/markdown`);
    if (page.truncated) throw new Error("a row body came back truncated");
    return fromNotion(page.markdown);
}

// pages that were rows and are not listed any more: trashed ones come back, a page that only moved away is left alone
async function trashedRows(m, kind, pages) {
    const listed = new Set(pages.map(p => p.id));
    const out = [];
    await each(m, [...m.rows.values()].filter(r => r.kind === kind && !listed.has(r.page_id)), async row => {
        try {
            if ((await notionApi("GET", `/pages/${row.page_id}`)).in_trash) return void out.push(row);
        } catch (err) {
            if (err.status !== 404) throw err;
        }
        m.skip.add(row.page_id);
        logError("notion", new Error("a row left its database"), { kind });
    });
    return out;
}

function listName(typed) {
    const name = typed.replace(/\s+/g, "-").replace(/[^\w.-]/g, "").slice(0, 24).replace(/^[-.]+|[-.]+$/g, "");
    return name || null;
}

async function pullLists(m, pages) {
    for (const row of await trashedRows(m, "list", pages)) {
        const list = m.lists.get(row.doit_id);
        if (list && !row.seen.gone && list.name !== OWED_LIST && isMirrored(list.name, list.doc)) await op(m, "set_list_mirror", { name: list.name, mirror: false });
        await dropRow(m, row);
    }
    for (const page of pages) {
        const p = page.properties;
        const now = { name: words(p.Name), mirror: Boolean(p.Mirror?.checkbox), count: p["Open count"]?.number ?? null, id: words(p["doit id"]) };
        const row = m.rows.get(page.id);
        if (row) {
            if (row.seen.gone) continue;
            const list = m.lists.get(row.doit_id);
            const name = listName(now.name);
            const edits = differs(["name", "mirror"], now, row.seen);
            if (!list || !differs(LIST_FIELDS, now, row.seen).length) continue;
            if (edits.includes("mirror")) await op(m, "set_list_mirror", { name: list.name, mirror: now.mirror });
            if (edits.includes("name") && name && name !== list.name) await op(m, "rename_list", { old_name: list.name, new_name: name });
            await saveRow(m, { ...row, seen: now });
            continue;
        }
        let list;
        if (page.created_by?.id === m.bot) {
            list = m.lists.get(now.id);
            if (!list || rowOf(m, "list", now.id)) {
                await trash(page.id);
                continue;
            }
        } else {
            const name = listName(now.name);
            if (!name) continue;
            const r = await op(m, "create_list", { name, source: "user", mirror: true }, uuidv5(`notion:list:${page.id}`));
            if (r.status === "failed") continue;
            await loadLists(m);
            list = listNamed(m, name);
            if (!list) continue;
        }
        await saveRow(m, { page_id: page.id, kind: "list", doit_id: list.id, seen: now });
    }
    await loadLists(m);
}

function readItem(m, page, seen) {
    const p = page.properties;
    const lists = (p.List?.relation || []).map(r => m.rows.get(r.id)?.doit_id).filter(Boolean);
    const priority = clean(p.Priority?.select?.name).toLowerCase();
    return {
        title: words(p.Title),
        list: (lists.length > 1 ? lists.find(l => l !== seen?.list) : lists[0]) || "",
        type: clean(p.Type?.select?.name).replace(/[[\]]/g, ""),
        status: p.Status?.status?.name || OPEN,
        priority: PRIORITIES.includes(priority) ? priority : "",
        due: (p.Due?.date?.start || "").slice(0, 10),
        id: words(p["doit id"]),
        several: lists.length > 1,
    };
}

const settled = page => Date.now() - Date.parse(page.last_edited_time) > SETTLED_MS;

async function pullItems(m, pages) {
    await pullDeletes(m, await trashedRows(m, "item", pages));
    const fresh = [];
    const edits = [];
    for (const page of pages) {
        const row = m.rows.get(page.id);
        if (!row) fresh.push(page);
        else if (!row.seen.gone && m.todos.has(row.doit_id)) edits.push({ page, row });
    }
    const bodies = new Map();
    // a body this connection wrote moments ago is read on a later pass, or a bulk push would read everything back
    await each(m, edits.filter(({ page, row }) => page.last_edited_time !== row.edited && (settled(page) || page.last_edited_by?.id !== m.bot)), async ({ page }) => {
        try {
            bodies.set(page.id, await readBody(page.id));
        } catch (err) {
            logError("notion", err);
        }
    });
    for (const { page, row } of edits) await pullItem(m, page, row, bodies.get(page.id));
    for (const page of fresh) await pullNew(m, page);
}

async function pullDeletes(m, rows) {
    const asked = rows.filter(r => !r.seen.gone && m.todos.has(r.doit_id));
    // a held row stays held while it is in the trash, or restoring one of six would delete the other five
    const before = await getSetting(m.pool, "notion_held", []);
    const held = asked.filter(r => asked.length > MAX_DELETES || before.includes(r.doit_id)).map(r => r.doit_id).sort();
    if (JSON.stringify(held) !== JSON.stringify(before)) {
        await setSetting(m.pool, "notion_held", held);
        if (held.some(id => !before.includes(id))) await reportHeld(held.length);
    }
    for (const row of rows) {
        if (held.includes(row.doit_id)) {
            m.skip.add(row.page_id);
            continue;
        }
        if (asked.includes(row)) {
            const r = await op(m, "delete_todo", { id: row.doit_id });
            if (r.status !== "failed") m.todos.delete(row.doit_id);
        }
        await dropRow(m, row);
    }
}

async function reportHeld(count) {
    const text = `${count} rows were deleted in Notion at once, so doit deleted none of them. Restore them from Notion's trash, or delete the items in doit.`;
    logError("notion", new Error(text));
    if (env().token && env().feed) await discordApi("POST", `/channels/${env().feed}/messages`, { content: `**notion** · ${text}` });
}

async function pullItem(m, page, row, body) {
    const { todo, list } = m.todos.get(row.doit_id);
    const { seen } = row;
    const now = readItem(m, page, seen);
    // a held row takes title and status only: a new type or list there would let its details out
    const changed = new Set(differs(ITEM_FIELDS, now, seen));
    const taken = f => changed.has(f) && !seen.held;
    const args = {};
    if (changed.has("title") && now.title && seen.title !== HIDDEN_TITLE) {
        const prefix = todo.text.slice(0, todo.text.length - parseTodoText(todo.text).body.length);
        const deps = parseDeps(todo.text);
        args.text = `${prefix}${now.title}`;
        if (deps.length) args.deps = deps;
    }
    if (taken("type") && now.type) args.type = now.type;
    if (taken("priority")) args.priority = now.priority || "none";
    if (taken("due")) args.due = now.due;
    if (body && !seen.held && bodyKey(body.text) !== bodyKey(seen.body)) {
        const ours = stripFooter(todo.description);
        if (bodyKey(ours) !== bodyKey(body.text)) args.description = mergeBody(ours, seen.body, body.text);
    }
    if (Object.keys(args).length) await op(m, "update_todo", { id: todo.id, ...args });
    if (changed.has("status") && STATUS_TOOLS[now.status]) await op(m, STATUS_TOOLS[now.status], { id: todo.id });
    const target = taken("list") && m.lists.get(now.list);
    if (target && target.id !== list.id) await op(m, "move_todo", { id: todo.id, from_list: list.name, to_list: target.name });
    if (!changed.size && !body && !now.several) return;
    const next = { ...seen, ...now };
    // two lists on one row: the move is done, and an empty list here makes the push write the single one back
    if (now.several) next.list = "";
    delete next.several;
    if (body && !seen.held) Object.assign(next, { body: body.text, rich: body.rich });
    await saveRow(m, { ...row, seen: next, edited: body ? (settled(page) ? page.last_edited_time : null) : row.edited });
}

async function pullNew(m, page) {
    const { several, ...now } = readItem(m, page);
    let id;
    let body;
    if (page.created_by?.id === m.bot && now.id) {
        // a page made here with no record: a pass was cut short, or someone restored it from the trash
        id = now.id;
        if (!rowOf(m, "item", id) && !m.todos.has(id) && m.lists.has(now.list)) {
            await op(m, "restore_todo", { id, list: m.lists.get(now.list).name });
            await loadLists(m);
        }
        if (rowOf(m, "item", id) || !m.todos.has(id)) return void (await trash(page.id));
        body = await readBody(page.id);
    } else {
        const list = m.lists.get(now.list) || listNamed(m, OWED_LIST);
        const unknownList = !now.list && page.properties.List?.relation?.length;
        if (!now.title || !list || unknownList) return;
        body = await readBody(page.id);
        const args = { list: list.name, text: now.title, description: body.text, start: now.status === DOING };
        for (const k of ["type", "priority", "due"]) if (now[k]) args[k] = now[k];
        const r = await op(m, "add_todo", args, uuidv5(`notion:item:${page.id}`));
        id = [...String(r.text || "").matchAll(/\[id:([^\]\s]+)\]/g)].at(-1)?.[1];
        if (!id) return;
        if (r.status === "duplicate") {
            // added by a pass that was cut short; what was typed since is an edit like any other
            await loadLists(m);
            const found = m.todos.get(id);
            if (!found) return void (await trash(page.id));
            const row = { page_id: page.id, kind: "item", doit_id: id, seen: { ...fullState(found.todo, found.list), id: now.id } };
            await saveRow(m, row);
            return pullItem(m, page, row, body);
        }
        if (now.status === DONE) await op(m, "complete_todo", { id });
    }
    await saveRow(m, { page_id: page.id, kind: "item", doit_id: id, seen: { ...now, body: body.text, rich: body.rich } });
}

// marked before it is trashed, so a pass cut short never takes our own trashing for a person's delete
async function retire(m, row) {
    await saveRow(m, { ...row, seen: { ...row.seen, gone: true } });
    await trash(row.page_id);
    await dropRow(m, row);
}

async function guarded(m, items, fn) {
    await each(m, items, async item => {
        try {
            await fn(item);
        } catch (err) {
            m.failed++;
            logError("notion:push", err);
        }
    });
}

async function pushLists(m) {
    const wanted = [];
    for (const list of m.lists.values()) {
        const row = rowOf(m, "list", list.id);
        const mirror = isMirrored(list.name, list.doc);
        if (!row && !mirror) continue;
        wanted.push({ row, want: { name: list.name, mirror, count: mirror ? (list.doc.todos || []).filter(t => !t.done).length : null, id: list.id } });
    }
    await guarded(m, wanted, async ({ row, want }) => {
        const fields = row ? differs(LIST_FIELDS, want, row.seen) : LIST_FIELDS;
        if (!fields.length || (row && m.skip.has(row.page_id))) return;
        const all = { name: ["Name", { title: rich(want.name) }], mirror: ["Mirror", { checkbox: want.mirror }], count: ["Open count", { number: want.count }], id: ["doit id", { rich_text: rich(want.id) }] };
        const properties = Object.fromEntries(fields.map(f => all[f]));
        const page = row
            ? await notionApi("PATCH", `/pages/${row.page_id}`, { properties })
            : await notionApi("POST", "/pages", { parent: { type: "data_source_id", data_source_id: notionEnv().lists }, properties });
        await saveRow(m, { page_id: page.id, kind: "list", doit_id: want.id, seen: want });
    });
    await guarded(m, [...m.rows.values()].filter(r => r.kind === "list" && !m.lists.has(r.doit_id) && !m.skip.has(r.page_id)), row => retire(m, row));
}

function fullState(todo, list) {
    const { type, body } = parseTodoText(todo.text);
    return {
        title: clean(body.replace(DEP_SUFFIX, "")).slice(0, 2000),
        list: list.id,
        type: clean((type || "").replace(/,/g, " ")).slice(0, 100),
        status: todo.done ? DONE : todo.in_progress ? DOING : OPEN,
        priority: PRIORITIES.includes(todo.priorities) ? todo.priorities : "",
        due: /^\d{4}-\d{2}-\d{2}$/.test(todo.due_date || "") ? todo.due_date : "",
        id: todo.id,
        body: tidy(stripFooter(todo.description)),
    };
}

// what the row should show; an item that may not leave doit in full gives a title and a link to its list
export function itemState(todo, list) {
    const full = fullState(todo, list);
    const security = /^(sec|security)$/i.test(full.type) || [list.name, todo.twin?.list].includes(SECURITY_LIST);
    if (!security && !secretsIn([full.title, full.type, full.body].join("\n")).length) return full;
    const { web } = notionEnv();
    return {
        ...full,
        title: secretsIn(full.title).length ? HIDDEN_TITLE : full.title,
        type: "",
        priority: "",
        due: "",
        body: `Details stay in doit${web ? `: ${web.replace(/\/$/, "")}/?list=${encodeURIComponent(list.name)}` : "."}`,
        held: true,
    };
}

// only the columns that differ: one edited in Notion while the pass runs must not be written over
function itemProperties(m, want, fields = ITEM_FIELDS) {
    const pick = v => ({ select: v ? { name: v } : null });
    const listRow = rowOf(m, "list", want.list);
    const all = {
        title: ["Title", { title: rich(want.title) }],
        list: ["List", { relation: listRow ? [{ id: listRow.page_id }] : [] }],
        type: ["Type", pick(want.type)],
        status: ["Status", { status: { name: want.status } }],
        priority: ["Priority", pick(want.priority && want.priority[0].toUpperCase() + want.priority.slice(1))],
        due: ["Due", { date: want.due ? { start: want.due } : null }],
        id: ["doit id", { rich_text: rich(want.id) }],
    };
    return Object.fromEntries(fields.map(f => all[f]));
}

async function pushItems(m) {
    const since = Date.now() / 1000 - DONE_DAYS * 86400;
    const wanted = new Map();
    for (const { todo, list } of m.todos.values()) {
        if (isMirrored(list.name, list.doc) && (!todo.done || todo.completed_at >= since)) wanted.set(todo.id, itemState(todo, list));
    }
    const rows = new Map([...m.rows.values()].filter(r => r.kind === "item").map(r => [r.doit_id, r]));
    await guarded(m, [...rows.values()].filter(r => !wanted.has(r.doit_id) && !m.skip.has(r.page_id)), row => retire(m, row));
    await guarded(m, [...wanted.values()], async want => {
        const row = rows.get(want.id);
        if (row) return pushItem(m, row, want);
        const markdown = toNotion(want.body);
        const page = await notionApi("POST", "/pages", {
            parent: { type: "data_source_id", data_source_id: notionEnv().items },
            properties: itemProperties(m, want),
            ...(markdown ? { markdown } : {}),
        });
        await saveRow(m, { page_id: page.id, kind: "item", doit_id: want.id, seen: want });
    });
}

async function pushItem(m, row, want) {
    if (m.skip.has(row.page_id)) return;
    const { body, held, ...fields } = want;
    let next = row.seen;
    const stale = differs(ITEM_FIELDS, want, next);
    if (next.gone || stale.length) {
        if (stale.length) await notionApi("PATCH", `/pages/${row.page_id}`, { properties: itemProperties(m, want, stale) });
        next = { ...next, ...fields };
        delete next.gone;
        await saveRow(m, { ...row, seen: next, edited: null });
    }
    if (bodyKey(body) === bodyKey(next.body) && Boolean(held) === Boolean(next.held)) return;
    // details that must leave Notion go whatever the page holds; anything else is read again first
    if (!held) {
        if (next.rich) return;
        const there = await readBody(row.page_id);
        if (bodyKey(there.text) !== bodyKey(next.body)) {
            await setSetting(m.pool, "notion_due", true);
            return;
        }
        if (there.rich) return void (await saveRow(m, { ...row, seen: { ...next, rich: true }, edited: null }));
    }
    await notionApi("PATCH", `/pages/${row.page_id}/markdown`, { type: "replace_content", replace_content: { new_str: toNotion(body), ...(held ? { allow_deleting_content: true } : {}) } });
    await saveRow(m, { ...row, seen: { ...next, body, held: Boolean(held), rich: false }, edited: null });
}
