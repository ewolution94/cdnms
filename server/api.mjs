// The game over HTTP, on Folio's shared room API (vendor/ewo/server/room-api.mjs): the routes, body
// limits, errors and the event stream are there; here is what's CDNMS's.
//
// The actions a page posts to /api/rooms/:code/<action>, with its token in `x-cdnms-token`: settings, seat,
// move, shuffle, start, clue, mark, reveal, end, object, rule, pass, stop, rematch, bot, react, avatar,
// kick, leave. An error for a clue that's on the board carries the `word` too.
//
// The stream's events: `view` (the room as this page may see it, on every change) and `react` (an emoji
// floating up).

import {
  GameError,
  AGREE,
  BONUS_SECONDS,
  CARD_KINDS,
  CHECKS,
  CLOCKS,
  CLUE_SECONDS,
  DEFAULT_SETTINGS,
  GUESS_SECONDS,
  NUMBERS,
  REACTIONS,
} from './game.mjs';
import { CUSTOM_LIMITS, LANGS, MIXES, PACKS, counts } from './words/index.mjs';
import { MOTIFS } from './pictures/index.mjs';
import { createRoomApi } from '../vendor/ewo/server/room-api.mjs';

/**
 * @param {{ games: ReturnType<typeof import('./game.mjs').createGames> }} options
 */
export function createApi({ games }) {
  return createRoomApi({
    games,
    token: 'x-cdnms-token',
    errors: [GameError],
    config: () => ({
      cards: CARD_KINDS,
      langs: LANGS,
      packs: PACKS,
      counts,
      motifs: MOTIFS.length,
      custom: CUSTOM_LIMITS,
      mixes: MIXES,
      clocks: CLOCKS,
      clueSeconds: CLUE_SECONDS,
      guessSeconds: GUESS_SECONDS,
      bonusSeconds: BONUS_SECONDS,
      checks: CHECKS,
      agree: AGREE,
      numbers: NUMBERS,
      reactions: REACTIONS,
      defaults: DEFAULT_SETTINGS,
    }),
  });
}
