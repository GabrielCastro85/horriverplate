const test = require('node:test');
const assert = require('node:assert/strict');
const { createExportQueue } = require('../services/exportQueue');
const { captureScale } = require('../services/imageRenderer');

test('serializa preparação e renderização, aceita chamadas internas e limita espera', async () => {
  const queue = createExportQueue(1);
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const events = [];
  const first = queue(async () => {
    events.push('prepare');
    await gate;
    await queue(async () => events.push('render'));
    events.push('closed');
  });
  const second = queue(async () => events.push('second'));
  await assert.rejects(queue(async () => {}), { code: 'EXPORT_QUEUE_FULL' });
  await Promise.resolve();
  assert.deepEqual(events, ['prepare']);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(events, ['prepare', 'render', 'closed', 'second']);
  await queue(async () => events.push('recovered'));
});

test('libera fila após falha', async () => {
  const queue = createExportQueue();
  await assert.rejects(queue(async () => { throw new Error('falha simulada'); }), /falha simulada/);
  assert.equal(await queue(() => 42), 42);
});

test('mantém resolução de cartões pequenos e limita área dos grandes', () => {
  assert.equal(captureScale(720, 900, 1.35), 1.35);
  for (const [w,h] of [[900,2050],[720,4500],[1080,5500]]) {
    const scale = captureScale(w,h,1.6);
    assert(w*h*scale*scale <= 3000000);
    assert(Math.max(w,h)*scale <= 4096);
    assert(scale >= .5);
  }
  assert.throws(() => captureScale(900,40000,1.6), /extensa/);
  assert.throws(() => captureScale(0,100,1), /inválidas/);
});

test('timeout durante abertura fecha o navegador tardio antes de liberar a fila', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const events = [];
  let resolveLaunch;
  const launch = new Promise(resolve => { resolveLaunch = resolve; });
  const moduleMock = { exports: {} };
  const queue = createExportQueue();
  vm.runInNewContext(fs.readFileSync(require.resolve('../services/imageRenderer'), 'utf8'), {
    module: moduleMock, __dirname: require('node:path').join(__dirname, '../services'),
    require: name => name === 'puppeteer' ? { launch: () => launch, executablePath: () => '' }
      : name === './exportQueue' ? { enqueueExport: queue }
      : name === 'fs' ? { existsSync: () => false, readFileSync: () => { throw Error('no cgroup'); } }
      : require(name),
    process, Buffer, global: {}, console: { log() {}, warn() {}, error() {} },
    setTimeout: (fn, ms) => setTimeout(fn, ms >= 5000 ? 10 : ms), clearTimeout,
  });
  const renderer = moduleMock.exports;
  const failed = renderer.renderImageFromHtml({ html:'<div/>', timeout:5000 });
  const rejected = assert.rejects(failed, /Tempo limite/);
  const next = renderer.enqueueImageJob(() => events.push('next'));
  await new Promise(resolve => setTimeout(resolve, 25));
  assert.deepEqual(events, []);
  resolveLaunch({ process: () => null, close: async () => { events.push('closed'); } });
  await rejected;
  await next;
  assert.deepEqual(events, ['closed', 'next']);
});

test('exporta times sorteados e resultado semanal com os templates reais', { skip: process.env.IMAGE_EXPORT_SMOKE !== '1' }, async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const ejs = require('ejs');
  const sharp = require('sharp');
  const { renderImageFromHtml } = require('../services/imageRenderer');
  const root = path.resolve(__dirname, '..');
  const dataUri = (file, type) => `data:${type};base64,${fs.readFileSync(path.join(root,file)).toString('base64')}`;
  const logo = 'data:image/png;base64,' + (await sharp(path.join(root,'public/img/logo.jpg')).resize(384,384,{fit:'cover'}).png().toBuffer()).toString('base64');
  const playerPhoto = 'data:image/jpeg;base64,' + (await sharp(path.join(root,'public/img/logo.jpg')).resize(220,220,{fit:'cover'}).jpeg({quality:88}).toBuffer()).toString('base64');
  const fontCss = [['Bebas Neue','BebasNeue-Regular.ttf',400],['Manrope','Manrope-Regular.ttf',400],['Manrope','Manrope-SemiBold.ttf',600]].map(([family,file,weight]) => `@font-face{font-family:'${family}';font-weight:${weight};src:url('${dataUri('public/fonts/'+file,'font/ttf')}')}`).join('');
  const common = { baseUrl:'http://localhost:3000', logoMarkUrl:logo, logoIconUrl:logo, fontCss };
  const teams = ['Vermelho','Azul','Preto','Amarelo'].map((color,i) => ({name:`Time ${color}`,colorName:color,players:Array.from({length:7},(_,j)=>({nome:`Jogador Teste ${i*7+j+1}`,pos:['ZAG','MEI','ATA'][j%3]}))}));
  const lineup = await ejs.renderFile(path.join(root,'views/share/lineup_card.ejs'), {...common,teams,goalkeepers:[{nome:'Goleiro Teste'}],matchDate:'2026-11-24',matchDescription:'Teste local',exporting:true});
  const topScores = Array.from({length:7},(_,i)=>({player:{name:`Jogador Teste ${i+1}`,position:['GOL','ZAG','ZAG','MEI','MEI','ATA','ATA'][i],photoDataUri:playerPhoto},finalRating:9-i*.25}));
  const weeklySelection = ['GOL','ZAG','MEI','ATA'].map(key=>({key,players:topScores.filter(s=>s.player.position===key)}));
  const voting = await ejs.renderFile(path.join(root,'views/share/voting_result.ejs'),{...common,match:{playedAt:'2026-11-24T23:00:00Z',description:'Teste local'},awards:{craque:topScores[0]},topScores:topScores.slice(0,5),weeklySelection,selectionFieldUrl:dataUri('public/img/weekly-selection-field.jpg','image/jpeg')});
  // Both are requested together: the shared queue must finish one before opening the next browser.
  const images = await Promise.all([
    renderImageFromHtml({html:lineup,selector:'.lc-card',width:720,height:1280,scaleToWidth:720,logPrefix:'[test:lineup]'}),
    renderImageFromHtml({html:voting,selector:'.vrc-card',width:720,height:1280,deviceScaleFactor:1.6,logPrefix:'[test:weekly]'}),
  ]);
  fs.mkdirSync(path.join(root,'.cache'),{recursive:true});
  for (let i=0;i<images.length;i++) {
    const metadata=await sharp(images[i]).metadata();
    assert(metadata.width>500 && metadata.height>500);
    assert(metadata.width*metadata.height<=3005000);
    fs.writeFileSync(path.join(root,'.cache',`export-${i===0?'lineup':'weekly'}-verified.jpg`),images[i]);
  }
});
