#!/usr/bin/env node

// registers /doit, /do, and Save to doit: DISCORD_APP_ID and DISCORD_BOT_TOKEN in the environment

import { discordApi, env } from "../lib/discord.js";

const sub = (name, description, options = []) => ({ type: 1, name, description, options });
const text = (name, description, required = true, extra = {}) => ({ type: 3, name, description, required, ...extra });
const item = () => text("item", "Pick from the suggestions, or type words, #rank, or an id", true, { autocomplete: true });
const list = (name, description, required = true) => text(name, description, required, { autocomplete: true });
const EVERYWHERE = { integration_types: [0, 1], contexts: [0, 1, 2] };

export const commands = [
    {
        type: 1,
        name: "doit",
        description: "doit lists and items",
        ...EVERYWHERE,
        options: [
            sub("ls", "Pending items on the current list, or another", [list("list", "List to show", false)]),
            sub("lists", "Every list"),
            sub("use", "Make a list current", [list("list", "List to make current")]),
            sub("find", "Search every list", [text("query", "Words to find")]),
            sub("add", "Add an item", [
                text("text", "Title; ! !! !!! @list due:YYYY-MM-DD work inline", true, { max_length: 200 }),
                text("priority", "Priority", false, { choices: ["important", "urgent", "critical"].map(p => ({ name: p, value: p })) }),
                list("list", "List to add to", false),
                text("due", "Due date, YYYY-MM-DD", false, { min_length: 10, max_length: 10 }),
            ]),
            sub("done", "Complete an item", [item()]),
            sub("start", "Start an item", [item()]),
            sub("reopen", "Reopen a completed item", [item()]),
            sub("rm", "Delete an item (asks first)", [item()]),
            sub("mv", "Move an item to another list", [item(), list("list", "List to move it to")]),
            sub("note", "Append a note to an item", [item(), text("text", "Note text")]),
            {
                type: 2,
                name: "list",
                description: "Make, rename, or delete lists",
                options: [
                    sub("add", "Make a list", [text("name", "New list name")]),
                    sub("rename", "Rename a list", [list("old", "List to rename"), text("new", "New name")]),
                    sub("rm", "Delete a list (asks first)", [list("name", "List to delete")]),
                ],
            },
            sub("help", "Every command"),
        ],
    },
    { type: 1, name: "do", description: "doit in one line: add text, done words, ls list, mv item @list", ...EVERYWHERE, options: [text("line", "Same verbs as /doit; a line with no verb is added", true, { max_length: 1000 })] },
    { type: 3, name: "Save to doit", ...EVERYWHERE },
];

if (process.argv[1] && new URL(`file://${process.argv[1]}`).href === import.meta.url) {
    const { appId, token } = env();
    if (!appId || !token) {
        console.error("DISCORD_APP_ID and DISCORD_BOT_TOKEN must be set");
        process.exit(1);
    }
    const r = await discordApi("PUT", `/applications/${appId}/commands`, commands);
    if (!r.ok) {
        console.error(`registration failed: ${r.status} ${JSON.stringify(r.json)}`);
        process.exit(1);
    }
    console.log(r.json.map(c => c.name).join("\n"));
}
