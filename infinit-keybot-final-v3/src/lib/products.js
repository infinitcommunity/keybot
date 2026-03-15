const fs = require('fs');
const path = require('path');

const { dataDir, ensureDir } = require('./paths');

const productsPath = path.join(dataDir, 'products.json');
ensureDir(path.dirname(productsPath));
if (!fs.existsSync(productsPath)) fs.writeFileSync(productsPath, '[]\n', 'utf8');

function loadProducts() {
  const raw = fs.readFileSync(productsPath, 'utf8');
  return JSON.parse(raw);
}

function saveProducts(products) {
  fs.writeFileSync(productsPath, JSON.stringify(products, null, 2), 'utf8');
}

function getProductById(productId) {
  return loadProducts().find(product => product.id === productId) || null;
}

function updateProduct(productId, patch) {
  const products = loadProducts();
  const index = products.findIndex(product => product.id === productId);
  if (index === -1) return null;
  products[index] = { ...products[index], ...patch };
  saveProducts(products);
  return products[index];
}

module.exports = {
  productsPath,
  loadProducts,
  saveProducts,
  getProductById,
  updateProduct
};
