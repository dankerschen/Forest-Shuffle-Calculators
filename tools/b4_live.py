# Game side of live sessions: two small hooks per game, read by the shell (the shell holds the connection).
#   __fsLive.apply(session)  load a session object into the game and redraw (keeps this device's own tab)
#   __fsLive.focus(i)        show seat i (player i) in the game
# The shell watches the game's own localStorage key for changes, so the games need no other change.
LIVE_HOOKS = {
 'forest': """window.__fsLive={
 apply:function(o){var a=state.active;state=validate(o);state.active=Math.max(0,Math.min(a|0,state.players.length-1));render();try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){}},
 focus:function(i){if(state.players[i]){state.active=i;render();save()}}};""",
 'moor': """window.__fsLive={
 apply:function(o){var id=forestSession.activeId;saveSession();forestSession=validateSession(o);if(forestSession.players.some(function(p){return p.id===id}))forestSession.activeId=id;applySession();persistSession()},
 focus:function(i){var p=forestSession.players[i];if(p)switchPlayer(p.id)}};""",
 'smoky': """window.__fsLive={
 apply:function(o){var a=state.active,d=state.dark;state=validate(o);state.active=Math.max(0,Math.min(a|0,state.players.length-1));state.dark=d;render();save()},
 focus:function(i){if(state.players[i]){state.active=i;render();save()}}};""",
}

def add_live(t, game):
    i = t.rindex('</body>')
    return t[:i] + '<script>' + LIVE_HOOKS[game] + '</script>' + t[i:]
