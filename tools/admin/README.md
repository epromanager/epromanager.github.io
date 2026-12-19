# Panel plateforme (local, non publié)

Panel réservé à l'équipe E-Team Manager : structures inscrites, équipes, membres, offres,
messages ciblés et notes de version. Il n'est **pas** copié sur le site (le dossier `tools/`
n'est pas dans la liste du déploiement).

## Lancer

Windows : double-cliquez sur `Lancer-panel.bat (Windows) ou Lancer-panel.command (Mac, double-clic)`.
Sinon, depuis la racine du dépôt :

```
python3 -m http.server 8790
```

puis ouvrez http://localhost:8790/tools/admin/

Connexion avec l'e-mail et le mot de passe de votre compte E-Team Manager.
Seuls les comptes présents dans `platform_staff` ont accès : toutes les actions sont
vérifiées côté base (fonctions `staff_*`), la clé utilisée est la clé publique.

Pour viser la base locale de développement, servez le dépôt avec `dev/server.mjs`
et ouvrez http://127.0.0.1:8787/tools/admin/
