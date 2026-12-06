import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const afterSign = readFileSync(new URL("./after-sign.mjs", import.meta.url), "utf8");

test("the local Mac package uses the installed stable Apple Development identity", () => {
  assert.match(packageJson.scripts["package:mac:local"], /CSC_NAME=00542B249C4A061E07FC0460D5F69850ACB980C5/);
assert.match(packageJson.scripts["package:mac:local"], /security list-keychains -d user -s/);
  assert.doesNotMatch(packageJson.scripts["package:mac:local"], /identity=null/);
  assert.match(afterSign, /if \(process\.env\.CSC_NAME\) \{[\s\S]*--verify[\s\S]*return;/);
});
