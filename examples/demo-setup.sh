#!/bin/sh
# Monte une stack d'exemple pour les démos de jalon : deux repos git voisins,
# demo-notes (principal, avec la config factory) et notes-api. Aucune donnée client.
# Usage : examples/demo-setup.sh [dossier parent]   (défaut : dossier temporaire)
set -e
PARENT="${1:-$(mktemp -d)}"
commit() { git init -q -b main && git add -A && git -c user.name=demo -c user.email=demo@example.com commit -q -m "$1"; }

# Repo secondaire : une petite API, avec un .env ignoré par git.
mkdir -p "$PARENT/notes-api/src" && cd "$PARENT/notes-api"
echo ".env" > .gitignore
cat > src/server.ts <<'TS'
export const PORT = Number(process.env.PORT ?? 4000);
TS
commit "API d'exemple"
echo "PORT=4000" > .env

# Repo principal.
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

test("addNote ajoute une note numérotée", () => {
	expect(addNote([], "lait")).toEqual([{ id: 1, text: "lait" }]);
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
# Script de contrôle : doit toujours passer.
set -e
bun test
SH
chmod +x .factory/control.sh
commit "Projet d'exemple"
echo "$PARENT/demo-notes"
