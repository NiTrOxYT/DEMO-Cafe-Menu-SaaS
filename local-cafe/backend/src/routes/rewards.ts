import { Router, Request, Response } from "express";
import { query } from "../db/index.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { checkIsAdminRequest } from "../lib/location.js";
import { createRateLimiter } from "../lib/security.js";

const router = Router();
const REWARDS_COOKIE = "rewards_session";
const getJwtSecret = () => process.env.JWT_SECRET || "";
const SAFE_USER_COLS =
  "id, name, email, phone, stars, total_visits, reward_available, rewards_claimed, last_star_date, last_visit_date, created_at";

const rewardsWriteLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 25,
  message: "Too many rewards requests. Please try again in a few minutes.",
});

export function signRewardsToken(userId: number): string {
  const secret = getJwtSecret();
  if (!secret) throw new Error("JWT_SECRET environment variable is required.");
  return jwt.sign({ rewardUserId: userId, type: "rewards_member" }, secret, {
    algorithm: "HS256",
    expiresIn: "30d",
  });
}

export function verifyRewardsToken(token: string): { rewardUserId: number } | null {
  try {
    const secret = getJwtSecret();
    if (!secret) return null;
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] }) as any;
    if (decoded?.type === "rewards_member" && typeof decoded.rewardUserId === "number") {
      return { rewardUserId: decoded.rewardUserId };
    }
    return null;
  } catch {
    return null;
  }
}

function setRewardsCookie(res: Response, userId: number) {
  res.cookie(REWARDS_COOKIE, signRewardsToken(userId), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production" && process.env.USE_HTTPS === "true",
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: "/",
  });
}

function getAuthenticatedRewardUserId(req: Request): number | null {
  const token = req.cookies?.[REWARDS_COOKIE];
  if (!token) return null;
  return verifyRewardsToken(token)?.rewardUserId ?? null;
}

// Enroll in Rewards Club
router.post("/enroll", rewardsWriteLimiter, async (req: Request, res: Response) => {
  try {
    const { name, email, phone, pin } = req.body || {};
    if (!name || (!email && !phone)) {
      res.status(400).json({ error: "Name and at least an email or phone number are required." });
      return;
    }

    let pinHash = null;
    if (pin && typeof pin === "string") {
      pinHash = await bcrypt.hash(pin, 10);
    }

    const cleanEmail = email ? String(email).trim().toLowerCase() : null;
    const cleanPhone = phone ? String(phone).trim() : null;

    // Check existing (include pin_hash only server-side; never return it)
    const existing = await query(
      `SELECT ${SAFE_USER_COLS}, pin_hash FROM rewards_users WHERE ($1::text IS NOT NULL AND email = $1) OR ($2::text IS NOT NULL AND phone = $2)`,
      [cleanEmail, cleanPhone]
    );

    if (existing.rows.length > 0) {
      const existingUser = existing.rows[0];
      if (existingUser.pin_hash) {
        res.status(409).json({ error: "An account with this email or phone already exists. Please sign in with your PIN." });
        return;
      }
      const { pin_hash: _ph, ...safeUser } = existingUser;
      setRewardsCookie(res, safeUser.id);
      res.json(safeUser);
      return;
    }

    const result = await query(
      `INSERT INTO rewards_users (
        name, email, phone, pin_hash, stars, total_visits, reward_available, rewards_claimed, created_at
      ) VALUES ($1, $2, $3, $4, 0, 1, false, 0, NOW())
      RETURNING ${SAFE_USER_COLS}`,
      [String(name).trim().slice(0, 120), cleanEmail, cleanPhone, pinHash]
    );

    const created = result.rows[0];
    setRewardsCookie(res, created.id);
    res.status(201).json(created);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to enroll in rewards club", details: err.message });
  }
});

// Login / Verify Rewards Member
router.post("/login", rewardsWriteLimiter, async (req: Request, res: Response) => {
  try {
    const { identifier, pin } = req.body || {};
    if (!identifier) {
      res.status(400).json({ error: "Phone number or email is required." });
      return;
    }

    const cleanIdentifier = String(identifier).trim().toLowerCase();
    const result = await query(
      "SELECT * FROM rewards_users WHERE email = $1 OR phone = $1",
      [cleanIdentifier]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: "Rewards account not found." });
      return;
    }

    const user = result.rows[0];

    // If account has a PIN set, always require and verify it
    if (user.pin_hash) {
      const match = pin ? await bcrypt.compare(String(pin), user.pin_hash) : false;
      if (!match) {
        res.status(401).json({ error: "Incorrect 4-digit PIN." });
        return;
      }
    }

    delete user.pin_hash;
    setRewardsCookie(res, user.id);
    res.json(user);
  } catch (err: any) {
    res.status(500).json({ error: "Rewards login failed", details: err.message });
  }
});

// Get Authenticated Member Profile (prevents unauthenticated PII lookup by email/phone)
router.get("/me", async (req: Request, res: Response) => {
  try {
    const { identifier } = req.query;
    const isAdmin = checkIsAdminRequest(req);
    const sessionUserId = getAuthenticatedRewardUserId(req);

    if (!isAdmin && !sessionUserId) {
      res.status(401).json({ error: "Rewards sign-in required." });
      return;
    }

    if (isAdmin && identifier) {
      const clean = String(identifier).trim().toLowerCase();
      const result = await query(
        `SELECT ${SAFE_USER_COLS} FROM rewards_users WHERE email = $1 OR phone = $1`,
        [clean]
      );
      if (result.rows.length === 0) {
        res.status(404).json({ error: "Member not found." });
        return;
      }
      res.json(result.rows[0]);
      return;
    }

    const result = await query(
      `SELECT ${SAFE_USER_COLS} FROM rewards_users WHERE id = $1`,
      [sessionUserId]
    );

    if (result.rows.length === 0) {
      res.status(404).json({ error: "Member not found." });
      return;
    }

    res.json(result.rows[0]);
  } catch (err: any) {
    res.status(500).json({ error: "Failed to fetch rewards user", details: err.message });
  }
});

// Claim Reward (Owner session or Admin only, and server-side >= 5 stars check)
router.post("/claim", rewardsWriteLimiter, async (req: Request, res: Response) => {
  try {
    const { userId } = req.body || {};
    const targetId = Number(userId);
    const isAdmin = checkIsAdminRequest(req);
    const sessionUserId = getAuthenticatedRewardUserId(req);

    if (!isAdmin && (!sessionUserId || sessionUserId !== targetId)) {
      res.status(403).json({ error: "You can only claim your own rewards." });
      return;
    }

    if (!Number.isInteger(targetId) || targetId <= 0) {
      res.status(400).json({ error: "Valid userId is required." });
      return;
    }

    const result = await query(
      `UPDATE rewards_users SET
        stars = 0,
        reward_available = false,
        rewards_claimed = COALESCE(rewards_claimed, 0) + 1
       WHERE id = $1 AND COALESCE(stars, 0) >= 5
       RETURNING id, name, email, phone, stars, total_visits, reward_available, rewards_claimed`,
      [targetId]
    );

    if (result.rows.length === 0) {
      const exists = await query("SELECT id, stars FROM rewards_users WHERE id = $1", [targetId]);
      if (exists.rows.length === 0) {
        res.status(404).json({ error: "User not found" });
      } else {
        res.status(400).json({ error: "Not enough stars to claim reward (5 required)." });
      }
      return;
    }

    res.json({ success: true, user: result.rows[0] });
  } catch (err: any) {
    res.status(500).json({ error: "Failed to claim reward", details: err.message });
  }
});

export default router;

