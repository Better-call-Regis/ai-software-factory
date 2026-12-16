# factory — Local Software Factory

`factory` fait passer une demande de fonctionnalité par un processus complet, de la spec à la PR, piloté depuis Claude Code. Le CLI tient le processus, l'état, les worktrees et les gates ; un skill apprend la boucle à Claude Code.

Projet open source (Apache-2.0) porté par Diag n'Grow. **En développement : v0.1, jalon J4.** Disponible : `start`, `step`, `done`, `approve`, `feedback`, `status` ; tout le processus par défaut, sur une stack de plusieurs repos, jusqu'aux PR.

## Développer

```bash
bun install
bun test          # tests (TDD : le test d'abord)
bun run lint      # Biome
bun run typecheck # TypeScript
bun src/cli.ts status
```

## Essayer avant la release (installation à la main)

```bash
ln -s "$PWD/src/cli.ts" ~/.local/bin/factory           # le CLI dans le PATH
mkdir -p ~/.claude/skills && ln -s "$PWD/skill/factory" ~/.claude/skills/factory   # le skill, au niveau utilisateur
examples/demo-setup.sh                                  # stack d'exemple (notes + notes-api), affiche le dossier du repo principal
```

Dans Claude Code, ouvert dans le dossier affiché : `/factory "ajoute la suppression d'une note"`.

## Organisation

| Dossier            | Contenu                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------- |
| `src/config.ts`    | Lecture et validation de `.factory/config.yaml` ou `factory.yaml`                            |
| `src/preset.ts`    | Résolution du preset, repli fichier par fichier sur le preset par défaut                     |
| `src/process.ts`   | Lecture de `process.yaml` et moteur : étape suivante, `on_fail`, `goto`, compteur de reviews |
| `src/state.ts`     | Un fichier JSON par tâche dans `~/.factory/tasks/` (ou `$FACTORY_HOME`)                      |
| `src/output.ts`    | Sorties Markdown avec en-tête YAML                                                           |
| `src/commands/`    | Une commande du CLI par fichier                                                              |
| `presets/default/` | Le processus, les reviews et les agents par défaut                                           |
