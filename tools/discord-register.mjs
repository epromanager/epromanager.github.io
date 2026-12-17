// Enregistre les commandes slash du bot Discord (à lancer une fois, puis à chaque modification).
//   DISCORD_CLIENT_ID=… DISCORD_BOT_TOKEN=… node tools/discord-register.mjs
const { DISCORD_CLIENT_ID: id, DISCORD_BOT_TOKEN: token } = process.env;
if (!id || !token) { console.error('DISCORD_CLIENT_ID et DISCORD_BOT_TOKEN sont requis.'); process.exit(1); }
const commands = [
  { name: 'planning', description: 'Prochains événements (matchs, entraînements)', description_localizations: { 'en-US': 'Upcoming events (matches, practice)', 'en-GB': 'Upcoming events (matches, practice)' } },
  { name: 'dispos', description: 'Où en sont mes disponibilités de la semaine prochaine ?', description_localizations: { 'en-US': 'My availability for next week', 'en-GB': 'My availability for next week' } },
  { name: 'lier', description: 'Relier mon compte Discord à E-Team Manager', description_localizations: { 'en-US': 'Link my Discord account to E-Team Manager', 'en-GB': 'Link my Discord account to E-Team Manager' } },
];
const res = await fetch(`https://discord.com/api/v10/applications/${id}/commands`, {
  method: 'PUT', headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(commands),
});
console.log(res.ok ? `✔ ${commands.length} commandes enregistrées` : `✘ ${res.status} ${await res.text()}`);
