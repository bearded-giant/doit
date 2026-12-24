import { OWED_LIST, PRIORITY_LABELS } from "@doit/core/tools.js";
import { button, clip, discordApi, env, esc, rows } from "./discord.js";
import { publishBoard, title } from "./board.js";
import { logError } from "./http.js";
import { runMirror } from "./mirror.js";
import { getSetting, setSetting } from "./settings.js";

const WINDOW_MS = 60000;
const LOCK = "select pg_advisory_xact_lock(4243)";
const pri = p => (p && PRIORITY_LABELS[p] ? ` ${PRIORITY_LABELS[p]}` : "");
const verb = l => (l.kind === "changed" ? l.change || "changed" : l.kind);

const short = t => esc(title({ text: t }).slice(0, 80));

function batchText(body) {
    const lines = body.lines.map(l => `_${verb(l)}_ ${short(l.text)}${pri(l.priorities)}`);
    return { content: clip(`**${esc(body.host)}** · ${esc(body.list)}\n${lines.join("\n")}`), components: [] };
}

// one line per item: a later event replaces its line, and an item added in this window stays "added" through edits
function withLine(lines, line) {
    const at = lines.findIndex(l => l.id && l.id === line.id);
    if (at < 0) return [...lines, line].slice(-20);
    if (lines[at].kind === "added" && (line.change === "edited" || line.change === "reordered")) line = { ...line, kind: "added" };
    return lines.map((l, i) => (i === at ? line : l));
}

function owedMessage(body) {
    const head = `**owed** · ${esc(body.list)}`;
    const name = esc(title(body).slice(0, 1800));
    if (body.removed) return { content: `${head}\n~~${name}~~ deleted`, components: [] };
    if (body.done) return { content: `${head}\n~~${name}~~ done`, components: [] };
    return {
        content: `${head}\n${body.in_progress ? "▶ " : ""}${name}${pri(body.priorities)}`,
        components: rows([
            button("Done", `feed:done:${body.id}`, 3),
            button(body.in_progress ? "Stop" : "Start", `feed:start:${body.id}`),
            button("Notes", `feed:notes:${body.id}`),
        ]),
    };
}

// feed_messages.ts holds the Discord message id; a message deleted (or a row from before Discord) is posted again
async function upsertMessage(client, key, body, render, existing) {
    const msg = render(body);
    if (existing) {
        const edited = await discordApi("PATCH", `/channels/${existing.channel}/messages/${existing.ts}`, msg);
        if (![400, 404].includes(edited.status)) {
            await client.query("update feed_messages set body = $2, updated_at = now() where key = $1", [key, JSON.stringify(body)]);
            return;
        }
    }
    const channel = env().feed;
    const posted = await discordApi("POST", `/channels/${channel}/messages`, msg);
    if (!posted.ok || !posted.json.id) return;
    await client.query(
        "insert into feed_messages (key, channel, ts, body) values ($1, $2, $3, $4) on conflict (key) do update set channel = excluded.channel, ts = excluded.ts, body = excluded.body, updated_at = now()",
        [key, channel, posted.json.id, JSON.stringify(body)],
    );
}

// Walks events past the feed cursor once, under its own lock: Claude's changes (source mcp) post or
// extend one message per host and list per minute, one line per item naming the change, owed twins
// get their own message with buttons, and any source's change to an item that has a message edits that message.
export async function runFeed(pool) {
    if (!env().token) return { posted: 0, lists: [] };
    const client = await pool.connect();
    const touched = new Set();
    try {
        await client.query("begin");
        await client.query(LOCK);
        const cursor = Number(await getSetting(client, "feed_cursor", 0));
        const muted = new Set(await getSetting(client, "feed_mute", []));
        // a backlog older than ten minutes (the channel was just configured, the feed was down) never floods the channel
        const { rows } = await client.query(
            "select id, at, host, source, list, todo_id, payload from events where id > $1 and at > now() - interval '10 minutes' order by id",
            [cursor],
        );
        const top = Number((await client.query("select coalesce(max(id), 0) as id from events")).rows[0].id);
        let posted = 0;
        for (const ev of rows) {
            touched.add(ev.list);
            if (!env().feed) continue;
            const p = ev.payload || {};
            const itemKey = `item:${ev.todo_id}`;
            const item = (await client.query("select channel, ts, body from feed_messages where key = $1", [itemKey])).rows[0];
            if (item) {
                const body = { ...item.body, text: p.text ?? item.body.text, done: Boolean(p.done), in_progress: Boolean(p.in_progress), priorities: p.priorities ?? null, removed: p.kind === "removed" };
                await upsertMessage(client, itemKey, body, owedMessage, item);
                continue;
            }
            if (ev.source !== "mcp" || muted.has(ev.list)) continue;
            if (ev.list === OWED_LIST && p.twin && p.kind === "added") {
                await upsertMessage(client, itemKey, { list: ev.list, id: ev.todo_id, text: p.text, priorities: p.priorities ?? null, done: Boolean(p.done), in_progress: Boolean(p.in_progress) }, owedMessage, null);
                posted++;
                continue;
            }
            const batchKey = `batch:${ev.host}:${ev.list}`;
            const batch = (await client.query("select channel, ts, body, updated_at from feed_messages where key = $1 and updated_at > now() - ($2 || ' milliseconds')::interval", [batchKey, String(WINDOW_MS)])).rows[0];
            const body = batch ? batch.body : { host: ev.host, list: ev.list, lines: [] };
            body.lines = withLine(body.lines || [], { id: ev.todo_id, kind: p.kind, change: p.change ?? null, text: p.text, priorities: p.priorities ?? null });
            await upsertMessage(client, batchKey, body, batchText, batch || null);
            if (!batch) posted++;
        }
        if (top > cursor) await setSetting(client, "feed_cursor", top);
        await client.query("commit");
        return { posted, events: rows.length, lists: [...touched] };
    } catch (err) {
        await client.query("rollback").catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

async function announce(pool, lists) {
    try {
        const r = await runFeed(pool);
        await publishBoard(pool, { changed: [...lists.filter(Boolean), ...r.lists] });
    } catch (err) {
        logError("feed", err);
    }
}

// after any applied op: the feed, the board when its list changed, then Notion, whose own edits announce like any other
export async function settle(pool, lists = [], { notion = false } = {}) {
    await announce(pool, lists);
    try {
        if (await runMirror(pool, { force: notion })) await announce(pool, []);
    } catch (err) {
        logError("notion", err);
    }
}
