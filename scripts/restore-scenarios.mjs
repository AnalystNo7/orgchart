// Run from the repo root with node --env-file=.env scripts/restore-scenarios.mjs [--copy]
import { spawnSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const target = "dev_mvp5_restore";
const url = new URL(process.env.DATABASE_URL);
if (url.protocol !== "postgresql:" && url.protocol !== "postgres:" ||
    !["localhost", "127.0.0.1"].includes(url.hostname) ||
    url.pathname !== "/orgchart" || url.username !== "orgchart" ||
    url.searchParams.get("schema") !== "dev_mvp5" ||
    url.searchParams.has("host") || process.env.PGHOSTADDR) {
  throw new Error("Expected local orgchart database, orgchart role and schema=dev_mvp5.");
}
const args = process.argv.slice(2);
if (args.length > 1 || (args.length && args[0] !== "--copy")) throw new Error("Use --copy or no arguments.");
const bin = process.platform === "win32" ? "C:\\Program Files\\PostgreSQL\\18\\bin" : "";
const connection = ["-h", url.hostname, "-p", url.port || "5432", "-U", "postgres", "-d", "orgchart"];
function run(name, args, stdout = "inherit", env = process.env) {
  const cmd = name === "node" ? process.execPath : bin ? join(bin, name + ".exe") : name;
  const result = spawnSync(cmd, args, { stdio: ["inherit", stdout, "inherit"], env });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(name + " failed. No automatic switch.");
}
const dir = join(homedir(), "OrgchartBackups");
mkdirSync(dir, { recursive: true, mode: 0o700 });
const archive = join(dir, "orgchart-" + new Date().toISOString().slice(0,10) + "-" + randomUUID() + ".backup");
const fd = openSync(archive, "wx", 0o600);
try {
  run("pg_dump", [...connection, "-Fc"], fd);
} finally {
  closeSync(fd);
}
if (!statSync(archive).size) throw new Error("Empty archive.");
// Decompress all entries to a discard stream. Never execute SQL from the archive.
run("pg_restore", ["--exit-on-error", "--file=-", archive], "ignore");
console.log("BACKUP OK (archive read):", archive, statSync(archive).size, "bytes");
if (args[0] === "--copy") {
  const psql = [...connection, "-X", "-v", "ON_ERROR_STOP=1", "-P", "pager=off"];
  run("psql", [...psql, "-c", "CREATE SCHEMA dev_mvp5_restore AUTHORIZATION orgchart"]);
  url.searchParams.set("schema", target);
  run("node", ["node_modules/prisma/build/index.js", "migrate", "deploy"],
    "inherit", { ...process.env, DATABASE_URL: url.href });
  run("psql", [...psql, "-f", "scripts/restore-scenarios.sql"]);
  console.log("COPY OK. Review counts before changing .env. The app still uses dev_mvp5.");
}
