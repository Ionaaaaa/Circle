/*
  ShadowPlugin v4
  - 商品(product)：貼地陰影（原本的斜切/擠壓效果），參數固定好，不對外開放調整，只留光源角度可切換
  - 代言人(person)：光暈陰影（不倒地、後方縮小微變形+模糊），允許超出畫布下緣

  ★ 新增：state.rot（旋轉角度，單位度，選填，預設0）
    做法「旋轉解耦」：旋轉只發生在「畫出來的視覺」，不影響任何拖曳/縮放判定──
    shadow-layout-receiver.js 那邊的 itemBounds/控制點/拖曳數學完全不用因為加了
    旋轉而改寫，一律照原本的軸對齊矩形算，只有真正呼叫 ctx.drawImage 之前才用
    ctx.rotate() 把「陰影+照片」這個整體繞著自己的中心點轉過去。
    影響範圍：drawGroundShadow / drawPersonGlow / renderPhotosOnly，
    以及 renderScene 裡拿去算「誰擋住誰」的遮罩繪製（不轉的話，旋轉過的商品，
    遮罩範圍會對不上實際畫出來的形狀，後面商品的陰影/光暈可能該被擋住的地方沒被擋住）。
*/
window.ShadowPlugin = (function () {
  'use strict';

  // ---- 固定死的預設值（不對外開放調整）----
  var FIXED = {
    soft: 16,
    fade: 120,
    occlude: 80,
    squash: 0.32,
    /* 2026-09 陰影尾端參數（跟 Iona 討論尾巴太銳利新增；2026-09 她在 demo 挑定 tailBlur=22、tailBlurStart=0.35，其餘維持原本值）：
       tailMid／tailMidAlpha：漸層中段位置與濃度（原本 0.55／0.85）
       tailBlur：尾端額外模糊 px（0＝關閉，即舊版樣子）；tailBlurStart：從根部到尾端的哪個位置開始換成模糊版；tailBlurSpan：從開始到完全模糊的過渡長度 */
    tailMid: 0.55,
    tailMidAlpha: 0.85,
    tailBlur: 22,
    tailBlurStart: 0.35,
    tailBlurSpan: 0.45
  };
  var ANGLE_PRESETS = { left: -35, top: 0, right: 35 };

  var opts = { angle: ANGLE_PRESETS.left, presetName: 'left', topY: null, bottomY: null, edgeFadePx: 0 };
  var products = {}; // id -> { img, silhouette, tinted, trim, type }
  var shadowRGB = '90,90,90'; // #5a5a5a，備用預設值——正式值改由configs/theme.json的shadow欄位載入後，app init時呼叫setShadowColorRGB()覆蓋過去，這裡的值只在theme.json載入失敗時當退路，兩邊要記得對得起來
  var rawBgRGB = null; // 未乘0.8的原始背景取樣色，供拍立得框底色使用；還沒 setBackground 過就是 null
  var fixedColor = false;

  /* ══════════ 影子碰到畫布邊緣淡出(2026-10) ══════════
     1200畫布現在只把「比較濃的影子」算進不能超出的範圍(見measureShadowBox)，
     很淡的尾巴允許超出畫布。為了不讓超出的那一點點在畫布邊緣變成一條硬切線，
     影子(只有影子，商品照片不動)在離畫布邊緣opts.edgeFadePx以內漸漸淡掉。
     預設0＝不淡出；1200畫布popup畫圖/匯出前呼叫setEdgeFade(px)打開、畫完關掉，
     其他呼叫端(各版位、MSBN自動合成)不受影響。 */
  function setEdgeFade(px) { opts.edgeFadePx = +px || 0; }
  function blitShadow(ctx, img, dx, dy) {
    var F = opts.edgeFadePx, W = ctx.canvas.width, H = ctx.canvas.height;
    var iw = img.width, ih = img.height;
    if (!F || (dx >= F && dy >= F && dx + iw <= W - F && dy + ih <= H - F)) { ctx.drawImage(img, dx, dy); return; }
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(iw)); c.height = Math.max(1, Math.ceil(ih));
    var cc = c.getContext('2d');
    cc.drawImage(img, 0, 0);
    cc.globalCompositeOperation = 'destination-in';
    // 四個邊各乘一次漸層遮罩(畫布座標→暫存圖座標要扣掉dx/dy)
    [[0, 0, F, 0], [W, 0, W - F, 0], [0, 0, 0, F], [0, H, 0, H - F]].forEach(function (e) {
      var g = cc.createLinearGradient(e[0] - dx, e[1] - dy, e[2] - dx, e[3] - dy);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,1)');
      cc.fillStyle = g; cc.fillRect(0, 0, c.width, c.height);
    });
    ctx.drawImage(c, dx, dy);
  }

  /* ══════════ 量「看得到的影子」範圍(2026-10) ══════════
     原本1200畫布判斷影子會不會超出，是用固定比例估(往旁邊預留0.24倍商品高度)，
     連最淡、幾乎看不到的尾巴都算進去，商品常常還很空就推不過去。改成實際畫一次
     這個素材的影子(只畫影子、不畫照片)，只把不透明度≥alphaMin的部分算進範圍。
     為了快，縮小到最長邊約MEASURE_MAX px畫在一張剛好夠大的暫存畫布上；影子形狀
     跟位置無關(只跟大小/角度/旋轉/位移有關)，所以可以畫在暫存畫布中間再換算回來。
     refW/refH＝實際畫布大小(陰影位移是畫布寬高的比例)。回傳畫布座標
     {l,t,r,b}；圖還沒載入好/量不到時回傳null，呼叫端退回原本估法。 */
  var MEASURE_MAX = 280;
  function measureShadowBox(state, alphaMin, refW, refH) {
    var p = products[state.id];
    if (!p || p.type === 'person' || !p.img || !p.img.complete || !p.img.naturalWidth) return null;
    var k = Math.min(1, MEASURE_MAX / Math.max(state.w, state.h, 1));
    var w2 = state.w * k, h2 = state.h * k;
    var offX = (state.shadowOffsetX || 0) * refW * k, offY = (state.shadowOffsetY || 0) * refH * k;
    var tw = Math.ceil(w2 * 3 + h2 * 1.6 + Math.abs(offX) * 2 + 160);
    var th = Math.ceil(h2 * 2.2 + Math.abs(offY) * 2 + 160);
    var c = document.createElement('canvas'); c.width = tw; c.height = th;
    var cc = c.getContext('2d');
    var st = {};
    for (var key in state) st[key] = state[key];
    st.w = w2; st.h = h2; st.x = tw / 2; st.y = th * 0.55;
    st.shadowOffsetX = offX / tw; st.shadowOffsetY = offY / th; // plugin是乘ctx.canvas寬高，換算回同樣的px
    delete st.groundAnchorX; delete st.groundAnchorY;
    var savedF = opts.edgeFadePx; opts.edgeFadePx = 0;
    try { renderScene(cc, [st], true); } finally { opts.edgeFadePx = savedF; }
    var d = cc.getImageData(0, 0, tw, th).data, th8 = Math.round((alphaMin || 0.12) * 255);
    var x0 = tw, y0 = th, x1 = -1, y1 = -1;
    for (var y = 0; y < th; y++) {
      var row = y * tw * 4;
      for (var x = 0; x < tw; x++) {
        if (d[row + x * 4 + 3] >= th8) {
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return { l: state.x, t: state.y, r: state.x, b: state.y, empty: true };
    return { l: state.x + (x0 - st.x) / k, r: state.x + (x1 + 1 - st.x) / k,
             t: state.y + (y0 - st.y) / k, b: state.y + (y1 + 1 - st.y) / k };
  }
  var products = {}; // id -> { img, silhouette, tinted, trim, type }
  var shadowRGB = '90,90,90'; // #5a5a5a，備用預設值——正式值改由configs/theme.json的shadow欄位載入後，app init時呼叫setShadowColorRGB()覆蓋過去，這裡的值只在theme.json載入失敗時當退路，兩邊要記得對得起來
  var rawBgRGB = null; // 未乘0.8的原始背景取樣色，供拍立得框底色使用；還沒 setBackground 過就是 null
  var fixedColor = false;

  function setAngle(preset) {
    if (typeof preset === 'number') { opts.angle = preset; opts.presetName = null; return; }
    if (ANGLE_PRESETS[preset] != null) { opts.angle = ANGLE_PRESETS[preset]; opts.presetName = preset; }
  }
  function configureZone(topY, bottomY) { opts.topY = topY; opts.bottomY = bottomY; }

  function setShadowColorRGB(rgbStr) {
    shadowRGB = rgbStr; fixedColor = true;
    Object.keys(products).forEach(function (id) { tintProduct(id); });
  }
  function getShadowColorRGB() { return shadowRGB; }
  function unlockShadowColor() { fixedColor = false; }

  function setBackground(bgImg) {
    if (fixedColor) return;
    if (!bgImg || !bgImg.naturalWidth) return;
    try {
      var c = document.createElement('canvas');
      c.width = 40; c.height = 40;
      var cctx = c.getContext('2d');
      var sampleH = Math.max(1, Math.floor(bgImg.naturalHeight * 0.35));
      cctx.drawImage(bgImg, 0, bgImg.naturalHeight - sampleH, bgImg.naturalWidth, sampleH, 0, 0, 40, 40);
      var d = cctx.getImageData(0, 0, 40, 40).data;
      var r = 0, g = 0, b = 0, n = 0;
      for (var i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      r = r / n; g = g / n; b = b / n;
      /* 原始平均色（沒乘0.8）另外留一份給拍立得框底色用（getRawBackgroundRGB）——
         shadowRGB 是刻意調暗過的貼地陰影顏色，直接拿來當拍立得的紙底色會髒髒暗暗的，不對。 */
      rawBgRGB = Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b);
      shadowRGB = Math.round(r * 0.8) + ',' + Math.round(g * 0.8) + ',' + Math.round(b * 0.8);
    } catch (e) {
      console.warn('ShadowPlugin.setBackground: 無法取樣背景顏色，改用預設色', e);
    }
    Object.keys(products).forEach(function (id) { tintProduct(id); });
  }
  function getRawBackgroundRGB() { return rawBgRGB; }

  function buildSilhouette(img) {
    var c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    var ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, c.width, c.height);
    return c;
  }
  function tintProduct(id) {
    var p = products[id];
    if (!p || !p.silhouette) return;
    var tinted = document.createElement('canvas');
    tinted.width = p.silhouette.width; tinted.height = p.silhouette.height;
    var tctx = tinted.getContext('2d');
    tctx.drawImage(p.silhouette, 0, 0);
    tctx.globalCompositeOperation = 'source-in';
    tctx.fillStyle = 'rgb(' + shadowRGB + ')';
    tctx.fillRect(0, 0, tinted.width, tinted.height);
    p.tinted = tinted;
  }

  function detectAlphaTrim(img) {
    var c = document.createElement('canvas');
    var maxDim = 300;
    var scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    var w = Math.max(1, Math.round(img.naturalWidth * scale));
    var h = Math.max(1, Math.round(img.naturalHeight * scale));
    c.width = w; c.height = h;
    var cctx = c.getContext('2d');
    cctx.drawImage(img, 0, 0, w, h);
    var top = 0, bottom = 0, left = 0, right = 0;
    try {
      var d = cctx.getImageData(0, 0, w, h).data;
      var minY = h, maxY = -1, minX = w, maxX = -1;
      var alphaThresh = 10;
      /* 2026-07-28 跟 Iona 確認新增：左右也一併偵測（不再像原本只找 y 就 break），
         算法比照 shadow-layout-receiver.js 的 calcTightBoundsRatio()，只是這裡回傳的是
         上下左右各自的留白比例，不是單一個緊密框物件——drawGroundShadow() 只需要
         left/right 拿來算水平置中修正，不需要完整的 tight bounds。 */
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          var a = d[(y * w + x) * 4 + 3];
          if (a > alphaThresh) {
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
          }
        }
      }
      if (maxY >= 0) {
        top = minY / h; bottom = (h - 1 - maxY) / h;
        left = minX / w; right = (w - 1 - maxX) / w;
      }
    } catch (e) {
      console.warn('ShadowPlugin: 無法偵測透明留白，影子支點改用圖片原始邊界', e);
    }
    return { top: top, bottom: bottom, left: left, right: right };
  }

  // type: 'product'（貼地陰影，預設） 或 'person'（光暈陰影，可超出畫布下緣）
  // isTicket：電子票券繳費專案新增——券樣槽位(見coupon-ticket.js)不管type是不是
  // 'product'，一律改走drawEllipseShadow()（底部單純橢圓陰影），不套用一般商品
  // 那組貼地斜切陰影（券是扁平卡片，斜切/擠壓陰影套上去看起來會很奇怪，見使用者
  // 需求：「券樣的陰影想單獨做一個合適的」）。
  function registerProduct(id, imgEl, type, isTicket) {
    return new Promise(function (resolve) {
      function build() {
        var silhouette = buildSilhouette(imgEl);
        var trim = detectAlphaTrim(imgEl);
        products[id] = { img: imgEl, silhouette: silhouette, tinted: null, trim: trim, type: type || 'product', isTicket: !!isTicket };
        tintProduct(id);
        resolve(products[id]);
      }
      if (imgEl.complete && imgEl.naturalWidth) build();
      else imgEl.onload = build;
    });
  }

  function removeProduct(id) { delete products[id]; }
  function getType(id) { return products[id] ? products[id].type : null; }

  /* 接地補強陰影用的暫存畫布（共用一張，尺寸不同才重設，避免每次重繪都新建畫布） */
  var _contactTmp = null;
  function getContactTmp(w, h) {
    if (!_contactTmp) _contactTmp = document.createElement('canvas');
    if (_contactTmp.width !== w || _contactTmp.height !== h) { _contactTmp.width = w; _contactTmp.height = h; }
    else _contactTmp.getContext('2d').clearRect(0, 0, w, h);
    return _contactTmp;
  }

  function stampLayer(targetCtx, tinted, ox, oy, pw, ph, shear, squash, spread, totalAlpha, samples) {
    if (!tinted) return;
    targetCtx.save();
    targetCtx.globalCompositeOperation = 'multiply';
    targetCtx.globalAlpha = totalAlpha / samples;
    for (var i = 0; i < samples; i++) {
      var ang = (i / samples) * Math.PI * 2 * 2.4;
      var rad = spread * Math.sqrt((i + 0.5) / samples);
      var dx = Math.cos(ang) * rad;
      var dy = Math.sin(ang) * rad * 0.4;
      targetCtx.save();
      targetCtx.translate(ox + dx, oy + dy);
      targetCtx.transform(1, 0, shear, squash, 0, 0);
      targetCtx.drawImage(tinted, -pw / 2, -ph, pw, ph);
      targetCtx.restore();
    }
    targetCtx.restore();
  }

  /* 旋轉輔助：繞 (cx,cy) 把 ctx 轉 rotDeg 度，執行 fn()，再還原。
     rotDeg 為 0 或 undefined 時直接呼叫 fn()，不做多餘的 save/restore。 */
  function withRotation(ctx, cx, cy, rotDeg, fn) {
    if (!rotDeg) { fn(); return; }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rotDeg * Math.PI / 180);
    ctx.translate(-cx, -cy);
    fn();
    ctx.restore();
  }

  // ---- 商品：貼地陰影（原本效果，參數已固定） ----
  function drawGroundShadow(ctx, id, state, occluderMask, skipPhoto) {
    var p = products[id];
    if (!p || !p.tinted) return;

    var pw = state.w, ph = state.h;
    var cx = state.x;
    var squash = FIXED.squash;
    var trimBottomPad = p.trim ? p.trim.bottom * ph : 0;
    var py = state.y + trimBottomPad; // 貼照片本體用：1:1 沒有形變，留白要整段補回去才會對齊
    /* 影子錨點跟貼照片的錨點不能共用同一個 py──
       貼地陰影會整張被 squash（0.32）壓扁，PNG 下緣的透明留白也會被同比例壓扁，
       所以影子錨點只需要補回「壓扁後」的留白量（trimBottomPad*squash），
       如果比照貼照片那樣補回整段沒壓縮的 trimBottomPad，留白越多錨點就會被推得越低，
       壓扁後影子的可視範圍反而懸空浮在商品下方（PNG 留白比例小的圖幾乎看不出來，比例大的就會明顯脫開）。 */
    /* 2026-09新增：陰影獨立位置位移（畫布寬/高的比例，見shadow-layout-receiver.js的
       setShadowOffset()）。整組陰影（接地補強＋主斜切陰影）一起平移，商品照片本體
       位置完全不動；位移量是相對於「商品目前的陰影錨點」，所以商品被拖曳/縮放時，
       陰影會跟著一起走、維持你調好的相對位置。 */
    var shadowOffX = (state.shadowOffsetX || 0) * ctx.canvas.width;
    var shadowOffY = (state.shadowOffsetY || 0) * ctx.canvas.height;
    var shadowGroundY = state.y + trimBottomPad * squash + shadowOffY;

    /* 2026-07-28 跟 Iona 確認新增：水平置中修正——只影響「影子」的水平支點，
       商品照片本身的位置（py、cx - pw/2 那段）完全不動。如果商品PNG左右留白不對稱
       （例如商品整個偏在圖片左邊、右邊留白比較多），影子的傾斜支點原本是抓整張
       原圖的中心，會跟商品視覺上的真正中心對不齊，讓斜切看起來像整個偏移，不只是
       刻意的斜切角度而已。這裡用 trim.left/trim.right 算出偏移量，只套用在
       shadowCx（下面畫影子用），pivotX／cx（商品照片、旋轉樞紐）維持原樣。 */
    var trimCenterOffsetX = p.trim ? (p.trim.left - p.trim.right) * pw / 2 : 0;
    /* ★2026-10修正「留白左右不對稱的商品，陰影會左右偏」：cx(state.x)本來就是
       「整張PNG(含透明留白)」的中心，陰影輪廓(silhouette/tinted)也是整張圖，
       兩者本來就對齊；上面的trimCenterOffsetX再加一次等於把整個陰影又往旁邊推
       (trim.left-trim.right)*pw/2，留白越不對稱偏越多(實測左留白50%/右留白5%、
       商品寬500px時偏112px)。改成不加，trimCenterOffsetX保留不用。
       跟Mall SKBN那次修正同一個根源(x是整張圖中心vs有色範圍中心的認定不一致)。 */
    var shadowCx = cx + shadowOffX;

    /* 2026-07-28 跟 Iona 確認新增：陰影不跟著商品旋轉。
       原本 withRotation() 包住整段（補強陰影＋主陰影＋照片），旋轉商品時陰影會
       跟著轉。現在改成：陰影（補強陰影、主斜切陰影）直接畫在未旋轉的 ctx 上，
       只有商品照片本身包在 withRotation() 裡面旋轉。旋轉樞紐 pivotX/pivotY 只
       給照片旋轉用，不影響陰影的錨點計算（shadowCx/shadowGroundY 維持原樣）。 */
    var pivotX = cx, pivotY = state.y - ph / 2;
    var rot = state.rot || 0;

    /* 陰影獨立 X/Y 縮放（跟商品照片本體大小/位置完全脫鉤）：
       spw/sph 只給下面「主斜切陰影」那一段使用，商品照片本體（withRotation()裡
       drawImage(p.img,...)那行）跟緊接在下面的「接地補強陰影」永遠吃原始 pw/ph，
       不受這兩個倍率影響——接地補強陰影是模擬商品實際接地的那一小條，不管左右
       主陰影怎麼調，接地的地方視覺上都該維持一致。 */
    var shadowScaleX = state.shadowScaleX || 1;
    var shadowScaleY = state.shadowScaleY || 1;
    var spw = pw * shadowScaleX;
    var sph = ph * shadowScaleY;

    /* 2026-07-28 跟 Iona 確認新增／調整：接地補強陰影，改成固定 3px（原本試過
       用比例、5px、都覺得太厚，最後定案固定 3px）。
       做法：把商品去背輪廓整張稍微「往下拉長」3px，上緣固定不動、只有下緣往外
       延伸，這樣多出來的部分才會從商品照片底下露出來，形成補強陰影；商品照片
       畫在最上層蓋掉其餘部分，不影響原本外觀。
       2026-07-28 再跟 Iona 確認：商品一旦旋轉，這層補強陰影就不畫——它是貼著
       商品「未旋轉」的原始輪廓算的，旋轉之後商品實際角度變了，這層陰影不會
       跟著轉，位置會兜不起來，乾脆直接跳過，只保留原本的主斜切陰影。 */
    /* 2026-09 跟 Iona 確認改版：接地補強陰影只留「商品下緣正下方 2px」那一條。
       做法：把商品輪廓整個往下平移 2px，再用商品原本的輪廓把中間挖掉（destination-out），
       剩下的就是只有貼著商品下緣、寬度 2px 的一圈細線，商品身形範圍內不會有任何陰影。
       （原本是把輪廓往下拉長3px，側邊/斜面也會露出一點，商品移動陰影時甚至會看到整個身形。）
       這條接地線永遠貼在商品本體正下方，不跟陰影位置位移（shadowOffsetX/Y）走——位移只動
       後面那層主陰影；接地線是「商品實際碰到地面的地方」，離開商品就沒意義了。 */
    if (!rot) {
      var CONTACT_PX = 2;
      var cw = Math.ceil(pw) + 2, ch = Math.ceil(ph) + CONTACT_PX + 2;
      var ct = getContactTmp(cw, ch);
      var cc = ct.getContext('2d');
      cc.globalCompositeOperation = 'source-over';
      cc.drawImage(p.tinted, 0, CONTACT_PX, pw, ph);
      cc.globalCompositeOperation = 'destination-out';
      cc.drawImage(p.tinted, 0, 0, pw, ph);
      cc.globalCompositeOperation = 'source-over';
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.55; // 2026-07-28 跟 Iona 確認：從 0.4 加深一點
      blitShadow(ctx, ct, cx - pw / 2, py - ph);
      ctx.restore();
    }

    var angle = opts.angle * Math.PI / 180;
    var soft = FIXED.soft;
    var fadeMul = FIXED.fade / 100;
    var occludeStrength = FIXED.occlude / 100;
    var shear = Math.tan(angle * 0.55);
    var maxSpread = soft * 1.8;

    /* 2026-08 跟使用者確認：光源角度選「中」（原本按鈕文字是「上」，代表
       光源正上方、angle=0、完全沒有斜切）時，只要接地補強陰影那一小條就好，
       不要再疊主斜切陰影——主斜切陰影在angle=0時視覺上就是一坨直直往下的
       模糊陰影，跟接地補強陰影疊在一起反而顯得厚重/多餘，選「中」乾脆整段
       跳過，只留最單純的接地陰影。 */
    if (opts.presetName !== 'top') {
      var halfW = spw / 2 + Math.abs(shear) * sph + maxSpread * 2 + 20;
      var tempW = Math.ceil(halfW * 2);
      var tempH = Math.ceil(sph * squash * 2 + maxSpread * 2 + 40);
      var anchorX = halfW;
      var anchorY = Math.ceil(tempH * 0.5);

      var tmp = document.createElement('canvas');
      tmp.width = tempW; tmp.height = tempH;
      var tctx = tmp.getContext('2d');

      stampLayer(tctx, p.tinted, anchorX, anchorY, spw, sph, shear, squash, soft * 1.8, 0.28, 12);
      stampLayer(tctx, p.tinted, anchorX, anchorY, spw, sph, shear, squash, soft * 0.8, 0.4, 10);
      stampLayer(tctx, p.tinted, anchorX, anchorY, spw, sph, shear, squash, soft * 0.25, 0.35, 6);

      if (occludeStrength > 0 && occluderMask) {
        tctx.save();
        tctx.globalCompositeOperation = 'destination-out';
        tctx.globalAlpha = occludeStrength;
        tctx.drawImage(occluderMask, -(shadowCx - anchorX), -(shadowGroundY - anchorY));
        tctx.restore();
      }

      var tipX = -shear * sph * fadeMul;
      var tipY = -squash * sph * fadeMul - soft * 0.6;

      /* 尾端漸進模糊：根部維持原本較清楚的邊緣（接地感），越往尾端越換成模糊版本，
         尾巴才不會在商品輪廓頂端留下一條銳利的硬邊。tailBlur=0 時整段不執行，畫面跟原本完全一樣。 */
      if (FIXED.tailBlur > 0) {
        var bs = Math.max(0, Math.min(0.9, FIXED.tailBlurStart));
        var be = Math.min(1, bs + Math.max(0.05, FIXED.tailBlurSpan));
        var blurred = document.createElement('canvas');
        blurred.width = tempW; blurred.height = tempH;
        var bctx = blurred.getContext('2d');
        bctx.filter = 'blur(' + FIXED.tailBlur + 'px)';
        bctx.drawImage(tmp, 0, 0);
        bctx.filter = 'none';
        var gb = bctx.createLinearGradient(anchorX, anchorY, anchorX + tipX, anchorY + tipY);
        gb.addColorStop(0, 'rgba(255,255,255,0)');
        gb.addColorStop(bs, 'rgba(255,255,255,0)');
        gb.addColorStop(be, 'rgba(255,255,255,1)');
        gb.addColorStop(1, 'rgba(255,255,255,1)');
        bctx.globalCompositeOperation = 'destination-in';
        bctx.fillStyle = gb; bctx.fillRect(0, 0, tempW, tempH);
        var gs = tctx.createLinearGradient(anchorX, anchorY, anchorX + tipX, anchorY + tipY);
        gs.addColorStop(0, 'rgba(255,255,255,1)');
        gs.addColorStop(bs, 'rgba(255,255,255,1)');
        gs.addColorStop(be, 'rgba(255,255,255,0)');
        gs.addColorStop(1, 'rgba(255,255,255,0)');
        tctx.globalCompositeOperation = 'destination-in';
        tctx.fillStyle = gs; tctx.fillRect(0, 0, tempW, tempH);
        tctx.globalCompositeOperation = 'lighter';
        tctx.drawImage(blurred, 0, 0);
        /* 模糊版會往接地線下方暈開，下面統一的 5px 硬裁切會在那邊留一條直線邊，
           所以這裡先把接地線下緣做一小段羽化（anchorY-2 → anchorY+5），硬裁切就看不出來了。 */
        tctx.globalCompositeOperation = 'destination-in';
        var gf = tctx.createLinearGradient(0, anchorY - 2, 0, anchorY + 5);
        gf.addColorStop(0, 'rgba(255,255,255,1)');
        gf.addColorStop(1, 'rgba(255,255,255,0)');
        tctx.fillStyle = gf; tctx.fillRect(0, 0, tempW, tempH);
        tctx.globalCompositeOperation = 'source-over';
      }
      tctx.globalCompositeOperation = 'destination-in';
      var grad = tctx.createLinearGradient(anchorX, anchorY, anchorX + tipX, anchorY + tipY);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(FIXED.tailMid, 'rgba(255,255,255,' + FIXED.tailMidAlpha + ')');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      tctx.fillStyle = grad;
      tctx.fillRect(0, 0, tempW, tempH);
      tctx.globalCompositeOperation = 'source-over';

      /* 柔化用的「霧化取樣」（stampLayer 裡的 spread 抖動）本來就會讓陰影邊緣稍微
         超出接地線一點點，商品底部以下超過約5px的部分裁掉，避免陰影明顯滲到商品
         下緣之外。裁切範圍用畫布寬度*3當左右保險值（涵蓋斜切後可能跑到很旁邊的
         情況），不影響左右延伸，只切掉下緣。 */
      ctx.save();
      ctx.beginPath();
      var clipMarginBelow = 5;
      var clipSpanX = ctx.canvas.width * 3;
      ctx.rect(shadowCx - clipSpanX, shadowGroundY - clipSpanX, clipSpanX * 2, clipSpanX + clipMarginBelow);
      ctx.clip();
      ctx.globalCompositeOperation = 'multiply';
      blitShadow(ctx, tmp, shadowCx - anchorX, shadowGroundY - anchorY);
      ctx.restore();
    }

    if (!skipPhoto && p.img.complete && p.img.naturalWidth) {
      withRotation(ctx, pivotX, pivotY, rot, function () {
        ctx.drawImage(p.img, cx - pw / 2, py - ph, pw, ph);
      });
    }
  }

  // ---- 代言人：光暈陰影（不倒地、後方縮小+微變形+模糊，可超出畫布下緣；跟隨主光源方向；碰到商品變透明） ----
  function drawPersonGlow(ctx, id, state, occluderMask, skipPhoto) {
    var p = products[id];
    if (!p || !p.silhouette) return;

    var pw = state.w, ph = state.h;
    var cx = state.x;
    var trimBottomPad = p.trim ? p.trim.bottom * ph : 0;
    var py = state.y + trimBottomPad;

    var pivotX = cx, pivotY = state.y - ph / 2;
    var rot = state.rot || 0;

    withRotation(ctx, pivotX, pivotY, rot, function () {
      var angle = opts.angle * Math.PI / 180;
      var shear = Math.tan(angle * 0.55);

      var glowScale = 0.93;
      var offsetX = -shear * ph * 0.08;  // 離人物更近一點
      var offsetY = ph * 0.018 + Math.abs(shear) * ph * 0.008;
      var deformX = 0.97, deformY = 1.03;
      var blurPx = Math.max(6, Math.round(pw * 0.035)); // 更模糊
      var alpha = 0.24; // 更淡

      var gw = pw * glowScale * deformX;
      var gh = ph * glowScale * deformY;
      var gx = cx + offsetX;
      var gy = py + offsetY;
      /* 2026-09新增：陰影獨立位置位移也套用在代言人光暈上。這段在withRotation()裡面，
         座標系已經跟著人物轉過，所以位移量要先反向旋轉，讓光暈實際移動的方向
         永遠是畫面上的左右/上下，不是人物自己的左右/上下。 */
      var sox = (state.shadowOffsetX || 0) * ctx.canvas.width;
      var soy = (state.shadowOffsetY || 0) * ctx.canvas.height;
      if (rot) {
        var rr = -rot * Math.PI / 180, rc = Math.cos(rr), rs = Math.sin(rr);
        var rx = sox * rc - soy * rs;
        soy = sox * rs + soy * rc; sox = rx;
      }
      gx += sox; gy += soy;

      var tmp = document.createElement('canvas');
      tmp.width = ctx.canvas.width; tmp.height = ctx.canvas.height;
      var tctx = tmp.getContext('2d');
      tctx.filter = 'blur(' + blurPx + 'px)';
      tctx.globalAlpha = alpha;
      tctx.drawImage(p.silhouette, gx - gw / 2, gy - gh, gw, gh);
      tctx.filter = 'none';

      if (occluderMask) {
        tctx.globalAlpha = 1;
        tctx.globalCompositeOperation = 'destination-out';
        tctx.drawImage(occluderMask, 0, 0);
        tctx.globalCompositeOperation = 'source-over';
      }

      ctx.drawImage(tmp, 0, 0);

      if (!skipPhoto && p.img.complete && p.img.naturalWidth) {
        ctx.drawImage(p.img, cx - pw / 2, py - ph, pw, ph);
      }
    });
  }

  // ---- 券樣（電子票券繳費專案新增）：單純底部橢圓陰影，不做貼地斜切/擠壓 ----
  // 券是扁平卡片，跟商品那種有厚度、立起來的物件視覺邏輯不一樣，套用同一組
  // 斜切+擠壓陰影效果會不自然；改成一個柔和模糊的橢圓貼在券的正下方，不隨
  // 光源角度改變形狀（只有商品的貼地陰影會跟著光源角度斜切），比較像一張
  // 卡片安穩地平放在桌面上的感覺。陰影本身不隨券的旋轉角度轉動——跟商品的
  // drawGroundShadow同一個既有慣例（見上面「陰影不跟著商品旋轉」的說明），
  // 只有券的照片本體會旋轉。
  function drawEllipseShadow(ctx, id, state, occluderMask, skipPhoto) {
    var p = products[id];
    if (!p) return;

    var pw = state.w, ph = state.h;
    var cx = state.x;
    var trimBottomPad = p.trim ? p.trim.bottom * ph : 0;
    var py = state.y + trimBottomPad;
    // 旋轉支點定位在素材左右／上下的正中間（不是底部，也不是一般商品
    // drawGroundShadow用的置中公式，這裡直接用trim校正後的py反推正中心，
    // 確保左右(cx)、上下都精準置中）。
    var pivotX = cx, pivotY = py - ph / 2;
    var rot = state.rot || 0;

    var ellW = pw * 0.86;
    var ellH = Math.max(8, ph * 0.14);
    var ellCx = cx;
    var ellCy = py - ellH * 0.25; // 稍微往上收，貼近券的下緣、不整條懸空

    var tmp = document.createElement('canvas');
    tmp.width = ctx.canvas.width; tmp.height = ctx.canvas.height;
    var tctx = tmp.getContext('2d');
    tctx.save();
    tctx.translate(ellCx, ellCy);
    tctx.scale(1, ellH / ellW);
    var grad = tctx.createRadialGradient(0, 0, 0, 0, 0, ellW / 2);
    grad.addColorStop(0, 'rgba(' + shadowRGB + ',0.65)');
    grad.addColorStop(0.7, 'rgba(' + shadowRGB + ',0.4)');
    grad.addColorStop(1, 'rgba(' + shadowRGB + ',0)');
    tctx.fillStyle = grad;
    tctx.beginPath();
    tctx.arc(0, 0, ellW / 2, 0, Math.PI * 2);
    tctx.fill();
    tctx.restore();

    if (occluderMask) {
      tctx.globalCompositeOperation = 'destination-out';
      tctx.globalAlpha = FIXED.occlude / 100;
      tctx.drawImage(occluderMask, 0, 0);
      tctx.globalCompositeOperation = 'source-over';
      tctx.globalAlpha = 1;
    }

    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(tmp, 0, 0);
    ctx.restore();

    if (!skipPhoto && p.img.complete && p.img.naturalWidth) {
      withRotation(ctx, pivotX, pivotY, rot, function () {
        ctx.drawImage(p.img, cx - pw / 2, py - ph, pw, ph);
      });
    }
  }

  /* 券樣橢圓陰影開關——使用者反映先隱藏起來看看效果，改成false。程式碼/
     drawEllipseShadow()函式本身都還在，之後要恢復只要改回true即可，不用
     重寫。貼地陰影(drawGroundShadow)不受影響，維持照常顯示。 */
  var SHOW_TICKET_ELLIPSE_SHADOW = false;

  /* ══════════════════ 商品旋轉後重新畫影子(2026-10) ══════════════════
     參考同事JBP編輯器(js/bn-shadow-plugin.js)的做法：「先把商品圖轉好，再用轉好的
     那張去算影子」。原本旋轉時影子是用「沒旋轉的輪廓」畫的，商品轉了角度，影子
     形狀、碰地位置都不會跟著變。現在商品有旋轉時：
       ① 把商品原圖照目前角度轉好，畫進一張外接矩形大小的暫存圖(代理圖)
       ② 代理圖當成「沒有旋轉的商品」交給原本那套陰影算法(接地陰影＋主斜切陰影)，
          地面線自動變成旋轉後輪廓的最低點，影子形狀也是旋轉後的輪廓
       ③ 商品照片本身還是用原圖旋轉畫(不用代理圖，畫質不會因為多轉一次變糊)
     代理圖的位置：照片是繞(state.x, state.y-h/2)旋轉的，整張圖中心離樞紐(0, 底部留白)，
     轉完後中心在(x - pad*sin, 樞紐y + pad*cos)，外接矩形以這點為中心。
     代理圖依角度快取在商品上，角度沒變就沿用；解析度上限ROT_PROXY_MAX，影子本來就是
     模糊的，不需要原圖那麼大。ROTATED_SHADOW=false可以整個關掉、退回舊行為。 */
  var ROTATED_SHADOW = true;
  var ROT_PROXY_MAX = 900;

  function getRotatedProxy(p, rotDeg) {
    var key = Math.round(rotDeg * 10) / 10;
    if (p._rotProxy && p._rotProxy.key === key && p._rotProxy.src === p.img) return p._rotProxy;
    var W = p.img.naturalWidth, H = p.img.naturalHeight;
    var s = Math.min(1, ROT_PROXY_MAX / Math.max(W, H));
    var Ws = W * s, Hs = H * s;
    var rad = key * Math.PI / 180;
    var co = Math.abs(Math.cos(rad)), si = Math.abs(Math.sin(rad));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(Ws * co + Hs * si));
    c.height = Math.max(1, Math.ceil(Ws * si + Hs * co));
    var cctx = c.getContext('2d');
    cctx.imageSmoothingEnabled = true;
    cctx.imageSmoothingQuality = 'high';
    cctx.translate(c.width / 2, c.height / 2);
    cctx.rotate(rad);
    cctx.drawImage(p.img, -Ws / 2, -Hs / 2, Ws, Hs);
    // 讓下面buildSilhouette/detectAlphaTrim把canvas當成圖片用
    c.naturalWidth = c.width; c.naturalHeight = c.height; c.complete = true;
    var proxy = { img: c, silhouette: buildSilhouette(c), tinted: null, trim: detectAlphaTrim(c), type: 'product' };
    p._rotProxy = { key: key, src: p.img, proxy: proxy };
    return p._rotProxy;
  }

  /* 有旋轉的商品：用代理圖畫影子＋原圖旋轉畫照片，處理完回傳true；沒旋轉回傳false照舊畫 */
  function drawRotatedShadowItem(ctx, id, state, occluderMask, skipPhoto) {
    var p = products[id];
    var rot = state.rot || 0;
    if (!(ROTATED_SHADOW && rot && p && p.img && p.img.complete && p.img.naturalWidth)) return false;
    var rp = getRotatedProxy(p, rot);
    var proxy = rp.proxy;
    var pw = state.w, ph = state.h;
    var pad = p.trim ? p.trim.bottom * ph : 0;
    var rad = rp.key * Math.PI / 180, sn = Math.sin(rad), cs = Math.cos(rad);
    var co = Math.abs(cs), si = Math.abs(sn);
    var bw = pw * co + ph * si, bh = pw * si + ph * co;
    var crx = state.x - pad * sn, cry = (state.y - ph / 2) + pad * cs;
    var proxyId = id + '__rotShadow';
    products[proxyId] = proxy;
    if (proxy.tintedRGB !== shadowRGB && typeof tintProduct === 'function') { tintProduct(proxyId); proxy.tintedRGB = shadowRGB; } // 代理圖第一次用/換過顏色：先上色
    var st2 = {};
    for (var k in state) st2[k] = state[k];
    st2.id = proxyId; st2.rot = 0;
    st2.w = bw; st2.h = bh;
    st2.x = crx;
    st2.y = cry + bh / 2 - (proxy.trim ? proxy.trim.bottom * bh : 0); // 旋轉後輪廓真正碰地的那條線
    delete st2.groundAnchorX; delete st2.groundAnchorY;
    drawGroundShadow(ctx, proxyId, st2, occluderMask, true); // 只畫影子
    if (!skipPhoto) {
      var py = state.y + pad;
      withRotation(ctx, state.x, state.y - ph / 2, rot, function () {
        ctx.drawImage(p.img, state.x - pw / 2, py - ph, pw, ph);
      });
    }
    return true;
  }

  /* 2026-10：每個素材可以有自己的光源角度(state.lightAngle：'left'|'top'|'right')——
     畫這個素材之前暫時切換成它的角度，畫完還原成全部共用的角度，其他素材不受影響。 */
  function drawItem(ctx, id, state, occluderMask, skipPhoto) {
    var la = state && state.lightAngle;
    if (!la || ANGLE_PRESETS[la] == null) { drawItemInner(ctx, id, state, occluderMask, skipPhoto); return; }
    var savedAngle = opts.angle, savedName = opts.presetName;
    setAngle(la);
    try { drawItemInner(ctx, id, state, occluderMask, skipPhoto); }
    finally { opts.angle = savedAngle; opts.presetName = savedName; }
  }
  function drawItemInner(ctx, id, state, occluderMask, skipPhoto) {
    var type = getType(id);
    var p = products[id];
    if (type === 'person') {
      drawPersonGlow(ctx, id, state, occluderMask, skipPhoto);
    } else if (type === 'plain') {
      drawPlain(ctx, id, state, skipPhoto); // 2026-12-11：Deco小元素，見下方drawPlain()
    } else if (p && p.isTicket) {
      /* 使用者反映：橢圓陰影是額外加上去的效果，不是要取代掉原本商品共用
         的貼地陰影（跟其他曝品一樣會隨「陰影寬度/陰影長度」滑桿、光源角度
         調整）——所以券樣兩個陰影都要畫：先畫橢圓陰影(只畫陰影，
         skipPhoto=true，照片交給下面drawGroundShadow畫，不會畫兩次)，
         再照常畫一般商品的貼地陰影+照片本體，讓券樣可以跟其他曝品一起
         用同一組共用陰影參數編輯，不會因為isTicket就變成外於這套機制的
         特例。★2026-08：橢圓陰影先隱藏(SHOW_TICKET_ELLIPSE_SHADOW=false)。 */
      if(SHOW_TICKET_ELLIPSE_SHADOW) drawEllipseShadow(ctx, id, state, occluderMask, true);
      { if (!drawRotatedShadowItem(ctx, id, state, occluderMask, skipPhoto)) drawGroundShadow(ctx, id, state, occluderMask, skipPhoto); }
    } else {
      { if (!drawRotatedShadowItem(ctx, id, state, occluderMask, skipPhoto)) drawGroundShadow(ctx, id, state, occluderMask, skipPhoto); }
    }
  }


  /* ---- 'plain'類型(2026-12-11，從寢具集點的KV小元素移植)：只畫圖片本身+旋轉，
     不套用任何陰影/光暈。給公版Deco小元素用(見shadow-popup.js的toggleDeco())。
     position/rotation算法跟drawGroundShadow()一致。 */
  function drawPlain(ctx, id, state, skipPhoto) {
    var p = products[id];
    if (!p || skipPhoto) return;
    if (!p.img.complete || !p.img.naturalWidth) return;
    var pw = state.w, ph = state.h;
    var cx = state.x;
    var trimBottomPad = p.trim ? p.trim.bottom * ph : 0;
    var py = state.y + trimBottomPad;
    var pivotX = cx, pivotY = state.y - ph / 2;
    withRotation(ctx, pivotX, pivotY, state.rot || 0, function () {
      ctx.drawImage(p.img, cx - pw / 2, py - ph, pw, ph);
    });
  }

  function renderScene(ctx, items, skipPhoto) {
    // 給「代言人光暈」用的完整遮罩：所有商品 + 所有代言人本身的輪廓都算進去，
    // 這樣不管是碰到商品、還是兩個代言人互相重疊，重疊處的光暈都會消失
    // （旋轉過的 item 也要把輪廓畫在正確的旋轉後位置，遮罩才會準）
    var personGlowMask = document.createElement('canvas');
    personGlowMask.width = ctx.canvas.width;
    personGlowMask.height = ctx.canvas.height;
    var pgctx = personGlowMask.getContext('2d');
    items.forEach(function (state) {
      var p = products[state.id];
      // 'plain'(Deco小元素)不參與遮罩，不去擋住商品陰影/人物光暈
      if (p && p.silhouette && p.type !== 'plain') {
        var pad = p.trim ? p.trim.bottom * state.h : 0;
        var py = state.y + pad;
        var pivotY = state.y - state.h / 2;
        withRotation(pgctx, state.x, pivotY, state.rot || 0, function () {
          pgctx.drawImage(p.silhouette, state.x - state.w / 2, py - state.h, state.w, state.h);
        });
      }
    });

    // 給「商品貼地陰影」用的遮罩：沿用原本邏輯，只有已經畫過的商品才會擋住後面商品的陰影
    var runningMask = document.createElement('canvas');
    runningMask.width = ctx.canvas.width;
    runningMask.height = ctx.canvas.height;
    var rmctx = runningMask.getContext('2d');

    // 疊放順序：直接尊重呼叫端給的陣列順序（陣列前面＝後方，後面＝前方），
    // 方便外部提供「手動拖曳排序的圖層清單」；不再自動依 Y 座標排序，
    // 避免身形較高/較長的人物因為錨點 Y 值大就一律被排到最前面。
    var order = items;
    order.forEach(function (state) {
      var p = products[state.id];
      var isPerson = p && p.type === 'person';
      drawItem(ctx, state.id, state, isPerson ? personGlowMask : runningMask, skipPhoto);
      if (p && p.silhouette && !isPerson && p.type !== 'plain') {
        var pad = p.trim ? p.trim.bottom * state.h : 0;
        var py = state.y + pad;
        var pivotY = state.y - state.h / 2;
        withRotation(rmctx, state.x, pivotY, state.rot || 0, function () {
          rmctx.drawImage(p.silhouette, state.x - state.w / 2, py - state.h, state.w, state.h);
        });
      }
    });
  }

  // 只畫商品/人物照片本體，完全不含陰影效果（給匯出時分層合成用，
  // 避免用「去背景色算透明度」的方式處理陰影時，連帶把照片裡的淺色/白色內容也誤判成透明）
  function renderPhotosOnly(ctx, items) {
    items.forEach(function (state) {
      var p = products[state.id];
      if (!p || !p.img || !p.img.complete || !p.img.naturalWidth) return;
      var pw = state.w, ph = state.h;
      var cx = state.x;
      var trimBottomPad = p.trim ? p.trim.bottom * ph : 0;
      var py = state.y + trimBottomPad;
      var pivotY = state.y - ph / 2;
      withRotation(ctx, cx, pivotY, state.rot || 0, function () {
        ctx.drawImage(p.img, cx - pw / 2, py - ph, pw, ph);
      });
    });
  }

  return {
    ANGLE_PRESETS: ANGLE_PRESETS,
    setAngle: setAngle,
    configureZone: configureZone,
    setBackground: setBackground,
    getRawBackgroundRGB: getRawBackgroundRGB,
    setShadowColorRGB: setShadowColorRGB,
    getShadowColorRGB: getShadowColorRGB,
    unlockShadowColor: unlockShadowColor,
    registerProduct: registerProduct,
    removeProduct: removeProduct,
    getType: getType,
    setParams: function (o) { for (var k in o) if (k in FIXED) FIXED[k] = +o[k]; },
    getParams: function () { var r = {}; for (var k in FIXED) r[k] = FIXED[k]; return r; },
    renderScene: renderScene,
    renderPhotosOnly: renderPhotosOnly,
    setEdgeFade: setEdgeFade,
    measureShadowBox: measureShadowBox,
    _products: products
  };
})();
