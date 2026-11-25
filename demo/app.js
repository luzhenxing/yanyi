/* 三國演義 · 知識庫（演示原型）—— 渲染與交互
   全部為前端模擬：檢索用本地關鍵詞規則，回答用模板拼接，未接入大模型。 */
(function () {
  'use strict';

  var SG = window.SG;
  var VIEW = document.getElementById('view');
  var NOTICE = document.getElementById('notice');
  var NAV = document.getElementById('nav');
  var STOGGLE = document.getElementById('scriptToggle');

  /* ==================== 繁體 → 簡體 ==================== */
  var PAIRS =
    '話话說说國国勢势爭争於于後后滅灭漢汉長长鳳凤臥卧蠶蚕塗涂棗枣凜凛劉刘備备關关張张飛飞雖虽異异結结為为則则協协報报黎黎願愿飲饮馬马熱热與与帳帐眾众諸诸聽听聲声舉举雲云頭头擲掷華华溫温聞闻驚惊執执覺觉將将軍军義义荊荆業业圖图猶犹魚鱼戰战敗败麥麦見见糧粮盡尽棄弃黃黄傑杰斬斩發发矯矫詔诏鎮镇應应呂吕論论賺赚車车冑胄決决孫孙讎仇園园顧顾廬庐毀毁節节識识庫库書书問问據据數数簡简閱阅讀读繼继續续時时間间線线麼么處处沒没資资檢检擬拟選选經经豎竖橫横話话夾夹註注換换開开頁页碼码係系檔档陣阵營营跡迹體体橋桥禪禅稱称對对別别當当掛挂敵敌藝艺強强極极閒闲談谈試试評评誠诚請请賢贤適适環环氣气奪夺篇篇歷历詞词拒拒降降語语討讨誰谁藥药嗎吗裡里輕轻愛爱亂乱謹谨僅仅樣样助助園园執执於于' +
    '說说詩诗讀读寫写歳岁沒没' +
    '勝胜負负傷伤劍剑戟戟槍枪馬马隊队騎骑營营將将士士卒卒' +
    '規规終终態态設设計计隨随机机帶带鍵键編编這这餘余歸归併并鬍胡鬚须臉脸動动靜静擴扩進进親亲訪访點点並并側侧顯显採采錄录邊边優优輪轮實实個个會会來来題题幾几轉转際际驗验測测覽览還还歲岁學学國国';
  var T2S = (function () {
    var m = new Map();
    for (var i = 0; i < PAIRS.length; i += 2) {
      var a = PAIRS[i], b = PAIRS[i + 1];
      if (a && b && !m.has(a)) m.set(a, b);
    }
    return m;
  })();
  function toSimp(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) out += (T2S.get(s[i]) || s[i]);
    return out;
  }

  var scriptMode = 't';
  var ORIG = new WeakMap();          // textNode -> 繁體原文
  var ORIG_ATTR = new WeakMap();     // element -> { placeholder: 原值 }

  function applyScript() {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
    var n;
    while ((n = walker.nextNode())) {
      var pe = n.parentElement;
      if (pe && (pe.tagName === 'SCRIPT' || pe.tagName === 'STYLE')) continue;
      if (!ORIG.has(n)) ORIG.set(n, n.nodeValue);
      var src = ORIG.get(n);
      var want = scriptMode === 's' ? toSimp(src) : src;
      if (n.nodeValue !== want) n.nodeValue = want;
    }
    // placeholder / title / aria-label
    var els = document.querySelectorAll('[placeholder],[title],[aria-label]');
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      var store = ORIG_ATTR.get(e) || {};
      if (store.placeholder === undefined && e.getAttribute('placeholder')) store.placeholder = e.getAttribute('placeholder');
      if (store.title === undefined && e.getAttribute('title')) store.title = e.getAttribute('title');
      if (store.ariaLabel === undefined && e.getAttribute('aria-label')) store.ariaLabel = e.getAttribute('aria-label');
      ORIG_ATTR.set(e, store);
      if (store.placeholder) e.setAttribute('placeholder', scriptMode === 's' ? toSimp(store.placeholder) : store.placeholder);
      if (store.title) e.setAttribute('title', scriptMode === 's' ? toSimp(store.title) : store.title);
      if (store.ariaLabel) e.setAttribute('aria-label', scriptMode === 's' ? toSimp(store.ariaLabel) : store.ariaLabel);
    }
  }

  function setScript(mode) {
    scriptMode = mode;
    document.documentElement.lang = mode === 's' ? 'zh-Hans' : 'zh-Hant';
    var btns = STOGGLE.querySelectorAll('button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].getAttribute('data-script') === mode);
    applyScript();
    if (route && route.view) setTitle(route.view);
  }
  STOGGLE.addEventListener('click', function (e) {
    var b = e.target.closest('button[data-script]');
    if (b) setScript(b.getAttribute('data-script'));
  });

  /* ==================== 小工具 ==================== */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function escAttr(s) { return esc(s).replace(/\n/g, ' '); }
  function cn(n) {
    var d = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
    if (n < 10) return d[n];
    if (n < 20) return '十' + (n % 10 ? d[n % 10] : '');
    return d[Math.floor(n / 10)] + '十' + (n % 10 ? d[n % 10] : '');
  }
  function isCJK(s) { return /[\u3400-\u9fff]/.test(s); }

  /* ==================== 檢索語料（模擬） ==================== */
  var DOCS = (function () {
    var out = [];
    SG.chapters.forEach(function (ch) {
      ch.passages.forEach(function (p) {
        out.push({
          kind: 'passage', id: p.id, chapter: ch.no,
          source: '原文 · 第 ' + ch.no + ' 回',
          title: ch.title,
          text: p.text, plain: p.plain || '', notes: p.notes || []
        });
      });
    });
    SG.persons.forEach(function (p) {
      out.push({
        kind: 'person', id: p.id, person: p,
        source: '人物檔 · ' + p.name + '（字 ' + p.zi + '）',
        text: p.note + '　事跡：' + p.deeds.join('、'),
        plain: '陣營：' + p.camp + '　首次出場：' + p.first
      });
    });
    SG.allusions.forEach(function (a) {
      out.push({
        kind: 'allusion', id: a.id, allusion: a,
        source: '典故 · ' + a.name + '（' + a.chapter + '）',
        text: a.name + '　' + a.text, plain: a.plain
      });
    });
    SG.quotes.forEach(function (q, i) {
      out.push({ kind: 'quote', id: 'q' + i, source: '名句 · ' + q.from, text: q.text, plain: q.plain });
    });
    return out;
  })();

  var SYN = {
    '性格': ['剛', '傲', '義', '氣節', '自矜', '重'],
    '爲人': ['義', '傲', '剛'],
    '為人': ['義', '傲', '剛'],
    '桃園': ['結義', '誓', '兄弟', '異姓'],
    '結義': ['誓', '兄弟', '同年同月'],
    '三顧': ['茅廬', '孔明', '諸葛亮', '草廬'],
    '茅廬': ['孔明', '諸葛亮', '三顧'],
    '曹操': ['操', '孟德', '煮酒'],
    '關羽': ['關公', '雲長', '羽'],
    '劉備': ['玄德', '使君'],
    '諸葛亮': ['孔明', '臥龍'],
    '華雄': ['溫酒', '斬'],
    '煮酒': ['英雄', '使君'],
    '麥城': ['敗走', '荊州'],
    '氣節': ['玉碎', '竹焚', '節']
  };
  var STOP = '的了嗎呢是有幾個我叫什麼名字說誰怎樣為這那和與在會要能對被把從向跟一二三四五六七八九十';

  function keywords(q) {
    var base = q.replace(/[？?！!，。、；;：:「」『』（）()\s]/g, '');
    var set = new Set();
    base.split('').forEach(function (c) { if (base.length <= 3 || STOP.indexOf(c) < 0) set.add(c); });
    for (var i = 0; i < base.length - 1; i++) set.add(base.slice(i, i + 2));
    Object.keys(SYN).forEach(function (k) { if (q.indexOf(k) >= 0) SYN[k].forEach(function (v) { set.add(v); }); });
    return Array.from(set).filter(function (k) { return k && isCJK(k); });
  }

  function rawScore(kws, doc) {
    var t = (doc.title || '') + '　' + doc.text + '　' + doc.source + '　' + (doc.plain || '');
    var hit = 0, tot = 0;
    kws.forEach(function (k) {
      var w = k.length > 1 ? 2.2 : 1;
      tot += w;
      if (t.indexOf(k) >= 0) hit += w;
    });
    return tot ? hit / tot : 0;
  }

  function search(query, topK) {
    var kws = keywords(query);
    var scored = DOCS.map(function (d) { return { doc: d, raw: rawScore(kws, d) }; })
      .filter(function (h) { return h.raw > 0; })
      .sort(function (a, b) { return b.raw - a.raw; });
    return scored.slice(0, topK || 3).map(function (h, i) {
      // 展示用的「相似度」為模擬值，僅供演示
      var sim = Math.min(0.95, 0.36 + h.raw * 1.05 - i * 0.015);
      return { doc: h.doc, raw: h.raw, score: sim, kws: kws };
    }).filter(function (h) { return h.raw >= 0.09; });
  }

  /* ==================== 突出的關鍵詞高亮 ==================== */
  function mark(text, kws) {
    var out = esc(text);
    var ks = kws.filter(function (k) { return k.length > 0 && isCJK(k); })
      .sort(function (a, b) { return b.length - a.length; }).slice(0, 12);
    ks.forEach(function (k) {
      var safe = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(safe, 'g'), '\u0001' + k + '\u0002');
    });
    return out.replace(/\u0001/g, '<mark>').replace(/\u0002/g, '</mark>');
  }

  /* ==================== 路由 ==================== */
  var route = { view: 'shelf', a: null, b: null };
  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var parts = h.split('/').filter(Boolean);
    route = { view: parts[0] || 'shelf', a: parts[1] || null, b: parts[2] || null };
  }
  function go(hash) { location.hash = hash; }
  window.addEventListener('hashchange', function () { render(); });

  /* 標籤頁標題：跟著當前頁面與繁簡切換走（原本固定不變） */
  var TITLES = { shelf: '書架', text: '原文', persons: '人物', allusions: '典故與名句', ask: '問答' };
  function setTitle(v) {
    var t = (TITLES[v] || '書架') + ' · 三國演義 · 知識庫';
    document.title = scriptMode === 's' ? toSimp(t) : t;
  }

  /* ==================== 書架 ==================== */
  var shelfQuote = Math.floor(Math.random() * SG.quotes.length);
  function viewShelf() {
    var q = SG.quotes[shelfQuote];
    var rank = SG.persons.slice().sort(function (a, b) { return b.deeds.length - a.deeds.length; });
    var tm = SG.timeline;
    return '' +
      '<h1 class="page-title">書架</h1>' +
      '<p class="page-desc">演示原型：數據為 5 回節選（示例），交互與版面按最終形態設計。</p>' +
      '<div class="grid-2">' +
        '<div class="card">' +
          '<div class="card-hd"><h2>繼續閱讀</h2><span class="meta">第 1 回 · 第 3 段</span></div>' +
          '<div class="passage" style="cursor:default">' + esc(SG.chapters[0].passages[2].text) + '</div>' +
          '<div style="margin-top:14px"><a class="btn primary" href="#/text/1/c1p3">繼續閱讀 →</a> ' +
          '<a class="btn" href="#/text">看目錄</a></div>' +
        '</div>' +
        '<div class="card">' +
          '<div class="card-hd"><h2>今日一句</h2><span class="meta">名句</span></div>' +
          '<div class="quote-card" style="border:0;background:transparent;padding:0">' +
            '<div class="q">' + esc(q.text) + '</div>' +
            '<div class="from">' + esc(q.from) + '</div>' +
            '<div class="p">' + esc(q.plain) + '</div>' +
          '</div>' +
          '<div style="margin-top:14px"><button class="btn sm" id="nextQuote">換一句</button></div>' +
        '</div>' +
      '</div>' +
      '<div class="grid-3" style="margin-top:18px">' +
        '<div class="card tight">' +
          '<div class="card-hd"><h3>人物榜</h3><span class="meta">按事跡</span></div>' +
          rank.map(function (p) {
            return '<div class="rel"><a href="#/persons/' + p.id + '"><b>' + esc(p.name) + '</b></a>' +
              '<span class="pill">' + esc(p.camp) + '</span>' +
              '<span style="color:var(--ink-3)">' + esc(p.deeds.slice(0, 2).join(' · ')) + '</span></div>';
          }).join('') +
        '</div>' +
        '<div class="card tight">' +
          '<div class="card-hd"><h3>典故卡</h3><span class="meta">隨機一則</span></div>' +
          SG.allusions.slice(0, 3).map(function (a) {
            return '<div style="padding:7px 0;border-bottom:1px dashed var(--line-soft)">' +
              '<a href="#/allusions"><b>' + esc(a.name) + '</b></a>' +
              '<span style="font-size:11px;color:var(--ink-3);margin-left:6px">' + esc(a.chapter) + '</span>' +
              '<div style="font-family:var(--kai);font-size:14px;color:var(--ink-2);margin-top:3px">' + esc(a.text) + '</div>' +
              '</div>';
          }).join('') +
        '</div>' +
        '<div class="card tight">' +
          '<div class="card-hd"><h3>大事年表</h3><span class="meta">按回次</span></div>' +
          tm.map(function (t) {
            return '<div style="display:flex;gap:8px;padding:5px 0;border-bottom:1px dashed var(--line-soft);font-size:13px">' +
              '<span style="font-family:var(--kai);color:var(--seal);min-width:34px">' + esc(t.year) + '</span>' +
              '<span style="color:var(--ink-2)">' + esc(t.event) + '</span></div>';
          }).join('') +
        '</div>' +
      '</div>' +
      '<div class="card" style="margin-top:18px">' +
        '<div class="card-hd"><h2>問一問</h2><span class="meta">帶出處 · 可追問</span></div>' +
        askBoxHtml('shelf') +
      '</div>';
  }

  /* ==================== 原文 ==================== */
  function viewText() {
    var chNo = route.a ? parseInt(route.a, 10) : 1;
    var ch = SG.chapters.filter(function (c) { return c.no === chNo; })[0] || SG.chapters[0];
    var body = ch.passages.map(function (p, i) {
      var notes = (p.notes || []).map(function (n) {
        return '<button type="button" class="note-mark" title="' + escAttr(n.w + '（' + n.py + '）：' + n.mean) + '">' + esc(n.w) + '註</button>';
      }).join('');
      var noteList = (p.notes || []).map(function (n) {
        return '<div>' + esc(n.w) + '（' + esc(n.py) + '）：' + esc(n.mean) + '</div>';
      }).join('');
      return '<div class="passage" data-pid="' + p.id + '" id="' + p.id + '">' +
        '<span class="no">' + cn(i + 1) + '</span>' + esc(p.text) + notes +
        '<div class="plain">' + esc(p.plain || '') + '</div>' +
        (noteList ? '<div class="notes">' + noteList + '</div>' : '') +
        '</div>';
    }).join('');
    return '' +
      '<h1 class="page-title">原文</h1>' +
      '<p class="page-desc">演示：只收錄 5 回節選。白話／夾註可切換；選中文字可直接「問這句」。</p>' +
      '<div class="split">' +
        '<div class="card tight catalog">' +
          '<div class="card-hd"><h3>目錄</h3><span class="meta">共 120 回</span></div>' +
          SG.chapters.map(function (c) {
            return '<a href="#/text/' + c.no + '" class="' + (c.no === ch.no ? 'on' : '') + '">第 ' + c.no + ' 回　' + esc(c.title) + '</a>';
          }).join('') +
          '<div class="empty">（其餘 115 回為示例省略）</div>' +
        '</div>' +
        '<div>' +
          '<div class="toolbar" style="margin-bottom:10px">' +
            '<button class="btn sm" id="tPlain">白話</button>' +
            '<button class="btn sm" id="tNotes">夾註</button>' +
            '<span class="sep"></span>' +
            (ch.no > 1 ? '<a class="btn sm" href="#/text/' + (ch.no - 1) + '">上一回</a>' : '') +
            '<a class="btn sm" href="#/text/' + (ch.no + 1) + '">下一回</a>' +
            '<span class="sep"></span>' +
            '<span>選中原文任意一段，可問這句</span>' +
          '</div>' +
          '<div class="reader" id="reader">' +
            '<div class="tian">第 ' + ch.no + ' 回　' + esc(ch.title) + '</div>' +
            '<div class="body">' + body + '</div>' +
            '<div class="banxin">' +
              '<div class="yuwei-up"></div>' +
              '<div class="bx-name">三國演義</div>' +
              '<div>第' + cn(ch.no) + '回</div>' +
              '<div class="bx-foot"><div class="yuwei-dn" style="margin:0 auto 5px"></div><div>' + cn(1) + '</div></div>' +
            '</div>' +
            '<div class="di"><span class="seal" style="width:18px;height:18px;font-size:10px">閱</span>' +
              '<span>三國演義 · 第 ' + ch.no + ' 回 · ' + cn(1) + '</span>' +
              '<span style="margin-left:auto">共 ' + ch.passages.length + ' 段（示例）</span></div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  /* ==================== 人物 ==================== */
  function viewPersons() {
    var id = route.a || SG.persons[0].id;
    var p = SG.persons.filter(function (x) { return x.id === id; })[0] || SG.persons[0];
    var rels = p.rel.map(function (r) {
      return '<div class="rel"><b>' + esc(r.name) + '</b><span class="pill">' + esc(r.type) + '</span>' +
        '<a style="margin-left:auto;font-size:12px;color:var(--seal)" href="#/ask/' + encodeURIComponent('關於' + p.name + '與' + r.name + '的關係？') + '">問這層關係 →</a></div>';
    }).join('');
    var svg = relSvg(p);
    var chips = [
      p.name + '的性格是怎樣的？',
      p.name + '最後的結局是什麼？',
      '桃園結義說了些什麼？'
    ].map(function (q) {
      return '<button type="button" class="chip" data-ask="' + escAttr(q) + '">' + esc(q) + '</button>';
    }).join('');
    return '' +
      '<h1 class="page-title">人物</h1>' +
      '<p class="page-desc">演示：7 位人物。正式版由原文半自動抽取 + 人工校對（見規格文檔）。</p>' +
      '<div class="split">' +
        '<div class="card tight">' +
          '<div class="card-hd"><h3>人物</h3><span class="meta">' + SG.persons.length + ' 位</span></div>' +
          '<div class="person-list">' +
            SG.persons.map(function (x) {
              return '<button class="person-item' + (x.id === p.id ? ' on' : '') + '" data-person="' + x.id + '">' +
                esc(x.name) + '<span class="zi">字' + esc(x.zi) + '</span></button>';
            }).join('') +
          '</div>' +
        '</div>' +
        '<div class="stack">' +
          '<div class="card">' +
            '<div class="card-hd"><h2>' + esc(p.name) + ' · 字' + esc(p.zi) + '</h2><span class="meta">' + esc(p.camp) + ' · 首次出場 ' + esc(p.first) + '</span></div>' +
            '<div class="note-line">' + esc(p.note) + '</div>' +
            '<div style="margin-top:12px">' + p.deeds.map(function (d) { return '<span class="deed">' + esc(d) + '</span>'; }).join('') + '</div>' +
            '<div style="margin-top:14px"><div class="page-desc" style="margin:0 0 6px">關係</div>' + rels + '</div>' +
            '<div style="margin-top:14px"><div class="page-desc" style="margin:0 0 4px">相關提問</div>' + chips + '</div>' +
          '</div>' +
          '<div class="card tight">' +
            '<div class="card-hd"><h3>關係圖</h3><span class="meta">演示版為靜態示意</span></div>' +
            svg +
          '</div>' +
        '</div>' +
      '</div>';
  }

  function relSvg(p) {
    var W = 420, H = 260, cx = W / 2, cy = H / 2, R = 88;
    var items = p.rel.slice(0, 6);
    var parts = [];
    items.forEach(function (r, i) {
      var a = (Math.PI * 2 * i) / Math.max(1, items.length) - Math.PI / 2;
      var x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R;
      parts.push('<line x1="' + cx + '" y1="' + cy + '" x2="' + x.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="rgba(140,110,60,.5)" stroke-width="1"/>');
      parts.push('<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="23" fill="#fffdf6" stroke="rgba(140,110,60,.6)"/>');
      parts.push('<text x="' + x.toFixed(1) + '" y="' + (y + 4).toFixed(1) + '" font-size="12" font-family="KaiTi,serif" text-anchor="middle" fill="#33281a">' + esc(r.name) + '</text>');
      parts.push('<text x="' + (x + 26).toFixed(1) + '" y="' + (y + 4).toFixed(1) + '" font-size="10" fill="#8b7754">' + esc(r.type) + '</text>');
    });
    parts.push('<circle cx="' + cx + '" cy="' + cy + '" r="30" fill="#8d2b20"/>');
    parts.push('<text x="' + cx + '" y="' + (cy + 5) + '" font-size="15" font-family="KaiTi,serif" text-anchor="middle" fill="#f6ebd8">' + esc(p.name) + '</text>');
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;height:auto">' + parts.join('') + '</svg>';
  }

  /* ==================== 典故／名句 ==================== */
  function viewAllusions() {
    return '' +
      '<h1 class="page-title">典故與名句</h1>' +
      '<p class="page-desc">演示：6 則典故 + 3 句名句。正式版按「先手工 30 則、再半自動擴充」推進。</p>' +
      '<div class="grid-3">' +
        SG.allusions.map(function (a) {
          return '<div class="quote-card">' +
            '<div class="q">' + esc(a.name) + '</div>' +
            '<div class="from">' + esc(a.chapter) + '</div>' +
            '<div style="font-family:var(--kai);font-size:15px;color:var(--ink);margin-top:8px;padding:7px 10px;background:rgba(201,163,92,.14);border-left:3px solid var(--gold)">' + esc(a.text) + '</div>' +
            '<div class="p">' + esc(a.plain) + '</div>' +
            '<div style="margin-top:9px"><a class="btn sm" href="#/text/' + chapterOfAllusion(a.chapter) + '">看原文 →</a>' +
            '<button type="button" class="chip" data-ask="' + escAttr(a.name + '是什麼意思？') + '" style="margin-left:6px">問一問</button></div>' +
            '</div>';
        }).join('') +
      '</div>' +
      '<div class="grid-3" style="margin-top:18px">' +
        SG.quotes.map(function (q) {
          return '<div class="quote-card">' +
            '<div class="q">「' + esc(q.text) + '」</div>' +
            '<div class="from">' + esc(q.from) + '</div>' +
            '<div class="p">' + esc(q.plain) + '</div>' +
            '</div>';
        }).join('') +
      '</div>';
  }
  function chapterOfAllusion(label) {
    var m = /(\d+)/.exec(label || '');
    return m ? m[1] : 1;
  }

  /* ==================== 問答 ==================== */
  var history = [];         // [{role:'user'|'bot', html, text}]
  var lastQuery = '';
  var lastPerson = null;    // 上一輪命中的實體（用於多輪追問）
  var pendingAsk = null;

  function askBoxHtml(scope) {
    var chips = SG.demoQuestions.map(function (q) {
      return '<button type="button" class="chip" data-ask="' + escAttr(q) + '">' + esc(q) + '</button>';
    }).join('');
    return '' +
      '<div class="ask-input">' +
        '<input type="text" id="askInput' + scope + '" aria-label="向知識庫提問" placeholder="例：關羽的性格是怎樣的？">' +
        '<button class="btn primary" id="askGo' + scope + '">問</button>' +
      '</div>' +
      '<div style="margin-top:10px">' + chips + '</div>' +
      '<div style="margin-top:8px;font-size:12px;color:var(--ink-3)">演示版為本地關鍵詞檢索 + 模板拼接（未接大模型）。試著問一個庫裡沒有的問題，看它會不會編。</div>';
  }

  function viewAsk() {
    if (route.a && pendingAsk === null) pendingAsk = decodeURIComponent(route.a);
    var pre = route.a ? decodeURIComponent(route.a) : '';
    return '' +
      '<h1 class="page-title">問答</h1>' +
      '<p class="page-desc">回答一律帶出處；點出處可跳到原文對應段落並高亮。右側是「為什麼這樣答」。</p>' +
      '<div class="grid-2">' +
        '<div class="card">' +
          '<div class="card-hd"><h2>問一問</h2><span class="meta">可追問</span></div>' +
          '<div class="chat" id="chat"></div>' +
          '<div class="ask-input">' +
            '<input type="text" id="askInputAsk" aria-label="接著提問" placeholder="接著問：那後來呢？" value="' + escAttr(pre) + '">' +
            '<button class="btn primary" id="askGoAsk">問</button>' +
          '</div>' +
          '<div style="margin-top:10px">' +
            SG.demoQuestions.map(function (q) { return '<button type="button" class="chip" data-ask="' + escAttr(q) + '">' + esc(q) + '</button>'; }).join('') +
            '<button type="button" class="chip" id="clearChat">清空</button>' +
          '</div>' +
        '</div>' +
        '<div class="card">' +
          '<div class="card-hd"><h2>原文聯動</h2><span class="meta">命中即引用</span></div>' +
          '<div class="ref-panel" id="refPanel"><div class="empty">先在左邊問一句。</div></div>' +
        '</div>' +
      '</div>';
  }

  function runSearch(query) {
    var merged = query;
    if (lastQuery && query.length <= 16 && /(他|她|那|後來|還有|為什麼|呢|這)/.test(query)) {
      merged = lastQuery + '　' + query;
    }
    var hits = search(merged, 3);
    lastQuery = merged;
    return hits;
  }

  function buildAnswer(query, hits) {
    if (!hits.length) {
      return {
        html: '<div class="ans">資料裡沒找到。</div>' +
          '<div class="tagline">演示：只收錄 5 回節選。庫裡沒有相關內容時，正確行為是<b>拒答</b>而不是編造——正式版相同（並會提示可以補哪些資料）。</div>',
        sources: [], hits: []
      };
    }
    var top = hits[0].doc, rows = [], quote = '';
    if (top.kind === 'person') {
      var p = top.person;
      rows.push('<div><b>' + esc(p.name) + '</b>（字' + esc(p.zi) + '，' + esc(p.camp) + '）：' + esc(p.note) + '</div>');
      rows.push('<div style="margin-top:6px;color:var(--ink-2);font-size:14px">事跡：' + esc(p.deeds.join('、')) + '</div>');
      quote = '';
    } else if (top.kind === 'allusion') {
      var a = top.allusion;
      rows.push('<div><b>' + esc(a.name) + '</b>（' + esc(a.chapter) + '）：' + esc(a.plain) + '</div>');
      quote = a.text;
    } else if (top.kind === 'quote') {
      rows.push('<div>這句出自' + esc(top.source.replace('名句 · ', '')) + '：' + esc(top.plain || '') + '</div>');
      quote = top.text;
    } else {
      rows.push('<div>書中（第 ' + top.chapter + ' 回）這樣寫道：</div>');
      quote = top.text;
    }
    var srcs = hits.map(function (h) {
      var label = h.doc.source;
      if (h.doc.kind === 'passage') {
        return '<button type="button" class="chip" data-jump="' + h.doc.chapter + '/' + h.doc.id + '">' + esc(label) + ' ↗</button>';
      }
      if (h.doc.kind === 'person') {
        return '<button type="button" class="chip" data-person-jump="' + h.doc.person.id + '">' + esc(label) + ' ↗</button>';
      }
      if (h.doc.kind === 'allusion') {
        return '<button type="button" class="chip" data-jump="' + chapterOfAllusion(h.doc.allusion.chapter) + '/">' + esc(label) + ' ↗</button>';
      }
      return '<span class="chip plain">' + esc(label) + '</span>';
    }).join(' ');
    var html = '<div class="ans">' + rows.join('') + '</div>' +
      (quote ? '<div class="quote">「' + esc(quote) + '」</div>' : '') +
      '<div class="src">' + srcs + '</div>' +
      '<div class="tagline">模擬回答：本地關鍵詞規則拼接，未接入大模型。正式版由模型生成，並強制引用出處。</div>';
    return { html: html, sources: hits, hits: hits };
  }

  function renderChat() {
    var chat = document.getElementById('chat');
    if (!chat) return;
    if (!history.length) {
      chat.innerHTML = '<div class="empty">演示問題：' +
        SG.demoQuestions.map(function (q) { return '「' + esc(q) + '」'; }).join('、') + '</div>';
      return;
    }
    chat.innerHTML = history.map(function (m) {
      return m.role === 'user'
        ? '<div class="msg user">' + esc(m.text) + '</div>'
        : '<div class="msg bot">' + m.html + '</div>';
    }).join('');
    chat.scrollTop = chat.scrollHeight;
    applyScript();
  }

  function renderRefs(hits, kws) {
    var panel = document.getElementById('refPanel');
    if (!panel) return;
    if (!hits || !hits.length) {
      panel.innerHTML = '<div class="empty">沒有命中任何段落——這也是結果（拒答優先於編造）。</div>';
      return;
    }
    panel.innerHTML = hits.map(function (h, i) {
      var d = h.doc;
      var title = d.kind === 'passage' ? ('原文 · 第 ' + d.chapter + ' 回') : d.source;
      var txt = d.text;
      return '<div class="ref-block">' +
        '<div class="rh">' + (i === 0 ? '① 最相關　' : '　') + esc(title) + '</div>' +
        '<div class="rt">' + mark(txt, h.kws) + '</div>' +
        (d.plain ? '<div style="font-size:13px;color:var(--ink-2);margin-top:7px;line-height:1.85">' + esc(d.plain) + '</div>' : '') +
        (d.kind === 'passage' ? '<div style="margin-top:8px"><a class="btn sm" href="#/text/' + d.chapter + '/' + d.id + '">跳到原文 ↗</a></div>' : '') +
        '</div>';
    }).join('') +
      '<div class="card-flat" style="margin-top:6px">' +
        '<div style="font-size:12px;color:var(--ink-2);margin-bottom:8px">為什麼這樣答（模擬分數）：</div>' +
        hits.map(function (h) {
          return '<div class="hit"><span style="min-width:74px">' + esc(h.doc.source) + '</span>' +
            '<span class="bar"><i style="width:' + Math.round(h.score * 100) + '%"></i></span>' +
            '<span class="score">' + h.score.toFixed(2) + '</span></div>';
        }).join('') +
        '<div style="font-size:11px;color:var(--ink-3);margin-top:8px">分數為演示用模擬值；正式版顯示向量相似度、rerank 分數與最終採用的片段。</div>' +
      '</div>';
    applyScript();
  }

  function doAsk(text) {
    text = (text || '').trim();
    if (!text) return;
    history.push({ role: 'user', text: text });

    // 多輪追問：上一輪的實體 + 本輪的意圖
    if (lastPerson && /(後來|最後|結局|下場|怎麼死|怎麽死)/.test(text)) {
      var deed = lastPerson.deeds[lastPerson.deeds.length - 1];
      var tail = deed.slice(-2);
      var d = DOCS.filter(function (x) {
        return x.kind === 'passage' && (x.text.indexOf(deed) >= 0 || x.text.indexOf(tail) >= 0);
      })[0];
      var rel = lastPerson.rel.length ? lastPerson.rel[0] : null;
      var endHtml = '<div class="ans"><b>' + esc(lastPerson.name) + '</b>的結局：' +
        esc(deed) + '。' + (rel ? '（與' + esc(rel.name) + '的關係：' + esc(rel.type) + '）' : '') + '</div>' +
        (d ? '<div class="quote">「' + esc(d.text) + '」</div>' : '') +
        '<div class="src">' + (d ? '<button type="button" class="chip" data-jump="' + d.chapter + '/' + d.id + '">原文 · 第 ' + d.chapter + ' 回 ↗</button>' : '') +
        '<span class="chip plain">人物檔 · ' + esc(lastPerson.name) + '</span></div>' +
        '<div class="tagline">模擬回答：多輪追問用「上一輪實體 + 本輪意圖」拼接（演示簡化版）。正式版由模型在對話歷史中解析指代。</div>';
      var endHits = d ? [{ doc: d, raw: 0.62, score: 0.88, kws: [deed, tail] }] : [];
      history.push({ role: 'bot', html: endHtml, hits: endHits });
      renderChat();
      renderRefs(endHits);
      var inp = document.getElementById('askInputAsk');
      if (inp) inp.value = '';
      pendingAsk = null;
      return;
    }

    var hits = runSearch(text);
    var res = buildAnswer(text, hits);
    lastPerson = (hits.length && hits[0].doc.kind === 'person') ? hits[0].doc.person : null;
    history.push({ role: 'bot', html: res.html, hits: hits });
    renderChat();
    renderRefs(hits);
    var input = document.getElementById('askInputAsk');
    if (input) input.value = '';
    pendingAsk = null;
  }

  /* ==================== 渲染 ==================== */
  function render() {
    parseHash();
    var v = route.view;
    if (v === 'text') VIEW.innerHTML = viewText();
    else if (v === 'persons') VIEW.innerHTML = viewPersons();
    else if (v === 'allusions') VIEW.innerHTML = viewAllusions();
    else if (v === 'ask') VIEW.innerHTML = viewAsk();
    else VIEW.innerHTML = viewShelf();

    var links = NAV.querySelectorAll('a');
    for (var i = 0; i < links.length; i++) {
      links[i].classList.toggle('on', links[i].getAttribute('data-view') === v);
    }
    NOTICE.innerHTML = esc(SG.meta.notice);
    setTitle(v);
    applyScript();
    wire();
  }

  function wire() {
    // 問一問
    ['shelf', 'Ask'].forEach(function (s) {
      var input = document.getElementById('askInput' + s);
      var btn = document.getElementById('askGo' + s);
      if (!input || !btn) return;
      function submit() {
        var q = (input.value || '').trim();
        if (!q) return;
        if (s === 'Ask') { doAsk(q); return; }
        pendingAsk = q;
        history = [];
        lastQuery = '';
        window.location.hash = '#/ask/' + encodeURIComponent(q);
      }
      btn.addEventListener('click', submit);
      input.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    });

    // 書架：換一句
    var nq = document.getElementById('nextQuote');
    if (nq) nq.addEventListener('click', function () {
      shelfQuote = (shelfQuote + 1) % SG.quotes.length;
      render();
    });

    // 原文工具列（豎排已按批注移除，只保留橫排）
    var tp = document.getElementById('tPlain');
    if (tp) {
      tp.setAttribute('aria-pressed', document.body.classList.contains('show-plain') ? 'true' : 'false');
      tp.addEventListener('click', function () {
        document.body.classList.toggle('show-plain');
        tp.setAttribute('aria-pressed', document.body.classList.contains('show-plain') ? 'true' : 'false');
      });
    }
    var tn = document.getElementById('tNotes');
    if (tn) {
      tn.setAttribute('aria-pressed', document.body.classList.contains('show-notes') ? 'true' : 'false');
      tn.addEventListener('click', function () {
        document.body.classList.toggle('show-notes');
        tn.setAttribute('aria-pressed', document.body.classList.contains('show-notes') ? 'true' : 'false');
      });
    }

    // 原文段落：點擊高亮、可整段問
    var rd = document.getElementById('reader');
    if (rd) {
      rd.addEventListener('click', function (e) {
        // 夾註標記：點一下展開夾註，並標記正在看的是哪個字
        var nm = e.target.closest('.note-mark');
        if (nm) {
          document.body.classList.add('show-notes');
          nm.classList.toggle('on');
          var tn0 = document.getElementById('tNotes');
          if (tn0) tn0.setAttribute('aria-pressed', 'true');
          return;
        }
        var p = e.target.closest('.passage');
        if (!p) return;
        if (p.id === route.b) return;
        var all = rd.querySelectorAll('.passage');
        for (var i = 0; i < all.length; i++) all[i].classList.remove('flash');
        p.classList.add('flash');
      });
    }

    // 委託：所有 data-* 交互（含問答裡動態新增的出處 chip）
    if (!wire.delegated) {
      wire.delegated = true;
      VIEW.addEventListener('click', function (e) {
        var t = e.target.closest ? e.target.closest('[data-ask],[data-jump],[data-person],[data-person-jump]') : null;
        if (!t) return;
        if (t.hasAttribute('data-ask')) {
          var q = t.getAttribute('data-ask');
          pendingAsk = q; history = []; lastQuery = ''; lastPerson = null;
          window.location.hash = '#/ask/' + encodeURIComponent(q);
          return;
        }
        if (t.hasAttribute('data-jump')) {
          var p = t.getAttribute('data-jump').split('/');
          window.location.hash = '#/text/' + p[0] + (p[1] ? '/' + p[1] : '');
          return;
        }
        if (t.hasAttribute('data-person-jump')) { window.location.hash = '#/persons/' + t.getAttribute('data-person-jump'); return; }
        if (t.hasAttribute('data-person')) { window.location.hash = '#/persons/' + t.getAttribute('data-person'); }
      });
    }

    // 清空對話
    var cc = document.getElementById('clearChat');
    if (cc) cc.addEventListener('click', function () { history = []; lastQuery = ''; renderChat(); document.getElementById('refPanel').innerHTML = '<div class="empty">先在左邊問一句。</div>'; });

    renderChat();
    if (route.view === 'ask') {
      var st = history.filter(function (h) { return h.role === 'bot'; });
      if (st.length) renderRefs(st[st.length - 1].hits);
      else if (pendingAsk) { var q0 = pendingAsk; pendingAsk = null; doAsk(q0); }
      else if (route.a) { var q1 = decodeURIComponent(route.a); route.a = null; doAsk(q1); }
    }
    // 跳到原文時捲動 + 高亮
    if (route.view === 'text' && route.b) {
      var t = document.getElementById(route.b);
      if (t) { t.scrollIntoView({ block: 'center' }); t.classList.add('flash'); }
    }
  }

  /* ==================== 劃詞問（原文頁） ==================== */
  var floatBtn = null;
  document.addEventListener('mouseup', function (e) {
    var sel = window.getSelection();
    var text = sel ? String(sel).trim() : '';
    if (floatBtn) { floatBtn.remove(); floatBtn = null; }
    if (!text || text.length < 4 || text.length > 120 || !isCJK(text)) return;
    if (!e.target.closest || !e.target.closest('.reader')) return;
    var r = sel.getRangeAt(0).getBoundingClientRect();
    floatBtn = document.createElement('button');
    floatBtn.className = 'btn sm primary';
    floatBtn.textContent = '問這句';
    floatBtn.style.cssText = 'position:fixed;z-index:99;left:' + Math.max(8, r.left) + 'px;top:' + (r.top - 36) + 'px';
    floatBtn.addEventListener('click', function () {
      pendingAsk = text; history = [];
      if (floatBtn) { floatBtn.remove(); floatBtn = null; }
      go('#/ask/' + encodeURIComponent(text));
    });
    document.body.appendChild(floatBtn);
  });
  // Esc 關掉「問這句」浮層（鼠標點別處時 mouseup 已負責清除）
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && floatBtn) { floatBtn.remove(); floatBtn = null; }
  });

  /* ==================== 啟動 ==================== */
  setScript('t');
  render();
})();
