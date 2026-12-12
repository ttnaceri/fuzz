export function isSecurityCooldownActive(user, now = Date.now()) {
  return user?.role !== 'super_admin'
    && Number(user?.security_restricted_until || 0) > now;
}
