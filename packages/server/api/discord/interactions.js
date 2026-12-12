import { waitUntil } from "@vercel/functions";
import { OWED_LIST, stripFooter } from "@doit/core/tools.js";
import { getPool } from "../../lib/db.js";
import { PRIVATE, applyOp, autocomplete, button, commandOf, commandOfLine, currentName, env, esc, findTodo, followUps, json, reply, rows, runCommand, update, uuidv5, verifyDiscord, withClient } from "../../lib/discord.js";
import { settle } from "../../lib/feed.js";
import { boardMessage, chunks, itemCard, itemModal, modalValues, publishBoard, title } from "../../lib/board.js";
import { logError } from "../../lib/http.js";
import { loadPgStore } from "../../lib/pgStore.js";
import { setSetting } from "../../lib/settings.js";

const OP_TOOLS = new Set(["complete_todo", "start_todo", "revert_todo", "delete_todo", "move_todo", "delete_list"]);
const ITEM_TOOLS = { done: "complete_todo", start: "start_todo", stop: "update_todo", "delete!": "delete_todo" };

const withStore = (pool, fn) => withClient(pool, async client => fn(await loadPgStore(client), client));
const background = (work, where) => waitUntil(work.catch(err => logError(where, err)));

// Discord waits 3 s for the first answer, so each op runs inline; the feed and board settle after the answer
export async function POST(request) {
    const raw = await request.text();
    if (!verifyDiscord(request.headers, raw, env().publicKey)) return new Response("bad signature", { status: 401 });
    let body;
    try {
        body = JSON.parse(raw);
    } catch {
        return new Response("bad json", { status: 400 });
    }
    if (body.type === 1) return json({ type: 1 });
    if ((body.member?.user?.id || body.user?.id) !== env().owner) return json(body.type === 4 ? { type: 8, data: { choices: [] } } : reply(PRIVATE));
    try {
        const pool = await getPool();
        const opId = uuidv5(`interaction:${body.id}`);
        if (body.type === 2 && (body.data?.name === "doit" || body.data?.name === "do")) {
            const cmd = body.data.name === "do" ? commandOfLine(body.data.options?.[0]?.value) : commandOf(body.data);
            const out = await runCommand(pool, cmd, { opId, tz: env().tz });
            waitUntil(settle(pool, cmd.verb === "use" ? [cmd.list] : []));
            return json(reply(out));
        }
        if (body.type === 2 && body.data?.name === "Save to doit") return json(await saveToDoit(pool, body));
        if (body.type === 4) return json(await autocomplete(pool, body.data));
        if (body.type === 3) return await component(pool, body, opId);
        if (body.type === 5) return await submit(pool, body, opId);
    } catch (err) {
        logError("discord/interactions", err, { type: body.type });
        return json(reply("doit hit an error; try again."));
    }
    return json(reply("doit does not handle that yet."));
}

async function component(pool, body, opId) {
    const [kind, action, id, extra] = String(body.data?.custom_id || "").split(":");
    if (kind === "op" && OP_TOOLS.has(action)) {
        let args;
        if (action === "delete_list") args = { name: id };
        else {
            const hit = await findTodo(pool, id);
            if (!hit) return json(update("That item is gone."));
            args = action === "move_todo" ? { from_list: hit.list, id, to_list: extra } : { list: hit.list, id };
        }
        const r = await applyOp(pool, opId, action, args);
        waitUntil(settle(pool));
        return json(update(r.status === "failed" ? r.error : r.text || "Done."));
    }
    if (kind === "feed" && ["done", "start", "notes"].includes(action)) {
        const hit = await findTodo(pool, id);
        if (!hit) return json(reply("That item is gone."));
        if (action === "notes") {
            const notes = stripFooter(hit.todo.description || "").trim() || "No notes.";
            const [first, ...rest] = chunks(`**${esc(title(hit.todo))}**\n${notes}`, 2000);
            if (rest.length) background(followUps(body, rest), "discord/notes");
            return json(reply(first));
        }
        const tool = action === "done" ? "complete_todo" : hit.todo.in_progress ? "update_todo" : "start_todo";
        const r = await applyOp(pool, opId, tool, tool === "update_todo" ? { list: hit.list, id, in_progress: false } : { list: hit.list, id });
        if (r.status === "failed") return json(reply(r.error));
        waitUntil(settle(pool));
        return json({ type: 6 });
    }
    if (kind === "board") return board(pool, body, opId, action, id);
    if (kind === "item" && (action === "edit" || action === "delete" || ITEM_TOOLS[action])) return item(pool, opId, action, id);
    return json(reply("That button is out of date."));
}

async function board(pool, body, opId, action, arg) {
    if (action === "add") return json(await withStore(pool, async (store, client) => itemModal(store, { list: await currentName(client) })));
    if (action === "item") {
        const hit = await findTodo(pool, body.data.values?.[0]);
        // the pick stays shown on the board until the message is edited
        background(publishBoard(pool), "discord/board");
        if (!hit) return json(reply("That item is gone."));
        const card = itemCard(hit.list, hit.todo);
        if (card.rest.length) background(followUps(body, card.rest), "discord/card");
        return json(reply(card.first));
    }
    if (action === "done") {
        const hit = await findTodo(pool, arg);
        if (hit && !hit.todo.done) {
            const r = await applyOp(pool, opId, "complete_todo", { list: hit.list, id: arg });
            if (r.status === "failed") return json(reply(r.error));
            waitUntil(settle(pool));
        }
    }
    const pick = body.data.values?.[0];
    const offset = action === "more" ? Number(arg) || 0 : 0;
    return json(update(await withStore(pool, async (store, client) => {
        if (action === "list" && store.listNames().includes(pick)) await setSetting(client, "home_list", pick);
        return boardMessage(store, await currentName(client), offset);
    })));
}

async function item(pool, opId, action, id) {
    const hit = await findTodo(pool, id);
    if (!hit) return json(update("That item is gone."));
    if (action === "edit") return json(await withStore(pool, store => itemModal(store, { list: hit.list, todo: hit.todo, edit: true })));
    if (action === "delete") return json(update({ content: `Delete **${esc(title(hit.todo))}** (${esc(hit.list)})?`, components: rows([button("Delete", `item:delete!:${id}`, 4)]) }));
    const r = await applyOp(pool, opId, ITEM_TOOLS[action], action === "stop" ? { list: hit.list, id, in_progress: false } : { list: hit.list, id });
    if (r.status === "failed") return json(update(r.error));
    waitUntil(settle(pool, [hit.list]));
    const now = action === "delete!" ? null : await findTodo(pool, id);
    return json(update(now ? itemCard(now.list, now.todo).first : r.text || "Done."));
}

// Save to doit: the add form, prefilled from any message the owner can see, its link last in the notes
async function saveToDoit(pool, body) {
    const target = body.data.target_id;
    const msg = body.data.resolved?.messages?.[target] || {};
    const link = `https://discord.com/channels/${body.guild_id || "@me"}/${body.channel_id || body.channel?.id || msg.channel_id}/${target}`;
    const text = (msg.content || "").trim();
    const notes = [text.slice(0, 4000 - link.length - 2), link].filter(Boolean).join("\n\n");
    return withStore(pool, store => itemModal(store, { list: OWED_LIST, todo: { text: text.split("\n")[0].slice(0, 120) }, notes }));
}

// item:add or item:edit:<id>[:k]; k keeps notes the form could not hold
async function submit(pool, body, opId) {
    const [, mode, id, keep] = String(body.data?.custom_id || "").split(":");
    const v = modalValues(body.data?.components);
    const text = (v.title || "").trim();
    const due = (v.due || "").trim();
    if (!text) return json(reply("Give it a title."));
    if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return json(reply(`Due takes YYYY-MM-DD, not "${esc(due)}". Nothing saved.`));
    const notes = (v.notes || "").trim();
    let r;
    if (mode === "add") {
        r = await applyOp(pool, opId, "add_todo", { list: v.list || OWED_LIST, text, priority: v.priority === "none" ? undefined : v.priority, due: due || undefined, description: notes || undefined });
        if (r.status !== "failed") waitUntil(settle(pool, [v.list]));
    } else if (mode === "edit") {
        const hit = await findTodo(pool, id);
        if (!hit) return json(reply("That item is gone."));
        r = await applyOp(pool, opId, "update_todo", { list: hit.list, id, text, priority: v.priority || "none", due, ...(keep ? {} : { description: notes }) });
        if (r.status !== "failed" && v.list && v.list !== hit.list) r = await applyOp(pool, uuidv5(`interaction-move:${body.id}`), "move_todo", { from_list: hit.list, id, to_list: v.list });
        waitUntil(settle(pool, [hit.list, v.list]));
    } else return json(reply("That form is out of date."));
    return json(reply(r.status === "failed" ? r.error : r.text || "Saved."));
}
