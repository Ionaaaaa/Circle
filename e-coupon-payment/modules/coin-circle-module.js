'use strict';
/* Coin Page Circle Module —— 165x165(見configs/layouts/coin_circle.json)、輸出成圓形(圓外透明)的小版位。
   2026-12-11新增，見configs/layouts/coin_circle.json。

   三選一內容（state.coinCircleVariant，預設'text'）：
     'text'     → 文案：背景直接用這個版本的背景色填滿(theme的coinCircleBg→arBg，
                  2026-12-11起不再讀backgrounds/{版本}/coin_page_circle.jpg)，
                  文字讀 state.text['Coin Page Circle文案']，排版規則跟AR文案
                  一樣（置中製作範圍、自動縮字級、3字以上沒手動斷行就自動
                  平分2行）。文字色：theme.coinCircleText → arText → 白色。
     'activity' → 活動LOGO(LOGO1)
     'seller'   → 店家LOGO(LOGO2)
     背景：活動LOGO用這個版本的背景色(theme.coinCircleBg→arBg，跟AR活動LOGO一樣)；
     店家LOGO才是「LOGO底色吸滿」：logo2SampleBgColor()（PNG固定白色，其他
     格式吸四角+四邊中點最常見的顏色）。
     LOGO擺放沿用AR的_arFitLogoBox()（有色範圍等比例塞進置中製作範圍）。

   輸出是正方形(尺寸見layout json，目前165x165)，不裁圓——2026-12-11使用者確認。

   這支模組跟ar-module.js/dps-module.js各自獨立，不共用狀態。 */
window.Modules = window.Modules || {};
window.Modules.coinCircle = (function(){

  var BOX_RATIO = { w: 0.78, h: 0.77 }; // 置中製作範圍，比照AR
  var TEXT_COLOR_FALLBACK = '#ffffff';
  var BG_COLOR_FALLBACK = '#EE4D2D';
  var BASE_FONT = 48;
  var MIN_FONT = 12;
  var TEXT_KEY = 'Coin Page Circle文案';

  var bgCache = {}; // 版本 -> { status:'loading'|'loaded'|'missing', img }

  function loadBg(version){
    var entry = bgCache[version];
    if(entry) return entry;
    entry = { status: 'loading', img: null };
    bgCache[version] = entry;
    var exts = ['jpg', 'png'], i = 0;
    var img = new Image();
    img.onload = function(){
      entry.status = 'loaded';
      entry.img = img;
      if(typeof window.renderAll === 'function') window.renderAll();
    };
    img.onerror = function(){
      i++;
      if(i < exts.length) img.src = 'backgrounds/'+version+'/coin_page_circle.'+exts[i];
      else entry.status = 'missing';
    };
    img.src = 'backgrounds/'+version+'/coin_page_circle.'+exts[0];
    return entry;
  }

  function box(w, h){ return { w: w*BOX_RATIO.w, h: h*BOX_RATIO.h }; }
  function bgColorFallback(){
    return (window.Theme && (window.Theme.coinCircleBg || window.Theme.arBg)) || BG_COLOR_FALLBACK;
  }
  function textColor(){
    return (window.Theme && (window.Theme.coinCircleText || window.Theme.arText)) || TEXT_COLOR_FALLBACK;
  }
  function imgReady(img){
    return img instanceof HTMLImageElement && img.complete && img.naturalWidth;
  }

  function fitTextSize(ctx, lines, weight, b){
    var size = BASE_FONT;
    for(var i=0; i<200; i++){
      ctx.font = weight+' '+size+'px "ShopeeNoto","Noto Sans TC",sans-serif';
      var maxLineW = 0;
      lines.forEach(function(line){ maxLineW = Math.max(maxLineW, ctx.measureText(line).width); });
      var totalH = size * 1.15 * lines.length;
      if(maxLineW <= b.w && totalH <= b.h) break;
      if(size <= MIN_FONT) break;
      size -= 1;
    }
    return size;
  }

  function drawText(ctx, state, w, h){
    /* 2026-12-11：使用者確認不需要背景圖，文案版直接用這個版本的背景色
       (theme.coinCircleBg→arBg)填滿，跟活動LOGO版同一個顏色。loadBg()保留
       沒刪，之後真的要改回用圖再接回來。 */
    ctx.fillStyle = bgColorFallback();
    ctx.fillRect(0, 0, w, h);

    var raw = (state.text && state.text[TEXT_KEY]) || '';
    var lines = raw.split('\n').filter(function(l){ return l.length; });
    if(!lines.length) return;
    if(lines.length === 1 && lines[0].length >= 3){
      var full = lines[0];
      var topLen = Math.floor(full.length/2);
      lines = [full.slice(0,topLen), full.slice(topLen)];
    }

    ctx.save();
    var size = fitTextSize(ctx, lines, 500, box(w, h));
    ctx.font = '500 '+size+'px "ShopeeNoto","Noto Sans TC",sans-serif';
    ctx.fillStyle = textColor();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var lineHeight = size * 1.15;
    var startY = h/2 - lineHeight*lines.length/2 + lineHeight/2;
    lines.forEach(function(line, i){ ctx.fillText(line, w/2, startY + i*lineHeight); });
    ctx.restore();
  }

  function drawLogo(ctx, state, w, h, variant){
    var img = (variant === 'seller')
      ? (state.assets && state.assets.logo2)
      : (state.assets && state.assets.logo1);

    if(!imgReady(img)){
      ctx.save();
      ctx.fillStyle = '#3a3f4a';
      ctx.fillRect(0,0,w,h);
      ctx.fillStyle = 'rgba(255,255,255,0.75)';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(variant==='seller' ? '店家LOGO' : '活動LOGO', w/2, h/2);
      ctx.restore();
      return;
    }

    /* 2026-12-11修正：底色規則比照AR——活動LOGO(LOGO1)用這個版本的背景色
       (theme.coinCircleBg→arBg)，白色LOGO才看得到；只有店家LOGO(LOGO2)才吸
       LOGO本身的底色。 */
    ctx.fillStyle = (variant === 'activity') ? bgColorFallback()
      : ((typeof logo2SampleBgColor === 'function') ? logo2SampleBgColor(img) : '#ffffff');
    ctx.fillRect(0,0,w,h);

    /* 店家LOGO套用「編輯LOGO2」裡Coin Page Circle預覽調整的縮放/位移(S.ccExtra*)，
       算法跟AR店家LOGO同一支_arFitLogoBox()，預覽跟畫布結果一致。 */
    var b = (typeof _arFitLogoBox !== 'function') ? null
      : (variant === 'seller') ? _arFitLogoBox(img, w, h, state.ccExtraScale, state.ccExtraOffX, state.ccExtraOffY)
      : _arFitLogoBox(img, w, h);
    if(!b){ // ar-module.js沒載入時的保險：整張等比例塞進製作範圍
      var bx = box(w, h), s = Math.min(bx.w/img.naturalWidth, bx.h/img.naturalHeight);
      b = { w: img.naturalWidth*s, h: img.naturalHeight*s };
      b.x = (w-b.w)/2; b.y = (h-b.h)/2;
    }
    if(b.w && b.h) ctx.drawImage(img, b.x, b.y, b.w, b.h);
  }

  function clipCircle(ctx, w, h){
    ctx.save();
    ctx.globalCompositeOperation = 'destination-in';
    ctx.beginPath();
    ctx.arc(w/2, h/2, Math.min(w, h)/2, 0, Math.PI*2);
    ctx.closePath();
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.restore();
  }

  return {
    TEXT_KEY: TEXT_KEY,
    draw: function(ctx, layer, state, layoutMeta){
      var w = layoutMeta.canvas.w, h = layoutMeta.canvas.h;
      var variant = state.coinCircleVariant || 'text';
      ctx.save();
      if(variant === 'text') drawText(ctx, state, w, h);
      else drawLogo(ctx, state, w, h, variant);
      ctx.restore();
      /* 2026-12-11：使用者確認輸出是正方形(跟AR一樣)，不裁圓。clipCircle()保留備用。 */
    }
  };
})();
