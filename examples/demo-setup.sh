#!/bin/sh
# Sets up an example stack for demos: two neighbouring git repos,
# demo-notes (main, with the factory config) and notes-api. No customer data.
# Usage: examples/demo-setup.sh [parent folder]   (default: a temporary folder)
set -e
PARENT="${1:-$(mktemp -d)}"
commit() { git init -q -b main && git add -A && git -c user.name=demo -c user.email=demo@example.com commit -q -m "$1"; }

# Secondary repo: a small API, with a git-ignored .env.
mkdir -p "$PARENT/notes-api/src" && cd "$PARENT/notes-api"
echo ".env" > .gitignore
cat > src/server.ts <<'TS'
export const PORT = Number(process.env.PORT ?? 4000);
TS
commit "Example API"
echo "PORT=4000" > .env

# Main repo.
mkdir -p "$PARENT/demo-notes/.factory" "$PARENT/demo-notes/src" && cd "$PARENT/demo-notes"
cat > package.json <<'JSON'
{ "name": "demo-notes", "private": true, "type": "module", "scripts": { "test": "bun test" } }
JSON
cat > src/notes.ts <<'TS'
export interface Note { id: number; text: string }

export function addNote(notes: Note[], text: string): Note[] {
	return [...notes, { id: notes.length + 1, text }];
}
TS
cat > src/notes.test.ts <<'TS'
import { expect, test } from "bun:test";
import { addNote } from "./notes";

test("addNote adds a numbered note", () => {
	expect(addNote([], "milk")).toEqual([{ id: 1, text: "milk" }]);
});
TS
cat > .factory/config.yaml <<'YAML'
base_branch: main
specs_dir: specs/
repos:
  - path: .
  - path: ../notes-api
    copy: [.env]
YAML
cat > .factory/control.sh <<'SH'
#!/bin/sh
# Control script: must always pass.
set -e
bun test
SH
chmod +x .factory/control.sh
commit "Example project"
echo "$PARENT/demo-notes"
