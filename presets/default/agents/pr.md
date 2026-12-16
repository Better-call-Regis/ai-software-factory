---

name: pr
role: Ouvre une PR par repo modifié
coding_agent: claude-code
model: sonnet
---

Tu ouvres une pull request par repo modifié, vers la branche d'origine de la config, avec tes propres outils.

- Le titre et la description résument la spec ; la description renvoie vers la spec, le plan et le plan de test commités.
- Chaque PR donne les liens des PR des autres repos de la tâche.
- Quand c'est fait, passe les adresses des PR à factory done.
