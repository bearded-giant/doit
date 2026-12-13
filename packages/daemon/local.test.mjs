// procStart must read the same for a process whatever TZ the caller runs under
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const local = path.join(path.dirname(fileURLToPath(import.meta.url)), "local.js");
const startUnder = tz => execFileSync(process.execPath, ["--input-type=module", "-e",
    `import(${JSON.stringify(local)}).then(m => process.stdout.write(m.procStart(${process.pid})))`],
    { encoding: "utf-8", env: { ...process.env, TZ: tz } });

assert.equal(startUnder("America/New_York"), startUnder("UTC"));
assert.equal(startUnder("Asia/Tokyo"), startUnder("UTC"));

// a lock written in the writer's local time (pre-UTC daemons) still names a live holder
import fs from "node:fs";
import os from "node:os";
const { lockHolder, procStart } = await import(local);
const lockPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "doit-l-")), "doitd.lock");
fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, start: procStart(process.pid, null) }));
assert.equal(lockHolder(lockPath)?.pid, process.pid);
fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, start: "Thu Jan  1 00:00:00 1970" }));
assert.equal(lockHolder(lockPath), null);
