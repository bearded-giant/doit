// Text codec, merge, credential patterns and signature run everywhere; the mirror scenarios need the test Postgres
// (see server.test.mjs) and skip, loudly, without one. Notion itself is a small stand-in over HTTP.
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import pg from "pg";
import { getPool, migrate } from "./lib/db.js";
import { itemState, runMirror } from "./lib/mirror.js";
import { verifyNotion } from "./lib/notion.js";
import { bodyKey, fromNotion, mergeBody, toNotion } from "./lib/notionText.js";
import { applyOps } from "./lib/runner.js";
import { secretsIn } from "./lib/secrets.js";
import { getSetting } from "./lib/settings.js";
import { createServer } from "./dev.js";

// what Notion sends back for text it was given, as seen from the real API
{
    const back = (md, text) => assert.equal(fromNotion(md).text, text);
    back("why:<br />line two<br />a\\_b \\<tag> \\~x\\~ \\$5 \\[y\\]", "why:\nline two\na_b <tag> ~x~ $5 [y]");
    back("run <code>a_b <x> $HOME</code> now", "run `a_b <x> $HOME` now");
    back("see [https://x.com/a\\_b?c=1](https://x.com/a_b?c=1)", "see https://x.com/a_b?c=1");
    back("[plan.md](http://plan.md) and [me@x.com](mailto:me@x.com)", "plan.md and me@x.com");
    back("[text](https://x.com/a_b)", "[text](https://x.com/a_b)");
    back("[slackMessage://x.slack.com/C1/1796299860.634139/1796299000.111111](slackMessage://x.slack.com/C1/1796299860.634139/1796299000.111111)", "https://x.slack.com/archives/C1/p1796299860634139?thread_ts=1796299000.111111&cid=C1");
    back("<b>bold</b> <i>ital</i> <span color=\"red\">red</span>", "**bold** ital red");
    back("```txt\nraw <x> \\n\n```", "```\nraw <x> \\n\n```");
    back("a\n\n<p />\n\nb", "a\n\n\n\nb");
    assert.equal(toNotion("```c#\na_b\n```"), "```c#\na_b\n```");
    assert.equal(fromNotion("text\n\n<image source=\"https://x/y.png\">c</image>").rich, true);
    assert.equal(fromNotion("| a | b |\n|---|---|").rich, true);
    assert.equal(fromNotion("a \\| b \\<image>\n\n```\n<image>\n```").rich, false);

    const text = "why:\nuse `x_y` & &amp; <id>\n\ndo:\n1. one\n   more\n2. two\n4. four\n- [ ] open\n- a\n  - b\n\n```\nls  -la\n```\n# not lost\n- - dash";
    assert.equal(bodyKey(fromNotion(toNotion(text)).text), bodyKey(text));
}

// a body edit lands in the original text; lines nobody touched keep their bytes
{
    const ours = "why:\nbecause\ndo:\n1. one\n2. two\n\nend";
    const base = "why:\nbecause\ndo:\n\n1. one\n2. two\n\nend";
    assert.equal(mergeBody(ours, base, base.replace("two", "TWO")), ours.replace("two", "TWO"));
    assert.equal(mergeBody(ours, base, `${base}\n\nnew`), `${ours}\n\nnew`);
    assert.equal(mergeBody(ours, base, base.replace("1. one\n", "")), ours.replace("1. one\n", ""));
    assert.equal(mergeBody("", "", "first"), "first");
    assert.equal(mergeBody(ours, base, ""), "");
    // doit changed another line meanwhile, on either side of the edit
    assert.equal(mergeBody(ours.replace("because", "BECAUSE"), base, base.replace("end", "END")), ours.replace("because", "BECAUSE").replace("end", "END"));
    assert.equal(mergeBody(`${ours}\nmore`, base, base.replace("because", "BECAUSE")), `${ours.replace("because", "BECAUSE")}\nmore`);
    // the same line: both stay, doit's first
    assert.equal(mergeBody("a\ndoit\nz", "a\nb\nz", "a\nnotion\nz"), "a\ndoit\nnotion\nz");
}

// one fixture for this suite and claude-code-config's test_notion_gate.py
for (const { kind, parts } of JSON.parse(fs.readFileSync(new URL("./secret-samples.json", import.meta.url)))) {
    const found = secretsIn(parts.join(""));
    if (kind) assert.ok(found.includes(kind), kind);
    else assert.deepEqual(found, [], parts.join(""));
}

{
    const raw = '{"type":"page.created"}';
    const sig = `sha256=${createHmac("sha256", "k").update(raw).digest("hex")}`;
    assert.equal(verifyNotion(sig, raw, "k"), true);
    assert.equal(verifyNotion(sig, `${raw} `, "k"), false);
    assert.equal(verifyNotion(sig, raw, "other"), false);
    assert.equal(verifyNotion(null, raw, "k"), false);
    assert.equal(verifyNotion(sig, raw, undefined), false, "no secret configured");
}

// a security item, by type, list, twin or content, leaves as a title and a link
{
    process.env.DOIT_WEB_URL = "https://web.example/";
    const list = { id: "l", name: "proj" };
    const todo = { id: "t", text: "claude: [bug] 4. fix it (dep on #2)", description: "why\n\n\n----------\nlast modified: x", priorities: "urgent", due_date: "2026-12-30" };
    assert.deepEqual(itemState(todo, list), { title: "fix it", list: "l", type: "bug", status: "Open", priority: "urgent", due: "2026-12-30", id: "t", body: "why" });
    const hidden = { title: "fix it", list: "l", type: "", status: "Open", priority: "", due: "", id: "t", body: "Details stay in doit: https://web.example/?list=proj", held: true };
    for (const type of ["sec", "Security"]) assert.deepEqual(itemState({ ...todo, text: `[${type}] 4. fix it` }, list), hidden);
    assert.deepEqual(itemState({ ...todo, twin: { list: "security-tickets", id: "x" } }, list), hidden);
    assert.equal(itemState(todo, { id: "l", name: "security-tickets" }).held, true);
    const secret = ["glpat", "a".repeat(24)].join("-");
    assert.deepEqual(itemState({ ...todo, description: `key ${secret}` }, list), hidden);
    const inTitle = itemState({ ...todo, text: `use ${secret}` }, list);
    assert.ok(inTitle.held && !JSON.stringify(inTitle).includes(secret));
}

const URL_ = process.env.TEST_DATABASE_URL || "postgres://postgres:doit@127.0.0.1:54329/doit";
const pool = new pg.Pool({ connectionString: URL_ });
try {
    await pool.query("select 1");
} catch (err) {
    console.log(`notion: skip mirror (no Postgres at ${URL_}: ${err.message})`);
    await pool.end();
    process.exit(0);
}

const BOT = randomUUID();
const PERSON = randomUUID();
const LISTS = randomUUID();
const ITEMS = randomUUID();
const minute = () => `${new Date().toISOString().slice(0, 16)}:00.000Z`;
const pages = new Map();
let calls = [];
let fail = null;

const typed = props => Object.fromEntries(Object.entries(props).map(([k, v]) => {
    const text = v.title || v.rich_text;
    return [k, text ? { [v.title ? "title" : "rich_text"]: text.map(t => ({ plain_text: t.text.content })) } : v];
}));
function edit(page, by, change) {
    if (change.properties) Object.assign(page.properties, typed(change.properties));
    if (change.markdown !== undefined) page.markdown = change.markdown.replace(/<(https?:[^>]+)>/g, "[$1]($1)");
    if (change.in_trash !== undefined) page.in_trash = change.in_trash;
    page.last_edited_by = { id: by };
    page.last_edited_time = minute();
    return page;
}
function make(source, by, properties, markdown = "") {
    const page = { id: randomUUID(), parent: { data_source_id: source }, created_by: { id: by }, in_trash: false, properties: {} };
    pages.set(page.id, page);
    return edit(page, by, { properties, markdown });
}
const notion = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const body = raw ? JSON.parse(raw) : {};
    const [, kind, id, sub] = req.url.split("?")[0].split("/");
    const send = (json, code = 200) => {
        res.statusCode = code;
        res.end(JSON.stringify(json));
    };
    const route = `${req.method} ${kind}${sub ? `/${sub}` : ""}`;
    calls.push({ route, id, body });
    if (fail?.(route, body, id)) return send({ message: "injected" }, 400);
    if (kind === "users") return send({ id: BOT });
    if (kind === "data_sources") {
        const all = [...pages.values()].filter(p => p.parent.data_source_id === id && !p.in_trash);
        const from = Number(body.start_cursor || 0);
        return send({ results: all.slice(from, from + 3), has_more: from + 3 < all.length, next_cursor: String(from + 3) });
    }
    if (route === "POST pages") return send(make(body.parent.data_source_id, BOT, body.properties, body.markdown));
    const page = pages.get(id);
    if (!page) return send({ message: "gone" }, 404);
    if (req.method === "PATCH" && page.in_trash && body.in_trash === undefined) return send({ message: "archived" }, 400);
    if (route === "PATCH pages") return send(edit(page, BOT, body));
    if (route === "GET pages/markdown") return send({ markdown: page.markdown, truncated: Boolean(page.truncated) });
    if (route === "PATCH pages/markdown") return send({ markdown: edit(page, BOT, { markdown: body.replace_content.new_str }).markdown });
    return send(page);
});
await new Promise(r => notion.listen(0, r));
Object.assign(process.env, { NOTION_API_URL: `http://127.0.0.1:${notion.address().port}`, NOTION_LISTS: LISTS, NOTION_ITEMS: ITEMS, DATABASE_URL: URL_, DOIT_TZ: "UTC" });
for (const k of ["DISCORD_BOT_TOKEN", "NOTION_TOKEN", "NOTION_WEBHOOK_SECRET", "CRON_SECRET"]) delete process.env[k];

{
    const c = await pool.connect();
    await c.query("drop schema public cascade; create schema public");
    await migrate(c);
    c.release();
}
const doit = async (tool, args) => {
    const [r] = await applyOps(pool, [{ op_id: randomUUID(), ts: Date.now(), tz: "UTC", source: "user", tool, args }], { host: "laptop" });
    assert.equal(r.status, "applied", r.error);
    return /\[id:([^\]]+)\]/.exec(r.text)?.[1];
};
const docs = async () => Object.fromEntries((await pool.query("select name, doc from lists where deleted_at is null")).rows.map(r => [r.name, r.doc]));
const todo = async id => Object.values(await docs()).flatMap(d => d.todos).find(t => t.id === id);
const notes = t => t.description.split("\n\n\n----------")[0];
const sync = (force = true) => runMirror(pool, { force, debounce: 0 });
const live = source => [...pages.values()].filter(p => p.parent.data_source_id === source && !p.in_trash);
const text = prop => (prop?.title || prop?.rich_text || []).map(t => t.plain_text).join("");
const pageOf = id => live(ITEMS).find(p => text(p.properties["doit id"]) === id);
const listPage = name => live(LISTS).find(p => text(p.properties.Name) === name);
const rt = s => ({ rich_text: [{ text: { content: s } }] });
const title = s => ({ title: [{ text: { content: s } }] });
const status = name => ({ status: { name } });
const quiet = async () => {
    calls = [];
    await sync();
    return calls.filter(c => c.route !== "POST data_sources/query" && !c.route.startsWith("GET"));
};

// off without a token: no call, no row
const milk = await doit("add_todo", { list: "daily", text: "buy milk", description: "two\nliters", priority: "urgent", due: "2026-12-30" });
assert.equal(await sync(), 0);
assert.equal(calls.length, 0);
process.env.NOTION_TOKEN = "t";

// daily goes out by itself, another list only once it is switched on
await doit("create_list", { name: "proj", source: "user" });
const bug = await doit("add_todo", { list: "proj", text: "[bug] 3. fix it (dep on #9)", description: "why:\nbroken" });
await sync();
assert.deepEqual(live(LISTS).map(p => text(p.properties.Name)), ["daily"]);
{
    const p = pageOf(milk).properties;
    assert.deepEqual([text(p.Title), p.Status.status.name, p.Priority.select.name, p.Due.date.start, p.Type.select], ["buy milk", "Open", "Urgent", "2026-12-30", null]);
    assert.equal(p.List.relation[0].id, listPage("daily").id);
    assert.equal(pageOf(milk).markdown, "two\nliters");
}
await doit("set_list_mirror", { name: "proj", mirror: true });
await sync(false);
assert.equal(text(pageOf(bug).properties.Title), "fix it");
assert.equal(listPage("proj").properties["Open count"].number, 1);
assert.deepEqual(await quiet(), [], "nothing changed, nothing written");

// a doit change on a list Notion does not show costs no request
await doit("create_list", { name: "private" });
await doit("add_todo", { list: "private", text: "hush" });
calls = [];
await sync(false);
assert.equal(calls.length, 0);

// column edits: rank, type and deps stay, the owed convention stays
edit(pageOf(bug), PERSON, { properties: { Title: title("fix it well"), Status: status("In progress"), Priority: { select: { name: "Critical" } }, Due: { date: { start: "2026-12-31" } } } });
await sync();
{
    const t = await todo(bug);
    assert.deepEqual([t.text, t.in_progress, t.priorities, t.due_date], ["[bug] 3. fix it well (dep on #9)", true, "critical", "2026-12-31"]);
    assert.equal(notes(t), "why:\nbroken");
}
edit(pageOf(bug), PERSON, { properties: { Type: { select: { name: "chore" } }, Status: status("Done"), Priority: { select: null }, Due: { date: null } } });
await sync();
{
    const t = await todo(bug);
    assert.deepEqual([t.text, t.done, t.priorities, t.due_date], ["[chore] 3. fix it well (dep on #9)", true, undefined, undefined]);
}
edit(pageOf(bug), PERSON, { properties: { Status: status("Open"), Type: { select: null } } });
await sync();
assert.equal((await todo(bug)).done, false);
assert.equal(pageOf(bug).properties.Type.select.name, "chore", "doit cannot clear a type, so it comes back");
edit(pageOf(bug), PERSON, { properties: { Status: status("Blocked") } });
await sync();
assert.equal(pageOf(bug).properties.Status.status.name, "Open", "an unknown status is put back");

// body edits, alone and against a doit edit nobody has pushed yet
edit(pageOf(bug), PERSON, { markdown: "why:<br />broken<br />since monday" });
await sync();
assert.equal(notes(await todo(bug)), "why:\nbroken\nsince monday");
await doit("update_todo", { id: bug, description: "WHY:\nbroken\nsince monday" });
edit(pageOf(bug), PERSON, { markdown: "why:<br />broken<br />since tuesday" });
await sync();
assert.equal(notes(await todo(bug)), "WHY:\nbroken\nsince tuesday");
assert.equal(bodyKey(fromNotion(pageOf(bug).markdown).text), "WHY:\nbroken\nsince tuesday");

// an edit made between the listing and the write is never overwritten
await doit("update_todo", { id: bug, description: "from doit" });
fail = (route, body, id) => {
    if (route === "GET pages/markdown" && id === pageOf(bug).id) {
        fail = null;
        edit(pages.get(id), PERSON, { markdown: "WHY:\nbroken\nsince tuesday\nlate" });
    }
};
await sync();
assert.match(pageOf(bug).markdown, /late/);
await sync();
assert.equal(notes(await todo(bug)), "from doit\nlate");
assert.deepEqual(await quiet(), []);

// a body holding an image keeps it; the text still comes in
edit(pageOf(bug), PERSON, { markdown: "from doit\nlate\n\n<image source=\"https://x/y.png\"></image>" });
await sync();
await doit("update_todo", { id: bug, description: "replaced" });
await sync();
assert.match(pageOf(bug).markdown, /<image/);
edit(pageOf(bug), PERSON, { markdown: "replaced" });
await sync();
await sync();
assert.equal(notes(await todo(bug)), "replaced");

// a new row is one new item, however often the pass runs or however early it is cut short
const made = make(ITEMS, PERSON, { Title: title("call mom"), "doit id": rt("") }, "ask about sunday");
fail = (route, body, id) => route === "PATCH pages" && id === made.id;
await sync();
await pool.query("delete from notion_rows where page_id = $1", [made.id]);
fail = null;
edit(made, PERSON, { properties: { Priority: { select: { name: "Urgent" } } }, markdown: "ask about sunday\nand monday" });
await sync();
{
    const found = (await docs()).daily.todos.filter(t => t.text === "call mom");
    assert.equal(found.length, 1);
    assert.equal(notes(found[0]), "ask about sunday\nand monday", "an edit made before the second try is kept");
    assert.equal(found[0].priorities, "urgent");
    assert.equal(found[0].source, "user");
    assert.equal(text(made.properties["doit id"]), found[0].id);
    assert.equal(made.properties.List.relation[0].id, listPage("daily").id, "no list means daily");
}
make(ITEMS, PERSON, { Title: title("") });
const copy = make(ITEMS, PERSON, { Title: title("buy milk"), "doit id": rt(milk), List: { relation: [{ id: listPage("proj").id }] }, Status: status("Done") });
await sync();
assert.equal((await docs()).proj.todos.filter(t => t.text === "buy milk" && t.done).length, 1, "a duplicated row is its own item");
assert.notEqual(text(copy.properties["doit id"]), milk);

// moving: the relation picks the list, a second one added in the app wins over the old one
edit(pageOf(milk), PERSON, { properties: { List: { relation: [{ id: listPage("daily").id }, { id: listPage("proj").id }] } } });
await sync();
assert.ok((await docs()).proj.todos.some(t => t.id === milk));
assert.deepEqual(pageOf(milk).properties.List.relation, [{ id: listPage("proj").id }]);
assert.deepEqual(await quiet(), []);

// lists: created on, renamed, name made safe, refused names put back
const groceries = make(LISTS, PERSON, { Name: title("Home stuff!") });
await sync();
assert.equal(text(groceries.properties.Name), "Home-stuff");
assert.equal((await docs())["Home-stuff"]._metadata.mirror, true);
assert.equal(groceries.properties.Mirror.checkbox, true);
edit(groceries, PERSON, { properties: { Name: title("home") } });
edit(listPage("daily"), PERSON, { properties: { Name: title("today"), Mirror: { checkbox: false } } });
await sync();
assert.ok((await docs()).home && !(await docs())["Home-stuff"]);
assert.ok(listPage("daily").properties.Mirror.checkbox, "daily stays on, under its name");

// switching off takes the rows out and touches no item; back on brings them back
edit(listPage("proj"), PERSON, { properties: { Mirror: { checkbox: false } } });
await sync();
assert.equal(pageOf(bug), undefined);
assert.ok(await todo(bug));
assert.equal(listPage("proj").properties["Open count"].number, null);
edit(listPage("proj"), PERSON, { properties: { Mirror: { checkbox: true } } });
await sync();
assert.ok(pageOf(bug));

// our own trashing, cut short after the request, is not a person's delete
await doit("set_list_mirror", { name: "proj", mirror: false });
{
    const query = pool.query.bind(pool);
    pool.query = (sql, args) => (/^delete from notion_rows/.test(sql) ? Promise.reject(new Error("cut")) : query(sql, args));
    await sync();
    pool.query = query;
}
await doit("set_list_mirror", { name: "proj", mirror: true });
await sync();
assert.ok(await todo(bug), "still there");
assert.ok(pageOf(bug));

// trash deletes, restore brings back, a trashed list row only stops the mirror
const doomed = pageOf(bug);
edit(doomed, PERSON, { in_trash: true });
await sync();
assert.equal(await todo(bug), undefined);
edit(doomed, PERSON, { in_trash: false });
await sync();
assert.equal((await todo(bug)).text, "[chore] 3. fix it well (dep on #9)");
edit(listPage("home"), PERSON, { in_trash: true });
await sync();
assert.ok((await docs()).home, "the list stays");
assert.equal((await docs()).home._metadata.mirror, undefined);

// more than five at once: none
const many = [];
for (let i = 0; i < 6; i++) many.push(await doit("add_todo", { list: "proj", text: `bulk ${i}` }));
await sync();
for (const id of many) edit(pageOf(id), PERSON, { in_trash: true });
await sync();
for (const id of many) assert.ok(await todo(id));
assert.equal((await getSetting(pool, "notion_held")).length, 6);
const before = pages.size;
await sync();
assert.equal(pages.size, before, "held rows are not made again");
for (const p of pages.values()) if (many.includes(text(p.properties["doit id"]))) edit(p, PERSON, { in_trash: false });
await sync();
assert.deepEqual(await getSetting(pool, "notion_held"), []);

// sorting a held batch out one by one never turns the rest into deletes
for (const id of many) edit(pageOf(id), PERSON, { in_trash: true });
await sync();
edit([...pages.values()].find(p => text(p.properties["doit id"]) === many[5]), PERSON, { in_trash: false });
await doit("delete_todo", { id: many[4] });
await sync();
for (const id of [0, 1, 2, 3, 5]) assert.ok(await todo(many[id]), `bulk ${id}`);
for (const p of pages.values()) if (many.slice(0, 4).includes(text(p.properties["doit id"]))) edit(p, PERSON, { in_trash: false });
await sync();

// done items leave after a week, deleted ones at once
await doit("complete_todo", { id: many[0] });
await doit("delete_todo", { id: many[1] });
await sync();
assert.equal(pageOf(many[0]).properties.Status.status.name, "Done");
assert.equal(pageOf(many[1]), undefined);
await pool.query("update lists set doc = replace(doc::text, $1, '\"completed_at\": 1000')::jsonb where name = 'proj'", [`"completed_at": ${(await todo(many[0])).completed_at}`]);
await sync();
assert.equal(pageOf(many[0]), undefined);
assert.ok(await todo(many[0]));

// a security item, and one that turns into one, hold no detail; edits to its text there stay there
await doit("update_todo", { id: many[2], description: "the exploit" });
await sync();
await doit("update_todo", { id: many[2], type: "sec" });
await sync();
{
    const p = pageOf(many[2]);
    assert.equal(fromNotion(p.markdown).text, "Details stay in doit: https://web.example/?list=proj");
    assert.equal(p.properties.Type.select, null);
    edit(p, PERSON, { properties: { Type: { select: { name: "bug" } }, List: { relation: [{ id: listPage("daily").id }] }, Priority: { select: { name: "Urgent" } } } });
    await sync();
    assert.equal((await todo(many[2])).text, "[sec] bulk 2", "a held row takes title and status only");
    assert.ok((await docs()).proj.todos.some(t => t.id === many[2]));
    assert.doesNotMatch(p.markdown, /exploit/);
    assert.deepEqual([p.properties.Type.select, p.properties.Priority.select, p.properties.List.relation[0].id], [null, null, listPage("proj").id]);
    edit(p, PERSON, { markdown: "typed here", properties: { Status: status("Done") } });
    await sync();
    const t = await todo(many[2]);
    assert.equal(notes(t), "the exploit");
    assert.equal(t.done, true);
}
// a credential typed in Notion is taken into doit and out of Notion
{
    const secret = ["glpat", "b".repeat(24)].join("-");
    edit(pageOf(many[3]), PERSON, { markdown: secret });
    await sync();
    assert.match((await todo(many[3])).description, /glpat/);
    assert.doesNotMatch(pageOf(many[3]).markdown, /glpat/);
}

// a column doit did not change is not written, so an edit made while the pass runs survives it
await doit("update_todo", { id: many[5], priority: "urgent" });
fail = (route, body, id) => {
    if (route === "PATCH pages" && id === pageOf(many[5]).id) {
        fail = null;
        edit(pages.get(id), PERSON, { properties: { Title: title("typed meanwhile") } });
    }
};
await sync();
await sync();
assert.equal((await todo(many[5])).text, "typed meanwhile");
assert.equal((await todo(many[5])).priorities, "urgent");

// a body too long to read stops that row's text only, and never keeps a detail in Notion that must leave it
{
    const [huge, other] = [pageOf(many[5]), await doit("add_todo", { list: "proj", text: "beside it" })];
    edit(huge, PERSON, { markdown: "x", properties: { Status: status("In progress") } });
    huge.truncated = true;
    await sync();
    assert.ok(pageOf(other));
    assert.equal((await todo(many[5])).in_progress, true);
    await doit("update_todo", { id: many[5], type: "security" });
    await sync();
    assert.match(huge.markdown, /^Details stay in doit/);
    huge.truncated = false;
}

// the database failing under an op is tried again, not taken as doit refusing the edit
{
    const page = pageOf(many[3]);
    edit(page, PERSON, { properties: { Title: title("second try") } });
    const connect = pool.connect.bind(pool);
    pool.connect = async callback => {
        if (callback) return connect(callback);
        const c = await connect();
        const query = c.query;
        c.query = (sql, ...rest) => (/insert into applied_ops/.test(sql) ? Promise.reject(new Error("db down")) : query.call(c, sql, ...rest));
        const release = c.release;
        c.release = (...rest) => {
            Object.assign(c, { query, release });
            return release.call(c, ...rest);
        };
        return c;
    };
    await sync();
    pool.connect = connect;
    assert.equal(text(page.properties.Title), "second try");
    await sync();
    assert.equal((await todo(many[3])).text, "second try");
}

// one row failing holds back neither the others nor the next pass
const [a, b] = [await doit("add_todo", { list: "proj", text: "row a" }), await doit("add_todo", { list: "proj", text: "row b" })];
fail = (route, body) => route === "POST pages" && text(typed(body.properties).Title) === "row a";
await sync(false);
assert.ok(!pageOf(a) && pageOf(b));
fail = null;
await sync(false);
assert.ok(pageOf(a));

// passes started together never make a row twice
const twin = await doit("add_todo", { list: "proj", text: "only once" });
await Promise.all([sync(), sync(), sync(), sync()]);
assert.equal(live(ITEMS).filter(p => text(p.properties["doit id"]) === twin).length, 1);

// the route: stores a set-up token, then only signed events ring, and our own do not
{
    const server = createServer();
    await new Promise(r => server.listen(0, r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (body, headers = {}) => fetch(`${base}/api/notion/webhook`, { method: "POST", headers, body });
    const token = `secret_${"x".repeat(43)}`;
    assert.equal((await post(JSON.stringify({ type: "page.created" }))).status, 401, "no secret configured refuses events");
    assert.equal((await post(JSON.stringify({ verification_token: token }))).status, 200);
    assert.equal(await getSetting(pool, "notion_webhook_pending"), token);
    process.env.NOTION_WEBHOOK_SECRET = token;
    assert.equal((await post(JSON.stringify({ verification_token: `secret_${"y".repeat(43)}` }))).status, 401, "a live subscription takes no other token");
    const signed = body => post(body, { "x-notion-signature": `sha256=${createHmac("sha256", token).update(body).digest("hex")}` });
    assert.equal((await post(JSON.stringify({ type: "page.created" }), { "x-notion-signature": "sha256=00" })).status, 401);
    assert.equal((await post("{")).status, 400);
    calls = [];
    assert.equal((await signed(JSON.stringify({ type: "page.created", authors: [{ id: BOT, type: "bot" }] }))).status, 200);
    edit(pageOf(twin), PERSON, { properties: { Status: status("Done") } });
    assert.equal((await signed(JSON.stringify({ type: "page.properties_updated", authors: [{ id: PERSON, type: "person" }] }))).status, 200);
    for (let i = 0; i < 100 && !(await todo(twin)).done; i++) await new Promise(r => setTimeout(r, 100));
    assert.equal((await todo(twin)).done, true);
    assert.equal(calls.filter(c => c.id === LISTS).length, 1, "one pass, for the person's event");
    process.env.CRON_SECRET = "s3cret";
    assert.equal((await fetch(`${base}/api/cron/notion`)).status, 401);
    assert.deepEqual(await (await fetch(`${base}/api/cron/notion`, { headers: { authorization: "Bearer s3cret" } })).json(), { ran: true });
    server.closeAllConnections();
    server.close();
}

notion.closeAllConnections();
notion.close();
await (await getPool()).end();
await pool.end();
console.log("notion: ok");
