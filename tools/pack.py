# Gera dist/picote-<versão>.zip e dist/picote.zip com uma pasta "picote" pronta
# para "Carregar sem compactação" no Chrome (sem testes nem ferramentas).
import json
import os
import zipfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
FILES = ['manifest.json', 'background.js', 'content.js', 'offscreen.html', 'offscreen.js',
         'rec-worklet.js', 'app.html', 'app.css', 'sampler.js', 'app.js', 'README.md']
DIRS = ['lib', 'icons']


def main():
    os.chdir(ROOT)
    ver = json.load(open('manifest.json', encoding='utf8'))['version']
    files = list(FILES)
    for d in DIRS:
        for dp, _, fn in os.walk(d):
            for f in fn:
                files.append('/'.join(os.path.normpath(os.path.join(dp, f)).split(os.sep)))
    missing = [f for f in files if not os.path.isfile(f)]
    if missing:
        raise SystemExit('faltando: ' + ', '.join(missing))
    os.makedirs('dist', exist_ok=True)
    for out in ('dist/picote-%s.zip' % ver, 'dist/picote.zip'):
        with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
            for f in sorted(files):
                z.write(f, 'picote/' + f)
    print('%d arquivos, %d KB -> dist/picote.zip' % (len(files), os.path.getsize('dist/picote.zip') // 1024))


if __name__ == '__main__':
    main()
