// Checkers engine configured by a rule variant (board size, flying kings, men capturing
// backwards, mandatory maximum capture, promotion during a capture, first move colour).
// public/index.html carries an inline copy of everything between the ENGINE markers so
// the game still runs from file:// - keep both byte-identical (test/engine.test.mjs checks it).
// The Worker imports this module to validate variant ids (later also to replay games).

/*ENGINE*/
// Board: size*size cells, row by row from the top. 1 red man, 2 red king (bottom side),
// -1 white man, -2 white king. Pieces stand on the dark squares; the bottom-left square is dark
// (bottom-right with mirror).
// Variant fields:
//   size        board width (8 or 10)
//   rows        rows of men per side at the start
//   flyingKings kings move and capture along a whole diagonal
//   menBack     men may also capture backwards (they always move forwards)
//   maxCapture  a capture must take the most pieces possible; 'italian' then also prefers, in
//               order, capturing with a king, taking the most kings and taking a king earliest;
//               'spanish' then prefers taking the most kings
//   crown       a man reaching the far row during a capture: 'stop' ends the move there,
//               'continue' crowns it at once and it keeps capturing as a king,
//               'pass' keeps capturing as a man and is crowned only if it ends there
//   first       side that moves first (1 = red, the bottom side; -1 = white)
// Optional fields (absent = off):
//   mirror      the board is turned so the bottom-right square is dark (Italian, Spanish draughts)
//   kingSafe    men may not capture kings; only a king can take a king
//   kingFirst   when a king can capture, the capture must be made with a king (Czech draughts)
//   orth        Turkish draughts: every square is played, pieces move and capture orthogonally
//               (men forwards or sideways, kings like rooks), the men start on the second and third
//               rows (rows counts them), captured pieces leave the board at once (a square may be
//               crossed again) and a king may not turn back 180 degrees between two captures;
//               squares are named a1-h8 from the bottom-left
const VARIANTS=Object.freeze({
  english:Object.freeze({id:'english',size:8,rows:3,flyingKings:false,menBack:false,maxCapture:false,crown:'stop',first:1}),
  // Russian draughts (shashki): white moves first, men capture backwards, flying kings, any capture
  // sequence may be chosen (no maximum rule), a man crowned mid-capture goes on capturing as a king.
  russian:Object.freeze({id:'russian',size:8,rows:3,flyingKings:true,menBack:true,maxCapture:false,crown:'continue',first:-1}),
  // Brazilian draughts: international rules on 8x8 - white moves first, men capture backwards, flying
  // kings, the capture taking the most pieces is mandatory (kings count as one), and a man that only
  // passes the far row during a capture goes on as a man; it is crowned only if the move ends there.
  brazilian:Object.freeze({id:'brazilian',size:8,rows:3,flyingKings:true,menBack:true,maxCapture:true,crown:'pass',first:-1}),
  // International draughts (FMJD): the same rules as Brazilian on a 10x10 board with 20 men each -
  // white moves first, men capture backwards, flying kings, the capture taking the most pieces is
  // mandatory (kings count as one), a man only passing the far row mid-capture is not crowned.
  international:Object.freeze({id:'international',size:10,rows:4,flyingKings:true,menBack:true,maxCapture:true,crown:'pass',first:-1}),
  // Pool checkers (American Pool Checkers Association): red (dark) moves first, men capture backwards,
  // flying kings, capturing is compulsory but any capture sequence may be chosen (no maximum rule), and a
  // man that passes the far row mid-capture goes on as a man; it is crowned only if the move ends there.
  pool:Object.freeze({id:'pool',size:8,rows:3,flyingKings:true,menBack:true,maxCapture:false,crown:'pass',first:1}),
  // Italian draughts (Federazione Italiana Dama): the board turned so each player's right-hand corner is
  // dark, white moves first, men capture forwards only and may not take kings, kings move one square,
  // capturing the most pieces is mandatory, then with a king, then the most kings, then a king earliest;
  // a man reaching the far row during a capture is crowned and the move ends.
  italian:Object.freeze({id:'italian',size:8,rows:3,flyingKings:false,menBack:false,maxCapture:'italian',crown:'stop',first:-1,mirror:true,kingSafe:true}),
  // Spanish draughts (damas españolas): the main diagonal runs from each player's right-hand corner,
  // white moves first, men move and capture forwards only, flying kings, capturing the most pieces is
  // mandatory, then the most kings; a man reaching the far row during a capture is crowned and stops.
  spanish:Object.freeze({id:'spanish',size:8,rows:3,flyingKings:true,menBack:false,maxCapture:'spanish',crown:'stop',first:-1,mirror:true}),
  // Czech draughts (česká dáma): white moves first, men move and capture forwards only, flying kings,
  // capturing is compulsory but any sequence may be chosen - except that a king must capture when it
  // can; a man reaching the far row during a capture is crowned and the move ends.
  czech:Object.freeze({id:'czech',size:8,rows:3,flyingKings:true,menBack:false,maxCapture:false,crown:'stop',first:-1,kingFirst:true}),
  // Turkish draughts (dama): 16 men each on the second and third rows, every square used, white moves
  // first, men move and capture one square forwards or sideways, kings move and capture like rooks over
  // any distance, capturing the most pieces is mandatory (kings count as one), captured pieces are
  // removed at once and a king may not reverse between captures; a man only passing the far row during
  // a capture goes on as a man and is crowned only if the move ends there.
  turkish:Object.freeze({id:'turkish',size:8,rows:2,flyingKings:true,menBack:false,maxCapture:true,crown:'pass',first:-1,orth:true}),
  // Filipino dama (Philippines): close to Brazilian draughts on a board turned so the double corner is
  // on each player's left, white (light) moves first, men move forwards but capture both ways, flying
  // kings, the capture taking the most pieces is mandatory (equal lines are a free choice, kings count as
  // one), and a man reaching the far row during a capture is crowned at once and goes on as a king.
  filipino:Object.freeze({id:'filipino',size:8,rows:3,flyingKings:true,menBack:true,maxCapture:true,crown:'continue',first:-1,mirror:true}),
});
const ENGLISH=VARIANTS.english;
// Known variant by id, or null. Missing id means English (older peers and results).
const variantOf=id=>id===undefined||id===null||id===''?ENGLISH:typeof id==='string'&&Object.prototype.hasOwnProperty.call(VARIANTS,id)?VARIANTS[id]:null;
const isDarkSq=(i,n=8,mirror=false)=>((Math.floor(i/n)+i%n+(mirror?1:0))&1)===1;
// Squares pieces stand on: the dark ones, or all of them on an orthogonal (Turkish) board.
const isPlaySq=(i,v=ENGLISH)=>!!v.orth||isDarkSq(i,v.size,v.mirror);
function initBoard(v=ENGLISH){
  const n=v.size,b=new Array(n*n).fill(0),o=v.orth?1:0;
  for(let i=0;i<n*n;i++){if(!isPlaySq(i,v))continue;const r=Math.floor(i/n);if(r>=o&&r<o+v.rows)b[i]=-1;else if(r>=n-o-v.rows&&r<n-o)b[i]=1;}
  return b;
}
const ALL=[[-1,-1],[-1,1],[1,-1],[1,1]],ORTH=[[-1,0],[1,0],[0,-1],[0,1]];
function dirs(p,v=ENGLISH){
  if(v.orth)return Math.abs(p)===2?ORTH:[[p>0?-1:1,0],[0,-1],[0,1]];
  if(Math.abs(p)===2)return ALL;return p>0?[[-1,-1],[-1,1]]:[[1,-1],[1,1]];
}
const capDirs=(p,v)=>v.menBack?ALL:dirs(p,v);
const lastRow=(p,n)=>p>0?0:n-1;
// ld: direction of the previous jump (orthogonal boards forbid reversing it).
function jumps(b,cur,p,path,capd,out,v,ld){
  const n=v.size,king=Math.abs(p)===2,fly=king&&v.flyingKings,on=(r,c)=>r>=0&&r<n&&c>=0&&c<n;
  let any=false;
  for(const[dr,dc]of capDirs(p,v)){
    if(v.orth&&ld&&dr===-ld[0]&&dc===-ld[1])continue;
    let r=Math.floor(cur/n)+dr,c=cur%n+dc;
    if(fly)while(on(r,c)&&!b[r*n+c]){r+=dr;c+=dc;}
    if(!on(r,c))continue;
    const m=r*n+c;
    // Captured pieces stay on the board until the move ends and cannot be jumped twice.
    if(!b[m]||Math.sign(b[m])===Math.sign(p)||capd.includes(m))continue;
    if(v.kingSafe&&!king&&Math.abs(b[m])===2)continue;
    const lands=[];
    for(let r2=r+dr,c2=c+dc;on(r2,c2)&&!b[r2*n+c2];r2+=dr,c2+=dc){lands.push(r2*n+c2);if(!fly)break;}
    if(!lands.length)continue;
    any=true;
    const nc=capd.concat(m),subs=[];
    // Orthogonal boards take each captured piece off at once, so its square may be crossed again.
    let nb=b;if(v.orth){nb=b.slice();nb[m]=0;}
    for(const l of lands){
      const np=path.concat(l),sub=[];
      const promo=!king&&Math.floor(l/n)===lastRow(p,n);
      if(promo&&v.crown==='stop')sub.push({path:np,caps:nc});
      else jumps(nb,l,promo&&v.crown==='continue'?p*2:p,np,nc,sub,v,[dr,dc]);
      subs.push(sub);
    }
    // A flying king must land where it can capture again, if any landing square allows it.
    const more=x=>x.caps.length>nc.length,cont=subs.some(s=>s.some(more));
    for(const s of subs)for(const x of s)if(!cont||more(x))out.push(x);
  }
  if(!any&&path.length>1)out.push({path,caps:capd});
}
function genMoves(b,side,v=ENGLISH){
  const n=v.size,simple=[];let caps=[];
  for(let i=0;i<n*n;i++){
    const p=b[i];if(!p||Math.sign(p)!==side)continue;
    const b2=b.slice();b2[i]=0;jumps(b2,i,p,[i],[],caps,v);
    if(caps.length)continue;
    const fly=Math.abs(p)===2&&v.flyingKings;
    for(const[dr,dc]of dirs(p,v)){
      for(let r=Math.floor(i/n)+dr,c=i%n+dc;r>=0&&r<n&&c>=0&&c<n&&!b[r*n+c];r+=dr,c+=dc){simple.push({path:[i,r*n+c],caps:[]});if(!fly)break;}
    }
  }
  if(v.kingFirst&&caps.some(m=>Math.abs(b[m.path[0]])===2))caps=caps.filter(m=>Math.abs(b[m.path[0]])===2);
  if(caps.length&&v.maxCapture){const mx=Math.max(...caps.map(m=>m.caps.length));caps=caps.filter(m=>m.caps.length===mx);}
  if(caps.length>1&&v.maxCapture==='italian')caps=italianPick(b,caps);
  if(caps.length>1&&v.maxCapture==='spanish'){const k=m=>m.caps.filter(c=>Math.abs(b[c])===2).length,mx=Math.max(...caps.map(k));caps=caps.filter(m=>k(m)===mx);}
  return caps.length?caps:simple;
}
// Italian precedence among captures of equal length: with a king rather than a man, then the most
// kings taken, then the sequence that meets a king first (kings flags compared in jump order).
function italianPick(b,caps){
  const keep=(f)=>{const mx=Math.max(...caps.map(f));caps=caps.filter(m=>f(m)===mx);};
  keep(m=>Math.abs(b[m.path[0]])===2?1:0);
  keep(m=>m.caps.filter(c=>Math.abs(b[c])===2).length);
  const fl=m=>m.caps.map(c=>Math.abs(b[c])===2?'1':'0').join('');
  const best=caps.map(fl).sort().pop();
  return caps.filter(m=>fl(m)===best);
}
function applyMove(b,m,v=ENGLISH){
  const n=v.size,nb=b.slice(),from=m.path[0],to=m.path[m.path.length-1];let p=nb[from];
  nb[from]=0;for(const c of m.caps)nb[c]=0;
  if(Math.abs(p)===1){
    const row=lastRow(p,n),at=s=>Math.floor(s/n)===row;
    if(v.crown==='continue'?m.path.slice(1).some(at):at(to))p*=2;
  }
  nb[to]=p;return nb;
}
function evalB(b,v=ENGLISH){
  const n=v.size,kv=v.flyingKings?300:175;let s=0;
  for(let i=0;i<n*n;i++){const p=b[i];if(!p)continue;const r=Math.floor(i/n),c=i%n;let x=Math.abs(p)===2?kv:100+(p>0?n-1-r:r)*4;if(c>1&&c<n-2&&r>1&&r<n-2)x+=4;s+=Math.sign(p)*x;}
  return s;
}
// bud: optional node budget {left}; when it runs out the search throws OUT and the caller
// keeps the move of the last depth it finished.
const OUT={};
function negamax(b,side,d,a,be,v,bud){
  if(bud&&--bud.left<0)throw OUT;
  const ms=genMoves(b,side,v);if(!ms.length)return -100000-d;
  if(d<=0)return side*evalB(b,v);
  let best=-Infinity;
  for(const m of ms){const x=-negamax(applyMove(b,m,v),-side,d-1,-be,-a,v,bud);if(x>best)best=x;if(x>a)a=x;if(a>=be)break;}
  return best;
}
function pickAt(ms,b,side,depth,v,bud){
  let best=ms[0],bv=-Infinity;
  for(const m of ms){const x=-negamax(applyMove(b,m,v),-side,depth-1,-Infinity,-bv,v,bud);if(x>bv){bv=x;best=m;}}
  return best;
}
// Nodes the computer may search per move on boards larger than 8x8 (10x10 with flying kings
// branches far more) and on orthogonal boards (16 men each, rook-like kings): it deepens 2, 3, 4...
// up to the level's depth and stops at the budget, so a phone answers in about a second.
// Other 8x8 games search the full depth as before.
const AI_NODES=60000;
function aiPick(b,side,depth,v=ENGLISH,nodes=AI_NODES){
  const ms=genMoves(b,side,v).sort(()=>Math.random()-.5);
  if(v.size<=8&&!v.orth||ms.length<2)return pickAt(ms,b,side,depth,v);
  const bud={left:nodes};let best=pickAt(ms,b,side,Math.min(2,depth),v);
  for(let d=3;d<=depth;d++){
    try{best=pickAt([best].concat(ms.filter(m=>m!==best)),b,side,d,v,bud);}catch(e){if(e!==OUT)throw e;break;}
  }
  return best;
}
// Squares are numbered 1, 2, 3... over the dark squares, row by row from the top; orthogonal
// boards name every square a1-h8 instead (files from the left, ranks from the bottom).
const sqNum=(i,n=8,mirror=false)=>{let k=0;for(let j=0;j<=i;j++)if(isDarkSq(j,n,mirror))k++;return k;};
const sqName=(i,v=ENGLISH)=>v.orth?'abcdefghij'[i%v.size]+(v.size-Math.floor(i/v.size)):String(sqNum(i,v.size,v.mirror));
const notation=(m,v=ENGLISH)=>m.path.map(i=>sqName(i,v)).join(m.caps.length?'x':'-');
/*END*/

export { VARIANTS, ENGLISH, variantOf, isDarkSq, isPlaySq, initBoard, genMoves, applyMove, evalB, aiPick, AI_NODES, sqNum, sqName, notation };
