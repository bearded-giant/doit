import { waitUntil } from "@vercel/functions";
import { getPool } from "../../lib/db.js";
import { settle } from "../../lib/feed.js";
import { logError } from "../../lib/http.js";
import { botId, notionEnv, notionReady, verifyNotion } from "../../lib/notion.js";
import { setSetting } from "../../lib/settings.js";

const MAX_BODY = 100000;

// A doorbell: a signed event says something changed, and the pass it starts reads Notion itself. Nothing in the
// event is used. The token Notion posts while a subscription is set up is kept for the owner to paste back and is
// never trusted: signatures check against NOTION_WEBHOOK_SECRET only.
export async function POST(request) {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return new Response("too large", { status: 413 });
    let body;
    try {
        body = JSON.parse(raw);
    } catch {
        return new Response("bad json", { status: 400 });
    }
    try {
        const pool = await getPool();
        const { webhookSecret } = notionEnv();
        const setup = body?.verification_token;
        if (!webhookSecret && typeof setup === "string" && /^secret_\w{20,100}$/.test(setup)) {
            await setSetting(pool, "notion_webhook_pending", setup);
            return Response.json({ ok: true });
        }
        if (!verifyNotion(request.headers.get("x-notion-signature"), raw, webhookSecret)) return new Response("bad signature", { status: 401 });
        if (!notionReady()) return Response.json({ ok: true });
        waitUntil(ring(pool, body.authors));
        return Response.json({ ok: true });
    } catch (err) {
        logError("notion/webhook", err);
        return Response.json({ error: "internal" }, { status: 500 });
    }
}

async function ring(pool, authors) {
    try {
        const own = Array.isArray(authors) && authors.length > 0 && authors.every(a => a?.type === "bot");
        if (own) {
            const me = await botId();
            if (authors.every(a => a.id === me)) return;
        }
        await settle(pool, [], { notion: true });
    } catch (err) {
        logError("notion/webhook", err);
    }
}
