const fs = require("node:fs");
const path = require("node:path");
const { root, files } = require("../lib/public-files");
for (const file of files) {
  const dest = path.join(root, "dist", file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(path.join(root, file), dest);
}
