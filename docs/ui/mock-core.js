/* 見本（mock.html）専用．2026-12-27の試作の web/core.js を，見本が変わらないように写したもの．実装では使わない */
/* 受信文字列の解析，診断，偽データの生成．画面には触らない（Node でも試験できる） */
(function(root){
'use strict';
const nmeaSum=s=>{let x=0;for(let i=0;i<s.length;i++)x^=s.charCodeAt(i);return x.toString(16).toUpperCase().padStart(2,'0')};
const crc32=s=>{let c=0;for(let i=0;i<s.length;i++){c^=s.charCodeAt(i);for(let k=0;k<8;k++)c=c&1?(c>>>1)^0xEDB88320:c>>>1}return(c>>>0).toString(16).padStart(8,'0')};
const nmea=b=>`$${b}*${nmeaSum(b)}`, uni=b=>`#${b}*${crc32(b)}`;
const num=v=>v===''||v===undefined||isNaN(+v)?null:+v;
const QUAL={0:'測位なし',1:'単独測位',2:'DGNSS',3:'PPS',4:'RTK Fix',5:'RTK Float',6:'推測航法',7:'手入力',8:'シミュレータ'};
const SYS={GP:'G',GL:'R',GA:'E',GB:'C',BD:'C',GQ:'J',GI:'I'};
const FIELDS={GGA:['時刻','緯度','N/S','経度','E/W','測位の種類','使用衛星数','HDOP','高度','単位','ジオイド高','単位','補正の経過秒','基準局ID'],
RMC:['時刻','有効','緯度','N/S','経度','E/W','速度 kt','進路','日付'],GST:['時刻','RMS','長軸σ','短軸σ','向き','緯度σ','経度σ','高度σ'],
UNIHEADINGA:['解の状態','解の種類','基線長 m','方位 °','ピッチ °','予約','方位σ °','ピッチσ °','基準局ID','追尾衛星','使用衛星','仰角内','L2あり'],
AGCA:['主 L1','主 L2','主 L5','予約','予約','副 L1','副 L2','副 L5','予約','予約'],
FREQJAMSTATUSA:['測位の種類','L1 強さ','L1 判定','L2 強さ','L2 判定','L5 強さ','L5 判定'],
VERSIONA:['型番','ファームの版','認証','シリアル番号','識別子','ビルド日']};

class Rx{
  constructor(){this.reset()}
  reset(){Object.assign(this,{lines:0,bad:0,bytes:0,last:0,gga:null,rmc:null,gst:null,hdg:null,agc:null,jam:null,ver:null,sats:{m:{},s:{}},msgs:{},raw:[],hist:[],pos:[],_g:{}})}
  log(kind,text){this.raw.push([kind,text]);if(this.raw.length>800)this.raw.splice(0,300)}
  feed(line,now){
    line=line.trim();if(!line)return null;
    this.lines++;this.bytes+=line.length+2;
    const star=line.lastIndexOf('*'),body=line.slice(1,star),sum=line.slice(star+1);
    let ok=star>0;
    if(ok&&line[0]==='$')ok=nmeaSum(body)===sum.toUpperCase()||/^command|^CONFIG/i.test(body);
    else if(ok&&line[0]==='#')ok=/^MODE/.test(body)||crc32(body)===sum.toLowerCase();
    else ok=false;
    if(!ok){this.bad++;this.log('er',line);return null}
    this.last=now;
    let name,f;
    if(line[0]==='$'){f=body.split(',');name=f.shift();this.log(/^command|^CONFIG/i.test(name)?'rs':'',line)}
    else{const semi=body.indexOf(';');name=body.slice(0,body.indexOf(','));f=body.slice(semi+1).split(',').map(x=>x.replace(/^"|"$/g,''));this.log('',line)}
    const m=this.msgs[name]||(this.msgs[name]={n:0,t:[]});m.n++;m.f=f;
    if(!/GSVH?$/.test(name)||f[1]==='1'){m.t.push(now);if(m.t.length>12)m.t.shift()} // GSVは複数行で1回分
    const k=name.slice(2);
    if(k==='GGA'){
      const dm=(v,h)=>{if(!v)return null;const p=v.indexOf('.')-2,d=+v.slice(0,p)+ +v.slice(p)/60;return h==='S'||h==='W'?-d:d};
      const g=this.gga={t:now,utc:f[0],lat:dm(f[1],f[2]),lon:dm(f[3],f[4]),q:+f[5]||0,n:num(f[6])||0,hdop:num(f[7]),alt:num(f[8]),age:num(f[12]),stn:f[13]};
      if(g.q&&g.lat!=null){this.pos.push([now,g.lat,g.lon,g.alt,g.q]);if(this.pos.length>900)this.pos.shift()}
    }else if(k==='RMC')this.rmc={t:now,kt:num(f[6]),crs:num(f[7]),date:f[8]};
    else if(k==='GST')this.gst={t:now,lat:num(f[5]),lon:num(f[6]),alt:num(f[7])};
    else if(k==='GSV'||k==='GSVH')this._gsv(name.slice(0,2),k==='GSVH'?'s':'m',f,now);
    else if(name==='UNIHEADINGA'){
      const h=this.hdg={t:now,sol:f[0],type:f[1],len:+f[2],hdg:+f[3],pitch:+f[4],hs:+f[6],ps:+f[7],trk:+f[9],used:+f[10]};
      h.ok=h.sol==='SOL_COMPUTED'&&h.type!=='NONE';
      this.hist.push({t:now,ok:h.ok,hdg:h.hdg,pitch:h.pitch,hs:h.hs,len:h.len,alt:this.gga&&this.gga.alt,cm:this.avg('m',now),cs:this.avg('s',now),q:this.gga?this.gga.q:0});
      if(this.hist.length>1200)this.hist.shift();
    }else if(name==='AGCA')this.agc={t:now,m:[0,1,2].map(i=>+f[i]),s:[5,6,7].map(i=>+f[i])};
    else if(name==='FREQJAMSTATUSA')this.jam={t:now,r:[+f[1],+f[3],+f[5]],f:[+f[2],+f[4],+f[6]]};
    else if(name==='VERSIONA')this.ver={model:f[0],fw:f[1],date:f[5]};
    return name;
  }
  _gsv(talker,ant,f,now){
    const sys=SYS[talker]||talker,sig=f[f.length-1],n=Math.floor((f.length-3)/4);
    for(let i=0;i<n;i++){const [id,el,az,cn]=f.slice(3+i*4,7+i*4);if(!id)continue;
      const key=sys+id.padStart(2,'0'),o=this.sats[ant][key]||(this.sats[ant][key]={sys,sig:{}});
      o.el=num(el);o.az=num(az);o.t=now;o.sig[sig]=[num(cn),now];
      o.cn=Math.max(0,...Object.values(o.sig).filter(x=>now-x[1]<4000).map(x=>x[0]||0))}
  }
  live(ant,now){return Object.entries(this.sats[ant]).filter(([,o])=>now-o.t<4000&&o.cn>0)}
  avg(ant,now){const a=this.live(ant,now);return a.length?a.reduce((s,[,o])=>s+o.cn,0)/a.length:null}
  rate(name,now){const m=this.msgs[name];if(!m||m.t.length<2||now-m.t[m.t.length-1]>3000)return 0;return(m.t.length-1)*1000/(m.t[m.t.length-1]-m.t[0]||1)}
}

/* しきい値は仮．実機で見直す */
const TH={cn:35,sat:10,hs:1.0,len:0.03};
function diagnose(rx,o){
  const now=o.now,out=[],add=(title,st,text,fix)=>out.push({title,st,text,fix});
  const fresh=x=>x&&now-x.t<3000;
  if(!o.connected){['通信','主アンテナ','測位','副アンテナ','方位','補正データ'].forEach(t=>add(t,'off','未接続'));out[0].fix='接続先と通信速度を選んで，接続を押す';return out}
  if(!rx.last||now-rx.last>3000){
    add('通信','bad','3秒以上，受信なし','VERSIONAを送る．返事があれば出力設定，なければ通信速度・ケーブル・ドライバを確認');
    ['主アンテナ','測位','副アンテナ','方位','補正データ'].forEach(t=>add(t,'off','通信待ち'));return out}
  const br=rx.bad/Math.max(1,rx.lines);
  br>.02?add('通信','warn',`文字化け ${(br*100).toFixed(1)}%`,'通信速度の不一致か，出力の量が多すぎる'):add('通信','ok',`正常，エラー ${rx.bad}件`);
  const ant=(a,t,f)=>{const s=rx.live(a,now),v=rx.avg(a,now);
    if(!s.length)return add(t,'bad','衛星が見えない',f+'の接続を確認．受信機からの給電とケーブルも見る');
    const x=`${s.length}衛星，平均${v.toFixed(0)} dB-Hz`;
    v<TH.cn||s.length<TH.sat?add(t,'warn',x,f+'の接続と，上空の見通しを確認'):add(t,'ok',x)};
  ant('m','主アンテナ','主アンテナ');
  const q=fresh(rx.gga)?rx.gga.q:null;
  q===null?add('測位','warn','GGAが届かない','設定でGNGGAの出力を入れる'):q?add('測位','ok',QUAL[q]):add('測位','bad','測位なし','空の開けた屋外で数分待つ');
  ant('s','副アンテナ','副アンテナ');
  const h=rx.hdg;
  if(!fresh(h))add('方位','warn','UNIHEADINGAが届かない','設定でUNIHEADINGAの出力を入れる');
  else if(!h.ok)add('方位','bad','方位なし（'+(h.sol==='INSUFFICIENT_OBS'?'観測不足':h.sol)+'）','副アンテナの受信を先に直す');
  else if(Math.abs(h.len-o.base)>TH.len)add('方位','warn',`基線長が合わない ${(100*(h.len-o.base)).toFixed(1)} cm`,'巻尺の値と設定を確認．合っていれば方位を信用しない');
  else if(h.hs>TH.hs)add('方位','warn',`誤差が大きい ±${h.hs.toFixed(1)}°`,'両アンテナの受信と，基線長を確認');
  else add('方位','ok',`${h.hdg.toFixed(1)}°，±${h.hs.toFixed(2)}°`);
  q===2||q===4||q===5?add('補正データ','ok',`受信中，${rx.gga.age==null?'—':rx.gga.age.toFixed(1)}秒前`):add('補正データ','off','なし（RTK用，任意）');
  return out;
}

/* 偽データ：実物と同じ書式の文字列を作る */
class Demo{
  constructor(){let s=7;const r=()=>(s=(s*16807)%2147483647)/2147483647;this.r=r;this.n=()=>{let a=0;for(let i=0;i<6;i++)a+=r();return(a-3)*1.41};
    this.sat=[];[['GP',9,[2,5,7,13,15,18,20,29,30]],['GL',5,[66,67,76,77,82]],['GA',6,[3,8,13,15,21,27]],['GB',8,[6,9,16,21,22,26,36,39]],['GQ',3,[2,3,7]]].forEach(([t,,ids])=>ids.forEach(id=>this.sat.push({t,id,el:t==='GQ'?45+r()*35:12+58*r()**1.4,az:r()*360,off:r()*5-2.5})));
    this.t=0;this.scn='ok';this.per={GNGGA:.2,GNRMC:1,GPGSV:1,GPGSVH:1,GPGST:1,UNIHEADINGA:.1,AGCA:1,FREQJAMSTATUSA:1};this.w=[0,0,0];this.rt=0}
  head(n){const d=Date.now()/1000-315964800+18,w=Math.floor(d/604800);return`${n},89,GPS,FINE,${w},${Math.floor((d%604800)*1000)},0,0,18,11;`}
  utc(){const d=new Date();return d.toISOString().slice(11,22).replace(/:/g,'')}
  step(dt){
    const a=Math.round(this.t*20),out=[];this.t+=dt;const z=Math.round(this.t*20),S=this.scn;
    if(S==='silent')return out;
    const due=k=>{const p=Math.round((this.per[k]||0)*20);return p&&Math.floor(z/p)>Math.floor(a/p)};
    const q=S==='noant'?0:S==='rtk'?(this.t-this.rt<6?5:4):1,g=this.n;
    if(due('GNGGA')){const sg=q===4?.006:q===5?.12:.5,al=q===4?.6:.985;this.w=this.w.map((v,i)=>v*al+g()*sg*(i==2?1.8:1)*Math.sqrt(1-al*al));
      const la=35.2952+this.w[0]/111000,lo=136.2461+this.w[1]/90700,dm=(v,p)=>{const d=Math.floor(v);return String(d).padStart(p,'0')+((v-d)*60).toFixed(8).padStart(11,'0')};
      out.push(nmea(q?`GNGGA,${this.utc()},${dm(la,2)},N,${dm(lo,3)},E,${q},${S==='rtk'?29:27},0.6,${(86.4+this.w[2]).toFixed(4)},M,37.1000,M,${q>1?(1+this.r()*.4).toFixed(1)+',0201':','}`:`GNGGA,${this.utc()},,,,,0,00,99.99,,M,,M,,`))}
    if(due('GPGST')&&q){const s=q===4?.008:q===5?.15:.7;out.push(nmea(`GNGST,${this.utc()},0.60,${s},${s},40.1,${s.toFixed(3)},${(s*.9).toFixed(3)},${(s*1.9).toFixed(3)}`))}
    if(due('GNRMC')){const d=new Date(),dd=d.toISOString();out.push(nmea(`GNRMC,${this.utc()},${q?'A':'V'},,,,,${(Math.abs(g())*.02).toFixed(3)},,${dd.slice(8,10)+dd.slice(5,7)+dd.slice(2,4)},,,A`))}
    const gsv=(h)=>{for(const t of['GP','GL','GA','GB','GQ']){let l=this.sat.filter(s=>s.t===t).map(s=>[s,33+s.el*.17+s.off+g()*.6-(h?1:0)-(h&&S==='weak'?13+s.off:0)]);
      if(S==='noant'&&!h||h&&S==='noslave')l=[];if(h&&S==='weak')l=l.filter(x=>x[0].el>34);
      const c=Math.max(1,Math.ceil(l.length/4));for(let i=0;i<c;i++)out.push(nmea(`${t}GSV${h?'H':''},${c},${i+1},${String(l.length).padStart(2,'0')}${l.slice(i*4,i*4+4).map(([s,cn])=>`,${String(s.id).padStart(2,'0')},${Math.round(s.el)},${String(Math.round(s.az)).padStart(3,'0')},${Math.round(cn)}`).join('')},1`))}};
    if(due('GPGSV'))gsv(0);if(due('GPGSVH'))gsv(1);
    if(due('UNIHEADINGA')){
      if(S==='noslave'||S==='noant')out.push(uni(this.head('UNIHEADINGA')+'INSUFFICIENT_OBS,NONE,0.0000,0.0000,0.0000,0.0000,0.0000,0.0000,"",0,0,0,0,0,00,0,0'));
      else{const k=S==='weak',e=k?1.8:.21,h=(127.4+24*Math.sin(this.t/9)+g()*e*.6+360)%360,p=2.1+1.6*Math.sin(this.t/5)+g()*e;
        out.push(uni(this.head('UNIHEADINGA')+`SOL_COMPUTED,${k?'L1_FLOAT':'NARROW_INT'},${((k?.462:.5)+g()*(k?.008:.0012)).toFixed(4)},${h.toFixed(4)},${p.toFixed(4)},0.0000,${(e*(1+g()*.05)).toFixed(4)},${(e*2*(1+g()*.05)).toFixed(4)},"999",${k?13:29},${k?9:25},25,21,3,01,3,f3`))}}
    if(due('AGCA')){const j=()=>Math.round(g()),m=S==='noant'?[-1,-1,-1]:[41+j(),39+j(),44+j()],s=S==='noslave'?[-1,-1,-1]:S==='weak'?[63+j(),61+j(),66+j()]:[42+j(),40+j(),44+j()];out.push(uni(this.head('AGCA')+`${m},-1,-1,${s},-1,-1`))}
    if(due('FREQJAMSTATUSA'))out.push(uni(this.head('FREQJAMSTATUSA')+`SINGLE,${22+Math.round(g()*2)},0,${18+Math.round(g()*2)},0,${25+Math.round(g()*2)},0,0,0`));
    return out;
  }
  command(c){
    const out=[nmea(`command,${c},response: OK`)],p=c.trim().toUpperCase().split(/\s+/);
    if(p[0]==='VERSIONA')out.push(uni(this.head('VERSIONA')+'"UM982","R4.10Build11826","HRPT00-S10C-P","-","ffff48ffff0fffff","2023/11/24"'));
    else if(p[0]==='UNLOG'){p[1]&&p[1] in this.per?this.per[p[1]]=0:Object.keys(this.per).forEach(k=>this.per[k]=0)}
    else if(p[0] in this.per&&+p[p.length-1]>0){this.per[p[0]]=+p[p.length-1];if(this.scn==='silent')this.scn='ok'}
    return out;
  }
}
const api={Rx,Demo,diagnose,crc32,nmeaSum,nmea,uni,QUAL,FIELDS,TH};
if(typeof module!=='undefined')module.exports=api;else root.UM=api;
})(this);
