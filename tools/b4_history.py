# Local game history, game side. exec'd by build.py.
# Each game gets a "Save game to history" button next to its BG Stats buttons. The record is built from the game's own
# BG Stats payload (names, scores, rank, winner, date), so it stays per game and nothing is mixed between games.
# Records live in localStorage 'fs-history' ({v:1,games:[...]}); the shell's History screen reads and edits them.
# Saving the same play again (same sourcePlayId) updates the record instead of adding a copy.
HIST_JS = r'''<script>(function(){
var CFG=window.__fsHist;if(!CFG)return;var KEY='fs-history';
function read(){try{var o=JSON.parse(localStorage.getItem(KEY)||'null');return o&&Array.isArray(o.games)?o.games:[]}catch(e){return[]}}
function save(){var d=CFG.get();if(!d)return null;
 var rec={id:String(d.sourcePlayId||Date.now()),game:CFG.game,date:d.playDate,savedAt:Date.now(),
  players:d.players.map(function(p){return{name:p.name,score:p.score,rank:p.rank,winner:!!p.winner}})};
 if(d.location)rec.location=d.location;if(d.durationMin!=null&&isFinite(d.durationMin))rec.durationMin=d.durationMin;
 var all=read(),i=all.findIndex(function(g){return g.id===rec.id&&g.game===rec.game}),upd=i>=0;
 if(upd)all[i]=rec;else all.push(rec);
 localStorage.setItem(KEY,JSON.stringify({v:1,games:all}));return upd}
var anchor=document.querySelector(CFG.after);if(!anchor)return;
var b=document.createElement('button');b.type='button';b.id='save-history';b.className=anchor.className||'switch';
b.textContent='Save game to history';
var st=document.createElement('p');st.id='hist-status';st.setAttribute('role','status');st.setAttribute('aria-live','polite');
anchor.parentNode.insertBefore(b,anchor.nextSibling);
(anchor.closest('.export-actions')||anchor.parentNode).insertAdjacentElement('afterend',st);
b.addEventListener('click',function(){var upd;
 try{upd=save()}catch(e){alert(e&&e.message?e.message:'Could not save');return}
 if(upd===null)return;st.textContent=upd?'Updated in history.':'Saved to history.'});
})()</script>'''

def hist_js(game, getter, after):
    cfg = "<script>window.__fsHist={game:'%s',get:function(){return %s},after:'%s'}</script>" % (game, getter, after)
    return cfg + HIST_JS

def add_history(t, game, getter, after):
    i = t.rindex('</body>')
    return t[:i] + hist_js(game, getter, after) + t[i:]
