import os
HERE=os.path.dirname(os.path.abspath(__file__));ROOT=os.path.abspath(HERE+'/../..')+'/'
from playwright.sync_api import sync_playwright
# BG Stats hand-off. In a normal browser the button navigates to the BG Stats link. In an installed home-screen app
# (navigator.standalone on iOS) a redirect from code does not reach the app, so a real link to tap is shown instead.
fails=[]
def check(l,got,want=True):
    ok=got==want;print('ok  ' if ok else 'FAIL',l,'' if ok and want is True else got);ok or fails.append(l)
U='file://'+ROOT+'index.html'
PRE='https://app.bgstatsapp.com/createPlay.html?data='
with sync_playwright() as p:
    b=p.chromium.launch()
    for mode in ['browser','standalone']:
        for g in ['forest','smoky','moor']:
            ctx=b.new_context(viewport={'width':420,'height':900},locale='en-US')
            if mode=='standalone':ctx.add_init_script("Object.defineProperty(navigator,'standalone',{get:()=>true})")
            reqs=[];ctx.route('**/*',lambda r:(reqs.append(r.request.url),r.abort()) if r.request.url.startswith('https://app.bgstatsapp.com') else r.continue_())
            pg=ctx.new_page();errs=[];dlg=[];pg.on('pageerror',lambda e:errs.append(str(e)[:200]));pg.on('dialog',lambda d:(dlg.append(d.message),d.accept()))
            pg.goto(U+'#'+g);pg.wait_for_timeout(1200);f=pg.frame_locator('#f-'+g)
            if g!='moor':f.locator('#review').check(force=True);f.locator('#send').click(force=True)
            else:f.locator('#bg-form button[type=submit]').click(force=True)
            pg.wait_for_timeout(800)
            link=pg.evaluate("(()=>{try{return document.getElementById('f-%s').contentDocument.querySelector('#bg-open a').href}catch(e){return ''}})()"%g)
            if mode=='browser':
                check(f'{g} browser: navigates to BG Stats',any(r.startswith(PRE) for r in reqs));check(f'{g} browser: still asks to confirm',len(dlg)>=1);check(f'{g} browser: no tap link',link,'')
            else:
                check(f'{g} app: tries to open BG Stats straight from the tap',any(r.startswith(PRE) for r in reqs));check(f'{g} app: no confirm dialog',dlg,[]);check(f'{g} app: page stays on the scorer',pg.evaluate("!!document.getElementById('f-%s')"%g));check(f'{g} app: tap link points at BG Stats',link.startswith(PRE))
                check(f'{g} app: link is visible',f.locator('#bg-open a').is_visible());check(f'{g} app: link text',f.locator('#bg-open a').inner_text(),'Tap to open BG Stats')
                check(f'{g} app: opens outside the app (target=_blank)',f.locator('#bg-open a').get_attribute('target'),'_blank')
            check(f'{g} {mode}: no page errors',errs,[]);ctx.close()
    b.close()
print('ALL OK' if not fails else 'FAILED %s'%fails);raise SystemExit(1 if fails else 0)
