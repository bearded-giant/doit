// Signature, parser, ids and the command tree run everywhere; the route scenarios from specs/discord-app/spec.md
// need the test Postgres (see server.test.mjs) and skip, loudly, without one.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign as edSign } from "node:crypto";
import http from "node:http";
import pg from "pg";
import { commands } from "./bin/discord-commands.js";
import { button, clip, commandOf, commandOfLine, esc, parseMarkers, uuidv5, verifyDiscord } from "./lib/discord.js";
import { modalValues } from "./lib/board.js";
import { changeOf } from "./lib/pgStore.js";

const pair = () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    return { pub: publicKey.export({ format: "der", type: "spki" }).subarray(12).toString("hex"), key: privateKey };
};
const app = pair();
const stranger = pair();
const sign = (body, key = app.key, ts = String(Math.floor(Date.now() / 1000))) => new Headers({
    "x-signature-ed25519": edSign(null, Buffer.from(ts + body), key).toString("hex"),
    "x-signature-timestamp": ts,
    "content-type": "application/json",
});

// signature: the application's key over timestamp + exact body
{
    const body = JSON.stringify({ type: 1 });
    assert.equal(verifyDiscord(sign(body), body, app.pub), true);
    assert.equal(verifyDiscord(sign(body, stranger.key), body, app.pub), false, "another key");
    assert.equal(verifyDiscord(sign(body), `${body} `, app.pub), false, "changed body");
    assert.equal(verifyDiscord(new Headers(), body, app.pub), false, "missing headers");
    assert.equal(verifyDiscord(sign(body), body, undefined), false, "no key configured");
    assert.equal(verifyDiscord(sign(body), body, "zz"), false, "malformed key");
}

// feed verbs: done and in_progress flips win, order-only changes are a reorder, anything else an edit
{
    const t = { id: "a", text: "x", done: false, in_progress: false, order_index: 1 };
    assert.equal(changeOf(t, { ...t, done: true, in_progress: false }), "done");
    assert.equal(changeOf({ ...t, done: true }, t), "reopened");
    assert.equal(changeOf(t, { ...t, in_progress: true }), "started");
    assert.equal(changeOf({ ...t, in_progress: true }, t), "stopped");
    assert.equal(changeOf(t, { ...t, order_index: 2, sequence: 1 }), "reordered");
    assert.equal(changeOf(t, { ...t, description: "why" }), "edited");
}

// markers: priority bangs, @list, due:, anywhere in the text
{
    assert.deepEqual(parseMarkers("renew cert !! @auth due:2026-12-01"), { text: "renew cert", priority: "urgent", list: "auth", due: "2026-12-01" });
    assert.deepEqual(parseMarkers("!!! fix prod"), { text: "fix prod", priority: "critical" });
    assert.deepEqual(parseMarkers("  plain   words "), { text: "plain words" });
    assert.deepEqual(parseMarkers("ping me@example.com !"), { text: "ping me@example.com", priority: "important" });
}

// op ids: stable per interaction, valid v5 uuids, distinct per key
{
    assert.equal(uuidv5("interaction:1"), uuidv5("interaction:1"));
    assert.notEqual(uuidv5("interaction:1"), uuidv5("interaction:2"));
    assert.match(uuidv5("x"), /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
}

// subcommand options flatten to a verb and named values; groups join into the verb
{
    assert.deepEqual(commandOf({ name: "doit", options: [{ type: 1, name: "add", options: [{ type: 3, name: "text", value: " renew " }, { type: 3, name: "priority", value: "urgent" }] }] }), { verb: "add", text: "renew", priority: "urgent" });
    assert.deepEqual(commandOf({ name: "doit", options: [{ type: 2, name: "list", options: [{ type: 1, name: "rename", options: [{ type: 3, name: "old", value: "a" }, { type: 3, name: "new", value: "b" }] }] }] }), { verb: "list rename", old: "a", new: "b" });
    assert.deepEqual(commandOf({ name: "doit", options: [{ type: 1, name: "lists" }] }), { verb: "lists" });
}

// markdown escaping, clipping, and the custom_id cap
{
    assert.equal(esc("a_b *c* [x](y) ~z~ `q` | > #h"), "a\\_b \\*c\\* \\[x\\](y) \\~z\\~ \\`q\\` \\| \\> #h");
    assert.equal(esc("# head\n- item"), "\\# head\n\\- item");
    const long = clip(`${"line\n".repeat(600)}`);
    assert.ok(long.length <= 2000 && long.endsWith("\n…"));
    assert.equal(clip("short"), "short");
    assert.equal(button("x", `op:${"y".repeat(98)}`), null);
    assert.ok(button("x", `op:${"y".repeat(97)}`));
    assert.equal(button("x", "op:start_todo:1796819558_8610077").custom_id.length, 32);
}

// the command tree stays inside Discord's limits
{
    const walk = (opts, depth = 0) => {
        assert.ok(opts.length <= 25);
        for (const o of opts) {
            assert.match(o.name, /^[a-z]{1,32}$/);
            assert.ok(o.description.length >= 1 && o.description.length <= 100, o.name);
            if (o.options) walk(o.options, depth + 1);
            for (const c of o.choices || []) assert.ok(c.name.length <= 100);
        }
    };
    const [doit] = commands;
    assert.equal(doit.name, "doit");
    walk(doit.options);
    walk(commands.find(c => c.name === "do").options);
    assert.deepEqual(doit.options.map(o => o.name), ["ls", "lists", "use", "find", "add", "done", "start", "reopen", "rm", "mv", "note", "list", "help"]);
    for (const c of commands) assert.deepEqual([c.integration_types, c.contexts], [[0, 1], [0, 1, 2]]);
    assert.deepEqual(commands.map(c => [c.type, c.name]), [[1, "doit"], [1, "do"], [3, "Save to doit"]], "a message command, no description");
}

// /do <line>: CLI words onto the /doit options; a line with no verb is an add; missing parts get help
{
    assert.deepEqual(commandOfLine("renew cert !! @auth"), { verb: "add", text: "renew cert !! @auth" });
    assert.deepEqual(commandOfLine("add buy milk"), { verb: "add", text: "buy milk" });
    assert.deepEqual(commandOfLine(""), { verb: "ls", list: undefined });
    assert.deepEqual(commandOfLine("ls auth"), { verb: "ls", list: "auth" });
    assert.deepEqual(commandOfLine("done renew cert @auth"), { verb: "done", item: "renew cert", from: "auth" });
    assert.deepEqual(commandOfLine("rm #3"), { verb: "rm", item: "#3", from: undefined });
    assert.deepEqual(commandOfLine("mv renew @proj"), { verb: "mv", item: "renew", list: "proj" });
    assert.deepEqual(commandOfLine("note #3 called them back"), { verb: "note", item: "#3", text: "called them back" });
    assert.deepEqual(commandOfLine("list rename a b"), { verb: "list rename", old: "a", new: "b" });
    assert.deepEqual(commandOfLine("find renew cert"), { verb: "find", query: "renew cert" });
    for (const bad of ["use", "find", "add", "done", "mv renew", "mv @proj", "note #3", "list", "list add", "list rename a"]) {
        assert.deepEqual(commandOfLine(bad), { verb: "help" }, bad);
    }
}

// form values by custom_id, from labels (selects give values[0]) or legacy action rows; text displays carry none
{
    assert.deepEqual(modalValues([
        { type: 18, component: { type: 4, custom_id: "title", value: "x" } },
        { type: 18, component: { type: 3, custom_id: "list", values: ["auth"] } },
        { type: 10, id: 5 },
        { type: 1, components: [{ type: 4, custom_id: "notes", value: "" }] },
    ]), { title: "x", list: "auth", notes: "" });
}

const URL_ = process.env.TEST_DATABASE_URL || "postgres://postgres:doit@127.0.0.1:54329/doit";
const pool = new pg.Pool({ connectionString: URL_ });
try {
    await pool.query("select 1");
} catch (err) {
    console.log(`discord: unit ok; routes skipped (no Postgres at ${URL_}: ${err.message})`);
    await pool.end();
    process.exit(0);
}
const { getPool, migrate } = await import("./lib/db.js");
const { createServer } = await import("./dev.js");
const { mintToken } = await import("./lib/auth.js");
{
    const c = await pool.connect();
    await c.query("drop schema public cascade; create schema public");
    await migrate(c);
    c.release();
}

// a fake Discord API that records every call; message ids starting with "gone" (and pre-Discord ids) answer 404
const calls = [];
let snowflake = 1000;
const fakeDiscord = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw || "null");
    calls.push({ method: req.method, path: req.url, body });
    res.setHeader("content-type", "application/json");
    const edit = /^\/channels\/([^/]+)\/messages\/([^/]+)$/.exec(req.url);
    if (req.method === "PATCH" && edit && (edit[2].startsWith("gone") || edit[2].includes("."))) {
        res.statusCode = 404;
        return res.end(JSON.stringify({ message: "Unknown Message", code: 10008 }));
    }
    if (req.url === "/users/@me/channels") return res.end(JSON.stringify({ id: "DM1", type: 1 }));
    const post = /^\/channels\/([^/]+)\/messages$/.exec(req.url);
    if (post) return res.end(JSON.stringify({ id: String(++snowflake), channel_id: post[1] }));
    res.end(JSON.stringify({ id: String(++snowflake) }));
});
await new Promise(r => fakeDiscord.listen(0, r));
const waitFor = async (pred, ms = 3000) => {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        if (pred()) return true;
        await new Promise(r => setTimeout(r, 20));
    }
    return false;
};
// background work (settle after an interaction) may still be calling Discord; let it finish before the next step clears the log
const quiet = async () => {
    let len;
    do {
        len = calls.length;
        await new Promise(r => setTimeout(r, 200));
    } while (calls.length !== len);
};

Object.assign(process.env, {
    DATABASE_URL: URL_, DISCORD_PUBLIC_KEY: app.pub, DISCORD_OWNER_ID: "OWNER", DISCORD_BOT_TOKEN: "bot-test",
    DISCORD_API_URL: `http://127.0.0.1:${fakeDiscord.address().port}`, DOIT_TZ: "UTC", CRON_SECRET: "s3cret",
});
const server = createServer();
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const customIds = [];
const send = async (payload, headers) => {
    const body = JSON.stringify(payload);
    const res = await fetch(`${base}/api/discord/interactions`, { method: "POST", headers: headers ?? sign(body), body });
    const text = await res.text();
    const json = res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null;
    for (const row of json?.data?.components || []) for (const b of [...(row.components || []), row.accessory || {}]) if (b.custom_id) customIds.push(b.custom_id);
    return { status: res.status, json };
};
let n = 0;
const interaction = (type, data, { user = "OWNER", dm = false } = {}) => ({
    id: `I${++n}`, application_id: "APP", token: `tok${n}`, type, data, ...(dm ? { user: { id: user } } : { member: { user: { id: user } } }),
});
const tree = (sub, options) => {
    const [group, leaf] = sub.split(" ");
    const opts = Object.entries(options).map(([name, value]) => ({ type: 3, name, value }));
    return { name: "doit", type: 1, options: [leaf ? { type: 2, name: group, options: [{ type: 1, name: leaf, options: opts }] } : { type: 1, name: group, options: opts }] };
};
const doit = (sub, options = {}, o) => send(interaction(2, tree(sub, options), o));
const say = async (sub, options, o) => (await doit(sub, options, o)).json.data.content;
const suggest = async (sub, name, value, others = {}) => {
    const data = tree(sub, others);
    const leaf = data.options[0].type === 2 ? data.options[0].options[0] : data.options[0];
    leaf.options.push({ type: 3, name, value, focused: true });
    return (await send(interaction(4, data))).json;
};
const click = (customId, o) => send(interaction(3, { custom_id: customId, component_type: 2 }, o));
const one = async (sql, params) => (await pool.query(sql, params)).rows[0];
const doc = async name => (await one("select doc from lists where name = $1 and deleted_at is null", [name])).doc;
const find = async (list, re) => (await doc(list)).todos.find(t => re.test(t.text));
const ops = async () => Number((await one("select count(*) as n from applied_ops")).n);
const buttonsOf = r => (r.json.data.components || []).flatMap(row => row.components || []);

// PING answers PONG; a bad signature is a 401 before anything else
{
    const ping = JSON.stringify({ type: 1, id: "P1" });
    assert.deepEqual((await send({ type: 1, id: "P1" })).json, { type: 1 });
    assert.equal((await send({ type: 1, id: "P1" }, sign(ping, stranger.key))).status, 401);
    const tampered = await fetch(`${base}/api/discord/interactions`, { method: "POST", headers: sign(ping), body: JSON.stringify({ type: 1, id: "P2" }) });
    assert.equal(tampered.status, 401);
}

// Server member runs /doit: no op, a private refusal; their autocomplete and clicks get nothing either
{
    const r = await doit("add", { text: "buy milk" }, { user: "MEMBER" });
    assert.equal(r.json.type, 4);
    assert.equal(r.json.data.content, "This app is private.");
    assert.equal(r.json.data.flags, 64);
    assert.equal(await ops(), 0, "no op ran");
    assert.deepEqual((await send(interaction(4, tree("done", {}), { user: "MEMBER" }))).json, { type: 8, data: { choices: [] } });
}

// Nothing pending: the digest sends nothing
{
    assert.match(await say("list add", { name: "daily" }), /daily/);
    calls.length = 0;
    const res = await fetch(`${base}/api/cron/digest`, { headers: { authorization: "Bearer s3cret" } });
    assert.deepEqual(await res.json(), { sent: false, pending: 0 });
    assert.equal(calls.length, 0);
}

// Add with markers: priority, due, the owner's list, no rank, source discord; options do the same
{
    assert.match(await say("list add", { name: "auth" }), /auth/);
    assert.match(await say("add", { text: "nowhere @missing" }), /No list named "missing"\./, "lists are made on purpose, not by a typo");
    const r = await doit("add", { text: "renew cert !! @auth due:2026-12-01" });
    assert.equal(r.status, 200);
    assert.equal(r.json.type, 4);
    assert.equal(r.json.data.flags, 64);
    assert.deepEqual(r.json.data.allowed_mentions, { parse: [] });
    assert.match(r.json.data.content, /\[id:/);
    const todo = await find("auth", /renew cert/);
    assert.equal(todo.text, "renew cert");
    assert.equal(todo.priorities, "urgent");
    assert.equal(todo.due_date, "2026-12-01");
    assert.equal(todo.source, "discord");
    assert.deepEqual(await one("select host, source from applied_ops order by applied_at desc limit 1"), { host: "discord", source: "discord" });
    await doit("add", { text: "renew passport", priority: "critical", list: "daily", due: "2026-12-24" });
    const passport = await find("daily", /renew passport/);
    assert.deepEqual([passport.priorities, passport.due_date, passport.text], ["critical", "2026-12-24", "renew passport"]);
}

// Command outside the owner's server: a DM carries user, not member
{
    const r = await doit("add", { text: "buy milk" }, { dm: true });
    assert.match(r.json.data.content, /^\*\*daily\*\* › Added/);
    assert.equal(r.json.data.flags, 64);
    assert.ok(await find("daily", /buy milk/));
}

// ls, lists, find come back as code blocks; done by words; several matches become buttons
{
    await doit("add", { text: "first thing" });
    await doit("add", { text: "second thing" });
    assert.match(await say("ls"), /^\*\*daily\*\* ›\n```\n[\s\S]*first thing[\s\S]*```$/, "replies start with the current list");
    assert.match(await say("lists"), /auth/);
    assert.match(await say("find", { query: "renew" }), /renew cert/);
    const pick = await doit("done", { item: "thing" });
    const choices = buttonsOf(pick);
    assert.equal(choices.length, 2);
    assert.match(choices[0].custom_id, /^op:complete_todo:\d+_\d+$/);
    assert.match(choices[0].label, /^daily: /);
    assert.match(await say("done", { item: "first" }), /Completed/);
    assert.equal((await find("daily", /^first thing/)).done, true);
    assert.match(await say("done", { item: "nothing-like-this" }), /No open item/);
    const help = await say("help");
    assert.match(help, /^\*\*daily\*\* › \*\*doit commands\*\*/);
    assert.match(help, /`\/doit use`/);
    const missing = await say("ls", { list: "nosuch" });
    assert.match(missing, /^\*\*daily\*\* › No list named "nosuch"\./);
    assert.doesNotMatch(missing, / at /, "no storage path");
}

// Commands follow the current list; a current list deleted since falls back to daily
{
    assert.match(await say("use", { list: "nosuch" }), /No list named "nosuch"\./);
    assert.match(await say("use", { list: "auth" }), /^\*\*auth\*\* ›\n```[\s\S]*renew cert/, "switching shows the list");
    assert.equal((await one("select value from settings where key = 'home_list'")).value, "auth");
    assert.match(await say("ls"), /renew cert/);
    assert.match(await say("add", { text: "from use" }), /^\*\*auth\*\* › Added/);
    assert.ok(await find("auth", /from use/));
    await pool.query("update settings set value = '\"gone\"' where key = 'home_list'");
    assert.match(await say("ls"), /^\*\*daily\*\* ›/, "a deleted current list falls back to daily");
    await doit("use", { list: "daily" });
}

// Autocomplete picks the exact item; lists suggest too
{
    const r = await suggest("done", "item", "renew");
    assert.equal(r.type, 8);
    assert.deepEqual(r.data.choices.map(c => c.name), ["daily: renew passport", "auth: renew cert"], "current list first, labeled with the list");
    const cert = r.data.choices[1].value;
    assert.match(await say("done", { item: cert }), /Completed/);
    assert.equal((await find("auth", /renew cert/)).done, true);
    assert.equal((await find("daily", /renew passport/)).done, false, "only the picked item");
    assert.deepEqual((await suggest("done", "item", "renew")).data.choices.map(c => c.name), ["daily: renew passport"], "done items drop out");
    assert.deepEqual((await suggest("use", "list", "au")).data.choices, [{ name: "auth", value: "auth" }]);
    assert.deepEqual((await suggest("list rename", "old", "dai")).data.choices.map(c => c.value), ["daily"], "inside a subcommand group");
}

// rm asks first; the button applies once per click and replaces the reply
{
    const ask = await doit("rm", { item: "second" });
    const [del] = buttonsOf(ask);
    assert.equal(del.style, 4);
    assert.match(del.custom_id, /^op:delete_todo:/);
    assert.ok(await find("daily", /second thing/), "nothing deleted yet");
    const before = await ops();
    const payload = interaction(3, { custom_id: del.custom_id, component_type: 2 });
    const r = await send(payload);
    assert.equal(r.json.type, 7);
    assert.match(r.json.data.content, /Deleted/);
    assert.deepEqual(r.json.data.components, []);
    assert.equal(await find("daily", /second thing/), undefined);
    await send(payload);
    assert.equal(await ops(), before + 1, "the same click delivered twice applies once");
    await doit("add", { text: "keep me" });
    const keep = await find("daily", /keep me/);
    assert.equal((await click(`op:delete_todo:${keep.id}`, { user: "MEMBER" })).json.data.content, "This app is private.");
    assert.ok(await find("daily", /keep me/), "a member's click changes nothing");
}

// mv, note (several matches are listed, not applied), list add|rename|rm
{
    await say("list add", { name: "proj" });
    assert.match(await say("mv", { item: "keep me", list: "proj" }), /Moved/);
    const moved = await find("proj", /keep me/);
    assert.match(await say("note", { item: moved.id, text: "context here" }), /Note added/);
    assert.match((await find("proj", /keep me/)).description, /context here/);
    await doit("add", { text: "dup alpha" });
    await doit("add", { text: "dup beta" });
    const before = await ops();
    const listed = await say("note", { item: "dup", text: "nope" });
    assert.match(listed, /matches 2 items; pick one from the `item` suggestions\.\n- daily: dup alpha\n- daily: dup beta$/);
    assert.equal(await ops(), before, "note with several matches applies nothing");
    const mv = buttonsOf(await doit("mv", { item: "dup", list: "proj" }));
    assert.match(mv[0].custom_id, /^op:move_todo:\d+_\d+:proj$/);
    assert.equal((await click(mv[0].custom_id)).json.type, 7);
    assert.ok(await find("proj", /dup alpha/));
    assert.match(await say("list rename", { old: "proj", new: "proj2" }), /proj2/);
    const [rm] = buttonsOf(await doit("list rm", { name: "proj2" }));
    assert.equal(rm.custom_id, "op:delete_list:proj2");
    assert.match((await click(rm.custom_id)).json.data.content, /proj2/);
    assert.equal(await one("select 1 as x from lists where name = 'proj2' and deleted_at is null"), undefined);
}

// /do: one line, the same verbs; a line with no verb adds to the current list; @list narrows a done
{
    const line = async (text, o) => (await send(interaction(2, { name: "do", type: 1, options: [{ type: 3, name: "line", value: text }] }, o))).json.data.content;
    assert.match(await line("pick up dry cleaning !"), /^\*\*daily\*\* › Added/);
    assert.equal((await find("daily", /pick up dry cleaning/)).priorities, "important");
    assert.match(await line("add bread @auth due:2026-12-30"), /^\*\*daily\*\* › Added/);
    assert.equal((await find("auth", /^bread$/)).due_date, "2026-12-30");
    assert.match(await line("done bread @auth"), /Completed/);
    assert.equal((await find("auth", /^bread$/)).done, true);
    assert.match(await line("mv dry cleaning"), /\*\*doit commands\*\*/, "missing parts answer with help");
    assert.match(await line("ls auth"), /^\*\*daily\*\* ›\n```/);
    assert.equal(await line("anything", { user: "MEMBER" }), "This app is private.");
}

// a list name too long for a custom_id gets a text answer and no button; every emitted custom_id fits
{
    const long = `l${"o".repeat(88)}ng`;
    await say("list add", { name: long });
    await doit("add", { text: "dup gamma" });
    const mv = await doit("mv", { item: "dup", list: long });
    assert.match(mv.json.data.content, /too long for a button/);
    assert.equal(mv.json.data.components, undefined);
    assert.match(await say("list rm", { name: long }), /too long for a button/);
    assert.ok(customIds.length > 0 && customIds.every(id => id.length <= 100));
}

// Feed: Claude's changes post per host and list, extend within a minute, one line per item naming the change;
// an owed twin gets its own message with buttons and is edited when it completes anywhere
process.env.DISCORD_FEED_CHANNEL = "FEED";
const c0 = await pool.connect();
const devbox = await mintToken(c0, "devbox");
c0.release();
const apply = list => fetch(`${base}/api/ops`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${devbox}` }, body: JSON.stringify({ ops: list }) }).then(r => r.json());
const op = (tool, args, source = "mcp") => ({ op_id: uuidv5(`feed:${++n}`), ts: Date.now(), tz: "UTC", source, tool, args });
const posts = () => calls.filter(c => c.method === "POST" && c.path === "/channels/FEED/messages");
const edits = () => calls.filter(c => c.method === "PATCH");
{
    await quiet();
    calls.length = 0;
    await apply([op("add_todo", { list: "auth", text: "from claude", type: "chore" })]);
    assert.ok(await waitFor(() => posts().length === 1));
    assert.match(posts()[0].body.content, /^\*\*devbox\*\* · auth\n_added_ \\\[chore\\\] \d+\. from claude$/);
    calls.length = 0;
    await apply([op("add_todo", { list: "auth", text: "claude: follow up", type: "chore" })]);
    assert.ok(await waitFor(() => edits().length === 1));
    assert.equal(posts().length, 0, "same host and list within a minute edits the message");
    assert.match(edits()[0].path, /^\/channels\/FEED\/messages\/\d+$/);
    const followId = (await one("select todo_id from events where list = 'auth' order by id desc limit 1")).todo_id;
    assert.match(edits()[0].body.content, /_added_ \\\[chore\\\] \d+\. from claude\n_added_ claude: \\\[chore\\\] \d+\. follow up$/, "claude: items get their own line");
    calls.length = 0;
    await apply([op("update_todo", { list: "auth", id: followId, description: "more detail" })]);
    assert.ok(await waitFor(() => edits().length === 1));
    assert.match(edits()[0].body.content, /\n_added_ claude: \\\[chore\\\] \d+\. follow up$/, "an edit to an item added this window keeps it added");
    calls.length = 0;
    await apply([op("start_todo", { list: "auth", id: followId })]);
    await apply([op("complete_todo", { list: "auth", id: followId })]);
    assert.ok(await waitFor(() => edits().length >= 2));
    const last = edits().at(-1).body.content;
    assert.match(last, /\n_done_ claude: \\\[chore\\\] \d+\. follow up$/, "the latest change replaces the item's line");
    assert.equal(last.split("\n").length, 3, "header plus one line per item");

    await quiet();
    calls.length = 0;
    await apply([op("add_todo", { list: "auth", text: "ask @everyone about the cert", type: "chore" })]);
    assert.ok(await waitFor(() => calls.length > 0));
    await quiet();
    const sent = calls.filter(c => c.path.startsWith("/channels/"));
    assert.ok(sent.length && sent.every(c => JSON.stringify(c.body.allowed_mentions) === JSON.stringify({ parse: [] })), "no message notifies anyone");

    calls.length = 0;
    const owe = await apply([op("add_todo", { list: "auth", text: "rotate vault creds", type: "gate", owe: true })]);
    assert.equal(owe.results[0].status, "applied");
    assert.ok(await waitFor(() => posts().some(c => /owed/.test(c.body.content))));
    const owed = posts().find(c => /owed/.test(c.body.content)).body;
    assert.match(owed.content, /^\*\*owed\*\* · daily\n.*auth: rotate vault creds/);
    const ids = owed.components[0].components.map(b => b.custom_id);
    assert.deepEqual(ids.map(id => id.split(":").slice(0, 2).join(":")), ["feed:done", "feed:start", "feed:notes"]);
    const twinId = ids[0].split(":")[2];
    assert.ok((await doc("daily")).todos.some(t => t.id === twinId));

    // Owed item completed in tmux: the message is edited to show it done, nothing new is posted
    await quiet();
    calls.length = 0;
    await apply([op("complete_todo", { list: "daily", id: twinId }, "user")]);
    assert.ok(await waitFor(() => edits().some(c => /done/.test(c.body.content))));
    assert.equal(posts().length, 0, "a user's change posts nothing new");
    const updated = edits().find(c => /done/.test(c.body.content)).body;
    assert.match(updated.content, /~~.*rotate vault creds~~ done/);
    assert.deepEqual(updated.components, []);

    calls.length = 0;
    await apply([op("add_todo", { list: "auth", text: "typed by me", type: "chore" }, "user")]);
    await new Promise(r => setTimeout(r, 300));
    assert.equal(posts().length, 0);
    assert.ok(Number((await one("select value from settings where key = 'feed_cursor'")).value) > 0);
}

// Feed buttons: Notes answers privately (long notes in follow-ups), Start toggles, Done completes both twins;
// a feed message deleted in Discord (or from before Discord) is posted again
{
    await quiet();
    calls.length = 0;
    const notes = `why: needs admin\n\ndo: click approve\n${"z".repeat(2500)}`;
    await apply([op("add_todo", { list: "auth", text: "approve the app", type: "gate", owe: true, description: notes })]);
    assert.ok(await waitFor(() => posts().some(c => /approve the app/.test(c.body.content))));
    const msg = posts().find(c => /approve the app/.test(c.body.content)).body;
    assert.doesNotMatch(msg.content, /needs admin/, "notes stay out of the feed");
    const [done, start, notesBtn] = msg.components[0].components.map(b => b.custom_id);
    const id = done.split(":")[2];

    calls.length = 0;
    const shown = await click(notesBtn);
    assert.equal(shown.json.type, 4);
    assert.equal(shown.json.data.flags, 64);
    assert.match(shown.json.data.content, /approve the app\*\*\nfrom: auth #\d+[\s\S]*\nwhy: needs admin/);
    assert.ok(shown.json.data.content.length <= 2000);
    assert.ok(await waitFor(() => calls.some(c => c.path === `/webhooks/APP/tok${n}`)));
    await quiet();
    const rest = calls.filter(c => c.path === `/webhooks/APP/tok${n}`).map(c => c.body);
    assert.ok(rest.every(b => b.flags === 64 && b.content.length <= 2000));
    assert.ok([shown.json.data.content, ...rest.map(b => b.content)].join("").replace(/\n/g, "").endsWith(notes.replace(/\n/g, "")), "every char of the notes");

    await quiet();
    calls.length = 0;
    assert.deepEqual((await click(start)).json, { type: 6 });
    assert.equal((await doc("daily")).todos.find(t => t.id === id).in_progress, true);
    assert.ok(await waitFor(() => edits().some(c => /▶ /.test(c.body.content))));
    await quiet();
    await click(start);
    assert.equal((await doc("daily")).todos.find(t => t.id === id).in_progress, false, "Start on a started item stops it");

    await quiet();
    await pool.query("update feed_messages set ts = 'gone1' where key = $1", [`item:${id}`]);
    calls.length = 0;
    await click(done);
    assert.ok(await waitFor(() => posts().some(c => /done/.test(c.body.content))), "a 404 on edit posts the message again");
    assert.ok(edits().some(c => c.path.endsWith("/gone1")));
    assert.notEqual((await one("select ts from feed_messages where key = $1", [`item:${id}`])).ts, "gone1");
    assert.equal((await doc("daily")).todos.find(t => t.id === id).done, true);
    assert.equal((await find("auth", /approve the app/)).done, true, "the project twin followed");
}

// Board: one message in the board channel mirrors the current list; a write from any surface edits it,
// a write to another list leaves it alone, and a message deleted in Discord is posted again
process.env.DISCORD_BOARD_CHANNEL = "BOARD";
const boardPosts = () => calls.filter(c => c.method === "POST" && c.path === "/channels/BOARD/messages");
const boardEdits = () => calls.filter(c => c.method === "PATCH" && c.path.startsWith("/channels/BOARD/"));
const boardText = m => (function texts(list) { return list.flatMap(c => (c.type === 10 ? [c.content] : texts(c.components || []))); })(m.components).join("\n");
const componentCount = m => (function count(list) { return list.reduce((n, c) => n + 1 + count(c.components || []) + (c.accessory ? 1 : 0), 0); })(m.components);
const selectOf = (m, id) => m.components.flatMap(c => c.components || []).find(c => c.custom_id === id);
const pick = (customId, value, o) => send(interaction(3, { custom_id: customId, component_type: 3, values: [value] }, o));
const filled = (modal, set = {}) => modal.data.components.filter(c => c.type === 18).map(({ component: c }) => ({
    type: 18,
    component: c.type === 3
        ? { type: 3, custom_id: c.custom_id, values: [set[c.custom_id] ?? c.options.find(x => x.default)?.value] }
        : { type: 4, custom_id: c.custom_id, value: set[c.custom_id] ?? c.value ?? "" },
}));
const submitForm = (modal, set) => send(interaction(5, { custom_id: modal.data.custom_id, components: filled(modal, set) }));
const field = (modal, id) => modal.data.components.find(c => c.component?.custom_id === id)?.component;
const boardId = async () => (await one("select value from settings where key = 'board_message'"))?.value;
{
    await quiet();
    calls.length = 0;
    await apply([op("add_todo", { list: "daily", text: "board seed" }, "user")]);
    assert.ok(await waitFor(() => boardPosts().length === 1), "no board yet: the first write posts one");
    const first = boardPosts()[0].body;
    assert.equal(first.flags, 1 << 15);
    assert.deepEqual(first.allowed_mentions, { parse: [] });
    assert.match(boardText(first), /^## daily\n\d+ pending, \d+ done\n1\\\. /);
    assert.match(boardText(first), /\*\*critical\*\* renew passport · due 2026-12-24/);
    assert.ok(boardText(first).indexOf("renew passport") < boardText(first).indexOf("board seed"), "critical before plain");
    assert.deepEqual(selectOf(first, "board:list").options[0], { label: "daily", value: "daily", default: true });
    assert.ok(selectOf(first, "board:item").options.some(o => /^\d+\. board seed$/.test(o.label)));
    await quiet();
    const stored = await boardId();
    assert.equal(stored.channel, "BOARD");

    // nvim completes an item: the board drops it without a refresh
    await quiet();
    calls.length = 0;
    const seed = await find("daily", /board seed/);
    await apply([op("complete_todo", { list: "daily", id: seed.id }, "user")]);
    assert.ok(await waitFor(() => boardEdits().length === 1));
    assert.equal(boardEdits()[0].path, `/channels/BOARD/messages/${stored.id}`);
    assert.doesNotMatch(boardText(boardEdits()[0].body), /board seed/);
    assert.equal(boardPosts().length, 0);

    await quiet();
    calls.length = 0;
    await apply([op("add_todo", { list: "auth", text: "elsewhere" }, "user")]);
    await quiet();
    assert.equal(boardEdits().length + boardPosts().length, 0, "a write to another list leaves the board alone");

    // Board message deleted: the next write posts a new one, and later writes edit that one
    await pool.query("update settings set value = $1 where key = 'board_message'", [JSON.stringify({ channel: "BOARD", id: "gone2" })]);
    calls.length = 0;
    await apply([op("add_todo", { list: "daily", text: "after delete" }, "user")]);
    assert.ok(await waitFor(() => boardPosts().length === 1));
    assert.ok(boardEdits().some(c => c.path.endsWith("/gone2")));
    await quiet();
    const again = await boardId();
    assert.notEqual(again.id, "gone2");
    calls.length = 0;
    await apply([op("add_todo", { list: "daily", text: "later write" }, "user")]);
    assert.ok(await waitFor(() => boardEdits().length === 1));
    assert.equal(boardEdits()[0].path, `/channels/BOARD/messages/${again.id}`);
    assert.equal(boardPosts().length, 0);
}

// Commands follow the board: /doit use moves the board, and a board pick moves the commands; 25 a page
{
    await quiet();
    calls.length = 0;
    await doit("use", { list: "auth" });
    assert.ok(await waitFor(() => boardEdits().some(c => /^## auth\n/.test(boardText(c.body)))), "/doit use shows on the board");
    await say("list add", { name: "big" });
    await apply(Array.from({ length: 30 }, (_, i) => op("add_todo", { list: "big", text: `bulk ${i + 1}` }, "user")));
    const switched = await pick("board:list", "big");
    assert.equal(switched.json.type, 7);
    assert.equal(switched.json.data.flags, 1 << 15);
    assert.match(boardText(switched.json.data), /^## big\n30 pending, 0 done\n1\\\. bulk 1\n/);
    assert.equal(selectOf(switched.json.data, "board:item").options.length, 25);
    const more = buttonsOf(switched).find(b => b.custom_id?.startsWith("board:more:"));
    assert.deepEqual([more.label, more.custom_id], ["Show more (5)", "board:more:25"]);
    assert.equal((await one("select value from settings where key = 'home_list'")).value, "big");
    assert.match(await say("ls"), /^\*\*big\*\* ›/, "commands follow the board's list");
    const page2 = await click("board:more:25");
    assert.match(boardText(page2.json.data), /\n26\\\. bulk 26\n/);
    assert.equal(buttonsOf(page2).find(b => b.custom_id === "board:refresh").label, "Back to top");
    assert.ok(componentCount(switched.json.data) <= 40 && componentCount(page2.json.data) <= 40, "Discord's 40-component cap");
    assert.equal(switched.json.data.components.filter(c => c.type === 9).length, 10, "Done buttons on the first 10 rows");
    assert.equal(page2.json.data.components.filter(c => c.type === 9).length, 5);

    // Done on a board row: one click completes it, the board re-renders without it, a repeat applies once
    const row = switched.json.data.components.find(c => c.type === 9);
    assert.match(row.components[0].content, /^1\\\. bulk 1$/);
    assert.match(row.accessory.custom_id, /^board:done:\d+_\d+$/);
    const before = await ops();
    const tick = interaction(3, { custom_id: row.accessory.custom_id, component_type: 2 });
    const ticked = await send(tick);
    assert.equal(ticked.json.type, 7);
    assert.match(boardText(ticked.json.data), /^## big\n29 pending, 1 done\n1\\\. bulk 2$/m);
    assert.equal((await find("big", /^bulk 1$/)).done, true);
    await send(tick);
    assert.equal(await ops(), before + 1, "the same click delivered twice applies once");
    assert.equal((await click(row.accessory.custom_id, { user: "MEMBER" })).json.data.content, "This app is private.");
    assert.equal(selectOf(page2.json.data, "board:item").options.length, 5);
    assert.match(boardText((await click("board:refresh")).json.data), /^## big\n29 pending/);
    assert.match(boardText((await pick("board:list", "nosuch")).json.data), /^## big\n/, "an unknown pick changes nothing");
    assert.equal((await pick("board:list", "big", { user: "MEMBER" })).json.data.content, "This app is private.");
}

// Item card: the whole item privately, notes in follow-ups, Start/Stop, Done, Delete asks first and applies once
{
    const notes = `step one\n${"n".repeat(2500)}\nlast line`;
    await apply([op("add_todo", { list: "big", text: "card item", description: notes }, "user")]);
    const id = (await find("big", /card item/)).id;
    await quiet();
    calls.length = 0;
    const card = await pick("board:item", id);
    assert.equal(card.json.type, 4);
    assert.equal(card.json.data.flags, 64);
    assert.match(card.json.data.content, /^\*\*card item\*\*\nbig · priority none\n\nstep one$/);
    assert.deepEqual(buttonsOf(card).map(b => b.custom_id), [`item:done:${id}`, `item:start:${id}`, `item:edit:${id}`, `item:delete:${id}`]);
    assert.ok(await waitFor(() => calls.some(c => c.path === `/webhooks/APP/tok${n}`)), "the rest of the notes follow");
    await quiet();
    const rest = calls.filter(c => c.path === `/webhooks/APP/tok${n}`).map(c => c.body.content);
    assert.match(rest.at(-1), /last line$/);
    assert.ok(boardEdits().length >= 1, "the board is edited to clear the pick");

    const started = await click(`item:start:${id}`);
    assert.equal(started.json.type, 7);
    assert.match(started.json.data.content, /big · in progress/);
    assert.equal(buttonsOf(started)[1].custom_id, `item:stop:${id}`);
    assert.equal((await click(`item:stop:${id}`)).json.data.components[0].components[1].label, "Start");
    const done = await click(`item:done:${id}`);
    assert.match(done.json.data.content, /big · done/);
    assert.deepEqual(buttonsOf(done).map(b => b.label), ["Edit", "Delete"]);
    assert.equal((await find("big", /card item/)).done, true);

    const ask = await click(`item:delete:${id}`);
    assert.match(ask.json.data.content, /^Delete \*\*card item\*\* \(big\)\?$/);
    assert.ok(await find("big", /card item/), "nothing deleted yet");
    const before = await ops();
    const del = interaction(3, { custom_id: `item:delete!:${id}`, component_type: 2 });
    assert.match((await send(del)).json.data.content, /Deleted/);
    await send(del);
    assert.equal(await ops(), before + 1, "the same click delivered twice applies once");
    assert.equal(await find("big", /card item/), undefined);
    assert.match((await click(`item:done:${id}`)).json.data.content, /gone/);
}

// Add and edit forms: five fields, edit moves on a list change, a bad due date saves nothing,
// notes past the input are shown as text and kept on save
{
    const add = (await click("board:add")).json;
    assert.equal(add.type, 9);
    assert.equal(add.data.custom_id, "item:add");
    assert.deepEqual(add.data.components.map(c => c.label), ["Title", "List", "Priority", "Due", "Notes"]);
    assert.equal(field(add, "list").options.find(o => o.default).value, "big", "the board's list");
    const added = await submitForm(add, { title: "from the form", list: "auth", priority: "urgent", due: "2026-12-31", notes: "form notes" });
    assert.equal(added.json.data.flags, 64);
    assert.match(added.json.data.content, /Added/);
    const t = await find("auth", /from the form/);
    assert.deepEqual([t.priorities, t.due_date, t.description.includes("form notes"), t.source], ["urgent", "2026-12-31", true, "discord"]);

    const edit = (await click(`item:edit:${t.id}`)).json;
    assert.equal(edit.data.custom_id, `item:edit:${t.id}`);
    assert.equal(edit.data.title, "Edit item");
    assert.equal(field(edit, "title").value, "from the form");
    assert.equal(field(edit, "priority").options.find(o => o.default).value, "urgent");
    assert.equal(field(edit, "due").value, "2026-12-31");
    const before = await ops();
    assert.match((await submitForm(edit, { due: "12/31" })).json.data.content, /YYYY-MM-DD/);
    assert.equal(await ops(), before, "a bad due date saves nothing");
    assert.match((await submitForm(edit, { title: "edited title", list: "daily", priority: "none", due: "" })).json.data.content, /Moved/);
    const moved = await find("daily", /edited title/);
    assert.equal(moved.id, t.id);
    assert.deepEqual([moved.priorities, moved.due_date], [undefined, undefined]);
    assert.equal(await find("auth", /edited title/), undefined);

    await apply([op("add_todo", { list: "daily", text: "long notes", description: "x".repeat(5000) }, "user")]);
    const long = await find("daily", /long notes/);
    const keep = (await click(`item:edit:${long.id}`)).json;
    assert.equal(keep.data.custom_id, `item:edit:${long.id}:k`);
    assert.equal(keep.data.components[4].type, 10);
    assert.match(keep.data.components[4].content, /5000 chars/);
    await submitForm(keep, { title: "long notes kept" });
    const kept = await find("daily", /long notes kept/);
    assert.ok(kept.description.includes("x".repeat(5000)), "save keeps notes the form could not hold");
    assert.equal((await submitForm(add, { title: "  " })).json.data.content, "Give it a title.");
}

// Save a message as an item: the form opens prefilled with the message and its link; DMs link through @me
{
    const save = (extra, content = "ship the fix\nsecond line") => send({
        ...interaction(2, { type: 3, name: "Save to doit", target_id: "M9", resolved: { messages: { M9: { id: "M9", channel_id: "C7", content } } } }),
        channel_id: "C7",
        ...extra,
    });
    const form = (await save({ guild_id: "G1" })).json;
    assert.equal(form.type, 9);
    assert.equal(field(form, "title").value, "ship the fix");
    assert.equal(field(form, "list").options.find(o => o.default).value, "daily");
    assert.match(field(form, "notes").value, /^ship the fix\nsecond line\n\nhttps:\/\/discord\.com\/channels\/G1\/C7\/M9$/);
    await submitForm(form);
    assert.match((await find("daily", /ship the fix/)).description, /https:\/\/discord\.com\/channels\/G1\/C7\/M9/);
    const dm = (await save({}, "x".repeat(5000))).json;
    const dmNotes = field(dm, "notes").value;
    assert.ok(dmNotes.endsWith("\n\nhttps://discord.com/channels/@me/C7/M9") && dmNotes.length <= 4000, "the message is cut, the link is not");
    assert.ok([form, dm].every(m => m.data.custom_id.length <= 100));
    assert.ok(customIds.every(id => id.length <= 100));
    await doit("use", { list: "daily" });
}

// Digest DMs the owner's pending daily items, in board order
{
    await doit("add", { text: "call the bank !" });
    await doit("start", { item: "buy milk" });
    await quiet();
    calls.length = 0;
    const res = await fetch(`${base}/api/cron/digest`, { headers: { authorization: "Bearer s3cret" } });
    assert.equal((await res.json()).sent, true);
    assert.deepEqual(calls[0], { method: "POST", path: "/users/@me/channels", body: { recipient_id: "OWNER" } });
    const dm = calls.find(c => c.path === "/channels/DM1/messages").body;
    assert.match(dm.content, /^\*\*daily\*\*: \d+ pending\n• ▶ buy milk\n/, "in progress first");
    assert.ok(dm.content.indexOf("renew passport") < dm.content.indexOf("call the bank"), "critical before important");
    assert.doesNotMatch(dm.content, /rotate vault creds/, "done items stay out");
    assert.equal((await fetch(`${base}/api/cron/digest`)).status, 401);
    delete process.env.DISCORD_BOT_TOKEN;
    calls.length = 0;
    assert.equal((await (await fetch(`${base}/api/cron/digest`, { headers: { authorization: "Bearer s3cret" } })).json()).sent, false);
    await apply([op("add_todo", { list: "auth", text: "quiet claude", type: "chore" })]);
    await new Promise(r => setTimeout(r, 300));
    assert.equal(calls.length, 0, "no token: feed and digest stay quiet");
}

server.close();
fakeDiscord.close();
await (await getPool()).end();
await pool.end();
console.log("discord: ok");
