import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

let db = null;

export function initDb(stateDir) {
  if (db) return db;
  const dir = stateDir || process.env.PRODUCT_STATE_DIR || ".";
  let file = ":memory:";
  if (dir !== ":memory:") { fs.mkdirSync(dir, { recursive: true }); file = path.join(dir, "practice.db"); }
  db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout = 5000");
  if (file !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  db.exec(`
    CREATE TABLE IF NOT EXISTS decisions (request_id TEXT PRIMARY KEY, business_id TEXT, result_json TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS business_decisions (business_id TEXT PRIMARY KEY, result_json TEXT NOT NULL, created_at TEXT NOT NULL);
  `);
  return db;
}
export function closeDb() { try { db?.close(); } catch { /* closed */ } db = null; }
const get = () => db ?? initDb();
export function storedByRequest(id) {
  const row = get().prepare("SELECT result_json FROM decisions WHERE request_id = ?").get(id);
  return row ? JSON.parse(row.result_json) : undefined;
}
export function storedByBusiness(id) {
  if (!id) return undefined;
  const row = get().prepare("SELECT result_json FROM business_decisions WHERE business_id = ?").get(id);
  return row ? JSON.parse(row.result_json) : undefined;
}
export function storeDecision(requestId, businessId, result, { business = true } = {}) {
  const now = new Date().toISOString();
  get().prepare("INSERT OR IGNORE INTO decisions (request_id, business_id, result_json, created_at) VALUES (?, ?, ?, ?)").run(String(requestId), businessId ?? null, JSON.stringify(result), now);
  if (business && businessId) get().prepare("INSERT OR IGNORE INTO business_decisions (business_id, result_json, created_at) VALUES (?, ?, ?)").run(businessId, JSON.stringify(result), now);
}
