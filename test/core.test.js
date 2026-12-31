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

/* ======== 出典のある実例の行 ========
   SF＝SparkFun Unicore GNSS Arduino Library 2.0.3（UM980の例．cpp，structs.h，Ex番号のあとは行の番号）
   PX＝PX4-GPSDrivers 7c04b48（BSD-3-Clause）．nmea.cppとashtech.cppの注釈の行は一般のNMEAの例で，Unicore製とは限らない
   ST＝s-taka.orgの記事（高橋賢，2022-12-29）．UM982 R4.10Build5251の実機の記録．昌樹さんが保存したPDFで読んだ
   検索＝ウェブ検索の要約に出てきた行．原文は読んでいない
   どれも検査の値が合う（下の xorOf と crcOf で，core.js とは別に計算する）．実機で確かめた行は1つもない */
const EXAMPLES=[ // [行，出典，種類（nmea，uni，rs返事）]
  ['$GNGGA,181535.00,,,,,0,00,9999.0,,,,,,*43','SF cpp:1382','nmea'],
  ['$GNGGA,055234.00,4004.73879510,N,11614.19821957,E,1,28,0.7,61.8089,M,-8.4923,M,,*50','R1.2','nmea'],
  ['$GPGGA,172814.0,3723.46587704,N,12202.26957864,W,2,6,1.2,18.893,M,-25.669,M,2.0,0031*4F','PX nmea.cpp:216','nmea'],
  ['$GNGGA,092721.00,2926.688113,N,11127.771644,E,2,08,1.11,106.3,M,-20,M,1.0,3721*53','PX nmea.cpp:217','nmea'],
  ['$GNRMC,092721.00,A,2926.688113,N,11127.771644,E,0.780,,200520,,,D,V*1D','PX nmea.cpp:430','nmea'],
  ['$GPGST,172814.0,0.006,0.023,0.020,273.6,0.023,0.020,0.031*6A','PX nmea.cpp:541','nmea'],
  ['$GNGST,091200.54,45,,,,1.2,0.77,2.2*70','PX nmea.cpp:542','nmea'],
  ['$GNGST,092720.50,43,,,,2.6,2.6,5.9*49','PX nmea.cpp:543','nmea'],
  ['$GPGSV,2,1,08,03,29,287,33,04,14,313,23,32,37,141,44,31,65,039,46,1*63','R1.2','nmea'],
  ['$GPGSVH,2,1,08,16,28,217,38,32,39,140,45,03,29,290,32,31,66,033,50,1*2F','R1.2','nmea'],
  ['$GQGSV,1,1,02,02,70,095,50,07,42,163,47,8*64','検索（中国語版R1.1）','nmea'],
  ['$GPGSV,4,1,13,02,02,213,,03,-3,000,,11,00,121,,14,13,172,05*67','PX nmea.cpp:654','nmea'],
  // ツールで値を使わない種類
  ['$GNGNS,092721.00,2926.68811,N,11127.77164,E,DNNN,08,1.11,106.3,-20,1.0,3721,V*0D','PX nmea.cpp:340','nmea'],
  ['$GNGSA,A,3,82,67,74,68,73,80,83,,,,,,0.99,0.53,0.84,2*09','PX nmea.cpp:601','nmea'],
  ['$GNGSA,A,3,12,19,06,17,02,09,28,05,,,,,2.38,1.10,2.11,1*05','PX nmea.cpp:602','nmea'],
  ['$GNGSA,A,3,27,04,16,08,09,26,31,11,,,,,1.96,1.05,1.65,1*08','PX nmea.cpp:603','nmea'],
  ['$PASHR,POS,2,10,125410.00,5525.8138702,N,03833.9587380,E,131.555,1.0,0.0,0.007,-0.001,2.0,1.0,1.7,1.0,*34','PX ashtech.cpp:250','nmea'],
  [REAL,'PX tests/gps-parser-test.cpp:82','uni'],
  ['#UNIHEADINGA,88,GPS,FINE,2251,175391000,0,0,18,13;SOL_COMPUTED,NARROW_INT,0.3500,88.4714,-1.5969,0.0000,1.0175,2.8484,"999",28,18,18,12,3,01,3,f3*2888f737','PX tests/gps-parser-test.cpp:103','uni'],
  ['#AGRICA,68,GPS,FINE,2063,454587000,0,0,18,38;GNSS,236,19,7,26,6,16,9,4,4,12,10,9,306.7191,10724.0176,-16.4796,0.0089,0.0070,0.0181,67.9651,29.3584,0.0000,0.003,0.003,0.001,-0.002,0.021,0.039,0.025,40.07896719907,116.23652055432,67.3108,-2160482.7849,4383625.2350,4084735.7632,0.0140,0.0125,0.0296,0.0107,0.0198,0.0128,40.07627310896,116.11079363322,65.3740,0.00000000000,0.00000000000,0.0000,454587000,38.000,16.723207,-9.406086,0.000000,0.000000,8,0,0,0*e9402e02','PX tests/gps-parser-test.cpp:123','uni'],
  ['#VERSIONA,61,GPS,FINE,2242,374462000,0,0,18,187;"UM982","R4.10Build5251","HRPT00-S10C-P","2310415000002-LR21B3223211894","ff2706a52d661a3d","2021/11/26"*8f89b0b8','ST','uni'],
  ['#GPSIONA,90,GPS,FINE,2242,375034000,0,0,18,25;2.048909664154053e-08,0.000000000000000e+00,-5.960464477539062e-08,1.192092895507812e-07,1.413120000000000e+05,-1.966080000000000e+05,0.000000000000000e+00,1.966080000000000e+05,27,0,0,0*e2747736','ST','uni'],
  ['#VERSION,92,GPS,FINE,2289,167126600,0,0,18,155;UM980,R4.10Build7923,HRPT00-S10C-P,2310415000001-MD22B1224961040,ff3bd496fd7ca68b,2022/09/28*45d62771','SF cpp:1866','uni'],
  ['#VERSION,98,GPS,UNKNOWN,1,711000,0,0,18,144;UM980,R4.10Build7923,HRPT00-S10C-P,2310415000001-MD22B1224961040,ff3bd496fd7ca68b,2022/09/28*55f61e51','SF structs.h:83','uni'],
  ['$command,MODE,response: OK*5D','SF cpp:428','rs'],
  ['$command,VERSION,response: OK*04','SF cpp:1865','rs'],
  ['$command,config,response: OK*54','SF cpp:2008','rs'],
  ['$command,badResponse,response: PARSING FAILD NO MATCHING FUNC  BADRESPONSE*40','SF cpp:1162','rs'],
  ['$command,CONFIG BASEANTENNAMODEL "ADVNULLANTENNA" "Unknown" 123 NO,response: OK*1F','SF Ex22:50','rs'],
  ['$command,CONFIG BASEANTENNAMODEL "ADVNULLANTENNA" "a0001" 0 NO,response: OK*37','SF Ex22:56','rs'],
  ['$command,CONFIG BASEANTENNAMODEL 0123456789012345678901234567890 0123456789012345678901234567890 123 USER,response: OK*50','SF Ex22:62','rs'],
  ['$command,CONFIG BASEANTENNAMODEL "0123456789012345678901234567" "0123456789012345678901234567" 123 USER,response: OK*50','SF Ex22:71','rs'],
  ...['config eth1 dhcp,response: OK*03','unlog,response: OK*21','gngga 10,response: OK*17','unlog gngga,response: OK*69','config sbas enable msas,response: OK*7A','versiona,response: OK*45','versionb,response: OK*46',
    'rtcm1077 10,response: OK*76','rtcm1230 10,response: PARSING FAILD NO MATCHING FUNC  RTCM1230*61','obsvma,response: OK*5A','gpsiona onchanged,response: OK*70','gpsephemerisa 10,response: OK*02','qzssephemerisa 10,response: OK*6D',
    'navicephema 10,response: PARSING FAILD NO MATCHING FUNC  NAVICEPHEMA*41','navicephemerisa 10,response: PARSING FAILD NO MATCHING FUNC  NAVICEPHEMERISA*41',
    'irnssephema 10,response: PARSING FAILD NO MATCHING FUNC  IRNSSEPHEMA*41','irnssephemerisa 10,response: PARSING FAILD NO MATCHING FUNC  IRNSSEPHEMERISA*41'].map((x)=>['$command,'+x,'ST','rs']),
  ...['HEADING2,CONFIG HEADING2 FIXLENGTH*6F','HEADING,CONFIG HEADING FIXLENGTH*6F','UNDULATION,CONFIG UNDULATION AUTO*2B'].map((x)=>['$CONFIG,'+x,'ST','rs']),
  ['$devicename,COM3*65','SF cpp:174','rs'],
  ['#MODE,97,GPS,FINE,2389,337235000,0,0,18,969;MODE ROVER SURVEY,*18','SF cpp:484','rs'],
  ['#MODE,97,GPS,FINE,2389,338172000,0,0,18,968;MODE BASE TIME 60,*72','SF cpp:485','rs'],
  ['#MODE,97,GPS,FINE,2283,499142000,0,0,18,22;MODE BASE -1280206.5680 -4716804.4030 4086665.4840,*60','SF cpp:486','rs'],
  ['#MODE,81,GPS,FINE,2230,547967000,0,0,18,518;MODE ROVER SURVEY,*1B','検索（公式資料）','rs'],
  ...['ANTENNA,CONFIG ANTENNA POWERON*7A','NMEAVERSION,CONFIG NMEAVERSION V410*47','RTK,CONFIG RTK TIMEOUT 120*6C','RTK,CONFIG RTK RELIABILITY 3 1*76','PPP,CONFIG PPP TIMEOUT 120*6C',
    'DGPS,CONFIG DGPS TIMEOUT 300*6C','RTCMB1CB2A,CONFIG RTCMB1CB2A ENABLE*25','ANTENNADELTAHEN,CONFIG ANTENNADELTAHEN 0.0000 0.0000 0.0000*3A','PPS,CONFIG PPS ENABLE GPS POSITIVE 500000 1000 0 0*6E',
    'SIGNALGROUP,CONFIG SIGNALGROUP 2*16','ANTIJAM,CONFIG ANTIJAM AUTO*2B','AGNSS,CONFIG AGNSS DISABLE*70','BASEOBSFILTER,CONFIG BASEOBSFILTER DISABLE*70','COM1,CONFIG COM1 115200*23','COM2,CONFIG COM2 115200*23',
    'COM3,CONFIG COM3 115200*23','BASEANTENNAMODEL,CONFIG BASEANTENNAMODEL "ADVNULLANTENNA NULL" "1234" 123 NO*1D'].map((x)=>['$CONFIG,'+x,'SF cpp:2009〜2025','rs']),
  ['$CONFIG,MASK,MASK 5.0*25','SF cpp:772','rs'],
];
// 推測の形．実例ではない．擬似UM982と同じ形で，検査の値だけ計算したもの（docs/UM982.md）
const GUESSED=['$CONFIG,SIGNALGROUP,CONFIG SIGNALGROUP 3 6*01','$CONFIG,SIGNALGROUP,CONFIG SIGNALGROUP 4 5*05','$CONFIG,HEADING,CONFIG HEADING OFFSET 0.0 0.0*29',
  '$CONFIG,COM1,CONFIG COM1 460800*2E','$command,UNLOG,response: OK*01','$command,SAVECONFIG,response: OK*55','$command,RESET,response: OK*0B',
  '$command,FRESET,response: OK*4D','$command,UNILOGLIST,response: OK*4A','$command,GPGSVH 1,response: OK*52'];
// 出典に書いてあるが，どちらの計算でも検査が合わない行．資料の誤記か，作りかけの例とみて，読まない
const WRONG=['$CONFIG,COM1,CONFIG COM1 460800*65'/*公式資料（検索）*/,'$GPZDA,172809.456,12,07,1996,00,00*45'/*PX nmea.cpp:130*/,'$GNGLL,3150.712345,N,11711.912345,E,062735.00,A,A*76'/*PX nmea.cpp:170*/,
  '$GPGNS,091547.00,5114.50897,N,00012.28663,W,AA,10,0.83,111.1,45.6,,,V*71'/*PX nmea.cpp:339*/,'$GNVTG,,T,,M,0.683,N,1.265,K*30'/*PX nmea.cpp:764*/,'$GNVTG,,T,,M,0.780,N,1.445,K*33'/*PX nmea.cpp:765*/,
  '$GNGNS,182243.00,4908.088781,N,12233.7501,W,AAAAN,24,0.6,191.8178,-33.6291,,,S*50'/*PX nmea.cpp:341*/];

// 検査の計算．core.jsの表を使う計算とは別に，1ビットずつ計算する
const xorOf=(s)=>[...s].reduce((x,c)=>x^c.charCodeAt(0),0);
const crcOf=(s)=>{let c=0;for(const ch of s){c^=ch.charCodeAt(0);for(let k=0;k<8;k++)c=c&1?(c>>>1)^0xedb88320:c>>>1}return c>>>0};
/* 1つの文の検査が，約束のどれかで合っているか */
const sound=(text)=>{
  const m=/^([$#])(.*)\*([0-9a-fA-F]+)$/s.exec(text);
  if(!m)return false;
  const [,mark,body,sum]=m,v=parseInt(sum,16);
  if(sum.length===8)return mark==='#'&&crcOf(body)===v;
  const reply=mark==='$'?/^(command|config|devicename),/i.test(body):/^(MODE|UNILOGLIST),/i.test(body);
  return sum.length===2&&((mark==='$'&&xorOf(body)===v)||(reply&&(xorOf(body)===v||xorOf(mark+body)===v)));
};
const example=(start)=>EXAMPLES.find(([l])=>l.startsWith(start))[0]; // 行を足しても，ずれない
const near=(a,b,eps=1e-9)=>A.ok(a!==null&&Math.abs(a-b)<=eps,`${a} と ${b}`);
const feed=(...lines)=>{const r=new U.Rx();lines.forEach((l)=>r.feed(l,1000));return r};
const pick=(o,...keys)=>keys.map((k)=>o[k]);
const nmeaOf=(b)=>`$${b}*${(xorOf(b)&255).toString(16).toUpperCase().padStart(2,'0')}`;
const uniOf=(b)=>`#${b}*${crcOf(b).toString(16).padStart(8,'0')}`;
const heading=(ms,{sol='SOL_COMPUTED',type='NARROW_INT',len='0.5000',hdg='10.0000',pitch='1.0000',hs='0.2000',ps='0.4000',state='FINE',leap=18}={})=>
  uniOf(`UNIHEADINGA,89,GPS,${state},2251,${ms},0,0,${leap},11;${sol},${type},${len},${hdg},${pitch},0.0000,${hs},${ps},"999",31,21,21,18,3,01,3,f3`);
const gga=(utc,{lat='3517.71200000',ns='N',lon='13614.76600000',ew='E',q=1,alt='86.4000'}={})=>nmeaOf(`GNGGA,${utc},${lat},${ns},${lon},${ew},${q},28,0.7,${alt},M,37.1000,M,,`);
const hhmmss=(ms)=>{const d=new Date(ms).toISOString();return d.slice(11,13)+d.slice(14,16)+d.slice(17,22)};

test('実例の行：全部読める．検査の値は別の計算でも合う',()=>{
  for(const [line,from,kind] of EXAMPLES){
    const r=feed(line),name=/^.([^,]+)/.exec(line)[1];
    A.ok(sound(line),from);
    A.equal(r.feed(line,1001),name,from);
    A.deepEqual([r.lines,r.bad,r.last],[2,0,1001],from);
    A.deepEqual(r.raw.map((x)=>[x.kind,x.text]),Array(2).fill([kind==='rs'?'rs':'',line]),from);
    A.deepEqual(Object.keys(r.msgs),kind==='rs'?[]:[name],from);
    if(kind!=='rs')A.deepEqual([r.msgs[name].kind,r.msgs[name].n],[kind,2],from);
  }
  for(const line of GUESSED){A.ok(sound(line),line);A.equal(feed(line).bad,0,line)}
});
test('実例の行：1つのRxに続けて読ませても同じ．全部を1行につなげても同じ',()=>{
  const lines=EXAMPLES.map(([l])=>l),n=(k)=>EXAMPLES.filter((e)=>e[2]!=='rs'&&e[0].startsWith(k)).length;
  for(const r of [feed(...lines),feed(lines.slice(0,30).join(''),lines.slice(30).join(''))]){
    A.equal(r.bad,0);
    A.deepEqual(r.raw.map((x)=>x.text),lines);
    A.deepEqual([r.msgs.GNGGA.n,r.msgs.UNIHEADINGA.n,r.msgs.GNGSA.n],[n('$GNGGA'),2,3]);
    A.deepEqual([r.port,r.ver],['COM3',null]); // $devicenameは，版の行よりあとにある．立ち上がり直したら，版を聞き直すまで分からない
  }
});
test('実例の行：版',()=>{
  const {ver}=feed(...EXAMPLES.map(([l])=>l).filter((l)=>!l.startsWith('$devicename')));
  A.deepEqual([ver.model,ver.date],['UM980','2022/09/28']);
});
test('実例の行：UM982の実機の一覧（ST）．版は引用符を外して読む．HEADING2を，HEADINGと取り違えない．送った綴りで返事が届く',()=>{
  const lines=EXAMPLES.filter(([,from])=>from==='ST').map(([l])=>l),r=feed(...lines);
  A.deepEqual([r.lines,r.bad,...pick(r.ver,'model','fw','date','sim')],[22,0,'UM982','R4.10Build5251','2021/11/26',false]);
  A.deepEqual(r.replies.filter((x)=>!x.ok).map((x)=>x.cmd),['rtcm1230 10','navicephema 10','navicephemerisa 10','irnssephema 10','irnssephemerisa 10']);
  A.deepEqual(r.cfg,{}); // 値のない書き方（FIXLENGTH）から，基線長を作らない
  A.deepEqual(feed('$CONFIG,HEADING2,CONFIG HEADING2 LENGTH 100 5*00'.replace(/^\$(.*)\*00$/,(_,b)=>nmeaOf(b))).cfg,{});
});
test('実例の頭：QZSSEPHEMERISAだけは，ポートの名前から始まり，時刻が秒．ほかの行と同じ並びとみなして，時刻を決めない（ST．記事では途中までなので，検査の値は計算したもの）',()=>{
  const line=uniOf('QZSSEPHEMERISA,COM1,0,90.0,FINE,2242,381050.000,2364033,0,18;194,378690.0,0,197,197,2242,2242,381600.0'),r=feed(line);
  A.deepEqual([r.bad,r.msgs.QZSSEPHEMERISA.n,r._clocks.length],[0,1,0]);
});
test('実例の行：検査が合わないものは読まない',()=>{
  for(const line of WRONG){A.ok(!sound(line),line);const r=feed(line);A.deepEqual([r.bad,r.last,r.raw[0].kind],[1,null,'er'],line)}
});
test('実例の値：GGA，RMC，GST',()=>{
  const g=feed(EXAMPLES[3][0]).gga;
  near(g.lat,29+26.688113/60);near(g.lon,111+27.771644/60);
  A.deepEqual(pick(g,'utc','q','n','hdop','alt','age','stn'),['092721.00',2,8,1.11,106.3,1,'3721']);
  const m=feed(EXAMPLES[4][0]).rmc;
  A.deepEqual([m.kt,m.crs,m.date],[0.78,null,'200520']);near(m.ms,0.40126666666666666);
  const s=feed(EXAMPLES[6][0]).gst;
  A.deepEqual([s.lat,s.lon,s.alt],[1.2,0.77,2.2]);near(s.h,Math.sqrt(2.0329)); // 1.44+0.5929
  A.equal(U.lineTime(EXAMPLES[6][0]),(9*60+12)*60e3+540);
});
test('実例の値：GSV．受信強度が空の衛星，負の仰角，QZSSの2桁の番号',()=>{
  const r=feed(EXAMPLES[11][0],EXAMPLES[10][0]);
  A.deepEqual(r.live('m',1000).map(([k,o])=>[k,o.el,o.az,o.cn]),[['G14',13,172,5],['J02',70,95,50],['J07',42,163,47]]);
  near(r.avg('m',1000),34);
});
test('実例の値：設定の一覧から入る項目',()=>{
  const r=feed(...EXAMPLES.filter((e)=>e[0].startsWith('$CONFIG')).map((e)=>e[0]),example('#MODE,81,'));
  A.deepEqual(U.values(r.cfg),{SIGNALGROUP:'2',COM1:115200,COM2:115200,COM3:115200,MODE:'ROVER SURVEY'});
  A.equal(feed(example('#MODE,97,GPS,FINE,2283,')).cfg.MODE.value,'BASE -1280206.5680 -4716804.4030 4086665.4840');
  A.equal(feed(example('#MODE,97,GPS,FINE,2389,338172000,')).cfg.MODE.value,'BASE TIME 60');
});
test('実例：途中までしか分からない行は，読めない行にする．形を推測して補えば，解なしになる',()=>{
  // 検索（R1.15）．資料の要約が途中で切れている
  const cut='#UNIHEADINGA,97,GPS,FINE,2190,365174000,0,0,18,12;INSUFFICIENT_OBS,NONE,0.0000,0.0000,0.0000,0.0';
  A.deepEqual([feed(cut).bad,feed(cut).hdg],[1,null]);
  const h=feed(uniOf(cut.slice(1)+'000,0.0000,0.0000,"",0,0,0,0,0,00,0,0')).hdg; // 続きは推測の形
  A.deepEqual(pick(h,'sol','type','ok','len','hdg','pitch','hs','ps','stn','used'),['INSUFFICIENT_OBS','NONE',false,null,null,null,null,null,null,0]);
});
test('実例：出力の一覧．検査のない1行目，数，行',()=>{
  // 検索（bettellam/GNSS_lowcost，公式資料）．1行目と，数23と，行の形だけが分かっている．行の数は減らしてある
  for(const head of ['#UNILOGLIST,92,GPS,FINE,2353,142915000,0,0,18,296;','#UNILOGLIST,66,GPS,FINE,2203,447089000,0,0,18,33;']){
    const r=feed(head,'2','GNGGA COM1 1','HWSTATUSA COM1 1');
    A.equal(r.bad,0);A.deepEqual([r.cfg['OUT.GPGGA'].value,r.cfg['OUT.UNIHEADINGA'].value],[1,0]);
  }
});

/* ======== 壊れた行 ======== */
const CORE=EXAMPLES.filter((e)=>e[2]!=='rs').map((e)=>e[0]);
test('1文字だけ違う行は，どこがどの文字に化けても読まない',()=>{
  // 検査の値は，1文字の違いなら必ず見つけられる．0x00〜0xFFを全部試す（16進の大文字と小文字は同じ値）
  const same=(a,b)=>/[0-9a-f]/i.test(b)&&a.toLowerCase()===b.toLowerCase();
  let n=0;
  for(const line of CORE.filter((l)=>l.length<200))for(let i=0;i<line.length;i++)for(let c=0;c<256;c++){
    const ch=String.fromCharCode(c),star=line.indexOf('*');
    if(ch===line[i]||(i>star&&same(line[i],ch)))continue;
    const r=new U.Rx();n++;
    if(r.feed(line.slice(0,i)+ch+line.slice(i+1),1)!==null||r.bad!==1)A.fail(`${i}文字目を${c}に：${line}`);
  }
  A.ok(n>4e5,`${n}通り`);
});
test('途中で切れた行：頭が欠けても，尻が欠けても読まない．次の行は読める',()=>{
  for(const [line] of EXAMPLES)for(let i=1;i<line.length;i++)for(const part of [line.slice(0,i),line.slice(i)]){
    const r=feed(part);
    if(r.last!==null)A.fail(`${part}`);
    A.equal(r.bad,1);A.equal(r.feed(REAL,2),'UNIHEADINGA');
    A.equal(r.feed(part+REAL,3),'UNIHEADINGA',part); // 改行が落ちて，次の行がくっついた
    A.deepEqual([r.lines,r.bad,r.msgs.UNIHEADINGA.n],[3,2,2]);
  }
});
test('2行，3行がくっついた行：間にゴミがあっても，全部の文を読む',()=>{
  const two=[EXAMPLES[1][0],EXAMPLES[18][0]],three=[...two,EXAMPLES[8][0]];
  for(const [lines,gap,bad] of [[two,'',0],[three,'',0],[three,' ',0],[three,'\xff\x00',1],[three,'$GNGGA,0552',1],[three,'#',1],[three,'*50',1],[three,'\xd3\x00\x13>\xd0',1]]){
    const r=feed(lines.join(gap));
    A.deepEqual([r.lines,r.bad,r.gga.alt,r.hdg.hdg],[1,bad,61.8089,88.4714],JSON.stringify(gap));
    A.deepEqual(r.raw.filter((x)=>x.kind==='').map((x)=>x.text),lines);
  }
});
test('前後のゴミ：0xFF，0x00，0xA0もエラーに数える．空白と改行は数えない',()=>{
  const g=EXAMPLES[1][0];
  for(const junk of ['\xff','\x00','\xa0','\x85','\x7f'])for(const line of [junk+g,g+junk]){
    const r=feed(line);A.deepEqual([r.gga.alt,r.bad,r.raw.find((x)=>x.kind==='er').text],[61.8089,1,junk]);
  }
  for(const line of [' '+g,'\t'+g+' \r\n'])A.equal(feed(line).bad,0);
  A.equal(feed('\x00\x00').bad,1);
});
test('検査が合っても，形がおかしい文は読まない',()=>{
  const bad=['','GNGGA','55,1','GNGGA,055234.00,4004.7,N,11614.1,E,1,28,0.7,61.8,M,-8.4,M,'/*欄が1つ足りない*/,'GNRMC,092721.00,A','GPGST,172814.0,0.006,0.023,0.020,273.6,0.023,0.020','GPGSV,2,1','GPGSV,2,1,08,03,29','GNGGA\x01,1,2',
    'GNGSA,A,3,\xff'];
  for(const b of bad){const r=feed(nmeaOf(b));A.deepEqual([r.last,r.bad,Object.keys(r.msgs)],[null,1,[]],b)}
  for(const b of ['','X','UNIHEADINGA','5A,1;2'])A.equal(feed(uniOf(b)).last,null,b);
});
test('知らない名前：数えるだけで，ほかの値は変えない．JavaScriptの中の名前でも壊れない',()=>{
  for(const name of ['constructor','toString','hasOwnProperty','valueOf','GNXYZ','PUBX','PMTK220'])for(const line of [uniOf(name+',1,GPS,FINE,2251,1000,0,0,18,1;1,2'),nmeaOf(name+',1,2')]){
    if(line[0]==='$'&&/[a-z]/.test(name)){A.deepEqual([feed(line).last,feed(line).bad],[null,1],line);continue} // NMEAの名前は大文字だけ
    const r=feed(line,line);
    A.deepEqual([r.bad,Object.keys(r.msgs),r.msgs[name].n],[0,[name],2],line);
    A.equal(U.fieldNames(name,r.msgs[name].f).length,2);
    A.deepEqual([r.gga,r.hdg,r.rmc,r.gst,r.agc,r.ver,r.rows.length],[null,null,null,null,null,null,0]);
  }
  A.equal(feed(nmeaOf('__proto__,1')).last,null);
  A.equal(feed(nmeaOf('UNIHEADINGA,89,GPS;SOL_COMPUTED,NARROW_INT,0.5,10,1,0,0.2,0.4')).hdg,null); // $で始まる方位の行はない
});
test('空の欄，数でない欄は，0ではなく値なしにする',()=>{
  const g=feed(nmeaOf('GNGGA,,,,,,1,,,,M,,M,,')).gga;
  A.deepEqual(g,{t:1000,utc:null,lat:null,lon:null,q:1,n:null,hdop:null,alt:null,age:null,stn:null});
  const x=feed(nmeaOf('GNGGA,055234.00,4004.7,E,11614.1,N,1, ,0x1f,1e3,M,,M,nan,')).gga; // 北と東の取り違え，空白だけ，16進，指数
  A.deepEqual(x,{t:1000,utc:'055234.00',lat:null,lon:null,q:1,n:null,hdop:null,alt:null,age:null,stn:null});
  A.deepEqual(feed(nmeaOf('GNRMC,,A,,,,,,,,,,A,V')).rmc,{t:1000,kt:null,ms:null,crs:null,date:null});
  A.deepEqual(feed(nmeaOf('GNGST,,,,,,,,')).gst,{t:1000,lat:null,lon:null,alt:null,h:null});
  const s=feed(nmeaOf('GPGSV,1,1,03,,45,100,40,00,45,100,40,05,,,41,1')).live('m',1000);
  A.deepEqual(s.map(([k,o])=>[k,o.el,o.az,o.cn]),[['G05',null,null,41]]);
});
test('欄が足りないUnicoreの行：例外を出さず，値なしにする',()=>{
  const names=['UNIHEADINGA','AGCA','FREQJAMSTATUSA','VERSIONA','VERSION','MODE','UNILOGLIST'];
  for(const name of names)for(const head of [',89',',89,GPS,FINE,2251,1000,0,0,18,1',',,,,,,,,,'])for(const body of ['',';',';,',';,,,,,,,,,,',';SOL_COMPUTED,NARROW_INT,0.5',';SOL_COMPUTED,NARROW_INT,0.5,400,1,0,0.2,0.4',';-1,-1,-1']){
    const line=uniOf(name+head+body),r=feed(line);
    A.equal(r.bad,0,line);
    if(r.hdg)A.deepEqual(pick(r.hdg,'ok','len','hdg','pitch','hs','ps'),[false,null,null,null,null,null],line);
    if(r.agc&&!body.startsWith(';SOL'))A.deepEqual([r.agc.m,r.agc.s],[[null,null,null],[null,null,null]],line);
    A.equal(U.diagnose(r,{now:1000,state:'open',base:0.5}).length,6);
    U.csv(r.rows);U.lineTime(line);
  }
});
test('長すぎる行：読まずに1件．コンソールに残すのは16384文字まで',()=>{
  const long='x'.repeat(16384)+EXAMPLES[1][0],r=feed(long);
  A.deepEqual([r.lines,r.bad,r.gga,r.raw[0].text.length],[1,1,null,16384]);
  A.equal(U.lineTime(long),null);
  A.equal(r.feed(EXAMPLES[1][0],2),'GNGGA');
});
test('意地の悪い行でも，時間がかからない',()=>{
  const cpu=()=>{const {user,system}=process.cpuUsage();return (user+system)/1000}; // 計算に使った時間[ms]．混んだPCで順番を待たされた時間は入らない
  for(const unit of ['$','#','*','$*','#a*','$command,',',response:','$command,a,response:','#UNILOGLIST,','#MODE,;*','$GNGGA,',' ','\x00','<'])for(const tail of ['','x','*00',',response: OK*00']){
    const line=(unit.repeat(16384/unit.length|0)).slice(0,16384-tail.length)+tail,t0=cpu(),r=feed(line),ms=cpu()-t0;
    A.ok(ms<1000,`${JSON.stringify(unit)} ${ms|0} ms`); // 手元では，どれも20 ms以下
    A.equal(r.last,null);
  }
});
test('返事の中の命令に，$，#，* が入っていても読む',()=>{
  // 命令に検査を付ける形（$RESET*55）は検索から．返事の形は推測（送った綴りのまま返る，という SF cpp:1162 の例から）
  const re=(cmd,text='OK')=>{const b=`$command,${cmd},response: ${text}`;return `${b}*${xorOf(b).toString(16).toUpperCase().padStart(2,'0')}`};
  for(const cmd of ['$RESET*55','#abc','a*b','$GPGGA 1*7F']){
    const r=feed(re(cmd),re(cmd,'PARSING FAILD NO MATCHING FUNC  '+cmd.toUpperCase()));
    A.deepEqual([r.bad,Object.keys(r.msgs),r.replies.map((x)=>[x.cmd,x.ok])],[0,[],[[cmd,true],[cmd,false]]],cmd);
  }
  const g=EXAMPLES[1][0],broken=re('$RESET*55').slice(0,-1)+'x';
  A.deepEqual([feed(broken+g).gga.alt,feed(broken+g).bad],[61.8089,1]); // 返事が壊れていても，後ろの文は読む
  // 乱数の試験で見つけた，切れた返事に次の返事がくっついて，全体の検査がたまたま合う行（種982と9）．後ろの返事を落とさない
  for(const [line,cmd] of [
    ['$GPGSV,4,1,13,02,02,213,,03,-3,000,,11,00,121,,14,13,172,05*67$command,CONFIG BASEANTENNAMODEL "ADVNULLANTENNA" "Unknown" 123 NO,resp,213,,03,-3,000,,11,00,121,,14,13,172,05*67$command,CONFIG BASEANTENNAMODEL "ADVNULLANTENNA" "Unknown" 123 NO,response: OK*1F','CONFIG BASEANTENNAMODEL "ADVNULLANTENNA" "Unknown" 123 NO'],
    ['$command,badResponse,response: PARSING FAILDM1,CONFIG COM1 115200*23$CONFIG,SIGNALGROUG SIGNALGROUP 2*16$command,badResponse,response: PARSING FAILD NO MATCHING FUNC  BADRESPONSE*40','badResponse'],
  ]){const r=feed(line);A.deepEqual([r.bad,r.replies.map((x)=>x.cmd)],[1,[cmd]],line)}
  const cfg=(cmd)=>Object.keys(feed(GUESSED.find((l)=>l.includes('HEADING OFFSET')),example('#MODE,81,'),re(cmd)).cfg).length;
  A.deepEqual([cfg('CONFIG'),cfg('$RESET*55'),cfg('$MODE ROVER UAV*12')],[3,0,2]);
});
test('MODEの返事は，新しい版がCRC-32で送ってきても設定として読む（推測の形）',()=>{
  const r=feed(uniOf('MODE,97,GPS,FINE,2389,337235000,0,0,18,969;MODE ROVER UAV,'));
  A.deepEqual([r.bad,r.cfg.MODE.value,Object.keys(r.msgs)],[0,'ROVER UAV',[]]);
});
test('出力の一覧：数の行が化けて小さくなっていたら，入れた値を取り消す',()=>{
  const head='#UNILOGLIST,92,GPS,FINE,2353,142915000,0,0,18,296;';
  const r=feed(head,'1','GPGGA COM1 1');
  A.equal(Object.keys(r.cfg).length,8);
  r.feed('UNIHEADINGA COM1 0.1',1010);
  A.deepEqual([r.cfg,r.bad],[{},0]);
  A.deepEqual(feed(head,'2','GPGGA COM1 1','GPGSV C0M1 1').cfg,{}); // 1行が化けた．数がそろわない
  A.equal(feed(head,'2','GPGGA COM1 1','GPGSV C0M1 1').bad,1);
  const o=feed(head,'2','GPGGA COM1 ONCHANGED','GPGSV COM1 1'); // ONCHANGEDは推測の形
  A.deepEqual([o.bad,'OUT.GPGGA' in o.cfg,o.cfg['OUT.GPGSV'].value],[0,false,1]);
  const bad=head.slice(0,-1)+';*00';
  A.equal(feed(bad,'1','GPGGA COM1 1').bad,3); // *XXがあるのに合わない
  A.equal(feed(head+EXAMPLES[1][0]).gga.alt,61.8089); // 後ろに文がくっついた
});

/* 種を固定した乱数（mulberry32） */
const random=(seed)=>()=>{seed=(seed+0x6d2b79f5)|0;let x=Math.imul(seed^(seed>>>15),1|seed);x=(x+Math.imul(x^(x>>>7),61|x))^x;return((x^(x>>>14))>>>0)/4294967296};
test('乱数で壊した行：例外を出さない．合わないものを読まない．壊れていない文と，次の行を取りこぼさない',()=>{
  const rnd=random(982),int=(n)=>Math.floor(rnd()*n),any=(a)=>a[int(a.length)],bytes=(n)=>Array.from({length:n},()=>String.fromCharCode(int(256))).join('').replace(/\n/g,'x');
  const garble=[ // 壊し方
    (s)=>{const a=[...s];for(let n=1+int(6);n--;)a[int(a.length)]=String.fromCharCode(int(256));return a.join('')}, // 化ける
    (s)=>{const a=[...s];for(let n=2+int(3);n--;)a[int(a.length)]=String.fromCharCode(33+int(94));return a.join('')}, // 表示できる文字に化ける
    (s)=>{const i=int(s.length);return s.slice(0,i)+s.slice(i+1+int(12))}, // 途中が落ちる
    (s)=>s.slice(0,int(s.length)),(s)=>s.slice(int(s.length)), // 切れる
    (s)=>{const i=int(s.length);return s.slice(0,i)+bytes(1+int(30))+s.slice(i)}, // バイナリが混じる
    (s)=>{const i=int(s.length);return s.slice(0,i)+any(['$','#','*','$GNGGA,','*50','\r','\x00',',',';','"'])+s.slice(i)},
    (s)=>{const i=int(s.length),j=int(s.length);return s.slice(0,i)+s.slice(j)}, // くり返し，抜け
  ];
  const fresh=()=>{const n=int(EXAMPLES.length+20);return n<EXAMPLES.length?EXAMPLES[n][0]:any([
    ()=>gga(hhmmss(int(86400e3/50)*50),{lat:`${String(int(90)).padStart(2,'0')}${(rnd()*59.9).toFixed(8).padStart(11,'0')}`,alt:(rnd()*3000).toFixed(4),q:int(6),ns:any(['N','S']),ew:any(['E','W'])}),
    ()=>heading(int(604800e3/50)*50,{hdg:(rnd()*359.9).toFixed(4),len:rnd().toFixed(4),pitch:(rnd()*20-10).toFixed(4)}),
    ()=>nmeaOf(`GPGSV,1,1,02,${1+int(32)},45,${int(360)},${int(60)},${1+int(32)},45,${int(360)},${int(60)},1`)])()};
  const value=(x)=>x.replace(/\*[^*]*$/,(c)=>c.toLowerCase()); // 検査の値の大文字と小文字だけの違いは，同じ文
  const r=new U.Rx();
  let t=0,lines=0,broken=0,passed=0,seq=0;
  for(let k=0;k<40000;k++){
    t+=20;
    const good=Array.from({length:1+int(3)},fresh),all=good.join(''),known=new Set(good.map(value));
    let s=all;
    for(let n=1+int(2);n--;)s=any(garble)(s);
    r.feed(s,t);
    lines+=2+/[^\t-\r ]/.test(s); // 中身のない行は数えない
    const texts=[];
    for(let i=r.raw.length-1;i>=0&&r.raw[i].seq>seq;i--)if(r.raw[i].kind!=='er')texts.push(r.raw[i].text);
    seq=r.raw.at(-1).seq;
    for(const x of texts){
      if(!sound(x))A.fail(`検査が合わない文を読んだ：${JSON.stringify(x)}`);
      if(!known.has(value(x))){passed++;if(/\*[0-9a-f]{8}$/i.test(x)&&x[0]==='#')A.fail(`CRC-32をすり抜けた：${x}`)}
    }
    // 壊れずに残っている文は，必ず読む
    for(const g of good)if(s.includes(g)&&!texts.includes(g))A.fail(`読み落とし：${JSON.stringify(g)}\n${JSON.stringify(s)}`);
    if(s!==all)broken++;
    // すぐ次の正しい行
    const alt=(k%5000)+0.25,az=((k*7)%3600)/10,ms=(k*50)%86400e3;
    A.equal(r.feed(gga(hhmmss(ms),{alt:alt.toFixed(4)}),t+1),'GNGGA');
    A.equal(r.feed(heading(ms+18000,{hdg:az.toFixed(4)}),t+2),'UNIHEADINGA');
    if(r.gga.alt!==alt||r.hdg.hdg!==az||r.gga.t!==t+1)A.fail('次の行の値が違う');
    seq=r.raw.at(-1).seq;
    if(k%50)continue;
    // 値はいつも，範囲の中か，値なし
    for(const [key,o] of r.live('m',t+2))A.ok(/^..?\d+$/.test(key)&&o.cn>0&&o.cn<=99&&(o.az===null||(o.az>=0&&o.az<360))&&(o.el===null||Math.abs(o.el)<=90),key);
    A.equal(U.diagnose(r,{now:t+2,state:'open',base:0.5}).length,6);
    A.ok(!/NaN|undefined/.test(U.csv(r.rows.slice(-200))));
  }
  A.equal(r.lines,lines);
  A.ok(broken>39000,`${broken}`);
  // NMEAの検査は1文字ぶんなので，2文字以上化けると256回に1回は合ってしまう．返事は2通りの計算を受けるので，その2倍まで
  A.ok(passed<broken*2/256,`すり抜け ${passed} / ${broken}`);
});
test('補正データの断片とゴミが混じった流れ：正しい行を1つも落とさない',()=>{
  const rnd=random(1005),int=(n)=>Math.floor(rnd()*n),sent=[];
  let stream='';
  for(let k=0;k<3000;k++){
    if(k%3===0){ // RTCMの枠の形をした乱数．途中に改行や$や#が入ることもある．行の前にだけ入る
      const n=int(300);
      stream+=String.fromCharCode(0xd3,n>>8,n&255,...Array.from({length:n+3},()=>int(256)));
    }
    const line=k%2?heading(k*50+18000):gga(hhmmss(k*50),{alt:(k/4).toFixed(4)});
    sent.push(line);stream+=line+'\r\n';
  }
  const r=new U.Rx(),got=[];
  let seq=0;
  stream.split('\n').forEach((l,i)=>{r.feed(l.replace(/\r$/,''),i*50);for(const x of r.raw.slice(-20))if(x.seq>seq&&x.kind==='')got.push(x.text);seq=r.raw.at(-1).seq});
  A.deepEqual(got,sent);
  A.ok(r.bad>=990&&r.bad<r.lines,`${r.bad} / ${r.lines}`);
});

/* ======== 時刻 ======== */
/* fromから20 Hzで流す．GGAと方位は同じ時刻．leapはその時刻のうるう秒 */
const stream=(from,ms,{leap=()=>18,label=hhmmss}={})=>{
  const r=new U.Rx(),truth=[];
  for(let i=0;i<ms;i+=50){
    const at=from+i,k=i/50,alt=100+k/100,az=(350+k/10)%360,week=(at-Date.UTC(1980,0,6)+leap(at)*1000)%604800e3;
    r.feed(gga(label(at),{alt:alt.toFixed(4)}),i+1);
    r.feed(heading(week,{hdg:az.toFixed(4),leap:leap(at)}),i+9);
    truth.push([at,alt,az]);
  }
  return{r,truth};
};
const paired=({r,truth},eps=1e-9)=>{
  A.equal(r.rows.length,truth.length);
  r.rows.forEach((row,i)=>{A.equal(row.utc,truth[i][0]%86400e3);near(row.alt,truth[i][1],eps);near(row.hdg,truth[i][2],eps)});
};
test('0時，週の変わり目をまたいでも，GGAと方位が同じ行にまとまる',()=>{
  for(const from of [Date.UTC(2026,11,27,23,59,55),Date.UTC(2026,11,26,23,59,37)/*土曜．GPSの週は23:59:42に変わる*/,Date.UTC(2026,11,31,23,59,55),Date.UTC(2026,11,27,3)]){
    const s=stream(from,10000);
    paired(s);
    for(const i of [0,99,100,199])near(s.r.utc(i*50+9),(from+i*50)%86400e3,8); // GGAと方位は，届く時刻が8 ms違う
  }
});
test('GPSの週の変わり目：週の始まりからのmsが0に戻る',()=>{
  A.equal(U.lineTime(heading(604799950)),86400e3-18050);
  A.equal(U.lineTime(heading(0)),86400e3-18000);
  A.equal(U.lineTime(heading(17950)),86400e3-50);
  A.equal(U.lineTime(heading(18000)),0);
});
test('うるう秒：23:59:60の1秒を，次の日の0秒の行と混ぜない',()=>{
  // うるう秒が2026-12-31の終わりに入ったとする（作り話．予定はない）．UTCは23:59:60.00〜.95を通り，GPSとの差は18秒から19秒になる
  const midnight=Date.UTC(2027,0,1),r=new U.Rx(),utc=[];
  for(let i=0;i<60;i++){ // 23:59:59から3秒
    const s=['235959','235960','000000'][Math.floor(i/20)],frac=String(i%20*5).padStart(2,'0'),gps=midnight-1000+i*50+18000-Date.UTC(1980,0,6);
    r.feed(gga(`${s}.${frac}`,{alt:`${i}.0000`}),i*50);
    r.feed(heading(gps%604800e3,{leap:i<40?18:19,hdg:`${i}.0000`}),i*50+8);
    utc.push([86399e3,0,0][Math.floor(i/20)]+i%20*50);
  }
  A.deepEqual(r.rows.map((x)=>[x.utc,x.alt,x.hdg]),utc.map((u,i)=>[u,i,i]));
  A.equal(r.gga.utc,'000000.95');
  A.deepEqual([U.lineTime(gga('235960.50')),U.lineTime(gga('125960.00'))],[500,null]);
});
test('時刻としておかしい値は使わない',()=>{
  for(const v of ['240000.00','126000.00','125961.00','12345.00','1234567.0','05:52:34','-15234.00','055234.','']){
    const r=feed(gga(v));
    A.deepEqual([U.lineTime(gga(v)),r.gga.utc,r.rows.length,r.utc(1000)],[null,null,0,null],v);
    A.equal(r.gga.alt,86.4); // 値そのものは出す
  }
  for(const [v,ms] of [['000000',0],['235959.99',86399990],['235959.9996',0],['055234.050',21154050]])A.equal(U.lineTime(gga(v)),ms,v);
  for(const [ms,o] of [[-1,{}],[604800000,{}],['',{}],[1000,{leap:''}],[1000,{state:'UNKNOWN'}]])A.equal(U.lineTime(heading(ms,o)),null);
  A.equal(U.lineTime(heading(18000).replace('GPS','BDS')),null); // 検査が合わない
  A.equal(U.lineTime(uniOf(heading(18000).slice(1,-9).replace('GPS','BDS'))),null); // GPS時刻でなければ，差が分からない
});
test('時刻が決まる前（UNKNOWN）：値は出すが，CSVの行と時計には使わない',()=>{
  const r=feed(heading(5000,{state:'UNKNOWN'}));
  A.deepEqual([r.hdg.hdg,r.rows.length,r.utc(1000),r.series('hdg').length],[10,0,null,1]);
});
test('CSV：周期の違う出力が，それぞれの時刻の行に入る',()=>{
  const r=new U.Rx(),day=Date.UTC(2026,11,27,3);
  for(let i=0;i<200;i++){ // 10秒．GGA 20 Hz，方位10 Hz，RMCとGSTとGSVは1 Hz．方位は40 ms遅れて届く
    const t=1000+i*50,at=day+i*50,u=hhmmss(at),week=(at-Date.UTC(1980,0,6)+18000)%604800e3;
    r.feed(gga(u,{alt:`${i}.5000`}),t);
    if(i%2===0)r.feed(heading(week,{hdg:`${i}.2500`}),t+40);
    if(i%20===0){r.feed(nmeaOf(`GNRMC,${u},A,,,,,${i}.0,${i}.5,271226,,,A,V`),t+41);r.feed(nmeaOf(`GNGST,${u},1,1,1,0,0.${i+100},0.2,0.3`),t+42);r.feed(nmeaOf(`GPGSV,1,1,01,05,45,100,${20+i/20},1`),t+43)}
  }
  const [head,...lines]=U.csv(r.rows).slice(1).trimEnd().split('\r\n').map((l)=>l.split(',')),at=(l,w)=>l[head.findIndex((h)=>h.startsWith(w))];
  A.equal(lines.length,200);
  lines.forEach((l,i)=>{
    const one=i%20===0;
    A.deepEqual([at(l,'UTC'),at(l,'標高 ['),at(l,'方位 ['),at(l,'方位の解'),at(l,'対地速度'),at(l,'進路'),at(l,'緯度σ'),at(l,'主 平均')],
      [`03:00:${String(Math.floor(i/20)).padStart(2,'0')}.${String(i%20*50).padStart(3,'0')}`,`${i}.5000`,i%2?'':`${i}.2500`,i%2?'':'NARROW_INT',one?(i*1852/3600).toFixed(3):'',one?`${i}.50`:'',one?`0.${i+100}0`:'',one?(20+i/20).toFixed(1):''],`${i}行目`);
  });
});
test('衛星だけが届き続けても，古いCSVの行を書き替えない',()=>{
  const r=new U.Rx(),sat=(cn)=>nmeaOf(`GPGSV,1,1,01,05,45,100,${cn},1`);
  r.feed(gga('030000.00'),1000);r.feed(sat(40),1050);r.feed(sat(30),3950);
  A.equal(r.rows[0].cm,30);
  r.feed(sat(20),4000);
  A.equal(r.rows[0].cm,30);
});

test('診断：終わったログは「再生終了」．異常にせず，残っている値も今の値として出さない',()=>{
  const{r,t}=run('ok');
  for(const now of [t,t+60000]){
    const d=U.diagnose(r,{now,state:'closed',ended:true,base:.5});
    A.deepEqual(d.map((x)=>[x.st,x.text,x.fix,x.note]),[['off','再生終了',null,null],...Array(5).fill(['off','',null,null])]);
  }
  A.equal(U.diagnose(r,{now:t,state:'closed',ended:false})[0].text,'未接続');
});

/* 通しで見つけた：つなぐたびに，GSVが届くまでの最大1秒「主アンテナ：衛星なし」（異常）と出ていた */
test('診断：受信が始まってから，まだ1度も届いていない項目は「受信待ち」．届いたら，すぐ判定する',()=>{
  const at=(r,now)=>U.diagnose(r,{now,state:'open'}).map((x)=>`${x.st} ${x.text}`.trim()),wait='off 受信待ち';
  const alive=(r,t)=>r.feed(nmeaOf('GNRMC,030000.00,A,,,,,1.0,,271226,,,A,V'),t); // 通信だけを正常にしておく
  const sats=(name,n)=>nmeaOf(n?`${name},1,1,01,05,45,100,${n},1`:`${name},1,1,00,1`);
  const r=new U.Rx();alive(r,1000);
  A.deepEqual(at(r,1100),['ok 0 / 1',wait,wait,wait,wait,'off']);
  r.feed(sats('GPGSV',0),1200);r.feed(gga('030000.20',{q:0}),1200); // 主アンテナが未接続のときも，衛星0機の行は届く
  A.deepEqual(at(r,1200),['ok 0 / 3','bad 衛星なし','bad 測位なし',wait,wait,'off']);
  alive(r,3900);
  A.deepEqual(at(r,3999).slice(3),[wait,wait,'off']);
  A.deepEqual(at(r,4000).slice(3),[wait,'warn UNIHEADINGAなし','off']); // 3秒待っても届かない
  A.deepEqual([at(r,4999)[3],at(r,5000)[3]],[wait,'bad 衛星なし']); // 衛星は4秒
});
test('診断：3秒以上途切れて戻ったときも，前の値が古いだけなら「受信待ち」にする',()=>{
  const r=new U.Rx(),all=[nmeaOf('GPGSV,1,1,01,05,45,100,45,1'),nmeaOf('GPGSVH,1,1,01,05,45,100,45,1'),gga('030000.00'),heading(18000)],state=(now)=>U.diagnose(r,{now,state:'open'}).map((x)=>x.st).join(' ');
  all.forEach((l)=>r.feed(l,1000));
  A.equal(state(1000),'ok warn ok warn ok off'); // 1機
  A.equal(state(4000),'bad off off off off off');
  r.feed(gga('030009.00'),10000);
  A.equal(state(10000),'ok off ok off off off');
  all.forEach((l)=>r.feed(l,10100));
  A.equal(state(10100),'ok warn ok warn ok off');
  r.feed(gga('030002.00'),12000);r.feed(gga('030004.00'),14000);r.feed(gga('030004.10'),14100); // 途切れずに，ほかだけが止まったら，待たない
  A.equal(state(14100),'ok bad ok bad warn off');
});

/* 段階3で見つけた：文字化けの間，検査が偶然合った行（HLGSVなど）から，ありもしない衛星系が衛星レベルに出ていた */
test('衛星：知らない衛星系の行は，2回届くまで使わない．知っているものは1回で使う',()=>{
  const r=new U.Rx(),keys=()=>r.live('m',1000).map(([k])=>k).join(' ');
  r.feed(nmeaOf('HLGSV,1,1,01,66,45,100,40,1'),1000);A.equal(keys(),'');
  r.feed(nmeaOf('GLGSV,1,1,01,66,45,100,40,1'),1000);A.equal(keys(),'R66');
  r.feed(nmeaOf('XXGSV,1,1,01,07,45,100,40,1'),1000);A.equal(keys(),'R66');
  r.feed(nmeaOf('XXGSV,1,1,01,07,45,100,40,1'),1000);A.equal(keys(),'R66 XX07');
});
test('診断：つながっていても，補正データが来ていない間は「受信待ち」',()=>{
  const r=feed(gga('030000.00')),at=(corr)=>{const x=U.diagnose(r,{now:1000,state:'open',corr})[5];return [x.st,x.text,x.note]};
  const none=['warn','受信待ち','補正データ：受信待ち'],unused=['warn','解に未使用','補正データ：解に未使用'];
  A.deepEqual(at({state:'open',bytes:0,rate:0}),none);
  A.deepEqual(at({state:'open',bytes:900,rate:0}),none); // 途中で止まった
  A.deepEqual(at({state:'open',bytes:900,rate:180}),unused);
  A.deepEqual(at({state:'open'}),unused);
  // 処置：位置を送る間隔があるのは，NTRIPだけ
  const fix=(kind)=>U.diagnose(r,{now:1000,state:'open',corr:{state:'open',kind,bytes:0,rate:0}})[5].fix;
  A.deepEqual(['ntrip','serial','file'].map(fix),['補正データの接続先，位置の送信間隔','補正データの接続先','補正データの接続先']);
});
test('診断：届いているのがRTCMでないときは，距離や上空ではなく，データの形式を見る',()=>{
  const r=feed(gga('030000.00')),at=(corr)=>{const x=U.diagnose(r,{now:1000,state:'open',corr:{state:'open',bytes:5000,rate:500,rtcm:false,...corr}})[5];return [x.st,x.text,x.fix,x.note]};
  A.deepEqual(at({kind:'ntrip'}),['warn','RTCMなし','データの形式','補正データ：RTCMなし']);
  A.deepEqual(at({kind:'serial'}),['warn','RTCMなし','通信速度，データの形式','補正データ：RTCMなし']);
  for(const rtcm of [true,null])A.equal(at({kind:'ntrip',rtcm})[1],'解に未使用'); // 読めた．まだ分からない
  A.equal(at({kind:'ntrip',rate:0})[1],'受信待ち'); // もう流れていない
});
test('診断：位置を待つ配信局につなぎ，まだ測位していない間は「位置待ち」．直すのは測位',()=>{
  const at=(q,corr)=>{const x=U.diagnose(feed(gga('030000.00',{q})),{now:1000,state:'open',corr:{state:'open',kind:'ntrip',bytes:0,rate:0,gga:10,...corr}})[5];return [x.st,x.text,x.fix]};
  const wait=['warn','位置待ち','測位の処置'],none=['warn','受信待ち','補正データの接続先，位置の送信間隔'];
  A.deepEqual(at(0,{}),wait);
  A.deepEqual([at(1,{}),at(0,{gga:0}),at(0,{bytes:900})],[none,none,none]); // 送れている．送らない設定．前に届いて，止まった
  A.equal(at(0,{kind:'serial'})[1],'受信待ち');
});
test('数：10億以上は読まない．検査が偶然合った行の値で，図の目盛りが作れなくなる',()=>{
  const alt=(v)=>feed(gga('030000.00',{alt:v})).gga.alt;
  A.deepEqual(['999999999','1000000001','9007199254740993','-1000000001'].map(alt),[999999999,null,null,null]);
});
test('設定：基線長の許容差は0より大きい値だけ送れる．基板から0が読めたときは，そのまま出す（公式マニュアルR1.13の表4-21）',()=>{
  A.deepEqual([0,0.1,2,100,-1].map((v)=>U.valid('HEADING.TOL',v)),[false,true,true,true,false]);
  A.equal(U.valid('HEADING.LENGTH',0),true); // 既定に戻す
  A.deepEqual(U.importConfig('CONFIG HEADING LENGTH 50 0').ignored,['CONFIG HEADING LENGTH 50 0']);
  A.deepEqual(U.values(feed(U.reply('$CONFIG,HEADING,CONFIG HEADING LENGTH 50 0')).cfg),{'HEADING.LENGTH':50,'HEADING.TOL':0});
});

/* ======== 角度と位置 ======== */
test('方位の0°と360°：0以上360未満にそろえる',()=>{
  const h=(v)=>feed(heading(18000,{hdg:v})).hdg;
  A.deepEqual(['359.9999','360.0000','0.0000','0.0001','-0.0000'].map((v)=>[h(v).ok,h(v).hdg]),[[true,359.9999],[true,0],[true,0],[true,0.0001],[true,0]]);
  A.ok(Object.is(h('-0.0000').hdg,0));
  // 丸めて360になる値は0と書く
  const text=(v)=>U.diagnose(feed(heading(18000,{hdg:v})),{now:1000,state:'open'})[4].text.split('　')[0];
  A.deepEqual(['359.9400','359.9600','0.0400'].map(text),['359.9°','0.0°','0.0°']);
  A.match(U.csv(feed(nmeaOf('GNRMC,030000.00,A,,,,,1.0,359.996,271226,,,A,V')).rows),/,0\.514,0\.00,/);
  for(const v of ['360.0001','-0.0001','','abc'])A.deepEqual([h(v).ok,h(v).hdg,h(v).len],[false,null,null],v); // 読めない方位を，解ありとしない
  A.deepEqual(feed(heading(18000,{pitch:'-90.0000'})).hdg.pitch,-90);
  A.equal(feed(heading(18000,{pitch:'90.0001'})).hdg.ok,false);
  const m=feed(nmeaOf('GNRMC,030000.00,A,,,,,1.0,360.0,271226,,,A,V')).rmc;A.equal(m.crs,0);
  A.equal(feed(nmeaOf('GPGSV,1,1,01,05,45,360,40,1')).live('m',1000)[0][1].az,0);
});
test('方位が北をまたぐ間も，1点ずつそのまま残る',()=>{
  const r=new U.Rx(),deg=[359.8,359.9,360,0.1,0.2,0,359.9];
  deg.forEach((d,i)=>r.feed(heading(18000+i*100,{hdg:d.toFixed(4)}),i*100));
  A.deepEqual(r.series('hdg').map(([,v])=>v),[359.8,359.9,0,0.1,0.2,0,359.9]);
  A.deepEqual(r.rows.map((x)=>x.hdg),[359.8,359.9,0,0.1,0.2,0,359.9]);
});
test('南緯と西経は負．度分から度への変換の境目',()=>{
  const at=(o)=>{const g=feed(gga('030000.00',o)).gga;return g?[g.lat,g.lon]:[null,null]};
  const [lat,lon]=at({lat:'3345.67890000',ns:'S',lon:'07012.34560000',ew:'W'});
  near(lat,-33.761315,1e-12);near(lon,-70.20576,1e-12);
  // [緯度の欄，度]．59.99999999分の次は，次の度の0分
  for(const [v,want] of [['3459.99999',34+59.99999/60],['3459.99999999',34+59.99999999/60],['3500.00000000',35],['3500.00000001',35+1e-8/60],['0000.00000000',0],['0000.00000001',1e-8/60],['8959.99999999',90-1e-8/60],['9000.00000000',90],['3517',35+17/60],['3517.',35+17/60]]){
    near(at({lat:v})[0],want,1e-12);near(at({lat:v,ns:'S'})[0],-want,1e-12);
  }
  near(at({lat:'3500.00000000'})[0]-at({lat:'3459.99999999'})[0],1e-8/60,1e-13);
  for(const [v,want] of [['17959.99999999',180-1e-8/60],['18000.00000000',180],['00000.00000000',0],['00759.99999999',8-1e-8/60]]){near(at({lon:v})[1],want,1e-11);near(at({lon:v,ew:'W'})[1],-want,1e-11)}
  A.ok(Object.is(at({lat:'0000.00000000',ns:'S'})[0],0)); // −0にしない
  // 分が60以上，90°と180°を超える，桁が落ちた，南北と東西の取り違え
  for(const v of ['3460.00000000','3499.99999999','9000.00000001','517.71200000','35177.12','3517,712','-3517.712','35 7.712'])A.equal(at({lat:v})[0],null,v);
  for(const v of ['18000.00000001','17960.00','3614.76600000','136147.66'])A.equal(at({lon:v})[1],null,v);
  A.deepEqual([at({ns:'E'})[0],at({ew:'N'})[1],at({ns:''})[0]],[null,null,null]);
  // CSVの9桁で，8桁の分が区別できる（1e-8分は約1.7e-10°なので，最後の桁は1つ分より粗い）
  A.equal(U.csv(feed(gga('030000.00',{lat:'3459.99999000',ns:'S'})).rows).split('\r\n')[1].split(',')[2],'-34.999999833');
});

/* ======== 長いログ ======== */
test('長いログ：20 Hzで20分．ためる量は決まりのとおりで，新しい方が残る',()=>{
  const r=new U.Rx({maxRows:10000}),day=Date.UTC(2026,11,27,3),n=24000,t0=performance.now();
  let lines=0;
  for(let i=0;i<n;i++){
    const at=day+i*50,u=hhmmss(at),t=i*50;
    for(const l of [gga(u,{alt:`${i}.0000`}),nmeaOf(`GNGST,${u},1,1,1,0,0.1,0.2,0.3`),heading((at-Date.UTC(1980,0,6)+18000)%604800e3,{hdg:`${i%360}.5000`})]){r.feed(l,t);lines++}
  }
  const end=(n-1)*50;
  A.deepEqual([r.lines,r.bad,r.raw.length,r.pos.length,r.rows.length],[lines,0,2000,3600,10000]);
  A.deepEqual([r.raw[0].seq,r.raw.at(-1).seq],[lines-1999,lines]);
  A.deepEqual([r.pos[0].alt,r.pos.at(-1).alt,r.rows[0].alt,r.rows.at(-1).alt],[n-3600,n-1,n-10000,n-1]);
  for(const k of ['hdg','sh','alt']){const s=r.series(k);A.deepEqual([s.length,s[0][0],s.at(-1)[0]],[12001,end-600e3,end],k)}
  A.equal(r.rows[0].hdg,(n-10000)%360+0.5);
  A.ok(performance.now()-t0<20e3); // 手元では1秒以下．桁で遅くなったら気づくため
});
test('ためた配列は，読むたびに同じもの．読んだあとも続けてたまる',()=>{
  const r=new U.Rx({maxRows:2});
  for(let i=0;i<5;i++)r.feed(gga(hhmmss(i*1000),{alt:`${i}.0000`}),i*1000);
  A.deepEqual(r.rows.map((x)=>x.alt),[3,4]);
  A.ok(r.rows===r.rows&&r.raw===r.raw&&r.pos===r.pos);
  r.feed(heading(4000+18000),4010); // 古い行を捨てたあとも，同じ時刻の行に入る
  A.deepEqual(r.rows.map((x)=>[x.alt,x.hdg]),[[3,undefined],[4,10]]);
});
test('危険な命令は，改行でつないであっても見つける',()=>{
  A.equal(U.danger('GPGGA 1\r\nfreset').name,'FRESET');
  A.equal(U.danger('GPGGA 1\r\nGPGSV 1'),null);
});

/* ======== 別の担当の点検で足したもの ======== */
const OK=(cmd)=>{const b=`$command,${cmd},response: OK`;return `${b}*${xorOf(b).toString(16).toUpperCase().padStart(2,'0')}`};
test('GGAの解の種類が化けて読めない行は，「測位なし」にせず，読めない行にする',()=>{
  // デモの文字化けで実際に検査が合った行．種類の1がfに，経度の2文字も化けている
  const slip='$GNGGA,030247.00,3517.71262647,N,13614.76594c22,E,f,27,0.6,87.1976,M,37.1000,M,,*49';
  A.ok(sound(slip));
  const r=feed(EXAMPLES[1][0],slip);
  A.deepEqual([r.gga.q,r.gga.utc,r.bad,r.series('q').length],[1,'055234.00',1,1]);
  for(const q of ['1.5','-1','x','11',' '])A.equal(feed(gga('030000.00',{q})).gga,null,q);
  A.equal(feed(gga('030000.00',{q:''})).gga.q,0); // 空なら，位置を使わない
});
test('返事の途中に$が1つ紛れ込んだら読まない',()=>{
  // 検査は$を含む計算と含まない計算の両方を受けるので，$が1つ増えても合ってしまう．命令の頭と，そのくり返しのほかの$は化けとみる
  for(const line of ['$command,FRESET,response: OK*4D','$command,badResponse,response: PARSING FAILD NO MATCHING FUNC  BADRESPONSE*40'])for(let i=2;i<line.length;i++){ // 1文字目の前後なら，前のゴミとして正しく読む
    if(i===9)continue; // $FRESETと送ったときの返事と同じ形
    const r=feed(line.slice(0,i)+'$'+line.slice(i));
    A.deepEqual([r.last,r.bad,r.replies],[null,1,[]],`${i}文字目`);
  }
});
test('OKが返った命令で変わる項目は，値が読み取れない書き方でも，読み直すまで消す',()=>{
  const read=['$CONFIG,HEADING,CONFIG HEADING LENGTH 50 2','$CONFIG,HEADING,CONFIG HEADING OFFSET 90 0'].map((b)=>`${b}*${xorOf(b).toString(16).padStart(2,'0')}`);
  const all=feed(...read,'#UNILOGLIST,92,GPS,FINE,2353,142915000,0,0,18,296;','1','UNIHEADINGA COM1 0.1').cfg;
  A.equal(Object.keys(all).length,12);
  const gone=(cmd)=>{const r=feed(...read,'#UNILOGLIST,92,GPS,FINE,2353,142915000,0,0,18,296;','1','UNIHEADINGA COM1 0.1',OK(cmd));return Object.keys(all).filter((k)=>!(k in r.cfg)).sort()};
  for(const cmd of ['UNIHEADINGA ONCHANGED','UNIHEADINGA COM1 ONCHANGED','uniheadinga 0.02','UNIHEADINGA 0.2'])A.deepEqual(gone(cmd),['OUT.UNIHEADINGA'],cmd);
  for(const cmd of ['CONFIG HEADING FIXLENGTH','config heading length 40','CONFIG HEADING LENGTH 40 2'])A.deepEqual(gone(cmd),['HEADING.LENGTH','HEADING.TOL'],cmd);
  A.deepEqual(gone('CONFIG HEADING OFFSET 45'),['HEADING.OFFSET','HEADING.PITCH']);
  A.deepEqual(gone('GNGGA'),['OUT.GPGGA']); // 周期を省いたときの働きは出典がないので，分からないことにする
  for(const cmd of ['CONFIG','MODE','UNILOGLIST','VERSIONA','CONFIG HEADING','CONFIG RTK TIMEOUT 120','UNLOG BESTNAVA','GPGSA 1'])A.deepEqual(gone(cmd),[],cmd);
});
test('周期：1回だけ届いて止まっていた時間を，次の周期に混ぜない',()=>{
  const r=new U.Rx(),g=EXAMPLES[1][0];
  r.feed(g,0);
  for(let i=0;i<=3;i++)r.feed(g,60000+i*1000);
  near(r.rate('GNGGA',63000),1);
  const slow=new U.Rx(); // もともと遅い出力は，そのまま数える
  [0,10000,20000,30100].forEach((t)=>slow.feed(g,t));
  near(slow.rate('GNGGA',30100),3000/30100);
});
test('約束の境目と上限：衛星の4000 ms，返事200件，バイト数，設定のありえない値',()=>{
  const sat=(cn,sig)=>nmeaOf(`GPGSV,1,1,01,05,45,100,${cn},${sig}`),r=new U.Rx();
  r.feed(sat(45,1),0);r.feed(sat(30,8),3999);
  A.equal(r.live('m',3999)[0][1].cn,45);
  r.feed(sat(30,8),4000); // 強い方の信号は4000 ms届いていない
  A.deepEqual([r.live('m',4000)[0][1].cn,r.avg('m',7999),r.avg('m',8000)],[30,30,null]);
  const q=new U.Rx();
  for(let i=0;i<205;i++)q.feed(OK('GPGGA '+i),i);
  A.deepEqual([q.replies.length,q.replies[0].cmd,q.replies.at(-1).cmd],[200,'GPGGA 5','GPGGA 204']);
  const g=EXAMPLES[1][0],b=feed(g,g+g,'xx');
  A.equal(b.bytes,g.length*3+2+3*2); // 改行のCRとLFも数える
  const cfg=(item,v)=>{const x=`$CONFIG,${item},CONFIG ${item} ${v}`;return U.values(feed(`${x}*${xorOf(x).toString(16).padStart(2,'0')}`).cfg)};
  A.deepEqual([cfg('COM1','921600'),cfg('COM1','11520000'),cfg('COM1','1152')],[{COM1:921600},{},{}]);
  A.deepEqual([cfg('HEADING','OFFSET 180 -90'),cfg('HEADING','OFFSET 900.0 0.0')],[{'HEADING.OFFSET':180,'HEADING.PITCH':-90},{'HEADING.PITCH':0}]);
});
test('衛星の受信強度の時系列：1つの周期で何行届いても1点',()=>{
  const r=new U.Rx();
  for(let s=0;s<3;s++)for(let i=0;i<4;i++)r.feed(nmeaOf(`GPGSV,4,${i+1},04,0${i+1},45,100,${30+i+s*10},1`),1000+s*1000+i*30);
  A.deepEqual(r.series('cm').map(([t,v])=>[t,v]),[[1000,31.5],[2000,41.5],[3000,51.5]]);
});
test('utc(t)：方位だけでも決まる．最初の時刻の行より前のtも，0以上86400000未満',()=>{
  const r=feed(heading(18000+100)); // 日曜の0時の0.1秒あと
  A.deepEqual([r.utc(1000),r.utc(500),r.utc(0)],[100,86400e3-400,86400e3-900]);
});
test('hms：一番近い0.1秒．方位がGGAより数ms遅れて届いても，GGAの点の時刻が0.1秒前にならない',()=>{
  const r=new U.Rx(),at=14*3600e3; // 14:00:00.0から0.2秒おき．方位は3 ms遅れ
  for(let i=0;i<5;i++){r.feed(gga(hhmmss(at+i*200)),1000+i*200);r.feed(heading(at+i*200+18000),1003+i*200)}
  A.deepEqual(r.series('alt').map(([t])=>U.hms(r.utc(t))),['14:00:00.0','14:00:00.2','14:00:00.4','14:00:00.6','14:00:00.8']);
  A.deepEqual([U.hms(100-0.001),U.hms(86399960)],['00:00:00.1','23:59:59.9']); // 24:00:00とは書かない
});

/* ======== 段階5で見つけた ======== */
/* 実機UM982 Build13495の一覧（github.com/bettellam/GNSS_lowcostのREADME）．出力の一覧は，1行に3つ並べて書かれていたものを1つずつに分けた */
const BOARD=['$CONFIG,ANTENNA,CONFIG ANTENNA POWERON*7A','$CONFIG,RTK,CONFIG RTK TIMEOUT 600*69','$CONFIG,HEADING,CONFIG HEADING RELIABILITY 3*67','$CONFIG,HEADING,CONFIG HEADING FIXLENGTH*6F','$CONFIG,HEADING,CONFIG HEADING LENGTH 150.60 0.50*3F',
  '$CONFIG,SIGNALGROUP,CONFIG SIGNALGROUP 3 6*01','$CONFIG,LOGSEQ,CONFIG LOGSEQ 1*15','$CONFIG,COM1,CONFIG COM1 115200*23','$CONFIG,COM2,CONFIG COM2 115200*23','$CONFIG,COM3,CONFIG COM3 115200*23'];
const BOARD_LIST=['$command,UNILOGLIST,response: OK*4A','#UNILOGLIST,92,GPS,FINE,2353,142915000,0,0,18,296;','23',
  ...['GNGGA','GPGSA','GNGSV','GNRMC','GPVTG','GPZDA','GPGST'].flatMap((n)=>[1,2,3].map((c)=>`${n} COM${c} 1`)),'AGRICA COM1 1','PVTSLNA COM1 1'];
/* 命令LOGLISTの返事．実機UM980（github.com/jclark/satpulseのuncmsg/protocol.md）．1行目に，今つないでいるポートが入る */
const LOGLIST=['<LOGLIST COM1 13504 93.000000 FINE 2377 350719.000000 -1024084801 32 18','<\t13',...['GPRMC COM1 1','PPSSTATUSA COM1 1','SATSINFOA COM1 1','GPGGA COM2 1','GPGSA COM2 1','GPGST COM2 1','GNGSV COM2 1','GPRMC COM2 1',
  'GPGGA COM3 1','GPGSA COM3 1','GPGST COM3 1','GNGSV COM3 1','GPRMC COM3 1'].map((x)=>'<\t'+x)];
const FIXLENGTH='$CONFIG,HEADING,CONFIG HEADING FIXLENGTH*6F',cfgOf=(r)=>U.values(r.cfg);
const outs=(over={})=>Object.fromEntries(U.OUTPUTS.map(([n])=>['OUT.'+n,over[n]??0]));

test('設定：基線長を決めていない返事（FIXLENGTH）で，前に読んだ基線長と許容差を消す',()=>{
  const r=feed('$CONFIG,HEADING,CONFIG HEADING LENGTH 150.60 0.50*3F','$CONFIG,HEADING,CONFIG HEADING OFFSET 0.0 0.0*29');
  A.deepEqual(cfgOf(r),{'HEADING.LENGTH':150.6,'HEADING.TOL':0.5,'HEADING.OFFSET':0,'HEADING.PITCH':0});
  r.feed(FIXLENGTH,2000);
  A.deepEqual(cfgOf(r),{'HEADING.OFFSET':0,'HEADING.PITCH':0});
  // 範囲の外の値で読み直したときも，前の値を残さない
  const q=feed('$CONFIG,COM1,CONFIG COM1 115200*23',U.reply('$CONFIG,COM1,CONFIG COM1 1152'));
  A.deepEqual(cfgOf(q),{});
});
test('実例：UM982の設定の一覧．HEADINGの行が3つあっても，基線長を読める',()=>{
  for(const l of BOARD)A.ok(sound(l),l);
  const want={'HEADING.LENGTH':150.6,'HEADING.TOL':0.5,SIGNALGROUP:'3 6',COM1:115200,COM2:115200,COM3:115200},r=feed(...BOARD);
  A.deepEqual([r.bad,cfgOf(r)],[0,want]);
  r.feed('$CONFIG,HEADING,CONFIG HEADING RELIABILITY 3*67',2000); // 基線長とは別の設定．行の順がどうでも，消さない
  A.deepEqual(cfgOf(r),want);
  r.feed(U.reply('$command,CONFIG HEADING RELIABILITY 4,response: OK'),2000);
  A.deepEqual(cfgOf(r),want);
});
test('信号の組：先に送る．デモが自動で保存するのは信号の組だけで，保存していないほかの設定は消える',()=>{
  // 公式マニュアルV2 EN R1.4の4.24：信号の組は自動で保存され，再起動する．ほかの設定といっしょに変えるなら，ほかを先に保存すること
  const next={'HEADING.LENGTH':50,'HEADING.TOL':2,'OUT.GPGGA':0.1,SIGNALGROUP:'4 5'},{list}=U.commands({},next);
  A.deepEqual(list,['CONFIG SIGNALGROUP 4 5','CONFIG HEADING LENGTH 50 2','GPGGA 0.1']);
  const run=(d,cmds)=>{for(const c of cmds){d.command(c);for(let i=0;i<41;i++)d.step(0.05)}const r=new U.Rx();for(const c of U.READ)for(const l of d.command(c))r.feed(l,1000);return cfgOf(r)};
  const got=(d,cmds)=>pick(run(d,cmds),...Object.keys(next));
  A.deepEqual(got(new U.Demo(),list),Object.values(next)); // 戻るのを待ってから残りを送れば，全部残る
  A.deepEqual(got(new U.Demo(),[...list.slice(1),list[0]]),[undefined,undefined,0.2,'4 5']); // 逆の順なら，信号の組しか残らない．GPGGAはデモの始めの5 Hzに戻る
  A.match(U.danger('CONFIG SIGNALGROUP 4 5').text,/保存していないほかの設定は消える/);
});
test('$devicename：基板が立ち上がり直したら，前の版を忘れる．本物と擬似UM982を取り違えない',()=>{
  const ver=(fw)=>uniOf(`VERSIONA,97,GPS,FINE,2389,337235000,0,0,18,969;"UM982","${fw}","-","-","-","2026/12/27"`),r=feed(ver('R4.10Build11833'));
  A.deepEqual([r.ver.fw,r.ver.sim],['R4.10Build11833',false]);
  r.feed('$devicename,COM1*67',2000);
  A.equal(r.ver,null);
  r.feed(ver('SIM-ESP32'),2100);
  A.equal(r.ver.sim,true);
});
test('診断：解が残っていても，補正の古さが15秒を超えたら「正常」にしない',()=>{
  // 公式マニュアルR1.4の4.6：UM982は，補正が切れても600秒までRTKの解を出す
  const at=(age,corr,q=4)=>{const x=U.diagnose(feed(nmeaOf(`GNGGA,055234.00,3517.71204,N,13614.76567,E,${q},28,0.7,61.8089,M,37.1,M,${age},0043`)),{now:1000,state:'open',corr})[5];return [x.st,x.text,x.fix,x.note]};
  const ok=(text)=>['ok',text,null,null],old=(text,fix='補正データの接続先')=>['warn',text,fix,'補正データ：古い'];
  const serial={state:'open',kind:'serial',bytes:50000,rate:0,age:60};
  A.deepEqual(['1.0','15.0','15.1','60.0','590.0'].map((a)=>at(a,serial)),[ok('1.0 s'),ok('15.0 s'),old('15.1 s'),old('60.0 s'),old('590.0 s')]);
  A.deepEqual([2,4,5].map((q)=>at('60.0',null,q)),Array(3).fill(old('60.0 s'))); // 無線機から直に入る補正
  A.deepEqual(at('60.0',{...serial,kind:'ntrip'}),old('60.0 s','補正データの接続先，位置の送信間隔'));
  A.deepEqual(at('60.0',{state:'lost'}),['bad','切断','補正データの接続先，ネット接続','補正データ：切断']);
  // 受信機が古さを出さないときは，届いてからの時間で見る
  A.deepEqual([at('',serial),at('',{...serial,age:1}),at('',{state:'closed',age:60})],[old('受信待ち'),ok(''),ok('')]);
});
test('実例：3つのポートに同じ出力がある基板．ポートが分からなくても，どれでも同じ値なら入れる',()=>{
  const r=feed(...BOARD_LIST);
  A.deepEqual([r.bad,r.port,cfgOf(r)],[0,null,outs({GPGGA:1,GPRMC:1,GPGST:1,GPGSV:1})]);
  // ポートで違うもの（位置，位置のσ，衛星）は入れない．前に読めていた値も残さない
  const head=BOARD_LIST[1],rows=LOGLIST.slice(1).map((l)=>l.slice(2)),q=feed('$devicename,COM2*64',head,...rows);
  A.deepEqual(cfgOf(q),outs({GPGGA:1,GPRMC:1,GPGST:1,GPGSV:1}));
  q.port=null;[head,...rows].forEach((l)=>q.feed(l,2000));
  A.deepEqual(cfgOf(q),{'OUT.GPRMC':1,'OUT.UNIHEADINGA':0,'OUT.GPGSVH':0,'OUT.AGCA':0,'OUT.FREQJAMSTATUSA':0});
});
test('実例：LOGLISTの返事．1行目のポートで，出力の値が決まる',()=>{
  const com2=LOGLIST.map((l,i)=>i?l:l.replace('COM1','COM2'));
  for(const [lines,port,want] of [[LOGLIST,'COM1',outs({GPRMC:1})],[com2,'COM2',outs({GPGGA:1,GPRMC:1,GPGST:1,GPGSV:1})]]){
    const r=feed(...lines);
    A.deepEqual([r.bad,r.port,cfgOf(r)],[0,port,want]);
    A.deepEqual([r.raw.length,...new Set(r.raw.map((x)=>x.kind))],[15,'rs']);
  }
  // UM982 Build23575の1行目（github.com/Zhangshuokai/gps-rtk-2-wire）．受信機の時刻が決まる前
  A.equal(feed('<LOGLIST COM3 23575 96.000000 UNKNOWN 1 3793.200000 3795240 28 18').port,'COM3');
  // 検査がないので，形が全部そろった行だけを読む
  for(const l of ['<LOGLIST COM4 23575 96.000000 UNKNOWN 1 3793.200000 3795240 28 18','<LOGLIST COM3 23575 96.000000 UNKNOWN 1 3793.2','<LOGLIST COM3','LOGLIST COM3 23575 96.000000 UNKNOWN 1 3793.200000 3795240 28 18'])A.deepEqual([feed(l).port,feed(l).bad],[null,1],l);
});
test('出力の一覧に1つのポートだけが載っていて，実はほかのポートにつないでいたとき：LOGLISTの1行目が届いた時点で，前の値を残さない',()=>{
  // UNILOGLISTの形は実例（BOARD_LIST）．どのポートかは書いていないので，1つだけなら，そのポートとして読む
  const only=['2','GPGGA COM2 0.2','UNIHEADINGA COM2 0.1'],r=feed(BOARD_LIST[1],...only),head=LOGLIST[0];
  A.deepEqual([r.port,cfgOf(r)],[null,outs({GPGGA:0.2,UNIHEADINGA:0.1})]);
  r.feed(head,1100);
  A.deepEqual([r.port,cfgOf(r)],['COM1',{}]);
  for(const l of only)r.feed(`<\t${l}`,1100);
  A.deepEqual(cfgOf(r),outs()); // COM1には，何も出ていない
  const same=feed('$devicename,COM1*67',BOARD_LIST[1],'1','GPGGA COM1 0.2');
  same.feed(head,1100); // 同じポートなら，消さない
  A.deepEqual(cfgOf(same),outs({GPGGA:0.2}));
});
test('設定：LOGとUNLOGALLのOKでも，出力の「今の値」を残さない',()=>{
  // 実機UM982 Build23575で LOG COM3 PVTSLNA ONTIME 0.1 が通った記録がある（gps-rtk-2-wire）．公式マニュアルには載っていない
  const left=(cmd,text='OK')=>{const r=feed('$devicename,COM1*67',BOARD_LIST[1],'2','GPGGA COM1 0.2','GPGST COM1 1',BOARD[4],U.reply(`$command,${cmd},response: ${text}`));return [Object.keys(r.cfg).length,r.cfg['OUT.GPGGA']?.value]};
  A.deepEqual(left('MODE'),[10,0.2]); // 出力8つ，基線長，許容差
  for(const cmd of ['LOG GPGGA ONTIME 1','LOG COM1 GNGGA ONTIME 1','log com3 gpgga onchanged'])A.deepEqual(left(cmd),[9,undefined],cmd);
  for(const cmd of ['UNLOGALL','UNLOGALL COM1','unlogall true'])A.deepEqual(left(cmd),[2,undefined],cmd);
  for(const cmd of ['LOG COM3 PVTSLNA ONTIME 0.1','LOG','LOGLIST'])A.deepEqual(left(cmd),[10,0.2],cmd);
  A.deepEqual(left('UNLOGALL','PARSING FAILD NO MATCHING FUNC  UNLOGALL'),[10,0.2]);
});
test('CSV：最後の列は日付（UTC）．0時をまたぐと1日進む',()=>{
  const rmc=(utc,day,ok='A')=>nmeaOf(`GNRMC,${utc},${ok},,,,,1.0,,${day},,,A,V`),dates=(r)=>{const [head,...rows]=U.csv(r.rows).slice(1).trimEnd().split('\r\n').map((l)=>l.split(','));A.equal(head.at(-1),'日付（UTC）');return rows.map((x)=>[x[0].slice(0,8),x.at(-1)])};
  // RMCは1秒ごと，GGAは0.5秒ごと．RMCの届く前と，0時をまたいだ直後も，日付が決まる
  const r=new U.Rx();
  [['235958.50'],['235959.00','311226'],['235959.50'],['000000.00'],['000000.50'],['000001.00','010127'],['000001.50']].forEach(([utc,day],i)=>{r.feed(gga(utc),1000+i*500);if(day)r.feed(rmc(utc,day),1010+i*500)});
  A.deepEqual(dates(r),[['23:59:58','2026-12-31'],['23:59:59','2026-12-31'],['23:59:59','2026-12-31'],['00:00:00','2027-01-01'],['00:00:00','2027-01-01'],['00:00:01','2027-01-01'],['00:00:01','2027-01-01']]);
  // 前の日の行が，0時のあとに遅れて届いた．RMCが1つもない．RMCが無効（V）．ありえない日付
  A.deepEqual(dates(feed(gga('000000.00'),heading(86400e3+17900),rmc('000001.00','010127'))),[['00:00:00','2027-01-01'],['23:59:59','2026-12-31'],['00:00:01','2027-01-01']]);
  A.deepEqual(dates(feed(gga('030000.00'))),[['03:00:00','']]);
  for(const x of [rmc('030000.00','271226','V'),rmc('030000.00','320126'),rmc('030000.00','300226'),rmc('030000.00','')])A.deepEqual(dates(feed(gga('030000.00'),x)),[['03:00:00','']],x);
  // 2日続きの記録で，間が抜けている．前からと後ろからで日付が違う行は，決められないので空ける
  const gap=new U.Rx();
  [['030000.00','271226'],['030001.00'],['050000.00'],['050001.00','291226']].forEach(([utc,day],i)=>{gap.feed(gga(utc),1000+i*1000);if(day)gap.feed(rmc(utc,day),1010+i*1000)});
  A.deepEqual(dates(gap).map((x)=>x[1]),['2026-12-27','','','2026-12-29']);
  // うるう秒の1秒（作り話）は，次の日の0秒と同じ時刻になる．日付も次の日にそろえる
  A.deepEqual(dates(feed(rmc('235959.00','311226'),rmc('235960.00','311226'))),[['23:59:59','2026-12-31'],['00:00:00','2027-01-01']]);
});
test('周期：115200 bpsで20 Hzをたくさん出しても，抜けがなければ約20 Hzと出す',()=>{
  /* 1秒に20回，4つの行（80＋160＋75＋70字）．1秒に1回，衛星の1300字が割り込み，その後ろが遅れて届く．線は1秒に11520字 */
  const r=new U.Rx(),seen=[],sizes={GNGGA:80,UNIHEADINGA:160,GNRMC:75,GNGST:70};
  let free=0;
  for(let i=0;i<20*30;i++){
    const at=i*50,utc=hhmmss(3*3600e3+at);
    free=Math.max(free,at);
    if(i%20===0)free+=1300/11.52;
    for(const [name,size] of Object.entries(sizes)){
      free+=size/11.52;
      r.feed(name==='GNGGA'?gga(utc):name==='UNIHEADINGA'?heading(3*3600e3+at+18000):name==='GNRMC'?nmeaOf(`GNRMC,${utc},A,,,,,1.0,,271226,,,A,V`):nmeaOf(`GNGST,${utc},1,1,1,0,0.1,0.2,0.3`),Math.ceil(free/5)*5);
      if(i>60)seen.push(r.rate(name,r.last));
    }
  }
  A.ok(Math.min(...seen)>18.5&&Math.max(...seen)<21.5,`${Math.min(...seen).toFixed(1)}〜${Math.max(...seen).toFixed(1)}`);
  // 遅い出力は，今までどおり12回の平均．周期を変えたら，12回で新しい値になる
  const q=new U.Rx();
  for(let i=0;i<100;i++)q.feed(gga(hhmmss(3*3600e3+i*50)),i*50);
  for(let i=0;i<12;i++)q.feed(gga(hhmmss(3*3600e3+6000+i*1000)),6000+i*1000);
  A.deepEqual([q.rate('GNGGA',17000),q.msgs.GNGGA.t.length],[1,12]);
  for(let i=0;i<500;i++)q.feed(gga(hhmmss(3*3600e3)),17000+i); // 速すぎても，ためすぎない
  A.ok(q.msgs.GNGGA.t.length<=60);
});
test('実例：コロンのない断りの返事',()=>{
  // UM980（satpulseのuncmsg/protocol.md）と，github.com/SergeyRusinovich/UCenterのtest_core.cpp
  for(const [line,cmd] of [["$command,VERSION xyzzy,response can't found device (null)*09",'VERSION xyzzy'],["$command,UNIHEADINGA ONCE,response can't found device (null)*77",'UNIHEADINGA ONCE']]){
    A.ok(sound(line),line);
    const r=feed(line);
    A.deepEqual([r.bad,r.replies.map((x)=>[x.cmd,x.ok,x.text])],[0,[[cmd,false,"can't found device (null)"]]],line);
  }
});
test('診断：主アンテナが未接続なら，方位の処置も主アンテナを指す',()=>{
  const fix=(scn)=>{const{r,t}=run(scn),d=U.diagnose(r,{now:t,state:'open'});return [d[1].st,d[3].st,d[4].text,d[4].fix]};
  A.deepEqual(fix('noant'),['bad','ok','解なし　観測不足','主アンテナの接続，上空の見通し']);
  A.deepEqual(fix('noslave'),['ok','bad','解なし　観測不足','副アンテナの接続，上空の見通し']);
  // GSVを出していないだけで，測位はできているとき．主アンテナは生きている
  const none=heading(97200000,{sol:'INSUFFICIENT_OBS',type:'NONE',len:'0.0000'}),at=(q)=>{const r=new U.Rx();for(let t=1000;t<=6000;t+=1000){r.feed(gga('030000.00',{q}),t);r.feed(none,t)}const d=U.diagnose(r,{now:6000,state:'open'});return [d[1].st,d[2].text,d[4].fix]};
  A.deepEqual(at(1),['bad','単独測位','副アンテナの接続，上空の見通し']);
  A.deepEqual(at(0),['bad','測位なし','主アンテナの接続，上空の見通し']);
});
test('診断：版の返事だけが届いて，出力が1つもない基板なら，処置は「基本の出力」',()=>{
  const ver=uniOf('VERSIONA,97,GPS,FINE,2389,337235000,0,0,18,969;"UM982","R4.10Build13495","-","-","-","2024/04/02"'),usual='出力の設定，通信速度，ケーブル，電源';
  const link=(r,now)=>{const x=U.diagnose(r,{now,state:'open',since:0})[0];return [x.st,x.text,x.fix]};
  A.deepEqual(link(new U.Rx(),3000),['bad','受信なし',usual]);
  const r=feed(U.reply('$command,VERSIONA,response: OK'),ver);
  A.deepEqual(link(r,4000),['bad','受信なし','基本の出力']);
  r.feed(gga('030000.00'),5000); // 出力が始まってから止まった
  A.deepEqual(link(r,8000),['bad','受信なし',usual]);
  r.renew(); // つなぎ直して，また版だけ届いた
  A.deepEqual(link(r,9000),['bad','受信なし',usual]);
  r.feed(ver,20000);
  A.deepEqual(link(r,23000),['bad','受信なし','基本の出力']);
});

/* 位置の散らばりの「はじめの点」（環境設定） */
const place = (q, min) => U.nmea(`GNGGA,030000.00,35${min.toFixed(4)},N,13614.7700,E,${q},20,0.6,86.4,M,37.1,M,,`);
test('はじめの点：古い点を捨てても動かない．「統計を消去」のあとは，次の点', () => {
  const r = new U.Rx({ maxPos: 100 });
  A.equal(r.first(), null);
  for (let i = 0; i < 1500; i++) r.feed(place(1, 23 + i / 1000), 1000 + i); // ためる数を超えて，はじめの方は捨てる
  A.equal(r.pos.length, 100);
  A.ok(r.pos[0].lat > 35 + 24.39 / 60);
  A.deepEqual([r.first().t, r.first().lat.toFixed(9)], [1000, (35 + 23 / 60).toFixed(9)]);
  r.clear();
  A.equal(r.first(), null);
  r.feed(place(1, 30), 5000);
  A.equal(r.first().t, 5000);
  A.equal(r.lines, 1);
});
test('はじめの点：使う解の種類のうちで，一番早い点', () => {
  const r = new U.Rx(), at = (need) => { const p = r.first((q) => U.reach(q, need)); return p && p.t; };
  [[1, 10], [5, 20], [4, 30], [2, 40], [4, 50]].forEach(([q, t]) => r.feed(place(q, 23), t));
  A.deepEqual(['any', 'dgnss', 'float', 'fix'].map(at), [10, 20, 20, 30]);
});
test('reach：解の種類の細かさの順は，単独，DGNSS，Float，Fix．ほかの種類は，全部のときだけ', () => {
  const kinds = [1, 2, 5, 4, 6, 7, 8, 0], got = (need) => kinds.filter((q) => U.reach(q, need));
  A.deepEqual(['any', 'dgnss', 'float', 'fix'].map(got), [kinds, [2, 5, 4], [5, 4], [4]]);
});
