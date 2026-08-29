# Release safety

Use this note for migrations, environment/bootstrap changes, deployment work, secrets
or any action that can alter durable data or a live environment.

## Approval boundaries

Do not deploy, rotate or expose secrets, modify production environment variables,
apply production migrations, purge merchant data or perform destructive database
operations without explicit approval for that action and target.

Do not commit private keys or credentials. Keep example environment files synthetic and
document variable names without copying live values.

## Migrations and persistence

- Prefer additive, forward-safe migrations.
- Preserve immutable commercial history, idempotency receipts and referential
  integrity.
- Resolve the exact target environment before any data-changing command.
- Never add an in-memory fallback for production authority or persistence failures.
- Fail closed when production/preview environment identity is missing or ambiguous.
- Treat rollback and data migration as separate, explicit plans when a schema change is
  not safely reversible.

## Release evidence

Before a release-affecting handoff, state the files changed, checks run, migration and
rollback implications, required configuration, and anything not verified. Do not
silently deploy or commit as part of an implementation task.
