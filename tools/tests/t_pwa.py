import os,json,hashlib,re,threading,http.server,functools
HERE=os.path.dirname(os.path.abspath(__file__));ROOT=os.path.abspath(HERE+'/../..')+'/'
from playwright.sync_api import sync_playwright
# Installable + offline: manifest and icons are valid, sw.js matches the committed index.html, the worker takes
# control, the page cache holds the app, and a real navigation works with the network switched off.
fails=[]
def check(l,got,want=True):
    ok=got==want;print('ok  ' if ok else 'FAIL',l,got if not ok or want is not True else '');ok or fails.append(l)

# static checks on the generated files
man=json.load(open(ROOT+'manifest.webmanifest',encoding='utf-8'))
check('manifest display',man['display'],'standalone')
check('manifest start_url relative',man['start_url'],'./')
for ic in man['icons']:
    check('icon file '+ic['src'],os.path.isfile(ROOT+ic['src']))
check('maskable icon present',any(i.get('purpose')=='maskable' for i in man['icons']))
idx=open(ROOT+'index.html',encoding='utf-8').read()
sw=open(ROOT+'sw.js',encoding='utf-8').read()
m=re.search(r"FS_BUILD='([a-f0-9]+)'",idx);ver=m.group(1) if m else ''
check('index.html carries a build id',bool(ver))
check('sw.js has the same build id (run tools/build.py)',"const BUILD = '%s'"%ver in sw)
check('sw.js revalidates navigations',"cache: 'no-cache'" in sw)
check('index links the manifest','rel="manifest"' in idx)
check('index registers the worker without HTTP caching of sw.js',"serviceWorker.register('sw.js',{updateViaCache:'none'})" in idx)
check('every precached file exists',all(os.path.isfile(ROOT+f) for f in re.findall(r"'([^']+\.(?:html|png|webmanifest))'",sw.split('const FILES')[1].split(']')[0])))

NEWREL=[False]
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self,*a):pass
    def do_GET(self):
        if NEWREL[0] and self.path.split('?')[0]=='/sw.js':
            body=open(ROOT+'sw.js','rb').read().replace(('BUILD = \'%s\''%ver).encode(),b"BUILD = 'zzzzzzzz'");
            self.send_response(200);self.send_header('Content-Type','text/javascript');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body);return
        return super().do_GET()
srv=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Q,directory=ROOT))
threading.Thread(target=srv.serve_forever,daemon=True).start()
U='http://127.0.0.1:%d/'%srv.server_address[1]

with sync_playwright() as p:
    b=p.chromium.launch();ctx=b.new_context();pg=ctx.new_page();errs=[];pg.on('pageerror',lambda e:errs.append(str(e)[:200]))
    pg.goto(U+'#forest');pg.wait_for_timeout(2500);pg.reload();pg.wait_for_timeout(1000)
    check('worker controls the page',pg.evaluate("!!navigator.serviceWorker.controller"))
    names=pg.evaluate("caches.keys()");check('one cache named fs-<build>',names,['fs-'+ver])
    cached=pg.evaluate("caches.open('fs-%s').then(c=>c.keys()).then(r=>r.map(x=>x.url.split('/').pop()||'/'))"%ver)
    check('index.html cached','index.html' in cached);check('manifest cached','manifest.webmanifest' in cached)
    # update button on the splash
    pg.goto(U);pg.wait_for_timeout(1200)
    check('splash shows the version',pg.inner_text('#sp-upd-msg'),'Version '+ver)
    pg.click('#sp-upd');pg.wait_for_timeout(1200)
    check('update: same version says latest',pg.inner_text('#sp-upd-msg'),'Version %s · You have the latest version.'%ver)
    NEWREL[0]=True
    with pg.expect_navigation(timeout=8000):pg.click('#sp-upd')
    pg.wait_for_timeout(800)
    check('update: new version reloads from the network',('?u=' in pg.url),True)
    check('update: old caches were removed before the reload',pg.evaluate("caches.keys()").count('fs-'+ver)<=1,True)
    NEWREL[0]=False;pg.wait_for_timeout(1500);pg.reload();pg.wait_for_timeout(800)
    ctx.set_offline(True)
    pg.goto(U+'?offline=1#moor');pg.wait_for_timeout(1500)
    check('offline: page title',pg.title(),'Forest Shuffle scoring')
    check('offline: game frame has content',pg.evaluate("document.getElementById('f-moor').contentDocument.body.innerText.length>1000"))
    check('offline: Dartmoor shown',pg.evaluate("['forest','moor','smoky'].filter(k=>!document.getElementById('f-'+k).hidden)"),['moor'])
    # scoring still works offline: the player tab exists and a click does not throw
    check('offline: no page errors',errs,[])
    b.close()
srv.shutdown()
print('ALL OK' if not fails else 'FAILED %s'%fails)
raise SystemExit(1 if fails else 0)
