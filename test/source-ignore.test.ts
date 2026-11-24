import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs, { readFileSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import { run } from "../src/cli.ts";
import { instance, makeRepo } from "./helpers.ts";

const MODEL = `classDiagram
    %% @prefix src: <repo:proof/> .
    class task {
        +string title
    }
    src "0..*" --> "0..*" task : implements
`;
const DANGLING = "probe <- function(x) {\n  # implements: task:missing.md\n  x\n}\n";
const REGULAR = "probe <- function(x) {\n  x\n}\n";

function git(root: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function repo(files: Record<string, string>): string {
  const root = makeRepo({
    ".loom.yaml": "designRoot: design\n",
    "design/document-model.mmd": MODEL,
    "design/task/target.md": instance("class: task\ntitle: Target"),
    ...files,
  });
  git(root, "init", "-q");
  return root;
}

function dangling(result: Awaited<ReturnType<typeof run>>): string[] {
  const { diagnostics } = JSON.parse(result.out) as { diagnostics: { code: string; uri: string }[] };
  return diagnostics.filter((finding) => finding.code === "source/dangling-reverse-link")
    .map((finding) => finding.uri).sort();
}

test("validation reports ordinary reverse links and prunes nested Git-ignored source directories", async (t) => {
  const root = repo({
    "proof/.gitignore": "/.lake\n/generated/*.R\n!/generated/keep.R\n",
    "proof/.lake/dependency/probe.R": DANGLING,
    "proof/generated/drop.R": DANGLING,
    "proof/generated/keep.R": DANGLING,
    "proof/probe.R": DANGLING,
  });
  assert.match(git(root, "check-ignore", "-v", "proof/.lake/dependency/probe.R"), /proof\/\.gitignore:1:\/\.lake/);

  const readDir = t.mock.method(fs, "readdirSync");
  syncBuiltinESMExports();
  try {
    const result = await run(["--json", "--cwd", root, "validate"]);
    assert.equal(result.code, 1, result.err);
    assert.deepEqual(dangling(result), ["src:proof/generated/keep.R", "src:proof/probe.R"]);
    assert.equal(readDir.mock.calls.some(({ arguments: [dir] }) => dir === path.join(root, "proof/.lake")), false);
  } finally {
    readDir.mock.restore();
    syncBuiltinESMExports();
  }
});

test("a tracked source under an ignore rule is still validated and dry-run skips its ignored neighbours", async () => {
  const root = repo({
    "proof/.gitignore": "/.lake\n",
    "proof/.lake/tracked.R": DANGLING,
    "proof/.lake/ignored.R": DANGLING,
    "proof/probe.R": REGULAR,
    "link.yaml": "ops:\n  - op: link\n    from: src:probe.R#probe\n    rel: implements\n    to: task:target.md\n",
  });
  git(root, "add", "-f", "proof/.lake/tracked.R");

  const validation = await run(["--json", "--cwd", root, "validate"]);
  assert.equal(validation.code, 1, validation.err);
  assert.deepEqual(dangling(validation), ["src:proof/.lake/tracked.R"]);

  writeFileSync(path.join(root, "proof/.lake/tracked.R"), REGULAR);
  const result = await run(["--json", "--cwd", root, "apply", path.join(root, "link.yaml"), "--dry-run"]);
  assert.equal(result.code, 0, result.out + result.err);
  assert.match(result.out, /implements: task:target\.md/);
  assert.equal(readFileSync(path.join(root, "proof/probe.R"), "utf8"), REGULAR);
});
