// Nouveautés affichées dans « Aide & support → Nouveautés » (la plus récente en premier)
export const CHANGELOG = [
  {
    version: '5.0', date: '2026-12-15',
    fr: { title: 'Convocations, support et compte', items: [
      'Convocations : répondez « présent », « en retard » ou « absent », avec une raison visible du staff seulement.',
      'Le staff voit les dispos de chaque convoqué au moment de créer un événement, et peut relancer ceux qui n\'ont pas répondu.',
      'Si l\'horaire d\'un événement change, les réponses sont remises à zéro et chacun est prévenu.',
      'Planning : nouvelle vue « Liste » et bloc « À confirmer » sur l\'accueil de l\'équipe.',
      'Notifications dans l\'application (cloche en haut à droite).',
      'Centre d\'aide, demandes au support, idées avec votes, page Nouveautés.',
      'Mon compte réorganisé : profil, comptes de jeu, connexions, notifications, préférences, sécurité, données.',
      'Discord : boutons de présence dans les rappels et relance des joueurs sans réponse.',
    ] },
    en: { title: 'Invitations, support and account', items: [
      'Invitations: answer "present", "late" or "absent", with a reason only the staff can see.',
      'Staff see each invitee\'s availability while creating an event, and can remind those who haven\'t answered.',
      'If an event\'s time changes, answers are reset and everyone is notified.',
      'Planning: new "List" view and a "To confirm" block on the team home page.',
      'In-app notifications (bell, top right).',
      'Help center, support requests, ideas with votes, What\'s new page.',
      'Reorganised account: profile, game accounts, connections, notifications, preferences, security, data.',
      'Discord: attendance buttons in reminders and reminders for players who haven\'t answered.',
    ] },
  },
  {
    version: '4.0', date: '2026-12-14',
    fr: { title: 'Imports de matchs, Discord, rangs', items: [
      'Import de parties (fichiers JSON ou replays) pour LoL, Valorant, R6, Rocket League et CSV générique.',
      'Bot Discord : annonces d\'événements, rappels, rappel hebdomadaire des dispos, commandes /planning et /dispos.',
      'Rangs synchronisés, dernières parties et Multi OP.GG dans l\'effectif.',
    ] },
    en: { title: 'Match imports, Discord, ranks', items: [
      'Import games (JSON files or replays) for LoL, Valorant, R6, Rocket League and generic CSV.',
      'Discord bot: event announcements, reminders, weekly availability reminder, /planning and /dispos commands.',
      'Synced ranks, recent games and Multi OP.GG on the roster.',
    ] },
  },
  {
    version: '3.0', date: '2026-12-13',
    fr: { title: 'Espaces d\'équipe', items: [
      'Un espace privé par équipe : planning, dispos, compositions, pools, statistiques, coaching.',
      'Logos d\'équipe, rôles par équipe, administration de la structure séparée.',
    ] },
    en: { title: 'Team spaces', items: [
      'A private space per team: planning, availability, compositions, pools, stats, coaching.',
      'Team logos, team-level roles, separate organisation admin.',
    ] },
  },
];
export const VERSION = CHANGELOG[0].version;
