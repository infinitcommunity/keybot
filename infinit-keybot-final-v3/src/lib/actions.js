const fs = require('fs');
const path = require('path');

const { dataDir, ensureDir } = require('./paths');

const actionsPath = path.join(dataDir, 'actions.json');
ensureDir(path.dirname(actionsPath));
if (!fs.existsSync(actionsPath)) fs.writeFileSync(actionsPath, '[]\n', 'utf8');

function readActions() {
  try {
    return JSON.parse(fs.readFileSync(actionsPath, 'utf8'));
  } catch {
    return [];
  }
}

function saveAction(action) {
  const actions = readActions();
  actions.unshift(action);
  fs.writeFileSync(actionsPath, JSON.stringify(actions, null, 2), 'utf8');
}

module.exports = {
  actionsPath,
  readActions,
  saveAction
};
