import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-for-security-checks";
import { createRateLimiter, csrfOriginGuard, detectImageType, isAllowedOrigin, sanitizeSafeUrl, sanitizeServerErrors } from "../lib/security.js";
import { signRewardsToken, verifyRewardsToken } from "../routes/rewards.js";
import { signCustomerAccessToken, verifyCustomerAccessToken } from "../lib/location.js";

async function run() {
  // 1. CORS / CSRF origin checks
  assert.equal(isAllowedOrigin("https://menu.theaveniq.site", "menu.theaveniq.site"), true);
  assert.equal(isAllowedOrigin("https://evil.example", "menu.theaveniq.site"), false);
  assert.equal(isAllowedOrigin("http://127.0.0.1:8080", "127.0.0.1:8080"), true);

  let nextCalled = false;
  let statusCode = 0;
  csrfOriginGuard(
    {
      method: "POST",
      cookies: { admin_session: "jwt" },
      get: (h: string) => (h.toLowerCase() === "origin" ? "https://evil.example" : "menu.theaveniq.site"),
    } as any,
    {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json() {},
    } as any,
    () => {
      nextCalled = true;
    },
  );
  assert.equal(nextCalled, false);
  assert.equal(statusCode, 403);

  nextCalled = false;
  csrfOriginGuard(
    {
      method: "POST",
      cookies: { admin_session: "jwt" },
      get: (h: string) => (h.toLowerCase() === "origin" ? "https://menu.theaveniq.site" : "menu.theaveniq.site"),
    } as any,
    { status: () => ({ json: () => {} }) } as any,
    () => {
      nextCalled = true;
    },
  );
  assert.equal(nextCalled, true);

  // 2. Stored URL XSS validation
  assert.deepEqual(sanitizeSafeUrl("/uploads/logo.png"), { ok: true, value: "/uploads/logo.png" });
  assert.deepEqual(sanitizeSafeUrl("https://cdn.example.com/a.webp"), {
    ok: true,
    value: "https://cdn.example.com/a.webp",
  });
  assert.equal(sanitizeSafeUrl("javascript:alert(1)").ok, false);
  assert.equal(sanitizeSafeUrl("data:text/html,<script>alert(1)</script>").ok, false);
  assert.equal(sanitizeSafeUrl("//evil.example/a.png").ok, false);

  // 3. 12-byte magic header validation
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "cafe-sec-"));
  try {
    const pngFile = path.join(tmpDir, "ok.png");
    const jpgFile = path.join(tmpDir, "ok.jpg");
    const webpFile = path.join(tmpDir, "ok.webp");
    const fakeFile = path.join(tmpDir, "spoof.png");

    await fs.writeFile(pngFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
    await fs.writeFile(jpgFile, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]));
    await fs.writeFile(webpFile, Buffer.from("RIFF\x00\x00\x00\x00WEBP", "latin1"));
    await fs.writeFile(fakeFile, Buffer.from("<script>alert(1)</script>"));

    assert.equal(await detectImageType(pngFile), ".png");
    assert.equal(await detectImageType(jpgFile), ".jpg");
    assert.equal(await detectImageType(webpFile), ".webp");
    assert.equal(await detectImageType(fakeFile), null);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }

  // 4. Rewards session token verification (anti-IDOR)
  const rewardsTok = signRewardsToken(42);
  assert.deepEqual(verifyRewardsToken(rewardsTok), { rewardUserId: 42 });
  assert.equal(verifyRewardsToken(`${rewardsTok}tamper`), null);

  // 5. Bounded in-memory rate limiter
  const limiter = createRateLimiter({ windowMs: 60_000, max: 2 });
  let passed = 0;
  let blockedStatus = 0;
  for (let i = 0; i < 3; i++) {
    limiter(
      { get: () => "203.0.113.10", ip: "203.0.113.10" } as any,
      {
        setHeader() {},
        status(c: number) {
          blockedStatus = c;
          return this;
        },
        json() {},
      } as any,
      () => {
        passed += 1;
      },
    );
  }
  assert.equal(passed, 2);
  assert.equal(blockedStatus, 429);

  // 6. JWT customer access HS256 & customer_access CSRF cookie detection
  const custTok = signCustomerAccessToken("6");
  assert.equal(verifyCustomerAccessToken(custTok)?.tableNumber, "6");
  let blockedCustomerCsrf = 0;
  csrfOriginGuard(
    {
      method: "POST",
      cookies: { customer_access: "jwt" },
      get: (h: string) => (h.toLowerCase() === "origin" ? "https://evil.example" : "menu.theaveniq.site"),
    } as any,
    {
      status(c: number) {
        blockedCustomerCsrf = c;
        return this;
      },
      json() {},
    } as any,
    () => {},
  );
  assert.equal(blockedCustomerCsrf, 403);

  // 7. Production 500 error details scrubber
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    let sentBody: any = null;
    const fakeRes: any = {
      statusCode: 500,
      json(body: any) {
        sentBody = body;
        return this;
      },
    };
    sanitizeServerErrors({ method: "GET", originalUrl: "/api/test" } as any, fakeRes, () => {});
    fakeRes.json({ error: "Database error", details: "password auth failed for pg" });
    assert.deepEqual(sentBody, { error: "Database error" });
  } finally {
    process.env.NODE_ENV = prevEnv;
  }

  console.log("All security checks passed!");
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
