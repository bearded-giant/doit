import { getPool } from "../../lib/db.js";
import { settle } from "../../lib/feed.js";
import { logError } from "../../lib/http.js";
import { notionReady } from "../../lib/notion.js";

// Vercel cron: picks up Notion edits whose webhook never came, and takes out items done a week ago
export default async function handler(req, res) {
    const secret = process.env.CRON_SECRET;
    if (secret && req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: "cron only" });
    if (!notionReady()) return res.status(200).json({ ran: false, reason: "notion not configured" });
    try {
        await settle(await getPool(), [], { notion: true });
        res.status(200).json({ ran: true });
    } catch (err) {
        logError("cron/notion", err);
        res.status(500).json({ error: "internal" });
    }
}
