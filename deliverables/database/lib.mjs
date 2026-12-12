// Shared helpers for the database scripts: .env loading, connection strings, a small RFC-4180 CSV parser.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DELIVERABLES = path.resolve(HERE, "..");
export const RAW = path.join(DELIVERABLES, "03_backend", "data", "raw");

export function loadEnv() {
  const f = path.join(DELIVERABLES, ".env");
  if (fs.existsSync(f)) {
    for (const line of fs.readFileSync(f, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !(m[1] in process.env)) process.env[m[1]] = m[2];
    }
  }
  for (const k of ["POSTGRES_PASSWORD", "APP_DB_PASSWORD"]) {
    if (!process.env[k]) throw new Error(`${k} is not set — copy deliverables/.env.example to deliverables/.env and fill it in`);
  }
  return {
    host: process.env.DB_HOST || "localhost",
    port: Number(process.env.DB_PORT || 5433),
    database: "satim",
    ownerPassword: process.env.POSTGRES_PASSWORD,
    appPassword: process.env.APP_DB_PASSWORD,
  };
}

export function ownerConfig(env) {
  return { host: env.host, port: env.port, database: env.database, user: "satim_owner", password: env.ownerPassword };
}
export function appConfig(env) {
  return { host: env.host, port: env.port, database: env.database, user: "satim_app", password: env.appPassword };
}

export function readCsv(name) {
  const text = fs.readFileSync(path.join(RAW, `${name}.csv`), "utf8").replace(/^﻿/, "");
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  const [header, ...data] = rows;
  return data.map((r) => Object.fromEntries(header.map((h, j) => [h, r[j] === "" || r[j] === undefined ? null : r[j]])));
}
