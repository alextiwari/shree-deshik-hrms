"""Builds the Android launcher icons (SDI HRMS) and the in-app logo from the company logo (admin-web/public/sdi-logo.png).
Run from the repo root: python3 android-app/tool/make_icons.py"""
from PIL import Image, ImageDraw
import os
src = Image.open('admin-web/public/sdi-logo.png').convert('RGBA')
ImageDraw.Draw(src).rectangle((1070, 0, 1160, 80), fill=(0, 0, 0, 0))   # drop the TM mark for the small icon
mark = src.crop((520, 0, 1085, 720)); mark = mark.crop(mark.getbbox())
w, h = mark.size; side = max(w, h); sq = Image.new('RGBA', (side, side), (0, 0, 0, 0)); sq.paste(mark, ((side - w) // 2, (side - h) // 2), mark)
base = 'android-app/tool/icons'
for d, sc in {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}.items():
    os.makedirs(f'{base}/mipmap-{d}', exist_ok=True)
    n = int(48 * sc); bg = Image.new('RGBA', (n, n), (255, 255, 255, 255))
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0)); m = Image.new('L', (n, n), 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, n - 1, n - 1), radius=int(n * .22), fill=255); im.paste(bg, (0, 0), m)
    k = int(n * .70); im.alpha_composite(sq.resize((k, k), Image.LANCZOS), ((n - k) // 2, (n - k) // 2)); im.save(f'{base}/mipmap-{d}/ic_launcher.png')
    r = Image.new('RGBA', (n, n), (0, 0, 0, 0)); mr = Image.new('L', (n, n), 0); ImageDraw.Draw(mr).ellipse((0, 0, n - 1, n - 1), fill=255); r.paste(bg, (0, 0), mr)
    k2 = int(n * .62); r.alpha_composite(sq.resize((k2, k2), Image.LANCZOS), ((n - k2) // 2, (n - k2) // 2)); r.save(f'{base}/mipmap-{d}/ic_launcher_round.png')
    f = int(108 * sc); fg = Image.new('RGBA', (f, f), (0, 0, 0, 0)); k3 = int(60 * sc); fg.alpha_composite(sq.resize((k3, k3), Image.LANCZOS), ((f - k3) // 2, (f - k3) // 2)); fg.save(f'{base}/mipmap-{d}/ic_launcher_foreground.png')
os.makedirs(f'{base}/mipmap-anydpi-v26', exist_ok=True)
xml = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background"/>\n    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n</adaptive-icon>\n'
for nme in ('ic_launcher', 'ic_launcher_round'): open(f'{base}/mipmap-anydpi-v26/{nme}.xml', 'w').write(xml)
os.makedirs(f'{base}/values', exist_ok=True)
open(f'{base}/values/ic_launcher_background.xml', 'w').write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n')
sq.resize((512, 512), Image.LANCZOS).save('android-app/assets/logo.png')
print('icons ready')
