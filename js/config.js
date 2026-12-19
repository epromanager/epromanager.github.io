// ─────────────────────────────────────────────────────────────────
// Configuration publique de l'application.
// La clé « anon » Supabase est publique par conception : la sécurité
// repose sur les politiques RLS de la base, jamais sur ce fichier.
// Les valeurs __...__ sont remplacées au déploiement (voir .github/workflows/deploy.yml).
// ─────────────────────────────────────────────────────────────────
export const CONFIG = Object.freeze({
  appName: 'E-Team Manager',
  supabaseUrl: '__SUPABASE_URL__',
  supabaseAnonKey: '__SUPABASE_ANON_KEY__',
  // Langue par défaut si celle du navigateur n'est pas disponible
  defaultLocale: 'en',
  // Connexion Discord (à activer aussi dans Supabase > Authentication > Providers)
  discordLogin: true,
  // Application Discord (identifiant public) : active l'ajout du bot et la liaison des comptes
  discordClientId: '__DISCORD_CLIENT_ID__',
  // Adresse de contact affichée dans le pied de page
  contactEmail: '',
  // Support sur Discord (Aide → Contacter par Discord) : invitation du serveur E-Team Manager (vide tant qu'il n'existe pas)
  supportDiscordInvite: '',
  supportDiscordHandle: 'ks_natio.',
});
