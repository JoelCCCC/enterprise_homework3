import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import DOMPurify from "isomorphic-dompurify";

test("DOMPurify strips XSS payloads and dangerous attributes", () => {
  const dirty = `<p>Storefront <strong>description</strong></p><img src=x onerror=alert(1)><script>alert('xss')</script><a href="javascript:alert(2)">link</a>`;
  const clean = DOMPurify.sanitize(dirty, {
    ALLOWED_TAGS: ["b", "i", "em", "strong", "code", "p", "br", "ul", "ol", "li"],
    ALLOWED_ATTR: [],
  });
  assert.equal(clean.includes("<script"), false);
  assert.equal(clean.includes("onerror"), false);
  assert.equal(clean.includes("javascript:"), false);
  assert.equal(clean.includes("<strong>description</strong>"), true);
});

test("Client source contains zero localStorage/sessionStorage token storage or hardcoded credentials", () => {
  const srcDir = path.resolve(process.cwd(), "src");
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
    }
  };
  walk(srcDir);

  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    assert.equal(content.includes("localStorage"), false, `localStorage found in ${file}`);
    assert.equal(content.includes("sessionStorage"), false, `sessionStorage found in ${file}`);
    assert.equal(content.includes("Admin123!"), false, `Hardcoded credential found in ${file}`);
    assert.equal(content.includes("Customer123!"), false, `Hardcoded credential found in ${file}`);
    assert.equal(content.includes("NEXT_PUBLIC_"), false, `NEXT_PUBLIC_ env found in ${file}`);
  }
});

test("Every non-SafeHtml component avoids dangerouslySetInnerHTML", () => {
  const srcDir = path.resolve(process.cwd(), "src");
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name) && !full.endsWith("SafeHtml.tsx")) {
        const content = fs.readFileSync(full, "utf8");
        assert.equal(
          content.includes("dangerouslySetInnerHTML"),
          false,
          `Raw dangerouslySetInnerHTML found in ${full}`,
        );
      }
    }
  };
  walk(srcDir);
});

test("Production client bundles contain no secrets and SRI manifest has sha256 hashes", () => {
  const staticDir = path.resolve(process.cwd(), ".next/static");
  if (!fs.existsSync(staticDir)) return;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(js|css)$/.test(entry.name)) {
        const content = fs.readFileSync(full, "utf8");
        assert.equal(content.includes("CSRF_SECRET"), false, `CSRF_SECRET leaked in ${full}`);
        assert.equal(content.includes("INTERNAL_API_URL"), false, `INTERNAL_API_URL leaked in ${full}`);
        assert.equal(content.includes("Admin123!"), false, `Admin credential leaked in ${full}`);
      }
    }
  };
  walk(staticDir);

  const sriPath = path.resolve(process.cwd(), ".next/server/subresource-integrity-manifest.json");
  assert.equal(fs.existsSync(sriPath), true, "SRI manifest should exist");
  const sri = JSON.parse(fs.readFileSync(sriPath, "utf8"));
  const hashes = Object.values(sri);
  assert.ok(hashes.length > 0, "SRI manifest should contain asset hashes");
  assert.ok(
    hashes.every((h) => typeof h === "string" && h.startsWith("sha256-")),
    "All SRI hashes should use sha256",
  );
});
