// Signed moves and server replay (T5.1). Online games between two verified profiles sign
// every move with the mover's device key; at game end either player can send the signed
// move list to POST /api/replay and the server replays it with shared/engine.js, so a
// result counts even when the loser never signs it.
// public/index.html carries an inline copy of everything between the SIGNED markers
// (test/replay.test.mjs checks that both stay byte-identical).

import { canon, sha } from './crypto.js';
import { initBoard, genMoves, applyMove } from './engine.js';

/*SIGNED*/
// Game header: both players derive the identical object at the start of an online game from the
// two certs they swapped (red = the side moving up the board). Every signed move and resignation
// names the header's hash, so a signature also proves the signer agreed to these seats and
// profile versions. English games leave the variant out.
function gameHeader(gid,red,white,variant){
  const h={v:1,op:'game',gid,red:{id:red.id,seq:red.seq},white:{id:white.id,seq:white.seq}};
  if(variant&&variant!=='english')h.variant=variant;
  return h;
}
// Move n (0 = the first move of the game) as signed by its mover.
const moveObj=(hid,n,path)=>({op:'move',game:hid,n,path:path.slice()});
// Resignation by side ('red' or 'white') after n moves were played.
const resignObj=(hid,n,side)=>({op:'resign',game:hid,n,side});
/*END SIGNED*/

export { gameHeader, moveObj, resignObj };

export const MAX_PLIES = 1000;
export const headerId = (h) => sha(canon(h));

const samePath = (a, b) => a.length === b.length && a.every((x, k) => x === b[k]);

// Replays a list of move paths from the opening position. Returns
// {ok:true, turn, over:null|{winner:1|-1|0, reason}} or {ok:false, at} for the first illegal move.
// Same end rules as the page: no legal move loses, 80 quiet plies (40 moves each
// with kings only and no capture) is a draw.
export function replay(paths, v) {
  let b = initBoard(v), turn = v.first, quiet = 0, over = null;
  for (let n = 0; n < paths.length; n++) {
    if (over) return { ok: false, at: n };
    const m = genMoves(b, turn, v).find((x) => samePath(x.path, paths[n]));
    if (!m) return { ok: false, at: n };
    const pc = b[m.path[0]];
    b = applyMove(b, m, v);
    quiet = (m.caps.length || Math.abs(pc) === 1) ? 0 : quiet + 1;
    turn = -turn;
    if (!genMoves(b, turn, v).length) over = { winner: -turn, reason: 'noMoves' };
    else if (quiet >= 80) over = { winner: 0, reason: 'quiet' };
  }
  return { ok: true, turn, over };
}
