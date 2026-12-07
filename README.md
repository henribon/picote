# Picote Sampler

Extensão para Chrome (e Edge, Brave, Opera, Arc…) que **ouve o tom e o BPM** da aba, **grava o som da aba**, corta, **picota em até 64 fatias**, muda o tom num **pitch** simples, mixa cada fatia num **mixer** e **separa em stems**. Junta o Picote e o Ouvidinho num sampler só. Inspirada no Sample/Sample+, com cara de device de sampler de DAW: painel cinza claro, visor preto com o trecho cortado em azul-petróleo e a onda em amarelo, abas no cabeçalho e valores em caixinhas.

Tudo roda no seu computador: sem conta, sem servidor, sem anúncio.

Página: [bonbap.com.br/picote](https://bonbap.com.br/picote/) · baixar: [picote.zip](https://github.com/henribon/picote/releases/latest/download/picote.zip). O [Ouvidinho](https://github.com/henribon/ouvidinho) agora faz parte do Picote Sampler (botão **Ouvir**).

## Instalar (modo desenvolvedor)

1. Baixe o [picote.zip](https://github.com/henribon/picote/releases/latest/download/picote.zip) e extraia. Vai aparecer uma pasta `picote`. (Ou clone este repositório.)
2. Abra `chrome://extensions` e ative o **Modo do desenvolvedor**.
3. **Carregar sem compactação** → escolha a pasta `picote`.
4. Fixe o ícone do Picote Sampler na barra.

Se o Ouvidinho também estiver instalado, desative um dos dois: os dois usam `Alt+Shift+O` e o Chrome não deixa duas extensões ouvirem a mesma aba ao mesmo tempo.

Requer Chrome 116 ou mais novo.

## Usar

- **Ícone do Picote Sampler** → popup com o botão de gravar e o botão **Ouvir**. Pode fechar o popup: a gravação continua e o tempo aparece no selo amarelo do ícone.
- **Alt+Shift+S** → mostra/esconde o gravador **por cima da página**. Arraste pelo cabeçalho, recolha com `–`.
- **Aba livre**: no gravador da página, o botão ao lado do `–` solta o Picote numa **janela que fica por cima de tudo**: mova para onde quiser (até para fora do navegador) e mude o tamanho puxando a borda. O mesmo botão (ou fechar a janela) devolve para a página.
- **Simples** (no cabeçalho) → só o essencial: gravar, ver o **BPM** e o **tom** bem grandes, mudar o tom (`−` / `+`, *Muda junto* ou *Mantém*), tocar e **Salvar**. Clique de novo para voltar ao editor completo.
- **Alt+Shift+R** → grava/para direto, sem abrir nada.
- **Alt+Shift+O** → começa/para de ouvir o tom e o BPM da aba. O tom aparece no selo do ícone.
- Botão direito na página → *Picote Sampler: mostrar nesta página*.

Ao parar, a gravação vai para a **biblioteca** (busca por nome ou site, agrupada por dia) e abre no **editor**. Gravações só de silêncio não são salvas. O silêncio do começo e do fim já vem cortado (dá para desligar nos ajustes).

Durante a gravação aparecem, ao vivo, o nível, o **BPM** e o **tom** (motor do Ouvidinho). Eles ficam guardados com a gravação.

### Ouvir

O botão **Ouvir** abre a tela do Ouvidinho: ouve a aba por uns segundos e mostra o **tom** (com nome falado, Camelot e relativa), o **BPM** e a afinação, com a escala marcada num teclado. Depois disso o valor fica travado e segue conferindo; *Ouvir de novo* recomeça. Se o BPM vier dobrado ou pela metade (o mesmo pulso pode ser 90 ou 180), use **÷2** ou **×2** ao lado dele. O detector já prefere a faixa de 70 a 140; drum & bass (174) aparece como 87 e se resolve com ×2. *Copiar* copia algo como `Am (8A) · 128 BPM` e **MIDI da escala** baixa (ou arrasta para a DAW) a escala em MIDI no BPM detectado.

Ouvir e gravar usam a mesma escuta: dá para começar a gravar enquanto ouve (e o contrário) sem cortar nada. Parar de ouvir não para a gravação.

### Editor

| Aba | O que faz |
| --- | --- |
| **Corte** | Arraste as bordas da onda ou a barra da régua para mover o trecho. **Zoom** como no Ableton: a lupa ao lado da onda alterna entre o corte e a gravação inteira, `+`/`−` aproximam e afastam; na régua, arraste para baixo/cima para aproximar/afastar e para os lados para rolar; `Ctrl` + rodinha também dá zoom. A faixa fina em cima mostra a gravação inteira com o trecho visível marcado (clique ou arraste nela para ir a outro ponto). Início/duração/fim digitáveis, *Ajustar ao som*, *Tudo*, *Normalizar*, **BPM ÷2 / ×2** (fica salvo com a gravação) e *1* e *2 compassos* (pelo BPM). |
| **Picote** | *Nos ataques* (com sensibilidade), *Partes iguais* (2 a 64) ou *À mão* (tecla `S` ou duplo clique). Cada fatia vira um pad: clique toca, arraste para fora salva. **MIDI das fatias** gera uma nota por fatia (a partir do C1), no tempo em que cada uma começa: com as fatias num drum rack, a sequência volta igual. |
| **Pitch** | Transpõe a gravação inteira: *−12*, *−1*, *+1*, *+12* semitons e *Fino* (±50 cents; duplo clique zera). **Tempo**: *Muda junto* (como acelerar o disco: mais agudo fica mais rápido) ou *Mantém* (muda só o tom, a duração e o BPM ficam iguais). O visor mostra o tom novo (Am → Cm, com Camelot), o BPM e a duração. Vale para tocar, Salvar, Arraste e fatias; é o mesmo *Tom* do Master no Mixer. |
| **Mixer** | Um canal por fatia mais o **Master**. Cada canal tem EQ de 3 bandas (Grave/Médio/Agudo), Tom (em semitons), Fade in/out, a **rack de efeitos** (a mesma ideia do BonBloop): **Filtro** DJ (para a esquerda fecha o agudo, para a direita tira o grave), **Drive**, **Dust** (sampler antigo + disco: menos bits e taxa, chiado e estalos), **Eco** (colcheia pontuada no BPM, pingue-pongue) e **Reverb**, fader de volume com medidor, **R** (reverso) e **M** (mudo). A cauda do eco e do reverb de uma fatia soa por cima das seguintes; com **loop** ligado, a cauda do fim volta no começo (o loop salvo emenda sem buraco). Knobs: arraste na vertical, `Shift` para ajuste fino, duplo clique volta ao padrão. *Copiar para todas* repete os ajustes de uma fatia nas outras. |
| **Stems** | Separa o trecho cortado (até 5 min) em Vozes, Bateria, Baixo e Outros, num mixer com solo, mudo e fader. Salva cada um, todos, ou abre o mix como gravação nova. |

**Salvar** grava em `Downloads/Picote/` (pasta configurável):

- **WAV** 44,1 / 48 / 96 kHz, 16 / 24 / 32 bits float;
- **MP3** 128 / 192 / 256 / 320 kbps (até 48 kHz);
- estéreo ou mono.

Fatias e stems vão para uma subpasta com o nome da gravação. O botão **Arraste** (e cada pad/stem) pode ser arrastado direto para a área de trabalho ou para a DAW (em MP3, só trechos de até 30 s; acima disso use Salvar).

Dica para a DAW: adicione `Downloads/Picote` uma vez ao navegador de arquivos (Ableton: *Places*; FL Studio: *Options › File settings*). Cada Salvar aparece lá.

### Atalhos do editor

`Espaço` toca · `L` loop · `Z` zoom no corte / ver tudo · `+` `−` zoom ·  `S` corta no cursor · `1`…`9`, `0` tocam as fatias (`Shift` +10) · `←` `→` escolhem a fatia · `Enter` toca a escolhida · `E` abre o mixer · `Del` apaga o corte · `Ctrl+Z` / `Ctrl+Shift+Z` desfaz/refaz · `Ctrl+S` salva · `Esc` para/recolhe.

## Limitações

- **Stems por processamento de sinal, sem IA.** Separação harmônico × percussivo (medianas no tempo e na frequência), centro do estéreo para a voz e faixa grave para o baixo. É rápida (uns 5 s por minuto de áudio) e as quatro partes somam exatamente o original, mas há vazamento entre elas, bem mais que num modelo neural (Demucs). Funciona melhor em gravação estéreo.
- Não grava páginas internas do navegador (`chrome://`, Chrome Web Store). Não funciona no Firefox nem no Safari.
- Em sites que isolam o armazenamento do iframe, o gravador na página avisa e abre as gravações numa aba do Picote.

## Arquivos

| Arquivo | Papel |
| --- | --- |
| `manifest.json` | Manifest V3 (atalhos `Alt+Shift+S/R/O`): `tabCapture`, `offscreen`, `activeTab`, `scripting`, `storage`, `unlimitedStorage`, `downloads`, `contextMenus` |
| `background.js` | Service worker: uma escuta por vez para ouvir e gravar, documento offscreen, atalhos, menu, selo com o tempo ou o tom |
| `offscreen.html/js`, `rec-worklet.js` | Abre o som da aba, devolve para os alto-falantes, mede tom/BPM o tempo todo, grava em estéreo quando pedido e salva na biblioteca |
| `content.js` | Põe o gravador/editor por cima da página (iframe da extensão num shadow DOM fechado) e o solta na aba livre (Document Picture-in-Picture) |
| `app.html/css/js` | Interface única: popup, gravador na página e aba cheia |
| `sampler.js` | Tela Ouvir, aba Pitch e MIDI das fatias |
| `lib/midi.js` | Arquivos MIDI da escala e das fatias |
| `lib/db.js` | Biblioteca em IndexedDB (gravações, áudio, stems) |
| `lib/dsp.js` | Corte, efeitos (EQ, filtro DJ, drive, dust, eco, reverb FDN), reamostragem (sinc), pitch sem mudar o tempo (WSOLA), WAV, MP3, detecção de ataques e separação em stems |
| `lib/stems-worker.js` | Roda a separação fora da interface |
| `lib/encode-worker.js` | Codifica MP3 longos fora da interface |
| `lib/analyzer.js` | Detector de tom e BPM do Ouvidinho (idêntico ao do Ouvidinho) |
| `lib/vendor/lame.min.js` | [lamejs](https://github.com/zhuker/lamejs) 1.2.1 (LGPL, sem modificações; ver `LAME-LICENSE.txt`) |
| `icons/` | Gerados por `tools/make_icons.py` |

## Testes

```powershell
node test/test-dsp.js
node test/test-midi.js
node test/test-background.js
```

`test-dsp` confere WAV (16/24/32), MP3, corte de silêncio, reamostragem, pitch com e sem mudar o tempo, efeitos (filtro, drive, dust, eco no tempo, cauda do reverb), detecção de ataques, fatias e stems (que somados voltam ao original e põem cada instrumento na parte certa). `test-midi` confere os arquivos MIDI da escala e das fatias. `test-background` roda o service worker com um Chrome falso e confere a escuta compartilhada entre ouvir e gravar.

Para gerar o zip de instalação: `python tools/pack.py` (sai em `dist/picote.zip`).

Para ver a interface fora da extensão, com uma música sintética de 8 s:

```powershell
python -m http.server 8766
```

e abra `http://localhost:8766/test/preview.html` (acrescente `?mode=popup` ou `?mode=dock` para os outros tamanhos, `&float=1` para a aba livre). Fora da extensão, *Ouvir* usa a música sintética no lugar da aba.
