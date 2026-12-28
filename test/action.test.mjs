import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const action = path.join(here, "..", "src", "index.mjs");
const fixtures = path.join(here, "fixtures");

function runAction(workspace, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [action], {
      cwd: workspace,
      env: { ...process.env, GITHUB_WORKSPACE: workspace, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("action timed out"));
    }, 45000);
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

function workspaceWith(names) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "invoicexml-action-"));
  fs.mkdirSync(path.join(dir, "invoices"));
  for (const name of names) {
    fs.copyFileSync(path.join(fixtures, name), path.join(dir, "invoices", name));
  }
  return dir;
}

test("live route /api/v1/validate is 404 and /api/validate accepts a valid invoice", async () => {
  const xml = fs.readFileSync(path.join(fixtures, "valid-invoice.xml"));
  const missing = await fetch("https://invoice.harmonycompliance.co.uk/api/v1/validate", {
    method: "POST",
    headers: { "content-type": "application/xml" },
    body: xml,
  });
  assert.equal(missing.status, 404);

  const live = await fetch("https://invoice.harmonycompliance.co.uk/api/validate", {
    method: "POST",
    headers: { "content-type": "application/xml" },
    body: xml,
  });
  assert.equal(live.status, 200);
  const body = await live.json();
  assert.equal(body.passed, true);
  assert.equal(body.verdict, "PASS");
});

test("valid invoice passes and writes a step summary", async () => {
  const dir = workspaceWith(["valid-invoice.xml"]);
  const summary = path.join(dir, "summary.md");
  const result = await runAction(dir, {
    INPUT_FILES: "invoices/**/*.xml",
    GITHUB_STEP_SUMMARY: summary,
    "INPUT_FAIL-ON-ERROR": "true",
  });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /::notice file=invoices\/valid-invoice\.xml::InvoiceXML PASS/);
  const md = fs.readFileSync(summary, "utf8");
  assert.match(md, /\| invoices\/valid-invoice\.xml \| PASS \|/);
  assert.match(md, /harmonycompliance\.co\.uk\/verify/);
});

test("broken invoice fails the job and emits error annotations", async () => {
  const dir = workspaceWith(["broken-invoice.xml"]);
  const summary = path.join(dir, "summary.md");
  const result = await runAction(dir, {
    INPUT_FILES: "invoices/*.xml",
    GITHUB_STEP_SUMMARY: summary,
    "INPUT_FAIL-ON-ERROR": "true",
  });
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.match(result.stdout, /::error file=invoices\/broken-invoice\.xml::/);
  assert.match(result.stdout, /PEPPOL-EN16931-R003/);
  const md = fs.readFileSync(summary, "utf8");
  assert.match(md, /\| invoices\/broken-invoice\.xml \| FAIL \|/);
});

test("fail-on-error false reports the broken invoice without failing the job", async () => {
  const dir = workspaceWith(["valid-invoice.xml", "broken-invoice.xml"]);
  const result = await runAction(dir, {
    INPUT_FILES: "**/*.xml",
    "INPUT_FAIL-ON-ERROR": "false",
  });
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /InvoiceXML PASS/);
  assert.match(result.stdout, /::error file=invoices\/broken-invoice\.xml::/);
});
