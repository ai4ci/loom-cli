# loom

<!-- badges: start -->
![NPM Version](https://img.shields.io/npm/v/%40ai4ci%2Floom-cli)
[![EPSRC badge](https://img.shields.io/badge/EPSRC%20grant-EP%2FY028392%2F1-05acb5)](https://gtr.ukri.org/projects?ref=EP%2FY028392%2F1)
<!-- badges: end -->


**Loom** is a markdown document-oriented workflow framework designed for coding agents and developer teams.

Loom turns an ordinary repository of Markdown files into a typed, validated, and queryable graph of instances governed by a Mermaid class diagram (`document-model.mmd`). It enables agents and humans to manage architectures, ADRs, RFCs, issues, requirements, and test plans with mathematical rigor: schema-validated frontmatter, deterministic multi-file atomic changesets, bidirectional code-to-document linkage via Tree-Sitter AST inspection, relational SQL queries through an embedded DuckDB projection, and human-navigable Markdown link generation.

---

## Key Highlights

- **Markdown-Native Source of Truth**: Files remain clean Markdown with YAML frontmatter. Human-readable in GitHub, Obsidian, or VS Code.
- **Agent-Ready Typing & Invariants**: Enforces attributes, required fields, enumerations, inheritance, and edge cardinalities (`1`, `0..1`, `0..*`, `1..*`) defined in standard Mermaid diagrams.
- **Atomic Multi-File Changesets**: Validate the entire graph in memory before writing a single byte to disk. Roll back completely on errors.
- **Deep Source Code Linkage**: Bidirectional links between Markdown documents and code declarations (`src:path/file.ts#Class.method`), including labelled R Markdown and Quarto chunks (`src:analysis.Rmd#setup`). Automatically writes reverse-link comments directly into function/class bodies and detects both renamed symbols and files git records as moved.
- **Embedded DuckDB SQL Engine**: Projects document attributes into native DuckDB tables and edges into an RDF-style triple store (`edge(subject, relation, object)`). Run arbitrary analytical SQL queries across your documentation.
- **Document Assembly**: `<!-- loom include: slide:intro.md h3 -->` transcludes another document's prose, shifting its headings to fit and relinking it to its new home — decks, reports and handbooks assembled out of the graph.
- **Human Navigation & Indexes**: Automatically generates relative Markdown links and backlinks inside protected comments (`<!-- loom:links start -->...<!-- loom:links end -->`). Generate filtered index dashboards or SQL-driven views on demand.
- **Built-in Agent Skills**: Ships with agent skills (`using-loom-cli`, `creating-a-loom-workflow`) so AI coding agents can immediately discover, operate, and extend loom workflows.

---

## Installation & Setup

### 1. Prerequisites

- Node.js >= 22 & npm
- global prefix set e.g.: `echo "prefix=~/.npm-global" > ~/.npmrc`
- global directory on PATH, e.g.: `export PATH=$PATH:~/.npm-global/bin`

### 2. Install

```bash
npm install -g @ai4ci/loom-cli
loom --version
```

Install the companion skills:

```bash
npx skills install ai4ci/loom-cli
```

Loom uses Tree-Sitter parsers for multi-language AST inspection. Grammars download lazily, on the first parse of a file in that language. For offline or isolated environments, warm the cache first by naming the languages the repository contains:

```bash
loom prefetch typescript python r
```

---

## Quickstart via agent skills

Loom includes dedicated Agent Skills under `skills/`:

1. **`skills/using-loom-cli`**:
   Comprehensive operational manual for an agent working in a Loom-governed repository. Explains command invocations, JSON output contracts, changeset construction, AST annotation rules, and diagnostic troubleshooting.

2. **`skills/creating-a-loom-workflow`**:
   A meta-skill that walks an agent through creating a custom, domain-specific Loom architecture: designing the Mermaid model, configuring index views, formalizing state transition rules, and generating project-tailored workflow skills.

To enable these in an agent harness (such as Pi or OpenCode), copy or link the skill directories into your agent's skill path, or use `npx skills`

Once the skills are available ask your agent to "create a loom workflow in the current project".

## Handroll your loom repository

### 1. Define Your Model (`design/document-model.mmd`)
Loom uses a Mermaid class diagram to declare document classes, attributes, and allowed relations:

```mermaid
%% @prefix src: <repo:src/> .
classDiagram
    class IssueStatus {
        <<enumeration>>
        open
        in_progress
        closed
    }

    class issue {
        +string title
        +IssueStatus status
        +date created
    }

    class adr {
        +string title
        +string status
    }

    issue "0..*" --> "0..*" issue : blocks
    issue "0..*" --> "0..*" adr : relates-to
    issue "1" --> "0..*" src : implemented-by
    src "0..*" --> "0..*" issue : implements
```

Loom requires zero configuration files: it finds `document-model.mmd` automatically inside the git repository. Document classes without explicit roots resolve under the model's directory (here `design/issue` and `design/adr`). Other locations are declared with `%% @prefix <class>: <repo:path/> .` — `src` needs one (above) because it would otherwise resolve under the model's directory too. `loom rebuild` also writes the resolved prefixes to `design/.loom/namespaces.ttl`. Set `LOOM_REPO_ROOT` to treat a monorepo package as its own repository.

### 2. Validate the Graph
```bash
loom validate
```

If any protected link blocks or non-canonical URIs are found, let Loom heal them automatically:
```bash
loom validate --fix
```

---

## CLI Reference

Global options (`--json`, `--cwd <path>`) must precede the subcommand:
```bash
loom --json <command> ...
```

### Navigation & Discovery
- `loom ls <uri>`: Hierarchical listing of classes, files, or linkable symbols in code.
  ```bash
  loom ls issue:                       # List all issue documents
  loom ls src:                         # List source files (src: is wherever `%% @prefix src:` points)
  loom ls src:auth.ts                  # List functions, methods, classes in auth.ts
  ```
- `loom resolve <uri>`: Resolve any document URI to disk path, or source anchor to line number.
- `loom show <uri>`: Display frontmatter and markdown body of an instance.
- `loom locate src:path --line <n>`: Find which AST declaration encloses line `<n>`.
- `loom refs src:path#symbol`: Find which documents reference a code symbol.
- `loom similar "<query>" [--limit n]`: Fast semantic similarity search across documentation bodies.

### Document & Link Mutation
- `loom create <uri> "key: val" ...`: Create a new document instance.
- `loom set <uri> <key> <val>`: Update frontmatter attributes.
- `loom link <from> <rel> <to>`: Link documents together, or link code to a document.
  ```bash
  loom link issue:a.md blocks issue:b.md
  # Inserts a comment directly inside the body of the function:
  loom link src:auth.ts#login implements issue:a.md
  # Target from line number:
  loom link src:auth.ts --line 42 implements issue:a.md
  ```
- `loom unlink <from> <rel> <to>`: Remove links (and cleanly removes source comments).
- `loom rename <from> <to>`: Rename an instance and automatically rewrite all inbound links across the entire corpus.
- `loom apply <changeset.yaml> [--dry-run]`: Execute an atomic multi-operation batch.

### SQL Queries & Indexes
- `loom render [--check] [--debug]`: Refresh inline views (`<!-- loom view: ... -->` markers and model-defined `%% @view`s) and includes (`<!-- loom include: <uri> [h1..h6] [notitle] -->`, which transcludes another document's prose, shifting its headings and relinking its prose to the including file) in place. `--check` is a no-write dry run for CI: exit 1 naming stale files. `--debug` prints the resolved SQL per view.
- `loom find <uri> [--depth n] [--kind kind] [--linked]/[--unlinked]`: Recursive counterpart of `ls` — walk directories, files and linkable anchors below a uri, unlimited depth by default.
- `loom rebuild`: Rebuild the embedded DuckDB projection at `design/.loom/db/<branch>/loom.duckdb` — one database file per git branch, so model changes on a branch never collide with `main`.
- `loom query "<sql>"`: Run arbitrary SQL over document tables or the edge triple store.
  ```bash
  loom query "SELECT uri, title FROM issue WHERE status = 'open'"
  loom query "SELECT subject, object FROM edge WHERE relation = 'blocks'"
  loom query "SELECT uri, body FROM issue"   # body = the markdown prose
  ```
- `loom index [--check]`: Regenerate all Markdown index views (`class: index`). `--check` exits with non-zero in CI if indexes are out of date.

---

## License

MIT

## Development

Clone `ai4ci/loom-cli` from github

```bash
# In the loom-cli directory:
npm run build
bun link          # or: npm link (if npm prefix is configured in user home)
loom --version    # versions will update on npm run build
```

## Releases

Releases use `npm version` to push the version commit and tag to GitHub.
The release workflow stages the package on npm when a `vMAJOR.MINOR.0` tag
is pushed and its commit is in `main`'s history.
All tests must be working and no type check issues before the version can be
incremented.

```bash
# git push the next patch version
npm version patch
# git push and stage to npm the next minor version
npm version minor
```

## Funding

The authors gratefully acknowledge the support of the UK Research and Innovation
AI programme of the Engineering and Physical Sciences Research Council [EPSRC
grant EP/Y028392/1](https://gtr.ukri.org/projects?ref=EP%2FY028392%2F1).
