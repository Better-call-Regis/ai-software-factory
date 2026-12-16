---

name: factory
description: Fait passer une demande de fonctionnalité par le processus factory, de la spec à la PR, en suivant le CLI `factory`. Utiliser quand le développeur tape /factory "<demande>", /factory init, demande de préparer un projet pour factory, ou de reprendre une tâche factory.
---

# factory

Le CLI `factory` tient le processus, l'état et les gates ; toi, tu exécutes les étapes. La suite vient toujours de `factory step` ou de `factory done` : ne saute pas d'étape et ne devine pas la suivante.

## Préparer un projet : `/factory init`

Lance `factory --init` (ou `factory --init --project` si le développeur veut la config dans `factory.yaml` à la racine). Le CLI renvoie un document `type: init` : suis-le étape par étape, en posant tes questions au développeur. Toute commande `factory` lancée dans un projet sans config renvoie ce même document : suis-le, puis reprends ce que tu faisais.

## Démarrer une tâche : `/factory "<demande>"`

1. Choisis un nom de branche court d'après la demande : `feat/<sujet>` pour une fonctionnalité, `fix/<sujet>` pour une correction (minuscules, tirets).
2. Lance `factory start "<demande>" --branch <nom>` depuis le repo du projet.
3. Si le CLI renvoie `type: init`, le projet n'a pas encore de config : fais l'init d'abord, puis relance `factory start`.

## La boucle

Chaque sortie de `factory` est un document Markdown avec un en-tête YAML. Lis l'en-tête, puis agis selon `type` :

| `type`    | Ce que tu fais                                                                                                                                                                                                                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `agent`   | Place-toi dans le worktree donné dans « Contexte », suis le rôle et le prompt de l'étape, lui-même ou par un sous-agent. Puis lance `factory done`.                                                                                                                                                                      |
| `script`  | Lance `factory done` tout de suite : le CLI lance le script lui-même.                                                                                                                                                                                                                                                    |
| `reviews` | Pour chaque review agent listée (par exemple `/code-review high`), lance la commande dans le worktree et écris son rapport à l'endroit indiqué, avec un en-tête YAML `verdict: pass` s'il n'y a rien à corriger, `verdict: fail` sinon. Puis lance `factory done` : le CLI lance les reviews script et lit tes verdicts. |
| `human`   | Présente au développeur le livrable de l'étape précédente (spec, plan ou plan de test) et attends sa réponse. Il valide : `factory approve`. Il fait des retours : `factory feedback "<retours>"`. Au test humain, choisis la destination : `--goto build` pour un bug, `--goto spec` pour un amendement.                |

Recommence avec la sortie suivante jusqu'à `status: done`.

- Si l'en-tête contient `report`, corrige d'abord chaque point du rapport : c'est la raison du retour.
- Si l'étape montre « Retours du développeur », traite-les en priorité.
- Si `status: blocked`, montre au développeur le récap des reviews en échec et demande-lui s'il continue. S'il continue : `factory approve`. Sinon, arrête-toi là.
- À l'étape `pr`, ouvre une PR par repo listé dans « Repos modifiés », vers la branche d'origine indiquée, avec tes propres outils (par exemple `gh pr create`). Chaque PR donne les liens des autres. Puis lance `factory done --pr <adresse> --pr <adresse>`, dans l'ordre de la liste.
- Quand la tâche est terminée, donne au développeur les liens des PR.

## Reprendre une tâche

Après une session fermée : `factory status` liste les tâches en cours, puis `factory step --branch <nom>` redonne l'étape où la tâche s'est arrêtée. `factory step` ne modifie rien : appelle-le autant que nécessaire.

## Règles

- Travaille dans les worktrees de la tâche, jamais dans les repos d'origine. Une tâche peut avoir un worktree par repo de la stack : ils sont listés dans « Contexte ».
- Tu peux lancer les tests pendant le build, mais c'est `factory done` qui décide si le contrôle passe.
- Si le CLI renvoie une erreur, lis le message et corrige la cause ; ne contourne pas le processus.
