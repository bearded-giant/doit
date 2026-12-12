import assert from "node:assert/strict";
import { createCtx } from "./ctx.js";
import { memStore } from "./store.js";
import { runTool } from "./tools.js";

const doc = todos => ({ todos, _metadata: {} });
const item = (id, text, extra = {}) => ({ id, text, done: false, in_progress: false, order_index: 1, ...extra });
const ctxFor = store => createCtx({ store, ts: 1794250800000, tz: "UTC", opId: "op-1", activeList: "daily" });
const FOOTER = "\n\n\n----------\nlast modified: 2026-12-12: 10:00";

const store = memStore({
    daily: doc([
        item("d1", "call the dentist", { description: `ask about tuesday${FOOTER}` }),
        item("d2", "buy milk", { done: true }),
        item("d3", "renew passport"),
    ]),
    errands: doc([item("e1", "pick up dry cleaning"), item("e2", "dentist copay receipt")]),
});
const search = async args => (await runTool(ctxFor(store), "search_todos", args)).content[0].text;

{
    const out = await search({ query: "dentist" });
    assert.match(out, /Found 2 match/);
    assert.ok(out.indexOf("call the dentist") > 0 && out.indexOf("dentist copay") > 0);
}
{
    const out = await search({ query: "errands dentist" });
    assert.match(out, /Found 1 match/, "a list-name word narrows to that list");
    assert.match(out, /dentist copay receipt.*\[list:errands\]/);
}
assert.match(await search({ query: "drycln" }), /pick up dry cleaning/, "abbreviation");
assert.match(await search({ query: "tuesday" }), /call the dentist/, "notes are searched");
assert.match(await search({ query: "modified" }), /No matches/, "the stamp footer is not searched");
assert.match(await search({ query: "milk" }), /No matches/, "done items need include_done");
assert.match(await search({ query: "milk", include_done: true }), /buy milk/);
{
    const out = await search({ query: "e", limit: 1 });
    assert.match(out, /\(\d+ more; narrow the query or raise limit\)/);
}
{
    const out = await search({ query: "pass" });
    const first = out.split("\n").find(l => l.startsWith("[ ]"));
    assert.match(first, /renew passport/, "word-prefix title hit ranks first");
}
