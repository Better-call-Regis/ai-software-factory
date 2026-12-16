---

name: factory
description: Fait passer une demande de fonctionnalité par le processus factory, de la spec à la PR, en suivant le CLI `factory`. Utiliser quand le développeur tape /factory "<demande>", /factory init, ou demande de reprendre une tâche factory.
---

# factory

Le CLI `factory` tient le processus, l'état et les gates ; toi, tu exécutes les étapes. La suite vient toujours de `factory step` ou de `factory done` : ne saute pas d'étape et ne devine pas la suivante.

## Démarrer une tâche : `/factory "<demande>"`

1. Choisis un nom de branche court d'après la demande : `feat/<sujet>` pour une fonctionnalité, `fix/<sujet>` pour une correction (minuscules, tirets).
2. Lance `factory start "<demande>" --branch <nom>` depuis le repo du projet.
3. Si le CLI répond qu'aucune config n'existe, propose au développeur de lancer `factory --init`.

## La boucle

Chaque sortie de `factory` est un document Markdown avec un en-tête YAML. Lis l'en-tête, puis agis selon `type` :

| `type`    | Ce que tu fais                                                                                                                                                                                                                                                                                            |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agent`   | Place-toi dans le worktree donné dans « Contexte », suis le rôle et le prompt de l'étape, lui-même ou par un sous-agent. Puis lance `factory done`.                                                                                                                                                       |
| `script`  | Lance `factory done` tout de suite : le CLI lance le script lui-même.                                                                                                                                                                                                                                     |
| `reviews` | Lance `factory done` : le CLI lance les reviews. Si l'étape te demande la review IA, lance la commande indiquée et dépose son rapport comme demandé.                                                                                                                                                      |
| `human`   | Présente au développeur le livrable de l'étape précédente (spec, plan ou plan de test) et attends sa réponse. Il valide : `factory approve`. Il fait des retours : `factory feedback "<retours>"`. Au test humain, choisis la destination : `--goto build` pour un bug, `--goto spec` pour un amendement. |

Recommence avec la sortie suivante jusqu'à `status: done`.

- Si l'en-tête contient `report`, corrige d'abord chaque point du rapport : c'est la raison du retour.
- Si `status: blocked`, montre au développeur le récap des reviews en échec et demande-lui s'il continue.
- Quand la tâche est terminée, donne au développeur les liens des PR.

## Reprendre une tâche

Après une session fermée : `factory status` liste les tâches en cours, puis `factory step --branch <nom>` redonne l'étape où la tâche s'est arrêtée. `factory step` ne modifie rien : appelle-le autant que nécessaire.

## Règles

- Travaille dans les worktrees de la tâche, jamais dans le repo principal.
- Tu peux lancer les tests pendant le build, mais c'est `factory done` qui décide si le contrôle passe.
- Si le CLI renvoie une erreur, lis le message et corrige la cause ; ne contourne pas le processus.
