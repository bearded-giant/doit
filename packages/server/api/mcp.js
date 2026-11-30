import { randomUUID } from "crypto";
import { waitUntil } from "@vercel/functions";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createMcpServer } from "@doit/core/server.js";
import { authenticate } from "../lib/auth.js";
import { getPool } from "../lib/db.js";
import { settle } from "../lib/feed.js";
import { logError } from "../lib/http.js";
import { applyOps } from "../lib/runner.js";

// stateless: a fresh server and transport per request, so any function instance can answer any call
export async function POST(request) {
    try {
        const pool = await getPool();
        const client = await pool.connect();
        let machine;
        try {
            machine = await authenticate(client, request.headers.get("authorization"));
        } finally {
            client.release();
        }
        if (!machine) return Response.json({ error: "bad or revoked token" }, { status: 401 });
        const tz = process.env.DOIT_TZ || "UTC";
        const execute = async (tool, args) => {
            const [r] = await applyOps(pool, [{ op_id: randomUUID(), ts: Date.now(), tz, source: "mcp", tool, args }], { host: machine });
            if (r.status === "failed") throw new Error(r.error);
            if (r.change_seq) waitUntil(settle(pool));
            return { content: [{ type: "text", text: r.text }] };
        };
        const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        await createMcpServer({ execute }).connect(transport);
        return await transport.handleRequest(request);
    } catch (err) {
        logError("mcp", err);
        return Response.json({ error: "internal" }, { status: 500 });
    }
}
