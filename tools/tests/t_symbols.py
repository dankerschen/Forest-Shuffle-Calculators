# Alpine / Woodland Edge symbols: Blueberry and Capercaillie are Alpine cards; five Exploration cards carry a Woodland Edge symbol.
import os, sys
from playwright.sync_api import sync_playwright
HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.join(HERE, '..', '.work')
bad = []
def check(label, got, want):
    ok = got == want
    print(('ok   ' if ok else 'FAIL ') + label, got if not ok else '')
    if not ok: bad.append(label)
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('file://' + os.path.abspath(os.path.join(WORK, 'forest.html')))
    pts = lambda cards, who: pg.evaluate("""([cards,who])=>{const st={version:2,players:[{name:'T',cards:Object.fromEntries(Object.entries(cards).map(([k,n])=>[k,{n}]))}]};
        const q=validate(st).players[0];return calculate(q,[q],false).rows[who]}""", [cards, who])
    info = pg.evaluate("()=>Object.fromEntries(['blueberry','capercaillie'].map(i=>{const c=CARDS.find(c=>c.id===i);return [i,[c.box,c.tags.join()]]}))")
    check('Blueberry is an Alpine card', info['blueberry'], ['Alpine', 'plant,alpine'])
    check('Capercaillie is an Alpine card', info['capercaillie'], ['Alpine', 'bird,alpine'])
    check('Stone Pine counts Blueberry and Capercaillie as Alpine symbols', pts({'stone_pine': 1, 'blueberry': 1, 'capercaillie': 1}, 'stone_pine'), 3)
    check('Wildcat counts only Woodland Edge cards (itself + Blackthorn)', pts({'european_wildcat': 1, 'blackthorn': 1, 'blueberry': 1}, 'european_wildcat'), 2)
    check('Wildcat counts the five Exploration cards with a Woodland Edge symbol',
          pts({'european_wildcat': 1, 'cardinal': 1, 'robin': 1, 'wild_tulip': 1, 'say_s_firefly': 1, 'white_stork': 1}, 'european_wildcat'), 6)
    check('no page errors', errs, [])
    b.close()
print('ALL OK' if not bad else 'FAILED: ' + ', '.join(bad)); sys.exit(1 if bad else 0)
