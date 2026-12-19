# Writes the HarfBuzz reference for each line of samples.txt: ref-1.png, (Regular, the variable font's default
# instance) and refb-1.png, (Bold, the static KantumruyPro-Bold.ttf that libass picks for weight 700; White Khmer on
# black, drawn by PIL + raqm (HarfBuzz, language 'km') at 200 px with the project's font, cropped to the ink box. The
# PNGs are committed so the tests never need PIL. Run: python3 -I tools/khmer-ref/make-refs.py (needs Pillow with
# raqm)
import os, sys
from PIL import Image, ImageDraw, ImageFont, features

here = os.path.dirname(os.path.abspath(__file__))
font_file = os.path.join(here, '..', '..', 'fonts', 'KantumruyPro-VariableFont_wght.ttf')
if not features.check('raqm'):
    sys.exit('Pillow has no raqm (HarfBuzz) support: the reference would be shaped wrongly')
faces = {'ref': font_file, 'refb': os.path.join(here, '..', '..', 'fonts', 'KantumruyPro-Bold.ttf')}
fonts = {k: ImageFont.truetype(f, 200, layout_engine=ImageFont.Layout.RAQM) for k, f in faces.items()}
lines = [l.rstrip('\n') for l in open(os.path.join(here, 'samples.txt'), encoding='utf-8') if l.strip()]
for prefix, font in fonts.items():
    for i, text in enumerate(lines, 1):
        img = Image.new('L', (8000, 600), 0)
        ImageDraw.Draw(img).text((50, 150), text, font=font, fill=255, language='km')
        ink = img.point(lambda v: 255 if v > 100 else 0).getbbox()
        img.crop(ink).save(os.path.join(here, f'{prefix}-{i}.png'))
        print(f'{prefix}-{i}.png', ink)
