# factory

CLI TypeScript sur Bun. La spec et le plan de dev v0.1 sont dans un Claude Doc (lien dans le README de l'équipe).

## Règles

- TDD : écrire le test, le voir échouer, puis écrire le code. Pas de code sans test qui le couvre.
- Avant de rendre la main : `bun test`, `bun run lint`, `bun run typecheck` doivent passer.
- Messages du CLI en français, lisibles par un développeur et par l'agent ; une erreur nomme le fichier en cause.
- Les sorties de commande pour l'agent sont en Markdown avec en-tête YAML (`src/output.ts`), sans option `--json`.
- Les tests d'intégration créent leurs dossiers dans un répertoire temporaire et passent `FACTORY_HOME` : ils ne touchent jamais `~/.factory`.
- Aucune donnée client dans le repo, ni dans les fixtures ni dans le projet d'exemple.
