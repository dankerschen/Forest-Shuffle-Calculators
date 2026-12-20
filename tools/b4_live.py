# Game side of live sessions: two small hooks per game, read by the shell (the shell holds the connection).
#   __fsLive.apply(session)  load a session object into the game and redraw (keeps this device's own tab)
#   __fsLive.focus(i)        show seat i (player i) in the game
# The shell watches the game's own localStorage key for changes, so the games need no other change.
LIVE_HOOKS = {
 'forest': """window.__fsLive={
 blank:function(n){return player(n)},
 active:function(){return state.active},
 apply:function(o){var a=state.active;state=validate(o);state.active=Math.max(0,Math.min(a|0,state.players.length-1));render();try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){}},
 focus:function(i){if(state.players[i]){state.active=i;render();save()}}};""",
 'moor': """window.__fsLive={
 blank:function(n){return {id:uid(),name:n,state:emptyForest()}},
 active:function(){return forestSession.players.findIndex(function(p){return p.id===forestSession.activeId})},
 apply:function(o){var id=forestSession.activeId;saveSession();forestSession=validateSession(o);if(forestSession.players.some(function(p){return p.id===id}))forestSession.activeId=id;applySession();persistSession()},
 focus:function(i){var p=forestSession.players[i];if(p)switchPlayer(p.id)}};""",
 'smoky': """window.__fsLive={
 blank:function(n){return fresh(n)},
 active:function(){return state.active},
 apply:function(o){var a=state.active,d=state.dark;state=validate(o);state.active=Math.max(0,Math.min(a|0,state.players.length-1));state.dark=d;render();save()},
 focus:function(i){if(state.players[i]){state.active=i;render();save()}}};""",
}

# A "Live session" button next to "Save game to history" (so it sits in the game's session tools). It only exists when the
# page has a sync server address; the shell opens the host/join screen, or the seat list when a session is running.
LIVE_BTN = r"""<script>(function(){
var cfg;try{cfg=window.parent&&window.parent!==window&&window.parent.FS_SYNC}catch(e){}
if(!cfg||!cfg.apiUrl)return;var a=document.getElementById('save-history');if(!a)return;
var b=document.createElement('button');b.type='button';b.id='live-session';b.className=a.className;b.textContent='Live session';
b.addEventListener('click',function(){window.parent.postMessage({fsLive:1},'*')});
a.parentNode.insertBefore(b,a.nextSibling)})()</script>"""

def add_live(t, game):
    i = t.rindex('</body>')
    return t[:i] + '<script>' + LIVE_HOOKS[game] + '</script>' + LIVE_BTN + t[i:]
