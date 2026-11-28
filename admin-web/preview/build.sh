set -e
cd /home/claude/preview
npx esbuild src/app.tsx --bundle --minify --format=iife --jsx=automatic --define:process.env.NODE_ENV='"production"' --outfile=out/app.js --log-level=warning
python3 -I - <<'PY'
from PIL import Image
import base64, io
def durl(path, w):
    im=Image.open(path); im.thumbnail((w, w*2)); b=io.BytesIO(); im.save(b,'PNG',optimize=True); return 'data:image/png;base64,'+base64.b64encode(b.getvalue()).decode()
B='/home/claude/shree-deshik-hrms/frontend/public/brand/'
logo=durl(B+'mark.png',160); icon=durl(B+'icon-256.png',64)
js=open('/home/claude/preview/out/app.js').read()
assert '</script' not in js
js=js.replace('__SDI_LOGO__', logo)
css=open('/home/claude/preview/src/styles.css').read()
html=f'''<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Shree Deshik HRMS Preview</title><link rel="icon" href="{icon}">
<link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<style>{css}</style>
<script>new MutationObserver(()=>{{for(const c of document.querySelectorAll('.stack td:not([data-l])')){{let i=0,p=c;while(p=p.previousElementSibling)i+=p.colSpan;c.dataset.l=c.closest('table').rows[0].cells[i]?.textContent||''}}}}).observe(document,{{childList:true,subtree:true}})</script>
</head><body><div id="root"></div>
<script>{js}</script></body></html>'''
open('/home/claude/preview/out/index.html','w').write(html); print(len(html)//1024,'KB')
PY
