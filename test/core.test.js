// 実行：node --test
const {test}=require('node:test'),A=require('node:assert/strict'),U=require('../web/core.js');
// 実機の出力例．PX4-GPSDrivers（BSD-3-Clause）tests/gps-parser-test.cpp より
const REAL='#UNIHEADINGA,89,GPS,FINE,2251,168052600,0,0,18,11;SOL_COMPUTED,NARROW_INT,0.3718,67.0255,-0.7974,0.0000,0.8065,3.3818,"999",31,21,21,18,3,01,3,f3*ece5bb07';
const run=(scn,ms=15000)=>{const d=new U.Demo(),r=new U.Rx();d.scn=scn;let t=1e4;for(let i=0;i<ms/50;i++){t+=50;d.step(.05).forEach(l=>r.feed(l,t))}return{r,t,d,dg:U.diagnose(r,{now:t,state:'open',base:.5})}};
test('実機のUNIHEADINGAを読める',()=>{const r=new U.Rx();A.equal(r.feed(REAL,1),'UNIHEADINGA');A.deepEqual([r.hdg.len,r.hdg.hdg,r.hdg.pitch,r.hdg.hs,r.hdg.ps,r.hdg.used],[.3718,67.0255,-.7974,.8065,3.3818,21])});
test('CRCが違う行は捨てて数える',()=>{const r=new U.Rx();A.equal(r.feed(REAL.replace('ece5bb07','ffffffff'),1),null);A.equal(r.bad,1);A.equal(r.hdg,null)});
test('資料の例：GGA，GSV，GSVH',()=>{const r=new U.Rx();
  A.equal(r.feed('$GNGGA,055234.00,4004.73879510,N,11614.19821957,E,1,28,0.7,61.8089,M,-8.4923,M,,*50',1),'GNGGA');A.ok(Math.abs(r.gga.lat-40.0789799183)<1e-9);
  r.feed('$GPGSV,2,1,08,03,29,287,33,04,14,313,23,32,37,141,44,31,65,039,46,1*63',1);r.feed('$GPGSVH,2,1,08,16,28,217,38,32,39,140,45,03,29,290,32,31,66,033,50,1*2F',1);
  A.equal(r.live('m',2).length,4);A.equal(r.live('s',2).length,4);A.equal(Object.fromEntries(r.live('s',2)).G31.cn,50)});
test('更新周期：複数行のGSVを1回と数える',()=>{const {r,t}=run('ok');A.ok(Math.abs(r.rate('UNIHEADINGA',t)-10)<.2);A.ok(Math.abs(r.rate('GPGSV',t)-1)<.1)});
for(const [scn,want] of Object.entries({ok:'ok ok ok ok ok off',weak:'ok ok ok warn warn off',noslave:'ok ok ok bad bad off',noant:'ok bad bad ok bad off',mute:'bad off off off off off',rtk:'ok ok ok ok ok ok'}))
  test('診断：'+scn,()=>{const {r,dg}=run(scn);A.equal(r.bad,0);A.equal(dg.map(x=>x.st).join(' '),want)});
test('出力の停止と再開がデモに効く',()=>{const {d}=run('ok');d.command('UNLOG UNIHEADINGA');A.equal(d.per.UNIHEADINGA,0);d.command('UNIHEADINGA 0.05');A.equal(d.per.UNIHEADINGA,.05)});
