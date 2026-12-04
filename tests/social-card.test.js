const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const imageUrl = "https://aariv.xyz/dosekinetics/docs/og-preview.png";

function metaContent(kind, name) {
  const tag = html.match(new RegExp(`<meta\\b(?=[^>]*\\b${kind}="${name}")[^>]*>`, "i"));
  const content = tag && tag[0].match(/\bcontent="([^"]+)"/i);
  return content && content[1];
}

test("social preview card points at the committed 1200x630 PNG", () => {
  assert.equal(metaContent("property", "og:image"), imageUrl);
  assert.equal(metaContent("name", "twitter:image"), imageUrl);
  assert.equal(metaContent("name", "twitter:card"), "summary_large_image");
  assert.equal(metaContent("property", "og:image:width"), "1200");
  assert.equal(metaContent("property", "og:image:height"), "630");

  const png = fs.readFileSync(path.join(root, "docs", "og-preview.png"));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.toString("ascii", 12, 16), "IHDR");
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
});
