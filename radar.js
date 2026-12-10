const el = id => document.getElementById(id);
const archive = new Map();
const local = JSON.parse(localStorage.getItem('radar-records') || '[]');
const datasets = new Set(JSON.parse(localStorage.getItem('radar-datasets') || '[]'));
let kind = new URLSearchParams(location.search).get('tur')==='reklam' ? 'Reklam' : 'Paylaşım';
let requestedPlatform = new URLSearchParams(location.search).get('platform') || '';
let mediaObserver;
const placements = {AUDIENCE_NETWORK:'Meta Audience Network (iş ortağı uygulamalar)',MESSENGER:'Messenger'};
const platformNames = {TIKTOK:'TikTok',INSTAGRAM:'Instagram',FACEBOOK:'Facebook',X:'X',...placements};
const trackedBrands = ['Free Luma','Lumiira','Tap To Pray','Yappy','ZOX'];
const isTracked = brand => trackedBrands.some(name=>name.toLocaleLowerCase('tr-TR')===String(brand||'').toLocaleLowerCase('tr-TR'));
const isRelatedProduct = r => /bracelet|wristband|bangle|armband|bileklik|braccialetto|prayer rope|rosary/i.test(String(r.title||'')) || ['武汉江珞贸易有限公司','Monastery Blessing'].includes(r.brand);
const readableBrand = r => /^\d{12,22}$/.test(String(r.brand||'')) ? (r.paidBy && !/^\d{12,22}$/.test(String(r.paidBy)) ? r.paidBy : 'Reklamveren '+String(r.brand).slice(-6)) : (r.brand || r.brandName || r.ownerUsername || r.authorMeta?.name || r.author?.userName || r.pageName || 'Hesap belirtilmedi');
const num = value => value == null || value === '' || !Number.isFinite(Number(value)) || Number(value)<0 ? null : Number(value);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function url(value){
  try {const u=new URL(value);return ['http:','https:'].includes(u.protocol)?u.href:null;}catch{return null;}
}
function tiktokMedia(value){
  const link=url(value);
  if(!link)return null;
  const parsed=new URL(link);
  const allowed=/(?:^|\.)(?:tiktokcdn(?:-us|-eu)?\.com|tiktokv\.com|byteoversea\.com)$/.test(parsed.hostname)
    || parsed.hostname==='library.tiktok.com'&&parsed.pathname.startsWith('/api/');
  return parsed.protocol==='https:'&&allowed?parsed.href:null;
}
function normalize(r){
  const safeTopAdId = typeof r.adId==='number' && !Number.isSafeInteger(r.adId) ? '' : String(r.adId ?? '');
  const topAdUrl = /^\d{12,22}$/.test(safeTopAdId) && (r.brandName||r.adTitle)
    ? 'https://ads.tiktok.com/business/creativecenter/topads/'+safeTopAdId+'/pc/en' : '';
  const link=url(r.url || r.ad_snapshot_url || r.adArchiveUrl || (r.adArchiveID && "https://www.facebook.com/ads/library/?id="+encodeURIComponent(r.adArchiveID)) || topAdUrl || r.webVideoUrl || r.postUrl || r.tweetUrl || r.permalink);
  if(!link)return null;
  const parsed=new URL(link);
  const host=parsed.hostname.replace(/^(www|m|vm|vt)\./,'');
  const isTopAd=host==='ads.tiktok.com'&&/^\/business\/creativecenter\/topads\/\d+\//.test(parsed.pathname);
  const isTikTokAd=isTopAd||(host==='library.tiktok.com'&&/^\/ads\//.test(parsed.pathname));
  const isAd=r.kind==='Reklam'||isTikTokAd||(host==='facebook.com'&&/^\/ads\/library(?:\/|$)/.test(parsed.pathname));
  const instagramPost = /^\/(reels?|p|tv)\/([\w-]+)\/?$/.exec(parsed.pathname);
  if(host==='instagram.com' && instagramPost){
    parsed.hostname='www.instagram.com';
    parsed.pathname='/'+instagramPost[1].replace(/^reels$/,'reel')+'/'+instagramPost[2]+'/';
    parsed.search='';
    parsed.hash='';
  }
  if(host==='tiktok.com' && /\/@[^/]+\/(video|photo)\/\d+/.test(parsed.pathname)){
    parsed.hostname='www.tiktok.com';
    parsed.search='';
    parsed.hash='';
    parsed.pathname=parsed.pathname.replace(/\/$/,'');
  }
  return {url:parsed.href,brand:readableBrand(r),
    platform:isTikTokAd?'TikTok':r.platform || ({'x.com':'X','twitter.com':'X','instagram.com':'Instagram','tiktok.com':'TikTok','facebook.com':'Facebook'}[host] || host),
    title:r.title || r.adTitle || r.caption || r.text || r.description || '', kind:isAd?'Reklam':'Paylaşım',date:String(r.date || r.timestamp || r.createTimeISO || '').slice(0,10),
    observed:r.observed || '',reach:num(r.reach),reachLabel:String(r.reachLabel || ''),market:r.market,searchQueries:Array.isArray(r.searchQueries)?r.searchQueries.filter(x=>typeof x==='string'):[], views:num(r.views ?? r.playCount ?? r.videoPlayCount ?? r.viewCount ?? r.view_count),
    objective:r.objective || '',callToAction:r.callToAction || '',paidBy:r.paidBy || '',status:r.status || '',statusStatement:r.statusStatement || '',landingPage:url(r.landingPage),
    firstShown:r.firstShown || '',lastShown:r.lastShown || '',advertiserBusinessId:String(r.advertiserBusinessId || ''),advertiserCountry:r.advertiserCountry || '',advertiserProfile:url(r.advertiserProfile),advertiserFollowers:num(r.advertiserFollowers),targeting:r.targeting&&typeof r.targeting==='object'?r.targeting:null,targetedUsers:r.targetedUsers || '',reachByCountry:r.reachByCountry&&typeof r.reachByCountry==='object'?r.reachByCountry:null,videoUrls:Array.isArray(r.videoUrls)?r.videoUrls:[],imageUrls:Array.isArray(r.imageUrls)?r.imageUrls:[],
    viewsApproximate:r.viewsApproximate===true,reachApproximate:r.reachApproximate===true,
    viewsObserved:r.viewsObserved || '',viewsSource:r.viewsSource || '',viewsSourceUrl:url(r.viewsSourceUrl),
    metricSource:r.metricSource || (isTopAd?'TikTok Creative Center · Top Ads':isTikTokAd?'TikTok Reklam Kütüphanesi':isAd&&r.observed?'Meta Reklam Kütüphanesi':''),
    metricSourceUrl:url(r.metricSourceUrl),
    likes:num(r.likes ?? r.likesCount ?? r.diggCount ?? r.likeCount),comments:num(r.comments ?? r.commentsCount ?? r.commentCount ?? r.replyCount),shares:num(r.shares ?? r.shareCount ?? r.retweetCount),
    days:num(r.days),archiveReuse:num(r.archiveReuse),ctrPercent:num(r.ctrPercent),cvrPercent:num(r.cvrPercent),
    previewTile:Array.isArray(r.previewTile)&&r.previewTile.length===3&&r.previewTile.every((n,i)=>Number.isInteger(n)&&n>=0&&n<[3,4,6][i])?r.previewTile:null,
    remoteVideo:isTikTokAd?tiktokMedia(r.remoteVideo):null,remoteImage:isTikTokAd?tiktokMedia(r.remoteImage):null,
    conversions:r.conversionSource?num(r.conversions):null,conversionSource:String(r.conversionSource || ''),media:(Array.isArray(r.media)?r.media:[]).filter(x=>/^\/artifacts\/reklam-arsivi\/2026-11-21\/medya\/[\w-]+\/[\da-f]+\.(jpg|mp4|webp|png)$/.test(x))};
}
function reachFloor(r){
  if(r.reach!=null)return r.reach;
  const match=String(r.reachLabel||'').match(/^(\d+(?:\.\d+)?)([KMB]?)-/i);
  if(!match)return null;
  return Math.round(Number(match[1])*({K:1e3,M:1e6,B:1e9}[match[2].toUpperCase()]||1));
}
function score(r,key){
  if(key==='reach')return reachFloor(r);
  if(key==='engagement'){const ns=[r.likes,r.comments,r.shares].filter(n=>n!=null);return ns.length?ns.reduce((a,b)=>a+b,0):null;}
  if(key==='ctr')return r.ctrPercent;
  if(key==='cvr')return r.cvrPercent;
  if(key==='review')return (isTracked(r.brand)?100:0)+(reachFloor(r)!=null?Math.min(30,Math.log10(reachFloor(r)+1)*5):0)+(r.days!=null?Math.min(20,r.days/7):0)+(r.remoteVideo?5:0);
  return key==='date'?(Date.parse(r.date)||0):r[key];
}
function fill(id,values){
  const select=el(id), prior=select.value;
  select.replaceChildren(new Option('Tümü',''),...Array.from(values).sort().map(x=>new Option((id==='platform'&&platformNames[x])||x,x)));
  if(values.has(prior))select.value=prior;
}
function platforms(r){return String(r.platform).split(' / ').map(s=>s.trim().toUpperCase());}
function findMediaReuse(ads){
  const byMedia=new Map();
  for(const ad of ads)for(const file of ad.media){
    const key=JSON.stringify([ad.brand,file]);
    if(!byMedia.has(key))byMedia.set(key,new Set());
    byMedia.get(key).add(ad.url);
  }
  for(const ad of ads){
    const related=new Set();
    for(const file of ad.media)for(const link of byMedia.get(JSON.stringify([ad.brand,file])))related.add(link);
    ad.reuse=related.size>1?related.size:ad.archiveReuse;
  }
}
function previewMarkup(record){
  const video=record.media.find(x=>x.endsWith('.mp4'))||record.remoteVideo;
  const image=record.media.find(x=>!x.endsWith('.mp4'))||record.remoteImage;
  if(video)return '<video controls playsinline preload="none" data-media="'+esc(video)+'"></video>';
  if(image)return '<img loading="lazy" alt="'+esc(record.brand)+' içerik görseli" src="'+esc(image)+'">';
  if(record.previewTile){
    const [sheet,column,row]=record.previewTile;
    const style=`--ad-sheet:url(./ad-previews-${sheet}.jpg);--ad-col:${column*100/3}%;--ad-row:${row*20}%`;
    return '<a class="ad-preview" style="'+style+'" href="'+esc(record.url)+'" target="_blank" rel="noopener noreferrer" aria-label="'+esc(record.brand)+' reklamını Meta’da aç"><span>Meta’da izle ↗</span></a>';
  }
  const tiktok=/^https:\/\/www\.tiktok\.com\/@[^/]+\/(?:video|photo)\/(\d+)$/.exec(record.url);
  const instagram=/^https:\/\/www\.instagram\.com\/(?:reel|p|tv)\/[\w-]+\/$/.test(record.url);
  const facebook=record.kind==='Paylaşım'&&/^https:\/\/(?:www\.|m\.)?facebook\.com\/(?:.*\/videos\/|reel\/|watch\/)/.test(record.url);
  const embed=tiktok?'https://www.tiktok.com/player/v1/'+tiktok[1]+'?autoplay=0'
    :instagram?record.url+'embed/'
    :facebook?'https://www.facebook.com/plugins/video.php?show_text=false&href='+encodeURIComponent(record.url):'';
  return embed?'<iframe title="'+esc(record.brand)+' video önizlemesi" data-media="'+esc(embed)+'" allowfullscreen></iframe>':'';
}
function observePreviews(){
  mediaObserver?.disconnect();
  function load(node){
    node.src=node.dataset.media;
    if(node instanceof HTMLVideoElement)node.preload='auto';
  }
  mediaObserver=new IntersectionObserver(entries=>{
    for(const {target,isIntersecting} of entries){
      if(!isIntersecting)continue;
      load(target);
      mediaObserver.unobserve(target);
    }
  },{rootMargin:'100px'});
  for(const node of el('feed').querySelectorAll('[data-media]'))mediaObserver.observe(node);
}
function render(){
  const all=[...archive.values()];
  const ads=all.filter(r=>r.kind==='Reklam');
  const posts=all.filter(r=>r.kind==='Paylaşım');
  findMediaReuse(ads);
  el('coverage').textContent=ads.length+' reklam · '+ads.filter(r=>r.reach!=null||r.reachLabel).length+' erişim değeri/aralığı / '+posts.length+' paylaşım · '+posts.filter(r=>r.views!=null).length+' izlenme ölçümü';
  const tiktokAds=ads.filter(r=>platforms(r).includes('TIKTOK')).length;
  const tiktokPosts=posts.filter(r=>platforms(r).includes('TIKTOK')).length;
  el('adCoverage').textContent=`TikTok: ${tiktokAds} reklam · ${tiktokPosts} paylaşım. Kaynaklı reklam dönüşümü: ${ads.filter(r=>r.conversions!=null).length} kayıt.`;
  el('researchGuidance').textContent=kind==='Reklam'
    ? 'Aynı pazarda erişimi karşılaştır. Ölçüm yoksa görülen tarih aralığına ve aynı medyanın kaç reklamda kullanıldığına bak. Bu sinyaller test adayı seçmeye yarar.'
    : 'Aynı rakibin aynı platformdaki videolarını izlenme ve kayıtlı etkileşimle karşılaştır. En iyi örneklerden açılış cümlesini ve ürünün ilk gösterildiği anı çıkar.';
  const category=kind==='Paylaşım'?posts:ads;
  fill('brand',new Set(category.map(r=>r.brand)));
  fill('platform',new Set(['TIKTOK','INSTAGRAM','FACEBOOK',...(kind==='Paylaşım'?['X']:[]),...category.flatMap(platforms)]));
  if(requestedPlatform){el('platform').value=requestedPlatform;requestedPlatform='';}
  const key=el('order').value,brand=el('brand').value,platform=el('platform').value,scope=el('scope').value;
  const filtered=category.filter(r=>(!brand||r.brand===brand)&&(!platform||platforms(r).includes(platform))&&(kind==='Paylaşım'||!scope||scope==='all'||(scope==='tracked'?isTracked(r.brand):scope==='related'?isTracked(r.brand)||isRelatedProduct(r):!isTracked(r.brand)&&isRelatedProduct(r))));
  const hasMetric = r => key==='date'||(key==='review'?(r.reach!=null||!!r.reachLabel||r.views!=null||r.likes!=null):score(r,key)!=null);
  const measured=filtered.filter(hasMetric).length;
  const rows=(el('measuredOnly').checked?filtered.filter(hasMetric):filtered).sort((a,b)=>(score(b,key)??-1)-(score(a,key)??-1));
  el('total').textContent=measured===filtered.length ? rows.length+' içerik' : rows.length+' içerik · '+measured+' ölçümlü';
  el('feed').innerHTML=rows.map(r=>{
    const preview=previewMarkup(r);
    const metrics=(r.kind==='Reklam'?[['Erişim',r.reach],['İzlenme',r.views],['Kayıtlı etkileşim',score(r,'engagement')]]:[['İzlenme',r.views],['Kayıtlı etkileşim',score(r,'engagement')],['Erişim',r.reach]]).filter(([,n],i)=>n!=null||i===0);
    if(r.ctrPercent!=null)metrics.push(['CTR',r.ctrPercent]);
    if(r.cvrPercent!=null)metrics.push(['CVR',r.cvrPercent]);
    if(r.conversions!=null)metrics.push(['Dönüşüm',r.conversions]);
    const grid=metrics.map(([label,n])=>'<div class="'+(n==null&&!(label==='Erişim'&&r.reachLabel)?'unknown':'')+'"><dt>'+label+'</dt><dd>'+ (n==null?(label==='Erişim'&&r.reachLabel?esc(r.reachLabel)+' aralığı':'Ölçüm yok'):((label==='İzlenme'&&r.viewsApproximate)||(label==='Erişim'&&r.reachApproximate)?'≈ ':'')+(['CTR','CVR'].includes(label)?'%':'')+n.toLocaleString('tr-TR'))+'</dd></div>').join('');
    const source=platforms(r).map(p=>platformNames[p]||p).join(' · ');
    const edit=r.kind==='Paylaşım'?'<button data-edit="'+esc(r.url)+'">Ölçüm gir</button>':'';
    const provenance=r.metricSourceUrl?'<a target="_blank" rel="noopener" href="'+esc(r.metricSourceUrl)+'">'+esc(r.metricSource)+'</a>':esc(r.metricSource);
    const viewsProvenance=r.viewsSourceUrl?'<small>İzlenme: <a target="_blank" rel="noopener" href="'+esc(r.viewsSourceUrl)+'">'+esc(r.viewsSource)+'</a> · '+esc(r.viewsObserved)+'</small>':'';
    const signals=[r.days!=null&&`${r.days} gün görülen tarih aralığı`,r.reuse&&`Aynı medya ${r.reuse} reklamda`].filter(Boolean).join(' · ');
    const adInfo=[r.objective&&'Hedef: '+r.objective,r.callToAction&&'Buton: '+r.callToAction,r.paidBy&&'Ödeyen: '+r.paidBy,r.status&&'Durum: '+r.status].filter(Boolean).join(' · ');
    const landing=r.landingPage?'<a target="_blank" rel="noopener noreferrer" href="'+esc(r.landingPage)+'">Reklamın yönlendirdiği sayfa ↗</a>':'';
    const badge=isTracked(r.brand)?'<strong class="ad-badge">Takip edilen rakip</strong>':isRelatedProduct(r)?'<strong class="ad-badge secondary">Benzer ürün · marka doğrulanmadı</strong>':'<strong class="ad-badge secondary">Arama sonucu · ilgisi doğrulanmadı</strong>';
    const queryInfo=r.searchQueries.length?'<small>Arama: '+esc(r.searchQueries.join(', '))+'</small>':'';
    const target=r.targeting||{};const targetCountries=Array.isArray(target.country)?target.country.join(', '):r.market||'';
    const ages=target.age&&typeof target.age==='object'?Object.entries(target.age).filter(([,yes])=>yes).map(([age])=>age).join(', '):'';
    const genders=target.gender&&typeof target.gender==='object'?Object.entries(target.gender).filter(([,yes])=>yes).map(([gender])=>gender).join(', '):'';
    const reachCountries=r.reachByCountry?Object.entries(r.reachByCountry).map(([country,count])=>country+': '+count).join(' · '):'';
    const detailRows=[['İlk gösterim',r.firstShown||r.date],['Son gösterim',r.lastShown],['Hedef ülkeler',targetCountries],['Hedef kitle büyüklüğü',r.targetedUsers],['Yaş',ages],['Cinsiyet',genders],['İlgi alanı',target.interest],['Erişim / ülke',reachCountries],['Reklamveren ID',r.advertiserBusinessId],['Reklamveren ülkesi',r.advertiserCountry],['Takipçi',r.advertiserFollowers?.toLocaleString('tr-TR')],['Video varyantı',r.videoUrls.length||''],['Görsel varyantı',r.imageUrls.length||'']].filter(([,value])=>value!==''&&value!=null);
    const detail=detailRows.length?'<details class="ad-details"><summary>Reklam verileri</summary><dl>'+detailRows.map(([label,value])=>'<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl></details>':'';
    const profile=r.advertiserProfile?'<a target="_blank" rel="noopener noreferrer" href="'+esc(r.advertiserProfile)+'">Reklamveren profili ↗</a>':'';
    return '<article>'+preview+'<small>'+esc(r.kind)+' · '+esc(source)+'</small>'+badge+'<h3>'+esc(r.brand)+'</h3><p>'+esc(r.title)+'</p><dl class="metric-grid">'+grid+'</dl>'+(signals?'<p class="research-signal">'+esc(signals)+'</p>':'')+(adInfo?'<small>'+esc(adInfo)+'</small>':'')+queryInfo+'<small>'+esc([r.market,r.date,r.observed&&"Ölçüm "+r.observed,r.conversionSource].filter(Boolean).join(' · '))+'</small><small>'+provenance+'</small>'+viewsProvenance+detail+'<div class="card-actions"><a target="_blank" rel="noopener" href="'+esc(r.url)+'">İçeriği aç ↗</a>'+landing+profile+edit+'</div></article>';
  }).join('')||(filtered.length?'<p>Bu içeriklerde seçilen ölçüm yok.</p>':kind==='Reklam'&&platform==='TIKTOK'?'<p>Bu filtrede TikTok reklam kaydı yok. Reklam API’sini bağlayabilir veya Top Ads verisi aktarabilirsin.</p>':'<p>Bu filtrelerde kayıt yok.</p>');
  observePreviews();
}
function merge(input){
  if(!Array.isArray(input))throw Error('Bir JSON kayıt listesi gerekli.');
  const saved=new Map(local.map(r=>[r.url,r]));
  let count=0;
  for(const raw of input){const r=normalize(raw);if(!r)continue;saved.set(r.url,r);count++;}
  const next=[...saved.values()];localStorage.setItem('radar-records',JSON.stringify(next));local.splice(0,local.length,...next);
  for(const r of next)archive.set(r.url,r);render();return count;
}
async function sync(id){
  el('notice').textContent='Veri kümesi okunuyor…';
  try{
    let offset=0,count=0;
    for(;;){const res=await fetch('https://api.apify.com/v2/datasets/'+encodeURIComponent(id)+'/items?clean=true&limit=250&offset='+offset);if(!res.ok)throw Error('Veri kümesi okunamadı ('+res.status+').');const page=await res.json();count+=merge(page);offset+=page.length;if(page.length<250)break;}
    datasets.add(id);localStorage.setItem('radar-datasets',JSON.stringify([...datasets]));drawSources();el('notice').textContent=count+' içerik işlendi.';
  }catch(e){el('notice').textContent=e.message;}
}
function drawSources(){el('connected').replaceChildren(...Array.from(datasets,id=>{const btn=document.createElement('button');btn.textContent=id+' · Yenile';btn.onclick=()=>sync(id);return btn;}));if(location.hostname==='localhost'||location.hostname==='127.0.0.1')showCollectors();}
el('connect').onsubmit=e=>{e.preventDefault();sync(el('dataset').value.trim());};
el('upload').onchange=async e=>{try{const parsed=JSON.parse(await e.target.files[0].text());el('notice').textContent=merge(parsed.ads||parsed.videos||parsed)+' içerik aktarıldı.';}catch(err){el('notice').textContent=err.message;}};
el('discover').onsubmit=e=>{e.preventDefault();const q=el('query').value.trim(),s=encodeURIComponent(q);
  const links={'Meta reklamları':'https://www.facebook.com/ads/library/?active_status=all&ad_type=all&country=ALL&q='+s,'TikTok':'https://www.tiktok.com/search?q='+s,'Instagram':'https://www.instagram.com/explore/search/keyword/?q='+s,'X':'https://x.com/search?q='+s,'Facebook':'https://www.facebook.com/search/posts/?q='+s};
  el('sources').replaceChildren(...Object.entries(links).map(([name,href])=>{const a=document.createElement('a');a.textContent=name+' ↗';a.href=href;a.target='_blank';a.rel='noopener';return a;}));
  const match=[...el('brand').options].find(o=>o.value.toLowerCase()===q.toLowerCase());el('brand').value=match?.value||'';render();};
for(const id of ['brand','platform','scope','order','measuredOnly'])el(id).onchange=render;
function syncKind(){
  for(const tab of document.querySelectorAll('[data-kind]'))tab.setAttribute('aria-pressed',String(kind===tab.dataset.kind));
  el('order').value=kind==='Paylaşım'?'views':'review';
  el('measuredOnly').checked=false;
}
syncKind();
for(const button of document.querySelectorAll('[data-kind]'))button.onclick=()=>{
  if(kind===button.dataset.kind)return;
  kind=button.dataset.kind;
  history.replaceState(null,'',kind==='Reklam'?'?tur=reklam':'?tur=paylasim');
  syncKind();
  render();
};
function openPost(record={}){
  const form=el('postForm');
  form.reset();
  form.elements.url.readOnly=Boolean(record.url);
  for(const input of form.querySelectorAll('input[name]'))input.value=record[input.name]??'';
  el('postError').textContent='';
  el('postDialog').showModal();
}
el('addPost').onclick=()=>openPost();
el('cancelPost').onclick=()=>el('postDialog').close();
el('feed').onclick=event=>{
  const edit=event.target.closest('[data-edit]');
  if(edit)openPost(archive.get(edit.dataset.edit));
};
el('postForm').onsubmit=event=>{
  event.preventDefault();
  try{
    const data=Object.fromEntries(new FormData(event.target));
    const sample=normalize(data);
    if(!sample || !['TikTok','Instagram','Facebook','X'].includes(sample.platform))throw Error('Bir TikTok, Instagram, Facebook veya X paylaşım bağlantısı gir.');
    const prior=archive.get(sample.url);
    if(prior?.kind==='Reklam')throw Error('Bu bağlantı arşivde reklam olarak kayıtlı.');
    const measured=['views','reach','likes','comments','shares'].some(key=>data[key]!=='');
    if(measured&&!data.observed)data.observed=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Istanbul'}).format(new Date());
    merge([{...prior,...data,kind:'Paylaşım',metricSource:measured?'Elle girilen ölçüm':'',metricSourceUrl:null,viewsApproximate:false}]);
    el('postDialog').close();
    el('notice').textContent='Paylaşım kaydedildi.';
  }catch(error){el('postError').textContent=error.message;}
};
(async()=>{try{const res=await fetch('archive.json');if(!res.ok)throw Error();const rows=await res.json();
  const bookmarks=JSON.parse(localStorage.getItem('duamatik-creative-vault-v1')||'null') ?? await (await fetch('reels.json')).json();
  const [snapshot, live, instagramViews, tiktokAds]=await Promise.all(['social-snapshot.json','social-live.json','instagram-reel-views.json','ads-tiktok-api.json'].map(path=>
    fetch(path).then(response=>response.ok?response.json():[]).catch(()=>[])
  ));
  for(const input of [rows,bookmarks,snapshot,live,tiktokAds,local])for(const raw of input){
    const r=normalize(raw);
    if(!r)continue;
    const prior=archive.get(r.url);
    if(input===live && prior?.views!=null && (r.views==null || (prior.observed && r.observed<prior.observed)))continue;
    archive.set(r.url,prior?.media.length&&!r.media.length&&r.kind==='Reklam'?{...r,media:prior.media}:r);
  }
  for(const raw of instagramViews){
    const r=normalize(raw);
    if(!r)continue;
    const prior=archive.get(r.url);
    if(prior?.views!=null && (prior.viewsObserved||prior.observed)>=r.viewsObserved)continue;
    archive.set(r.url,{...(prior||r),brand:r.brand,title:prior?.title||r.title,views:r.views,viewsApproximate:r.viewsApproximate,
      viewsObserved:r.viewsObserved,viewsSource:r.viewsSource,viewsSourceUrl:r.viewsSourceUrl});
  }
  render();drawSources();
}catch{el('notice').textContent='Arşiv yüklenemedi. Sayfayı yerel sunucudan aç.';}})();
async function showCollectors(){
  const area=el('connected');
  try{
    const response=await fetch('/api/radar/tasks');
    if(!response.ok)return;
    const {tasks}=await response.json();
    for(const task of tasks){
      const btn=document.createElement('button');
      btn.textContent=task+' · Hesapları tara';
      btn.onclick=async()=>{
        btn.disabled=true;
        try{
          el('notice').textContent='Takip edilen hesaplar taranıyor…';
          const result=await fetch('/api/radar/collect/'+task,{method:'POST',headers:{'X-Radar-Action':'collect'}});
          const data=await result.json();
          if(!result.ok)throw Error(data.error);
          el('notice').textContent=merge(data.map(row=>task==='ads'?{...row,kind:'Reklam'}:row))+' içerik işlendi.';
        }catch(e){el('notice').textContent=e.message;}finally{btn.disabled=false;}
      };
      area.append(btn);
    }
  }catch{}
}







