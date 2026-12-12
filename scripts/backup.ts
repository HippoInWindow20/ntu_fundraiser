// Dumps the local docker databases into db/backup/ (committed for the course submission).
// The dump tools run inside the containers so their versions match the servers.
//
// Usage: npm run db:backup
// Restore (e.g. into Neon / Atlas):
//   pg_restore --no-owner --no-privileges --clean --if-exists -d "$DATABASE_URL" db/backup/ntufun.dump
//   mongorestore --uri "$MONGODB_URI" --gzip --archive=db/backup/mongo.archive.gz --drop
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync, statSync } from "node:fs";
import path from "node:path";

const out = path.resolve(import.meta.dirname, "../db/backup");
mkdirSync(out, { recursive: true });

function dump(file: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const target = path.join(out, file);
    const proc = spawn("docker", ["compose", "exec", "-T", ...args], { stdio: ["ignore", "pipe", "inherit"] });
    proc.stdout.pipe(createWriteStream(target));
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code !== 0) return reject(new Error(`${args[0]} exited with ${code}`));
      console.log(`${file}: ${(statSync(target).size / 1e6).toFixed(1)} MB`);
      resolve();
    });
  });
}

await dump("ntufun.dump", ["postgres", "pg_dump", "-U", "ntufun", "--format=custom", "--compress=9", "--no-owner", "ntufun"]);
await dump("mongo.archive.gz", ["mongo", "mongodump", "--quiet", "--db=ntufun", "--archive", "--gzip"]);
