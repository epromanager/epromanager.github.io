#!/usr/bin/env python3
"""
Catalogue des jeux pris en charge, avec leur spécialisation :
postes, maps, personnages (et leur rôle), rangs, éditeur de compositions, compte de jeu.

    python3 tools/games.py   → réécrit le bloc « Jeux » de supabase/migrations/20261214000300_seed.sql

Les listes de personnages et de maps évoluent avec les saisons : mettre ce fichier à jour,
relancer le script, puis exécuter le bloc généré dans le SQL Editor (il est idempotent).
"""
import unicodedata
import json, os, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEED = os.path.join(ROOT, 'supabase', 'migrations', '20261214000300_seed.sql')


def slug(s):
    # identique à charSlug() dans js/core/game.js : accents retirés (Skopós → skopos, Nøkk → nokk)
    s = s.lower().replace('&', 'and').replace('ø', 'o')
    s = ''.join(c for c in unicodedata.normalize('NFD', s) if unicodedata.category(c) != 'Mn')
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')


def chars(spec):
    """'role: A, B, C | role2: D' → [{id, name, role}]"""
    out = []
    for block in spec.strip().split('|'):
        role, names = block.split(':', 1)
        for n in names.split(','):
            n = n.strip()
            if n:
                out.append({'id': slug(n), 'name': n, 'role': role.strip()})
    return sorted(out, key=lambda c: c['name'].lower())


def pos(*pairs):
    return [{'key': k, 'label': l} for k, l in pairs]


GAMES = []

# ── League of Legends ────────────────────────────────────────────
GAMES.append(dict(
    slug='league-of-legends', name='League of Legends', short='LoL', color='#C89B3C', size=5, sort=10,
    positions=pos(('top', 'Top'), ('jungle', 'Jungle'), ('mid', 'Mid'), ('adc', 'ADC'), ('support', 'Support')),
    maps=[],
    roles=[{'key': 'top', 'label': 'Top', 'color': '#C8AA6E'}, {'key': 'jungle', 'label': 'Jungle', 'color': '#3FB68B'},
           {'key': 'mid', 'label': 'Mid', 'color': '#5B8DEF'}, {'key': 'adc', 'label': 'ADC', 'color': '#E8664A'},
           {'key': 'support', 'label': 'Support', 'color': '#B57EDC'}],
    characters=chars("""
    top: Aatrox, Ambessa, Camille, Cho'Gath, Darius, Dr. Mundo, Fiora, Gangplank, Garen, Gnar, Gwen, Illaoi, Irelia, Jax, Jayce,
         K'Sante, Kayle, Kennen, Kled, Malphite, Mordekaiser, Nasus, Olaf, Ornn, Pantheon, Poppy, Quinn, Renekton, Riven, Rumble,
         Sett, Shen, Singed, Sion, Tahm Kench, Teemo, Tryndamere, Urgot, Volibear, Yorick |
    jungle: Amumu, Bel'Veth, Briar, Diana, Elise, Evelynn, Fiddlesticks, Gragas, Graves, Hecarim, Ivern, Jarvan IV, Karthus, Kayn,
         Kha'Zix, Kindred, Lee Sin, Lillia, Master Yi, Nidalee, Nocturne, Nunu & Willump, Rammus, Rek'Sai, Rengar, Sejuani, Shaco,
         Shyvana, Skarner, Trundle, Udyr, Vi, Viego, Warwick, Wukong, Xin Zhao, Zac |
    mid: Ahri, Akali, Akshan, Anivia, Annie, Aurelion Sol, Aurora, Azir, Cassiopeia, Corki, Ekko, Fizz, Galio, Heimerdinger, Hwei,
         Kassadin, Katarina, LeBlanc, Lissandra, Malzahar, Mel, Naafiri, Neeko, Orianna, Qiyana, Ryze, Sylas, Syndra, Taliyah, Talon,
         Twisted Fate, Veigar, Vex, Viktor, Vladimir, Xerath, Yasuo, Yone, Zed, Zoe |
    adc: Aphelios, Ashe, Caitlyn, Draven, Ezreal, Jhin, Jinx, Kai'Sa, Kalista, Kog'Maw, Lucian, Miss Fortune, Nilah, Samira, Sivir,
         Smolder, Tristana, Twitch, Varus, Vayne, Xayah, Yunara, Zeri, Ziggs |
    support: Alistar, Bard, Blitzcrank, Brand, Braum, Janna, Karma, Leona, Lulu, Lux, Maokai, Milio, Morgana, Nami, Nautilus, Pyke,
         Rakan, Rell, Renata Glasc, Senna, Seraphine, Sona, Soraka, Swain, Taric, Thresh, Vel'Koz, Yuumi, Zilean, Zyra
    """),
    ranks=['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Emerald', 'Diamond', 'Master', 'Grandmaster', 'Challenger'],
    config={
        'character_label': 'champion', 'account_label': 'Riot ID', 'account_placeholder': 'Name#TAG', 'live': True,
        'profile_url': None,
        'comp': {'alts': 3, 'draft': 'lol', 'side_choice': ['blue', 'red'],
                 'bans': [{'side': 'us', 'count': 5}, {'side': 'them', 'count': 5}],
                 'notes': ['gameplan', 'win_conditions', 'objectives', 'matchups', 'early', 'teamfight']},
        'match_sides': ['blue', 'red'],
    },
))

# ── Valorant ─────────────────────────────────────────────────────
GAMES.append(dict(
    slug='valorant', name='Valorant', short='VAL', color='#FF4655', size=5, sort=20,
    positions=pos(('duelist', 'Duelist'), ('initiator', 'Initiator'), ('controller', 'Controller'), ('sentinel', 'Sentinel'), ('flex', 'Flex')),
    maps=['Abyss', 'Ascent', 'Bind', 'Breeze', 'Corrode', 'Fracture', 'Haven', 'Icebox', 'Lotus', 'Pearl', 'Split', 'Sunset'],
    roles=[{'key': 'duelist', 'label': 'Duelist', 'color': '#E8664A'}, {'key': 'initiator', 'label': 'Initiator', 'color': '#3FB68B'},
           {'key': 'controller', 'label': 'Controller', 'color': '#5B8DEF'}, {'key': 'sentinel', 'label': 'Sentinel', 'color': '#E2B93B'}],
    characters=chars("""
    duelist: Iso, Jett, Neon, Phoenix, Raze, Reyna, Waylay, Yoru |
    initiator: Breach, Fade, Gekko, KAY/O, Skye, Sova, Tejo |
    controller: Astra, Brimstone, Clove, Harbor, Omen, Viper |
    sentinel: Chamber, Cypher, Deadlock, Killjoy, Sage, Veto, Vyse
    """),
    ranks=['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ascendant', 'Immortal', 'Radiant'],
    config={
        'character_label': 'agent', 'account_label': 'Riot ID', 'account_placeholder': 'Name#TAG', 'live': True,
        'profile_url': 'https://tracker.gg/valorant/profile/riot/{id}/overview',
        'comp': {'alts': 3, 'bans': [], 'notes': ['attack', 'defense', 'gameplan', 'utility', 'notes']},
        'match_sides': ['attack', 'defense'],
    },
))

# ── Counter-Strike 2 ─────────────────────────────────────────────
GAMES.append(dict(
    slug='counter-strike-2', name='Counter-Strike 2', short='CS2', color='#F2A93B', size=5, sort=30,
    positions=pos(('igl', 'IGL'), ('awper', 'AWPer'), ('entry', 'Entry'), ('lurker', 'Lurker'), ('support', 'Support')),
    maps=['Ancient', 'Anubis', 'Dust II', 'Inferno', 'Mirage', 'Nuke', 'Overpass', 'Train'],
    roles=[], characters=[],
    ranks=['FACEIT 1', 'FACEIT 2', 'FACEIT 3', 'FACEIT 4', 'FACEIT 5', 'FACEIT 6', 'FACEIT 7', 'FACEIT 8', 'FACEIT 9', 'FACEIT 10'],
    config={
        'character_label': None, 'account_label': 'FACEIT', 'account_placeholder': 'nickname',
        'profile_url': 'https://www.faceit.com/en/players/{id}',
        # Pas de personnages : la compo = un joueur par poste + positions T / CT par map
        'comp': {'alts': 0, 'bans': [], 'side_positions': ['t', 'ct'],
                 'notes': ['t_side', 'ct_side', 'pistols', 'utility', 'anti_eco']},
        'map_pool': True,
        'match_sides': ['t', 'ct'],
    },
))

# ── Overwatch 2 ──────────────────────────────────────────────────
GAMES.append(dict(
    slug='overwatch-2', name='Overwatch 2', short='OW2', color='#F99E1A', size=5, sort=40,
    positions=pos(('tank', 'Tank'), ('hitscan', 'DPS hitscan'), ('flex_dps', 'DPS flex'), ('main_support', 'Main support'), ('flex_support', 'Flex support')),
    maps=['Aatlis', 'Antarctic Peninsula', 'Blizzard World', 'Busan', 'Circuit Royal', 'Colosseo', 'Dorado', 'Eichenwalde', 'Esperança',
          'Hanaoka', 'Havana', 'Hollywood', 'Ilios', 'Junkertown', "King's Row", 'Lijiang Tower', 'Midtown', 'Nepal', 'New Junk City',
          'New Queen Street', 'Numbani', 'Oasis', 'Paraíso', 'Rialto', 'Route 66', 'Runasapi', 'Samoa', 'Shambali Monastery',
          'Suravasa', 'Throne of Anubis', 'Watchpoint: Gibraltar'],
    roles=[{'key': 'tank', 'label': 'Tank', 'color': '#5B8DEF'}, {'key': 'damage', 'label': 'Damage', 'color': '#E8664A'},
           {'key': 'support', 'label': 'Support', 'color': '#3FB68B'}],
    characters=chars("""
    tank: D.Va, Doomfist, Hazard, Junker Queen, Mauga, Orisa, Ramattra, Reinhardt, Roadhog, Sigma, Winston, Wrecking Ball, Zarya |
    damage: Ashe, Bastion, Cassidy, Echo, Freja, Genji, Hanzo, Junkrat, Mei, Pharah, Reaper, Sojourn, Soldier: 76, Sombra, Symmetra,
         Torbjörn, Tracer, Venture, Widowmaker |
    support: Ana, Baptiste, Brigitte, Illari, Juno, Kiriko, Lifeweaver, Lúcio, Mercy, Moira, Wuyang, Zenyatta
    """),
    ranks=['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Grandmaster', 'Champion', 'Top 500'],
    config={
        'character_label': 'hero', 'account_label': 'BattleTag', 'account_placeholder': 'Name#1234', 'live': True,
        'profile_url': None,
        # Rôle attendu par poste : filtre automatiquement la bibliothèque
        'comp': {'alts': 3, 'bans': [{'side': 'us', 'count': 2}, {'side': 'them', 'count': 2}],
                 'slot_roles': {'tank': 'tank', 'hitscan': 'damage', 'flex_dps': 'damage', 'main_support': 'support', 'flex_support': 'support'},
                 'notes': ['gameplan', 'engage', 'ults', 'notes']},
        'match_sides': ['attack', 'defense'],
    },
))

# ── Rainbow Six Siege ────────────────────────────────────────────
GAMES.append(dict(
    slug='rainbow-six-siege', name='Rainbow Six Siege', short='R6', color='#4A90D9', size=5, sort=50,
    positions=pos(('igl', 'IGL'), ('entry', 'Entry'), ('flex', 'Flex'), ('support', 'Support'), ('anchor', 'Anchor')),
    maps=['Bank', 'Border', 'Chalet', 'Clubhouse', 'Consulate', 'Kafe Dostoyevsky', 'Lair', 'Nighthaven Labs', 'Oregon', 'Skyscraper', 'Villa'],
    roles=[{'key': 'attack', 'label': 'Attack', 'color': '#E8664A'}, {'key': 'defense', 'label': 'Defense', 'color': '#5B8DEF'}],
    characters=chars("""
    attack: Ace, Amaru, Ash, Blackbeard, Blitz, Brava, Buck, Capitão, Deimos, Dokkaebi, Finka, Flores, Fuze, Glaz, Gridlock, Grim,
         Hibana, Iana, IQ, Jackal, Kali, Lion, Maverick, Montagne, Nøkk, Nomad, Osa, Ram, Rauora, Sens, Sledge, Striker, Thatcher,
         Thermite, Twitch, Ying, Zero, Zofia |
    defense: Alibi, Aruni, Azami, Bandit, Castle, Caveira, Clash, Denari, Doc, Echo, Ela, Fenrir, Frost, Goyo, Jäger, Kaid, Kapkan,
         Lesion, Maestro, Melusi, Mira, Mozzie, Mute, Oryx, Pulse, Rook, Sentry, Skopós, Smoke, Solis, Tachanka, Thorn, Thunderbird,
         Tubarão, Valkyrie, Vigil, Wamai, Warden
    """),
    ranks=['Copper', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Emerald', 'Diamond', 'Champion'],
    config={
        'character_label': 'operator', 'account_label': 'Ubisoft Connect', 'account_placeholder': 'username',
        'profile_url': 'https://r6.tracker.network/r6siege/profile/ubi/{id}/overview',
        # Deux lineups : attaque et défense, chacune limitée aux opérateurs du bon côté
        'comp': {'alts': 2, 'sides': ['attack', 'defense'],
                 'bans': [{'side': 'us', 'count': 2}, {'side': 'them', 'count': 2}],
                 'notes': ['attack', 'defense', 'setups', 'notes']},
        'match_sides': ['attack', 'defense'],
    },
))

# ── Apex Legends ─────────────────────────────────────────────────
GAMES.append(dict(
    slug='apex-legends', name='Apex Legends', short='APEX', color='#DA292A', size=3, sort=60,
    positions=pos(('igl', 'IGL'), ('fragger', 'Fragger'), ('support', 'Support')),
    maps=['Broken Moon', 'E-District', 'Kings Canyon', 'Olympus', 'Storm Point', "World's Edge"],
    roles=[{'key': 'assault', 'label': 'Assault', 'color': '#E8664A'}, {'key': 'skirmisher', 'label': 'Skirmisher', 'color': '#E2B93B'},
           {'key': 'recon', 'label': 'Recon', 'color': '#5B8DEF'}, {'key': 'support', 'label': 'Support', 'color': '#3FB68B'},
           {'key': 'controller', 'label': 'Controller', 'color': '#B57EDC'}],
    characters=chars("""
    assault: Ash, Ballistic, Bangalore, Fuse, Mad Maggie, Revenant |
    skirmisher: Alter, Horizon, Octane, Pathfinder, Valkyrie, Wraith |
    recon: Bloodhound, Crypto, Seer, Sparrow, Vantage |
    support: Conduit, Gibraltar, Lifeline, Loba, Mirage, Newcastle |
    controller: Catalyst, Caustic, Rampart, Wattson
    """),
    ranks=['Rookie', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master', 'Apex Predator'],
    config={
        'character_label': 'legend', 'account_label': 'EA ID', 'account_placeholder': 'username',
        'profile_url': 'https://apex.tracker.gg/apex/profile/origin/{id}/overview',
        'comp': {'alts': 2, 'bans': [], 'notes': ['drop', 'rotations', 'endgame', 'notes']},
        'placement': True,      # battle royale : placement + kills au lieu d'un score
        'match_sides': [],
    },
))

# ── Rocket League ────────────────────────────────────────────────
GAMES.append(dict(
    slug='rocket-league', name='Rocket League', short='RL', color='#0E86F2', size=3, sort=70,
    positions=pos(('striker', 'Striker'), ('playmaker', 'Playmaker'), ('defender', 'Defender')),
    maps=[], roles=[], characters=[],
    ranks=['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Champion', 'Grand Champion', 'Supersonic Legend'],
    config={
        'character_label': None, 'account_label': 'Epic ID', 'account_placeholder': 'username',
        'profile_url': 'https://rocketleague.tracker.network/rocket-league/profile/epic/{id}/overview',
        'comp': {'alts': 0, 'bans': [], 'notes': ['kickoffs', 'rotations', 'gameplan', 'notes']},
        'match_sides': [],
    },
))


def sql_str(v):
    return "'" + json.dumps(v, ensure_ascii=False).replace("'", "''") + "'"


def block():
    rows = []
    for g in GAMES:
        rows.append('  (' + ', '.join([
            f"'{g['slug']}'", f"'{g['name']}'", f"'{g['short']}'", f"'{g['color']}'", str(g['size']), str(g['sort']),
            sql_str(g['positions']), sql_str(g['maps']), sql_str(g['characters']), sql_str(g['roles']),
            sql_str(g['ranks']), sql_str(g['config'])]) + ')')
    keep = ', '.join(f"'{g['slug']}'" for g in GAMES)
    body = ',\n'.join(rows)
    return f"""-- ── Jeux (catalogue global, généré par tools/games.py) ───────────
INSERT INTO public.games (slug, name, short_name, color, team_size, sort, positions, maps, characters, character_roles, ranks, config) VALUES
{body}
ON CONFLICT (slug) WHERE org_id IS NULL DO UPDATE SET name = EXCLUDED.name, short_name = EXCLUDED.short_name, color = EXCLUDED.color,
  team_size = EXCLUDED.team_size, sort = EXCLUDED.sort, positions = EXCLUDED.positions, maps = EXCLUDED.maps,
  characters = EXCLUDED.characters, character_roles = EXCLUDED.character_roles, ranks = EXCLUDED.ranks, config = EXCLUDED.config,
  is_active = true;
-- Seuls ces jeux sont proposés
UPDATE public.games SET is_active = false WHERE org_id IS NULL AND slug NOT IN ({keep});
-- ── fin du bloc Jeux ──"""


if __name__ == '__main__':
    s = open(SEED, encoding='utf-8').read()
    start = s.index('-- ── Jeux (catalogue global')
    end_marker = '-- ── fin du bloc Jeux ──'
    if end_marker in s:
        end = s.index(end_marker) + len(end_marker)
    else:
        # Première génération : remplace l'ancien INSERT jusqu'à son ON CONFLICT … ;
        m = re.search(r'ON CONFLICT \(slug\) WHERE org_id IS NULL DO UPDATE SET[^;]*;', s[start:])
        end = start + m.end()
    s = s[:start] + block() + s[end:]
    open(SEED, 'w', encoding='utf-8').write(s)
    for g in GAMES:
        print(f"{g['short']:5} {len(g['characters']):3} persos  {len(g['maps']):2} maps  {len(g['ranks']):2} rangs")
