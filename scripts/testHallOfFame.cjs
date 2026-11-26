const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const source=fs.readFileSync(path.join(__dirname,'../routes/index.js'),'utf8');
const start=source.indexOf('router.get("/hall-da-fama"');
const routeSource=source.slice(start,source.indexOf('// ==============================',start+50));
async function run(year, awards) {
  let handler, data, statsQuery;
  const prisma = {seasonAward:{findMany:async()=>awards},player:{findMany:async()=>[]},playerStat:{findMany:async query=>{
    statsQuery=query;
    return [{playerId:query.where.playerId.in[0],present:true,goals:3,assists:2,appearedInPhoto:true,rating:8},{playerId:query.where.playerId.in[0],present:false,goals:99,rating:10}];
  }}};
  new Function('router','prisma',routeSource)({get:(url,fn)=>{handler=fn;}},prisma);
  await handler({query:{year}}, {render:(view,locals)=>{data=locals;},status:()=>{throw Error('Route failed');}});
  const html=await ejs.renderFile(path.join(__dirname,'../views/hall_da_fama.ejs'), {...data,assetVersion:'test',thumbUrl:url=>url});
  return {data,statsQuery,html};
}
const awards=[2025,2024].map((year,i)=>({year,category:'MELHOR_JOGADOR',playerId:i+1,player:{id:i+1,name:`Campeão ${year}`,position:'MEI'}}));
test('ano anterior usa seus próprios vencedores e estatísticas, mantendo o histórico',async()=>{
  const {data,statsQuery,html}=await run('2024',awards);
  assert.equal(data.selectedSeasonYear,2024);
  assert.equal(data.latestSeasonYear,2025);
  assert.equal(data.hallFeatured.best.playerId,2);
  assert.equal(statsQuery.where.match.playedAt.gte.toISOString(),'2024-01-01T03:00:00.000Z');
  assert.equal(statsQuery.where.match.playedAt.lt.toISOString(),'2025-01-01T03:00:00.000Z');
  assert.equal(data.seasonPlayerStats[2].goals,3);
  assert.equal(data.seasonPlayerStats[2].ratingAvg,8);
  assert.deepEqual(data.seasonHistory.map(s=>s.year),[2025]);
  assert.match(html,/Os nomes de 2024/);
  assert.match(html,/Prêmio ainda não publicado/);
});
test('ano ausente, inválido ou ainda não publicado usa a última temporada oficial',async()=>{
  for(const year of [undefined,'abc','2026']) {
    const {data,html}=await run(year,awards);
    assert.equal(data.selectedSeasonYear,2025);
    assert.equal(data.hallFeatured.best.playerId,1);
    assert.doesNotMatch(html,/href="\/hall-da-fama\?year=2026"/);
  }
});
test('sem premiações renderiza estado vazio sem buscar estatísticas',async()=>{
  const {data,statsQuery,html}=await run('2026',[]);
  assert.equal(data.selectedSeasonYear,null);
  assert.equal(statsQuery,undefined);
  assert.match(html,/A história está sendo escrita/);
});
