#!/bin/sh
# Vercel build for the API (Root Directory = apps/api). Runs from the monorepo root.
set -e
cd ../..
npm run build:api

# Apply pending migrations on production deploys only (never from preview builds), over a direct/session connection:
# Prisma migrate cannot run through the transaction pooler (port 6543) that DATABASE_URL uses at runtime.
if [ "$VERCEL_ENV" = "production" ] && [ -n "$MIGRATE_DATABASE_URL" ]; then
  echo "Applying database migrations..."
  DATABASE_URL="$MIGRATE_DATABASE_URL" CHECKPOINT_DISABLE=1 npx prisma migrate deploy --schema packages/db/prisma/schema.prisma
else
  echo "Skipping migrations (VERCEL_ENV=$VERCEL_ENV, MIGRATE_DATABASE_URL set: $([ -n "$MIGRATE_DATABASE_URL" ] && echo yes || echo no))"
fi

# Vercel needs a non-empty static output folder even though every request is served by the function. A robots.txt
# keeps search engines off the API (static files are served before the rewrite to the function).
mkdir -p apps/api/public
printf 'User-agent: *\nDisallow: /\n' > apps/api/public/robots.txt
