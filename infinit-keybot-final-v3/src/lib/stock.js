const fs = require('fs');
const path = require('path');

const { stockDir, ensureDir } = require('./paths');

function planFile(productId, planKey) {
  return path.join(stockDir, productId, `${planKey}.txt`);
}

function ensurePlanFile(productId, planKey) {
  const filePath = planFile(productId, planKey);
  ensureDir(path.dirname(filePath));
  if (!fs.existsSync(filePath)) {
    fs.writeFileSync(filePath, '', 'utf8');
  }
  return filePath;
}

function readKeys(productId, planKey) {
  const filePath = ensurePlanFile(productId, planKey);
  const raw = fs.readFileSync(filePath, 'utf8');
  return raw.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

function countKeys(productId, planKey) {
  return readKeys(productId, planKey).length;
}

function appendKeys(productId, planKey, keys) {
  const cleanKeys = keys.map(item => item.trim()).filter(Boolean);
  const existing = readKeys(productId, planKey);
  const existingSet = new Set(existing.map(item => item.toLowerCase()));
  const toAdd = [];
  let duplicatesSkipped = 0;

  for (const key of cleanKeys) {
    const normalized = key.toLowerCase();
    if (existingSet.has(normalized)) {
      duplicatesSkipped += 1;
      continue;
    }
    existingSet.add(normalized);
    toAdd.push(key);
  }

  const merged = [...existing, ...toAdd];
  fs.writeFileSync(planFile(productId, planKey), merged.join('\n') + (merged.length ? '\n' : ''), 'utf8');

  return {
    added: toAdd.length,
    duplicatesSkipped,
    totalAfter: merged.length
  };
}

function consumeKeys(productId, planKey, quantity) {
  const keys = readKeys(productId, planKey);
  if (quantity < 1 || keys.length < quantity) return null;
  const claimed = keys.slice(0, quantity);
  const remaining = keys.slice(quantity);
  fs.writeFileSync(planFile(productId, planKey), remaining.join('\n') + (remaining.length ? '\n' : ''), 'utf8');
  return claimed;
}

function removeKeys(productId, planKey, quantity) {
  const keys = readKeys(productId, planKey);
  if (quantity < 1) return { removed: 0, totalAfter: keys.length };
  const removed = keys.slice(-quantity);
  const remaining = keys.slice(0, Math.max(0, keys.length - quantity));
  fs.writeFileSync(planFile(productId, planKey), remaining.join('\n') + (remaining.length ? '\n' : ''), 'utf8');
  return { removed: removed.length, totalAfter: remaining.length };
}

module.exports = {
  stockBasePath: stockDir,
  planFile,
  ensurePlanFile,
  readKeys,
  countKeys,
  appendKeys,
  consumeKeys,
  removeKeys
};
