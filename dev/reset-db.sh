#!/usr/bin/env bash
# Recrée la base locale de test et applique les migrations (dev uniquement)
set -e
P="psql -h ${PGHOST:-/tmp} -p ${PGPORT:-54322} -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "DROP DATABASE IF EXISTS ${DB:-etm}" -c "CREATE DATABASE ${DB:-etm}" >/dev/null
for f in supabase/tests/00_local_stub.sql supabase/migrations/*.sql; do $P -d ${DB:-etm} -f "$f"; done
