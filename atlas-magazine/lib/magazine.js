'use strict';
/**
 * ATLAS magazine research pipeline (server side).
 *
 * Everything that talks to Wikipedia, Wikidata, Wikimedia Commons, Open-Meteo and
 * Unsplash lives here. The browser only receives the finished research object and
 * does the colour matching, typography and page layout.
 *
 * The Unsplash Access Key is read from the UNSPLASH_ACCESS_KEY environment variable
 * and never leaves the server.
 */
const he = require('he');

const UA = process.env.WIKI_USER_AGENT || 'AtlasMagazine/1.0 (https://github.com/sushanth-hebri/atlas-magazine)';

/* ---------- small helpers (ported from the browser version) ---------- */
// browser version used the DOM to strip HTML; this does the same job without one
const txt = h => he.decode(String(h || '').replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const qs = o => new URLSearchParams(o);
const get = async (u, h) => {
  const r = await fetch(u, { headers: { 'User-Agent': UA, Accept: 'application/json', ...(h || {}) }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw Error('Network error ' + r.status + ' from ' + new URL(u).hostname);
  return r.json();
};

const WPA='https://en.wikipedia.org/w/api.php?format=json&formatversion=2&origin=*&',CMA='https://commons.wikimedia.org/w/api.php?format=json&formatversion=2&origin=*&',WDA='https://www.wikidata.org/w/api.php?format=json&origin=*&';
const wp=p=>get(WPA+qs(p)),cm=p=>get(CMA+qs(p));
const wd=async(ids,props,langs='en',extra={})=>{const out={};ids=[...new Set(ids.filter(Boolean))];for(let i=0;i<ids.length;i+=50){const j=await get(WDA+qs({action:'wbgetentities',ids:ids.slice(i,i+50).join('|'),props,languages:langs,...extra}));Object.assign(out,j.entities||{})}return out};
const sp=q=>get('https://query.wikidata.org/sparql?format=json&query='+encodeURIComponent(q)).then(j=>j.results.bindings);
const cl=(e,p)=>(e?.claims?.[p]||[]).filter(c=>c.rank!=='deprecated').map(c=>c.mainsnak?.datavalue?.value).filter(v=>v!=null);
const cid=(e,p)=>cl(e,p).map(v=>v.id).filter(Boolean);

/* ---------- image rules: only real photographs of the place ---------- */
const BADT=/\b(map|maps|logo|flags?|coat of arms|seal|emblem|diagram|locator|chart|graph|stamp|banknote|coin|signature|icon|poster|cover|scan|screenshot|collage|montage|composite|plan|schematic|infographic|svg|snakes?|serpent|spider|insects?|beetle|moth|butterfl\w*|caterpillar|larva|birds?|fish|frog|toad|lizard|gecko|mushroom|fungus|fungi|lichen|moss|specimen|species|subsp|macro|wasp|bee|crab|jellyfish|portrait|selfie|crowd|protest|rally|painting|woodblock|ukiyo-?e|manuscript|engraving|lithograph|sketch|drawing|illustration|table|statistics|timeline)\b/i;
const BADC=/\b(animals?|plants?|fauna|flora|reptiles?|snakes?|insects?|birds?|fish(es)?|fungi|species|taxa|lepidoptera|arthropods?|mammals?|amphibians?|colubridae|\w+idae|botanical|maps?|flags?|logos?|diagrams?|coats of arms)\b/i;
const keep=i=>/^image\/(jpeg|png|webp)$/.test(i.mime||'image/jpeg')&&i.w>=1100&&i.h>=700&&i.ar>.5&&i.ar<3.2&&!BADT.test((i.t+' '+i.cap).replace(/bird'?s[- ]?eye/gi,'aerial'))&&!BADC.test(i.cats||'');
const cleanCap=h=>{let t=txt(h).replace(/^(English|Deutsch|Français|Español|日本語)\s*:\s*/i,'').replace(/\{\{.*?\}\}/g,'');if(t.length>92){t=t.slice(0,92);t=t.replace(/[\s,;:.\-–(]+\S*$/,'')+'…'}return t};
function mk(title,ii,src,q){const em=ii.extmetadata||{},v=k=>em[k]?.value||'',w=ii.thumbwidth||ii.width,h=ii.thumbheight||ii.height;
 return{t:String(title).replace(/^File:/,''),u:ii.thumburl||ii.url,w:ii.width,h:ii.height,ar:w/h,by:txt(v('Artist')).slice(0,46),lic:txt(v('LicenseShortName')),cap:cleanCap(v('ImageDescription')),cats:txt(v('Categories')),pg:ii.descriptionurl,src,mime:ii.mime,q}}
const IIP={prop:'imageinfo',iiprop:'url|size|mime|extmetadata',iiurlwidth:1600,iiextmetadatafilter:'Artist|LicenseShortName|ImageDescription|Categories'};
const fromPages=(j,src,q)=>(j.query?.pages||[]).filter(p=>p.imageinfo?.[0]).sort((a,b)=>(a.index||0)-(b.index||0)).map(p=>mk(p.title,p.imageinfo[0],src,q));
async function infoOf(files,src,q){const out=[];const fl=[...new Set(files)];for(let i=0;i<fl.length;i+=40){try{const j=await cm({action:'query',...IIP,titles:fl.slice(i,i+40).join('|')});out.push(...fromPages(j,src,q))}catch(e){}}return out}

/* ---------- research ---------- */
const secs=ext=>{const o=[];let c={n:'Lead',p:[]};ext.split('\n').forEach(l=>{const m=l.match(/^=+ (.+?) =+$/);if(m){o.push(c);c={n:m[1],p:[]}}else if(l.trim().length>60)c.p.push(l.trim())});o.push(c);return o.filter(s=>s.p.length)};
const clip=(p,n)=>{let t=0;return p.filter(x=>(t+=x.length)<n||t-x.length<n/2).slice(0,4)};
function timeline(text){const seen={},out=[];text.replace(/\n+/g,' ').split(/(?<=[.!?])\s+(?=[A-Z])/).forEach(s=>{const m=s.match(/\b(1[0-9]{3}|20[0-2][0-9])\b/);if(!m||s.length>200||s.length<50||seen[m[1]])return;seen[m[1]]=1;out.push([+m[1],s])});out.sort((a,b)=>a[0]-b[0]);if(out.length<=8)return out;const r=[];for(let i=0;i<8;i++)r.push(out[Math.round(i*(out.length-1)/7)]);return r}
async function climate(lat,lon){const y=new Date().getFullYear()-1,j=await get(`https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lon}&start_date=${y}-01-01&end_date=${y}-12-31&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto`);
 const M=Array.from({length:12},()=>({hi:0,lo:0,r:0,n:0}));j.daily.time.forEach((t,i)=>{const m=M[+t.slice(5,7)-1];m.hi+=j.daily.temperature_2m_max[i];m.lo+=j.daily.temperature_2m_min[i];m.r+=j.daily.precipitation_sum[i]||0;m.n++});return{y,M:M.map(m=>({hi:m.hi/m.n,lo:m.lo/m.n,r:m.r}))}}
const latestQ=(e,p)=>{const cs=(e?.claims?.[p]||[]).filter(c=>c.rank!=='deprecated'&&c.mainsnak?.datavalue);if(!cs.length)return null;const tm=c=>{const t=c.qualifiers?.P585?.[0]?.datavalue?.value?.time;return t?+t.slice(1,5):0},pr=cs.filter(c=>c.rank==='preferred');return(pr.length?pr:cs).sort((a,b)=>tm(b)-tm(a))[0].mainsnak.datavalue.value};
const UNIT={Q712226:1,Q25343:1e-6,Q35852:.01,Q232291:2.58999,Q11573:1};
const areaKm2=e=>{const v=latestQ(e,'P2046');if(!v)return null;const u=(v.unit||'').split('/').pop(),f=UNIT[u];return f?Math.abs(+v.amount)*f:null};
const BIGC=new Set(['Q6256','Q3624078','Q112099','Q35657','Q10864048','Q107390','Q34876','Q5107','Q82794']);
async function localLang(ent){let e=ent,hop=0;while(e&&hop<6){const L=cid(e,'P37');if(L.length){const es=await wd(L,'claims|labels','en');const codes=L.map(id=>({id,code:cl(es[id],'P424')[0],en:es[id]?.labels?.en?.value,nat:cl(es[id],'P1705')[0]?.text})).filter(x=>x.code);const pick=codes.find(x=>!/^en(-|$)/.test(x.code))||codes[0];return pick?{code:pick.code,langs:codes}:null}
 const up=cid(e,'P131')[0]||cid(e,'P17')[0];if(!up)return null;e=(await wd([up],'claims|labels','en'))[up];hop++}return null}
const firstSent=(t,n)=>{const s=(t||'').split(/(?<=[.!?。！？])\s*/).filter(Boolean);let o='';for(const x of s){if((o+x).length>n&&o)break;o+=(o?' ':'')+x}return o||(t||'').slice(0,n)};
const fpath=u=>u&&u.value?u.value.replace('http:','https:')+'?width=600':null;

async function build(name, step, UK){
 step('Finding the destination');
 const s=await wp({action:'query',list:'search',srsearch:name,srlimit:1}),title=s.query.search[0]?.title;if(!title)throw Error('no match found');
 const sum=await get('https://en.wikipedia.org/api/rest_v1/page/summary/'+encodeURIComponent(title));
 if(sum.type==='disambiguation')throw Error('that name is ambiguous; add a country, e.g. “'+name+', India”');
 const Q=sum.wikibase_item;if(!Q)throw Error('that article has no Wikidata entry');
 step('Reading Wikidata: facts, local language, capital');
 const ent=(await wd([Q],'claims|labels|sitelinks','en'))[Q];
 let lat=sum.coordinates?.lat,lon=sum.coordinates?.lon;const c0=cl(ent,'P625')[0];if(lat==null&&c0){lat=c0.latitude;lon=c0.longitude}
 if(lat==null)throw Error('that article has no coordinates, try a city, region or country');
 const area=areaKm2(ent),big=cid(ent,'P31').some(c=>BIGC.has(c))||(area||0)>25000;
 /* local language + native name */
 let loc=null;try{const ll=await localLang(ent);if(ll&&!/^en(-|$)/.test(ll.code)){const base=ll.code.split('-')[0];const e2=(await wd([Q],'labels|sitelinks',`en|${ll.code}`,{sitefilter:`${base}wiki`}))[Q];const nat=e2?.labels?.[ll.code]?.value||e2?.labels?.[base]?.value||cl(ent,'P1705')[0]?.text||null;loc={code:ll.code,base,native:nat,wtitle:e2?.sitelinks?.[base+'wiki']?.title,langs:ll.langs}}else if(ll)loc={code:'en',langs:ll.langs}}catch(e){}
 const capQ=cid(ent,'P36')[0];let cap=null,cLat=lat,cLon=lon;
 if(big&&capQ){try{const ce=(await wd([capQ],'claims|labels','en'))[capQ],cc=cl(ce,'P625')[0];if(cc){cLat=cc.latitude;cLon=cc.longitude;cap={q:capQ,name:ce.labels?.en?.value}}}catch(e){}}
 step('Collecting photographs and important places');
 const unsplashQ=big?title:title+' '+(sum.description||'').split(',').pop().trim();
 const T=[
  wp({action:'query',prop:'extracts|images|pageimages',explaintext:1,imlimit:'max',piprop:'thumbnail|name',pithumbsize:1600,titles:title,redirects:1}),
  (()=>{const where=big?`?x wdt:P17 wd:${Q}`:`?x wdt:P131* wd:${Q}`,tail=`?x wikibase:sitelinks ?sl.FILTER(?sl>=6)?art schema:about ?x;schema:isPartOf <https://en.wikipedia.org/>.OPTIONAL{?x wdt:P373 ?cat}OPTIONAL{?x wdt:P625 ?co}}ORDER BY DESC(?sl) LIMIT 40`;
   return sp(`SELECT ?x ?sl ?art ?cat ?co WHERE{{?x wdt:P1435 wd:Q9259}UNION{?x wdt:P31 wd:Q570116}${where}.${tail}`).catch(()=>sp(`SELECT ?x ?sl ?art ?cat ?co WHERE{?x wdt:P1435 wd:Q9259.${where}.${tail}`))})(),
  big?Promise.resolve(null):wp({action:'query',list:'geosearch',gscoord:lat+'|'+lon,gsradius:10000,gslimit:60}),
  cm({action:'query',generator:'categorymembers',gcmtitle:'Category:'+(cl(ent,'P373')[0]||title),gcmtype:'file',gcmlimit:60,...IIP}).catch(()=>null),
  cm({action:'query',generator:'search',gsrnamespace:6,gsrlimit:40,gsrsearch:`incategory:"Featured pictures of ${title}|Quality images of ${title}|Valued images of ${title}"`,...IIP}),
  UK?get('https://api.unsplash.com/search/photos?'+qs({query:unsplashQ,orientation:'landscape',per_page:30,content_filter:'high'}),{Authorization:'Client-ID '+UK}):Promise.resolve(null),
  big?Promise.resolve(null):sp(`SELECT ?pLabel ?d (SAMPLE(?img) AS ?im) ?sl WHERE{?p wdt:P19 wd:${Q};wikibase:sitelinks ?sl.OPTIONAL{?p schema:description ?d.FILTER(LANG(?d)="en")}OPTIONAL{?p wdt:P18 ?img}SERVICE wikibase:label{bd:serviceParam wikibase:language "en".}}GROUP BY ?pLabel ?d ?sl ORDER BY DESC(?sl) LIMIT 12`),
  big?Promise.resolve(null):sp(`SELECT ?fLabel (MIN(?y) AS ?yr) (SAMPLE(?img) AS ?im) (MAX(?sl) AS ?s) WHERE{{?f wdt:P915 wd:${Q}}UNION{?f wdt:P840 wd:${Q}}?f wikibase:sitelinks ?sl.OPTIONAL{?f wdt:P577 ?d.BIND(YEAR(?d) AS ?y)}OPTIONAL{?f wdt:P3383 ?img}SERVICE wikibase:label{bd:serviceParam wikibase:language "en".}}GROUP BY ?fLabel ORDER BY DESC(?s) LIMIT 12`),
  climate(cLat,cLon),
  (async()=>{const ids=[...cid(ent,'P36'),...cid(ent,'P38'),...cid(ent,'P421'),...(loc?.langs||[]).map(x=>x.id)];return ids.length?wd(ids,'labels|claims','en'):{}})()];
 const ok=r=>r.status==='fulfilled'?r.value:null;
 const [art,att,geo,dcat,feat,uns,ppl,fil,clim,lab]=(await Promise.allSettled(T)).map(ok);
 if(!art)throw Error('could not read the article');
 const pg=art.query.pages[0],ext=pg.extract||sum.extract,S=secs(ext),skip=/see also|references|external|notes|further|bibliograph|gallery|sister|twin|footnote/i;
 const lead=S[0]?.n==='Lead'?clip(S[0].p,1500):[sum.extract],rest=S.filter(x=>x.n!=='Lead'&&!skip.test(x.n));
 const pref=/cultur|cuisine|food|festival|economy|education|transport|geograph|demograph|tourism|religion|architecture|sport|landmark|attraction|etymolog|climate/i;
 const chap=[...rest.filter(x=>pref.test(x.n)),...rest.filter(x=>!pref.test(x.n)&&!/histor/i.test(x.n))].slice(0,6).map(x=>({n:x.n,p:clip(x.p,1500)}));
 const hist=S.filter(x=>/histor|ancient|medieval|colonial|modern|independ|empire|dynast|period|century/i.test(x.n)||x.n==='Lead').map(x=>x.p.join(' ')).join(' ');
 /* ---- important places: UNESCO / tourist attractions (Wikidata) + nearby articles, ranked by real reader attention (Wikipedia page views) ---- */
 step('Ranking places by importance');
 const cand=new Map();const addT=(t,co)=>{if(!t||/^(List|Category|Outline)\b/.test(t)||t===sum.title)return;if(!cand.has(t))cand.set(t,co||null)};
 (att||[]).forEach(r=>{try{addT(decodeURIComponent(r.art.value.split('/wiki/')[1]).replace(/_/g,' '),r.co?.value)}catch(e){}});
 (geo?.query?.geosearch||[]).forEach(g=>addT(g.title));
 const titles=[...cand.keys()],PL=[];
 for(let i=0;i<titles.length;i+=20){try{const j=await wp({action:'query',titles:titles.slice(i,i+20).join('|'),redirects:1,prop:'extracts|pageimages|pageviews|coordinates|pageprops',ppprop:'wikibase_item',exintro:1,explaintext:1,exsentences:4,exlimit:20,piprop:'thumbnail|name',pithumbsize:1600,pilimit:20,pvipdays:60,colimit:20});PL.push(...(j.query?.pages||[]))}catch(e){}}
 let places=PL.filter(p=>p.thumbnail&&p.pageimage&&p.coordinates?.[0]&&(p.extract||'').length>90&&p.title!==sum.title&&/\.(jpe?g|png)$/i.test(p.pageimage)&&!BADT.test(p.pageimage.replace(/_/g,' ')));
 places.forEach(p=>{p.views=Object.values(p.pageviews||{}).reduce((a,v)=>a+(v||0),0)});
 places=places.sort((a,b)=>b.views-a.views).slice(0,big?9:8);
 const pEnt=await wd(places.map(p=>p.pageprops?.wikibase_item),'claims|labels|sitelinks',loc?.code&&loc.code!=='en'?`en|${loc.code}`:'en',loc?.base&&loc.code!=='en'?{sitefilter:loc.base+'wiki'}:{}).catch(()=>({}));
 const pInfo=await infoOf(places.map(p=>'File:'+p.pageimage.replace(/_/g,' ')),'Wikimedia Commons',70);const pMap=new Map(pInfo.map(i=>[i.t,i]));
 const pl=places.map(p=>{const e=pEnt[p.pageprops?.wikibase_item],ii=pMap.get(p.pageimage.replace(/_/g,' '));const im=ii&&keepPlace(ii)?ii:{t:p.pageimage,u:p.thumbnail.source,w:p.thumbnail.width,h:p.thumbnail.height,ar:p.thumbnail.width/p.thumbnail.height,by:'',cap:'',src:'Wikimedia Commons',q:60};
  return{title:p.title,native:loc?.code&&loc.code!=='en'?(e?.labels?.[loc.code]?.value||e?.labels?.[loc.base]?.value||null):null,wtitle:e?.sitelinks?.[(loc?.base||'')+'wiki']?.title,cat:cl(e,'P373')[0],extract:p.extract,lat:p.coordinates[0].lat,lon:p.coordinates[0].lon,views:p.views,im:[im],extras:[],url:'https://en.wikipedia.org/wiki/'+encodeURIComponent(p.title.replace(/ /g,'_'))}});
 function keepPlace(i){return i.w>=800&&!BADC.test(i.cats||'')}
 /* extra photographs of each place from its own Commons category, plus the place's own-language blurb */
 await Promise.allSettled(pl.map(async p=>{const jobs=[];
  if(p.cat)jobs.push(cm({action:'query',generator:'categorymembers',gcmtitle:'Category:'+p.cat,gcmtype:'file',gcmlimit:40,...IIP}).then(j=>{p.extras=fromPages(j,'Wikimedia Commons',60).filter(i=>keep(i)&&i.u!==p.im[0].u).sort((a,b)=>b.w*b.h-a.w*a.h).slice(0,4)}));
  if(p.wtitle&&loc?.base)jobs.push(get(`https://${loc.base}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(p.wtitle)}`).then(j=>{p.local=firstSent(j.extract,150)}));
  await Promise.allSettled(jobs)}));
 /* ---- photo pool for the destination: article photos, Commons featured/quality, Unsplash ---- */
 const pool=[];
 const artFiles=(pg.images||[]).map(i=>i.title).filter(t=>/\.(jpe?g)$/i.test(t)&&!BADT.test(t.replace(/_/g,' ')));
 const artImgs=await infoOf(artFiles.slice(0,70),'Wikimedia Commons',80);artImgs.filter(keep).forEach((i,k)=>{i.q=80+Math.max(0,10-k*.4);if(pg.pageimage&&i.t.replace(/ /g,'_')===pg.pageimage)i.q+=12;pool.push(i)});
 fromPagesSafe(feat).filter(keep).forEach(i=>{i.q=92;pool.push(i)});
 (dcat?.query?fromPages(dcat,'Wikimedia Commons',70):[]).filter(keep).sort((a,b)=>b.w*b.h-a.w*a.h).slice(0,24).forEach(i=>{i.q=70;pool.push(i)});
 function fromPagesSafe(j){return j&&j.query?fromPages(j,'Wikimedia Commons',92):[]}
 (uns?.results||[]).filter(r=>r.width>=2400&&!BADT.test((r.alt_description||'')+' '+(r.description||''))).forEach((r,k)=>{const utm='?utm_source=atlas_magazine&utm_medium=referral';pool.push({t:'unsplash-'+r.id,u:r.urls.raw+(r.urls.raw.includes('?')?'&':'?')+'w=1920&q=80&fm=jpg&fit=max',w:r.width,h:r.height,ar:r.width/r.height,by:r.user?.name||'',lic:'Unsplash licence',cap:cleanCap(r.alt_description||r.description||''),cats:'',pg:(r.links?.html||'https://unsplash.com')+utm,src:'Unsplash',dl:r.links?.download_location,q:100-k*.5})});
 pl.forEach(p=>p.extras.forEach(i=>pool.push({...i,q:55})));
 const seenU=new Set(pl.map(p=>p.im[0].u));const pool2=pool.filter(i=>{if(seenU.has(i.u))return false;seenU.add(i.u);return true});
 pool2.forEach(i=>i.q+=Math.min(8,i.w/800));pool2.sort((a,b)=>b.q-a.q);
 /* cover: the best wide, high-resolution photo of the destination itself */
 let cover=pool2.find(i=>i.ar>=1.4&&i.w>=1800&&i.q>=80)||pool2.find(i=>i.ar>=1.3&&i.w>=1400)||pool2[0]||(pl[0]&&pl[0].im[0]);
 if(!cover)throw Error('no suitable photographs found for this place');
 const poolF=pool2.filter(i=>i!==cover);
 /* people, films, languages */
 const fp=u=>fpath(u);
 const people=(ppl||[]).map(b=>({n:b.pLabel.value,d:b.d?.value||'',im:fp(b.im),sl:+b.sl.value})).filter(p=>!/^Q\d+$/.test(p.n)).sort((a,b)=>(!!b.im-!!a.im)||b.sl-a.sl);
 const films=(fil||[]).map(b=>({n:b.fLabel.value,y:b.yr?.value,im:fp(b.im)})).filter(f=>!/^Q\d+$/.test(f.n));
 const langs=(loc?.langs||[]).map(x=>({en:x.en,nat:x.nat||lab?.[x.id]&&cl(lab[x.id],'P1705')[0]?.text||null,code:x.code})).filter(x=>x.en);
 /* facts */
 const lb=id=>lab?.[id]?.labels?.en?.value,fx=[],popV=latestQ(ent,'P1082'),elV=latestQ(ent,'P2044');
 if(capQ&&lb(capQ))fx.push(['Capital',lb(capQ)]);
 if(popV)fx.push(['Population',Math.round(+popV.amount).toLocaleString('en')]);
 if(area)fx.push(['Area',Math.round(area).toLocaleString('en')+' km²']);
 if(elV&&UNIT[(elV.unit||'').split('/').pop()]===1)fx.push(['Elevation',Math.round(+elV.amount)+' m']);
 const cu=cid(ent,'P38').map(lb).filter(Boolean)[0];if(cu)fx.push(['Currency',cu]);
 const tz=cid(ent,'P421').map(lb).filter(Boolean)[0];if(tz)fx.push(['Time zone',tz]);
 fx.push(['Coordinates',lat.toFixed(2)+'°, '+lon.toFixed(2)+'°']);
 if(langs.length)fx.push(['Languages',langs.map(l=>l.en).join(', ')]);
 /* local-language lead */
 let localLead=null;if(loc?.wtitle&&loc.base){try{const j=await get(`https://${loc.base}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(loc.wtitle)}`);localLead=firstSent(j.extract,560)}catch(e){}}
 const natStrs=[loc?.native,localLead,...pl.flatMap(p=>[p.native,p.local]),...langs.map(l=>l.nat)];

 /* Unsplash download tracking (required by the Unsplash API guidelines), done server-side so the key stays private */
 if(UK)[cover,...pl.flatMap(p=>p.im),...poolF].filter(i=>i.src==='Unsplash'&&i.dl&&i.dl.startsWith('https://api.unsplash.com/')).slice(0,12).forEach(i=>fetch(i.dl,{headers:{Authorization:'Client-ID '+UK,'Accept-Version':'v1'}}).catch(()=>0));
 /* the browser does not need the tracking URLs */
 [cover,...pl.flatMap(p=>[...p.im,...p.extras]),...poolF].forEach(i=>{if(i)delete i.dl});
 return{title:sum.title,desc:sum.description||'',url:sum.content_urls?.desktop?.page||'',lat,lon,big,native:loc?.native||null,code:loc?.code||'en',localLead,lead,chap,tl:timeline(hist),cover,places:pl,pool:poolF,people,films,langs,facts:fx,clim,climAt:cap?.name||null,nat:natStrs.filter(Boolean)};
}

module.exports = { build };
