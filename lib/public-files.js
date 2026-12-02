const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");

function modules(dir) {
  const files = [];
  for (const entry of fs.readdirSync(path.join(root, dir), {
    withFileTypes: true,
  })) {
    if (entry.name.startsWith(".")) continue;
    const relative = dir + "/" + entry.name;
    if (entry.isDirectory()) files.push(...modules(relative));
    else if (entry.isFile() && /\.(js|mjs)$/.test(entry.name))
      files.push(relative);
  }
  return files;
}
const files = [
  "index.html",
  "favicon.svg",
  "css/styles.css",
  "js/vendor/dompurify/LICENSE",
  ...modules("js"),
];
module.exports = { root, files };
