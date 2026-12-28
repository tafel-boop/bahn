/* Abfahrtstafel. Alles, was man oft ändert, steht ganz oben. */
(function(){
'use strict';

var VERSION='2026-12-28-4';

/* ---------- Voreinstellungen ---------- */
var VORGABE={
  start:{id:'de:08111:100',name:'Stammheim'},
  fuss:{'de:08111:100':{bahn:5,bus:6}},          /* Minuten von zu Hause, mit Schuhe anziehen */
  ziele:[
    {name:'Zur EH',id:'de:08118:5519',ort:'Ludwigsburg, Karlshöhe',linie:'412',auch:['S4','S5','427'],enden:[{name:'',min:3}]},
    {name:'Zur PH',id:'de:08118:5543',ort:'Ludwigsburg, Pädagogische Hochschule',linie:'412',auch:['S4','S5'],enden:[{name:'',min:0}]},
    {name:'Nach Gaisburg',id:'de:08111:79',ort:'Stuttgart, Gaisburg',linie:'',auch:['U4'],enden:[{name:'Kita',min:6},{name:'Eltern',min:8}]}
  ],
  eile:2,                                        /* so viele Minuten schneller, wenn man sich beeilt */
  zeitan:true,an:480,aus:1260,                   /* 8:00 bis 21:00, in Minuten seit Mitternacht */
  nacht:true,von:22,bis:6
};
/* Welche beiden Fahrten oben groß stehen */
var NORD=/Backnang|Marbach|Bietigheim|Ludwigsburg|Benningen|Freiberg/;
var ORTE={
  'de:08111:100':{titel:'Zuhause',name:'Stammheim',knopf:'Zuhause (Stammheim)',karten:[
    {linie:'U15'},
    {linie:'412',wohin:'Kornwestheim'}]},
  'de:08118:1402':{name:'Kornwestheim Bahnhof',knopf:'Kornwestheim Bahnhof',karten:[
    {titel:'Stuttgart',passt:function(x){return x.art!=='b'&&!NORD.test(x.ziel)}},
    {titel:'Ludwigsburg',passt:function(x){return x.art!=='b'&&NORD.test(x.ziel)}}]}
};
var BW='https://www.efa-bw.de/mobidata-bw/',VVS='https://www3.vvs.de/mngvvs/',SERVER=[BW,VVS];
var TAKT={abfahrten:30000,fahrten:120000,stoerung:300000,uhr:36e5,version:18e5};

/* ---------- Zustand ---------- */
var $=function(i){return document.getElementById(i)};
var S=lade(),abf=null,fahrten={},meldungen=null,meldFehler=false,letzte=0,versatz=0,server=0,limit=40,fehler=false,wachBis=0,bild={},zuletzt={};

function lade(){
  var s=JSON.parse(JSON.stringify(VORGABE)),g=null,alt=null;
  try{g=JSON.parse(localStorage.getItem('tafel.v2'));alt=JSON.parse(localStorage.getItem('abfahrt.v1'))}catch(e){}
  if(g&&g.start&&g.ziele){for(var k in s)if(g[k]!==undefined)s[k]=g[k]}
  else if(alt){['nacht','von','bis'].forEach(function(k){if(alt[k]!==undefined)s[k]=alt[k]})}
  return s;
}
function sichern(){try{localStorage.setItem('tafel.v2',JSON.stringify(S))}catch(e){}}
function fuss(art){var f=S.fuss[S.start.id]||{};return(art==='b'?f.bus:f.bahn)||0}

/* ---------- Zeit: immer deutsche Zeit, egal wie das Tablet eingestellt ist ---------- */
function jetzt(){return Date.now()+versatz}
function berlin(ms){
  var y=new Date(ms).getUTCFullYear();
  function so(m){var d=new Date(Date.UTC(y,m+1,0,1));return +d-d.getUTCDay()*864e5}
  return ms>=so(2)&&ms<so(9)?72e5:36e5;
}
function ort(ms){return new Date(ms+berlin(ms))}
function zz(n){return(n<10?'0':'')+n}
function uhr(ms,sek){var d=ort(ms);return zz(d.getUTCHours())+':'+zz(d.getUTCMinutes())+(sek?':'+zz(d.getUTCSeconds()):'')}
function tagMin(ms){var d=ort(ms);return d.getUTCHours()*60+d.getUTCMinutes()}
function datum(ms){var d=ort(ms);return['So','Mo','Di','Mi','Do','Fr','Sa'][d.getUTCDay()]+' '+d.getUTCDate()+'. '+['Jan','Feb','März','Apr','Mai','Juni','Juli','Aug','Sept','Okt','Nov','Dez'][d.getUTCMonth()]}
function im(m,a,b){return a===b?true:a<b?m>=a&&m<b:m>=a||m<b}

/* ---------- Abruf ---------- */
function eins(b,pfad,dauer){
  return new Promise(function(ok,nein){
    var t=setTimeout(function(){nein(new Error('Zeit abgelaufen'))},dauer||15000);
    fetch(b+pfad).then(function(r){if(!r.ok)throw new Error(r.status);return r.json()}).then(function(d){clearTimeout(t);ok(d)},function(e){clearTimeout(t);nein(e)});
  });
}
function hole(pfad){
  return eins(SERVER[server],pfad).catch(function(){
    var a=1-server;
    return eins(SERVER[a],pfad).then(function(d){server=a;return d});
  });
}
function hatAusfall(o){return !!o.isCancelled||(o.realtimeStatus||[]).some(function(x){return /CANCEL/.test(x)})}
function art(p){var c=p?p.class:-1;
  if(c===1)return's';if(c===2||c===3||c===4)return'u';
  if(c===5||c===6||c===7||c===10||c===11||c===19)return'b';return'z'}
function kurz(z){return z.replace(/\s*\([^)]{5,}\)\s*$/,'')} /* „Ruhbank (Fernsehturm)“ wird „Ruhbank“ */
function nummer(t){return t.number||t.disassembledName||(t.product&&t.product.name)||''}

function holeAbfahrten(){
  zuletzt.abfahrten=Date.now();var id=S.start.id;
  return hole('XML_DM_REQUEST?outputFormat=rapidJSON&mode=direct&type_dm=any&name_dm='+encodeURIComponent(id)+'&useRealtime=1&limit='+limit).then(function(d){
    if(id!==S.start.id)return;
    var roh=d.stopEvents||[];
    if(!roh.length&&!(d.locations||[]).length)throw new Error('leer');
    var l=roh.map(function(e){
      var t=e.transportation||{},soll=Date.parse(e.departureTimePlanned),ist=e.departureTimeEstimated?Date.parse(e.departureTimeEstimated):0,p=e.location&&e.location.properties||{};
      return{nr:nummer(t),art:art(t.product),ziel:kurz((t.destination&&t.destination.name)||''),soll:soll,ist:ist,ab:ist||soll,aus:hatAusfall(e),
        gleis:t.product&&/^(0|1|13|14|15|16)$/.test(t.product.class)?(p.platform||''):''};
    }).filter(function(x){return x.soll&&x.ziel!==S.start.name}).sort(function(a,b){return a.ab-b.ab});
    abf=l;
    if(limit<160&&roh.length>=limit&&karten().some(function(k){return l.filter(k.passt).length<4})){limit*=2;return holeAbfahrten()}
    letzte=jetzt();fehler=false;zeichne();
  }).catch(function(){fehler=true;zeichne()});
}

function holeFahrt(z){
  var id=z.id,von=S.start.id;
  /* Geht es mit dem Bus los, dann die Stadtbahn ausklammern, sonst drängelt sich die U15 vor */
  var ohne=/^\d/.test(z.linie||'')&&von==='de:08111:100'?'&excludedMeans=checkbox&exclMOT_2=on&exclMOT_3=on':'';
  return hole('XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin='+encodeURIComponent(von)+'&type_destination=any&name_destination='+encodeURIComponent(id)+'&useRealtime=1&calcNumberOfTrips=7&genC=0'+ohne).then(function(d){
    if(von!==S.start.id)return;
    fahrten[id]=(d.journeys||[]).map(function(j){
      var L=j.legs||[],ok=L.length>0,linien=[],vor=0;
      function zeit(o,k){return Date.parse(o[k+'TimeEstimated']||o[k+'TimePlanned']||'')}
      L.forEach(function(l){
        var a=zeit(l.origin,'departure'),b=zeit(l.destination,'arrival'),t=l.transportation,p=t&&t.product;
        if(hatAusfall(l)||hatAusfall(l.origin)||hatAusfall(l.destination)||(vor&&a<vor-30000))ok=false;
        vor=b;
        if(p&&p.class<99)linien.push({nr:nummer(t),art:art(p)});
        else if(b-a>=4*60000)linien.push({fuss:Math.round((b-a)/60000)}); /* längere Fußwege zeigen */
      });
      var erste=linien.filter(function(x){return x.nr})[0];
      if(!ok||!erste)return null;
      return{ab:zeit(L[0].origin,'departure'),an:zeit(L[L.length-1].destination,'arrival'),linien:linien,erste:erste};
    }).filter(function(f){return f&&f.ab&&f.an});
    zeichne();
  }).catch(function(){if(!fahrten[id])fahrten[id]=null;zeichne()});
}
function holeFahrten(){zuletzt.fahrten=Date.now();S.ziele.forEach(function(z,i){setTimeout(function(){holeFahrt(z)},i*600)})}

function pruefeUhr(){
  zuletzt.uhr=Date.now();var t0=Date.now();
  hole('XML_SYSTEMINFO_REQUEST?outputFormat=rapidJSON').then(function(d){
    var s=d.serverInfo&&d.serverInfo.serverTime;if(!s)return;
    var w=Date.parse(s+'Z'),echt=w-berlin(w-36e5),diff=echt-(t0+Date.now())/2;
    versatz=Math.abs(diff)>20000?diff:0;zeichne();
  }).catch(function(){});
}

/* ---------- Störungen ----------
   Der VVS schickt alles in einem Topf: Störungen, Baustellen, Fahrplanwechsel.
   rot     = läuft gerade und betrifft den Betrieb jetzt (Störung, Sperrung, Fahrtausfälle)
   hinweis = geplant (Baustelle, nächtliche Ausfälle), gilt gerade oder in den nächsten 12 Stunden */
var ERLEDIGT=/beendet|behoben|aufgehoben|wieder frei|wieder regulär/i;
var WICHTIG=/ausf[aä]ll|fällt|fallen|gesperrt|sperrung|unterbroch|unterbrechung|entf[aä]ll|umleit|umgeleitet|ersatz|nicht bedient|nicht angefahren|baustelle|bauarbeiten|fahrplanänderung|störung|verspätung|eingestellt|verlegt/i;
var EGAL=/treppe|schalterhalle|aufzug|fahrkarte|zusätzliche fahrten|fahrplanwechsel/i;
function klartext(h){return(h||'').replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/ ?\n ?/g,'\n').replace(/\n{3,}/g,'\n\n').trim()}
function holeStoerungen(){
  zuletzt.stoerung=Date.now();
  var d=ort(jetzt()),tag=zz(d.getUTCDate())+'.'+zz(d.getUTCMonth()+1)+'.'+d.getUTCFullYear();
  return eins(VVS,'XML_ADDINFO_REQUEST?outputFormat=rapidJSON&filterPublicationStatus=current&filterDateValid='+tag,30000).then(function(r){
    if(!r.infos)throw new Error('leer');
    var j=jetzt();
    meldungen=(r.infos.current||[]).map(function(i){
      var p=i.properties||{},a=i.affected||{},l=(i.infoLinks||[])[0]||{},titel=klartext(l.subtitle||l.urlText),inhalt=klartext(l.content);
      if(!titel||i.type==='infrastructure'||EGAL.test(titel))return null;
      var zeit=((i.timestamps||{}).validity||[]).map(function(v){return{von:Date.parse(v.from),bis:v.to?Date.parse(v.to):Infinity}}).filter(function(v){return v.bis>j}).sort(function(x,y){return x.von-y.von})[0];
      if(!zeit||zeit.von>j+12*36e5)return null;
      var akut=!!p.homepageAction||p.RealisedInEFAUnplanned!==undefined||i.type==='tripMessage';
      if(!akut&&!WICHTIG.test(titel+' '+inhalt.slice(0,400)))return null;
      var linien=[];
      (a.lines||[]).forEach(function(x){var n=x.number||'';if(n&&!linien.some(function(y){return y.nr===n}))linien.push({nr:n,art:art(x.product)})});
      return{id:i.id,titel:titel,inhalt:inhalt,von:zeit.von,bis:zeit.bis,akut:akut&&!ERLEDIGT.test(titel),vorbei:akut&&ERLEDIGT.test(titel),linien:linien,
        stopps:(a.stops||[]).map(function(x){return x.id})};
    }).filter(Boolean);
    meldFehler=false;zeichne();
  }).catch(function(){meldFehler=true;zeichne()});
}

/* ---------- Rechnen ---------- */
function karten(){
  var o=ORTE[S.start.id];
  if(o)return o.karten.map(function(k){return{schluessel:k.linie||k.titel,linie:k.linie,wohin:k.wohin,titel:k.titel,
    passt:k.passt||function(x){return x.nr===k.linie}}});
  /* fremde Haltestelle: die zwei Linien/Richtungen, die als Nächstes kommen, Bahnen zuerst */
  var gr=[],l=(abf||[]).filter(function(x){return !x.aus&&x.ab>jetzt()-15000});
  l.filter(function(x){return x.art!=='b'}).concat(l.filter(function(x){return x.art==='b'})).forEach(function(x){
    var k=x.nr+'|'+x.ziel;if(gr.length<2&&gr.indexOf(k)<0)gr.push(k)});
  return gr.map(function(k){return{schluessel:k,linie:k.split('|')[0],passt:function(x){return x.nr+'|'+x.ziel===k}}});
}
function besteFahrten(z,j){
  var f=fahrten[z.id];if(!f)return f;
  var gut=f.filter(function(x){return x.ab-fuss(x.erste.art)*60000>j-30000});
  if(z.linie){var g=gut.filter(function(x){return x.erste.nr===z.linie});if(g.length)gut=g}
  return gut.sort(function(a,b){return a.an-b.an||b.ab-a.ab});
}
function meineLinien(j){
  var l={};
  karten().forEach(function(k){if(k.linie)l[k.linie]=1;else(abf||[]).filter(k.passt).slice(0,8).forEach(function(x){l[x.nr]=1})});
  S.ziele.forEach(function(z){(z.auch||[]).forEach(function(n){l[n]=1});(besteFahrten(z,j)||[]).slice(0,2).forEach(function(f){f.linien.forEach(function(x){if(x.nr)l[x.nr]=1})})});
  return l;
}
function warnungen(j){
  var meine=meineLinien(j),rot=[],hinweis=[],halte=[S.start.id].concat(S.ziele.map(function(z){return z.id}));
  /* 1. Einzelne Fahrten von zu Hause, die in den nächsten 60 Minuten ausfallen */
  karten().forEach(function(k){
    var aus=(abf||[]).filter(function(x){return k.passt(x)&&x.aus&&x.soll>j-60000&&x.soll<j+36e5});
    if(aus.length)rot.push({linien:[aus[0]],titel:(aus.length>1?'Fahrten um ':'Fahrt um ')+aus.map(function(x){return uhr(x.soll)}).join(', ')+(aus.length>1?' fallen aus':' fällt aus'),inhalt:'',von:0,bis:0});
  });
  /* 2. Meldungen des VVS für meine Linien und Haltestellen */
  (meldungen||[]).forEach(function(m){
    if(m.bis<j)return;
    var l=m.linien.filter(function(x){return meine[x.nr]});
    if(!l.length&&!m.stopps.some(function(s){return halte.indexOf(s)>=0}))return;
    var x={linien:l,titel:m.titel,inhalt:m.inhalt,von:m.von,bis:m.bis,vorbei:m.vorbei,id:m.id};
    if(m.akut&&m.von<=j)rot.push(x);else hinweis.push(x);
  });
  /* zuerst, was U15 und 412 selbst lahmlegt, dann einzelne Ausfälle, dann der Rest */
  var eigene=karten().map(function(k){return k.linie});
  function rang(x){return !x.id?1:x.linien.some(function(l){return eigene.indexOf(l.nr)>=0})?0:2}
  rot=rot.map(function(x,i){return[rang(x),i,x]}).sort(function(a,b){return a[0]-b[0]||a[1]-b[1]}).map(function(x){return x[2]});
  return{rot:rot,hinweis:hinweis,linien:Object.keys(meine)};
}

/* ---------- Himmel: Farbe nach dem echten Sonnenstand in Stuttgart ---------- */
function sonne(ms){
  var r=Math.PI/180,d=ms/864e5-10957.5,g=(357.529+.98560028*d)*r,q=280.459+.98564736*d,L=(q+1.915*Math.sin(g)+.02*Math.sin(2*g))*r,e=23.439*r;
  var ra=Math.atan2(Math.cos(e)*Math.sin(L),Math.cos(L)),de=Math.asin(Math.sin(e)*Math.sin(L)),H=((18.697374558+24.06570982441908*d)*15+9.16)*r-ra,b=48.85*r;
  return Math.asin(Math.sin(b)*Math.sin(de)+Math.cos(b)*Math.cos(de)*Math.cos(H))/r;
}
/* je Verkehrsmittel eine Farbe: Sonne tief unter dem Horizont, Dämmerung, Sonne hoch */
var FARBEN={
  u:[[-8,[17,50,122]],[2,[18,78,178]],[10,[10,92,198]]],
  b:[[-8,[126,24,22]],[2,[174,32,28]],[10,[200,38,30]]],
  s:[[-8,[14,70,36]],[2,[20,102,50]],[10,[24,122,56]]],
  z:[[-8,[30,34,42]],[2,[44,50,60]],[10,[52,58,70]]]
};
var NACHT={u:'rgb(3,12,34)',b:'rgb(36,7,6)',s:'rgb(3,24,11)',z:'rgb(10,12,16)'};
function himmel(art,h,nacht){
  if(nacht)return NACHT[art];
  var F=FARBEN[art],i=0;
  if(h<=F[0][0])return'rgb('+F[0][1]+')';
  while(i<F.length-1&&h>F[i+1][0])i++;
  if(i===F.length-1)return'rgb('+F[i][1]+')';
  var a=F[i],b=F[i+1],t=(h-a[0])/(b[0]-a[0]);
  return'rgb('+a[1].map(function(v,k){return Math.round(v+(b[1][k]-v)*t)})+')';
}
function kartenArt(k){
  if(k.linie)return/^U/.test(k.linie)?'u':/^S\d/.test(k.linie)?'s':/^[\dNX]/.test(k.linie)?'b':'z';
  var x=(abf||[]).filter(k.passt)[0];return x?x.art:'s';
}

/* ---------- Zeichnen ---------- */
function text(el,t){if(el.textContent!==t)el.textContent=t}
function bau(tag,kl,t){var e=document.createElement(tag);if(kl)e.className=kl;if(t!==undefined)e.textContent=t;return e}
function schild(x){return bau('span','linie '+x.art,x.nr)}
function minuten(ms){return Math.max(0,Math.floor(ms/60000))}
function dauerText(m){return m<60?m+' Min':Math.floor(m/60)+' Std'+(m%60?' '+(m%60)+' Min':'')}
function wennNeu(k,s,f){if(bild[k]!==s){bild[k]=s;f()}}

function zeichne(){
  var j=jetzt(),m=tagMin(j),R=document.documentElement,nacht=S.nacht&&im(m,S.von*60,S.bis*60),h=sonne(j);
  R.classList.toggle('nacht',nacht);R.classList.toggle('abend',!nacht&&h<-4);
  var schlaeft=S.zeitan&&!im(m,S.an,S.aus)&&Date.now()>wachBis;
  $('schlaf').classList.toggle('weg',!schlaeft);

  var o=ORTE[S.start.id];
  wennNeu('kopf',S.start.name,function(){var e=$('halt');e.textContent=o&&o.titel||S.start.name});
  text($('uhr'),uhr(j));

  var K=karten(),fa=K.map(function(k){return himmel(kartenArt(k),h,nacht)}),li=fa[0]||himmel('u',h,nacht),re=fa[1]||li;
  wennNeu('felder',li+re,function(){R.style.setProperty('--links',li);R.style.setProperty('--rechts',re)});
  zeichneKarten(K,j);zeichneZiele(j);

  var w=warnungen(j);
  zeichneWarnung(w);
  var alt=letzte&&j-letzte>150000,st=$('stand');
  if(fehler&&(alt||!letzte)){st.className='aus';bild.stand=null;text(st,letzte?'Offline seit '+uhr(letzte)+', Zeiten ohne Live-Daten':'Keine Verbindung. Ist das WLAN an? Neuer Versuch alle 30 Sekunden.')}
  else if(letzte){
    var hin=w.hinweis[0],s=(meldFehler&&!meldungen)?'Störungsmeldungen gerade nicht abrufbar.':hin?'':(meldungen&&!w.rot.length)?'Keine Störung gemeldet.':'';
    wennNeu('stand',[s,hin&&hin.titel,hin&&hin.von>j,w.hinweis.length,uhr(letzte)].join('|'),function(){
      st.className='';st.textContent='';
      if(hin){
        st.appendChild(bau('b','',(hin.vorbei?'':'Hinweis ')+hin.linien.map(function(x){return x.nr}).join(', ')+': '));
        st.appendChild(document.createTextNode((hin.von>j?'ab '+uhr(hin.von)+' Uhr, ':'')+hin.titel+(w.hinweis.length>1?' (+ '+(w.hinweis.length-1)+')':'')+'. '));
      }else st.appendChild(document.createTextNode(s+' '));
      st.appendChild(document.createTextNode('Stand '+uhr(letzte)));
    });
  }
}

/* Ampel: grün = noch Zeit, gelb = jetzt los (oder beeilen), rot = lohnt sich nicht mehr */
function ampel(x,j){
  var f=fuss(x.art);if(!f)return null;
  var luft=x.ab-f*60000-j;
  if(luft>=36e5)return{farbe:'gruen',text:'Los um '+uhr(j+luft)};
  if(luft>=2*60000)return{farbe:'gruen',text:'Noch Zeit, los in '+minuten(luft)+' Min'};
  if(luft>=-20000)return{farbe:'gelb',text:'Jetzt los, passt genau'};
  if(luft>=-S.eile*60000)return{farbe:'gelb',text:'Nur wenn du schnell bist'};
  return{farbe:'rot',text:'Lohnt sich nicht mehr'};
}
function zeichneKarten(K,j){
  var box=$('paar');
  wennNeu('karten',K.map(function(k){return k.schluessel}).join('~')+S.start.id,function(){
    box.textContent='';
    K.forEach(function(k,i){
      var c=bau('button','karte '+kartenArt(k)),w=bau('div','wohin'),mi=bau('div','mitte1'),z=bau('div','zahl');
      z.appendChild(bau('b'));z.appendChild(bau('span'));mi.appendChild(z);mi.appendChild(bau('div','info'));
      c.appendChild(w);c.appendChild(mi);c.appendChild(bau('span','ampel weg'));box.appendChild(c);
      c.onclick=function(){zeigeAbfahrten(i)};
      ['w','z','a','i'].forEach(function(t){bild[t+i]=null});
    });
  });
  K.forEach(function(k,i){
    var c=box.children[i],offen=(abf||[]).filter(function(x){return k.passt(x)&&x.ab>j-15000}),faehrt=offen.filter(function(x){return !x.aus}),
        n=faehrt[0],d=faehrt[1],weg=offen.filter(function(x){return x.aus&&n&&x.soll<=n.soll})[0],a=n?ampel(n,j):null;
    var zahl='...',einheit='',wort=true,eins='',zwei='';
    var kopf=n||offen[0]||(k.linie?{nr:k.linie,art:kartenArt(k),ziel:''}:null);
    wennNeu('w'+i,kopf?kopf.nr+(k.titel||k.wohin||kopf.ziel):'-',function(){
      var w=c.querySelector('.wohin');w.textContent='';if(kopf)w.appendChild(schild(kopf));w.appendChild(bau('em','',k.titel?'Richtung '+k.titel:k.wohin||(kopf&&kopf.ziel)||''))});
    if(n){
      var m=minuten(n.ab-j),spaet=n.ist?Math.round((n.ist-n.soll)/60000):0;
      if(m>=60)zahl=uhr(n.ab);else if(n.ab-j<45000)zahl='Jetzt';else{zahl=String(Math.max(1,m));einheit='Min';wort=false}
      eins=m>=60?'in '+dauerText(m):uhr(n.ab)+(spaet>0?', '+spaet+' Min später':'');
      if(n.gleis)eins+=', Gleis '+n.gleis;
      if(weg)eins=uhr(weg.soll)+' fällt aus';
      if(d){zwei='danach '+uhr(d.ab);if(a&&a.farbe==='rot'){var l=d.ab-fuss(d.art)*60000-j;eins='Nächste um '+uhr(d.ab);zwei=l<60000?'dafür jetzt los':'los in '+dauerText(minuten(l))}}
    }else if(abf){zahl='–';zwei='Gerade keine Abfahrt'}
    else if(fehler){zahl='–';zwei='Keine Verbindung'}
    wennNeu('z'+i,zahl+einheit,function(){
      var z=c.querySelector('.zahl'),b=z.children[0];b.textContent=zahl;z.children[1].textContent=einheit;z.className='zahl'+(wort?' wort':'');
      b.classList.remove('neu');void b.offsetWidth;b.classList.add('neu')});
    wennNeu('i'+i,eins+'|'+zwei,function(){var f=c.querySelector('.info');f.textContent='';if(eins)f.appendChild(bau('strong','',eins));f.appendChild(bau('span','',zwei))});
    wennNeu('a'+i,a?a.farbe+a.text:'',function(){var e=c.querySelector('.ampel');e.className='ampel '+(a?a.farbe:'weg');e.textContent=a?a.text:''});
  });
}

function ankunft(z,an){
  var e=z.enden&&z.enden.length?z.enden:[{name:'',min:0}];
  return e.map(function(x){return(x.name||(e.length>1?'':'Da'))+' '+uhr(an+x.min*60000)}).join(', ');
}
function zeichneZiele(j){
  var alle=S.ziele.map(function(z){
    var o={name:z.name},f=besteFahrten(z,j);
    if(f===undefined){o.leer='Suche Verbindung';return o}
    if(f===null){o.leer='Keine Verbindung';return o}
    if(!f.length){o.leer='Suche neue Verbindung';return o}
    var a=f[0],w=fuss(a.erste.art),geh=a.ab-w*60000;
    o.min=Math.round((a.an-geh)/60000)+((z.enden&&z.enden[0]||{}).min||0);
    o.los=geh-j<60000?'Jetzt los':(w?'Los ':'Ab ')+uhr(geh);
    o.da=ankunft(z,a.an);
    return o;
  });
  wennNeu('ziele',JSON.stringify(alle),function(){
    var box=$('ziele');box.textContent='';box.className='ziele schieb n'+alle.length;
    alle.forEach(function(o,i){
      var d=bau('button','fahrt'),z=bau('div','dauer'),t=bau('div');
      d.appendChild(bau('h2','',o.name));
      if(o.leer)t.appendChild(bau('p','leise',o.leer));
      else{
        z.appendChild(bau('b','',String(o.min)));z.appendChild(bau('span','','Min'));
        t.appendChild(bau('p')).appendChild(bau('strong','',o.los));t.appendChild(bau('p','leise',o.da));
      }
      d.appendChild(z);d.appendChild(t);box.appendChild(d);
      d.onclick=function(){zeigeVerbindungen(i)};
    });
  });
}

/* ---------- Antippen zeigt Einzelheiten ---------- */
function oeffne(titel){text($('blatttitel'),titel);var l=$('meldliste');l.textContent='';$('meldungen').classList.remove('weg');$('meldungen').scrollTop=0;return l}
function zeigeAbfahrten(i){
  var k=karten()[i],j=jetzt();if(!k)return;
  var l=oeffne('Nächste Abfahrten'),x=(abf||[]).filter(function(x){return k.passt(x)&&x.ab>j-15000}).slice(0,8);
  x.forEach(function(x){
    var e=bau('div','eintrag'),a=x.aus?null:ampel(x,j),v=x.ist?Math.round((x.ist-x.soll)/60000):0;
    e.appendChild(bau('b','',uhr(x.ab)));
    var r=bau('span','rest');r.appendChild(schild(x));r.appendChild(document.createTextNode(' '+x.ziel+(v>0?', '+v+' Min später':'')));e.appendChild(r);
    if(x.aus)e.appendChild(bau('span','ampel rot','fällt aus'));else if(a)e.appendChild(bau('span','ampel '+a.farbe,a.text));
    l.appendChild(e);
  });
  if(!x.length)l.appendChild(bau('p','','Gerade keine Abfahrt gefunden.'));
}
function zeigeVerbindungen(i){
  var z=S.ziele[i],j=jetzt(),l=oeffne(z.name),f=(besteFahrten(z,j)||[]).slice(0,5);
  f.forEach(function(v){
    var e=bau('div','eintrag'),w=fuss(v.erste.art),k=bau('span','rest kette');
    e.appendChild(bau('b','',(w?'Los ':'Ab ')+uhr(v.ab-w*60000)));
    v.linien.forEach(function(x,n){if(n)k.appendChild(bau('i','','›'));k.appendChild(x.fuss?bau('span','',x.fuss+' Min zu Fuß'):schild(x))});
    e.appendChild(k);e.appendChild(bau('span','',ankunft(z,v.an)));l.appendChild(e);
  });
  if(!f.length)l.appendChild(bau('p','','Gerade keine Verbindung gefunden.'));
}

function zeichneWarnung(w){
  wennNeu('warnung',(w.rot[0]?w.rot[0].titel:'')+w.rot.length,function(){
    var b=$('warnung');b.textContent='';b.classList.toggle('weg',!w.rot.length);document.documentElement.classList.toggle('warnt',!!w.rot.length);
    w.rot.slice(0,1).forEach(function(x,i){
      var z=bau('span','zeile');z.innerHTML='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M12 2.2c.7 0 1.3.4 1.7 1l8.9 15.6c.8 1.4-.1 3-1.7 3H3.1c-1.6 0-2.5-1.6-1.7-3L10.300 3.200c.4-.6 1-1 1.7-1zM10.800 8.500v6h2.400v-6zM10.800 16.500v2.400h2.400v-2.400z"/></svg>';x.linien.slice(0,3).forEach(function(l){z.appendChild(schild(l))});z.appendChild(bau('b','',x.titel));
      if(!i)z.appendChild(bau('i','',w.rot.length>1?'+ '+(w.rot.length-1)+' weitere':'Mehr'));
      b.appendChild(z);
    });
  });
}
function zeigeMeldungen(){
  var j=jetzt(),w=warnungen(j),l=oeffne('Meldungen');
  function zp(ms){return datum(ms)+', '+uhr(ms)+' Uhr'}
  w.rot.concat(w.hinweis).forEach(function(x){
    var d=bau('div','meldung');x.linien.forEach(function(n){d.appendChild(schild(n))});
    d.appendChild(bau('h3','',x.titel));
    if(x.bis)d.appendChild(bau('p','hilfe',(x.von>j?'Ab '+zp(x.von):'Gilt gerade')+(x.bis<j+400*864e5?', bis '+zp(x.bis):'')));
    if(x.inhalt)d.appendChild(bau('p','',x.inhalt));
    l.appendChild(d);
  });
  if(!l.children.length)l.appendChild(bau('p','',(meldungen?'':'Die Störungsmeldungen sind gerade nicht abrufbar. ')||'Für deine Linien ist gerade nichts gemeldet.'));
  l.appendChild(bau('p','hilfe','Beobachtet werden: '+w.linien.join(', ')+'. Quelle: VVS, Angaben ohne Gewähr.'));l.lastChild.style.marginTop='20px';
}

/* ---------- Einstellungen ---------- */
function stufe(el,wert,anzeige,setze){
  if(typeof el==='string')el=$(el);el.textContent='';
  function k(t,lbl,d){var b=bau('button','taste',t);b.setAttribute('aria-label',lbl);b.onclick=function(){setze(d)};return b}
  el.appendChild(k('−','weniger',-1));el.appendChild(bau('b','',anzeige(wert)));el.appendChild(k('+','mehr',1));
}
function min1(v){return v?v+' Min':'0 Min'}
function hm(v){return zz(Math.floor(v/60)%24)+':'+zz(v%60)}
function einst(){
  var o=ORTE[S.start.id];text($('startname'),o&&o.knopf||S.start.name);
  $('zeitan').checked=S.zeitan;$('zeitbox').classList.toggle('weg',!S.zeitan);
  ['an','aus'].forEach(function(k){stufe('stufe'+k,S[k],hm,function(d){S[k]=(S[k]+d*15+1440)%1440;neu()})});
  var s=$('schnell');s.textContent='';
  Object.keys(ORTE).forEach(function(id){var b=bau('button','taste'+(id===S.start.id?' voll':''),ORTE[id].knopf);b.onclick=function(){start({id:id,name:ORTE[id].name})};s.appendChild(b)});
  ['bahn','bus'].forEach(function(k){var f=S.fuss[S.start.id]||{};stufe('stufe'+k,f[k]||0,min1,function(d){
    var x=S.fuss[S.start.id]||(S.fuss[S.start.id]={bahn:0,bus:0});x[k]=Math.min(45,Math.max(0,(x[k]||0)+d));neu()})});
  stufe('stufeeile',S.eile,min1,function(d){S.eile=Math.min(5,Math.max(0,S.eile+d));neu()});
  $('nacht').checked=S.nacht;$('von').value=S.von;$('bis').value=S.bis;$('nachtzeit').classList.toggle('weg',!S.nacht);
  var l=$('zielliste');l.textContent='';
  S.ziele.forEach(function(z,i){
    var d=bau('div','zielzeile'),r=bau('div','kopfz'),n=bau('input');n.type='text';n.value=z.name;n.maxLength=24;n.setAttribute('aria-label','Name für '+z.ort);
    n.oninput=function(){z.name=n.value;sichern();zeichne()};
    var w=bau('button','taste','Entfernen');w.onclick=function(){S.ziele.splice(i,1);neu()};
    r.appendChild(n);r.appendChild(w);d.appendChild(r);d.appendChild(bau('small','','Haltestelle: '+z.ort));
    var r2=bau('div','reihe'),li=bau('input');li.type='text';li.value=z.linie||'';li.maxLength=8;li.placeholder='egal';li.style.width='110px';li.setAttribute('aria-label','Los mit Linie');
    li.onchange=function(){z.linie=li.value.trim().toUpperCase();sichern();holeFahrt(z)};
    r2.appendChild(bau('span','','Los mit'));r2.appendChild(li);d.appendChild(r2);
    (z.enden=z.enden&&z.enden.length?z.enden:[{name:'',min:0}]).forEach(function(e){
      var r3=bau('div','reihe'),st=bau('div','stufe');r3.appendChild(bau('span','','Fußweg am Ziel'+(e.name?': '+e.name:'')));r3.appendChild(st);
      stufe(st,e.min,min1,function(x){e.min=Math.min(60,Math.max(0,e.min+x));neu()});d.appendChild(r3);
    });
    l.appendChild(d);
  });
  $('neuesziel').classList.toggle('weg',S.ziele.length>=4);
}
function neu(){sichern();einst();zeichne()}
function start(x){
  S.start={id:x.id,name:x.name};sichern();abf=null;fahrten={};letzte=0;limit=40;bild={};
  $('suchstart').value='';$('trefferstart').textContent='';einst();zeichne();holeAbfahrten();holeFahrten();
}
function suche(feld,liste,wahl){
  var t=0,lauf=0;
  $(feld).oninput=function(){
    var q=this.value.trim(),nr=++lauf,box=$(liste);clearTimeout(t);
    if(q.length<3){box.textContent='';return}
    t=setTimeout(function(){
      hole('XML_STOPFINDER_REQUEST?outputFormat=rapidJSON&type_sf=any&anyObjFilter_sf=2&name_sf='+encodeURIComponent(q)).then(function(d){
        if(nr!==lauf)return;box.textContent='';
        var l=(d.locations||[]).filter(function(x){return x.type==='stop'}).sort(function(a,b){return(b.matchQuality||0)-(a.matchQuality||0)}).slice(0,6);
        if(!l.length)box.appendChild(bau('p','hilfe','Keine Haltestelle gefunden.'));
        l.forEach(function(x){var b=bau('button','',x.name);b.onclick=function(){box.textContent='';$(feld).value='';wahl(x)};box.appendChild(b)});
      }).catch(function(){if(nr===lauf)box.textContent='Suche gerade nicht möglich. Ist das WLAN an?'});
    },350);
  };
}
suche('suchstart','trefferstart',function(x){start({id:x.id,name:x.disassembledName||x.name})});
suche('suchziel','trefferziel',function(x){var z={name:('Nach '+(x.disassembledName||x.name)).slice(0,24),id:x.id,ort:x.name,linie:'',enden:[{name:'',min:0}]};S.ziele.push(z);neu();holeFahrt(z)});
for(var i=0;i<24;i++)['von','bis'].forEach(function(k){var o=bau('option','',zz(i)+':00');o.value=i;$(k).appendChild(o)});
$('zeitan').onchange=function(){S.zeitan=this.checked;neu()};
$('nacht').onchange=function(){S.nacht=this.checked;neu()};
$('von').onchange=$('bis').onchange=function(){S[this.id]=+this.value;sichern();zeichne()};
$('auf').onclick=function(){einst();$('blatt').classList.remove('weg');$('blatt').scrollTop=0;wachText()};
$('zu').onclick=function(){$('blatt').classList.add('weg')};
$('warnung').onclick=$('stand').onclick=zeigeMeldungen;
$('zu2').onclick=function(){$('meldungen').classList.add('weg')};
$('schlaf').onclick=function(){wachBis=Date.now()+120000;alles()};
$('vollbild').onclick=function(){
  var e=document.documentElement,an=document.fullscreenElement||document.webkitFullscreenElement;
  try{var r=an?(document.exitFullscreen||document.webkitExitFullscreen).call(document):(e.requestFullscreen||e.webkitRequestFullscreen).call(e);if(r&&r.catch)r.catch(function(){})}catch(x){}
};
function vb(){text($('vollbild'),document.fullscreenElement||document.webkitFullscreenElement?'Vollbild ausschalten':'Vollbild einschalten')}
document.addEventListener('fullscreenchange',vb);document.addEventListener('webkitfullscreenchange',vb);

/* ---------- Bildschirm anlassen ---------- */
var sperre=null;
function wach(){
  if(sperre||document.hidden||!navigator.wakeLock)return;
  navigator.wakeLock.request('screen').then(function(s){sperre=s;s.addEventListener('release',function(){sperre=null;wachText()});wachText()}).catch(function(){wachText()});
}
function wachText(){text($('wach'),sperre?'Der Bildschirm bleibt an, solange diese Seite offen ist.':'Diese Seite kann den Bildschirm hier nicht selbst anlassen. Stelle das in den Android-Einstellungen oder in der Kiosk-App ein.')}
document.addEventListener('click',wach);

/* ---------- Takt ---------- */
function pruefeVersion(){ /* neue Fassung der Webseite von selbst laden */
  zuletzt.version=Date.now();
  if(!/^http/.test(location.protocol))return;
  fetch('index.html?t='+Date.now(),{cache:'no-store'}).then(function(r){return r.ok?r.text():''}).then(function(t){
    var m=t.match(/VERSION='([^']+)'/);
    if(m&&m[1]!==VERSION&&$('blatt').classList.contains('weg')&&$('meldungen').classList.contains('weg'))location.reload();
  }).catch(function(){});
}
function alles(){holeAbfahrten();holeFahrten();holeStoerungen();wach()}
document.addEventListener('visibilitychange',function(){if(!document.hidden)alles()});
window.addEventListener('online',alles);
window.addEventListener('resize',zeichne);
zuletzt.version=Date.now();
var schlief=false;
setInterval(function(){
  if(document.hidden)return;
  zeichne();var t=Date.now(),zu=!$('schlaf').classList.contains('weg');
  if(t-zuletzt.version>TAKT.version)pruefeVersion();
  if(t-zuletzt.uhr>TAKT.uhr)pruefeUhr();
  if(zu){schlief=true;return} /* schwarz: keine Fahrplandaten laden */
  if(schlief){schlief=false;alles();return}
  if(t-zuletzt.abfahrten>TAKT.abfahrten)holeAbfahrten();
  if(t-zuletzt.fahrten>TAKT.fahrten)holeFahrten();
  if(t-zuletzt.stoerung>TAKT.stoerung)holeStoerungen();
  /* winzige Verschiebung gegen Einbrennen */
  var s=Math.floor(t/180000)%4,v='translate('+(s%2?2:0)+'px,'+(s>1?2:0)+'px)';
  if(bild.v!==v){bild.v=v;Array.prototype.forEach.call(document.querySelectorAll('.schieb'),function(e){e.style.transform=v})}
},1000);
zeichne();pruefeUhr();alles();
})();
