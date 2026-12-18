// Outils Discord communs : appels à l'API du bot, mise en forme des messages.
export const DISCORD_API = 'https://discord.com/api/v10';
// Jeton du bot : on tolère les espaces, guillemets ou le préfixe « Bot » collés par erreur dans le secret.
export const BOT_TOKEN = (Deno.env.get('DISCORD_BOT_TOKEN') || '').trim().replace(/^["']|["']$/g, '').replace(/^Bot\s+/i, '').trim();
export const CLIENT_ID = Deno.env.get('DISCORD_CLIENT_ID') || '';
export const CLIENT_SECRET = Deno.env.get('DISCORD_CLIENT_SECRET') || '';
export const PUBLIC_KEY = Deno.env.get('DISCORD_PUBLIC_KEY') || '';
export const ACCENT = 0xFF6B1A;

/** Erreur renvoyée par l'API Discord : statut HTTP et code JSON (ex. 50001 Missing Access). */
export class DiscordError extends Error {
  constructor(public status: number, public code: number | null, body: string) { super(`Discord ${status}: ${body.slice(0, 200)}`); }
}

export async function bot(path: string, init: RequestInit = {}) {
  if (!BOT_TOKEN) throw new Error('no_token');
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${DISCORD_API}${path}`, {
      ...init, headers: { Authorization: `Bot ${BOT_TOKEN}`, 'Content-Type': 'application/json', 'User-Agent': 'E-Team Manager (https://github.com, 1.0)', ...(init.headers || {}) },
    });
    if (res.status === 429) { const r = await res.json().catch(() => ({})); await new Promise(ok => setTimeout(ok, Math.min(5000, (r.retry_after || 1) * 1000))); continue; }
    if (!res.ok) {
      const text = await res.text();
      let code: number | null = null;
      try { code = JSON.parse(text).code ?? null; } catch { /* corps non JSON */ }
      throw new DiscordError(res.status, code, text);
    }
    return res.status === 204 ? null : res.json();
  }
  throw new Error('Discord : trop de requêtes');
}

/** Horodatage Discord (s'affiche dans le fuseau de chaque lecteur). */
export const ts = (iso: string, style = 'F') => `<t:${Math.floor(new Date(iso).getTime() / 1000)}:${style}>`;
export const mentions = (ids: string[] = []) => ids.filter(id => /^\d{5,25}$/.test(id)).map(id => `<@${id}>`).join(' ');
