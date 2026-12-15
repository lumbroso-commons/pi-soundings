#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const rawVersion = process.argv[2];
if (!rawVersion) {
  console.error("Usage: node scripts/release-notes.mjs <vX.Y.Z | X.Y.Z>");
  process.exit(1);
}

const version = rawVersion.replace(/^v/, "");
const pkg = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8"));
const text = readFileSync(resolve(process.cwd(), "CHANGELOG.md"), "utf8");

const headingRegex = /^## \[([^\]]+)\](?: - (\d{4}-\d{2}-\d{2}))?\s*$/gm;
const sections = [];
let match;
while ((match = headingRegex.exec(text)) !== null) {
  sections.push({
    ver: match[1],
    headingStart: match.index,
    bodyStart: match.index + match[0].length,
  });
}

const refLinkMatch = /^\[(?:Unreleased|\d+\.\d+\.\d+)\]:\s+/m.exec(text);
const docEnd = refLinkMatch ? refLinkMatch.index : text.length;
for (let i = 0; i < sections.length; i++) {
  const end = i + 1 < sections.length ? sections[i + 1].headingStart : docEnd;
  sections[i].body = text.slice(sections[i].bodyStart, end).trim();
}

const found = sections.find((s) => s.ver === version);
if (!found) {
  console.error(`Version [${version}] not found in CHANGELOG.md`);
  process.exit(1);
}

const installHeader = [
  "### Install or Update",
  "```bash",
  `pi install npm:${pkg.name}@${version}`,
  "```",
  "",
].join("\n");

let out = `${installHeader}${found.body}`;
const compareRegex = new RegExp(`^\\[${version.replace(/\./g, "\\.")}\\]:\\s+(\\S+)\\s*$`, "m");
const compareMatch = compareRegex.exec(text);
if (compareMatch) {
  out += `\n\n---\n**Release**: ${compareMatch[1]} · **Pi Gallery**: https://pi.dev/packages/${pkg.name}`;
}
console.log(out);
