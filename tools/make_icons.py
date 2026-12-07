# Gera icons/icon{16,32,48,128}.png: o visor do sampler (moldura escura, trecho
# azul-petróleo, onda amarela picotada) com o corte em branco.
import os
from PIL import Image, ImageDraw

BODY = (28, 28, 28, 255)
SCREEN = (11, 111, 122, 255)
AMBER = (255, 173, 31, 255)
HOT = (240, 240, 240, 255)

BARS = [0.30, 0.55, 0.85, 0.60, 1.00, 0.70, 0.40, None, 0.50, 0.90, 0.65, 0.35]  # None = corte


def draw(size):
    s = 512
    im = Image.new('RGBA', (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle([16, 16, s - 16, s - 16], radius=110, fill=BODY)
    d.rounded_rectangle([60, 60, s - 60, s - 60], radius=70, fill=SCREEN)
    n = len(BARS)
    x0, x1 = 104, s - 104
    step = (x1 - x0) / n
    bw = step * 0.52
    mid = s / 2
    for i, h in enumerate(BARS):
        cx = x0 + step * (i + 0.5)
        if h is None:
            # o corte: uma linha fina inclinada
            d.line([(cx - 14, mid + 150), (cx + 14, mid - 150)], fill=HOT, width=22)
            continue
        hh = 130 * h
        d.rounded_rectangle([cx - bw / 2, mid - hh, cx + bw / 2, mid + hh], radius=bw / 2, fill=AMBER)
    return im.resize((size, size), Image.LANCZOS)


def main():
    out = os.path.join(os.path.dirname(__file__), '..', 'icons')
    os.makedirs(out, exist_ok=True)
    for size in (16, 32, 48, 128):
        draw(size).save(os.path.join(out, 'icon%d.png' % size))
    print('ok')


if __name__ == '__main__':
    main()
