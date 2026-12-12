import { createHash, createPublicKey, verify } from "crypto";
import { isMineList } from "@doit/core/tools.js";
import { parseTodoText } from "@doit/core/todo-text.js";
import { loadPgStore } from "./pgStore.js";
import { applyOps } from "./runner.js";
import { logError } from "./http.js";
import { getSetting, setSetting } from "./settings.js";

export const PRIVATE = "This app is private.";
export const EPHEMERAL = 64;
const NO_PINGS = { parse: [] };
const CONTENT_MAX = 2000;
const CUSTOM_ID_MAX = 100;

export const usage = () => [
    "**doit commands**",
    "",
    "**See**",
    "`/doit ls`  pending items on the current list; `list` picks another",
    "`/doit lists`  every list",
    "`/doit find`  search every list",
    "",
    "**Switch**",
    "`/doit use`  make a list current; every reply starts with it",
    "",
    "**Add**",
    "`/doit add`  `text` takes `!` important, `!!` urgent, `!!!` critical, `@list`, and `due:2026-12-01` inline, or use the `priority`, `list`, and `due` options",
    "",
    "**Change**  (pick `item` from the suggestions, or type words from its text, `#rank`, or an id)",
    "`/doit done`  also `start`, `reopen`, and `rm` (rm asks first)",
    "`/doit mv`  move an item to another list",
    "`/doit note`  append a note",
    "",
    "**Lists**",
    "`/doit list add`,  `/doit list rename`,  `/doit list rm`",
    "",
    "**One line**",
    "`/do` takes the same verbs as one line: `/do renew cert !! @auth` adds (a line with no verb adds too), `/do done renew @auth`, `/do mv renew @proj`, `/do note #3 called them`, `/do list add proj`",
].join("\n");

export const env = () => ({
    appId: process.env.DISCORD_APP_ID,
    publicKey: process.env.DISCORD_PUBLIC_KEY,
    token: process.env.DISCORD_BOT_TOKEN,
    owner: process.env.DISCORD_OWNER_ID,
    board: process.env.DISCORD_BOARD_CHANNEL,
    feed: process.env.DISCORD_FEED_CHANNEL,
    api: process.env.DISCORD_API_URL || "https://discord.com/api/v10",
    tz: process.env.DOIT_TZ || "UTC",
});

const ED25519_SPKI = Buffer.from("302a300506032b6570032100", "hex");

// Ed25519 over X-Signature-Timestamp followed by the raw body, with the application's hex public key
export function verifyDiscord(headers, body, publicKey) {
    const sig = headers.get("x-signature-ed25519") || "";
    const ts = headers.get("x-signature-timestamp") || "";
    if (!ts || !/^[0-9a-f]{64}$/i.test(publicKey || "") || !/^[0-9a-f]{128}$/i.test(sig)) return false;
    try {
        const key = createPublicKey({ key: Buffer.concat([ED25519_SPKI, Buffer.from(publicKey, "hex")]), format: "der", type: "spki" });
        return verify(null, Buffer.from(ts + body), key, Buffer.from(sig, "hex"));
    } catch {
        return false;
    }
}

// one op id per Discord interaction, so a repeated delivery applies once
const NS = Buffer.from("8f3c0a3e5d1b4e6f9a2c7d8e1f0b3a4c", "hex");
export function uuidv5(name) {
    const h = createHash("sha1").update(NS).update(name).digest();
    h[6] = (h[6] & 0x0f) | 0x50;
    h[8] = (h[8] & 0x3f) | 0x80;
    const x = h.subarray(0, 16).toString("hex");
    return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

const PRIORITY = { "!": "important", "!!": "urgent", "!!!": "critical" };
export function parseMarkers(text) {
    const out = { text: [] };
    for (const tok of (text || "").trim().split(/\s+/).filter(Boolean)) {
        if (PRIORITY[tok]) out.priority = PRIORITY[tok];
        else if (/^@[\w.-]+$/.test(tok)) out.list = tok.slice(1);
        else if (/^due:\d{4}-\d{2}-\d{2}$/.test(tok)) out.due = tok.slice(4);
        else out.text.push(tok);
    }
    return { ...out, text: out.text.join(" ") };
}

export const esc = s => String(s ?? "").replace(/[\\*_~`|>[\]]/g, "\\$&").replace(/^([#-])/gm, "\\$1");

export function clip(text, max = CONTENT_MAX) {
    if (text.length <= max) return text;
    const lines = text.slice(0, max - 2).split("\n");
    if (lines.length > 1) lines.pop();
    return `${lines.join("\n")}\n…`;
}

const withNoPings = body => (body && !Array.isArray(body) && ("content" in body || "components" in body) ? { allowed_mentions: NO_PINGS, ...body } : body);

export async function discordApi(method, path, body) {
    const { api, token } = env();
    const res = await fetch(`${api}${path}`, {
        method,
        headers: { "content-type": "application/json", authorization: `Bot ${token}` },
        body: body === undefined ? undefined : JSON.stringify(withNoPings(body)),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) logError(`discord:${method} ${path.replace(/\/[^/]{20,}|\/\d{5,}/g, "/:id")}`, new Error(json.message || `http ${res.status}`), { status: res.status });
    return { ok: res.ok, status: res.status, json };
}

const asData = data => (typeof data === "string" ? { content: data } : data);
export const reply = data => ({ type: 4, data: { flags: EPHEMERAL, allowed_mentions: NO_PINGS, ...asData(data) } });
export const update = data => ({ type: 7, data: { allowed_mentions: NO_PINGS, components: [], ...asData(data) } });

// the rest of a long private answer, after the interaction's first reply
export async function followUps(interaction, parts) {
    // shortcut: a follow-up that beats the first answer to Discord is refused; 1 s covers a normal round trip, retry on 404 if smoke shows misses
    await new Promise(r => setTimeout(r, 1000));
    for (const content of parts) {
        await discordApi("POST", `/webhooks/${interaction.application_id}/${interaction.token}`, { content, flags: EPHEMERAL });
    }
}

export async function applyOp(pool, opId, tool, args, tz = env().tz) {
    const [r] = await applyOps(pool, [{ op_id: opId, ts: Date.now(), tz, source: "discord", tool, args }], { host: "discord" });
    return r;
}

const codeBlock = s => `\`\`\`\n${s.replace(/```/g, "``\u200b`")}\n\`\`\``;
const title = t => (t.text || "").split("\n")[0];

// a custom_id past Discord's 100 chars has no button; the caller answers in text instead
export function button(label, customId, style = 2) {
    if (customId.length > CUSTOM_ID_MAX) return null;
    return { type: 2, style, label: String(label).slice(0, 80) || "?", custom_id: customId };
}

export const rows = buttons => {
    const out = [];
    for (let i = 0; i < buttons.length && out.length < 5; i += 5) out.push({ type: 1, components: buttons.slice(i, i + 5) });
    return out;
};

const TOO_LONG = "That list name is too long for a button; run it from nvim, tmux, or the doit CLI.";
const withButtons = (content, buttons) => (buttons.some(b => !b) ? { content: TOO_LONG } : { content, components: rows(buttons) });

export async function withClient(pool, fn) {
    const client = await pool.connect();
    try {
        return await fn(client);
    } finally {
        client.release();
    }
}

export const findTodo = (pool, id) => withClient(pool, async client => {
    const hit = (await loadPgStore(client)).findListByTodoId(id);
    const todo = hit?.data.todos.find(t => t.id === id);
    return todo ? { list: hit.name, todo } : null;
});

// #rank (in the hinted list, else the current one), an id anywhere, or words across every pending item
export async function resolveRef(pool, ref, listHint, rankList = "daily") {
    return withClient(pool, async client => {
        const store = await loadPgStore(client);
        ref = (ref || "").trim();
        const byId = store.findListByTodoId(ref);
        if (byId) return { hits: [{ list: byId.name, todo: byId.data.todos.find(t => t.id === ref) }] };
        const rank = /^#?(\d+)$/.exec(ref);
        if (rank) {
            const list = listHint || rankList;
            const todo = (store.getList(list)?.todos || []).find(t => parseTodoText(t.text).rank === Number(rank[1]));
            return { hits: todo ? [{ list, todo }] : [] };
        }
        const words = ref.toLowerCase().split(/\s+/).filter(Boolean);
        if (!words.length) return { hits: [] };
        const hits = [];
        for (const list of listHint ? [listHint] : store.listNames()) {
            for (const todo of store.getList(list)?.todos || []) {
                const hay = (todo.text || "").toLowerCase();
                if (!todo.done && words.every(w => hay.includes(w))) hits.push({ list, todo });
            }
        }
        return { hits };
    });
}

const notFound = name => `No list named "${esc(name)}". \`/doit lists\` shows them all.`;

const REF_TOOLS = { done: "complete_todo", start: "start_todo", reopen: "revert_todo", rm: "delete_todo" };
const PRIORITIES = { important: "important", urgent: "urgent", critical: "critical" };

const listExists = async (client, name) => (await client.query("select 1 from lists where name = $1 and deleted_at is null", [name])).rowCount > 0;

// the board's list is the current list; one renamed or deleted since falls back to daily
export const currentName = async client => {
    const name = await getSetting(client, "home_list", "daily");
    return (await listExists(client, name)) ? name : "daily";
};

// /do <line>: the CLI's words, mapped onto the same flattened /doit options; missing parts get the help text
export function commandOfLine(line) {
    const words = String(line || "").trim().split(/\s+/).filter(Boolean);
    const [word = "", ...rest] = words;
    const tail = rest.join(" ");
    const m = parseMarkers(tail);
    const need = (cmd, ...keys) => (keys.every(k => cmd[k]) ? cmd : { verb: "help" });
    switch (word) {
        case "":
        case "ls":
            return { verb: "ls", list: rest[0] };
        case "lists":
        case "help":
            return { verb: word };
        case "use":
            return need({ verb: "use", list: rest[0] }, "list");
        case "find":
            return need({ verb: "find", query: tail }, "query");
        case "add":
        case "new":
            return need({ verb: "add", text: tail }, "text");
        case "done":
        case "start":
        case "reopen":
        case "rm":
            return need({ verb: word, item: m.text, from: m.list }, "item");
        case "mv":
            return need({ verb: "mv", item: m.text, list: m.list }, "item", "list");
        case "note":
            return need({ verb: "note", item: rest[0], text: rest.slice(1).join(" ") }, "item", "text");
        case "list": {
            const [sub, a, b] = rest;
            if (sub === "add" || sub === "rm") return need({ verb: `list ${sub}`, name: a }, "name");
            if (sub === "rename") return need({ verb: "list rename", old: a, new: b }, "old", "new");
            return { verb: "help" };
        }
        default:
            return { verb: "add", text: words.join(" ") };
    }
}

// /doit options, flattened: { verb: "add" | "list rename" | ..., text, item, list, ... }
export function commandOf(data) {
    let opts = data?.options || [];
    const verb = [];
    while (opts.length === 1 && (opts[0].type === 1 || opts[0].type === 2)) {
        verb.push(opts[0].name);
        opts = opts[0].options || [];
    }
    return { verb: verb.join(" "), ...Object.fromEntries(opts.map(o => [o.name, typeof o.value === "string" ? o.value.trim() : o.value])) };
}

// one /doit subcommand -> one op (or an answer); several matches come back as buttons; every text
// answer starts with the current list
export async function runCommand(pool, cmd, { opId, tz }) {
    const cur = await withClient(pool, currentName);
    const run = async (tool, args, { code = false } = {}) => {
        const r = await applyOp(pool, opId, tool, args, tz);
        if (r.status === "failed") return { content: r.error.replace(/^List "([^"]+)" not found at \S+$/, (_, name) => notFound(name)) };
        const out = r.text || "Done.";
        return { content: code ? codeBlock(clip(out, CONTENT_MAX - 200)) : out };
    };
    const withRef = async (ref, listHint, make, { confirm, listOnly } = {}) => {
        const { hits } = await resolveRef(pool, ref, listHint, cur);
        if (!hits.length) return { content: `No open item matches "${esc(ref)}".` };
        if (hits.length > 1 && listOnly) {
            const shown = hits.slice(0, 15).map(h => `- ${esc(h.list)}: ${esc(title(h.todo))}`);
            return { content: `"${esc(ref)}" matches ${hits.length} items; pick one from the \`item\` suggestions.\n${shown.join("\n")}` };
        }
        const [tool, args, id] = make(hits[0]);
        if (hits.length === 1 && !confirm) return run(tool, args);
        if (hits.length === 1) return withButtons(`${confirm} **${esc(title(hits[0].todo))}** (${esc(hits[0].list)})?`, [button(confirm, id, 4)]);
        return withButtons(`"${esc(ref)}" matches ${hits.length} items. Which one?`, hits.slice(0, 25).map(h => button(`${h.list}: ${title(h.todo)}`, make(h)[2])));
    };
    const switchTo = async name => {
        const found = await withClient(pool, async client => (await listExists(client, name)) && (await setSetting(client, "home_list", name), true));
        if (!found) return { content: notFound(name) };
        return { ...(await run("list_todos", { list: name, filter: "pending" }, { code: true })), current: name };
    };
    const exec = async () => { switch (cmd.verb) {
        case "ls":
            return run("list_todos", { list: cmd.list || cur, filter: "pending" }, { code: true });
        case "lists":
            return run("list_lists", {}, { code: true });
        case "use":
            return switchTo(cmd.list);
        case "find":
            return run("search_todos", { query: cmd.query }, { code: true });
        case "add": {
            const m = parseMarkers(cmd.text);
            if (!m.text) return { content: usage() };
            return run("add_todo", { list: cmd.list || m.list || cur, text: m.text, priority: PRIORITIES[cmd.priority] || m.priority, due: cmd.due || m.due });
        }
        case "done":
        case "start":
        case "reopen":
        case "rm": {
            const tool = REF_TOOLS[cmd.verb];
            return withRef(cmd.item, cmd.from, h => [tool, { list: h.list, id: h.todo.id }, `op:${tool}:${h.todo.id}`], cmd.verb === "rm" ? { confirm: "Delete" } : {});
        }
        case "mv":
            return withRef(cmd.item, undefined, h => ["move_todo", { from_list: h.list, id: h.todo.id, to_list: cmd.list }, `op:move_todo:${h.todo.id}:${cmd.list}`]);
        case "note":
            return withRef(cmd.item, undefined, h => ["add_note", { list: h.list, id: h.todo.id, note: cmd.text }], { listOnly: true });
        case "list add":
            return run("create_list", { name: cmd.name, source: "user" });
        case "list rename":
            return run("rename_list", { old_name: cmd.old, new_name: cmd.new });
        case "list rm":
            return withButtons(`Delete list **${esc(cmd.name)}** and everything in it?`, [button("Delete", `op:delete_list:${cmd.name}`, 4)]);
        default:
            return { content: usage() };
    } };
    const { current = cur, ...out } = await exec();
    if (out.components) return out;
    return { ...out, content: clip(`**${esc(current)}** ›${out.content.startsWith("```") ? "\n" : " "}${out.content}`) };
}

// item and list options suggest as the owner types: items pending on the current list first, labeled with their list
export async function autocomplete(pool, data) {
    const focused = (function find(opts = []) {
        for (const o of opts) {
            if (o.focused) return o;
            const inner = find(o.options);
            if (inner) return inner;
        }
        return null;
    })(data?.options);
    const words = String(focused?.value || "").toLowerCase().split(/\s+/).filter(Boolean);
    const matches = s => words.every(w => s.toLowerCase().includes(w));
    const choices = await withClient(pool, async client => {
        if (!focused) return [];
        const store = await loadPgStore(client);
        const cur = await currentName(client);
        const names = store.listNames();
        if (focused.name === "item") {
            const out = [];
            for (const list of [cur, ...names.filter(n => n !== cur)]) {
                for (const t of store.getList(list)?.todos || []) {
                    const name = `${list}: ${title(t)}`;
                    if (!t.done && matches(name)) out.push({ name: name.slice(0, 100), value: t.id });
                    if (out.length === 25) return out;
                }
            }
            return out;
        }
        const mine = names.filter(n => n !== cur && isMineList(n, store.getList(n)));
        return [cur, ...mine, ...names.filter(n => n !== cur && !mine.includes(n))]
            .filter(n => names.includes(n) && matches(n)).slice(0, 25).map(n => ({ name: n, value: n }));
    });
    return { type: 8, data: { choices } };
}

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
