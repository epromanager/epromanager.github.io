#!/bin/bash
# Panel plateforme E-Team Manager (Mac) : double-cliquer pour le lancer en local.
# Sert le dépôt sur 127.0.0.1 uniquement, jamais publié sur le site.
cd "$(dirname "$0")/../.." || exit 1
PORT=8790

if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3 n'est pas installé. Installez-le (https://www.python.org ou xcode-select --install) puis relancez."
  read -n 1 -s -r -p "Appuyez sur une touche pour fermer..."
  exit 1
fi

echo "Panel plateforme : http://localhost:${PORT}/tools/admin/"
echo "Pour arrêter : fermez cette fenêtre ou Ctrl+C."
( sleep 1 && open "http://localhost:${PORT}/tools/admin/" ) &
python3 -m http.server "$PORT" --bind 127.0.0.1
