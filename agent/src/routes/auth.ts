import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import {
  hashPassword,
  requireAdmin,
  requireAuth,
  signToken,
  verifyPassword,
} from '../auth.js';
import { db, type InviteRow, type UserRow } from '../db.js';

export const authRouter = Router();

const loginSchema = z.object({
  username: z.string().min(2).max(40),
  password: z.string().min(4).max(128),
});

authRouter.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid username or password format' });
    return;
  }

  const user = db
    .prepare('SELECT * FROM users WHERE lower(username) = lower(?)')
    .get(parsed.data.username.trim()) as UserRow | undefined;

  if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Incorrect username or password' });
    return;
  }

  const token = signToken({ userId: user.id, username: user.username, role: user.role });
  res.json({
    token,
    user: { id: user.id, username: user.username, role: user.role },
  });
});

const registerSchema = z.object({
  username: z.string().min(2).max(32).regex(/^[a-zA-Z0-9_-]+$/),
  password: z.string().min(6).max(128),
  inviteCode: z.string().min(4).max(64),
});

authRouter.post('/register', (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Username must be alphanumeric (2-32 chars), password 6+ chars, and invite code required.',
    });
    return;
  }

  const invite = db
    .prepare('SELECT * FROM invites WHERE code = ?')
    .get(parsed.data.inviteCode.trim()) as InviteRow | undefined;

  if (!invite || invite.uses >= invite.max_uses) {
    res.status(400).json({ error: 'Invalid or exhausted invite code' });
    return;
  }

  const existing = db
    .prepare('SELECT id FROM users WHERE lower(username) = lower(?)')
    .get(parsed.data.username.trim());
  if (existing) {
    res.status(409).json({ error: 'Username is already taken' });
    return;
  }

  const id = crypto.randomUUID();
  db.prepare(
    'INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(
    id,
    parsed.data.username.trim(),
    hashPassword(parsed.data.password),
    invite.role,
    new Date().toISOString()
  );

  db.prepare('UPDATE invites SET uses = uses + 1 WHERE code = ?').run(invite.code);

  const token = signToken({
    userId: id,
    username: parsed.data.username.trim(),
    role: invite.role,
  });

  res.status(201).json({
    token,
    user: { id, username: parsed.data.username.trim(), role: invite.role },
  });
});

authRouter.post('/desktop-session', (req, res) => {
  if (process.env.CRAFTDOCK_DESKTOP !== '1') {
    res.status(403).json({ error: 'Desktop auto-login is only available inside CraftDock Desktop.' });
    return;
  }
  const ip = req.ip || req.socket.remoteAddress || '';
  const isLocal = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (!isLocal) {
    res.status(403).json({ error: 'Localhost only' });
    return;
  }
  const admin = db
    .prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1")
    .get() as UserRow | undefined;
  if (!admin) {
    res.status(500).json({ error: 'Admin user not initialized' });
    return;
  }
  const token = signToken({ userId: admin.id, username: admin.username, role: admin.role });
  res.json({
    token,
    user: { id: admin.id, username: admin.username, role: admin.role },
  });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

authRouter.get('/invites', requireAuth, requireAdmin, (_req, res) => {
  const invites = db
    .prepare('SELECT * FROM invites ORDER BY created_at DESC')
    .all() as unknown as InviteRow[];
  const users = db
    .prepare('SELECT id, username, role, created_at FROM users ORDER BY created_at ASC')
    .all();
  res.json({ invites, users });
});

authRouter.post('/invites', requireAuth, requireAdmin, (req, res) => {
  const schema = z.object({
    role: z.enum(['friend', 'admin']).default('friend'),
    maxUses: z.number().int().min(1).max(50).default(10),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid invite parameters' });
    return;
  }

  const code = `CD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const createdAt = new Date().toISOString();
  db.prepare(
    'INSERT INTO invites (code, role, created_by, max_uses, uses, created_at) VALUES (?, ?, ?, ?, 0, ?)'
  ).run(code, parsed.data.role, req.user!.username, parsed.data.maxUses, createdAt);

  res.status(201).json({
    code,
    role: parsed.data.role,
    maxUses: parsed.data.maxUses,
    uses: 0,
    createdAt,
  });
});
