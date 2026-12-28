#!/usr/bin/env node
// InvoiceXML GitHub Action. Zero dependencies. Node 20+.
// Posts matching XML files to the live InvoiceXML validator and writes
// GitHub annotations plus a Markdown step summary.

import fs from "node:fs";
import path from "node:path";

const DEFAULT_ENDPOINT = "https://invoice.harmonycompliance.co.uk/api/validate";
const PROOF_PAGE = "https://harmonycompliance.co.uk/verify";
const SKIP_DIRS = new Set([".git", "node_modules", ".hg", ".svn"]);

function input(name, fallback = "") {
  const key = "INPUT_" + name.replace(/ /g, "_").toUpperCase();
  const value = process.env[key];
  if (value === undefined || value === null || String(value).trim() === "") return fallback;
  return String(value).trim();
}

function escapeData(value) {
  return String(value).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
}

function escapeProp(value) {
  return escapeData(value).replace(/:/g, "%3A").replace(/,/g, "%2C");
}

function annotate(level, file, message) {
  const props = file ? " file=" + escapeProp(file) : "";
  process.stdout.write("::" + level + props + "::" + escapeData(message) + "\n");
}

function globToRegExp(glob) {
  let re = "^";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          re += "(?:.*/)?";
        } else {
          re += ".*";
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else if ("+.^$(){}|[]\\".includes(c)) {
      re += "\\" + c;
    } else {
      re += c;
    }
  }
  re += "$";
  return new RegExp(re);
}

function walk(dir, root, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(path.join(dir, entry.name), root, out);
    } else if (entry.isFile()) {
      out.push(path.relative(root, path.join(dir, entry.name)).split(path.sep).join("/"));
    }
  }
}

export function findFiles(root, patterns) {
  const all = [];
  walk(root, root, all);
  const regexes = patterns.map(globToRegExp);
  return all.filter((rel) => regexes.some((re) => re.test(rel))).sort();
}

function receiptLink(report) {
  const candidates = [
    report?.receipt_url,
    report?.verify_url,
    report?.audit_receipt_url,
    report?.receipt?.url,
    report?.receipt?.verify_url,
    report?.audit_receipt?.url,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && /^https:\/\//.test(c)) return c;
  }
  const token = report?.receipt?.token || report?.receipt_token || report?.audit_receipt?.token;
  if (typeof token === "string" && token.trim()) {
    return "https://harmonycompliance.co.uk/verify/" + encodeURIComponent(token.trim());
  }
  return "";
}

async function validateFile(endpoint, filePath, apiKey) {
  const xml = fs.readFileSync(filePath, "utf8");
  const headers = { "content-type": "application/xml", accept: "application/json" };
  if (apiKey) {
    headers["x-harmony-key"] = apiKey;
    headers["x-api-key"] = apiKey;
    headers.authorization = "Bearer " + apiKey;
  }
  const res = await fetch(endpoint, { method: "POST", headers, body: xml });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: res.status, body, text };
}

function summaryMarkdown(rows, endpoint) {
  const lines = [];
  lines.push("## InvoiceXML check");
  lines.push("");
  lines.push("Checked against the live validator at " + endpoint + ".");
  lines.push("");
  lines.push("| File | Result | Errors | Warnings | Audit receipt |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const row of rows) {
    const receipt = row.receipt
      ? "[Open receipt](" + row.receipt + ")"
      : "No signed receipt returned by this check. [Check a proof link](" + PROOF_PAGE + ")";
    lines.push("| " + row.file + " | " + row.result + " | " + row.errors + " | " + row.warnings + " | " + receipt + " |");
  }
  lines.push("");
  lines.push("Quantum-resistant hybrid audit receipts (Ed25519 + NIST ML-DSA-65) are linked here only when the validator returns one. The free preview response does not include a signed receipt.");
  lines.push("");
  lines.push("This check is not legal or tax advice.");
  lines.push("");
  return lines.join("\n");
}

async function main() {
  const root = process.env.GITHUB_WORKSPACE || process.cwd();
  const patterns = input("files", "**/*.xml").split(",").map((s) => s.trim()).filter(Boolean);
  const apiKey = input("api-key", "");
  const failOnError = !["false", "0", "no"].includes(input("fail-on-error", "true").toLowerCase());
  const endpoint = input("endpoint", DEFAULT_ENDPOINT);

  const files = findFiles(root, patterns);
  const rows = [];
  let failed = 0;

  if (files.length === 0) {
    annotate("notice", "", "InvoiceXML found no XML files matching: " + patterns.join(", "));
  }

  for (const rel of files) {
    const abs = path.join(root, rel);
    let outcome;
    try {
      outcome = await validateFile(endpoint, abs, apiKey);
    } catch (err) {
      failed++;
      const message = "Could not reach InvoiceXML: " + (err && err.message ? err.message : String(err));
      annotate("error", rel, message);
      rows.push({ file: rel, result: "ERROR", errors: "-", warnings: "-", receipt: "" });
      continue;
    }
    if (outcome.status !== 200 || !outcome.body) {
      failed++;
      const detail = outcome.body?.error || outcome.text.slice(0, 180) || "empty response";
      annotate("error", rel, "InvoiceXML returned HTTP " + outcome.status + ": " + detail);
      rows.push({ file: rel, result: "HTTP " + outcome.status, errors: "-", warnings: "-", receipt: "" });
      continue;
    }
    const report = outcome.body;
    const passed = report.passed === true || report.verdict === "PASS";
    const errors = report.summary?.errors ?? (Array.isArray(report.findings) ? report.findings.filter((f) => f.severity === "ERROR").length : 0);
    const warnings = report.summary?.warnings ?? 0;
    const receipt = receiptLink(report);
    if (passed) {
      annotate("notice", rel, "InvoiceXML PASS" + (report.invoice_id ? " for " + report.invoice_id : "") + ".");
      rows.push({ file: rel, result: "PASS", errors, warnings, receipt });
    } else {
      failed++;
      const findings = Array.isArray(report.findings) ? report.findings : [];
      if (findings.length === 0) {
        annotate("error", rel, "InvoiceXML FAIL.");
      }
      for (const finding of findings) {
        const level = finding.severity === "WARNING" ? "warning" : "error";
        const rule = finding.rule_id ? finding.rule_id + ": " : "";
        annotate(level, rel, rule + (finding.message || "InvoiceXML finding"));
      }
      rows.push({ file: rel, result: "FAIL", errors, warnings, receipt });
    }
  }

  const md = summaryMarkdown(rows, endpoint);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  } else {
    process.stdout.write(md);
  }

  if (failed > 0 && failOnError) process.exitCode = 1;
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isDirect) {
  main().catch((err) => {
    annotate("error", "", err && err.stack ? err.stack : String(err));
    process.exitCode = 1;
  });
}
