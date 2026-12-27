/* 画面．受信の実体は core.js．実機版では Demo の代わりにシリアル受信を feed() へ流す */
{
const {Rx,Demo,diagnose,QUAL,FIELDS}=UM,$=s=>document.querySelector(s),desk=$('#desk'),foot=$('#foot');
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const el=(t,a={},h='')=>{const e=document.createElement(t);Object.assign(e,a);if(h)e.innerHTML=h;return e};
const rx=new Rx(),demo=new Demo(),st={connected:true,paused:false,rec:null,play:null,base:.5,sel:'UNIHEADINGA',series:'hdg',zero:null,layout:'all',open:{}};
let clock=0;const now=()=>clock;

/* ---- 窓の定義 ---- */
const W={
diag:['診断','<div id="steps"></div><div id="next"></div>'],
data:['データ','<table class="kv" id="kv"></table>'],
level:['衛星レベル','<div class="row"><span class="m">■ 主アンテナ</span><span class="s">■ 副アンテナ</span><span class="sub g" id="lvsum"></span></div><div class="c"><canvas id="cLevel" role="img" aria-label="衛星ごとの受信強度．上が主，下が副"></canvas></div><div class="sub" id="agc"></div>',1],
sky:['衛星配置','<div class="c"><canvas id="cSky" role="img" aria-label="上空の衛星配置"></canvas></div>',1],
compass:['方位計','<div class="c"><canvas id="cComp" role="img" aria-label="方位とピッチ"></canvas></div><div class="big" id="cbig"></div><div class="row"><button id="zero">今の方位を0°にする</button><span id="zr" class="sub"></span></div>',1],
chart:['グラフ','<div class="row"><select id="series" aria-label="表示する値"><option value="hdg">方位</option><option value="pitch">ピッチ</option><option value="hs">方位の誤差</option><option value="len">基線長</option><option value="alt">高度</option><option value="cn">平均受信強度（主・副）</option></select><span class="sub g" id="chst"></span></div><div class="c"><canvas id="cChart" role="img" aria-label="時間変化のグラフ"></canvas></div>',1],
dev:['位置の散らばり','<div class="c"><canvas id="cDev" role="img" aria-label="平均位置からのずれ"></canvas></div><div class="row"><span class="sub g" id="dvst"></span><button id="dvclr">消去</button></div>',1],
msg:['メッセージ','<div class="msg"><div id="mlist"></div><table class="kv" id="mdet"></table></div>'],
raw:['生データ','<div class="row"><input id="flt" class="g" placeholder="絞り込み（例：UNIHEADING）" aria-label="絞り込み"><button id="rawp" aria-pressed="false">止める</button></div><div id="log" class="mono" tabindex="0"></div><form class="row" id="cf"><input id="cmd" class="g mono" placeholder="コマンド（例：VERSIONA）" aria-label="コマンド" autocomplete="off" autocapitalize="characters" spellcheck="false"><button>送る</button></form>',1],
conf:['設定',''],
corr:['補正データ','']};
const L={ // 24×24 の升目．x,y,幅,高さ
all:['全体',{diag:[0,0,6,12],data:[0,12,6,12],level:[6,0,11,9],chart:[6,9,11,8],raw:[6,17,11,7],compass:[17,0,7,13],sky:[17,13,7,11]}],
head:['方位の評価',{diag:[0,0,6,12],data:[0,12,6,12],compass:[6,0,8,14],chart:[14,0,10,14],level:[6,14,10,10],raw:[16,14,8,10]}],
rtk:['RTK',{corr:[0,0,8,24],diag:[8,0,7,12],dev:[15,0,9,14],chart:[8,12,7,12],raw:[15,14,9,10]}],
set:['設定と通信',{conf:[0,0,8,24],msg:[8,0,10,13],diag:[18,0,6,13],raw:[8,13,16,11]}]};
$('#chips').innerHTML=Object.entries(L).map(([k,[n]])=>`<button data-l="${k}">${n}</button>`).join('')+'<i></i>'+Object.entries(W).map(([k,[n]])=>`<button data-w="${k}">${n}</button>`).join('');

let z=1;const wins={};
for(const [k,[n,h,fill]] of Object.entries(W)){
  const w=wins[k]=el('section',{className:'w',id:'w-'+k,hidden:true},`<header><h2>${n}</h2><button aria-label="${n}を閉じる">×</button></header><div class="${fill?'fill':''}">${h}</div><u></u>`);
  desk.append(w);const front=()=>{Object.values(wins).forEach(x=>x.classList.remove('front'));w.classList.add('front');w.style.zIndex=++z};
  w.addEventListener('pointerdown',front);w.querySelector('header button').onclick=()=>show(k,false);
  const drag=(h,f)=>h.addEventListener('pointerdown',e=>{if(e.target.closest('button')||innerWidth<1000)return;e.preventDefault();h.setPointerCapture(e.pointerId);const x=e.clientX,y=e.clientY,r=[w.offsetLeft,w.offsetTop,w.offsetWidth,w.offsetHeight];
    const mv=e=>f(e.clientX-x,e.clientY-y,r);h.addEventListener('pointermove',mv);h.addEventListener('pointerup',()=>h.removeEventListener('pointermove',mv),{once:true})});
  drag(w.querySelector('header'),(dx,dy,r)=>{w.style.left=Math.max(60-r[2],Math.min(desk.clientWidth-60,r[0]+dx))+'px';w.style.top=Math.max(0,Math.min(desk.clientHeight-32,r[1]+dy))+'px'});
  drag(w.querySelector('u'),(dx,dy,r)=>{w.style.width=Math.max(230,r[2]+dx)+'px';w.style.height=Math.max(150,r[3]+dy)+'px'});
}
const place=(k,[x,y,w,h])=>{const g=6,s=wins[k].style,c=v=>`calc((100% - ${g}px)*${v}/24`;s.left=c(x)+` + ${g}px)`;s.top=c(y)+` + ${g}px)`;s.width=c(w)+` - ${g}px)`;s.height=c(h)+` - ${g}px)`};
function show(k,on){st.open[k]=on;wins[k].hidden=!on;$(`[data-w=${k}]`).setAttribute('aria-pressed',on)}
function layout(id){st.layout=id;for(const k in W){const r=L[id][1][k];show(k,!!r);if(r)place(k,r)}document.querySelectorAll('[data-l]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.l===id))}
$('#chips').onclick=e=>{const b=e.target.closest('button');if(!b)return;if(b.dataset.l)layout(b.dataset.l);else{const k=b.dataset.w,on=!st.open[k];if(on&&!wins[k].style.width)place(k,[7,4,10,15]);show(k,on);if(on){wins[k].dispatchEvent(new Event('pointerdown'));if(innerWidth<1000)wins[k].scrollIntoView({block:'nearest'})}}};

/* ---- 設定 ---- */
const OUT=[['GNGGA','位置','0.2'],['GNRMC','速度・日時','1'],['GPGST','位置の誤差','1'],['UNIHEADINGA','方位・ピッチ','0.1'],['GPGSV','衛星（主）','1'],['GPGSVH','衛星（副）','1'],['AGCA','受信回路の増幅度','1'],['FREQJAMSTATUSA','妨害電波','1']];
$('#w-conf>div').innerHTML=`<fieldset><legend>出力する項目と周期</legend>${OUT.map(([k,n,v])=>`<div class="f"><label for="o-${k}">${n} <span class="sub mono">${k}</span></label><select id="o-${k}" data-was="${v}">${[['0','出さない'],['1','1 Hz'],['0.2','5 Hz'],['0.1','10 Hz'],['0.05','20 Hz']].map(([a,b])=>`<option value="${a}"${a===v?' selected':''}>${b}</option>`).join('')}</select></div>`).join('')}</fieldset>
<fieldset><legend>方位</legend><div class="f"><label for="c-len">基線長（巻尺の値）cm</label><input id="c-len" type="number" value="50" min="10" max="500" step="0.1" data-was="50"></div><div class="f"><label for="c-oh">方位の補正 °</label><input id="c-oh" type="number" value="0" min="-180" max="180" step="0.1" data-was="0"></div><div class="f"><label for="c-op">ピッチの補正 °</label><input id="c-op" type="number" value="0" min="-90" max="90" step="0.1" data-was="0"></div></fieldset>
<fieldset><legend>動作</legend><div class="f"><label for="c-mode">モード</label><select id="c-mode" data-was=""><option value="">変えない</option><option>MODE ROVER UAV</option><option>MODE ROVER SURVEY</option><option>MODE ROVER AUTOMOTIVE</option><option>MODE BASE TIME 60</option></select></div><div class="f"><label for="c-sig">信号の組（変えると自動で再起動）</label><select id="c-sig" data-was=""><option value="">変えない</option><option>CONFIG SIGNALGROUP 3 6</option></select></div></fieldset>
<fieldset><legend>これから送るコマンド</legend><pre class="cmds mono" id="prev"></pre><div class="row"><button id="send">基板へ送る</button><button id="save">基板に保存</button><span class="g"></span><button id="fr">初期化</button></div><div id="frq" hidden class="note" style="margin-top:8px">保存した設定がすべて消え，通信速度は115200に戻ります．<div class="row" style="margin-top:6px"><button id="fry">初期化する</button><button id="frn">やめる</button></div></div><div class="sub" id="cres" aria-live="polite"></div></fieldset>`;
const val=i=>$(i).value;
function cmds(){const o=[];for(const [k] of OUT){const e=$('#o-'+k);if(e.value!==e.dataset.was)o.push(e.value==='0'?`UNLOG ${k}`:`${k} ${e.value}`)}
  if(val('#c-len')!==$('#c-len').dataset.was)o.push(`CONFIG HEADING LENGTH ${val('#c-len')} 2`);
  if(val('#c-oh')!==$('#c-oh').dataset.was||val('#c-op')!==$('#c-op').dataset.was)o.push(`CONFIG HEADING OFFSET ${val('#c-oh')} ${val('#c-op')}`);
  for(const i of['#c-mode','#c-sig'])if(val(i))o.push(val(i));return o}
const prev=()=>{$('#prev').textContent=cmds().join('\n')||'変更なし'};
$('#w-conf').addEventListener('input',prev);prev();
function send(c){c=c.trim();if(!c)return;rx.log('tx','> '+c);if(!st.connected||st.play)return rx.log('er','接続していないため，送れませんでした');demo.command(c).forEach(feed);if($('#scn').value!==demo.scn&&demo.scn!=='rtk')$('#scn').value=demo.scn}
$('#send').onclick=()=>{const c=cmds();if(!c.length)return $('#cres').textContent='変更がありません';c.forEach(send);st.base=+val('#c-len')/100||.5;$('#w-conf').querySelectorAll('[data-was]').forEach(e=>{if(e.id==='c-mode'||e.id==='c-sig')e.value='';else e.dataset.was=e.value});prev();$('#cres').textContent=`${c.length}件を送りました．電源を切っても残すには「基板に保存」を押します`};
$('#save').onclick=()=>{send('SAVECONFIG');$('#cres').textContent='SAVECONFIGを送りました'};
$('#fr').onclick=()=>$('#frq').hidden=false;$('#frn').onclick=()=>$('#frq').hidden=true;$('#fry').onclick=()=>{send('FRESET');$('#frq').hidden=true;$('#cres').textContent='FRESETを送りました'};

/* ---- 補正データ（画面のみ） ---- */
$('#w-corr>div').innerHTML=`<div class="note">画面だけの試作です．接続処理はまだありません．「デモの状態」をRTK Fixにすると，受信中の見え方を確認できます．</div><div class="flow" id="flow"></div>
<fieldset><legend>受け取り方</legend><div class="f"><label for="n-src">補正データの元</label><select id="n-src"><option>NTRIP（ネット経由）</option><option>シリアル（自前の基準局）</option><option>ファイル</option></select></div><div id="n-net"><div class="f"><label for="n-host">配信局のアドレス</label><input id="n-host" placeholder="例：caster.example"></div><div class="f"><label for="n-port">ポート番号</label><input id="n-port" type="number" value="2101"></div><div class="f"><label for="n-mp">マウントポイント</label><input id="n-mp" placeholder="一覧から選ぶ"></div><div class="f"><label for="n-user">ユーザー名</label><input id="n-user" autocomplete="off"></div><div class="f"><label for="n-pass">パスワード</label><input id="n-pass" type="password" autocomplete="off"></div><div class="f"><label for="n-gga">自分の位置を配信局へ送る</label><select id="n-gga"><option>送らない</option><option>1秒ごと</option><option>10秒ごと</option></select></div></div><div id="n-ser" hidden><div class="f"><label for="n-com">基準局のポート</label><select id="n-com"><option>選択してください</option></select></div><div class="f"><label for="n-cb">通信速度</label><select id="n-cb"><option>115200</option><option>460800</option></select></div></div></fieldset>
<div class="row"><button id="n-list">一覧を取得</button><button id="n-go">接続</button><span id="n-res" class="sub" aria-live="polite"></span></div>
<fieldset style="margin-top:10px"><legend>受信の状態</legend><table class="kv" id="ckv"></table></fieldset><fieldset><legend>届いているRTCM</legend><table class="kv" id="rtcm"></table></fieldset><fieldset><legend>測位の種類（直近60秒）</legend><div style="height:34px"><canvas id="cFix" role="img" aria-label="測位の種類の移り変わり"></canvas></div><div class="sub">単独 → Float → Fix の順に，帯が高くなります</div></fieldset>`;
$('#n-src').onchange=e=>{const i=e.target.selectedIndex;$('#n-net').hidden=i!==0;$('#n-ser').hidden=i!==1;$('#n-list').hidden=i!==0};
$('#n-list').onclick=$('#n-go').onclick=()=>$('#n-res').textContent='未実装です';

/* ---- 操作 ---- */
$('#conn').onclick=()=>{st.connected=!st.connected;st.play=null;if(st.connected){rx.reset()}$('#conn').textContent=st.connected?'切断':'接続'};
$('#pause').onclick=e=>{st.paused=!st.paused;e.target.setAttribute('aria-pressed',st.paused);e.target.textContent=st.paused?'再開':'一時停止'};
$('#rec').onclick=e=>{const r=st.rec;st.rec=r?null:[];e.target.setAttribute('aria-pressed',!r);e.target.textContent=r?'記録':'記録を止めて保存';if(r&&r.length)saveLog(r)};
function saveLog(l){if(window.claude){st.note=`${l.length}行を記録（公開ページでは保存不可）`;return}
  const d=new Date(),p=x=>String(x).padStart(2,'0'),a=el('a',{download:`um982_${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.log`,href:URL.createObjectURL(new Blob([l.join('\r\n')+'\r\n'],{type:'text/plain'}))});a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5e3);st.note=`${l.length}行を保存`}
const feed=l=>{if(st.rec)st.rec.push(l);return rx.feed(l,now())};
$('#scn').onchange=e=>{demo.scn=e.target.value;demo.rt=demo.t;demo.w=[0,0,0];rx.reset();if(demo.scn==='silent')rx.last=0;st.play=null};
$('#open').onclick=()=>$('#file').click();
$('#file').onchange=async e=>{const f=e.target.files[0];if(!f)return;const t=(await f.text()).split(/\r?\n/);rx.reset();st.play={l:t,i:0,name:f.name};st.connected=true;e.target.value=''};
$('#zero').onclick=()=>{st.zero=st.zero==null&&rx.hdg&&rx.hdg.ok?rx.hdg.hdg:null;$('#zero').textContent=st.zero==null?'今の方位を0°にする':'元に戻す'};
$('#series').onchange=e=>st.series=e.target.value;$('#dvclr').onclick=()=>rx.pos=[];
let rawStop=false;$('#rawp').onclick=e=>{rawStop=!rawStop;e.target.setAttribute('aria-pressed',rawStop);e.target.textContent=rawStop?'流す':'止める'};
const hs=[];let hi=0;$('#cf').onsubmit=e=>{e.preventDefault();const c=$('#cmd').value;if(!c.trim())return;hs.push(c);hi=hs.length;send(c);$('#cmd').value=''};
$('#cmd').onkeydown=e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){hi=Math.max(0,Math.min(hs.length,hi+(e.key==='ArrowUp'?-1:1)));$('#cmd').value=hs[hi]||'';e.preventDefault()}};
$('#mlist').onclick=e=>{const b=e.target.closest('button');if(b)st.sel=b.dataset.m};

/* ---- 描画 ---- */
const probe=el('i',{hidden:true});document.body.append(probe);let C={};
const colors=()=>{for(const k of['ink','sub','line','main','slave','ok','warn','bad','win','field']){probe.style.color=`var(--${k})`;C[k]=getComputedStyle(probe).color}};
const FT='"IBM Plex Sans JP","Hiragino Sans","Yu Gothic UI",sans-serif';
function cv(id){const c=$(id);if(!c||!c.offsetParent)return null;const w=c.clientWidth,h=c.clientHeight,d=devicePixelRatio||1;if(w<20||h<20)return null;if(c.width!==Math.round(w*d)||c.height!==Math.round(h*d)){c.width=Math.round(w*d);c.height=Math.round(h*d)}const g=c.getContext('2d');g.setTransform(d,0,0,d,0,0);g.clearRect(0,0,w,h);g.lineWidth=1;g.font='13px '+FT;g.textAlign='left';g.textBaseline='middle';
  const line=(x,y,X,Y,s)=>{g.strokeStyle=s;g.beginPath();g.moveTo(x,y);g.lineTo(X,Y);g.stroke()},txt=(t,x,y,f,a='left')=>{g.fillStyle=f;g.textAlign=a;g.fillText(t,x,y)};return{g,w,h,line,txt}}
const fx=(v,n,u='')=>v==null||isNaN(v)?'—':v.toFixed(n)+u;
const kv=(id,rows)=>{$(id).innerHTML=rows.map(([a,b])=>`<tr><td>${esc(a)}</td><td>${esc(b)}</td></tr>`).join('')};
const ORD='GRECJI',SN={G:'GPS',R:'GLONASS',E:'Galileo',C:'BeiDou',J:'みちびき',I:'NavIC'};

function drawLevel(){const c=cv('#cLevel');if(!c)return;const{g,w,h,line,txt}=c,n=now(),A=Object.fromEntries(rx.live('m',n)),B=Object.fromEntries(rx.live('s',n));
  const ks=[...new Set([...Object.keys(A),...Object.keys(B)])].sort((a,b)=>ORD.indexOf(a[0])-ORD.indexOf(b[0])||(a<b?-1:1));
  const x0=26,mid=h/2-1,H=mid-26,Y=v=>v/55*H;[20,40].forEach(v=>[1,-1].forEach(s=>{const y=mid-s*(9+Y(v));line(x0,y,w,y,C.line);txt(v,x0-5,y,C.sub,'right')}));
  if(!ks.length)return txt('受信している衛星はありません',w/2,mid,C.sub,'center');
  let grp=1;ks.forEach((k,i)=>{if(i&&k[0]!==ks[i-1][0])grp++});const gap=10,bw=(w-x0-gap*(grp-1))/ks.length;let x=x0,p='',lx=0;
  ks.forEach(k=>{if(k[0]!==p){if(p)x+=gap;const nx=Math.max(x,lx);txt(SN[k[0]]||k[0],nx,9,C.sub);lx=nx+g.measureText(SN[k[0]]||k[0]).width+6;p=k[0]}
    const a=A[k]?.cn||0,b=B[k]?.cn||0,q=Math.max(2,bw*.72);g.fillStyle=C.main;g.fillRect(x,mid-9-Y(a),q,Y(a));g.fillStyle=C.slave;g.fillRect(x,mid+9,q,Y(b));
    if(bw>=17)txt(k.slice(1),x+q/2,mid,C.ink,'center');x+=bw});
  $('#lvsum').textContent=`主 ${Object.keys(A).length}機・${fx(rx.avg('m',n),0)}　副 ${Object.keys(B).length}機・${fx(rx.avg('s',n),0)} dB-Hz`;
  const ag=rx.agc,j=rx.jam,f=a=>a.map(v=>v<0?'—':v).join(' / ');$('#agc').textContent=(ag?`増幅度 L1/L2/L5　主 ${f(ag.m)}　副 ${f(ag.s)}`:'増幅度 —')+(j?`　妨害電波 ${j.f.some(x=>x)?'あり':'なし'}`:'')}
function drawSky(){const c=cv('#cSky');if(!c)return;const{g,w,h,line,txt}=c,R=Math.min(w,h)/2-18,X=w/2,Y=h/2;g.strokeStyle=C.line;[1,2/3,1/3].forEach(k=>{g.beginPath();g.arc(X,Y,R*k,0,7);g.stroke()});line(X-R,Y,X+R,Y,C.line);line(X,Y-R,X,Y+R,C.line);
  [['北',0,-1],['東',1,0],['南',0,1],['西',-1,0]].forEach(([t,a,b])=>txt(t,X+a*(R+9),Y+b*(R+9),C.sub,'center'));
  const B=Object.fromEntries(rx.live('s',now())),pts=[],lab=[];rx.live('m',now()).forEach(([k,o])=>{const r=R*(90-o.el)/90,a=o.az*Math.PI/180,x=X+r*Math.sin(a),y=Y-r*Math.cos(a);g.fillStyle=B[k]?C.main:C.win;g.strokeStyle=C.main;g.lineWidth=2;g.beginPath();g.arc(x,y,5+Math.max(0,o.cn-25)/6,0,7);g.fill();g.stroke();g.lineWidth=1;pts.push([k,x,y])});
  if(R>85)pts.forEach(([k,x,y])=>{if(pts.some(p=>p[0]!==k&&p[1]>x&&p[1]-x<44&&Math.abs(p[2]-y)<13)||lab.some(p=>Math.abs(p[0]-x)<38&&Math.abs(p[1]-y)<13))return;lab.push([x,y]);txt(k,x+11,y,C.ink)});
  if(R>70)txt('塗り＝主副とも受信',4,h-8,C.sub)}
function drawComp(){const c=cv('#cComp');const H=rx.hdg,ok=H&&H.ok&&now()-H.t<3000;
  $('#cbig').innerHTML=[['方位の誤差',ok?'±'+fx(H.hs,2)+'°':'—'],['ピッチの誤差',ok?'±'+fx(H.ps,2)+'°':'—'],['基線長 計算値',ok?fx(H.len,3)+' m':'—'],['基線長 設定値',st.base.toFixed(3)+' m']].map(([a,b])=>`<div><span class="sub">${a}</span><b>${b}</b></div>`).join('');
  $('#zr').textContent=st.zero!=null&&ok?`差 ${fx(((H.hdg-st.zero+540)%360)-180,1)}°`:'';if(!c)return;
  const{g,w,h,line,txt}=c,pw=Math.min(74,w*.22),R=Math.min(w-pw-10,h)/2-6,X=(w-pw)/2,Y=h/2;
  g.save();g.translate(X,Y);for(let d=0;d<360;d+=10){const a=d*Math.PI/180,l=d%30?5:11;g.strokeStyle=d%30?C.sub:C.ink;g.lineWidth=d%30?1:2;g.beginPath();g.moveTo(R*Math.sin(a),-R*Math.cos(a));g.lineTo((R-l)*Math.sin(a),-(R-l)*Math.cos(a));g.stroke()}g.restore();g.lineWidth=1;
  g.font='500 14px '+FT;[['北',0],['東',90],['南',180],['西',270]].forEach(([t,d])=>{const a=d*Math.PI/180;txt(t,X+(R-23)*Math.sin(a),Y-(R-23)*Math.cos(a),C.ink,'center')});
  if(ok){const a=H.hdg*Math.PI/180;g.save();g.translate(X,Y);g.rotate(a);const L=R-34;g.fillStyle=C.line;const q=Math.max(20,R*.3)*1.45,e=Math.max(0,L-8-q);g.fillRect(-2,-L+8,4,e);g.fillRect(-2,q,4,e);g.fillStyle=C.slave;g.beginPath();g.moveTo(0,-L-7);g.lineTo(8,-L+9);g.lineTo(-8,-L+9);g.fill();g.fillStyle=C.main;g.beginPath();g.arc(0,L,6,0,7);g.fill();g.restore()}
  g.font=`600 ${Math.max(20,R*.3)}px `+FT;txt(ok?fx(H.hdg,1)+'°':'—',X,Y,C.ink,'center');
  const px=w-pw/2,hh=Math.min(h-40,2*R-20),y0=Y;g.font='13px '+FT;line(px,y0-hh/2,px,y0+hh/2,C.line);[-20,-10,0,10,20].forEach(v=>{const y=y0-v/20*hh/2;line(px-6,y,px+6,y,C.sub);txt(v,px-11,y,C.sub,'right')});txt('ピッチ',px,y0-hh/2-12,C.sub,'center');
  if(ok){const y=y0-Math.max(-20,Math.min(20,H.pitch))/20*hh/2;g.fillStyle=C.slave;g.beginPath();g.moveTo(px+1,y);g.lineTo(px+13,y-6);g.lineTo(px+13,y+6);g.fill();g.font='600 14px '+FT;txt(fx(H.pitch,1)+'°',px,y0+hh/2+12,C.ink,'center')}}
function drawChart(){const c=cv('#cChart');if(!c)return;const{g,w,h,line,txt}=c,T=60e3,n=now(),a=rx.hist.filter(p=>n-p.t<T),k=st.series,S=k==='cn'?[['cm',C.main],['cs',C.slave]]:[[k,C.main]],need=['hdg','pitch','hs','len'].includes(k);
  const D=S.map(([f,col])=>{let off=0,p=null;return[a.map(q=>{let v=need&&!q.ok?null:q[f];if(v==null)return null;if(f==='hdg'){if(p!=null){if(v+off-p>180)off-=360;else if(v+off-p<-180)off+=360}v+=off;p=v}return[q.t,v]}),col]});
  const vs=D.flatMap(d=>d[0].filter(Boolean).map(p=>p[1]));const U={hdg:'°',pitch:'°',hs:'°',len:' m',alt:' m',cn:' dB-Hz'}[k],dg={hdg:1,pitch:1,hs:2,len:3,alt:2,cn:0}[k];
  if(vs.length<2){$('#chst').textContent='';return txt('値がありません',w/2,h/2,C.sub,'center')}
  let lo=Math.min(...vs),hi=Math.max(...vs),r=Math.max(hi-lo,{hdg:2,pitch:2,hs:.2,len:.02,alt:.2,cn:10}[k]),m=(lo+hi)/2;const e=10**Math.floor(Math.log10(r/3)),sp=[1,2,5,10].map(x=>x*e).find(x=>r/x<=4.5);lo=Math.floor((m-r*.55)/sp)*sp;hi=Math.ceil((m+r*.55)/sp)*sp;
  const x0=52,y1=h-20,X=t=>w-6-(n-t)/T*(w-6-x0),Y=v=>8+(hi-v)/(hi-lo)*(y1-8);for(let v=lo;v<=hi+sp/2;v+=sp){line(x0,Y(v),w,Y(v),C.line);txt((k==='hdg'?((v%360)+360)%360:v).toFixed(sp<1?dg:Math.min(dg,1)),x0-6,Y(v),C.sub,'right')}
  [60,40,20,0].forEach(s=>txt(s?`−${s}秒`:'今',X(n-s*1e3),h-8,C.sub,s===60?'left':s?'center':'right'));
  D.forEach(([p,col])=>{g.strokeStyle=col;g.lineWidth=1.8;g.beginPath();let up=true;p.forEach(q=>{if(!q)return up=true;up?g.moveTo(X(q[0]),Y(q[1])):g.lineTo(X(q[0]),Y(q[1]));up=false});g.stroke()});
  const v=D[0][0].filter(Boolean).map(p=>p[1]),av=v.reduce((s,x)=>s+x,0)/v.length,sd=Math.sqrt(v.reduce((s,x)=>s+(x-av)**2,0)/v.length);$('#chst').textContent=k==='cn'?'':`平均 ${(k==='hdg'?((av%360)+360)%360:av).toFixed(dg)}${U}　標準偏差 ${sd.toFixed(dg+1)}${U}`}
function drawDev(){const c=cv('#cDev');if(!c)return;const{g,w,h,line,txt}=c,p=rx.pos,X=w/2,Y=h/2,R=Math.min(w,h)/2-18;if(p.length<3){$('#dvst').textContent='';return txt('位置がありません',X,Y,C.sub,'center')}
  const la=p.reduce((s,q)=>s+q[1],0)/p.length,lo=p.reduce((s,q)=>s+q[2],0)/p.length,D=p.map(q=>[(q[2]-lo)*111320*Math.cos(la*Math.PI/180),(q[1]-la)*110950,q[4]]),d=D.map(q=>Math.hypot(q[0],q[1])).sort((a,b)=>a-b),mx=Math.max(d[d.length-1],.005)*1.1,e=10**Math.floor(Math.log10(mx)),full=[1,2,5,10].map(x=>x*e).find(x=>x>=mx);
  const lb=v=>v<1?`${+(v*100).toFixed(1)} cm`:`${+v.toFixed(1)} m`;g.strokeStyle=C.line;[.5,1].forEach(k=>{g.beginPath();g.arc(X,Y,R*k,0,7);g.stroke();txt(lb(full*k),X+4,Y-R*k+9,C.sub)});line(X-R,Y,X+R,Y,C.line);line(X,Y-R,X,Y+R,C.line);
  g.globalAlpha=.45;D.forEach(q=>{g.fillStyle=q[2]===4?C.ok:q[2]===5?C.warn:C.main;g.fillRect(X+q[0]/full*R-1.5,Y-q[1]/full*R-1.5,3,3)});g.globalAlpha=1;const l=D[D.length-1];g.strokeStyle=C.ink;g.lineWidth=2;g.beginPath();g.arc(X+l[0]/full*R,Y-l[1]/full*R,6,0,7);g.stroke();
  $('#dvst').textContent=`半数が ${lb(d[Math.floor(d.length*.5)])} 以内，95%が ${lb(d[Math.floor(d.length*.95)])} 以内（${p.length}点）`}
function drawFix(){const c=cv('#cFix');if(!c)return;const{g,w,h}=c,n=now();rx.hist.filter(p=>n-p.t<60e3).forEach(p=>{const k={0:.08,1:.3,2:.45,5:.65,4:1}[p.q]||.3;g.fillStyle=p.q===4?C.ok:p.q===5?C.warn:C.sub;g.fillRect(w-(n-p.t)/60e3*w,h-h*k,Math.max(1.5,w/550),h*k)})}

function texts(){const n=now(),d=diagnose(rx,{now:n,connected:st.connected,base:st.base}),G=rx.gga&&n-rx.gga.t<3000?rx.gga:null,h=rx.hdg&&rx.hdg.ok&&n-rx.hdg.t<3000?rx.hdg:null;
  $('#steps').innerHTML=d.map((x,i)=>`<div class="st ${x.st}"><b>${i+1} ${x.title}</b><span>${esc(x.text)}</span></div>`).join('');
  const f=d.find(x=>x.fix);$('#next').innerHTML=f?`<b>次にやること</b>${esc(f.fix)}`:'<b>問題は見つかっていません</b>';
  const s=rx.gst,age=G&&G.age;kv('#kv',[['時刻（UTC）',G?`${G.utc.slice(0,2)}:${G.utc.slice(2,4)}:${G.utc.slice(4,9)}`:'—'],['測位の種類',G?QUAL[G.q]:'—'],['緯度',G&&G.lat!=null?G.lat.toFixed(8)+'°':'—'],['経度',G&&G.lon!=null?G.lon.toFixed(8)+'°':'—'],['標高',G?fx(G.alt,2,' m'):'—'],['水平の誤差',s&&n-s.t<3000&&G&&G.q?`±${Math.hypot(s.lat,s.lon).toFixed(3)} m`:'—'],['使用衛星',G?G.n:'—'],['HDOP',G&&G.q?fx(G.hdop,1):'—'],['対地速度',rx.rmc&&G&&G.q?fx(rx.rmc.kt*.514444,2,' m/s'):'—'],['方位解の種類',rx.hdg?rx.hdg.type:'—'],['方位の更新',rx.rate('UNIHEADINGA',n).toFixed(1)+' Hz'],['補正データの古さ',fx(age,1,' 秒')],['ファーム',rx.ver?rx.ver.fw:'VERSIONAで取得']]);
  if(st.open.msg){$('#mlist').innerHTML=Object.keys(rx.msgs).sort().map(k=>`<button data-m="${esc(k)}" aria-pressed="${k===st.sel}"><span class="mono">${esc(k)}</span><span>${rx.rate(k,n).toFixed(1)} Hz</span></button>`).join('')||'<span class="sub">まだ届いていません</span>';
    const m=rx.msgs[st.sel],F=FIELDS[st.sel]||FIELDS[(st.sel||'').slice(2)]||[];kv('#mdet',m?m.f.map((v,i)=>[F[i]||`${i+1}番目`,v===''?'（空）':v]):[['選んだメッセージ','届いていません']])}
  if(st.open.raw&&!rawStop){const q=val('#flt').toUpperCase(),lg=$('#log');lg.innerHTML=rx.raw.filter(r=>!q||r[1].toUpperCase().includes(q)).slice(-120).map(([k,t])=>`<span class="${k}">${esc(t)}</span>`).join('\n')||'<span class="sub">受信を待っています</span>';lg.scrollTop=lg.scrollHeight}
  const on=st.connected&&demo.scn==='rtk'&&!st.play,q=G?G.q:0;
  $('#flow').innerHTML=[['配信局',on?'接続中（見本）':'未接続',on],['このPC',on?'412 B/s（見本）':'受信なし',on],['UM982',age!=null?`${age.toFixed(1)}秒前`:'届いていない',age!=null],['測位',G?QUAL[q]:'—',q===4]].map(([a,b,o])=>`<div class="${o?'on':''}"><b>${a}</b><br>${b}</div>`).join('');
  kv('#ckv',[['補正データの古さ',fx(age,1,' 秒')],['基準局ID',G&&G.stn||'—'],['基準局までの距離',on?'4.2 km（見本）':'—'],['Fixまでの時間',on&&q===4?'6 秒（見本）':'—']]);
  kv('#rtcm',on?[['1006 基準局の位置','10秒ごと'],['1033 受信機の種類','10秒ごと'],['1074 GPS','1 Hz'],['1084 GLONASS','1 Hz'],['1094 Galileo','1 Hz'],['1124 BeiDou','1 Hz']]:[['届いていません','—']]);
  const ago=rx.last?(n-rx.last)/1000:null;foot.innerHTML=[st.play?'再生 '+esc(st.play.name):st.connected?'デモ接続中 '+esc(val('#baud')):'未接続','最終受信 '+(ago==null?'—':ago.toFixed(1)+'秒前'),`受信 ${rx.lines}行`,`エラー ${rx.bad}件`,st.rec?`記録中 ${st.rec.length}行`:st.note||'記録なし',st.play?'表示はログの再生':'表示は偽データ'].map(x=>`<span>${x}</span>`).join('')}

/* ---- 時計 ---- */
const tick=ms=>{clock+=ms;if(!st.connected)return;if(st.play){let k=0;while(st.play.i<st.play.l.length&&k++<400){const nm=feed(st.play.l[st.play.i++]);if(nm&&nm.endsWith('GGA'))break}}else demo.step(ms/1000).forEach(feed)};
layout('all');for(let i=0;i<900;i++)tick(50);send('VERSIONA');
const draw=()=>{[drawLevel,drawSky,drawComp,drawChart,drawDev,drawFix].forEach(f=>f())};
let last=performance.now(),k=0;colors();texts();draw();
setInterval(()=>{const t=performance.now(),d=Math.min(500,t-last);if(d<50||document.hidden){if(document.hidden)last=t;return}last+=d-d%50;if(st.paused)return;for(let i=0;i<Math.floor(d/50);i++)tick(50);if(k++%20===0)colors();draw();if(k%3===0)texts()},100);
document.fonts&&document.fonts.ready.then(draw);
const S=()=>({scn:val('#scn'),layout:st.layout,f:['n-host','n-port','n-mp','c-len','c-oh','c-op','flt'].map(i=>[i,val('#'+i)])});
window.claude?.hot?.snapshot?.(S);window.claude?.hot?.ready?.(d=>{if(!d||!d.scn)return;$('#scn').value=demo.scn=d.scn;layout(d.layout);d.f.forEach(([i,v])=>$('#'+i).value=v);prev()});
}
