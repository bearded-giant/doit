import { createHmac, timingSafeEqual } from "crypto";

const VERSION = "2026-12-01";
const TRIES = 6;
const TIMEOUT_MS = 30000;

export const notionEnv = () => ({
    token: process.env.NOTION_TOKEN,
    lists: process.env.NOTION_LISTS,
    items: process.env.NOTION_ITEMS,
    webhookSecret: process.env.NOTION_WEBHOOK_SECRET,
    api: process.env.NOTION_API_URL || "https://api.notion.com/v1",
    web: process.env.DOIT_WEB_URL,
});

export const notionReady = () => Boolean(notionEnv().token && notionEnv().lists && notionEnv().items);

export class NotionError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function notionApi(method, path, body) {
    const { api, token } = notionEnv();
    for (let attempt = 1; ; attempt++) {
        const res = await fetch(`${api}${path}`, {
            method,
            headers: { authorization: `Bearer ${token}`, "notion-version": VERSION, "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.ok) return res.json();
        // 409 is a save conflict between parallel creates; none of the three wrote anything
        if (![409, 429, 529].includes(res.status) || attempt === TRIES) {
            const { message = "" } = await res.json().catch(() => ({}));
            throw new NotionError(res.status, `${method} ${path.replace(/[0-9a-f-]{32,36}/g, ":id")}: ${res.status} ${message}`);
        }
        await sleep((Number(res.headers.get("retry-after")) || 0.3 * 2 ** attempt) * 1000);
    }
}

export async function queryAll(source, columns) {
    const only = columns.map(c => `filter_properties=${encodeURIComponent(c)}`).join("&");
    const rows = [];
    let cursor;
    do {
        const page = await notionApi("POST", `/data_sources/${source}/query?${only}`, { page_size: 100, archive_status: "all", ...(cursor ? { start_cursor: cursor } : {}) });
        rows.push(...page.results);
        cursor = page.has_more ? page.next_cursor : null;
    } while (cursor);
    return rows;
}

// X-Notion-Signature is sha256=<hex HMAC of the raw body>, keyed with the subscription's verification token
export function verifyNotion(signature, raw, secret) {
    if (!secret || !signature) return false;
    const want = Buffer.from(`sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`);
    const got = Buffer.from(signature);
    return got.length === want.length && timingSafeEqual(got, want);
}

let me;

// pages this connection made itself are told apart from a person's by this id
export async function botId() {
    const { token } = notionEnv();
    if (me?.token !== token) me = { token, id: (await notionApi("GET", "/users/me")).id };
    return me.id;
}
