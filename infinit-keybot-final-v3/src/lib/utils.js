function parseIds(value) {
  return String(value || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
}

function safeInteger(value, fallback = 0) {
  const parsed = Number.parseInt(String(value), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function isAdmin(interactionOrMessage) {
  const userId = interactionOrMessage.user?.id || interactionOrMessage.author?.id;
  const member = interactionOrMessage.member;
  const adminRoleIds = parseIds(process.env.ADMIN_ROLE_IDS);
  const adminUserIds = parseIds(process.env.ADMIN_USER_IDS);

  if (userId && adminUserIds.includes(userId)) return true;
  if (member?.roles?.cache && adminRoleIds.length > 0) {
    return adminRoleIds.some(roleId => member.roles.cache.has(roleId));
  }
  return false;
}

function isAllowedChannel(channelId) {
  const allowed = parseIds(process.env.ALLOWED_CHANNEL_IDS);
  if (allowed.length === 0) return true;
  return allowed.includes(channelId);
}

function formatDuration(ms) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const parts = [];
  if (hours) parts.push(`${hours}h`);
  if (minutes) parts.push(`${minutes}m`);
  if (!hours && seconds) parts.push(`${seconds}s`);
  return parts.join(' ') || '0s';
}

module.exports = {
  parseIds,
  safeInteger,
  isAdmin,
  isAllowedChannel,
  formatDuration
};
