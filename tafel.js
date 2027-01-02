/* Abfahrtstafel. Alles, was man oft ändert, steht ganz oben. */
(function(){
'use strict';

var VERSION='2027-01-02-1';

/* ---------- Voreinstellungen ---------- */
var VORGABE={
  start:{id:'de:08111:100',name:'Stammheim'},
  fuss:{'de:08111:100':{bahn:5,bus:6}},          /* Minuten bis zur Haltestelle */
  ziele:[
    {name:'Zur EH',id:'de:08118:5519',ort:'Ludwigsburg, Karlshöhe',linie:'412',auch:['S4','S5','427'],enden:[{name:'',min:3}]},
    {name:'Zur PH',id:'de:08118:5543',ort:'Ludwigsburg, Pädagogische Hochschule',linie:'412',auch:['S4','S5'],enden:[{name:'',min:0}]},
    {name:'Nach Gaisburg',id:'de:08111:79',ort:'Stuttgart, Gaisburg',linie:'',auch:['U4'],enden:[{name:'Ziel 1',min:6},{name:'Ziel 2',min:8}]}
  ],
  namen:{},                                      /* eigene Namen für Haltestellen, stehen nur auf dem jeweiligen Gerät */
  eile:2,                                        /* so viele Minuten schneller, wenn man sich beeilt */
  zeitan:true,an:480,aus:1260,                   /* 8:00 bis 21:00, in Minuten seit Mitternacht */
  nacht:true,von:22,bis:6
};
/* Welche beiden Fahrten oben groß stehen */
var NORD=/Backnang|Marbach|Bietigheim|Ludwigsburg|Benningen|Freiberg/;
var ORTE={
  'de:08111:100':{name:'Stammheim',karten:[
    {linie:'U15'},
    {linie:'412',wohin:'Kornwestheim'}]},
  'de:08118:1402':{name:'Kornwestheim Bahnhof',karten:[
    {titel:'Stuttgart',passt:function(x){return x.art!=='b'&&!NORD.test(x.ziel)}},
    {titel:'Ludwigsburg',passt:function(x){return x.art!=='b'&&NORD.test(x.ziel)}}]}
};
var BW='https://www.efa-bw.de/mobidata-bw/',VVS='https://www3.vvs.de/mngvvs/',SERVER=[BW,VVS];
/* Über diese Linien führt der Weg normalerweise; Störungen dort stehen direkt beim Ziel */
var WEG={'de:08118:5519':['412','S4','S5','427'],'de:08118:5543':['412','S4','S5'],'de:08111:79':['U15','U4']};
var TAKT={abfahrten:30000,fahrten:60000,stoerung:120000,uhr:36e5,version:6e5};

/* ---------- Zustand ---------- */
var $=function(i){return document.getElementById(i)};
var ersatz={},wecker=[],klingel=[],hinweis={},letzteAkut='',gewechselt=0,S=lade(),abf=null,fahrten={},ausfaelle={},meldungen=null,bekannt={},meldFehler=false,letzte=0,versatz=0,server=0,limit=40,fehler=false,wachBis=0,bild={},zuletzt={};

function lade(){
  var s=JSON.parse(JSON.stringify(VORGABE)),g=null,alt=null;
  try{g=JSON.parse(localStorage.getItem('tafel.v2'));alt=JSON.parse(localStorage.getItem('abfahrt.v1'))}catch(e){}
  if(g&&g.start&&g.ziele){for(var k in s)if(g[k]!==undefined)s[k]=g[k]}
  else if(alt){['nacht','von','bis'].forEach(function(k){if(alt[k]!==undefined)s[k]=alt[k]})}
  return s;
}
function sichern(){try{localStorage.setItem('tafel.v2',JSON.stringify(S))}catch(e){}}
/* Selbst vergebener Name, sonst leer. Wird nie verschickt, nur hier im Browser gespeichert. */
function eigen(id){return(S.namen&&S.namen[id]||'').trim()}
function mitName(id,name){var e=eigen(id);return e&&e!==name?e+' ('+name+')':name}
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
  if(server&&Date.now()-gewechselt>3e5)server=0; /* nach 5 Minuten wieder den ersten Server versuchen, damit alle Geräte dasselbe zeigen */
  var s=server;
  /* Antwortet der eine Server nicht in 5 Sekunden (kommt bei großen Störungen vor), wird der andere dazu gefragt; die erste gute Antwort zählt */
  return new Promise(function(ok,nein){
    var fertig=false,offen=1,beide=false;
    function gut(n){return function(d){
      if(fertig)return;fertig=true;
      if(n!==s){server=n;gewechselt=Date.now()}
      ok(d);
    }}
    function schlecht(e){offen--;if(fertig)return;if(!beide)zweiter();else if(!offen)nein(e)}
    function zweiter(){if(beide||fertig)return;beide=true;offen++;eins(SERVER[1-s],pfad).then(gut(1-s),schlecht)}
    eins(SERVER[s],pfad).then(gut(s),schlecht);
    setTimeout(zweiter,5000);
  });
}
function hatAusfall(o){return !!o.isCancelled||(o.realtimeStatus||[]).some(function(x){return /CANCEL/.test(x)})}
function art(p){var c=p?p.class:-1;
  if(c===1)return's';if(c===2||c===3||c===4)return'u';
  if(c===5||c===6||c===7||c===10||c===11||c===19)return'b';return'z'}
function kurz(z){return z.replace(/\s*\([^)]{5,}\)\s*$/,'')} /* „Ruhbank (Fernsehturm)“ wird „Ruhbank“ */
/* Der VVS nennt Bahnen, die unterwegs die Linie wechseln, nur „U“; der richtige Name (U15) steht dann in disassembledName */
function nummer(t){
  var n=t.number||'',d=t.disassembledName||'';
  return !/\d/.test(n)&&/\d/.test(d)?d:n||d||(t.product&&t.product.name)||'';
}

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

function halteName(n){return String(n||'').replace(/^(?:Stuttgart|Ludwigsburg|Kornwestheim), /,'').replace(/^Stuttgart Hauptbahnhof.*/,'Hauptbahnhof').replace(/\s*\((?:tief|oben|Arnulf[^)]*)\)/,'').replace(/ Bf$/,' Bahnhof')}
function haltId(x){return String(x||'').split(':').slice(0,3).join(':')}
function emsId(x){var m=/ems-\d+/.exec(x||'');return m?m[0]:String(x||'')}
function leseFahrt(j){
  var L=j.legs||[],ok=L.length>0,linien=[],teile=[],vor=0;
  function zeit(o,k,soll){return Date.parse((soll?'':o[k+'TimeEstimated'])||o[k+'TimePlanned']||'')}
  L.forEach(function(l){
    var a=zeit(l.origin,'departure'),b=zeit(l.destination,'arrival'),t=l.transportation,p=t&&t.product,aus=hatAusfall(l)||hatAusfall(l.origin)||hatAusfall(l.destination);
    if(aus||(vor&&a<vor-30000))ok=false;
    vor=b;
    if(p&&p.class<99){
      var x={nr:nummer(t),art:art(p)},g=(l.hints||[]).filter(function(h){return h.type==='RTIncidentCall'&&h.content})[0];linien.push(x);
      var halte={};[l.origin,l.destination].concat(l.stopSequence||[]).forEach(function(h){halte[haltId(h.parent&&h.parent.type==='stop'?h.parent.id:h.id)]=1});
      teile.push({linie:x,ab:a,an:b,bis:halteName(l.destination.name),soll:zeit(l.origin,'departure',1),spaet:Math.round(Math.max(a-zeit(l.origin,'departure',1),b-zeit(l.destination,'arrival',1))/60000),aus:aus,
        grund:g?klartext(g.content):'',ids:(l.infos||[]).map(function(i){return emsId(i.id)}),halte:halte});
      (l.infos||[]).forEach(function(i){merkeInfo(i,x)});
    }else if(b-a>=4*60000)linien.push({fuss:Math.round((b-a)/60000)}); /* längere Fußwege zeigen */
  });
  var erste=linien.filter(function(x){return x.nr})[0];
  if(!erste)return null;
  return{ok:ok,ab:zeit(L[0].origin,'departure'),an:zeit(L[L.length-1].destination,'arrival'),linien:linien,erste:erste,teile:teile};
}
function frage(von,nach,ohne){
  return hole('XML_TRIP_REQUEST2?outputFormat=rapidJSON&type_origin=any&name_origin='+encodeURIComponent(von)+'&type_destination=any&name_destination='+encodeURIComponent(nach)+'&useRealtime=1&calcNumberOfTrips=7&genC=0'+(ohne||'')).then(function(d){return(d.journeys||[]).map(leseFahrt).filter(function(f){return f&&f.ab&&f.an})});
}
function gestoert(nr,j){return(meldungen||[]).some(function(m){return m.akut&&m.von<=j&&m.bis>j&&m.linien.some(function(l){return l.nr===nr})})}
function holeFahrt(z){
  var id=z.id,von=S.start.id;
  /* Geht es mit dem Bus los, dann die Stadtbahn ausklammern, sonst drängelt sich die U15 vor */
  var ohne=/^\d/.test(z.linie||'')&&von==='de:08111:100'?'&excludedMeans=checkbox&exclMOT_2=on&exclMOT_3=on':'';
  return frage(von,id,ohne).then(function(l){
    var j=jetzt();
    /* Ist die Stammlinie gestört oder kommt lange nicht, dann auch alle anderen Wege holen */
    if(ohne&&(gestoert(z.linie,j)||!l.some(function(f){return f.ok&&f.erste.nr===z.linie&&f.ab<j+75*60000})))
      return frage(von,id).then(function(m){return l.concat(m)},function(){return l});
    return l;
  }).then(function(l){
    if(von!==S.start.id)return;
    fahrten[id]=l.filter(function(f){return f.ok});
    ausfaelle[id]=l.filter(function(f){return !f.ok&&f.teile.some(function(t){return t.aus||t.spaet>=5})});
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
var ERLEDIGT=/beendet|behoben|aufgehoben|freigegeben|wieder (?:frei|regulär|befahrbar|normal|planmäßig|nach (?:fahr)?plan|offen|in betrieb)/i;
var WICHTIG=/ausf[aä]ll|fällt|fallen|gesperrt|sperrung|unterbroch|unterbrechung|entf[aä]ll|umleit|umgeleitet|ersatz|nicht bedient|nicht angefahren|baustelle|bauarbeiten|fahrplanänderung|störung|verspätung|eingestellt|verlegt/i;
var EGAL=/treppe|schalterhalle|aufzug|fahrkarte|zusätzliche fahrten|fahrplanwechsel/i;
function klartext(h){return(h||'').replace(/<br[^>]*>|<\/(?:p|div|li)>/gi,'\n').replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/\r/g,'').replace(/[ \t]+/g,' ').replace(/ ?\n ?/g,'\n').replace(/\n{3,}/g,'\n\n').trim()}
function holeStoerungen(){
  zuletzt.stoerung=Date.now();
  var d=ort(jetzt()),tag=zz(d.getUTCDate())+'.'+zz(d.getUTCMonth()+1)+'.'+d.getUTCFullYear();
  return eins(VVS,'XML_ADDINFO_REQUEST?outputFormat=rapidJSON&filterPublicationStatus=current&filterDateValid='+tag,30000).then(function(r){
    if(!r.infos)throw new Error('leer');
    var j=jetzt();
    (r.infos.current||[]).forEach(function(i){bekannt[emsId(i.id)]=1});
    meldungen=(r.infos.current||[]).map(function(i){
      var p=i.properties||{},a=i.affected||{},l=(i.infoLinks||[])[0]||{},titel=klartext(l.subtitle||l.urlText),inhalt=klartext(l.content);
      if(!titel||i.type==='infrastructure'||EGAL.test(titel))return null;
      var zeit=((i.timestamps||{}).validity||[]).map(function(v){return{von:Date.parse(v.from),bis:v.to?Date.parse(v.to):Infinity}}).filter(function(v){return v.bis>j}).sort(function(x,y){return x.von-y.von})[0];
      if(!zeit||zeit.von>j+12*36e5)return null;
      var akut=!!p.homepageAction||p.RealisedInEFAUnplanned!==undefined||i.type==='tripMessage';
      if(!akut&&!WICHTIG.test(titel+' '+inhalt.slice(0,400)))return null;
      var linien=[];
      (a.lines||[]).forEach(function(x){var n=x.number||'';if(n&&!linien.some(function(y){return y.nr===n}))linien.push({nr:n,art:art(x.product)})});
      return{id:emsId(i.id),seit:Date.parse((i.timestamps||{}).creation||'')||0,titel:titel,inhalt:inhalt,von:zeit.von,bis:zeit.bis,akut:akut&&!ERLEDIGT.test(titel),vorbei:akut&&ERLEDIGT.test(titel),linien:linien,
        stopps:(a.stops||[]).map(function(x){return haltId(x.id)})};
    }).filter(Boolean);
    meldFehler=false;zeichne();
    /* neue oder beendete Störung: Fahrzeiten sofort neu rechnen lassen */
    var akut=meldungen.filter(function(m){return m.akut}).map(function(m){return m.id}).join();
    if(akut!==letzteAkut){letzteAkut=akut;holeFahrten()}
  }).catch(function(){meldFehler=true;zeichne()});
}

/* Hängt an einer Fahrt eine Meldung, die noch nicht in der Liste steht, wird die Liste sofort neu geholt */
function merkeInfo(i){
  var id=emsId(i.id),t=klartext(((i.infoLinks||[])[0]||{}).subtitle);
  if(bekannt[id]||i.type==='infrastructure'||EGAL.test(t)||!meldungen)return;
  bekannt[id]=1;
  setTimeout(function(){if(Date.now()-zuletzt.stoerung>20000)holeStoerungen().then(holeFahrten)},500);
}
/* Kurzfassung einer Meldung: Grund und Folge */
var GRUND=[[/person(?:en)?\b[^.]{0,40}gleis/i,'Person im Gleis'],[/notarzt|ärztlich|medizinisch/i,'Notarzteinsatz'],[/feuerwehr|\bbrand\b|\bfeuer\b/i,'Feuerwehreinsatz'],
  [/bombe|entschärfung/i,'Bombenentschärfung'],[/unfall|unfälle|kollision|zusammensto/i,'Unfall'],[/polizei/i,'Polizeieinsatz'],[/fahrleitung|oberleitung/i,'Oberleitung defekt'],
  [/weichenst|\bweiche\b|defekten? weiche/i,'Weichenstörung'],[/stellwerk/i,'Stellwerk gestört'],[/signal/i,'Signalstörung'],[/gleisschaden|gleisstörung|schienenbruch|schaden am gleis/i,'Gleisschaden'],
  [/stromausfall|stromversorgung|energieversorgung/i,'Stromausfall'],[/fahrzeug(?:störung|defekt|schaden)|(?:defekt|liegen ?geblieben|gestört|technisch)[^.]{0,40}(?:zug|bahn\b|bus\b|fahrzeug|tür)/i,'Fahrzeug defekt'],
  [/streik/i,'Streik'],[/personal(?:ausf|mang|eng)|krankheitsbedingt|krankenstand/i,'Personalmangel'],[/unwetter|sturm|schnee|glätte|glatteis|eisregen|witterung|hochwasser/i,'Wetter'],
  [/falschparker|falsch geparkt/i,'Falschparker'],[/wasserrohrbruch/i,'Wasserrohrbruch'],[/demonstration|kundgebung|veranstaltung|silvester|neujahr/i,'Veranstaltung'],
  [/bauarbeiten|baustelle|instandhaltung|gleisarbeiten|baumaßnahme/i,'Bauarbeiten']];
var FOLGE=[[/unterbroch|unterbrechung|gesperrt|sperrung/i,'Strecke gesperrt'],[/umgeleitet|umleitung/i,'Umleitung'],[/ausf[aä]ll|entf[aä]ll/i,'Ausfälle'],[/verspät|verzöger/i,'Verspätungen'],[/nicht (?:bedient|angefahren)/i,'Halt entfällt']];
function treffer(liste,a,b){
  function t(x){return liste.filter(function(g){return g[0].test(x)})[0]}
  var g=t(a)||t(b);return g?g[1]:'';
}
function kurzfassung(m){
  var g=treffer(GRUND,m.titel,m.inhalt),f=treffer(FOLGE,m.titel,m.inhalt);
  if(!g)return m.titel.replace(/^(?:(?:stadtbahn|s-bahn|bus)?linien?\s+)?[\w, \/]{1,24}:\s*/i,'')||m.titel;
  return g+(f?', '+f:'');
}
/* Fährt die Linie auf meinem Weg trotzdem, ist die Sperrung woanders: dann den Ort nennen statt „Strecke gesperrt“ */
function kurzWoanders(m){
  var g=treffer(GRUND,m.titel,m.inhalt),o=/\b(?:in|bei|am|im|zwischen)\s+([A-ZÄÖÜ][^,:;]{2,40})$/.exec(m.titel);
  if(!g||treffer(FOLGE,m.titel,m.inhalt)!=='Strecke gesperrt')return kurzfassung(m);
  return g+(o?' ('+o[1].replace(/^Stuttgart (?=\S)/,'').replace(/ tief$/,'').replace(' und ',' bis ')+')':', Verspätungen');
}
/* Wie lange noch? Zuerst zählt, was im Text steht („voraussichtlich bis 16.50 Uhr“), sonst die Gültigkeit der Meldung */
var UNKLAR=/bis auf weiteres|nicht absehbar|noch unklar|dauer[^.]{0,40}(?:unklar|unbekannt|nicht bekannt)|nicht bekannt|dauer[^.]{0,70}nicht[^.]{0,25}(?:schätz|abseh|sagen|vorherseh)|keine prognose/i;
function endeImText(m,j){
  var t=m.titel+'. '+m.inhalt,re=/\bbis\s+((?:voraussichtlich|vsl\.?|mindestens|etwa|circa|zirka|ca\.?|gegen|ungefähr|um|heute)\s+)*(\d{1,2})(?:[.:](\d{2}))?\s*uhr/gi,x,bester=null;
  while((x=re.exec(t))){
    var um=t.slice(Math.max(0,x.index-70),re.lastIndex+45);
    if(+x[2]>24||!/voraussichtlich|vsl|dauer|dauern|circa|zirka|ca\.|etwa|behoben|beendet/i.test(um))continue;
    var tag=ort(j),ms=Date.UTC(tag.getUTCFullYear(),tag.getUTCMonth(),tag.getUTCDate(),+x[2],+(x[3]||0))-berlin(j);
    if(ms<j-12*36e5)ms+=864e5; /* „bis 1 Uhr“ meint die kommende Nacht */
    if(bester===null||ms>bester)bester=ms;
  }
  return bester;
}
function wieLange(m,j){
  var e=m.akut?endeImText(m,j):null;
  if(e!==null)return e>j?'noch '+dauerText(Math.ceil((e-j)/60000))+', bis '+uhr(e):'sollte seit '+uhr(e)+' vorbei sein';
  if(m.akut&&UNKLAR.test(m.titel+' '+m.inhalt)||!(m.bis<j+400*864e5))return'Ende noch nicht bekannt';
  return(m.akut?'gemeldet bis ':'bis ')+(datum(m.bis)===datum(j)||m.bis-j<10*36e5?uhr(m.bis):datum(m.bis));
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
/* Bewertet wird die Ankunft, aber jedes Umsteigen zählt wie 3 Minuten und ein Umstieg unter 3 Minuten wie 5 Minuten extra.
   So gewinnt die einfache, sichere Fahrt, und alle Geräte entscheiden gleich */
function muehe(f){
  var t=f.teile,m=f.an+(t.length-1)*18e4;
  for(var i=1;i<t.length;i++)if(t[i].ab-t[i-1].an<18e4)return m+3e5;
  return m;
}
function besteFahrten(z,j){
  var f=fahrten[z.id];if(!f)return f;
  var gut=f.filter(function(x){return x.ab-fuss(x.erste.art)*60000>j-30000});
  gut.sort(function(a,b){return muehe(a)-muehe(b)||b.ab-a.ab});
  /* Stammlinie bevorzugen, außer sie ist gestört oder man käme damit über eine halbe Stunde später an */
  if(z.linie&&!gestoert(z.linie,j)){var g=gut.filter(function(x){return x.erste.nr===z.linie});if(g.length&&g[0].an-gut[0].an<=30*60000)gut=g}
  return gut;
}
function hausLinien(){
  var l={};karten().forEach(function(k){if(k.linie)l[k.linie]=1;else(abf||[]).filter(k.passt).slice(0,8).forEach(function(x){l[x.nr]=1})});return l;
}
/* Was stört gerade auf dem Weg zu diesem Ziel? Das Wichtigste steht vorn */
function zielMeldungen(z,j){
  var f=besteFahrten(z,j)||[],b=f[0],l=[],weg={},jetztWeg={},ids={},halte={};
  if(S.start.id==='de:08111:100')(WEG[z.id]||[z.linie].concat(z.auch||[])).forEach(function(n){if(n)weg[n]=1});
  f.slice(0,2).forEach(function(x,i){x.teile.forEach(function(t){weg[t.linie.nr]=1;if(!i){jetztWeg[t.linie.nr]=1;t.ids.forEach(function(n){ids[n]=1});for(var h in t.halte)halte[h]=1}})});
  (meldungen||[]).forEach(function(m){
    if(m.von>j||m.bis<=j||m.vorbei)return;
    var meine=m.linien.filter(function(x){return weg[x.nr]}),da=meine.filter(function(x){return jetztWeg[x.nr]});
    if(m.akut){
      if(!meine.length&&!(!m.linien.length&&m.stopps.some(function(h){return halte[h]})))return;
      var linie=da[0]||meine[0],faehrt=linie&&!hausLinien()[linie.nr]&&b&&b.teile.some(function(t){return t.linie.nr===linie.nr&&!t.aus});
      l.push({rang:da.length||ids[m.id]?0:1,akut:true,linie:linie,kurz:faehrt?kurzWoanders(m):kurzfassung(m),wann:wieLange(m,j),m:m});
    }else if(ids[m.id]&&da.length&&m.bis<j+21*864e5&&(!m.stopps.length||m.stopps.some(function(h){return halte[h]})))
      l.push({rang:4,akut:false,linie:da[0],kurz:kurzfassung(m),wann:wieLange(m,j),m:m});
  });
  /* Fahrt, die man in der nächsten Stunde genommen hätte, fällt aus */
  (ausfaelle[z.id]||[]).filter(function(x){return x.ab>j&&x.ab<j+36e5&&(!z.linie||x.erste.nr===z.linie)}).slice(0,1).forEach(function(x){
    var t=x.teile.filter(function(t){return t.aus})[0]||x.teile.slice().sort(function(a,b){return b.spaet-a.spaet})[0];
    l.push({rang:2,akut:true,linie:t.linie,kurz:t.aus?'um '+uhr(t.soll)+' fällt aus':t.spaet+' Min Verspätung',wann:t.grund||(t.aus?'andere Fahrt ist eingerechnet':'Anschluss klappt nicht')});
  });
  if(b){
    var t=b.teile.slice().sort(function(x,y){return y.spaet-x.spaet})[0];
    if(t.spaet>=5)l.push({rang:3,akut:true,linie:t.linie,kurz:t.spaet+' Min Verspätung',wann:t.grund||'ist schon eingerechnet'});
  }
  return l.map(function(x,i){return[x.rang,i,x]}).sort(function(a,b){return a[0]-b[0]||a[1]-b[1]}).map(function(x){return x[2]});
}
function meineLinien(j){
  var l=hausLinien();
  S.ziele.forEach(function(z){(z.auch||[]).forEach(function(n){l[n]=1});(S.start.id==='de:08111:100'&&WEG[z.id]||[]).forEach(function(n){l[n]=1});(besteFahrten(z,j)||[]).slice(0,2).forEach(function(f){f.linien.forEach(function(x){if(x.nr)l[x.nr]=1})})});
  return l;
}
function warnungen(j){
  var haus=hausLinien(),meine=meineLinien(j),rot=[],hinweis=[],halte=[S.start.id].concat(S.ziele.map(function(z){return z.id}));
  /* 1. Einzelne Fahrten ab der Starthaltestelle, die in den nächsten 60 Minuten ausfallen */
  karten().forEach(function(k){
    var aus=(abf||[]).filter(function(x){return k.passt(x)&&x.aus&&x.soll>j-60000&&x.soll<j+36e5});
    if(aus.length)rot.push({haus:true,linien:[aus[0]],titel:(aus.length>1?'Fahrten um ':'Fahrt um ')+aus.map(function(x){return uhr(x.soll)}).join(', ')+(aus.length>1?' fallen aus':' fällt aus'),inhalt:'',von:0,bis:0});
  });
  /* 2. Meldungen des VVS für meine Linien und Haltestellen */
  (meldungen||[]).forEach(function(m){
    if(m.bis<j)return;
    var l=m.linien.filter(function(x){return meine[x.nr]});
    if(!l.length&&!m.stopps.some(function(s){return halte.indexOf(s)>=0}))return;
    var x={linien:l,titel:m.titel,inhalt:m.inhalt,von:m.von,bis:m.bis,vorbei:m.vorbei,id:m.id,akut:m.akut,seit:m.seit,haus:l.some(function(n){return haus[n.nr]})||(!l.length&&m.stopps.indexOf(S.start.id)>=0)};
    if(m.akut&&m.von<=j)rot.push(x);else hinweis.push(x);
  });
  /* zuerst, was U15 und 412 selbst lahmlegt, dann einzelne Ausfälle, dann der Rest */
  var eigene=karten().map(function(k){return k.linie});
  function rang(x){return !x.id?1:x.linien.some(function(l){return eigene.indexOf(l.nr)>=0})?0:2}
  rot=rot.map(function(x,i){return[rang(x),i,x]}).sort(function(a,b){return a[0]-b[0]||a[1]-b[1]}).map(function(x){return x[2]});
  return{rot:rot,oben:rot.filter(function(x){return x.haus&&(x.id||!rot.some(function(y){return y.id&&y.haus&&y.linien.some(function(l){return l.nr===x.linien[0].nr})}))}),hinweis:hinweis,linien:Object.keys(meine)};
}

/* ---------- Sonnenstand in Stuttgart: nach Sonnenuntergang wird der untere Teil dunkel ---------- */
function sonne(ms){
  var r=Math.PI/180,d=ms/864e5-10957.5,g=(357.529+.98560028*d)*r,q=280.459+.98564736*d,L=(q+1.915*Math.sin(g)+.02*Math.sin(2*g))*r,e=23.439*r;
  var ra=Math.atan2(Math.cos(e)*Math.sin(L),Math.cos(L)),de=Math.asin(Math.sin(e)*Math.sin(L)),H=((18.697374558+24.06570982441908*d)*15+9.16)*r-ra,b=48.85*r;
  return Math.asin(Math.sin(b)*Math.sin(de)+Math.cos(b)*Math.cos(de)*Math.cos(H))/r;
}
/* je Verkehrsmittel eine Farbe; Bus = Rot des VVS */
var FARBEN={u:'#0a5cc6',b:'#e2001a',s:'#187a38',z:'#343a46'};
var NACHT={u:'#030c22',b:'#2a0307',s:'#03180b',z:'#0a0c10'};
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
  /* mit gestelltem Wecker bleibt die Tafel an */
  var schlaeft=S.zeitan&&!im(m,S.an,S.aus)&&!wecker.length&&!klingel.length&&Date.now()>wachBis;
  $('schlaf').classList.toggle('weg',!schlaeft);

  var kopfname=eigen(S.start.id)||S.start.name;
  wennNeu('kopf',kopfname,function(){$('halt').textContent=kopfname});
  text($('uhr'),uhr(j));

  var K=karten(),F=nacht?NACHT:FARBEN,fa=K.map(function(k){return F[kartenArt(k)]}),li=fa[0]||F.u,re=fa[1]||li;
  wennNeu('felder',li+re,function(){R.style.setProperty('--links',li);R.style.setProperty('--rechts',re)});
  zeichneKarten(K,j);
  var w=warnungen(j),beimZiel=zeichneZiele(j);
  zeichneWarnung(w,j);
  /* unten nur, was nicht schon beim Ziel steht und kein monatelanger Dauerzustand ist; Antippen zeigt alles */
  w.hinweis=w.hinweis.filter(function(x){return !beimZiel[x.id]&&x.bis<j+21*864e5});
  var alt=letzte&&j-letzte>150000,st=$('stand');
  if(fehler&&(alt||!letzte)){st.className='aus';bild.stand=null;text(st,letzte?'Offline seit '+uhr(letzte)+', Zeiten ohne Live-Daten':'Keine Verbindung. Ist das WLAN an? Neuer Versuch alle 30 Sekunden.')}
  else if(letzte){
    var hin=w.hinweis[0],s=(meldFehler&&!meldungen)?'Störungsmeldungen gerade nicht abrufbar.':hin?'':(meldungen&&!w.rot.length&&!beimZiel.akut)?'Keine Störung gemeldet.':'';
    wennNeu('stand',[s,hin&&hin.titel,hin&&hin.von>j,w.hinweis.length,uhr(letzte)].join('|'),function(){
      st.className='';st.textContent='';
      if(hin){
        st.appendChild(bau('b','',(hin.vorbei?'':'Hinweis ')+hin.linien.map(function(x){return x.nr}).join(', ')+': '));
        st.appendChild(document.createTextNode((hin.von>j?'ab '+uhr(hin.von)+' Uhr, ':'')+hin.titel.replace(/\.+$/,'')+(w.hinweis.length>1?' (+ '+(w.hinweis.length-1)+')':'')+'. '));
      }else st.appendChild(document.createTextNode(s+' '));
      st.appendChild(document.createTextNode('Stand '+uhr(letzte)));
    });
  }
}

/* Ampel, jede Aussage hat ihre eigene Farbe: grün = noch Zeit, gelb = jetzt los, orange = nur mit Beeilen, rot = lohnt sich nicht mehr */
function ampel(x,j){
  var f=fuss(x.art);if(!f)return null;
  var luft=x.ab-f*60000-j;
  if(luft>=36e5)return{farbe:'gruen',text:'Los um '+uhr(j+luft)};
  if(luft>=2*60000)return{farbe:'gruen',text:'Noch Zeit, los in '+minuten(luft)+' Min'};
  if(luft>=-20000)return{farbe:'gelb',text:'Jetzt los, passt genau'};
  if(luft>=-S.eile*60000)return{farbe:'orange',text:'Nur wenn du schnell bist'};
  return{farbe:'rot',text:'Lohnt sich nicht mehr'};
}

/* ---------- Ersatzverkehr ---------- */
/* Wohin man mit der Linie normalerweise will; dorthin werden Ersatzwege gesucht, wenn sie nicht fährt */
var ERSATZZIEL={'U15':{id:'de:08111:6118',name:'Hauptbahnhof'},'412':{id:'de:08118:1402',name:'Kornwestheim'}};
/* Die Linie fährt nicht: die nächsten zwei Fahrten fallen aus und in den nächsten 25 Minuten kommt keine sichere */
function steht(offen,n,j){return offen.length>1&&offen[0].aus&&offen[1].aus&&(!n||!n.ist||n.ab-j>25*60000)}
function istErsatz(nr,linie){return nr===linie+'E'||/^(?:SEV|EV|E)(?:\b|\d)|ersatz/i.test(nr)}
/* „Zwischen Zuffenhausen Kelterplatz und Stammheim wird ein Ersatzverkehr mit Bussen eingerichtet.“ */
function sevAusText(linie,j){
  var m=(meldungen||[]).filter(function(m){return m.akut&&m.von<=j&&m.bis>j-36e5&&m.linien.some(function(l){return l.nr===linie})&&/ersatz(?:verkehr|bus|tax)|\bSEV\b/i.test(m.inhalt)})[0];
  if(!m)return null;
  var satz=m.inhalt.split(/\.\s+|\n/).filter(function(x){return/ersatz(?:verkehr|bus|tax)|\bSEV\b/i.test(x)})[0]||'';
  var z=/zwischen\s+(?:den\s+haltestellen\s+)?(.{3,50}?)\s+und\s+(?:der\s+haltestelle\s+)?(.{3,50}?)(?=\s+(?:wird|werden|ist|sind|fahren|fährt|verkehr\w*|eingerichtet|in\s+beiden|ein\b)|[.,;]|$)/i.exec(satz);
  var a=z&&z[1].trim(),b=z&&z[2].trim(),hier=S.start.name.replace(/^.*, /,'');
  if(b===hier){var t=a;a=b;b=t}
  return{was:/taxi/i.test(satz)&&!/bus/i.test(satz)?'Ersatztaxi':'Ersatzbus',von:a||'',bis:b||'',hier:a===hier,m:m};
}
function kurzHalt(n){return n.replace(/^Zuffenhausen (?=\S)/,'')}
function holeErsatz(linie){
  var e=ersatz[linie]||(ersatz[linie]={wege:null,ab:[]}),z=ERSATZZIEL[linie],von=S.start.id;e.t=Date.now();
  if(!z)return;
  frage(von,z.id).then(function(l){if(von===S.start.id){e.wege=l.filter(function(f){return f.ok&&f.erste.nr!==linie});zeichne()}}).catch(function(){});
  /* Ab wo fährt die Linie wieder, und wann? */
  var sev=sevAusText(linie,jetzt());
  if(!sev||!sev.bis)return;
  e.gefragt=sev.bis;
  (e.haltName===sev.bis&&e.halt?Promise.resolve(e.halt):hole('XML_STOPFINDER_REQUEST?outputFormat=rapidJSON&type_sf=any&anyObjFilter_sf=2&name_sf='+encodeURIComponent('Stuttgart '+sev.bis)).then(function(d){
    var o=(d.locations||[]).filter(function(x){return /^de:08111:/.test(x.id)})[0];e.haltName=sev.bis;e.halt=o?o.id:null;return e.halt})).then(function(id){
    if(!id)return;
    /* direkt beim VVS fragen: nur dort stimmt das Fahrtziel der Bahnen, die unterwegs wenden */
    return eins(VVS,'XML_DM_REQUEST?outputFormat=rapidJSON&mode=direct&type_dm=any&name_dm='+encodeURIComponent(id)+'&useRealtime=1&limit=80').then(function(d){
      var hier=S.start.name.replace(/^.*, /,'');
      e.ab=(d.stopEvents||[]).filter(function(x){return nummer(x.transportation)===linie&&!hatAusfall(x)&&kurz(x.transportation.destination.name)!==hier}).map(function(x){return Date.parse(x.departureTimeEstimated||x.departureTimePlanned)}).sort(function(a,b){return a-b});
      zeichne();
    });
  }).catch(function(){});
}
/* die besten zwei bis drei Wege, die man noch schafft */
function ersatzWege(linie,j,wie){
  var e=ersatz[linie],da={};
  return((e&&e.wege)||[]).filter(function(f){return f.ab-fuss(f.erste.art)*60000>j-30000}).sort(function(a,b){return istWecker(alsAbfahrt(b))-istWecker(alsAbfahrt(a))||muehe(a)-muehe(b)||b.ab-a.ab}).filter(function(f){
    var k=f.erste.nr+f.teile[0].soll;if(da[k])return false;da[k]=1;return true}).slice(0,wie).sort(function(a,b){return a.ab-b.ab});
}
function alsAbfahrt(f){var t=f.teile[0];return{nr:t.linie.nr,art:t.linie.art,ziel:t.bis,soll:t.soll,ab:t.ab}}
function zeichneErsatz(c,i,linie,j){
  var e=ersatz[linie],sev=sevAusText(linie,j);
  if(!e||Date.now()-e.t>TAKT.fahrten||(sev&&sev.bis&&e.gefragt!==sev.bis))holeErsatz(linie);
  e=ersatz[linie];
  var bus=(abf||[]).filter(function(x){return istErsatz(x.nr,linie)&&!x.aus&&x.ab>j}).slice(0,3),z=ERSATZZIEL[linie]||{name:''},wege=ersatzWege(linie,j,sev||bus.length?2:3);
  var weiter=(e.ab||[]).filter(function(t){return t>j+12*60000}).slice(0,3).map(function(t){return uhr(t)});
  var zeilen=wege.map(function(f){
    var x=alsAbfahrt(f),a=ampel(x,j)||{farbe:'gruen'},kl=klingelFuer(x);
    return{x:x,farbe:a.farbe,zeit:uhr(x.ab),linien:f.teile.map(function(t){return t.linie}),an:kl?kl.text:istWecker(x)?'in '+dauerText(Math.max(1,Math.ceil((weckZeit(x)-j)/60000))):z.name+' '+uhr(f.an),gestellt:istWecker(x),kl:!!kl};
  });
  c.ersatzReihen=zeilen.map(function(q){return q.x});
  var h=hinweis[i],tipp=h&&Date.now()<h.bis?h.text:'';
  wennNeu('e'+i,JSON.stringify([sev&&[sev.was,sev.von,sev.bis,sev.hier],bus.map(function(x){return x.ab}),weiter,zeilen,e.wege===null,tipp]),function(){
    var b=c.querySelector('.ersatz');b.textContent='';
    b.appendChild(bau('h3','',tipp||'Ersatzverkehr'));
    if(sev||bus.length){
      var p=bau('p','sev');p.appendChild(bau('span','linie b',bus.length?bus[0].nr:sev.was));
      p.appendChild(bau('span','wo',sev&&sev.bis?(sev.hier?'bis ':sev.von+' bis ')+kurzHalt(sev.bis):bus.length?'bis '+bus[0].ziel:'eingerichtet'));
      p.appendChild(bau('span','wann',bus.length?bus.map(function(x){return uhr(x.ab)}).join('  '):'ohne feste Zeiten'));b.appendChild(p);
      if(weiter.length)b.appendChild(bau('p','klein','Dort weiter mit der '+linie+': '+weiter.join(', ')));
    }
    if(zeilen.length){
      var ul=bau('ul');zeilen.forEach(function(q){
        var li=bau('li',q.farbe+(q.gestellt?' gestellt':'')+(q.kl?' jetzt':''));li.tabIndex=0;li.setAttribute('role','button');
        li.appendChild(bau('b','',q.zeit));var k=bau('span','kette');q.linien.forEach(function(n,m){if(m)k.appendChild(bau('i','','›'));k.appendChild(schild(n))});li.appendChild(k);
        var a=bau('span','wann');if(q.gestellt)a.appendChild(glocke());a.appendChild(document.createTextNode(q.an));li.appendChild(a);ul.appendChild(li)});
      b.appendChild(ul);
    }else b.appendChild(bau('p','klein',e.wege===null?'Suche andere Wege':'Gerade kein anderer Weg gefunden'));
  });
}
/* ein Weg Schritt für Schritt in Worten */
function schritte(f){
  return f.teile.map(function(t,n){var p=bau('p','schritt');p.appendChild(schild(t.linie));p.appendChild(document.createTextNode(uhr(t.ab)+' '+(n?'weiter':'ab '+S.start.name.replace(/^.*, /,''))+' bis '+t.bis+', an '+uhr(t.an)));return p});
}
function zeigeErsatz(i){
  var k=karten()[i],linie=k&&k.linie,j=jetzt();if(!linie)return;
  var l=oeffne('Ersatz für '+(/^U|^S/.test(linie)?'die ':'den ')+linie),sev=sevAusText(linie,j),e=ersatz[linie]||{},z=ERSATZZIEL[linie]||{name:''};
  function block(t){var d=bau('div','meldung');d.appendChild(bau('h3','',t));l.appendChild(d);return d}
  if(sev){
    var d=block(sev.was+(sev.bis?' '+(sev.hier?'bis '+sev.bis:'zwischen '+sev.von+' und '+sev.bis):'')),w=(e.ab||[]).filter(function(t){return t>j}).slice(0,6).map(function(t){return uhr(t)});
    d.appendChild(bau('p','','Der VVS hat einen Ersatzverkehr eingerichtet, nennt dafür aber keine festen Abfahrtszeiten. Achte an der Haltestelle auf Schilder und Durchsagen.'+(sev.bis?' Ab '+sev.bis+' fährt die '+linie+' normal weiter.':'')));
    if(w.length)d.appendChild(bau('p','hilfe','Nächste '+linie+' ab '+sev.bis+': '+w.join(', ')));
  }
  ersatzWege(linie,j,5).forEach(function(f){
    var d=block('Los um '+uhr(f.ab-fuss(f.erste.art)*60000)+', am '+z.name+' um '+uhr(f.an));
    schritte(f).forEach(function(p){d.appendChild(p)});
  });
  if(sev)l.appendChild(meldungBox(sev.m,[{nr:linie,art:art({class:/^U/.test(linie)?3:/^S/.test(linie)?1:5})}],j));
}

/* ---------- Wecker ---------- */
/* Mehrere gleichzeitig sind möglich. Antippen einer Abfahrt stellt einen Wecker, noch einmal antippen löscht ihn. Er meldet sich, sobald der Punkt für diese Fahrt gelb wird. */
var GELB=2*60000,GLOCKE='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a1.500 1.500 0 0 0-1.500 1.500v.7C7.600 4.900 5.500 7.500 5.500 10.500V15l-1.700 2.300c-.5.7 0 1.700.8 1.700h14.800c.8 0 1.300-1 .8-1.700L18.500 15v-4.500c0-3-2.100-5.600-5-6.300v-.7A1.500 1.500 0 0 0 12 2zM9.500 20.300a2.600 2.600 0 0 0 5 0z"/></svg>';
function glocke(){var e=bau('span','glocke');e.innerHTML=GLOCKE;return e}
function schluesselVon(x){return x.nr+'|'+x.soll}
function weckZeit(x){return x.ab-fuss(x.art)*60000-GELB}
function istWecker(x){return wecker.some(function(w){return schluesselVon(w)===schluesselVon(x)})}
function klingelFuer(x){return klingel.filter(function(q){return schluesselVon(q)===schluesselVon(x)})[0]}
function melde(i,t){hinweis[i]={text:t,bis:Date.now()+3500};zeichne()}
function stelleWecker(x,i){
  if(!x)return;
  var j=jetzt();
  if(istWecker(x)){wecker=wecker.filter(function(w){return schluesselVon(w)!==schluesselVon(x)});melde(i,'Wecker '+uhr(x.ab)+' aus');return}
  if(x.aus){melde(i,'Diese Fahrt fällt aus');return}
  if(weckZeit(x)<=j){melde(i,x.ab-fuss(x.art)*60000<j-S.eile*60000?'Dafür ist es zu spät':'Dafür musst du jetzt los');return}
  wecker.push({nr:x.nr,art:x.art,ziel:x.ziel,soll:x.soll,ab:x.ab});
  ton('an',x.art);melde(i,'Wecker klingelt um '+uhr(weckZeit(x)));
}
function pruefeWecker(){
  var j=jetzt(),da=Date.now();
  klingel=klingel.filter(function(q){return da<q.bis});
  wecker=wecker.filter(function(w){
    /* Verspätung oder Ausfall übernehmen */
    var x=(abf||[]).filter(function(y){return schluesselVon(y)===schluesselVon(w)})[0];
    if(x&&x.aus){klingel.push({nr:w.nr,soll:w.soll,text:uhr(w.soll)+' fällt aus',farbe:'rot',bis:da+60000});ton('ausfall');return false}
    if(x)w.ab=x.ab;
    if(j<weckZeit(w))return true;
    if(w.ab>j){klingel.push({nr:w.nr,soll:w.soll,text:'Jetzt los für '+uhr(w.ab),farbe:'gelb',bis:da+60000});ton('los',w.art)}
    return false;
  });
}
/* Töne entstehen direkt im Gerät, es muss nichts geladen werden */
var klang=null;
function bereit(){
  var A=window.AudioContext||window.webkitAudioContext;if(!A)return null;
  if(!klang)try{klang=new A()}catch(e){return null}
  if(klang.state!=='running'&&klang.resume)klang.resume().catch(function(){});
  return klang;
}
document.addEventListener('click',bereit); /* der Browser erlaubt Töne erst nach dem ersten Antippen */
function schlag(k,t,f,laut,lang){
  [[1,1],[2,.32],[3.01,.12]].forEach(function(o){
    var q=k.createOscillator(),g=k.createGain();q.type='sine';q.frequency.value=f*o[0];
    g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(laut*o[1],t+.012);g.gain.exponentialRampToValueAtTime(.0001,t+lang);
    q.connect(g);g.connect(k.destination);q.start(t);q.stop(t+lang+.05);
  });
}
/* Bahn: vier Töne nach oben. Bus: Ding-Dong. Klingeln zwei Wecker zugleich, kommt der zweite Ton nach dem ersten. */
var tonEnde=0;
function ton(was,art){
  var k=bereit(),bus=art==='b';if(!k)return;
  function los(){
    var t=k.currentTime+.15,i;
    if(was==='an'){if(bus){schlag(k,t,880,.3,.5);schlag(k,t+.2,659,.3,.8)}else{schlag(k,t,988,.3,.5);schlag(k,t+.14,1319,.3,.7)}return}
    t=Math.max(t,tonEnde);
    if(was==='ausfall'){for(i=0;i<2;i++){schlag(k,t+i*1.1,494,.6,.5);schlag(k,t+i*1.1+.22,494,.6,.5);schlag(k,t+i*1.1+.44,330,.6,.9)}tonEnde=t+3}
    else if(bus){for(i=0;i<4;i++){schlag(k,t+i*1.8,880,i?.66:.42,1);schlag(k,t+i*1.8+.5,659,i?.66:.42,1.6)}tonEnde=t+8}
    else{for(i=0;i<4;i++)[784,988,1175,1568].forEach(function(f,n){schlag(k,t+i*1.9+n*.17,f,i?.62:.4,n===3?1.5:.8)});tonEnde=t+8}
  }
  if(k.state==='running')los();else if(k.resume)k.resume().then(los,function(){});
}

function zeichneKarten(K,j){
  var box=$('paar');
  wennNeu('karten',K.map(function(k){return k.schluessel}).join('~')+S.start.id,function(){
    box.textContent='';
    K.forEach(function(k,i){
      var c=bau('div','karte '+kartenArt(k)),w=bau('button','wohin'),mi=bau('div','mitte1'),z=bau('button','zahl');
      z.appendChild(bau('b'));z.appendChild(bau('span'));mi.appendChild(z);mi.appendChild(bau('ul','info'));
      c.appendChild(w);c.appendChild(mi);c.appendChild(bau('button','ampel weg'));c.appendChild(bau('div','ersatz'));box.appendChild(c);
      /* Zeit antippen: Wecker für diese Fahrt. Große Zahl oder Knopf: Wecker für die empfohlene Fahrt. Sonst: Liste */
      c.onclick=function(e){
        var li=e.target.closest('li');
        if(c.classList.contains('steht')){
          if(li&&c.ersatzReihen){var y=c.ersatzReihen[Array.prototype.indexOf.call(li.parentNode.children,li)];if(y){stelleWecker(y,i);return}}
          if(e.target.closest('.ersatz')){zeigeErsatz(i);return}
          zeigeAbfahrten(i);return;
        }
        if(li&&li.parentNode.children.length&&c.reihen){var x=c.reihen[Array.prototype.indexOf.call(li.parentNode.children,li)];if(x){stelleWecker(x,i);return}}
        if(e.target.closest('.zahl,.ampel')&&c.wahl){stelleWecker(c.wahl,i);return}
        zeigeAbfahrten(i);
      };
      c.onkeydown=function(e){if((e.key==='Enter'||e.key===' ')&&e.target.tagName==='LI'){e.preventDefault();e.target.click()}};
      ['w','z','a','i','e'].forEach(function(t){bild[t+i]=null});
    });
  });
  K.forEach(function(k,i){
    var c=box.children[i],offen=(abf||[]).filter(function(x){return k.passt(x)&&x.ab>j-15000}),faehrt=offen.filter(function(x){return !x.aus}),
        n=faehrt[0],d=faehrt[1],a=n?ampel(n,j):null;
    var zahl='...',einheit='',wort=true,zeilen=[],hin='';c.reihen=null;c.wahl=null;
    var kopf=n||offen[0]||(k.linie?{nr:k.linie,art:kartenArt(k),ziel:''}:null);
    var aus=!!k.linie&&S.start.id==='de:08111:100'&&steht(offen,n,j);
    c.classList.toggle('steht',aus);if(aus)zeichneErsatz(c,i,k.linie,j);
    wennNeu('w'+i,kopf?kopf.nr+(aus?'!':k.titel||k.wohin||kopf.ziel):'-',function(){
      var w=c.querySelector('.wohin');w.textContent='';if(kopf)w.appendChild(schild(kopf));w.appendChild(bau('em','',aus?'fährt gerade nicht':k.titel?'Richtung '+k.titel:k.wohin||(kopf&&kopf.ziel)||''))});
    if(n){
      var m=minuten(n.ab-j);
      if(m>=100)zahl=uhr(n.ab);else{zahl=String(m);einheit='Min';wort=false}
      /* hervorgehoben ist die Fahrt, für die sich das Losgehen lohnt */
      var wahl=a&&a.farbe==='rot'&&d?d:n;
      var reihen=offen.slice(0,3);
      /* Fahrten mit Wecker und die empfohlene Fahrt bleiben sichtbar und verdrängen von unten die anderen */
      offen.filter(function(x){return x===wahl||istWecker(x)}).forEach(function(x){
        if(reihen.indexOf(x)>=0)return;
        for(var q=reihen.length-1;q>=0;q--)if(reihen[q]!==wahl&&!istWecker(reihen[q])){reihen[q]=x;return}
      });
      reihen.sort(function(a,b){return a.ab-b.ab});
      var unsicher=!n.ist&&offen[0].aus&&gestoert(n.nr,j);
      if(unsicher||steht(offen,n,j)){zahl='–';einheit='';wort=false;a={farbe:'rot',text:'Fährt gerade nicht'}}
      c.reihen=reihen;c.wahl=wahl;
      zeilen=reihen.map(function(x){
        if(istWecker(x)&&!x.aus)return[uhr(x.ab),'in '+dauerText(Math.max(1,Math.ceil((weckZeit(x)-j)/60000))),(x===wahl?'wahl ':'')+'gestellt'];
        var v=x.ist?Math.round((x.ist-x.soll)/60000):0,t=[];
        if(x.aus)t.push('fällt aus');
        else if(unsicher)t.push('unsicher');
        else{
          if(v>0)t.push(v+' Min später');
          if(x===wahl&&wahl!==n){var l=d.ab-fuss(d.art)*60000-j;t=[l<60000?'dafür jetzt los':'los in '+dauerText(minuten(l))]}
          if(x===n&&x.gleis)t.push('Gleis '+x.gleis);
        }
        return[uhr(x.aus?x.soll:x.ab),t.join(', '),x.aus?'aus':x===wahl?'wahl':''];
      });
    }else if(abf){zahl='–';hin='Gerade keine Abfahrt'}
    else if(fehler){zahl='–';hin='Keine Verbindung'}
    if(hin)zeilen=[[hin,'','']];
    wennNeu('z'+i,zahl+einheit,function(){
      var z=c.querySelector('.zahl'),b=z.children[0];b.textContent=zahl;z.children[1].textContent=einheit;z.className='zahl'+(wort?' wort':'');
      b.classList.remove('neu');void b.offsetWidth;b.classList.add('neu')});
    wennNeu('i'+i,JSON.stringify(zeilen),function(){
      var f=c.querySelector('.info');f.textContent='';
      zeilen.forEach(function(q){
        var li=bau('li',q[2],q[0]),g=/gestellt/.test(q[2]);
        if(c.reihen){li.tabIndex=0;li.setAttribute('role','button');li.setAttribute('aria-label',q[0]+(g?', Wecker klingelt '+q[1]+', antippen zum Ausschalten':', antippen für Wecker'))}
        if(g)li.appendChild(glocke());
        if(q[1])li.appendChild(bau('span','',q[1]));f.appendChild(li)})});
    /* Knopf: beim Klingeln und kurz nach dem Antippen steht dort die Rückmeldung */
    var kl=klingel.filter(function(q){return k.linie?k.linie===q.nr:(abf||[]).some(function(x){return k.passt(x)&&schluesselVon(x)===schluesselVon(q)})}).pop(),h=hinweis[i];
    if(kl)a={farbe:kl.farbe,text:kl.text};
    else if(h&&Date.now()<h.bis)a={farbe:'hinweis',text:h.text};
    c.classList.toggle('klingelt',!!kl);
    wennNeu('a'+i,a?a.farbe+a.text:'',function(){var e=c.querySelector('.ampel');e.className='ampel '+(a?a.farbe:'weg');e.textContent=a?a.text:''});
  });
}

function ankunft(z,an){
  var e=z.enden&&z.enden.length?z.enden:[{name:'',min:0}];
  return e.map(function(x){return(x.name||(e.length>1?'':'Da'))+' '+uhr(an+x.min*60000)}).join(', ');
}
function zeichneZiele(j){
  var da={};
  var alle=S.ziele.map(function(z){
    var sonst=z.linie||(S.start.id==='de:08111:100'&&WEG[z.id]||[])[0];
    var o={name:z.name},f=besteFahrten(z,j),st=zielMeldungen(z,j);
    if(st.length){
      o.stoer={akut:st[0].akut,linie:st[0].linie,kurz:st[0].kurz,wann:st[0].wann};
      if(st[0].akut)da.akut=1;if(st[0].m)da[st[0].m.id]=1;
    }
    if(f===undefined){o.leer='Suche Verbindung';return o}
    if(f===null){o.leer='Keine Verbindung';return o}
    if(!f.length){o.leer='Suche neue Verbindung';return o}
    var a=f[0],w=fuss(a.erste.art),geh=a.ab-w*60000;
    o.min=Math.round((a.an-geh)/60000)+((z.enden&&z.enden[0]||{}).min||0);
    o.los=(geh-j<60000?'Jetzt los':(w?'Los ':'Ab ')+uhr(geh));
    if(sonst&&a.erste.nr!==sonst)o.weg=a.teile.map(function(t){return t.linie});
    o.da=ankunft(z,a.an);
    return o;
  });
  wennNeu('ziele',JSON.stringify(alle),function(){
    var box=$('ziele');box.textContent='';box.className='ziele schieb n'+alle.length;
    document.documentElement.classList.toggle('zwarnt',alle.some(function(o){return o.stoer}));
    alle.forEach(function(o,i){
      var d=bau('button','fahrt'),z=bau('div','dauer'),t=bau('div');
      d.appendChild(bau('h2','',o.name));
      if(o.leer)t.appendChild(bau('p','leise',o.leer));
      else{
        z.appendChild(bau('b','',String(o.min)));z.appendChild(bau('span','','Min'));
        var p=bau('p','losmit');p.appendChild(bau('strong','',o.los));
        if(o.weg){var k=bau('span','kette');o.weg.forEach(function(n,m){if(m)k.appendChild(bau('i','','›'));k.appendChild(schild(n))});p.appendChild(k)}
        t.appendChild(p);t.appendChild(bau('p','leise',o.da));
      }
      d.appendChild(z);d.appendChild(t);
      if(o.stoer){
        var s=bau('div','stoer'+(o.stoer.akut?'':' plan')),s1=bau('p');
        if(o.stoer.akut)s1.appendChild(dreieck());if(o.stoer.linie)s1.appendChild(schild(o.stoer.linie));s1.appendChild(bau('strong','',o.stoer.kurz));
        s.appendChild(s1);s.appendChild(bau('p','leise',o.stoer.wann));d.appendChild(s);
      }
      box.appendChild(d);
      d.onclick=function(){zeigeVerbindungen(i)};
    });
  });
  return da;
}
function dreieck(){var e=bau('span','dreieck');e.innerHTML='<svg viewBox="0 0 24 24" fill="currentColor" aria-label="Störung"><path fill-rule="evenodd" d="M12 2.2c.7 0 1.3.4 1.7 1l8.9 15.6c.8 1.4-.1 3-1.7 3H3.1c-1.6 0-2.500-1.600-1.700-3L10.300 3.200c.4-.6 1-1 1.700-1zM10.800 8.500v6h2.400v-6zM10.800 16.500v2.400h2.400v-2.400z"/></svg>';return e}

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
    if(!x.aus&&weckZeit(x)>j){
      var an=istWecker(x),g=bau('button','taste weckt'+(an?' voll':''));g.appendChild(glocke());g.appendChild(document.createTextNode(an?'klingelt '+uhr(weckZeit(x)):'Wecker'));
      g.onclick=function(){stelleWecker(x,i);zeigeAbfahrten(i)};e.appendChild(g);
    }
    l.appendChild(e);
  });
  if(!x.length)l.appendChild(bau('p','','Gerade keine Abfahrt gefunden.'));
}
function zeigeVerbindungen(i){
  var z=S.ziele[i],j=jetzt(),l=oeffne(z.name),f=(besteFahrten(z,j)||[]).slice(0,5);
  zielMeldungen(z,j).forEach(function(x){
    if(x.m){l.appendChild(meldungBox(x.m,x.linie?[x.linie]:[],j));return}
    var d=bau('div','meldung');d.appendChild(schild(x.linie));d.appendChild(bau('h3','',x.kurz));d.appendChild(bau('p','hilfe',x.wann));l.appendChild(d);
  });
  f.forEach(function(v){
    var e=bau('div','eintrag'),w=fuss(v.erste.art),k=bau('span','rest kette');
    e.appendChild(bau('b','',(w?'Los ':'Ab ')+uhr(v.ab-w*60000)));
    v.linien.forEach(function(x,n){if(n)k.appendChild(bau('i','','›'));k.appendChild(x.fuss?bau('span','',x.fuss+' Min zu Fuß'):schild(x))});
    e.appendChild(k);e.appendChild(bau('span','',ankunft(z,v.an)));
    var sonst=z.linie||(S.start.id==='de:08111:100'&&WEG[z.id]||[])[0];
    if(sonst&&v.erste.nr!==sonst){var g=bau('div','ganz');schritte(v).forEach(function(p){g.appendChild(p)});e.appendChild(g)}
    l.appendChild(e);
  });
  if(!f.length)l.appendChild(bau('p','','Gerade keine Verbindung gefunden.'));
}

function zeichneWarnung(w,j){
  var x=w.oben[0],kurz=x?(x.id?kurzfassung(x):x.titel):'',wann=x&&x.id?wieLange(x,j):'',mehr=w.oben.length-1;
  wennNeu('warnung',kurz+wann+mehr+(x?x.linien.map(function(l){return l.nr}):''),function(){
    var b=$('warnung');b.textContent='';b.classList.toggle('weg',!x);document.documentElement.classList.toggle('warnt',!!x);
    if(!x)return;
    var z=bau('span','zeile');z.appendChild(dreieck());x.linien.slice(0,3).forEach(function(l){z.appendChild(schild(l))});z.appendChild(bau('b','',kurz));
    z.appendChild(bau('i','',(wann||'Mehr')+(mehr>0?', + '+mehr+' weitere':'')));b.appendChild(z);
  });
}
function meldungBox(x,linien,j){
  function zp(ms){return datum(ms)+', '+uhr(ms)+' Uhr'}
  var d=bau('div','meldung');linien.forEach(function(n){d.appendChild(schild(n))});
  d.appendChild(bau('h3','',x.titel));
  if(x.bis){
    var w=x.akut&&!x.vorbei?wieLange(x,j):'';
    d.appendChild(bau('p','hilfe',(x.von>j?'Ab '+zp(x.von):x.akut&&x.seit?'Gemeldet um '+uhr(x.seit)+' Uhr':'Gilt gerade')+(w?', '+w:x.bis<j+400*864e5?', bis '+zp(x.bis):'')));
  }
  if(x.inhalt)d.appendChild(bau('p','',x.inhalt));
  return d;
}
function zeigeMeldungen(){
  var j=jetzt(),w=warnungen(j),l=oeffne('Meldungen');
  w.rot.concat(w.hinweis).forEach(function(x){l.appendChild(meldungBox(x,x.linien,j))});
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
  text($('startname'),mitName(S.start.id,S.start.name));
  var en=$('eigenname');if(document.activeElement!==en)en.value=eigen(S.start.id);en.placeholder=S.start.name;
  $('zeitan').checked=S.zeitan;$('zeitbox').classList.toggle('weg',!S.zeitan);
  ['an','aus'].forEach(function(k){stufe('stufe'+k,S[k],hm,function(d){S[k]=(S[k]+d*15+1440)%1440;neu()})});
  var s=$('schnell');s.textContent='';
  Object.keys(ORTE).forEach(function(id){var b=bau('button','taste'+(id===S.start.id?' voll':''),mitName(id,ORTE[id].name));b.onclick=function(){start({id:id,name:ORTE[id].name})};s.appendChild(b)});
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
      var r3=bau('div','reihe'),st=bau('div','stufe');
      if(z.enden.length>1){
        var en=bau('input','endname');en.type='text';en.value=e.name;en.maxLength=14;en.setAttribute('aria-label','Name für das Ziel');
        en.oninput=function(){e.name=en.value;sichern();zeichne()};r3.appendChild(en);
      }else r3.appendChild(bau('span','','Fußweg am Ziel'));
      r3.appendChild(st);
      stufe(st,e.min,min1,function(x){e.min=Math.min(60,Math.max(0,e.min+x));neu()});d.appendChild(r3);
    });
    l.appendChild(d);
  });
  $('neuesziel').classList.toggle('weg',S.ziele.length>=4);
}
function neu(){sichern();einst();zeichne()}
function start(x){
  S.start={id:x.id,name:x.name};sichern();abf=null;fahrten={};ausfaelle={};letzte=0;wecker=[];klingel=[];limit=40;bild={};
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
$('eigenname').oninput=function(){S.namen=S.namen||{};S.namen[S.start.id]=this.value;sichern();text($('startname'),mitName(S.start.id,S.start.name));zeichne()};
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

$('tontest').onclick=function(){tonEnde=0;ton('los','u')};
$('tontest2').onclick=function(){tonEnde=0;ton('los','b')};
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
    if(m&&m[1]!==VERSION&&!wecker.length&&!klingel.length&&$('blatt').classList.contains('weg')&&$('meldungen').classList.contains('weg'))location.reload();
  }).catch(function(){});
}
function alles(){holeAbfahrten();holeFahrten();holeStoerungen();wach()}
document.addEventListener('visibilitychange',function(){if(!document.hidden)alles()});
window.addEventListener('online',alles);
window.addEventListener('resize',zeichne);
zuletzt.version=Date.now();
var schlief=false;
setInterval(function(){
  pruefeWecker();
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
