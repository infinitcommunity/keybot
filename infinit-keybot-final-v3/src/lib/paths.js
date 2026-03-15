const fs = require('fs');
const path = require('path');

const projectRoot = path.join(__dirname, '..', '..');
const bundledDataDir = path.join(projectRoot, 'src', 'data');
const bundledStockDir = path.join(projectRoot, 'stock');

const runtimeRoot = process.env.DATA_DIR && String(process.env.DATA_DIR).trim()
  ? path.resolve(String(process.env.DATA_DIR).trim())
  : projectRoot;

const dataDir = path.join(runtimeRoot, 'data');
const stockDir = path.join(runtimeRoot, 'stock');

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function ensureFileFromTemplate(targetPath, templatePath, fallbackContent = '') {
  ensureDir(path.dirname(targetPath));
  if (fs.existsSync(targetPath)) return;
  if (templatePath && fs.existsSync(templatePath)) {
    fs.copyFileSync(templatePath, targetPath);
    return;
  }
  fs.writeFileSync(targetPath, fallbackContent, 'utf8');
}

function ensureStockTreeFromBundle() {
  ensureDir(stockDir);
  if (!fs.existsSync(bundledStockDir)) return;

  const entries = fs.readdirSync(bundledStockDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const sourceProductDir = path.join(bundledStockDir, entry.name);
    const targetProductDir = path.join(stockDir, entry.name);
    ensureDir(targetProductDir);
    const files = fs.readdirSync(sourceProductDir, { withFileTypes: true });
    for (const file of files) {
      if (!file.isFile()) continue;
      const src = path.join(sourceProductDir, file.name);
      const dest = path.join(targetProductDir, file.name);
      if (!fs.existsSync(dest)) {
        fs.copyFileSync(src, dest);
      }
    }
  }
}

function bootstrapRuntimeStorage() {
  ensureDir(runtimeRoot);
  ensureDir(dataDir);
  ensureDir(stockDir);

  ensureFileFromTemplate(
    path.join(dataDir, 'products.json'),
    path.join(bundledDataDir, 'products.json'),
    '[]\n'
  );
  ensureFileFromTemplate(
    path.join(dataDir, 'claims.json'),
    path.join(bundledDataDir, 'claims.json'),
    '[]\n'
  );
  ensureFileFromTemplate(
    path.join(dataDir, 'actions.json'),
    path.join(bundledDataDir, 'actions.json'),
    '[]\n'
  );

  ensureStockTreeFromBundle();
}

bootstrapRuntimeStorage();

module.exports = {
  projectRoot,
  runtimeRoot,
  dataDir,
  stockDir,
  bundledDataDir,
  bundledStockDir,
  bootstrapRuntimeStorage,
  ensureDir,
  ensureFileFromTemplate
};
