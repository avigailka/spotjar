// Runs after `expo export -p web`.
// Cloudflare Pages does not upload folders named "node_modules", but Expo puts some
// built-in files there (icon fonts, small images). This renames that folder to "nm"
// and updates every reference to it, so those files are served correctly.
const fs = require("fs");
const path = require("path");

const dist = path.join(__dirname, "..", "dist");
const from = path.join(dist, "assets", "node_modules");
const to = path.join(dist, "assets", "nm");

if (!fs.existsSync(from)) {
  console.log("fix-web-assets: nothing to move");
  process.exit(0);
}
fs.rmSync(to, { recursive: true, force: true });
fs.renameSync(from, to);

let changed = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(p);
    else if (/\.(js|html|css|json|map)$/.test(entry.name)) {
      const text = fs.readFileSync(p, "utf8");
      if (text.includes("/assets/node_modules/")) {
        fs.writeFileSync(p, text.split("/assets/node_modules/").join("/assets/nm/"));
        changed++;
      }
    }
  }
}
walk(dist);
console.log(`fix-web-assets: moved assets/node_modules -> assets/nm, updated ${changed} file(s)`);
