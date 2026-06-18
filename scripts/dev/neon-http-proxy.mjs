// Local Neon serverless HTTP proxy for offline development.
//
// The @neondatabase/serverless driver (used by database/drizzle.ts) does not
// talk to Postgres directly. It POSTs SQL to an HTTPS endpoint derived from the
// DATABASE_URL host: `https://api.<host>/sql`. With DATABASE_URL pointing at
// `db.localtest.me`, that endpoint becomes `https://api.localtest.me/sql`,
// which (via /etc/hosts) resolves to this proxy on 127.0.0.1:443.
//
// This proxy speaks the Neon HTTP wire protocol and forwards queries to a real
// local Postgres over TCP using node-postgres (pg). Run the Next.js dev server
// with NODE_TLS_REJECT_UNAUTHORIZED=0 so its fetch() accepts the self-signed
// TLS certificate.
//
// No application code is modified; this is dev infrastructure only.

import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

// pg lives in the isolated dev-tools dir (see AGENTS.md); load it via
// createRequire so NODE_PATH is honoured even from this ESM module.
const require = createRequire(import.meta.url);
const pg = require("pg");

const { Pool } = pg;

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.NEON_PROXY_PORT || 443);
const PG_CONN =
  process.env.NEON_PROXY_PG_URL ||
  "postgres://app:app@127.0.0.1:5432/main";

// Return every value as raw text; the Neon driver re-parses client-side
// (it always sends Neon-Raw-Text-Output: true / Neon-Array-Mode: true).
const rawParsers = { getTypeParser: () => (v) => v };

const CERT_DIR = path.join(__dirname, "certs");
const KEY_PATH = path.join(CERT_DIR, "key.pem");
const CERT_PATH = path.join(CERT_DIR, "cert.pem");

// Certs are gitignored (*.pem); regenerate a self-signed pair if missing so the
// proxy is reproducible on a fresh checkout. The Next.js dev server must run
// with NODE_TLS_REJECT_UNAUTHORIZED=0 to accept this certificate.
function ensureCerts() {
  if (fs.existsSync(KEY_PATH) && fs.existsSync(CERT_PATH)) return;
  fs.mkdirSync(CERT_DIR, { recursive: true });
  execFileSync(
    "openssl",
    [
      "req", "-x509", "-newkey", "rsa:2048",
      "-keyout", KEY_PATH, "-out", CERT_PATH,
      "-days", "3650", "-nodes",
      "-subj", "/CN=api.localtest.me",
      "-addext",
      "subjectAltName=DNS:api.localtest.me,DNS:localhost,DNS:db.localtest.me,IP:127.0.0.1",
    ],
    { stdio: "ignore" },
  );
  console.log("[neon-http-proxy] generated self-signed certificate");
}

ensureCerts();

const pool = new Pool({ connectionString: PG_CONN, max: 10 });

function toNeonResult(result) {
  return {
    command: result.command,
    rowCount: result.rowCount,
    rows: result.rows,
    fields: (result.fields || []).map((f) => ({
      name: f.name,
      dataTypeID: f.dataTypeID,
      tableID: f.tableID,
      columnID: f.columnID,
      dataTypeSize: f.dataTypeSize,
      dataTypeModifier: f.dataTypeModifier,
      format: f.format,
    })),
    rowAsArray: true,
  };
}

async function runQuery(client, q) {
  return client.query({
    text: q.query,
    values: q.params || [],
    rowMode: "array",
    types: rawParsers,
  });
}

function pgErrorResponse(res, err) {
  // Neon driver expects HTTP 400 with a JSON body of the pg error fields.
  const body = {
    message: err.message,
    code: err.code,
    detail: err.detail,
    hint: err.hint,
    position: err.position,
    severity: err.severity,
    where: err.where,
    schema: err.schema,
    table: err.table,
    column: err.column,
    dataType: err.dataType,
    constraint: err.constraint,
  };
  res.writeHead(400, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

const server = https.createServer(
  {
    key: fs.readFileSync(KEY_PATH),
    cert: fs.readFileSync(CERT_PATH),
  },
  (req, res) => {
    if (req.method !== "POST") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", async () => {
      let payload;
      try {
        payload = JSON.parse(raw || "{}");
      } catch {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ message: "Invalid JSON body" }));
        return;
      }

      const client = await pool.connect();
      try {
        if (Array.isArray(payload.queries)) {
          // Batch / transaction request.
          await client.query("BEGIN");
          const results = [];
          for (const q of payload.queries) {
            const r = await runQuery(client, q);
            results.push(toNeonResult(r));
          }
          await client.query("COMMIT");
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ results }));
        } else {
          const r = await runQuery(client, payload);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(toNeonResult(r)));
        }
      } catch (err) {
        try {
          if (Array.isArray(payload.queries)) await client.query("ROLLBACK");
        } catch {}
        pgErrorResponse(res, err);
      } finally {
        client.release();
      }
    });
  },
);

server.listen(PORT, () => {
  console.log(
    `[neon-http-proxy] listening on https://0.0.0.0:${PORT} -> ${PG_CONN.replace(/:[^:@/]+@/, ":****@")}`,
  );
});
