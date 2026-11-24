import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { run } from "../src/cli.ts";
import { extractAnchors, extractReverseLinks, resolveAnchor } from "../src/source.ts";
import { instance, makeRepo } from "./helpers.ts";

const MODEL = `classDiagram
    %% @prefix src: <repo:proof/> .
    class task {
        +string title
    }
    task "0..*" --> "0..*" src : implemented-by
    src "0..*" --> "0..*" task : implements
`;

function repo(filename: string, source: string): string {
  return makeRepo({
    "design/document-model.mmd": MODEL,
    "design/task/a.md": instance("class: task\ntitle: A"),
    ["proof/" + filename]: source,
  });
}

test("Lean anchors use declaration names and namespace scopes across Unicode text", () => {
  const code = `namespace Proof.Arithmetic
-- Préface 🌱
section Local
@[simp] theorem identité (α : Type) (x : α) : x = x := by
  rfl
lemma short : True := by trivial
end Local

namespace Nested
def value : Nat := 1
end Nested

def _root_.globalValue : Nat := 1
example : True := by trivial
end Proof.Arithmetic
theorem finalProof : True := True.intro
`;
  const anchors = extractAnchors(code, "lean");
  assert.deepEqual(anchors.map(({ fullName, kind }) => [fullName, kind]), [
    ["Proof.Arithmetic.identité", "Theorem"],
    ["Proof.Arithmetic.short", "Lemma"],
    ["Proof.Arithmetic.Nested.value", "Definition"],
    ["globalValue", "Definition"],
    ["finalProof", "Theorem"],
  ]);
  assert.ok(anchors[0]?.bodySpan);
  assert.equal(anchors[1]?.bodySpan, undefined);
  assert.equal(anchors[2]?.bodySpan, undefined);
  assert.equal(resolveAnchor(anchors, "identité").ok, true);
});

test("Lean resolves forward links and round-trips a comment in a multiline proof", async () => {
  const code = `-- Préface 🌱
namespace Proof
theorem identité (α : Type) (x : α) : x = x := by
  -- Existing explanation
  rfl
def valeur : Nat := 1
end Proof
`;
  const filename = "Example.lean";
  const root = repo(filename, code);
  const file = path.join(root, "proof", filename);
  const cmd = (...args: string[]) => run(["--json", "--cwd", root, ...args]);
  const target = "src:Example.lean#Proof.identité";
  const definition = "src:Example.lean#Proof.valeur";

  const listed = await cmd("ls", "src:Example.lean");
  assert.equal(listed.code, 0, listed.out + listed.err);
  assert.deepEqual(JSON.parse(listed.out).entries.map((entry: { uri: string }) => entry.uri), [target, definition]);

  const resolved = await cmd("resolve", target);
  assert.equal(resolved.code, 0, resolved.out + resolved.err);
  assert.equal(JSON.parse(resolved.out).line, 3);

  const forward = await cmd("link", "task:a.md", "implemented-by", definition);
  assert.equal(forward.code, 0, forward.out + forward.err);

  const linked = await cmd("link", target, "implements", "task:a.md");
  assert.equal(linked.code, 0, linked.out + linked.err);
  const expected = code.replace("  rfl", "  -- implements: task:a.md\n  rfl");
  assert.equal(readFileSync(file, "utf8"), expected);
  assert.equal(extractReverseLinks(expected, "lean")[0]?.enclosingSymbol, "Proof.identité");

  const unlinked = await cmd("unlink", target, "implements", "task:a.md");
  assert.equal(unlinked.code, 0, unlinked.out + unlinked.err);
  assert.equal(readFileSync(file, "utf8"), code);

  writeFileSync(file, code.replace("  rfl", "  rfl -- implements: task:a.md"));
  const inlineUnlink = await cmd("unlink", target, "implements", "task:a.md");
  assert.equal(inlineUnlink.code, 0, inlineUnlink.out + inlineUnlink.err);
  assert.equal(readFileSync(file, "utf8"), code);
});

test("Julia differentiates long-form methods and round-trips a UTF-8 reverse link", async () => {
  const code = `# Résumé 🌱
function Δ(x::Int)
    β = x + 1
    return β
end

function Δ(x::Float64)
    return x + 2
end
`;
  const anchors = extractAnchors(code, "julia");
  assert.deepEqual(anchors.map(({ name, params }) => [name, params]), [
    ["Δ", ["Int"]], ["Δ", ["Float64"]],
  ]);
  assert.deepEqual(resolveAnchor(anchors, "Δ"), {
    ok: false, reason: "ambiguous", candidates: ["Δ(Float64)", "Δ(Int)"],
  });
  const filename = "Example.jl";
  const root = repo(filename, code);
  const file = path.join(root, "proof", filename);
  const target = "src:Example.jl#Δ(Int)";
  const cmd = (...args: string[]) => run(["--json", "--cwd", root, ...args]);

  const listed = await cmd("ls", "src:Example.jl");
  assert.equal(listed.code, 0, listed.out + listed.err);
  assert.deepEqual(JSON.parse(listed.out).entries.map((entry: { uri: string }) => entry.uri), [target, "src:Example.jl#Δ(Float64)"]);
  const located = await cmd("locate", "src:Example.jl", "--line", "4");
  assert.equal(located.code, 0, located.out + located.err);
  assert.equal(JSON.parse(located.out).anchor?.uri, target);

  const linked = await cmd("link", target, "implements", "task:a.md");
  assert.equal(linked.code, 0, linked.out + linked.err);
  const expected = code.replace("    β =", "    # implements: task:a.md\n    β =");
  assert.equal(readFileSync(file, "utf8"), expected);
  assert.equal(extractReverseLinks(expected, "julia")[0]?.enclosingSymbol, "Δ(Int)");

  // A sibling method has the same name, so it must be able to link separately.
  const sibling = await cmd("link", "src:Example.jl#Δ(Float64)", "implements", "task:a.md");
  assert.equal(sibling.code, 0, sibling.out + sibling.err);
  assert.equal(readFileSync(file, "utf8"), expected.replace(
    "    return x + 2", "    # implements: task:a.md\n    return x + 2",
  ));

  const unlinked = await cmd("unlink", target, "implements", "task:a.md");
  assert.equal(unlinked.code, 0, unlinked.out + unlinked.err);
  assert.equal(readFileSync(file, "utf8"), code.replace(
    "    return x + 2", "    # implements: task:a.md\n    return x + 2",
  ));
});

test("shared source edits preserve Unicode before a TypeScript anchor", async () => {
  const code = "// Résumé 🌱\nexport function run() {\n  return 'λ';\n}\n";
  const root = repo("app.ts", code);
  const file = path.join(root, "proof", "app.ts");
  const target = "src:app.ts#run";
  const cmd = (...args: string[]) => run(["--json", "--cwd", root, ...args]);
  const linked = await cmd("link", target, "implements", "task:a.md");
  assert.equal(linked.code, 0, linked.out + linked.err);
  assert.equal(readFileSync(file, "utf8"), code.replace("  return", "  // implements: task:a.md\n  return"));
  const unlinked = await cmd("unlink", target, "implements", "task:a.md");
  assert.equal(unlinked.code, 0, unlinked.out + unlinked.err);
  assert.equal(readFileSync(file, "utf8"), code);
});
