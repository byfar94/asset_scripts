// Read and write macOS Finder tags (the coloured labels in Finder) through
// NSURL's tagNames resource value, via one `osascript -l JavaScript` call per
// batch. No dependencies; macOS only. Standard tag names ("Green", "Yellow",
// "Red", ...) show with their colours in Finder.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const JXA = `
ObjC.import('Foundation');
function run(argv) {
  const req = JSON.parse(ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(argv[0], $.NSUTF8StringEncoding, null)));
  const out = { tags: {}, written: {} };
  for (const p of req.read || []) {
    const ref = Ref();
    $.NSURL.fileURLWithPath(p).getResourceValueForKeyError(ref, $.NSURLTagNamesKey, null);
    const v = ref[0];
    out.tags[p] = v && !v.isNil() ? ObjC.deepUnwrap(v) : [];
  }
  for (const w of req.write || []) {
    out.written[w.path] = $.NSURL.fileURLWithPath(w.path).setResourceValueForKeyError($(w.tags), $.NSURLTagNamesKey, null);
  }
  return JSON.stringify(out);
}`;

function call(req) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "finder_tags-"));
  const reqFile = path.join(tmp, "req.json");
  const jsFile = path.join(tmp, "tags.js");
  try {
    fs.writeFileSync(reqFile, JSON.stringify(req));
    fs.writeFileSync(jsFile, JXA);
    const out = execFileSync("osascript", ["-l", "JavaScript", jsFile, reqFile], { maxBuffer: 64 * 1024 * 1024 });
    return JSON.parse(out.toString());
  } finally {
    fs.rmSync(reqFile, { force: true });
    fs.rmSync(jsFile, { force: true });
    fs.rmdirSync(tmp);
  }
}

// path -> array of tag names (empty array when untagged)
export function readTags(paths) {
  return paths.length ? call({ read: paths }).tags : {};
}

// [{ path, tags }] -> path -> true/false (tags is the complete new list)
export function writeTags(items) {
  return items.length ? call({ write: items }).written : {};
}
