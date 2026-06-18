// Local Upstash Redis REST shim for offline development.
//
// @upstash/redis (used by database/redis.ts and lib/ratelimit.ts) talks to a
// REST endpoint over HTTP. This shim implements that REST protocol and forwards
// commands to a real local Redis over TCP via ioredis.
//
// Supported endpoints:
//   POST /            -> single command:  ["SET","k","v"]            -> {result|error}
//   POST /pipeline    -> array of commands: [["GET","a"],["GET","b"]] -> [{result|error}, ...]
//   POST /multi-exec  -> same body, executed inside MULTI/EXEC        -> [{result|error}, ...]
//
// Responses honour the `Upstash-Encoding: base64` header (the client default):
// strings/buffers are base64-encoded, numbers and null are passed through.
//
// No application code is modified; this is dev infrastructure only.

import http from "node:http";
import { createRequire } from "node:module";

// ioredis lives in the isolated dev-tools dir (see AGENTS.md); load it via
// createRequire so NODE_PATH is honoured even from this ESM module.
const require = createRequire(import.meta.url);
const Redis = require("ioredis");

const PORT = Number(process.env.UPSTASH_SHIM_PORT || 8079);
const REDIS_URL = process.env.UPSTASH_SHIM_REDIS_URL || "redis://127.0.0.1:6379";

const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: null });

function encodeValue(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (Buffer.isBuffer(v)) return v.toString("base64");
  if (typeof v === "string") return Buffer.from(v, "utf8").toString("base64");
  if (Array.isArray(v)) return v.map(encodeValue);
  return v;
}

function maybeEncode(v, base64) {
  return base64 ? encodeValue(v) : v;
}

async function runSingle(cmd) {
  const [name, ...args] = cmd;
  return redis.call(name, ...args);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => resolve(raw));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const base64 =
    (req.headers["upstash-encoding"] || "").toLowerCase() === "base64";
  const url = req.url || "/";

  if (req.method !== "POST") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ result: "PONG" }));
    return;
  }

  let body;
  try {
    body = JSON.parse((await readBody(req)) || "[]");
  } catch {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Invalid JSON body" }));
    return;
  }

  try {
    if (url.startsWith("/pipeline") || url.startsWith("/multi-exec")) {
      const isMulti = url.startsWith("/multi-exec");
      const chain = isMulti ? redis.multi(body) : redis.pipeline(body);
      const execResult = await chain.exec();
      const out = execResult.map(([err, result]) =>
        err
          ? { error: err.message }
          : { result: maybeEncode(result, base64) },
      );
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(out));
    } else {
      const result = await runSingle(body);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ result: maybeEncode(result, base64) }));
    }
  } catch (err) {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: err.message }));
  }
});

server.listen(PORT, () => {
  console.log(
    `[upstash-redis-shim] listening on http://127.0.0.1:${PORT} -> ${REDIS_URL}`,
  );
});
