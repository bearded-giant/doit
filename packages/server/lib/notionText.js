// A doit description is plain text and a Notion page body is Notion-flavored markdown. toNotion and fromNotion
// round-trip every line; only blank lines between blocks can differ, so bodies are compared with bodyKey, never as strings.
const LIST = /^(\s*)(- \[[ x]\] |[-*] |(\d+)\. )(?=\S)/;
const FENCE = /^(`{3,})([^`]*)$/;
const INLINE = /`[^`\n]+`|\*\*[^\s*](?:[^*\n]*[^\s*])?\*\*|\[[^\][\n]+\]\(https?:\/\/[^\s()<>]+\)|https?:\/\/[^\s<>()[\]{}`"'|\\^*$]+/g;
const SPECIAL = /[\\`*_~$[\]<>{}|^:]/g;

const escape = s => s.replace(/&(?=#?\w+;)/g, "&amp;").replace(SPECIAL, "\\$&");

function inline(s) {
    let out = "";
    let last = 0;
    for (const m of s.matchAll(INLINE)) {
        let tok = m[0];
        out += escape(s.slice(last, m.index));
        if (tok.startsWith("http")) {
            tok = tok.replace(/[.,;:!?]+$/, "");
            out += `<${tok}>`;
        } else if (tok.startsWith("**")) out += `<b>${escape(tok.slice(2, -2))}</b>`;
        else if (tok.startsWith("[")) {
            const cut = tok.lastIndexOf("](");
            out += `[${escape(tok.slice(1, cut))}${tok.slice(cut)}`;
        } else out += tok;
        last = m.index + tok.length;
    }
    return out + escape(s.slice(last));
}

const plain = s => inline(s).replace(/^(#{1,6} |[>+-](?=\s|$)|-(?=--))/, "\\$1").replace(/^(\d+)([.)])(?=\s|$)/, "$1\\$2");
const indentOf = s => /^\s*/.exec(s)[0].replace(/\t/g, "    ");

export function toNotion(text) {
    const lines = tidy(text).split("\n");
    const out = [];
    let stack = [];
    let gap = 0;
    const block = s => {
        if (out.length && out.at(-1) !== "") out.push("");
        out.push(s);
    };
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!line.trim()) {
            if (gap++ && out.length) block("<p />");
            continue;
        }
        const fence = FENCE.exec(line);
        const close = fence ? lines.findIndex((l, j) => j > i && l === fence[1]) : -1;
        if (close > 0) {
            block([`${fence[1]}${fence[2] || "txt"}`, ...lines.slice(i + 1, close), fence[1]].join("\n"));
            stack = [];
            gap = 1;
            i = close;
            continue;
        }
        const item = LIST.exec(line);
        const indent = indentOf(line).length;
        while (stack.length && indent < stack.at(-1).indent) stack.pop();
        const top = stack.at(-1);
        const n = item?.[3] === undefined ? null : Number(item[3]);
        // Notion numbers a list itself, so a number out of step stays text
        const follows = top && top.indent === indent && !gap;
        const nests = top && indent > top.indent;
        if (item && item[2] !== "* " && (n === null || !follows || top.n === null || n === top.n + 1) && (indent === 0 || follows || nests)) {
            const entry = { indent, n, pad: follows ? top.pad : nests ? top.pad + (top.n === null ? 2 : String(top.n).length + 2) : 0 };
            if (follows) stack.pop();
            else if (!nests) stack = [];
            const md = `${" ".repeat(entry.pad)}${item[2]}${plain(line.slice(item[0].length))}`;
            if (follows || nests) out.push(md);
            else block(md);
            stack.push(entry);
        } else {
            const body = `${"\u00a0".repeat(indent)}${plain(line.trimStart())}`;
            if (gap || !out.length || (top && !nests)) {
                block(body);
                stack = [];
            } else out.push(`${top ? " ".repeat(top.pad + (top.n === null ? 2 : String(top.n).length + 2)) : ""}${body}`);
        }
        gap = 0;
    }
    return out.join("\n");
}

const ENTITIES = { "&lt;": "<", "&gt;": ">", "&amp;": "&", "&quot;": '"', "&#39;": "'", "&nbsp;": " " };
const entities = s => s.replace(/&(?:lt|gt|amp|quot|#39|nbsp);/g, m => ENTITIES[m]).replace(/\u00a0/g, " ");

const slackUrl = (m, host, channel, ts, thread) => `https://${host}/archives/${channel}/p${ts.replace(".", "")}${thread === ts ? "" : `?thread_ts=${thread}&cid=${channel}`}`;
const unslack = s => s.replace(/slackMessage:\/\/([\w.-]+)\/(\w+)\/([\d.]+)\/([\d.]+)/g, slackUrl);

// Notion links bare names and addresses by itself (plan.md, me@example.com); those read back as the words
function linkText(words, url) {
    const bare = u => {
        let out = u;
        try {
            out = decodeURI(u).replace(/%5B/gi, "[").replace(/%5D/gi, "]");
        } catch {
            // a stray % stays as it is
        }
        return out.replace(/^(?:https?:\/\/|mailto:)/, "").replace(/\/$/, "");
    };
    if (bare(words) !== bare(url)) return `[${words}](${url})`;
    return /^https?:/.test(words) ? url : words;
}

// inline styles doit has no text for are dropped, their words stay
function lineOf(s) {
    const kept = [];
    const keep = v => `\u0001${kept.push(v) - 1};`;
    const restore = v => entities(v).replace(/\u0001(\d+);/g, (m, i) => kept[i]);
    const out = s
        .replace(/(?<!\\)<code>(.*?)<\/code>/g, (m, c) => keep(`\`${entities(c)}\``))
        .replace(/\\([^A-Za-z0-9\s])/g, (m, c) => keep(c))
        .replace(/<mention url="([^"]*)"[^>]*?(?:\/>|>(.*?)<\/mention>)/g, (m, url, label) => label || url)
        .replace(/<date start="([^"]*)"[^>]*\/>/g, "$1")
        .replace(/<\/?(?:i|s|u|span)\b[^>]*>/g, "")
        .replace(/<\/?b>/g, "**")
        .replace(/(?<!!)\[([^\][]*)\]\(([^\s)]+)\)/g, (m, label, url) => keep(linkText(unslack(restore(label)), unslack(restore(url)))));
    return restore(out);
}

// blocks a plain-text description cannot hold; a page with one keeps its body when doit's text changes
const RICH = /^\s*(?:<(?!\/?(?:p|b|i|s|u|code|span|mention|date|br)\b)[a-z][\w-]*\b|!\[|\|)/m;

export function fromNotion(markdown) {
    const out = [];
    let fence = null;
    let outside = "";
    for (const raw of String(markdown || "").split("\n")) {
        const mark = /^\s*(`{3,})(.*)$/.exec(raw);
        if (fence) {
            out.push(raw);
            if (mark && mark[1].length >= fence.length && !mark[2]) fence = null;
            continue;
        }
        if (mark) {
            fence = mark[1];
            out.push(raw.replace(/^(\s*`{3,})txt$/, "$1"));
            continue;
        }
        outside += `${raw}\n`;
        if (/^\s*<\/?p\b[^>]*>\s*$/.test(raw)) out.push("");
        else out.push(...raw.replace(/(\S*)\?[^\s)"]*X-Amz-[^\s)"]*/g, "$1").split(/<br ?\/?>/).map(lineOf));
    }
    return { text: tidy(out.join("\n")), rich: RICH.test(outside) };
}

export const tidy = text => String(text || "").replace(/\r\n?/g, "\n").split("\n").map(l => l.trimEnd()).join("\n").replace(/^\n+|\n+$/g, "");

const keyed = text => tidy(text).split("\n").map((raw, at) => ({ at, key: raw.trim().replace(/\s+/g, " ").replace(/^(`{3,})[^`]*$/, "$1").replace(/%5B/gi, "[").replace(/%5D/gi, "]") })).filter(l => l.key);
export const bodyKey = text => keyed(text).map(l => l.key).join("\n");

function hunk(a, b) {
    let head = 0;
    while (head < a.length && head < b.length && a[head].key === b[head].key) head++;
    let tail = 0;
    while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail].key === b[b.length - 1 - tail].key) tail++;
    return { head, end: a.length - tail, to: b.length - tail };
}

// Puts what changed between base and theirs into ours, leaving ours' other lines as written. Both sides changing the
// same lines keeps both, ours first.
export function mergeBody(ours, base, theirs) {
    const b = keyed(base);
    const o = keyed(ours);
    const t = keyed(theirs);
    const h = hunk(b, t);
    const mine = hunk(b, o);
    const same = bodyKey(ours) === bodyKey(base);
    let from = h.head;
    let to = h.end;
    if (!same && h.end > mine.head) {
        const shift = o.length - b.length;
        if (mine.end <= h.head) {
            from += shift;
            to += shift;
        } else from = to = mine.to;
    }
    const oursLines = tidy(ours).split("\n");
    const theirLines = tidy(theirs).split("\n");
    const added = h.to > h.head ? theirLines.slice(h.head ? t[h.head - 1].at + 1 : 0, t[h.to - 1].at + 1) : [];
    let start = from ? o[from - 1].at + 1 : 0;
    const stop = to > from ? o[to - 1].at + 1 : start;
    if (to > from && added.length) {
        while (!added[0].trim()) added.shift();
        start = o[from].at;
    }
    return tidy([...oursLines.slice(0, start), ...added, ...oursLines.slice(stop)].join("\n"));
}
