#!/bin/sh
# Container start for @exam-sync/api: apply any pending database migrations, then start the API.
#
# `prisma migrate deploy` only applies migrations that are not yet recorded in the database (a no-op when it is up to
# date), never resets or edits data, and takes a database lock so two containers starting together can't both apply
# the same migration. If a migration fails, the container exits instead of starting the API against an old schema.
#
# Set RUN_MIGRATIONS=false where migrations are run separately (infra/docker/docker-compose.prod.yml has its own
# one-shot `migrate` job).
set -e

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "Applying database migrations..."
  /opt/prisma-cli/node_modules/.bin/prisma migrate deploy --schema /repo/packages/db/prisma/schema.prisma
fi

exec node dist/main.js
