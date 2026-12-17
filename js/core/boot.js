// Importé en premier : mémorise l'URL d'arrivée avant que le client Supabase
// ne consomme les jetons éventuels (lien d'invitation, de confirmation, de réinitialisation).
export const ARRIVAL = Object.freeze({
  hash: location.hash,
  search: location.search,
  invite: new URLSearchParams(location.search).get('invite'),
  authType: new URLSearchParams(location.hash.replace(/^#/, '')).get('type'),   // invite | signup | recovery | magiclink
});
