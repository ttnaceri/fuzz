// softBackend/my-backend/src/middleware/auth.js
//
// Autentifikatsiya va avtorizatsiya middleware.
// `utils/jwt.js` bilan birgalikda ishlaydi.
//
// MUHIM: verifyToken(c.env) — env uzatiladi, c emas.

import { verifyToken } from '../utils/jwt.js';
import { ensureFuzzLoginSchema } from '../utils/fuzzLogin.js';
import { ensureFuzzSecureSchema, restoreExpiredUserBan } from '../utils/fuzzSecure.js';
import { ensureAuthStateSchema } from '../utils/authState.js';
import { ensureIgnoredUsersSchema, findIgnoredUserRule } from '../utils/ignoredUsers.js';
import { ensureProfileImageSchema } from '../utils/profileImage.js';

export const ROLE_PERMISSION_KEYS = [
  'view_dashboard',
  'manage_users',
  'manage_games',
  'manage_companies',
  'manage_bundles',
  'manage_events',
  'manage_promocodes',
  'manage_payments',
  'manage_pro_status',
  'manage_rates',
  'manage_api',
  'manage_webhooks',
  'manage_backend',
  'manage_telegram',
  'manage_logs',
  'manage_roles',
  'manage_permissions',
  'manage_platform',
  'manage_console',
  'use_ai',
];

const roleSchemaPromises = new WeakMap();

export async function ensureRoleSchema(db) {
  let migration = roleSchemaPromises.get(db);
  if (!migration) {
    migration = (async () => {
      await db.prepare(`
        CREATE TABLE IF NOT EXISTS roles (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT,
          permissions TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `).run();
      try {
        await db.prepare('ALTER TABLE users ADD COLUMN role_id TEXT').run();
      } catch (error) {
        if (!String(error?.message || error).toLowerCase().includes('duplicate column name')) throw error;
      }
      try {
        await db.prepare('ALTER TABLE users ADD COLUMN last_seen_at INTEGER').run();
      } catch (error) {
        if (!String(error?.message || error).toLowerCase().includes('duplicate column name')) throw error;
      }
    })();
    roleSchemaPromises.set(db, migration);
  }

  try {
    await migration;
  } catch (error) {
    roleSchemaPromises.delete(db);
    throw error;
  }
}

export function parseRolePermissions(value) {
  if (Array.isArray(value)) {
    return value.filter((permission) => ROLE_PERMISSION_KEYS.includes(permission));
  }
  try {
    const permissions = JSON.parse(value || '[]');
    return Array.isArray(permissions)
      ? permissions.filter((permission) => ROLE_PERMISSION_KEYS.includes(permission))
      : [];
  } catch {
    return [];
  }
}

export function getAdminPermission(path, method) {
  if (path === '/fuzz/api/admin/roles' && method === 'GET') {
    return ['manage_roles', 'manage_users', 'manage_permissions'];
  }

  const permissions = [
    ['/fuzz/api/admin/stats', 'view_dashboard'],
    ['/fuzz/api/admin/users', 'manage_users'],
    ['/fuzz/api/admin/ignoreds', 'manage_users'],
    ['/fuzz/api/admin/companies', 'manage_companies'],
    ['/fuzz/api/admin/all-games', 'manage_games'],
    ['/fuzz/api/admin/games', 'manage_games'],
    ['/fuzz/api/admin/creator-applications', 'manage_games'],
    ['/fuzz/api/admin/addons', 'manage_games'],
    ['/fuzz/api/admin/bundles', 'manage_bundles'],
    ['/fuzz/api/admin/events', 'manage_events'],
    ['/fuzz/api/admin/seasons', 'manage_events'],
    ['/fuzz/api/admin/promocodes', 'manage_promocodes'],
    ['/fuzz/api/admin/api-keys', 'manage_api'],
    ['/fuzz/api/admin/api-plans', 'manage_api'],
    ['/fuzz/api/admin/resellers', 'manage_api'],
    ['/fuzz/api/admin/webhooks', 'manage_webhooks'],
    ['/fuzz/api/admin/backend', 'manage_backend'],
    ['/fuzz/api/admin/multiplayer-backends', 'manage_backend'],
    ['/fuzz/api/admin/server', 'manage_backend'],
    ['/fuzz/api/admin/roles', 'manage_roles'],
    ['/fuzz/api/admin/permissions', 'manage_permissions'],
    ['/fuzz/api/admin/rates', 'manage_rates'],
    ['/fuzz/api/admin/stars-rates', 'manage_rates'],
    ['/fuzz/api/admin/payments', 'manage_payments'],
    ['/fuzz/api/admin/payment-methods', 'manage_payments'],
    ['/fuzz/api/admin/payment-requests', 'manage_payments'],
    ['/fuzz/api/admin/pro-status', 'manage_pro_status'],
    ['/fuzz/api/admin/telegram', 'manage_telegram'],
    ['/fuzz/api/admin/console', 'manage_console'],
    ['/fuzz/api/admin/ai', 'use_ai'],
    ['/fuzz/api/admin/logs', 'manage_logs'],
    ['/fuzz/api/admin/security-events', 'manage_logs'],
    ['/fuzz/api/admin/user-logs', 'manage_logs'],
    ['/fuzz/api/admin/platform', 'manage_platform'],
    ['/fuzz/api/admin/orders', 'manage_payments'],
    ['/fuzz/api/admin/reports', 'view_dashboard'],
  ];
  const match = permissions.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  return match ? [match[1]] : [];
}

export function userHasAnyPermission(user, permissions) {
  return permissions.some((permission) => user.permissions.includes(permission));
}

/**
 * JWT'ni "Authorization: Bearer <token>" dan o'qib, foydalanuvchini qaytaradi.
 * Topilmasa yoki yaroqsiz bo'lsa — null.
 */
export async function getAuthUser(c) {
  try {
    const header = c.req.header('Authorization') || '';
    if (!header.startsWith('Bearer ')) return null;

    const token = header.slice(7).trim();
    if (!token) return null;

    let payload;
    try {
      payload = await verifyToken(token, c.env);
    } catch (e) {
      // Token yaroqsiz — bu normal holat, console'ga yozmaymiz
      return null;
    }

    if (!payload?.sub || payload.purpose) return null;

    await ensureRoleSchema(c.env.DB);
    await ensureFuzzLoginSchema(c.env.DB);
    await ensureFuzzSecureSchema(c.env.DB);
    await ensureAuthStateSchema(c.env.DB);
    await ensureIgnoredUsersSchema(c.env.DB);
    await ensureProfileImageSchema(c.env.DB);
    let user = await c.env.DB.prepare(`
      SELECT users.id, users.fuzz_id, users.fuzz_login, users.username, users.email, users.avatar_url, users.role, users.role_id,
        users.balance, users.telegram_id, users.telegram_username, users.language, users.created_at,
        users.auth_version,
        users.secure_first_login_completed,
        CASE WHEN users.secure_secret IS NULL THEN 0 ELSE 1 END AS secure_enabled,
        users.ban_reason, users.ban_expires_at, users.ban_previous_role,
        roles.name AS custom_role_name, roles.permissions AS custom_role_permissions
      FROM users
      LEFT JOIN roles ON roles.id = users.role_id
      WHERE users.id = ?
    `).bind(payload.sub).first();

    if (!user || !Number(user.secure_first_login_completed)
      || Number(payload.ver || 0) !== Number(user.auth_version || 0)) return null;
    if (await findIgnoredUserRule(c.env.DB, user)) return null;
    const banState = await restoreExpiredUserBan(c.env.DB, user);
    if (!banState || banState.role === 'banned') return null;
    if (banState.role !== user.role || banState.role_id !== user.role_id) {
      user = await c.env.DB.prepare(`
        SELECT users.id, users.fuzz_id, users.fuzz_login, users.username, users.email, users.avatar_url, users.role, users.role_id,
          users.balance, users.telegram_id, users.language, users.created_at,
          users.auth_version, users.secure_first_login_completed,
          CASE WHEN users.secure_secret IS NULL THEN 0 ELSE 1 END AS secure_enabled,
          users.ban_reason, users.ban_expires_at, users.ban_previous_role,
          roles.name AS custom_role_name, roles.permissions AS custom_role_permissions
        FROM users
        LEFT JOIN roles ON roles.id = users.role_id
        WHERE users.id = ?
      `).bind(payload.sub).first();
      if (!user || !Number(user.secure_first_login_completed)
        || Number(payload.ver || 0) !== Number(user.auth_version || 0)) return null;
    }

    return {
      ...user,
      permissions: parseRolePermissions(user.custom_role_permissions),
    };
  } catch (e) {
    console.error('[auth] getAuthUser xatosi:', e?.message || e);
    return null;
  }
}

export function isAdminRole(role) {
  return role === 'admin' || role === 'super_admin';
}

export function actorCanGrantRolePermissions(actor, permissions) {
  return isAdminRole(actor.role) || permissions.every((permission) => actor.permissions.includes(permission));
}

/**
 * Avtorizatsiya talab qiladi. Foydalanuvchi `c.get('user')` ga saqlanadi.
 */
export async function requireAuth(c, next) {
  const user = await getAuthUser(c);
  if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
  c.set('user', user);
  await next();
}

/**
 * Faqat admin uchun.
 */
export async function requireAdmin(c, next) {
  const user = await getAuthUser(c);
  if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
  if (!isAdminRole(user.role)) return c.json({ error: 'Admin ruxsati kerak' }, 403);
  c.set('user', user);
  await next();
}

export function requireRolePermission(permission) {
  return async (c, next) => {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    if (!isAdminRole(user.role) && !user.permissions.includes(permission)) {
      return c.json({ error: 'Ruxsat yo\'q' }, 403);
    }
    c.set('user', user);
    await next();
  };
}

export async function requireAdminPermission(c, next) {
  const user = await getAuthUser(c);
  if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
  if (!isAdminRole(user.role)) {
    const permissions = getAdminPermission(new URL(c.req.url).pathname, c.req.method);
    if (!permissions.length || !userHasAnyPermission(user, permissions)) {
      return c.json({ error: 'Ruxsat yo\'q' }, 403);
    }
  }
  c.set('user', user);
  await next();
}

/**
 * Foydalanuvchi o'zi yoki admin bo'lishi shart.
 * Misol: userApp.use('/users/:userId/*', requireSelfOrAdmin('userId'))
 */
export function requireSelfOrAdmin(paramName = 'userId') {
  return async (c, next) => {
    const user = await getAuthUser(c);
    if (!user) return c.json({ error: 'Avtorizatsiya kerak' }, 401);
    const paramId = c.req.param(paramName);
    if (user.id !== paramId && !isAdminRole(user.role)) {
      return c.json({ error: 'Ruxsat yo\'q' }, 403);
    }
    c.set('user', user);
    await next();
  };
}