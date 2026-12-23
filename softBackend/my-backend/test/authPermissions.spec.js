import { describe, expect, it } from 'vitest';
import {
  actorCanGrantRolePermissions,
  ensureRoleSchema,
  getAdminPermission,
  parseRolePermissions,
  userHasAnyPermission,
} from '../src/middleware/auth.js';

describe('role-based admin permissions', () => {
  it('creates the role schema and tolerates an already-added role column', async () => {
    const statements = [];
    const db = {
      prepare(sql) {
        statements.push(sql);
        return {
          run: async () => {
            if (sql.includes('ALTER TABLE users')) throw new Error('duplicate column name: role_id');
            return {};
          },
        };
      },
    };

    await expect(ensureRoleSchema(db)).resolves.toBeUndefined();
    expect(statements.some((sql) => sql.includes('CREATE TABLE IF NOT EXISTS roles'))).toBe(true);
    expect(statements.some((sql) => sql.includes('ALTER TABLE users ADD COLUMN role_id'))).toBe(true);
    expect(statements.some((sql) => sql.includes('ALTER TABLE users ADD COLUMN last_seen_at'))).toBe(true);
  });

  it('maps admin API paths to the permission that protects them', () => {
    expect(getAdminPermission('/fuzz/api/admin/users/search', 'GET')).toEqual(['manage_users']);
    expect(getAdminPermission('/fuzz/api/admin/games/123', 'DELETE')).toEqual(['manage_games']);
    expect(getAdminPermission('/fuzz/api/admin/console', 'POST')).toEqual(['manage_console']);
    expect(getAdminPermission('/fuzz/api/admin/pro-status', 'GET')).toEqual(['manage_pro_status']);
    expect(getAdminPermission('/fuzz/api/admin/ai/chat', 'POST')).toEqual(['use_ai']);
    expect(getAdminPermission('/fuzz/api/admin/unmapped', 'GET')).toEqual([]);
  });

  it('allows only explicitly granted route permissions', () => {
    const user = { permissions: ['manage_games'] };

    expect(userHasAnyPermission(user, getAdminPermission('/fuzz/api/admin/games', 'GET'))).toBe(true);
    expect(userHasAnyPermission(user, getAdminPermission('/fuzz/api/admin/users', 'GET'))).toBe(false);
    expect(userHasAnyPermission(
      { permissions: ['manage_pro_status'] },
      getAdminPermission('/fuzz/api/admin/pro-status', 'POST'),
    )).toBe(true);
    expect(userHasAnyPermission(user, getAdminPermission('/fuzz/api/admin/unmapped', 'GET'))).toBe(false);
  });

  it('limits custom roles to valid permissions and prevents permission escalation', () => {
    expect(parseRolePermissions('["manage_games","use_ai","unknown"]')).toEqual(['manage_games', 'use_ai']);
    expect(actorCanGrantRolePermissions(
      { role: 'user', permissions: ['manage_games'] },
      ['manage_games'],
    )).toBe(true);
    expect(actorCanGrantRolePermissions(
      { role: 'user', permissions: ['manage_games'] },
      ['manage_games', 'manage_users'],
    )).toBe(false);
    expect(actorCanGrantRolePermissions(
      { role: 'user', permissions: [] },
      ['use_ai'],
    )).toBe(false);
    expect(actorCanGrantRolePermissions(
      { role: 'user', permissions: ['use_ai'] },
      ['use_ai'],
    )).toBe(true);
    expect(actorCanGrantRolePermissions(
      { role: 'admin', permissions: [] },
      ['manage_games', 'manage_users'],
    )).toBe(true);
  });
});
