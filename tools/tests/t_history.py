import os,json
HERE=os.path.dirname(os.path.abspath(__file__));ROOT=os.path.abspath(HERE+'/../..')+'/'
from playwright.sync_api import sync_playwright
# Local history: each game saves its finished play (BG Stats payload) to localStorage 'fs-history'; the shell's History
# screen lists, filters, deletes, exports and imports it. Saving the same play twice updates the record.
fails=[]
def check(l,got,want=True):
    ok=got==want;print('ok  ' if ok else 'FAIL',l,'' if ok and want is True else got);ok or fails.append(l)
U='file://'+ROOT+'index.html'
def recs(pg):return pg.evaluate("(JSON.parse(localStorage.getItem('fs-history')||'{\"games\":[]}')).games")
with sync_playwright() as p:
    b=p.chromium.launch();ctx=b.new_context(viewport={'width':1100,'height':900},locale='en-US',accept_downloads=True);pg=ctx.new_page()
    errs=[];pg.on('pageerror',lambda e:errs.append(str(e)[:200]))
    msgs=[];pg.on('dialog',lambda d:(msgs.append(d.message),d.accept()))
    pg.goto(U+'#forest');pg.wait_for_timeout(1500)
    for g in ['forest','moor','smoky']:
        fr=pg.frame_locator('#f-'+g)
        check(g+' save button exists',pg.evaluate("document.getElementById('f-%s').contentDocument.querySelectorAll('#save-history').length"%g),1)
    # --- Forest: needs the review box ticked, like the BG Stats export
    fo=pg.frame_locator('#f-forest')
    fo.locator('#save-history').click();pg.wait_for_timeout(300)
    check('forest: unreviewed play is refused with the BG Stats message',any('review' in m.lower() for m in msgs),True)
    check('forest: nothing stored yet',recs(pg),[])
    fo.locator('#review').check(force=True);fo.locator('#save-history').click();pg.wait_for_timeout(300)
    r=recs(pg);check('forest: one record',len(r),1);check('forest: record game',r[0]['game'],'forest')
    check('forest: players saved',len(r[0]['players'])>=1 and all('name' in q and 'score' in q for q in r[0]['players']),True)
    fo.locator('#save-history').click();pg.wait_for_timeout(300)
    check('forest: saving again updates, no copy',len(recs(pg)),1)
    check('forest: status text',fo.locator('#hist-status').inner_text(),'Updated in history.')
    # --- Dartmoor and Smoky
    for g in ['moor','smoky']:
        pg.evaluate("show(%r)"%g);pg.wait_for_timeout(300);f=pg.frame_locator('#f-'+g)
        if g=='smoky':f.locator('#review').check(force=True)
        f.locator('#save-history').click(force=True);pg.wait_for_timeout(400)
        check(g+': record added',sorted(x['game'] for x in recs(pg)).count(g),1)
    check('three records after three games',len(recs(pg)),3)
    # --- History screen
    pg.evaluate("spOpen()");pg.wait_for_timeout(400)
    check('splash History button shows the count',pg.inner_text('#sp-hist').replace('\n',' ').strip(),'History (3)')
    pg.click('#sp-hist');pg.wait_for_timeout(300)
    check('history screen open',pg.evaluate("!document.getElementById('history').hidden"))
    check('three games listed',pg.locator('#h-list > li').count(),3)
    pg.click('#h-filter button[data-f="moor"]');check('filter Dartmoor',pg.locator('#h-list > li').count(),1)
    pg.click('#h-filter button[data-f="all"]')
    check('stats table has rows',pg.locator('#h-stats tr').count()>=2)
    with pg.expect_download() as dl:pg.click('#h-export')
    path=dl.value.path();data=json.load(open(path,encoding='utf-8'))
    check('export has all three',len(data['games']),3)
    # delete one, then import the file back
    pg.locator('#h-list .h-del').first.click();pg.wait_for_timeout(200)
    check('delete removes a game',pg.locator('#h-list > li').count(),2)
    pg.set_input_files('#h-import',path);pg.wait_for_timeout(400)
    check('import restores the game',len(recs(pg)),3)
    check('import message',pg.inner_text('#h-msg'),'1 game(s) imported.')
    open(ROOT+'tools/.work/bad.json','w').write('{"hello":1}') if os.path.isdir(ROOT+'tools/.work') else None
    if os.path.isfile(ROOT+'tools/.work/bad.json'):
        pg.set_input_files('#h-import',ROOT+'tools/.work/bad.json');pg.wait_for_timeout(300)
        check('bad file is refused',pg.inner_text('#h-msg'),'This file is not a Forest Shuffle history.');check('bad file changes nothing',len(recs(pg)),3)
    # language: German
    pg.click('#h-back');pg.evaluate("setLang('de');spRender()");pg.click('#sp-hist');pg.wait_for_timeout(300)
    check('German title',pg.inner_text('#h-title'),'Verlauf')
    check('German game name in the list','Mischwald' in pg.inner_text('#h-list'))
    # Escape closes history first, then the splash
    pg.keyboard.press('Escape');check('Escape closes history',pg.evaluate("document.getElementById('history').hidden"))
    check('splash still open after that',pg.evaluate("!document.getElementById('splash').hidden"))
    # clear all
    pg.click('#sp-hist');pg.click('#h-clear');pg.wait_for_timeout(200);check('delete all',recs(pg),[])
    check('no page errors',errs,[])
    b.close()
print('ALL OK' if not fails else 'FAILED %s'%fails)
raise SystemExit(1 if fails else 0)
