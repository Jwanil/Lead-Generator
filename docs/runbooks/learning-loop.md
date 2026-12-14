# Learning loop runbook

The learning loop trains a logistic regression on closed leads and ships it only if it is
better calibrated than the rule scores. Until then, rule scoring is the only scorer.

## When training switches on

- Training needs at least 200 closed leads (`MIN_CLOSED_LEADS`). Closed means `won` (label 1)
  or `lost` (label 0). Disqualified leads and losses with reason `unsubscribed` or
  `complaint` are excluded. A lead also needs saved `score_explanation.features`.
- Below 200, the weekly `train_model` job writes only a `weekly_report` row
  `{ kind: 'train_model', payload: { closed, needed } }` and changes nothing else.
- Check progress any time: `pnpm learning:train --dry-run` (writes nothing).

## Reading the comparison

The dry run prints a table of model vs rules on a stratified 20% holdout (seed 42):

- Brier: mean squared error of the probability. Lower is better.
- ECE: expected calibration error over 10 bins. Lower is better.
- AUC: ranking quality. Higher is better. Informational, not part of the ship rule.
- n: holdout size.

## Ship rule

The model ships (status `active`) only if `model.brier <= rules.brier - 0.005` and
`model.ece <= rules.ece`. Otherwise it is stored as `rejected`, the active model is left
alone, and nothing is rescored. When a model ships, the previous active version becomes
`candidate` and every open lead gets a `score` job with trigger `config_changed`.

## Roll back

Rule scoring is always the fallback: the score worker uses a model only when a row with
status `active` exists.

- Back to rules: `update conversion_model set status = 'rejected' where status = 'active';`
- Back to a previous version:
  `update conversion_model set status = 'candidate' where status = 'active';`
  then `update conversion_model set status = 'active' where version = <n>;`
- Then rescore open leads (re-run a `config_changed` rescore from the dashboard or queue
  `score` jobs with trigger `config_changed`).
