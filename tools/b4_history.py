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

# BG Stats hand-off. A normal browser just navigates to the link. In an installed home-screen app (iOS) a redirect from
# code does not reach the BG Stats app, only its web page. There the button tries window.open straight from the tap (no
# confirm dialog first) and also leaves a real link to tap underneath as the fallback.
BGOPEN_JS = r"""<script>
function fsStandalone(){return window.navigator.standalone===true||(window.matchMedia&&matchMedia('(display-mode: standalone)').matches)}
// In the installed app a dialog would use up the tap that lets the page open BG Stats, so it is skipped there.
function fsConfirmBG(m){return fsStandalone()?true:confirm(m)}
function fsOpenBG(u){
 if(!fsStandalone()){location.href=u;return}
 try{window.open(u,'_blank')}catch(e){}
 var box=document.getElementById('bg-open');
 if(!box){box=document.createElement('p');box.id='bg-open';box.setAttribute('role','status');box.setAttribute('aria-live','polite');
  var btn=document.getElementById('send')||document.querySelector('#bg-form button[type=submit]');var anchor=btn.closest('.export-actions')||btn.parentNode;anchor.insertAdjacentElement('afterend',box)}
 box.textContent='';var a=document.createElement('a');a.href=u;a.target='_blank';a.rel='noopener';a.className='switch primary';a.style.cssText='display:inline-block;padding:14px 20px;border-radius:12px;background:#566b48;color:#fff;font-weight:600;text-decoration:none;margin:8px 0';
 a.textContent='Tap to open BG Stats';box.appendChild(a);
 var h=document.createElement('span');h.className='hint';h.style.display='block';h.textContent='If BG Stats does not open, use \u201cCopy import link\u201d and open it in your browser.';box.appendChild(h);
 try{a.scrollIntoView({block:'center'})}catch(e){}}
</script>"""

def add_bgopen(t):
    i = t.rindex('</body>')
    return t[:i] + BGOPEN_JS + t[i:]
