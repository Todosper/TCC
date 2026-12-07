const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

function computeAssetVersion() {
  try {
    const hash = crypto.createHash("md5");
    for (const dir of ["css", "js"]) {
      const full = path.join(__dirname, "..", "public", dir);
      const files = fs
        .readdirSync(full, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort();
      for (const file of files) {
        hash.update(file);
        hash.update(fs.readFileSync(path.join(full, file)));
      }
    }
    return hash.digest("hex").slice(0, 10);
  } catch (err) {
    return String(Date.now());
  }
}

module.exports = { assetVersion: computeAssetVersion() };
