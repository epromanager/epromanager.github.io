#!/usr/bin/env bash
# Lance les tests de sécurité sur une base locale fraîche (dev uniquement)
set -e
cd "$(dirname "$0")/.."
./dev/reset-db.sh 2>/dev/null
psql -h ${PGHOST:-/tmp} -p ${PGPORT:-54322} -U postgres -d ${DB:-etm} -v ON_ERROR_STOP=1 -qtA -f supabase/tests/security.test.sql 2>&1 \
  | grep -v '^$' | sed -E 's/^psql:[^:]+:[0-9]+: //'
