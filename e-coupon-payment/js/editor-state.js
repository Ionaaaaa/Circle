'use strict';

/* 2026-08新增：公版版本從A/B兩組擴充成A~H八組（見configs/theme.json、
   backgrounds/{A..H}/、logos/{A..H}/）——這支函式統一負責「把任意輸入值
   轉成合法版本代號」，任何地方要用S.templateVersion/d.templateVersion之前
   都先過這支函式，不合法(不是A~H其中一個、或undefined/null)一律退回'A'。
   之前A/B兩版時代，程式裡到處寫死「=== 'B' ? 'B' : 'A'」這種二選一判斷，
   擴充成8組時這些地方全部要跟著改，容易漏改；改成集中一支函式之後，以後
   如果還要再擴充(例如變成A~J)，只要改這裡的TEMPLATE_VERSIONS陣列一個
   地方就好。 */
/* 2026-12-11：再擴充I~O七組，總共A~O十五組。 */
var TEMPLATE_VERSIONS = ['A','B','C','D','E','F','G','H','I','J','K','L','M','N','O'];
function normalizeTemplateVersion(v){
  return (typeof v === 'string' && TEMPLATE_VERSIONS.indexOf(v) !== -1) ? v : 'A';
}

/* ── 這個專案有哪些版位 ──
   新增版位 = 在這裡加一筆 + 去 configs/layouts/ 加一份對應的json，
   editor.html 跟 core.js 都不用改。
   編號對照你提供的參考檔：11=LPBN_APP、12=LPBN_PC、05=DD Card、03=C2C BN(HBN)、
   04=IG、10=Game BN。 */
var LAYOUT_REGISTRY = [
  { id:'11_lpbn_app', name:'LPBN_APP',            configFile:'configs/layouts/11_lpbn_app.json' },
  { id:'12_lpbn_pc',  name:'LPBN_PC',              configFile:'configs/layouts/12_lpbn_pc.json' },
  { id:'03_c2c_bn',   name:'HBN (C2C分類頁)',      configFile:'configs/layouts/03_c2c_bn.json' },
  { id:'04_ig',       name:'IG',                   configFile:'configs/layouts/04_ig.json' },
  { id:'05_ddcard',   name:'DD Card',              configFile:'configs/layouts/05_ddcard.json' },
  { id:'05_ddcard_nologo', name:'DD Card (無LOGO)', defaultOff:true, configFile:'configs/layouts/05_ddcard_nologo.json' },
  { id:'07_msbn',     name:'MSBN',                 configFile:'configs/layouts/07_msbn.json' },
  { id:'08_coin_bn',  name:'Coin Page BN',         configFile:'configs/layouts/08_coin_bn.json' },
  { id:'10_game_bn',  name:'Game BN',              configFile:'configs/layouts/10_game_bn.json' },
  { id:'ar',          name:'AR',                   configFile:'configs/layouts/ar.json' },
  { id:'dps',         name:'DPS',                  configFile:'configs/layouts/dps.json' },
  { id:'coin_circle', name:'Coin Page Circle',     configFile:'configs/layouts/coin_circle.json' }, // 2026-12-11新增，100x100圓形PNG，見modules/coin-circle-module.js
  { id:'08_popup', name:'Popup', defaultOff:true, configFile:'configs/layouts/08_popup.json' },
  { id:'08_popup_no_logo', name:'Popup(無LOGO)', defaultOff:true, configFile:'configs/layouts/08_popup_no_logo.json' },
];

/* 2026-08新增：'05_ddcard_nologo'是「真正獨立」登記在LAYOUT_REGISTRY裡的
   版位(不是下面ensureDynamicLayoutRegistered()那種同一頁重複實例的動態
   別名)，但它跟05_ddcard共用同一份背景圖/K數上限規則——這裡刻意用一個
   「跟window.LAYOUT_ALIAS_BASE不同」的獨立map記錄這件事：
   window.LAYOUT_ALIAS_BASE專門給「動態複製實例」用(例如'03_c2c_bn__2')，
   js/editor-popups.js的「追加版位」彈窗會把出現在LAYOUT_ALIAS_BASE裡的
   id從勾選清單排除(因為那些是同一版位重複出現的複製體，不是獨立種類)。
   如果05_ddcard_nologo也塞進LAYOUT_ALIAS_BASE，會被那個彈窗誤判成
   「05_ddcard的複製體」整個從勾選清單消失，使用者就沒辦法手動勾選這個
   版位——2026-08發現這個問題，改成獨立的window.LAYOUT_ASSET_FALLBACK
   這個map，只給modules/background-module.js、modules/mask-module.js、
   js/editor-export.js這幾個「查不到專屬背景圖/規則就retry回哪個id」的
   地方使用，不影響「追加版位」彈窗的勾選清單判斷。 */
window.LAYOUT_ASSET_FALLBACK = window.LAYOUT_ASSET_FALLBACK || {};
window.LAYOUT_ASSET_FALLBACK['05_ddcard_nologo'] = '05_ddcard';

/* 動態新增的「重複實例」版位登記表——同一個版位(例如HBN)在同一頁需要輸出
   兩張獨立圖時（見js/editor-import.js的buildLayoutInstancesFromMaterials()），
   會在這裡動態push一筆新的LAYOUT_REGISTRY項目，id是'原id__2'這種格式，
   configFile直接沿用原本那份(排版/尺寸完全相同，只有文案/背景不同)。
   window.LAYOUT_ALIAS_BASE記住「這個動態id其實是複製自哪個真正的layoutId」，
   讓backgrounds/mask/輸出格式規則(K數上限/JPEG)這幾個「用layoutId查表」的
   地方，查不到動態id時可以retry查回真正的原id，不用另外改這幾個模組。 */
window.LAYOUT_ALIAS_BASE = window.LAYOUT_ALIAS_BASE || {};

function ensureDynamicLayoutRegistered(instanceId, layoutId, label){
  if(instanceId === layoutId) return; // 不是複製實例，LAYOUT_REGISTRY本來就有，不用註冊
  if(LAYOUT_REGISTRY.some(function(l){ return l.id === instanceId; })) return; // 已經註冊過了
  var base = LAYOUT_REGISTRY.find(function(l){ return l.id === layoutId; });
  if(!base) return;
  LAYOUT_REGISTRY.push({ id: instanceId, name: label || base.name, configFile: base.configFile });
  window.LAYOUT_ALIAS_BASE[instanceId] = layoutId;
}

/* ── 全域狀態：目前作用中分頁的資料 ── */
/* 空白的一組文案欄位（標題/副標/日期/AR文案），textGroups的每個key都長這樣 */
function emptyTextGroup(){
  return { '標題':'', '副標':'', '日期':'', 'AR文案':'', 'DPS':'', 'Coin Page Circle文案':'' };
}

var S = {
  /* 公版版本：'A'或'B'。兩版差異只在背景圖/標題副標日期顏色/CTA顏色
     （見configs/theme.json、backgrounds/{A,B}/、logos/{A,B}/），版位排版
     完全一樣，所以只需要這一個欄位就能切換，不用另外開一套layout設定。
     預設值來自匯入工單時editor-import.js解析到的版本標記（找不到就維持
     'A'），使用者之後也可以在topbar的A版/B版按鈕上手動再調整，兩者互不
     衝突——手動調整只是覆蓋掉當下這個分頁的值，不影響其他分頁。 */
  templateVersion: 'A',
  combo: 'C',
  bg: { seedHex: '#EE4D2D' },
  /* ── 文案分組（媽咪會員案新增） ──
     一個分頁(頁面)裡可能同時有兩組文案：例如大部分版位用「文案1」，
     但像「HBN(週三特殊案型)」這種版位工單另外指定用「文案2」。
     textGroups：groupKey('文案1'/'文案2'/...) -> {標題,副標,日期,AR文案}
     layoutTextGroup：layoutId(實例id) -> 這個版位吃哪一組(沒指定的話預設'文案1')
     activeTextGroup：右側面板「目前顯示/可編輯」的是哪一組——不影響畫布
       渲染(渲染永遠照layoutTextGroup各自對應的組別)，只影響右側輸入框
       現在填的是哪組資料。切換方式：①點畫布上該版位的canvas-meta列
       ②右側「文案」標題下的切換鈕(只有>1組時才出現)，兩者互通。
     LOGO(logo1/logo2)刻意留在S.assets、不放進textGroups——兩組文案之間
     LOGO本來就要保持同步，共用同一份assets就是「自動同步」，不用額外寫
     同步邏輯。 */
  textGroups: { '文案1': emptyTextGroup() },
  layoutTextGroup: {},
  activeTextGroup: '文案1',
  assets: { logo1:null, logo2:null, host:null, ctaDD:null, ctaGo:null, ctaGame:null },
  /* AR版位（100x100小方塊）三選一版本：'activity'=活動方形LOGO、
     'seller'=賣家LOGO、'text'=文案（S.text['AR文案']）。見modules/ar-module.js。 */
  arVariant: 'activity',
  /* Coin Page Circle三選一：'text'(預設)/'activity'(LOGO1)/'seller'(LOGO2)，見modules/coin-circle-module.js。 */
  coinCircleVariant: 'text',
  /* LOGO2編輯面板（js/logo2-editor.js）的內部狀態，跟pet-frenzy的
     editor-logo2-canvas.js同一套概念：logo2Raw存「使用者上傳的原圖」
     （不是合成後的死圖，合成後的圖沒辦法反推回原本怎麼縮放/擺放），
     重開面板時用raw+scale/offset還原上次調整的結果，不用每次重新上傳。
     assets.logo2存的才是「合成好、直接可以畫上版位」的最終PNG。 */
  logo2Raw: null,          // 原圖dataURL字串（未合成）
  logo2Scale: 1,
  logo2OffX: 0,
  logo2OffY: 0,
  logo2Shape: null,        // 'square' | 'wide'，面板自動判斷存這裡
  logo2BgColor: '#ffffff',
  logo2FillMode: false,    // true=「滿版填滿」模式：不加底色/色塊，素材直接cover-fit塞滿整個logo範圍
  /* 2026-09新增：自訂背景圖上傳（session-only，不寫入後台asset資料夾）——
     有些版位後台目前還沒有快取背景圖，讓使用者直接在畫布旁邊選一張本機
     圖片頂上去用，純前端/這個分頁暫存，不寫進backgrounds/資料夾。
     結構：{ [版本+'|'+layoutId]: HTMLImageElement }——這個專案有A~H八組
     公版、每個版位在不同版本底下backgrounds/{版本}/{layoutId}.jpg本來就是
     各自獨立的真實圖檔（見modules/background-module.js），所以customBg的
     key也要把版本包進去，不能只用layoutId，不然切換版本時會誤蓋到別的
     版本上。跟S.assets同一套「Image物件」存法，序列化
     (saveCurrentTabIntoData)/還原(applyTabData)也是同一套dataURL模式。
     AR/DPS這兩個版位不套用背景模組(見modules/ar-module.js、
     modules/dps-module.js)，js/editor-main.js的按鈕會把這兩個id排除掉。
     上傳當下(js/editor-main.js的handleCustomBgFile())會檢查圖片像素尺寸
     必須剛好等於這個版位canvas.w/h，不符合就擋掉、跳提示。 */
  customBg: {},
  /* AR「店家LOGO」預覽專用的額外縮放/位移——logo2的縮放位移是給logo2本身
     (方形/橫式卡片)用的，跟AR的78x77小方框比例常常對不上（例如logo2是
     橫式，AR框比較接近正方形），需要一組獨立的微調，不會互相影響。
     見js/logo2-editor.js的updateArPreview()。 */
  arExtraScale: 1,
  arExtraOffX: 0,
  arExtraOffY: 0,
  /* 2026-12-11：Coin Page Circle「店家LOGO」專用的額外縮放/位移，跟AR那組分開，
     見js/logo2-editor.js的updateCoinCirclePreview()。 */
  ccExtraScale: 1,
  ccExtraOffX: 0,
  ccExtraOffY: 0,
  /* 商品/人物陰影合成popup的內部狀態（跟assets分開放，這些是「合成前」的原始素材，
     host只是合成完的最終結果） */
  shadowCombo: 'A',
  shadowAngle: 'left',      // 光源角度('left'/'top'/'right')，2026-08修正：原本沒存進S/tab資料，
                            // 重新編輯時ShadowPlugin內部狀態是全域變數、沒有跟著存檔還原，選過的
                            // 角度重開popup會跳回預設值（雖然已經套用/攤平的圖片本身不受影響，
                            // 但如果重開popup後又調整了別的東西再重新套用，會不小心把角度也改回預設）。
                            // 2026-08再調整：預設角度從'top'(中)改成'left'(左)，使用者反映商品陰影
                            // 預設要往左。
  shadowSlots: {},          // slotId('人物1'等) -> { dataUrl, type }
  shadowPolaroid: {},       // slotId -> true/false，是否已套拍立得框
  shadowSlotOriginal: {},   // slotId -> 套框前的原圖dataUrl（取消勾選拍立得時還原用）
  shadowOrder: null,        // 目前組合的疊放順序(陣列，後面=前景)，使用者拖曳排序過的結果
  stageTransform: null,     // 舞台(logos/stage-cylinder.png)使用者調過的{cx,cy,scaleMul}，null=還沒調過、用預設值
  stageEnabled: null,       // 舞台開關，true/false=使用者手動調過；null=還沒手動調過、跟著
                            // 目前版本(A~H)的configs/theme.json裡hasStage自動決定（見
                            // js/shadow-system/shadow-popup.js的effectiveStageEnabled()）
  activeLayoutIds: LAYOUT_REGISTRY.filter(function(l){return !l.defaultOff;}).map(function(l){ return l.id; }), // 這個分頁要顯示哪些「版位種類」（不分實例，給顯示版位勾選/AR面板判斷用）
  /* 這個分頁實際要畫幾張畫布、依什麼順序——每一項是一個「實例」
     {instanceId, layoutId, label}：大部分版位instanceId===layoutId(跟以前
     行為一樣)；同一個layoutId需要輸出兩張獨立圖時(例如HBN一般版+週三版)，
     第二張的instanceId會是'layoutId__2'這種格式、label是原本Excel材料
     項目的名稱，見js/editor-import.js的buildLayoutInstancesFromMaterials()。
     null代表還沒有工單資料可以排序（例如全新空白分頁），這時activeLayouts()
     會退回用LAYOUT_REGISTRY原本的順序，不會壞掉。 */
  instances: null,
  /* 這個分頁的版位「顯示順序」——照Excel「製作素材」欄位列出的順序決定
     （見editor-import.js的mapMaterialsToLayoutOrder()），不是固定用
     LAYOUT_REGISTRY自己內部的順序。null代表還沒有工單資料可以排序
     （例如全新空白分頁），這時activeLayouts()會退回用LAYOUT_REGISTRY
     原本的順序，不會壞掉。 */
  materialOrder: null,
  /* 使用者在「位置調整popup」或「匯入確認popup」裡拖曳/縮放過的結果，key是layoutId。
     結構：{ [layoutId]: { assets:{ logo1:{xPct,yPct,hPct}, logo2:{...} }, slots:{ [combo]: { [slotId]:{xPct,yPct,hPct} } } } }
     沒有調整過的版位/素材不會出現在這裡，Core會自動fallback用Config的預設位置。 */
  positionOverrides: {}
};

/* ── 分頁（TABS）：像 Photoshop 分頁，一個分頁＝一次匯入的工單 ──
   TABS[i].data 存的是「可序列化」版本（圖片存dataURL字串，不是Image物件），
   這樣暫存/載入才能直接存成一份JSON檔。 */
var TABS = [];
var ACTIVE_TAB = 0;

function newEmptyTabData(label){
  return {
    label: label || '未命名工單',
    /* 這個分頁對應Excel哪個「曝光日期」區塊(例如'曝光日期1')——只在匯入時
       設定一次，之後不會被使用者操作改動，純粹給整包下載時決定zip內子
       資料夾名稱用(見js/editor-export.js的downloadAll())。全新空白分頁/
       沒有曝光日期區塊概念的舊格式工單，維持null，下載時退回用分頁標籤。 */
    exposureLabel: null,
    templateVersion: 'A',
    textGroups: { '文案1': emptyTextGroup() },
    layoutTextGroup: {},
    activeTextGroup: '文案1',
    combo: 'C',
    bg: { seedHex: '#EE4D2D' },
    assets: {}, // key -> dataURL字串
    arVariant: 'activity',
    coinCircleVariant: 'text',
    logo2Raw: null,
    logo2Scale: 1,
    logo2OffX: 0,
    logo2OffY: 0,
    logo2Shape: null,
    logo2BgColor: '#ffffff',
    logo2FillMode: false,
    customBg: {}, // { [版本+'|'+layoutId]: dataURL字串 }，見S.customBg的說明
    arExtraScale: 1,
    arExtraOffX: 0,
    arExtraOffY: 0,
    ccExtraScale: 1,
    ccExtraOffX: 0,
    ccExtraOffY: 0,
    shadowCombo: 'A',
    shadowAngle: 'left',
    shadowSlots: {},
    shadowPolaroid: {},
    shadowSlotOriginal: {},
    shadowOrder: null,
    stageTransform: null,
    stageEnabled: null,
    activeLayoutIds: LAYOUT_REGISTRY.filter(function(l){return !l.defaultOff;}).map(function(l){ return l.id; }),
    instances: null,
    materialOrder: null,
    positionOverrides: {}
  };
}

/* 把目前畫面上的 S（Image物件）轉成可存檔的資料，寫回 TABS[ACTIVE_TAB].data */
function saveCurrentTabIntoData(){
  var tab = TABS[ACTIVE_TAB];
  if(!tab) return;
  tab.data.textGroups = JSON.parse(JSON.stringify(S.textGroups));
  tab.data.layoutTextGroup = JSON.parse(JSON.stringify(S.layoutTextGroup || {}));
  tab.data.activeTextGroup = S.activeTextGroup || '文案1';
  tab.data.templateVersion = normalizeTemplateVersion(S.templateVersion);
  tab.data.combo = S.combo;
  tab.data.bg = JSON.parse(JSON.stringify(S.bg));
  tab.data.arVariant = S.arVariant || 'activity';
  tab.data.coinCircleVariant = S.coinCircleVariant || 'text';
  tab.data.activeLayoutIds = S.activeLayoutIds.slice();
  tab.data.instances = S.instances ? JSON.parse(JSON.stringify(S.instances)) : null;
  tab.data.materialOrder = S.materialOrder ? S.materialOrder.slice() : null;
  tab.data.positionOverrides = JSON.parse(JSON.stringify(S.positionOverrides || {}));
  tab.data.shadowCombo = S.shadowCombo || 'A';
  tab.data.shadowAngle = S.shadowAngle || 'left';
  tab.data.shadowSlots = JSON.parse(JSON.stringify(S.shadowSlots || {}));
  tab.data.shadowPolaroid = JSON.parse(JSON.stringify(S.shadowPolaroid || {}));
  tab.data.shadowSlotOriginal = JSON.parse(JSON.stringify(S.shadowSlotOriginal || {}));
  tab.data.shadowOrder = S.shadowOrder ? S.shadowOrder.slice() : null;
  tab.data.decoEnabled = (typeof S.decoEnabled === 'boolean') ? S.decoEnabled : undefined; // 2026-12-11 Deco小元素開關，見shadow-popup.js
  tab.data.stageTransform = S.stageTransform ? JSON.parse(JSON.stringify(S.stageTransform)) : null;
  tab.data.stageEnabled = (typeof S.stageEnabled === 'boolean') ? S.stageEnabled : null;
  tab.data.logo2Raw = S.logo2Raw || null;
  tab.data.logo2Scale = (typeof S.logo2Scale === 'number') ? S.logo2Scale : 1;
  tab.data.logo2OffX = S.logo2OffX || 0;
  tab.data.logo2OffY = S.logo2OffY || 0;
  tab.data.logo2Shape = S.logo2Shape || null;
  tab.data.logo2BgColor = S.logo2BgColor || '#ffffff';
  tab.data.logo2FillMode = !!S.logo2FillMode;
  tab.data.arExtraScale = (typeof S.arExtraScale === 'number') ? S.arExtraScale : 1;
  tab.data.arExtraOffX = S.arExtraOffX || 0;
  tab.data.arExtraOffY = S.arExtraOffY || 0;
  tab.data.ccExtraScale = (typeof S.ccExtraScale === 'number') ? S.ccExtraScale : 1;
  tab.data.ccExtraOffX = S.ccExtraOffX || 0;
  tab.data.ccExtraOffY = S.ccExtraOffY || 0;
  var assetsOut = {};
  Object.keys(S.assets).forEach(function(k){
    var img = S.assets[k];
    assetsOut[k] = (img instanceof HTMLImageElement) ? img.src : null;
  });
  tab.data.assets = assetsOut;

  /* 自訂背景圖：跟S.assets同一套Image物件->dataURL字串序列化，key已經
     包含版本前綴，見S.customBg的說明 */
  var customBgOut = {};
  Object.keys(S.customBg || {}).forEach(function(key){
    var img = S.customBg[key];
    if(img instanceof HTMLImageElement) customBgOut[key] = img.src;
  });
  tab.data.customBg = customBgOut;
}

/* 把 TABS[i].data（可序列化版本）套回全域 S（把dataURL還原成Image物件），完成後呼叫cb() */
function applyTabData(i, cb){
  var tab = TABS[i];
  if(!tab){ if(cb) cb(); return; }
  var d = tab.data;
  /* 相容舊格式暫存檔(d.text是單一組、沒有textGroups)：整組搬進'文案1'，
     這樣以前存的.json暫存檔案重新載入還是讀得回來，不會整個壞掉。 */
  if(d.textGroups){
    S.textGroups = JSON.parse(JSON.stringify(d.textGroups));
  } else if(d.text){
    S.textGroups = { '文案1': JSON.parse(JSON.stringify(d.text)) };
  } else {
    S.textGroups = { '文案1': emptyTextGroup() };
  }
  S.layoutTextGroup = JSON.parse(JSON.stringify(d.layoutTextGroup || {}));
  S.activeTextGroup = d.activeTextGroup && S.textGroups[d.activeTextGroup] ? d.activeTextGroup : Object.keys(S.textGroups)[0];
  S.templateVersion = normalizeTemplateVersion(d.templateVersion);
  if(typeof setTemplateVersion === 'function') setTemplateVersion(S.templateVersion);
  S.combo = d.combo;
  S.bg = JSON.parse(JSON.stringify(d.bg));
  S.arVariant = d.arVariant || 'activity';
  S.coinCircleVariant = d.coinCircleVariant || 'text';
  S.activeLayoutIds = (d.activeLayoutIds || LAYOUT_REGISTRY.filter(function(l){return !l.defaultOff;}).map(function(l){return l.id;})).slice();
  S.instances = d.instances ? JSON.parse(JSON.stringify(d.instances)) : null;
  S.materialOrder = d.materialOrder ? d.materialOrder.slice() : null;
  S.positionOverrides = JSON.parse(JSON.stringify(d.positionOverrides || {}));
  S.shadowCombo = d.shadowCombo || 'A';
  S.shadowAngle = d.shadowAngle || 'left';
  S.shadowSlots = JSON.parse(JSON.stringify(d.shadowSlots || {}));
  S.shadowPolaroid = JSON.parse(JSON.stringify(d.shadowPolaroid || {}));
  S.shadowSlotOriginal = JSON.parse(JSON.stringify(d.shadowSlotOriginal || {}));
  S.shadowOrder = d.shadowOrder ? d.shadowOrder.slice() : null;
  S.decoEnabled = (typeof d.decoEnabled === 'boolean') ? d.decoEnabled : undefined;
  S.stageTransform = d.stageTransform ? JSON.parse(JSON.stringify(d.stageTransform)) : null;
  S.stageEnabled = (typeof d.stageEnabled === 'boolean') ? d.stageEnabled : null;
  S.logo2Raw = d.logo2Raw || null;
  S.logo2Scale = (typeof d.logo2Scale === 'number') ? d.logo2Scale : 1;
  S.logo2OffX = d.logo2OffX || 0;
  S.logo2OffY = d.logo2OffY || 0;
  S.logo2Shape = d.logo2Shape || null;
  S.logo2BgColor = d.logo2BgColor || '#ffffff';
  S.logo2FillMode = !!d.logo2FillMode;
  S.arExtraScale = (typeof d.arExtraScale === 'number') ? d.arExtraScale : 1;
  S.arExtraOffX = d.arExtraOffX || 0;
  S.arExtraOffY = d.arExtraOffY || 0;
  S.ccExtraScale = (typeof d.ccExtraScale === 'number') ? d.ccExtraScale : 1;
  S.ccExtraOffX = d.ccExtraOffX || 0;
  S.ccExtraOffY = d.ccExtraOffY || 0;

  var keys = Object.keys(d.assets || {});
  S.assets = { logo1:null, logo2:null, host:null, ctaDD:null, ctaGo:null };

  /* 自訂背景圖還原——跟下面S.assets的還原同一個pending計數器，圖都load完
     才呼叫cb()，見S.customBg的說明 */
  var customBgSrc = d.customBg || {};
  var customBgJobs = Object.keys(customBgSrc).filter(function(key){ return !!customBgSrc[key]; });
  S.customBg = {};

  var pending = keys.length + customBgJobs.length;
  if(!pending){ if(cb) cb(); return; }

  keys.forEach(function(k){
    var src = d.assets[k];
    if(!src){ pending--; if(pending<=0 && cb) cb(); return; }
    var img = new Image();
    img.onload = function(){ S.assets[k]=img; pending--; if(pending<=0 && cb) cb(); };
    img.onerror = function(){ pending--; if(pending<=0 && cb) cb(); };
    img.src = src;
  });

  customBgJobs.forEach(function(key){
    var img = new Image();
    img.onload = function(){ S.customBg[key] = img; pending--; if(pending<=0 && cb) cb(); };
    img.onerror = function(){ pending--; if(pending<=0 && cb) cb(); };
    img.src = customBgSrc[key];
  });
}

/* 把使用者上傳的檔案讀成 HTMLImageElement，存進 S.assets，完成後呼叫 cb() 觸發重繪
   （FileReader是非同步的，用onload回呼，不用固定延遲） */
function loadAssetFile(key, file, cb){
  if(!file) return;
  var reader = new FileReader();
  reader.onload = function(ev){
    var img = new Image();
    img.onload = function(){ S.assets[key] = img; if(cb) cb(); };
    img.onerror = function(){ console.error('圖片載入失敗: '+key); };
    img.src = ev.target.result;
  };
  reader.onerror = function(){ console.error('檔案讀取失敗: '+key); };
  reader.readAsDataURL(file);
}
