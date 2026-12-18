# E-Team Manager

Plateforme web de gestion de structures esport, sur le modèle de la plateforme Kensei :

- **Panel admin** (propriétaire, admins, rôles avec droits) : vue d'ensemble, équipes, membres & accès, invitations, rôles & droits, planning global, disponibilités, événements, stats comparées, tâches, documents, paramètres, journal d'activité.
- **Espace privé par équipe** : accueil (annonce épinglée), planning, disponibilités, compositions, pools, statistiques, coaching, effectif, gestion de l'équipe, tâches, documents.
- Un joueur n'a accès qu'à ses équipes. Le manager d'une équipe peut inviter dans son équipe.
- 7 jeux spécialisés (postes, maps, personnages, rangs, éditeur de compositions) : League of Legends, Valorant, Counter-Strike 2, Overwatch 2, Rainbow Six Siege, Apex Legends, Rocket League. Catalogue dans `tools/games.py`.
- **Import de parties** : replay LoL `.rofl` (parties personnalisées comprises), JSON API Riot / client LoL, JSON Valorant (HenrikDev, API Riot), JSON r6-dissect (R6), ballchasing / rrrocket (Rocket League), tableau CSV pour tous les jeux → tableau de scores et statistiques par joueur.
- **Rangs synchronisés** (comme Kensei) : LoL (API Riot), Valorant (HenrikDev), CS2 (FACEIT), Overwatch 2 (OverFast), Apex (Apex Legends Status) + Multi OP.GG et liens tracker.
- **Discord** : bot ajouté par la structure, rappels d'événements avec boutons Présent / En retard / Absent, relances des convoqués sans réponse, annonces, rappel hebdomadaire des disponibilités, commandes /planning /dispos /lier.
- **Convocations** : chaque événement convoque le roster ; chacun répond présent, en retard ou absent (raison visible du staff seulement). Le staff voit les dispos de chaque convoqué en créant l'événement, relance les retardataires, pointe les présences ; un changement d'horaire remet les réponses à zéro et prévient tout le monde. Fiabilité par joueur dans les statistiques.
- **Notifications** dans l'application (cloche), réglables par chacun.
- **Mon compte** : profil, comptes de jeu, connexions (Discord), notifications, préférences (langue, fuseau, format horaire, affichage compact, animations réduites), sécurité (A2F, mot de passe, sessions), données (export JSON, demande de suppression).
- **Aide & support** : centre d'aide (FAQ avec recherche), demandes au support (tickets avec fil de discussion, statut, note), idées avec votes ; **file du support** pour l'équipe E-Team Manager (notes internes, priorité, contexte technique).
- **Offre & usage** : offres mensuelles / annuelles, comparatif détaillé, facturation (prête, désactivée).

- Front : HTML + JavaScript (modules ES), sans étape de build. Hébergeable sur n'importe quel hébergement statique (GitHub Pages par défaut).
- Back : Supabase (Postgres + RLS, Auth avec double authentification TOTP, une Edge Function pour les e-mails d'invitation).
- Langues : anglais et français, ajout d'une langue = un fichier JSON (voir plus bas).
- Paywall : prévu mais désactivé. Tout est gratuit tant que `app_settings.billing.paywall_enabled` vaut `false`.

## Arborescence

```
index.html, fr/, games/   Pages publiques : accueil, pages par jeu, mentions légales, CGU, confidentialité,
                          sitemap.xml et llms.txt, toutes générées par tools/build-landing.py
tools/legal.json          Identité de l'éditeur (mentions légales, CGU, confidentialité)
google*.html              Fichier de validation Google Search Console : ne pas supprimer
app/index.html           Application (route /app/)
js/                      Code de l'application (core/, views/, data/ = FAQ et version, vendor/supabase.js)
css/app.css, site.css    Styles application / pages publiques
i18n/                    Traductions + languages.json
supabase/migrations/     Schéma, sécurité, données de base (à exécuter dans l'ordre)
supabase/functions/      Edge Functions (invitations, rangs, Discord)
supabase/setup/          Planification des rappels Discord (pg_cron)
supabase/dist/           Edge Functions en un seul fichier (déploiement depuis le tableau de bord)
dev/server.mjs           Serveur local de test (base embarquée)
supabase/tests/          Tests de sécurité SQL (190 assertions)
tools/games.py           Catalogue des jeux (personnages, maps, rangs…) → régénère le seed
robots.txt, sitemap.xml, llms.txt, pricing.md   Référencement et assistants IA
```

## Essayer en local (sans Supabase)

Prérequis : [Node.js](https://nodejs.org) 20 ou plus.

- Windows : double-cliquer sur `Lancer-E-Team-Manager.bat` (installe les dépendances la première fois, puis ouvre le navigateur).
- Ailleurs : `npm install` puis `npm start`, et ouvrir http://127.0.0.1:8787/app/

La base est embarquée (PGlite, dans `.local-data/`) avec exactement les mêmes migrations et règles de sécurité que Supabase. Créez un compte depuis l'écran d'inscription (pas d'e-mail réel en local). Les images des jeux viennent des CDN officiels (Internet requis). En local, la lecture des rangs et Discord sont **simulés**. Pour repartir de zéro : supprimer le dossier `.local-data/`.

## Mise en place

### 1. Supabase

1. Créer un projet (région UE recommandée).
2. SQL Editor : exécuter dans l'ordre les 9 fichiers de `supabase/migrations/` (`…000100_core` → `…000900_presence_support`). `…000500_storage` crée le bucket public `logos` (logos ; 1 Mo max, PNG/JPG/WebP) et ses règles d'écriture.
   Ou avec la CLI : `supabase link --project-ref <ref>` puis `supabase db push`.
3. Authentication → Sign In / Providers → Email : activé, « Confirm email » activé.
4. Authentication → Multi-Factor : TOTP activé (« Enabled »).
5. Authentication → URL Configuration :
   - Site URL : `https://<votre-site>/app/`
   - Redirect URLs : `https://<votre-site>/app/**`
6. Authentication → Attack Protection : activer la protection CAPTCHA si souhaité, garder les limites de débit par défaut.
7. (Recommandé) Authentication → SMTP : brancher un vrai fournisseur (Resend, Postmark…). L'expéditeur par défaut de Supabase est limité à quelques e-mails par heure.
8. Équipe support (qui répond aux tickets et gère les idées) : après avoir créé votre compte dans l'application, exécuter dans le SQL Editor
   `insert into platform_staff (user_id) select id from auth.users where email = 'vous@exemple.com';`
   Ces comptes voient « File du support » dans Aide & support. Personne ne peut s'y ajouter depuis l'application.

### Sans terminal : déployer depuis le tableau de bord

**Déploiement automatique** : avec le secret GitHub `SUPABASE_ACCESS_TOKEN` (jeton personnel Supabase), le workflow `supabase-functions.yml` redéploie les fonctions à chaque modification de `supabase/functions`.

**Déploiement manuel** : `supabase/dist/<fonction>.ts` contient chaque Edge Function en un seul fichier (dossier `_shared` inclus, généré par esbuild). Dans Supabase → Edge Functions → Deploy a new function → Via Editor : nommer la fonction comme le fichier, coller son contenu, déployer, puis désactiver « Verify JWT » dans ses réglages. Les secrets se règlent dans Edge Functions → Secrets.

### 2. Edge Function d'invitation par e-mail

```bash
supabase functions deploy send-invitation --no-verify-jwt   # la fonction vérifie elle-même l'utilisateur
supabase secrets set SITE_URL=https://<votre-site> MAIL_FROM="E-Team Manager <noreply@votre-domaine>"
# Optionnel : envoi via Resend au lieu de l'e-mail Supabase
supabase secrets set RESEND_API_KEY=re_xxx
```

Sans cette fonction, les invitations par lien fonctionnent quand même ; seul le bouton « Envoyer par e-mail » échoue.

### 2 bis. Rangs synchronisés (fonction account-sync)

```bash
supabase functions deploy account-sync --no-verify-jwt
supabase secrets set RIOT_API_KEY=RGAPI-…          # League of Legends (developer.riotgames.com)
supabase secrets set HENRIK_API_KEY=HDEV-…         # Valorant (api.henrikdev.xyz)
supabase secrets set FACEIT_API_KEY=…              # Counter-Strike 2 (developers.faceit.com)
supabase secrets set APEX_STATUS_API_KEY=…         # Apex Legends (apexlegendsapi.com)
supabase secrets set EXTRA_ORIGINS=http://127.0.0.1:8787   # facultatif : autres origines autorisées
```

Overwatch 2 (OverFast) n'a pas besoin de clé. Sans clé, le jeu concerné garde le rang saisi à la main. Le panneau Admin → Intégrations montre quelles sources sont actives.

### 2 ter. Discord

1. https://discord.com/developers/applications → New Application. Noter l'**Application ID** (= Client ID, public), la **Public Key**, puis onglet OAuth2 : **Client Secret** ; onglet Bot : **Reset Token**.
2. OAuth2 → Redirects : ajouter `https://<ref>.supabase.co/functions/v1/discord-oauth`.
3. General Information → Interactions Endpoint URL : `https://<ref>.supabase.co/functions/v1/discord-interactions` (après le déploiement ci-dessous).
4. Déployer :
   ```bash
   supabase functions deploy discord-oauth --no-verify-jwt
   supabase functions deploy discord-interactions --no-verify-jwt
   supabase functions deploy discord-notify --no-verify-jwt
   supabase functions deploy discord-api --no-verify-jwt
   supabase secrets set DISCORD_CLIENT_ID=… DISCORD_CLIENT_SECRET=… DISCORD_BOT_TOKEN=… DISCORD_PUBLIC_KEY=…
   ```
   Commandes slash : un membre de l'équipe E-Team Manager (`platform_staff`) clique « Enregistrer les commandes du bot » dans Admin → Intégrations (ou `npm run discord:commands` avec le jeton).
5. Exécuter `supabase/setup/discord-cron.sql` dans le SQL Editor (remplacer `<PROJET>`) : active `pg_cron` et `pg_net`, génère le secret du cron dans le coffre (Vault) et planifie l'envoi toutes les 5 minutes. Aucun secret à copier.
6. Variable GitHub `DISCORD_CLIENT_ID` (voir plus bas) : active le bouton « Ajouter à Discord » (Admin → Intégrations) et « Relier mon compte Discord » (Mon compte → Connexions).
7. Les boutons Présent / En retard / Absent des messages du bot passent par `discord-interactions` : rien d'autre à configurer, il faut seulement que le joueur ait relié son compte.

### 3. GitHub Pages

1. Settings → Pages → Source : **GitHub Actions**.
2. Settings → Secrets and variables → Actions :
   - Secrets : `SUPABASE_URL`, `SUPABASE_ANON_KEY` = la clé **publishable** (`sb_publishable_…`) ou, sur un ancien projet, la clé `anon`. Publique par conception ; le workflow refuse une clé secrète.
   - Variables : `SITE_URL` (ex. `https://emanager.github.io` ou `https://compte.github.io/e-team-manager`, sans `/` final), `CONTACT_EMAIL` (adresse affichée sur la page de confidentialité) et, si Discord est utilisé, `DISCORD_CLIENT_ID`.
3. Pousser sur `main` : `.github/workflows/deploy.yml` remplace les valeurs `__SITE_URL__`, `__SUPABASE_URL__`, `__SUPABASE_ANON_KEY__` et publie.

Les chemins sont tous relatifs : le site fonctionne aussi bien à la racine d'un domaine que dans un sous-dossier.

Clés Supabase : les nouveaux projets n'ont plus de clés `anon` / `service_role` (remplacées par publishable / secret). Les fonctions lisent les nouvelles clés si elles existent, sinon les anciennes. La vérification JWT de la passerelle ne comprend que les anciennes clés : toutes les fonctions sont donc déployées avec `--no-verify-jwt` et vérifient elles-mêmes l'utilisateur (ou le secret du cron).

## Sécurité

- Toutes les tables sont en RLS. Les droits sont calculés par `has_perm(org, perm, team)` côté base, jamais seulement dans l'interface.
- Propriétaire : tout. Admin : tout sauf facturation et suppression. Rôles personnalisés : liste de permissions, éventuellement limitée à certaines équipes. Rôles d'équipe (joueur, coach, analyste, manager…) : droits implicites sur leur équipe seulement.
- Double authentification : quand un membre a activé TOTP, une session non vérifiée (aal1) ne voit plus rien de ses structures. Le propriétaire peut exiger la 2FA pour tous ceux qui gèrent (`require_mfa`).
- Invitations : jeton aléatoire de 244 bits, seule son empreinte SHA-256 est stockée ; expiration, nombre d'utilisations, verrouillage à une adresse e-mail, révocation.
- Application : CSP stricte (`script-src 'self'`), aucune ressource tierce, supabase-js embarqué et figé (2.120.0).
- `_headers` : en-têtes supplémentaires si vous passez sur Cloudflare Pages ou Netlify.

Tests de sécurité (Postgres local avec un stub des schémas Supabase) :

```bash
dev/test-db.sh        # recrée la base locale et lance supabase/tests/security.test.sql
```

## Paywall

- `plans` : free / pro / organization avec `limits` (teams, members…) et `features` (branding, …).
- `has_feature(org, key)` et `check_limit(org, key, count)` ne bloquent rien tant que `paywall_enabled` est `false`.
- Pour l'activer plus tard : brancher un paiement (fonction `create-checkout` attendue par `js/core/billing.js`), puis
  `update app_settings set value = jsonb_set(value, '{paywall_enabled}', 'true') where key = 'billing';`

## Mettre à jour un jeu (nouveau personnage, nouvelle map)

1. Modifier `tools/games.py`, puis `python3 tools/games.py` (réécrit le bloc « Jeux » du seed).
2. Exécuter ce bloc dans le SQL Editor : il met à jour les jeux existants sans toucher aux données.

## Ajouter une langue

1. Copier `i18n/en.json` vers `i18n/<code>.json` et traduire.
2. Ajouter `{ "code": "<code>", "name": "<Nom>" }` dans `i18n/languages.json`.

Pour les pages publiques : modifier `COPY` / `GAMECOPY` dans `tools/build-landing.py` (ou `tools/legal.json` pour l'éditeur), puis relancer `python3 tools/build-landing.py` : le sitemap et llms.txt sont régénérés avec les pages.

## Avant d'ouvrir au public

- [ ] Définir la variable `CONTACT_EMAIL` (page de confidentialité).
- [ ] Brancher un SMTP réel dans Supabase.
- [ ] Déclarer le site dans Google Search Console et Bing Webmaster Tools, y soumettre `sitemap.xml`.
