#!/bin/sh
# Monte un projet d'exemple pour les démos de jalon : un petit repo git avec sa config factory.
# Aucune donnée client. Usage : examples/demo-setup.sh [dossier]   (défaut : dossier temporaire)
set -e
DIR="${1:-$(mktemp -d)/demo-notes}"
mkdir -p "$DIR/.factory" "$DIR/src"
cd "$DIR"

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
YAML
cat > .factory/control.sh <<'SH'
#!/bin/sh
# Script de contrôle : doit toujours passer.
set -e
bun test
SH
chmod +x .factory/control.sh

git init -q -b main
git add -A
git -c user.name=demo -c user.email=demo@example.com commit -q -m "Projet d'exemple"
echo "$DIR"
