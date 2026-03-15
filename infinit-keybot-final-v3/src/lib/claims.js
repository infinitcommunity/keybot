const fs = require('fs');
const path = require('path');

const { dataDir, ensureDir } = require('./paths');

const claimsPath = path.join(dataDir, 'claims.json');
ensureDir(path.dirname(claimsPath));
if (!fs.existsSync(claimsPath)) fs.writeFileSync(claimsPath, '[]\n', 'utf8');

function readClaims() {
  try {
    return JSON.parse(fs.readFileSync(claimsPath, 'utf8'));
  } catch {
    return [];
  }
}

function saveClaim(claim) {
  const claims = readClaims();
  claims.unshift(claim);
  fs.writeFileSync(claimsPath, JSON.stringify(claims, null, 2), 'utf8');
}

function countRecentClaimQuantity({ userId, productId, planKey, withinMs }) {
  const since = Date.now() - withinMs;
  return readClaims()
    .filter(item => item.userId === userId && item.productId === productId && item.planKey === planKey)
    .filter(item => new Date(item.createdAt).getTime() >= since)
    .reduce((sum, item) => sum + Number(item.quantity || 0), 0);
}

function oldestRecentClaim({ userId, productId, planKey, withinMs }) {
  const since = Date.now() - withinMs;
  const filtered = readClaims()
    .filter(item => item.userId === userId && item.productId === productId && item.planKey === planKey)
    .filter(item => new Date(item.createdAt).getTime() >= since)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
  return filtered[0] || null;
}

module.exports = {
  claimsPath,
  readClaims,
  saveClaim,
  countRecentClaimQuantity,
  oldestRecentClaim
};
