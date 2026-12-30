#!/usr/bin/env python3
"""Build the private, standalone Bubu's Boutique site from authorised local source.

Usage: python3 build_local.py /path/to/original /path/to/new-output
Keep the original and the build output outside this public repository.
The adjacent index.html holds the artwork from the original concept.
Only the matching local source revision is supported. Mismatches stop before
processing to prevent unintended inclusion of sample records or server integrations.
"""
import base64,hashlib,sys
from pathlib import Path
import re,colorsys,shutil
if len(sys.argv)!=3: raise SystemExit(__doc__)
source=Path(sys.argv[1]).resolve()
D=Path(sys.argv[2]).resolve()
if source==D or source in D.parents or Path(__file__).resolve().parent in D.parents:raise SystemExit('Choose a separate output directory.')
inputs={'index.html': '1ea6a6d1f5c2ce10958350cd6f843dd5cec899dba2364f9dc2c6f6afed7f15fe', 'design/paperflow.css': 'd0303fb222ba94c7a16c6d9023e0e9f6ed58ffba96951e413159ec7395c2f1b7', 'design/paperflow.js': '86dc380ec85a91fa56adcdaecc336e9f6d695e8362642f505353c8c56420e01a', 'design/batch.css': 'ade0b9f71de9ed7e00bd14d561bced59a503f0833e8fd181c57ab801f2522282', 'bulk/bulk.css': 'ea9079c8cecde75c84281c5a791915167128823ea2c0cd085ca29f2c58106272', 'bulk/lightbox.js': '1bd2b043cbe50070f58a9fa251c891c3fa1f67d6c251dc22bce3e7db66814e95', 'bulk/cover-matcher.js': 'd2a245a3b6251bf618b34e8c8a0e6ee13e8e4a4313f11141b2a3217314bcf44b', 'bulk/scanner.js': '5d2b8ca57ad28772052fd711f868fd49586776e78f443a0833ae9f19ac5fa74c', 'bulk/inventory.js': 'ed953f04f8bec6e8971d1f4a8b2b57449b345698c432a92c6921e7dd3e4fbf78', 'bulk/migration.js': 'e28657af35e4cbd9a740ca2278c6ad32562dc80c7dd5a329894e3428d6bf01a1', 'bulk/storage.js': '936366bb18ca30b28fa4e9c4e75fb2dc610f6c67fd490fc976363d04c79a6707', 'bulk/grouping.js': 'cccda1b0a57392dfeaf5f4901dfeead716aa0355b43135b5e25a575e1ae7526e', 'bulk/ordering.js': '81cdf55aabe13187437e169b3c457feb5dee5c8502e54c78ac961b61ad5111ea', 'bulk/model.js': '4ed81f51b7e77b01648839ad58dcfa521823379d63a24eb8743aaec7df4914c9', 'bulk/editor.js': '58f56181af0c1106533484d5fe655527d969a2cbc17b64d4e2bba57a7143c548', 'bulk/index.js': 'c01e2bada4a24ee5c65bedefe2fd73436f19b558da5e9eb16fe4177c85ee75f3'}
for name,expected in inputs.items():
 if hashlib.sha256((source/name).read_bytes()).hexdigest()!=expected:raise SystemExit('Unsupported source version in '+name)
art=re.search(r'data:image/webp;base64,([A-Za-z0-9+/=]+)',Path(__file__).with_name('index.html').read_text()).group(1)
D.mkdir(parents=True,exist_ok=False)
lines=['']+(source/'index.html').read_text().split('\n')
def put(i,j,s=''):
 lines[i:j+1]=[s]+['']*(j-i)
put(1456,1458,'<link rel="stylesheet" href="bulk/bulk.css"><link rel="stylesheet" href="boutique.css">')
put(1492,1493)
put(1480,1485)
lines[1462]=re.sub('<button class="notification-trigger" id="openShippingMailbox".*?</button>','',lines[1462])
put(5811,5813,"const labelControl='';")
put(10843,10843)
put(11501,11523)
put(11544,11591)
put(11612,11612)
put(11890,11905,'async function checkIdentifierHealth(){return offlineOnly()}')
put(11967,12044,'async function screenEbayPhotos(){}')
put(16370,16604)
put(16989,16993)
put(1467,1467) if 'data-page="ebay"' in lines[1467] else None
lines[4]+='<meta name="robots" content="noindex"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'self\' \'unsafe-inline\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data: blob:; connect-src \'none\'; form-action \'none\'; base-uri \'none\'">'
lines[5]='<title>Bubu’s Boutique · Reselling</title><meta name="theme-color" content="#fff5f8">'
lines[1462]=lines[1462].replace('Stock<span class="pf-brand-accent">Flow','Bubu’s <span class="pf-brand-accent">Boutique')
lines[1495]="const KEY='bubu-local-ledger-v3';"
put(1496,1514,"const AIRTABLE_SALES=[], STOCK_IDENTIFIER_VERSION='',VINTED_DEFAULT_INSTRUCTIONS='',VINTED_DEFAULT_EXAMPLES='',EBAY_DEFAULT_INSTRUCTIONS='',EBAY_DEFAULT_EXAMPLES='';")
lines[1515]=lines[1515].replace('My Reselling Business','Bubu’s Boutique')
put(1560,1691,"function repairImportedStockSkus(data){return data} function repairNovemberSaleNumberGap(){return false} function migrateVintedWritingProfile(){} function applySalesHistoryReconciliation(x){return x}")
put(1716,1716,'return loadBoutique()')
lines[1718]="function loadBoutique(){\n const prior=JSON.parse(localStorage.getItem('bubu-shop-v2')||'null')||{items:JSON.parse(localStorage.getItem('bubu-shop-v1')||'null')?.map(x=>({...x,state:[1,2,3,5][x.state]}))||[]}\n const out=structuredClone(defaults)\n const own=prior.items.filter(x=>!x.demo)\n const moneyValue=n=>Math.round(+n||0)/100\n let items=own\n const ago=n=>{let d=new Date();d.setDate(d.getDate()-n);return dateNow(d)}\n const demo=!own.length&&!prior.expenses?.some(e=>!e.demo)&&!localStorage.getItem('bubu-shop-v2')&&!localStorage.getItem('bubu-shop-v1')\n if(demo){\n const products=['Pink knit cardigan','Vintage shoulder bag','Wide leg jeans','Cream cable knit','Lilac mini dress','Sage hoodie','Wool coat','Denim jacket','Linen shirt','Straight leg jeans','Floral blouse','Cable jumper']\n items=Array.from({length:104},(_,i)=>{\n const d=Math.floor(i*.8+(i%6)*.39),day=ago(d),state=i>99?0:i>93?1:i>78?2:i<2?3:i<6?4:5\n return {name:products[i%12],size:['S','M','L','XS'][i%4],sku:i+1,state,platform:i%3?'Vinted':'eBay',day,cost:500+(i*17%12)*100,price:1800+(i*23%32)*100,pack:35,fees:i%3?0:120,stamp:[ago(d+9+i%8),ago(d+7),ago(d+5),day,ago(Math.max(0,d-1)),ago(Math.max(0,d-3))]}\n })\n out.settings.isDemo=true\n out.expenses.push({id:'sample-expense',date:ago(3),name:'Storage boxes',category:'Other',amount:12.99})\n }\n items.forEach((x,i)=>{\n const id='bb-item-'+(i+1),sku=x.sku||i+1,s=x.state,t=x.stamp||[],listed=s>=2,paid=s===5,dispatched=s>=4\n const cost=moneyValue((x.cost||0)+(x.inbound||0))\n const item={id,sku:String(sku),skuNumber:sku,name:x.name,size:x.size||'',notes:x.notes||'',buyCost:cost,targetPrice:moneyValue(x.ask||x.price),added:t[1]||t[0]||'',purchaseDate:t[0]||'',listedAt:listed?t[2]||'':'',marketplaceListed:listed,listedOn:{vinted:listed&&x.platform==='Vinted',ebay:listed&&x.platform==='eBay'},platform:x.platform,source:'Other',status:['Arriving','In stock','Listed','Sold','Sold','Sold','Returned'][s],boutiqueOriginal:x}\n if(s===0){out.incomingOrders.push({...item,status:'Arriving',itemName:x.name});return}\n out.inventory.push(item)\n if(s>=3)out.orders.push({id:'bb-sale-'+(i+1),saleNumber:i+1,itemId:id,itemName:x.name,sku:String(sku),skuNumber:sku,marketplace:x.platform,purchaseDate:t[0]||'',listingDateAtSale:t[2]||'',date:x.day||t[3],cost,sale:moneyValue(x.price),packagingCost:moneyValue(x.pack),fees:moneyValue(x.fees),feeRefund:moneyValue(x.credit),postage:moneyValue(x.post),returnPostage:moneyValue(x.back),refundAmount:moneyValue(x.refund),bumpCost:moneyValue(x.promo),bumpUsed:!!x.promo,status:s===6?'Refunded':'Paid',payoutStatus:paid?'Received':'Pending',payoutDate:paid?t[5]||'':'',...(paid&&x.actual!=null?{payoutAmount:moneyValue(x.actual),payoutAmountType:'actual'}:{}),dispatchStatus:dispatched?'Dispatched':'Awaiting dispatch',dispatchedAt:dispatched?t[4]||'':'',inventoryStatusBeforeSale:'Listed'})\n })\n for(const [i,x] of (prior.expenses||[]).entries())if(!x.demo)out.expenses.push({id:'bb-exp-'+i,name:x.name,date:x.day,amount:moneyValue(x.amount),category:'Other'})\n out.settings.nextSku=out.settings.nextSaleSku=Math.max(prior.next||1,1,...items.map(x=>(x.sku||0)+1))\n out.salesHistoryReconciliationVersion=10\n return out\n}\nfunction boutiqueReset(){\n if(!confirm('Start a clean shop? This clears the sample shop and all edits made in demo mode. Download a backup in Settings first if you need these changes.'))return\n const old=db;db=structuredClone(defaults);db.salesHistoryReconciliationVersion=10\n if(!save({skipUndo:true})){db=old;return}\n undoHistory.length=0;persistUndoHistory();location.reload()\n}\nfunction offlineOnly(){throw new Error('Online services are disabled. Use manual entry.')}\nfunction templateDraft(_,options){\n const x=JSON.parse(options.body)\n const title=[x.brand,x.itemType||x.category,x.colour,x.size].filter(Boolean).join(' ').trim()\n return new Response(JSON.stringify({listing:{title,description:[title,x.condition,x.flaws].filter(Boolean).join('\\n'),condition:x.condition,brand:x.brand,size:x.size,colour:x.colour,category:x.category}}),{headers:{'Content-Type':'application/json'}})\n}\n"+'\n'+lines[1718]
put(1738,1756)
put(1762,1787,'function isDeployPreview(){return false}')
put(1826,1834,'function cloudUploadedPhotoIds(){return new Set()}')
put(1848,1865,'async function ensureCloudPhotoLocal(photoId){return readLocalPhoto(photoId)}')
put(1873,1918,'async function cleanupCloudPhotos(){}')
put(1923,2255,'function renderCloudSyncBanner(){} function queueCloudSync(){} async function refreshCloudState(){}')
lines[1521]="let cloudSync={status:'local',ready:false};"
lines[4395]="if(p==='ebay'||p==='orders')p='sales';"
lines[5081]="if(target==='shipping')target='dispatch';"
lines[5482]='const birthdayGoalRevenue=sumKnownRevenue(sold);'
put(5483,5484)
lines[5532]=lines[5532].split('<h2>')[0]+'''<h2>Shop overview <span class="bbheart">♡</span></h2><p>${db.settings.isDemo?'<button class="bbstart" onclick="boutiqueReset()">Demo shop · Start fresh</button>':'Saved on this device'}</p></div><img src="packing.webp" class="bubus" alt="Bubu and Dudu packing orders">'''
put(5561,5577,'<section class="card section"><h3>Sales milestones</h3>')
lines[5583]=''
put(8816,8824)
lines[8826]=re.sub('<p class="muted">.*?</p>','<p class="muted">Your stock and photos stay in this browser. Export a backup before switching devices.</p>',lines[8826])
lines[8826]=re.sub('Records are cached.*?Last backup','Last backup',lines[8826])
put(8829,8839,'<div class="card section"><h2>Local shop</h2><p>No connected accounts. Back up regularly to protect your records.</p></div>`}')
put(10963,10965)
put(10986,11032)
put(11325,11347)
put(12279,12354)
lines[12209]='let analysisComplete=true;'
lines[12274]='analysisComplete=true;'
lines[12275]='clearDraft();'
put(12358,12361,"if(!readField('name')){setStatus(draftStatus,'Enter the item name first.','error');return}")
put(12372,12374,'const aiDraftImages=[];')
lines[12536]='if(photosToSave.length)newPhotoIds=await storeImages(photosToSave);'
put(17272,17382,"function openAiListingModal(){openDraftModal()}")
put(17472,18342,"function maybeAutoSyncEbayOrders(){} async function endEbayListingForItem(){return false} function syncEbayOrders(){}")
put(18557,18559,"const blob=new Blob([Uint8Array.from(atob(match[2]),x=>x.charCodeAt(0))],{type:match[1]});")
put(18689,18696)
lines[12070]="'' ,"
lines[12075]=" '<section class=\"section stock-step-card stock-step-details\"><h3>2. Product details</h3>',"
lines[12090]=" '<section class=\"section stock-step-card stock-step-draft\"><h3>3. Listing draft</h3>',"
lines[12072]=lines[12072].replace('Add photos, then analyse them to fill in the product details.','Photos are stored on this device.')
lines[12365]="setStatus(draftStatus,'Preparing a draft from your details…');"
lines[12271]="setStatus(analysisStatus,'Photos ready.');"
lines[8308]=lines[8308].replace('Drafts require your approval to publish.','Write, organise and copy listings to your marketplace.')
def local(s):
 s=s.replace("fetch('/.netlify/functions/generate-listing'","templateDraft('local'")
 s=re.sub(r'fetch\s*\(', 'offlineOnly(',s)
 s=re.sub(r'/\.netlify/functions/[\w-]+','offline',s)
 return re.sub(r'[a-z0-9-]+[.]vercel[.]app','disabled.invalid',s)
s=local('\n'.join(lines))
s=re.sub(r'^<button type="button" data-page="ebay".*','',s,flags=re.M)
s=s.replace('AI assisted','Local photos').replace('Autofills from a bag sticker photo — check or edit here if needed.','Enter the number on the bag sticker.').replace('Available now from saved stock details, or after photo analysis.','Use the details above to prepare a draft.').replace('Shipping labels · Send','Dispatch orders')
s=s.replace('StockFlow ','Bubu’s Boutique ').replace('StockFlow’s','Bubu’s Boutique’s')
s=s.replace('If cloud sync is active, this will also replace the shared records on your other device after synchronisation.','').replace(' and, when cloud sync is active, the shared cloud copy','').replace('If cloud sync is active, the empty database will sync to your other devices.','')
s=s.replace("import('/bulk/index.js')","import('./bulk/index.js')")
def palette(m):
 c=m[0][1:].lower()
 if len(c)==3:c=''.join(i*2 for i in c)
 r,g,b=[int(c[i:i+2],16)/255 for i in (0,2,4)]
 h,l,a=colorsys.rgb_to_hls(r,g,b)
 if l<.105:return '#fff7fa'
 if l<.18:return '#ffffff'
 if l<.23:return '#fff1f6'
 if l<.32:return '#eedde5'
 if l<.4:return '#d0aebd'
 if l<.5 and a<.5:return '#967585'
 if l>.88 or l>.81 and a<.5:return '#432838'
 if a<.47:return '#806172'
 if .49<h<.7:return '#cb406f' if b>0.95 else '#a33362'
 if .2<h<=.49:return '#168268'
 if .05<h<.2:return '#ac5a15'
 if .7<h<.88:return '#8b4bb3'
 return '#be3659'
def tint(s):
 s=re.sub(r'#[a-fA-F0-9]{6}\b|#[a-fA-F0-9]{3}\b',palette,s)
 def rgba(m):
  r,g,b=map(int,m.groups()[:3]);v=float(m[4])
  if max(r,g,b)<100:return f'rgba(106,41,66,{v*.23})' if v<.65 else f'rgba(255,250,252,{v})'
  if min(r,g,b)>185:return f'rgba(82,33,56,{v})' if v<.55 else f'rgba(255,255,255,{v})'
  return f'rgba(222,75,132,{v})' if b>g else m[0]
 return re.sub(r'rgba\((\d+),\s*(\d+),\s*(\d+),\s*([.\d]+)\)',rgba,s).replace('color-scheme:dark','color-scheme:light')
s=tint(s)
(D/'index.html').write_text(s)
(D/'packing.webp').write_bytes(base64.b64decode(art))
(D/'boutique.css').write_text('html:root{color-scheme:light;--pf-chart-sales:#d94579;--pf-chart-profit:#168268;--pf-accent:#cb406f;--pf-bg:#fff8fa;--pf-muted:#806172;--pf-panel:#fff;--pf-line:#eedde5;--pf-text:#432838}\nbody .app .main .dashboard-welcome{border:1px solid #f7d6e3;border-radius:24px;background:linear-gradient(95deg,#ffe5ef 15%,#fff0f677),linear-gradient(90deg,#fff6 50%,transparent 50%) 0 0/34px 34px,linear-gradient(#fff6 50%,transparent 50%) 0 0/34px 34px,#fbd8e6;display:flex;justify-content:space-between;align-items:center;padding:18px 26px;position:relative;gap:12px}\n.bubus{width:clamp(155px,19%,230px);max-height:140px;object-fit:contain;margin:-10px auto}\n.bbheart{color:#de5887}.bbstart{padding:8px 14px;color:#a52f5c}\nbody .dashboard-welcome h2,body .brand.topbar-brand{font-family:Georgia,serif;letter-spacing:-.7px}\n#openShippingMailbox,[data-page=ebay],[data-vinted-check],#openScanDelivered,#openScanCompletedPayouts,#biScanScreenshots,#biScreenshots,#analyseStockPhotos,#postStockToEbay,[for=stockEbayPrice],#syncEbayOrdersBtn,[data-fast-post-ebay],[data-wholesale-ebay],[data-bulk-post-ebay],[data-prepare-ebay],[data-action=new-ai-listing],#bulkReviewEbay,#bulkEbayBar,#saleEndEbayWrap,#bkRescanBtn,#bulkAnalyse,#checkEbayListings,#bundleListingGenerate,[data-end-ebay-listing]{display:none!important}\nbody .app button.primary,body .modal button.primary,body dialog button.primary{background:#cc416f!important;color:white!important;border-color:#c9396b!important}\nbody #bottomNav .bottom-nav-track{grid-template-columns:repeat(6,minmax(0,1fr))!important}\n@media(max-width:700px){body .app .main .dashboard-welcome{flex-wrap:wrap;padding:14px;gap:6px}body .dashboard-welcome .dashboard-period{width:100%}.bubus{width:30%;margin:0}.dashboard-welcome>div:first-child{max-width:67%}}\nhtml[data-stockflow-theme="paper"]{--pf-accent-rgb:200,55,108;--pf-canvas:#fff7fa;--pf-panel-edge:#fffafb;--pf-panel-dim:#fff3f7;--pf-panel-tint:#fff7fa;--pf-soft:#fff2f6;--pf-soft-strong:#fce4ee;--pf-ink:#422737;--pf-muted:#795e6b;--pf-line:#efdce5;--pf-line-soft:#8a496329;--pf-line-strong:#ddbccc;--pf-line-warm:#edc5d8;--pf-line-active:#ce6689;--pf-accent:#bd3364;--pf-accent-deep:#a62354;--pf-accent-ink:#702240;--pf-accent-tint:#ffe0eb;--pf-wash:#ffd8e7;--pf-wash-soft:#ffedf4;--pf-action-start:#da4a79;--pf-action-end:#c13569;--pf-action-hover:#aa2550;--pf-chart-sales:#d63e75;--pf-chart-area:#fa8ab3;--pf-track:#f5dee8;--pf-scroll:#d7a3b6;--pf-age-recent:#f8c1d9;--pf-age-middle:#df739f;--pf-age-older:#a52d5a}\nhtml[data-stockflow-theme="dark"]{--pf-accent:#ffa8c7;--pf-accent-rgb:255,168,199;--pf-chart-sales:#fa8db3;--pf-action-start:#c34473;--pf-action-end:#b73667;--pf-action-ink:white;--pf-canvas:#1d141c;--pf-panel:#30232c;--pf-panel-dim:#402c3a;--pf-panel-tint:#352531;--pf-soft:#442f3a;--pf-ink:#fff5f9}\nhtml[data-stockflow-theme="dark"] body .app .main .dashboard-welcome{background:#452636;border-color:#77435e}\nhtml[data-stockflow-theme] #content .dashboard-welcome{display:flex!important;align-items:center!important;gap:12px!important;padding:16px 22px!important}\nhtml[data-stockflow-theme] #content .dashboard-welcome h2{font:700 clamp(24px,2.5vw,38px)/1.1 Georgia,serif!important;letter-spacing:-1.1px!important;margin:8px 0!important}\nhtml[data-stockflow-theme] #content .dashboard-welcome .dashboard-period{min-width:175px}\nhtml[data-stockflow-theme] #content .dashboard-welcome .bbstart{border-radius:22px!important}\nhtml[data-stockflow-theme] body #openShippingMailbox,html[data-stockflow-theme] body #content [data-vinted-check],html[data-stockflow-theme] body #content [data-action="new-ai-listing"],html[data-stockflow-theme] #modalBody #analyseStockPhotos,html[data-stockflow-theme] #modalBody #postStockToEbay{display:none!important}\n@media(max-width:700px){html[data-stockflow-theme] #content .dashboard-welcome{padding:12px!important;gap:6px!important}html[data-stockflow-theme] #content .dashboard-welcome .dashboard-period{min-width:0;width:100%}}\nhtml[data-stockflow-theme] body :is(.pf-bi-scan-box,[data-open-sale-label],#saleShippingLabel,#bkAiCoverCheckBtn,#bkRescanBtn,#openScanCompletedPayouts,#openScanDelivered,#syncEbayOrdersBtn,#bulkAnalyse,[data-fast-post-ebay],[data-bulk-post-ebay],[data-wholesale-ebay],[data-prepare-ebay],#saleEndEbayWrap,#saleEndEbayLabel,#saleEndEbayAuto,#postStockToEbay,#bundleListingRetry,[for=stockEbayPrice]){display:none!important}\n@media(max-width:700px){\n html[data-stockflow-theme] #content .dashboard-welcome{display:grid!important;grid-template-columns:1.7fr 1fr!important;gap:9px 5px!important}\n html[data-stockflow-theme] #content .dashboard-welcome>div:first-child{max-width:none}\n html[data-stockflow-theme] #content .dashboard-welcome .dashboard-period{grid-column:1/-1}\n .bubus{width:100%;margin:0}\n html[data-stockflow-theme] #content .sales-analytics-metrics{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px!important}\n html[data-stockflow-theme] #content .sales-analytics-metrics label.analytics-toggle{display:flex;white-space:normal!important;gap:5px!important;line-height:1.18;min-width:0!important;min-height:44px;padding:7px!important;font-size:12px!important}\n html[data-stockflow-theme] #content .sales-analytics-metrics label span{white-space:normal}\n}\n')
(D/'bulk').mkdir(exist_ok=True)
for f in [source/name for name in inputs if name.startswith('bulk/')]:
 t=f.read_text()
 if f.suffix=='.css':t=tint(t)
 elif 'fetch(' in t:t="function offlineOnly(){throw new Error('Select and group your photos manually in this offline shop.')}\n"+local(t)
 (D/'bulk'/f.name).write_text(t)
s=s.replace('<html lang="en">','<html lang="en" data-stockflow-theme="paper">').replace('<link rel="stylesheet" href="boutique.css">','<link rel="stylesheet" href="paperflow.css"><script defer src="paperflow.js"></script><link rel="stylesheet" href="boutique.css">')
s=re.sub(' and, when cloud sync is active, the shared records[^.]+','',s)
s=re.sub(r'If cloud sync is active, the empty database[^.]+\.','',s)
(D/'index.html').write_text(s)
shutil.copy(source/'design/paperflow.js',D/'paperflow.js')
(D/'paperflow.css').write_text((source/'design/paperflow.css').read_text()+'\n'+(source/'design/batch.css').read_text())
s=s.replace('Auto from photo','Bag number').replace('These figures are always entered by you. AI never sets your purchase cost or expected selling price.','Enter the cost including delivery and the price you expect to get.').replace('stay in StockFlow','stay on this device').replace('Upload a product photo or order screenshot — screenshots are cropped to just the garment photo automatically.','Choose product photos from your device.').replace('if(!photosChecked&&selectedIncomingFiles.length)await checkIncomingPhotos(true);','').replace('Received <b>${money(cashSummary.receivedPayouts)}','Received · all time <b>${money(cashSummary.receivedPayouts)}')
s=s.replace('async function screenEbayPhotos(files,prepared,excluded){','async function screenEbayPhotos(files,prepared,excluded){return;')
s=s[:s.index('  const uploaded=cloudUploadedPhotoIds();',s.index('function updateWholesaleListingSyncStatus'))]+"""  status.textContent=saved+' photos on this device';button.hidden=true
  form.querySelectorAll('[data-listing-photo-id]').forEach(label=>label.textContent='Saved')
}
"""+s[s.index('async function showWholesaleListingPhotos'):]
s=s.replace("shipping:'Dispatch orders',","shipping:'Dispatch orders',").replace("inventory:'Inventory',ebay:'eBay',sales:'Sales'","inventory:'Inventory',sales:'Sales'")
s=s.replace("&&!localStorage.getItem('bubu-shop-v2')&&!localStorage.getItem('bubu-shop-v1')","&&(!localStorage.getItem('bubu-shop-v2')&&!localStorage.getItem('bubu-shop-v1')||prior.items.some(x=>x.demo))")
s=s.replace('data-action="add-draft"','class="primary" data-action="add-draft"')
(D/'index.html').write_text(s)
editor=(D/'bulk/editor.js').read_text().replace('await runScan({ targetPhotoIds });','render();').replace('await detectFrontRetakes(batch, assetStore).catch(() => {});','').replace('if (unscanned && isActive()) runScan({ forceRescan: false });','').replace('Photos stay separated per phone and pairs align automatically.','Review groups and assign covers manually after import.')
(D/'bulk/editor.js').write_text(editor)
s=s.replace('StockFlow.','Bubu’s Boutique.').replace("'StockFlow',68","'Bubu’s Boutique',68").replace("'stockflow-backup-'","'boutique-backup-'").replace("'stockflow-sales.csv'","'boutique-sales.csv'").replace("'stockflow-inventory.csv'","'boutique-inventory.csv'")
s=s.replace('<h3>Sales milestones</h3>','<h3>Sales milestones ♡</h3>')
(D/'index.html').write_text(s)
for filename,code in [('scanner.js','export function detectFrontRetakes(){} export function scanOriginalPhotos(){return null}'),('cover-matcher.js','export function aiCheckAndMatchCovers(){return null}')]:
 (D/'bulk'/filename).write_text(code)
