#!/usr/bin/env python3
"""
Génère les pages publiques statiques (landing FR + EN, confidentialité) à partir
d'un seul contenu, pour garder les deux langues alignées.

    python3 tools/build-landing.py

__SITE_URL__ est remplacé au déploiement par l'adresse réelle du site
(voir .github/workflows/deploy.yml). Ajouter une langue : copier un bloc de COPY.
"""
import html, json, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = '__SITE_URL__'
LANGS = {'en': '', 'fr': 'fr/'}          # chemin de chaque langue
UPDATED = '2026-12-14'

GAMES = [('League of Legends', '#C89B3C'), ('Valorant', '#FF4655'), ('Counter-Strike 2', '#F2A93B'), ('Overwatch 2', '#F99E1A'),
         ('Rainbow Six Siege', '#4A90D9'), ('Apex Legends', '#DA292A'), ('Rocket League', '#0E86F2')]

COPY = {
 'en': {
  'title': 'E-Team Manager — Free esports team management for organizations',
  'desc': 'Run your esports organization in one place: rosters per game, scrim schedule, player availability, compositions, match stats, staff roles and secure invitations. Free during early access.',
  'nav': [('features', 'Features'), ('roles', 'Roles'), ('security', 'Security'), ('pricing', 'Pricing'), ('faq', 'FAQ')],
  'login': 'Log in', 'cta': 'Create your organization', 'cta_free': 'Free during early access — no card required.',
  'h1': 'Run every roster of your esports organization from one place.',
  'lead': 'E-Team Manager is a free web platform for esports organizations. The owner creates the organization and one team per game. Each team gets its own private space for planning, availability, compositions, pools, stats and coaching, while the staff runs everything from an admin panel.',
  'games_label': 'Built for the way each game is played:',
  'steps_title': 'From sign-up to first scrim in three steps',
  'steps': [('Create your organization', 'Name it, pick your colors and the games you compete in. One team is created per game.'),
            ('Invite players and staff', 'Generate a link for a role and specific teams, or reserve it for one email address. People join the right teams as soon as they accept.'),
            ('Plan and play', 'Schedule scrims and official matches, collect answers and availability, record results and watch the stats build up.')],
  'features_title': 'Everything a roster needs between two matches',
  'features': [
   ('dashboard', 'A private space for every team', 'Players only see their own team: its planning, availability, compositions, pools, stats, coaching, tasks and documents. Managers pin announcements and keep private notes.', ['Call-ups with going / maybe / can\'t go answers', 'Pinned announcement on the team home', 'Tasks and documents private to the team']),
   ('availability', 'Availability and best slot finder', 'Players paint their week in a few seconds. Managers see a heat map of the whole roster and the time slots where the full lineup is available, then schedule straight from there.', ['Hour-by-hour weekly grid', 'Best slots ranked by available players', 'Copy last week in one click']),
   ('compositions', 'Compositions made for each game', 'Pick champions, agents, heroes, operators or legends position by position, with alternatives and bans. LoL handles blue and red side, R6 an attack and a defense lineup, CS2 positions on T and CT side.', ['Character library filtered by role', 'Notes per tab: game plan, sides, utility', 'Pools S / A / B / C for every player']),
   ('stats', 'Stats and coaching', 'Record scrims and official matches, read win rates by map, side and composition, and follow up with VOD reviews and goals for each player.', ['Placement and kills for Apex', 'Goals the player marks as done', 'Attendance and answer rates']),
   ('overview', 'An admin panel for the staff', 'The owner and admins see every team at a glance, what needs attention, the global planning, compared stats, and manage members, invitations and permissions.', ['Teams without manager or incomplete rosters flagged', 'Custom roles limited to some teams', 'Activity log of every change']),
  ],
  'roles_title': 'Who can do what',
  'roles_lead': 'Permissions are checked by the database on every request, not only hidden in the interface. Owners can also create custom roles and limit them to some teams.',
  'roles_cols': ['', 'Owner', 'Admin', 'Team manager', 'Coach / analyst', 'Player'],
  'roles_rows': [('Edit organization, billing, deletion', 'yes', 'partial', 'no', 'no', 'no'),
                 ('Invite members and change roles', 'yes', 'yes', 'no', 'no', 'no'),
                 ('Manage the team roster', 'yes', 'yes', 'own', 'no', 'no'),
                 ('Schedule events and record attendance', 'yes', 'yes', 'own', 'own', 'no'),
                 ('Compositions and match results', 'yes', 'yes', 'own', 'own', 'no'),
                 ('See the team space and answer call-ups', 'yes', 'yes', 'own', 'own', 'own')],
  'roles_legend': {'yes': 'All teams', 'own': 'Own teams', 'partial': 'Everything except billing and deletion', 'no': 'No'},
  'security_title': 'Built so each organization only ever sees its own data',
  'security': [('Isolation in the database', 'Every table is protected by row-level security policies: a request from one organization can never read or change another organization\'s data, even through the API.'),
               ('Two-factor authentication', 'Members can protect their account with an authenticator app. Owners can require it for everyone who manages the organization.'),
               ('Invitations that can\'t be guessed', 'Invitation links carry a random token that is stored only as a hash, expire automatically, can be limited in uses and revoked at any time.'),
               ('No third-party scripts', 'The app loads no tracker, no ad script and no external font. Everything is served from the site itself.')],
  'pricing_title': 'Pricing',
  'pricing_lead': 'E-Team Manager is free during early access, with every feature included and no limit on teams or members. Paid plans for larger organizations will come later; existing organizations will be told before anything changes.',
  'pricing_items': ['Unlimited teams and members during early access', 'Schedule, availability, compositions and stats', 'Custom roles and team-limited permissions', 'Two-factor authentication and activity log'],
  'faq_title': 'Questions',
  'faq': [
   ('What is E-Team Manager?', 'E-Team Manager is a web platform for managing esports organizations. It gathers rosters for several games, the schedule of scrims and matches, player availability, compositions, match statistics, tasks, documents and staff permissions in one shared space.'),
   ('Is E-Team Manager free?', 'Yes. During early access every feature is free, with no limit on teams or members and no payment card required.'),
   ('Which games are supported?', 'League of Legends, Valorant, Counter-Strike 2, Overwatch 2, Rainbow Six Siege, Apex Legends and Rocket League. Each one has its own positions, maps, characters, ranks and composition editor.'),
   ('How do I invite players to a specific team?', 'Create an invitation, pick the role and the teams the person should join, and share the link. You can reserve a link for one email address, limit how many times it can be used and how long it stays valid.'),
   ('Can a player see the other teams of the organization?', 'No. A player only sees the teams they belong to, and only the members of those teams. The admin panel is reserved for the organization roles that have permissions.'),
   ('How does the best slot finder work?', 'Each player fills their weekly availability hour by hour. For a team, E-Team Manager counts available players for every hour and lists the time ranges where the full lineup, or most of it, can play.'),
   ('Can I manage several organizations?', 'Yes. One account can own or join several organizations and switch between them from the left rail.'),
   ('Is my data secure?', 'Data is isolated per organization by database policies, accounts can use two-factor authentication, and invitation tokens are stored only as hashes. Members can leave an organization and owners can delete theirs at any time.'),
  ],
  'final_title': 'Give your rosters one home.', 'final_text': 'Set up your organization in two minutes.',
  'footer_privacy': 'Privacy', 'footer_lang': 'Français', 'updated': 'Updated',
  'alt': {'planning': 'Weekly schedule with scrims and official matches for two teams', 'availability': 'Team availability heat map with the best time slots of the week',
          'stats': 'Match history and win rate by map and side for a Valorant team', 'members': 'Team roster with game IDs, ranks and pools', 'dashboard': 'Team home with pinned announcement, upcoming call-ups and roster',
          'compositions': 'Valorant composition editor with agent library, alternatives and notes', 'overview': 'Admin overview with every team and the points to handle'},
  'privacy_title': 'Privacy', 'privacy_desc': 'What E-Team Manager stores about you and why.',
 },
 'fr': {
  'title': 'E-Team Manager — Gestion d\'équipes esport gratuite pour les structures',
  'desc': 'Gérez votre structure esport au même endroit : rosters par jeu, planning des scrims, disponibilités des joueurs, compositions, statistiques de matchs, rôles du staff et invitations sécurisées. Gratuit pendant l\'accès anticipé.',
  'nav': [('fonctionnalites', 'Fonctionnalités'), ('roles', 'Rôles'), ('securite', 'Sécurité'), ('tarifs', 'Tarifs'), ('faq', 'FAQ')],
  'login': 'Se connecter', 'cta': 'Créer ma structure', 'cta_free': 'Gratuit pendant l\'accès anticipé, sans carte bancaire.',
  'h1': 'Gérez tous les rosters de votre structure esport au même endroit.',
  'lead': 'E-Team Manager est une plateforme web gratuite pour les structures esport. Le dirigeant crée sa structure et une équipe par jeu. Chaque équipe a son espace privé : planning, disponibilités, compositions, pools, statistiques et coaching ; le staff pilote le tout depuis un panel admin.',
  'games_label': 'Pensé pour la façon dont chaque jeu se joue :',
  'steps_title': 'De l\'inscription au premier scrim en trois étapes',
  'steps': [('Créez votre structure', 'Donnez-lui un nom, vos couleurs et les jeux sur lesquels vous êtes présents. Une équipe est créée par jeu.'),
            ('Invitez joueurs et staff', 'Générez un lien pour un rôle et des équipes précises, ou réservez-le à une adresse e-mail. Chacun rejoint les bonnes équipes dès qu\'il accepte.'),
            ('Planifiez et jouez', 'Planifiez scrims et matchs officiels, recueillez les réponses et les disponibilités, saisissez les résultats et suivez les statistiques.')],
  'features_title': 'Tout ce dont un roster a besoin entre deux matchs',
  'features': [
   ('dashboard', 'Un espace privé pour chaque équipe', 'Un joueur ne voit que son équipe : son planning, ses dispos, ses compositions, ses pools, ses stats, son coaching, ses tâches et ses documents. Le manager épingle des annonces et garde des notes privées.', ['Convocations avec réponses présent / peut-être / absent', 'Annonce épinglée sur l\'accueil de l\'équipe', 'Tâches et documents propres à l\'équipe']),
   ('availability', 'Disponibilités et meilleur créneau', 'Les joueurs remplissent leur semaine en quelques secondes. Le staff voit une carte de chaleur du roster et les créneaux où tout le lineup est disponible, puis planifie directement.', ['Grille heure par heure', 'Meilleurs créneaux classés par joueurs disponibles', 'Copie de la semaine précédente en un clic']),
   ('compositions', 'Des compositions pensées pour chaque jeu', 'Champions, agents, héros, opérateurs ou légendes poste par poste, avec alternatives et bans. LoL gère côté bleu et rouge, R6 une lineup attaque et défense, CS2 les positions côté T et CT.', ['Bibliothèque de personnages filtrée par rôle', 'Notes par onglet : plan de jeu, côtés, utilitaires', 'Pools S / A / B / C pour chaque joueur']),
   ('stats', 'Statistiques et coaching', 'Saisissez scrims et matchs officiels, lisez les taux de victoire par map, par côté et par composition, et suivez chaque joueur avec des reviews de VOD et des axes de travail.', ['Placement et kills pour Apex', 'Axes de travail validés par le joueur', 'Taux de réponse et de présence']),
   ('overview', 'Un panel admin pour le staff', 'Le propriétaire et les admins voient toutes les équipes d\'un coup d\'œil, ce qui est à traiter, le planning global, les stats comparées, et gèrent membres, invitations et droits.', ['Équipes sans manager ou incomplètes signalées', 'Rôles personnalisés limités à certaines équipes', 'Journal de toutes les modifications']),
  ],
  'roles_title': 'Qui peut faire quoi',
  'roles_lead': 'Les droits sont vérifiés par la base de données à chaque requête, pas seulement masqués dans l\'interface. Le propriétaire peut aussi créer des rôles personnalisés et les limiter à certaines équipes.',
  'roles_cols': ['', 'Propriétaire', 'Admin', 'Manager d\'équipe', 'Coach / analyste', 'Joueur'],
  'roles_rows': [('Modifier la structure, l\'offre, la supprimer', 'yes', 'partial', 'no', 'no', 'no'),
                 ('Inviter des membres et changer les rôles', 'yes', 'yes', 'no', 'no', 'no'),
                 ('Gérer le roster de l\'équipe', 'yes', 'yes', 'own', 'no', 'no'),
                 ('Planifier et pointer les présences', 'yes', 'yes', 'own', 'own', 'no'),
                 ('Compositions et résultats de matchs', 'yes', 'yes', 'own', 'own', 'no'),
                 ('Voir l\'espace d\'équipe et répondre aux convocations', 'yes', 'yes', 'own', 'own', 'own')],
  'roles_legend': {'yes': 'Toutes les équipes', 'own': 'Ses équipes', 'partial': 'Tout sauf l\'offre et la suppression', 'no': 'Non'},
  'security_title': 'Chaque structure ne voit que ses propres données',
  'security': [('Isolation dans la base de données', 'Chaque table est protégée par des règles de sécurité au niveau des lignes : une structure ne peut jamais lire ni modifier les données d\'une autre, même en passant par l\'API.'),
               ('Double authentification', 'Chaque membre peut protéger son compte avec une application d\'authentification. Le propriétaire peut l\'exiger pour toute personne qui gère la structure.'),
               ('Des invitations impossibles à deviner', 'Les liens d\'invitation contiennent un jeton aléatoire stocké uniquement sous forme d\'empreinte, expirent automatiquement, peuvent être limités en nombre d\'utilisations et révoqués à tout moment.'),
               ('Aucun script tiers', 'L\'application ne charge aucun traqueur, aucune publicité et aucune police externe. Tout est servi depuis le site lui-même.')],
  'pricing_title': 'Tarifs',
  'pricing_lead': 'E-Team Manager est gratuit pendant l\'accès anticipé, avec toutes les fonctionnalités et sans limite d\'équipes ni de membres. Des offres payantes pour les grosses structures viendront plus tard ; les structures existantes seront prévenues avant tout changement.',
  'pricing_items': ['Équipes et membres illimités pendant l\'accès anticipé', 'Planning, disponibilités, compositions et statistiques', 'Rôles personnalisés et droits limités à certaines équipes', 'Double authentification et journal d\'activité'],
  'faq_title': 'Questions fréquentes',
  'faq': [
   ('Qu\'est-ce qu\'E-Team Manager ?', 'E-Team Manager est une plateforme web de gestion de structures esport. Elle réunit dans un même espace les rosters de plusieurs jeux, le planning des scrims et des matchs, les disponibilités des joueurs, les compositions, les statistiques de matchs, les tâches, les documents et les droits du staff.'),
   ('E-Team Manager est-il gratuit ?', 'Oui. Pendant l\'accès anticipé, toutes les fonctionnalités sont gratuites, sans limite d\'équipes ni de membres et sans carte bancaire.'),
   ('Quels jeux sont pris en charge ?', 'League of Legends, Valorant, Counter-Strike 2, Overwatch 2, Rainbow Six Siege, Apex Legends et Rocket League. Chacun a ses postes, ses maps, ses personnages, ses rangs et son éditeur de compositions.'),
   ('Comment inviter des joueurs dans une équipe précise ?', 'Créez une invitation, choisissez le rôle et les équipes que la personne doit rejoindre, puis partagez le lien. Vous pouvez réserver un lien à une adresse e-mail, limiter son nombre d\'utilisations et sa durée de validité.'),
   ('Un joueur peut-il voir les autres équipes de la structure ?', 'Non. Un joueur ne voit que les équipes dont il fait partie, et seulement les membres de ces équipes. Le panel admin est réservé aux rôles de la structure qui ont des droits.'),
   ('Comment fonctionne la recherche du meilleur créneau ?', 'Chaque joueur renseigne ses disponibilités heure par heure. Pour une équipe, E-Team Manager compte les joueurs disponibles à chaque heure et liste les plages où tout le lineup, ou presque, peut jouer.'),
   ('Peut-on gérer plusieurs structures ?', 'Oui. Un même compte peut posséder ou rejoindre plusieurs structures et passer de l\'une à l\'autre depuis la colonne de gauche.'),
   ('Mes données sont-elles sécurisées ?', 'Les données sont isolées par structure grâce aux règles de la base de données, les comptes peuvent utiliser la double authentification et les jetons d\'invitation ne sont stockés que sous forme d\'empreinte. Un membre peut quitter une structure et un propriétaire supprimer la sienne à tout moment.'),
  ],
  'final_title': 'Donnez une maison à vos rosters.', 'final_text': 'Votre structure est prête en deux minutes.',
  'footer_privacy': 'Confidentialité', 'footer_lang': 'English', 'updated': 'Mis à jour le',
  'alt': {'planning': 'Planning de la semaine avec scrims et matchs officiels de deux équipes', 'availability': 'Carte de chaleur des disponibilités d\'une équipe et meilleurs créneaux de la semaine',
          'stats': 'Historique des matchs et taux de victoire par map et par côté d\'une équipe Valorant', 'members': 'Effectif d\'une équipe avec identifiants, rangs et pools', 'dashboard': 'Accueil d\'équipe avec annonce épinglée, convocations et effectif',
          'compositions': 'Éditeur de composition Valorant avec bibliothèque d\'agents, alternatives et notes', 'overview': 'Vue d\'ensemble admin avec toutes les équipes et les points à traiter'},
  'privacy_title': 'Confidentialité', 'privacy_desc': 'Ce qu\'E-Team Manager conserve à votre sujet, et pourquoi.',
 },
}

e = html.escape
ICON = {'yes': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>',
        'own': '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/></svg>',
        'partial': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>',
        'no': '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"/></svg>'}
LOGO = '<svg class="brand__mark" viewBox="0 0 32 32" aria-hidden="true"><rect x="7.6" y="1.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="1.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="19.6" y="1.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="7.6" y="7.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="7.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="19.6" y="7.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="7.6" y="13.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="13.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="19.6" y="13.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="7.6" y="19.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="19.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="19.6" y="19.6" width="4.8" height="4.8" rx="1.2" fill="currentColor" fill-opacity=".2"/><rect x="7.6" y="25.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="13.6" y="25.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/><rect x="19.6" y="25.6" width="4.8" height="4.8" rx="1.2" fill="currentColor"/></svg>'


def rel(lang, path=''):
    """Chemin relatif depuis la page d'une langue vers la racine du site."""
    up = '../' if LANGS[lang] else ''
    return up + path


def picture(lang, name, alt, eager=False):
    return (f'<img src="{rel(lang, f"assets/shots/{lang}-{name}-1600.webp")}" '
            f'srcset="{rel(lang, f"assets/shots/{lang}-{name}-800.webp")} 800w, {rel(lang, f"assets/shots/{lang}-{name}-1600.webp")} 1600w" '
            f'sizes="(max-width: 900px) 100vw, 60vw" width="1600" height="1000" alt="{e(alt)}"'
            + (' fetchpriority="high"' if eager else ' loading="lazy" decoding="async"') + '>')


def head(lang, c, path, title, desc, extra_ld):
    alts = ''.join(f'<link rel="alternate" hreflang="{l}" href="{SITE}/{p}{path}">' for l, p in LANGS.items())
    alts += f'<link rel="alternate" hreflang="x-default" href="{SITE}/{path}">'
    return f'''<!DOCTYPE html>
<html lang="{lang}">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(desc)}">
<link rel="canonical" href="{SITE}/{LANGS[lang]}{path}">
{alts}
<meta property="og:type" content="website">
<meta property="og:site_name" content="E-Team Manager">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:url" content="{SITE}/{LANGS[lang]}{path}">
<meta property="og:image" content="{SITE}/assets/og-{lang}.png">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:locale" content="{'fr_FR' if lang == 'fr' else 'en_US'}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#07070A">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'">
<link rel="icon" href="{rel(lang, 'assets/favicon.svg')}" type="image/svg+xml">
<link rel="manifest" href="{rel(lang, 'site.webmanifest')}">
<link rel="preload" href="{rel(lang, 'assets/fonts/inter-latin-wght-normal.woff2')}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="{rel(lang, 'css/site.css')}">
<script type="application/ld+json">{json.dumps(extra_ld, ensure_ascii=False)}</script>
</head>'''


def header(lang, c, home=True):
    other = 'fr' if lang == 'en' else 'en'
    links = ''.join(f'<a href="{"" if home else rel(lang, LANGS[lang])}#{a}">{e(l)}</a>' for a, l in c['nav'])
    return f'''<body>
<a class="skip" href="#main">{'Aller au contenu' if lang == 'fr' else 'Skip to content'}</a>
<header class="top"><div class="wrap top__in">
  <a class="brand" href="{rel(lang, LANGS[lang]) or './'}">{LOGO}<span>E-Team Manager</span></a>
  <nav class="top__nav" aria-label="{'Navigation principale' if lang == 'fr' else 'Main'}">{links}</nav>
  <div class="top__act">
    <a class="lang" href="{rel(lang, LANGS[other])}" hreflang="{other}" lang="{other}">{e(c['footer_lang'])}</a>
    <a class="btn btn--ghost" href="{rel(lang, 'app/#/login')}">{e(c['login'])}</a>
    <a class="btn btn--primary" href="{rel(lang, 'app/#/signup')}">{e(c['cta'])}</a>
  </div>
</div></header>'''


def footer(lang, c):
    other = 'fr' if lang == 'en' else 'en'
    return f'''<footer class="foot"><div class="wrap foot__in">
  <a class="brand" href="{rel(lang, LANGS[lang]) or './'}">{LOGO}<span>E-Team Manager</span></a>
  <nav aria-label="Footer"><a href="{rel(lang, LANGS[lang] + 'privacy.html')}">{e(c['footer_privacy'])}</a>
    <a href="{rel(lang, LANGS[other])}" hreflang="{other}" lang="{other}">{e(c['footer_lang'])}</a>
    <a href="{rel(lang, 'llms.txt')}">llms.txt</a></nav>
  <p class="foot__meta">© 2026 E-Team Manager · {e(c['updated'])} <time datetime="{UPDATED}">{UPDATED}</time></p>
</div></footer>
</body>
</html>
'''


def landing(lang):
    c = COPY[lang]
    ids = dict(c['nav'])
    keys = [a for a, _ in c['nav']]   # features, roles, security, pricing, faq (dans la langue)
    ld = {'@context': 'https://schema.org', '@graph': [
        {'@type': 'WebSite', '@id': f'{SITE}/#website', 'name': 'E-Team Manager', 'url': f'{SITE}/', 'inLanguage': ['en', 'fr']},
        {'@type': 'SoftwareApplication', '@id': f'{SITE}/#app', 'name': 'E-Team Manager', 'url': f'{SITE}/{LANGS[lang]}',
         'applicationCategory': 'BusinessApplication', 'applicationSubCategory': 'Esports team management', 'operatingSystem': 'Web browser',
         'description': c['lead'], 'inLanguage': lang, 'screenshot': f'{SITE}/assets/shots/{lang}-compositions-1600.webp',
         'offers': {'@type': 'Offer', 'price': '0', 'priceCurrency': 'EUR', 'description': c['cta_free']},
         'featureList': [f[1] for f in c['features']] + [s[0] for s in c['security']]},
        {'@type': 'FAQPage', 'inLanguage': lang, 'mainEntity': [
            {'@type': 'Question', 'name': q, 'acceptedAnswer': {'@type': 'Answer', 'text': a}} for q, a in c['faq']]},
    ]}
    out = head(lang, c, '', c['title'], c['desc'], ld) + header(lang, c)
    games = ''.join(f'<li>{e(n)}</li>' for n, col in GAMES)
    steps = ''.join(f'<li><h3>{e(t)}</h3><p>{e(d)}</p></li>' for t, d in c['steps'])
    feats = ''
    for i, (shot, t, d, bullets) in enumerate(c['features']):
        feats += f'''<article class="feat{' feat--flip' if i % 2 else ''}">
      <div class="feat__txt"><h3>{e(t)}</h3><p>{e(d)}</p><ul>{''.join(f'<li>{e(b)}</li>' for b in bullets)}</ul></div>
      <figure class="shot">{picture(lang, shot, c['alt'][shot])}</figure></article>'''
    head_row = ''.join(f'<th scope="col">{e(x)}</th>' for x in c['roles_cols'][1:])
    rows = ''.join('<tr><th scope="row">' + e(r[0]) + '</th>' + ''.join(
        f'<td class="r r--{v}" title="{e(c["roles_legend"][v])}">{ICON[v]}<span class="sr">{e(c["roles_legend"][v])}</span></td>' for v in r[1:]) + '</tr>'
        for r in c['roles_rows'])
    legend = ''.join(f'<li class="r--{k}">{ICON[k]}{e(v)}</li>' for k, v in c['roles_legend'].items())
    sec = ''.join(f'<div><h3>{e(t)}</h3><p>{e(d)}</p></div>' for t, d in c['security'])
    faq = ''.join(f'<details><summary><h3>{e(q)}</h3></summary><p>{e(a)}</p></details>' for q, a in c['faq'])
    pricing = ''.join(f'<li>{ICON["yes"]}{e(x)}</li>' for x in c['pricing_items'])
    out += f'''
<main id="main">
  <section class="hero"><div class="wrap hero__in">
    <div class="hero__txt">
      <h1>{e(c['h1'])}</h1>
      <p class="lead">{e(c['lead'])}</p>
      <div class="hero__cta"><a class="btn btn--primary btn--lg" href="{rel(lang, 'app/#/signup')}">{e(c['cta'])}</a>
        <span class="muted">{e(c['cta_free'])}</span></div>
    </div>
    <figure class="shot shot--hero">{picture(lang, 'compositions', c['alt']['compositions'], eager=True)}</figure>
  </div>
  <div class="wrap games"><p>{e(c['games_label'])}</p><ul>{games}</ul></div></section>

  <section class="band" aria-labelledby="steps"><div class="wrap">
    <h2 id="steps">{e(c['steps_title'])}</h2><ol class="steps">{steps}</ol></div></section>

  <section id="{keys[0]}" aria-labelledby="h-feat"><div class="wrap">
    <h2 id="h-feat">{e(c['features_title'])}</h2>{feats}</div></section>

  <section id="{keys[1]}" class="band" aria-labelledby="h-roles"><div class="wrap">
    <h2 id="h-roles">{e(c['roles_title'])}</h2><p class="lead lead--narrow">{e(c['roles_lead'])}</p>
    <div class="table-wrap"><table class="roles"><thead><tr><td></td>{head_row}</tr></thead><tbody>{rows}</tbody></table></div>
    <ul class="legend">{legend}</ul></div></section>

  <section id="{keys[2]}" aria-labelledby="h-sec"><div class="wrap">
    <h2 id="h-sec">{e(c['security_title'])}</h2><div class="sec">{sec}</div></div></section>

  <section id="{keys[3]}" class="band" aria-labelledby="h-price"><div class="wrap price">
    <div><h2 id="h-price">{e(c['pricing_title'])}</h2><p class="lead">{e(c['pricing_lead'])}</p></div>
    <div class="price__card"><p class="price__amount">0 €</p><ul>{pricing}</ul>
      <a class="btn btn--primary btn--lg btn--block" href="{rel(lang, 'app/#/signup')}">{e(c['cta'])}</a></div></div></section>

  <section id="{keys[4]}" aria-labelledby="h-faq"><div class="wrap wrap--narrow">
    <h2 id="h-faq">{e(c['faq_title'])}</h2><div class="faq">{faq}</div></div></section>

  <section class="final"><div class="wrap final__in">
    <h2>{e(c['final_title'])}</h2><p>{e(c['final_text'])}</p>
    <a class="btn btn--primary btn--lg" href="{rel(lang, 'app/#/signup')}">{e(c['cta'])}</a></div></section>
</main>
''' + footer(lang, c)
    return out


PRIVACY = {
 'en': [('What we store', 'Your email address, the display name and optional avatar and game accounts you enter, the organizations and teams you belong to, and the content you and your teams create (events, answers, availability, compositions, matches, tasks, documents).'),
        ('Why', 'Only to run the service: let you log in, show your teams what you share with them, and let your organization manage its rosters. We do not sell data, show ads or use trackers.'),
        ('Who can see it', 'Members of the organizations you join see your display name and avatar. Your email is visible only to the people who manage members of those organizations. Each organization\'s data is isolated from every other organization.'),
        ('Where it is hosted', 'Accounts and data are stored with Supabase (database and authentication). The website is served by GitHub Pages.'),
        ('Your rights', 'You can edit your profile at any time, leave an organization, and ask for your account to be deleted. Owners can delete their organization and all of its data from its settings.'),
        ('Contact', 'Write to __CONTACT_EMAIL__. For questions about an organization\'s own content, contact the organization that invited you.')],
 'fr': [('Ce que nous conservons', 'Votre adresse e-mail, le pseudo, l\'avatar et les comptes de jeu facultatifs que vous renseignez, les structures et équipes dont vous faites partie, et le contenu que vous et vos équipes créez (événements, réponses, disponibilités, compositions, matchs, tâches, documents).'),
        ('Pourquoi', 'Uniquement pour faire fonctionner le service : vous connecter, montrer à vos équipes ce que vous partagez avec elles et permettre à votre structure de gérer ses rosters. Nous ne vendons pas de données, n\'affichons pas de publicité et n\'utilisons pas de traqueurs.'),
        ('Qui peut le voir', 'Les membres des structures que vous rejoignez voient votre pseudo et votre avatar. Votre e-mail n\'est visible que des personnes qui gèrent les membres de ces structures. Les données de chaque structure sont isolées de toutes les autres.'),
        ('Où c\'est hébergé', 'Les comptes et les données sont stockés chez Supabase (base de données et authentification). Le site est servi par GitHub Pages.'),
        ('Vos droits', 'Vous pouvez modifier votre profil à tout moment, quitter une structure et demander la suppression de votre compte. Un propriétaire peut supprimer sa structure et toutes ses données depuis ses paramètres.'),
        ('Contact', 'Écrivez à __CONTACT_EMAIL__. Pour une question sur le contenu d\'une structure, contactez la structure qui vous a invité.')],
}


def privacy(lang):
    c = COPY[lang]
    ld = {'@context': 'https://schema.org', '@type': 'WebPage', 'name': c['privacy_title'], 'inLanguage': lang, 'dateModified': UPDATED}
    body = ''.join(f'<h2>{e(t)}</h2><p>{e(d)}</p>' for t, d in PRIVACY[lang])
    return head(lang, c, 'privacy.html', f"{c['privacy_title']} — E-Team Manager", c['privacy_desc'], ld) + header(lang, c, home=False) + f'''
<main id="main"><article class="wrap wrap--narrow prose"><h1>{e(c['privacy_title'])}</h1><p class="lead">{e(c['privacy_desc'])}</p>{body}</article></main>
''' + footer(lang, c)


if __name__ == '__main__':
    for lang, p in LANGS.items():
        os.makedirs(os.path.join(ROOT, p) if p else ROOT, exist_ok=True)
        with open(os.path.join(ROOT, p, 'index.html'), 'w', encoding='utf-8') as f: f.write(landing(lang))
        with open(os.path.join(ROOT, p, 'privacy.html'), 'w', encoding='utf-8') as f: f.write(privacy(lang))
    print('OK : index.html, fr/index.html, privacy.html, fr/privacy.html')
