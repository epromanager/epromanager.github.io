// Tests des lecteurs de parties (js/core/importers.js) : node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseMatch, parseRofl, matchDetails, ImportError } from '../js/core/importers.js';

const NAMES = ['Kaze', 'Rook', 'Nyx', 'Bao', 'Sora', 'Opp1', 'Opp2', 'Opp3', 'Opp4', 'Opp5'];
const CHAMPS = ['Renekton', 'Vi', 'Ahri', 'Jinx', 'Thresh', 'Gnar', 'Lee Sin', 'Orianna', 'Varus', 'Nautilus'];
const POS = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];

const matchV5 = (firstTowerBlue = true) => ({
  metadata: { matchId: 'EUW1_7000000001' },
  info: {
    gameDuration: 1834, gameStartTimestamp: Date.parse('2026-12-10T19:00:00Z'), gameType: 'CUSTOM_GAME',
    teams: [
      { teamId: 100, win: true, objectives: { tower: { kills: 9, first: firstTowerBlue }, dragon: { kills: 3 }, baron: { kills: 1 }, champion: { first: true } } },
      { teamId: 200, win: false, objectives: { tower: { kills: 2, first: !firstTowerBlue } } },
    ],
    participants: NAMES.map((n, i) => ({
      teamId: i < 5 ? 100 : 200, riotIdGameName: n, riotIdTagline: 'EUW', championName: CHAMPS[i], kills: 3 + i, deaths: 2, assists: 7 - (i % 5),
      totalMinionsKilled: 180, neutralMinionsKilled: 10, goldEarned: 11000 + i * 100, totalDamageDealtToChampions: 18000 + i * 900, visionScore: 30 + i,
      visionWardsBoughtInGame: i % 5 === 4 ? 9 : 2, teamPosition: POS[i % 5],
    })),
  },
});

function roflBuffer() {
  const stats = NAMES.map((n, i) => ({ RIOT_ID_GAME_NAME: n, RIOT_ID_TAG_LINE: 'EUW', SKIN: CHAMPS[i], TEAM: i < 5 ? '100' : '200', WIN: i < 5 ? 'Fail' : 'Win',
    CHAMPIONS_KILLED: String(2 + i), NUM_DEATHS: '4', ASSISTS: '6', MINIONS_KILLED: '160', NEUTRAL_MINIONS_KILLED: '12', GOLD_EARNED: '10200',
    TOTAL_DAMAGE_DEALT_TO_CHAMPIONS: String(15000 + i * 700), VISION_SCORE: '28', VISION_WARDS_BOUGHT_IN_GAME: '3', TEAM_POSITION: POS[i % 5] }));
  const meta = JSON.stringify({ gameLength: 1923000, gameVersion: '15.24.1', statsJson: JSON.stringify(stats) });
  return Buffer.concat([Buffer.from('RIOT\x02\x00'), Buffer.alloc(5000, 7), Buffer.from(meta), Buffer.from([0, 1, 2])]);
}

test('LoL Match-V5 : joueurs, postes, or, balises, objectifs', async () => {
  const m = await parseMatch(JSON.stringify(matchV5()));
  assert.equal(m.source, 'lol_api');
  assert.equal(m.ext_id, 'EUW1_7000000001');
  assert.equal(m.duration, 1834);
  assert.equal(m.played_at, '2026-12-10T19:00:00.000Z');
  assert.equal(m.teams.length, 2);
  const [blue, red] = m.teams;
  assert.equal(blue.won, true);
  assert.equal(red.won, false);
  assert.equal(blue.players.length, 5);
  assert.deepEqual(blue.players.map(p => p.stats.role), ['top', 'jungle', 'middle', 'bottom', 'utility']);
  assert.equal(blue.players[0].account, 'Kaze#EUW');
  assert.equal(blue.players[0].stats.cs, 190);
  assert.equal(blue.players[4].stats.pinks, 9);
  assert.equal(blue.objectives.first_tower, true);
  assert.equal(blue.objectives.towers, 9);
});

test('LoL : première tourelle enregistrée du point de vue de notre équipe', async () => {
  const m = await parseMatch(JSON.stringify(matchV5(false)));
  assert.equal(matchDetails(m, 0).first_tower, 'them');
  assert.equal(matchDetails(m, 1).first_tower, 'us');
  const m2 = await parseMatch(JSON.stringify(matchV5(true)));
  assert.equal(matchDetails(m2, 0).first_tower, 'us');
});

test('LoL replay .rofl (partie personnalisée)', async () => {
  const buf = roflBuffer();
  const m = await parseRofl(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.equal(m.source, 'lol_rofl');
  assert.equal(m.duration, 1923);
  assert.equal(m.teams[0].won, false);
  assert.equal(m.teams[1].won, true);
  assert.equal(m.teams[0].players[2].stats.role, 'middle');
  assert.equal(m.teams[0].players[0].stats.pinks, 3);
  assert.equal(m.teams[0].players[0].stats.cs, 172);
});

test('LoL .rofl corrompu : erreur claire', async () => {
  await assert.rejects(() => parseRofl(new Uint8Array(200).buffer), e => e instanceof ImportError && e.message === 'rofl');
});

test('Valorant HenrikDev v4', async () => {
  const players = NAMES.map((n, i) => ({ name: n, tag: 'EUW', team_id: i < 5 ? 'Blue' : 'Red', agent: { name: 'Jett' },
    stats: { score: 5000, kills: 15, deaths: 12, assists: 4, headshots: 20, bodyshots: 60, legshots: 0, damage: { dealt: 3300 } } }));
  const o = { data: { metadata: { match_id: 'a1b2c3d4-0000-0000-0000-000000000000', map: { name: 'Ascent' }, game_length_in_ms: 2100000, started_at: '2026-12-11T20:00:00Z' },
    players, teams: [{ team_id: 'Blue', won: true, rounds: { won: 13, lost: 9 } }, { team_id: 'Red', won: false, rounds: { won: 9, lost: 13 } }] } };
  const m = await parseMatch(JSON.stringify(o));
  assert.equal(m.source, 'valorant');
  assert.equal(m.map, 'Ascent');
  assert.equal(m.rounds, 22);
  assert.equal(m.teams[0].score, 13);
  assert.equal(m.teams[0].players[0].stats.acs, Math.round(5000 / 22));
  assert.equal(m.teams[0].players[0].stats.adr, 150);
  assert.equal(m.teams[0].players[0].stats.hs, 25);
});

test('Valorant HenrikDev v3', async () => {
  const o = { status: 200, data: { metadata: { map: 'Ascent', matchid: 'a1b2c3', game_length: 2100000, game_start: 1765400000, rounds_played: 22 },
    players: { all_players: NAMES.map((n, i) => ({ name: n, tag: 'EUW', team: i < 5 ? 'Blue' : 'Red', character: 'Sova', stats: { score: 4400, kills: 14, deaths: 12, assists: 4, headshots: 20, bodyshots: 50, legshots: 5 }, damage_made: 3300 })) },
    teams: { blue: { has_won: true, rounds_won: 13 }, red: { has_won: false, rounds_won: 9 } } } };
  const m = await parseMatch(JSON.stringify(o));
  assert.equal(m.teams.find(x => x.key === 'blue').won, true);
  assert.equal(m.teams.find(x => x.key === 'blue').players.length, 5);
  assert.equal(m.duration, 2100);
});

test('Tableau collé (CSV point-virgule)', async () => {
  const m = await parseMatch('équipe;joueur;héros;elims;morts;assists\nNOVA;Kaze;Tracer;24;6;5\nNOVA;Rook;Ana;8;4;14\nSOLAR;Echo1;Genji;18;9;3\n');
  assert.equal(m.source, 'table');
  assert.equal(m.teams.length, 2);
  assert.equal(m.teams[0].players[0].k, 24);
});

test('JSON inconnu : erreur par jeu', async () => {
  await assert.rejects(() => parseMatch('{"foo":1}', { game: { slug: 'valorant' } }), e => e instanceof ImportError && e.message === 'unknown:valorant');
  await assert.rejects(() => parseMatch('   '), e => e instanceof ImportError && e.message === 'empty');
});
