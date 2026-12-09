import { waitUntil } from "@vercel/functions";
import { stripFooter } from "@doit/core/tools.js";
import { getPool } from "../../lib/db.js";
import { PRIVATE, applyOp, autocomplete, commandOf, env, esc, findTodo, followUps, json, reply, runCommand, update, uuidv5, verifyDiscord } from "../../lib/discord.js";
import { settle } from "../../lib/feed.js";
import { chunks, title } from "../../lib/home.js";
import { logError } from "../../lib/http.js";

const OP_TOOLS = new Set(["complete_todo", "start_todo", "revert_todo", "delete_todo", "move_todo", "delete_list"]);

// Discord waits 3 s for the first answer, so each op runs inline; the feed settles after the answer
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
        if (body.type === 2 && body.data?.name === "doit") {
            const out = await runCommand(pool, commandOf(body.data), { opId, tz: env().tz });
            waitUntil(settle(pool));
            return json(reply(out));
        }
        if (body.type === 4) return json(await autocomplete(pool, body.data));
        if (body.type === 3) return await component(pool, body, opId);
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
            if (rest.length) waitUntil(followUps(body, rest).catch(err => logError("discord/notes", err)));
            return json(reply(first));
        }
        const tool = action === "done" ? "complete_todo" : hit.todo.in_progress ? "update_todo" : "start_todo";
        const r = await applyOp(pool, opId, tool, tool === "update_todo" ? { list: hit.list, id, in_progress: false } : { list: hit.list, id });
        if (r.status === "failed") return json(reply(r.error));
        waitUntil(settle(pool));
        return json({ type: 6 });
    }
    return json(reply("That button is out of date."));
}
