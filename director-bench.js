










(function () {
  'use strict';

  






  var PROJECTS_KEY = 'dwb.projects.v1';
  var Projects = {
    list: [],
    activeId: '',
    load: function () {
      try {
        var raw = JSON.parse(localStorage.getItem(PROJECTS_KEY) || 'null');
        if (raw && Array.isArray(raw.list)) {
          this.list = raw.list;
          this.activeId = raw.activeId || (this.list[0] && this.list[0].id) || '';
        }
      } catch (e) { }
      
      
      var _cleaned = 0;
      this.list.forEach(function (p) {
        (p.lines || []).forEach(function (ln) {
          if (ln.media && ln.media.imageDataUrl) { delete ln.media.imageDataUrl; _cleaned += 1; }
        });
      });
      if (_cleaned) { try { this.flush(); } catch (eCL) { } }
      
      this.list.forEach(function (p) {
        if (!p.assets) p.assets = { person: [], scene: [], prop: [], frame: [], audio: [] };
        if (!Array.isArray(p.assets.frame)) p.assets.frame = [];
        ['person', 'scene', 'prop', 'frame', 'audio'].forEach(function (k) {
          if (!Array.isArray(p.assets[k])) p.assets[k] = [];
        });
      });
      
      
      var _idFixed = 0;
      this.list.forEach(function (p) {
        Object.keys(p.assets || {}).forEach(function (k) {
          (p.assets[k] || []).forEach(function (a2) {
            if (a2 && !a2.id) {
              a2.id = 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5) + Math.floor(Math.random() * 1000);
              _idFixed += 1;
            }
          });
        });
      });
      if (_idFixed) { try { this.flush(); } catch (eID) { } }
      if (!this.list.length) {
        this.list = [this.make('我的第一个项目')];
        this.activeId = this.list[0].id;
        this.save();
      }
      return this;
    },
    
    
    
    
    _saveTimer: null,
    flush: function () {
      if (this._saveTimer) { clearTimeout(this._saveTimer); this._saveTimer = null; }
      try { localStorage.setItem(PROJECTS_KEY, JSON.stringify({ list: this.list, activeId: this.activeId })); } catch (e) { }
    },
    saveNow: function () { this.flush(); },
    save: function () {
      var self = this;
      if (this._saveTimer) { clearTimeout(this._saveTimer); }
      this._saveTimer = setTimeout(function () { self._saveTimer = null; self.flush(); }, 300);
    },
    make: function (name) {
      return {
        id: 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        name: name || '未命名项目',
        createdAt: Date.now(),
        lines: [],
        assets: { person: [], scene: [], prop: [], frame: [], audio: [] }
      };
    },
    current: function () {
      for (var i = 0; i < this.list.length; i += 1) if (this.list[i].id === this.activeId) return this.list[i];
      if (this.list.length) { this.activeId = this.list[0].id; return this.list[0]; }
      return null;
    },
    create: function (name) {
      var p = this.make(name);
      this.list.unshift(p);
      this.activeId = p.id;
      this.save();
      return p;
    },
    remove: function (id) {
      this.list = this.list.filter(function (p) { return p.id !== id; });
      if (this.activeId === id) this.activeId = (this.list[0] && this.list[0].id) || '';
      if (!this.list.length) { this.list = [this.make('我的第一个项目')]; this.activeId = this.list[0].id; }
      this.save();
    },
    addAsset: function (type, asset) {
      var p = this.current();
      if (!p) return null;
      if (!p.assets[type]) p.assets[type] = [];
      
      for (var i = 0; i < p.assets[type].length; i += 1) if (p.assets[type][i].url === asset.url) return p.assets[type][i];
      var a = {
        id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        url: asset.url,
        name: asset.name || '',
        type: type,
        from: asset.from || ''
      };
      p.assets[type].push(a);
      this.save();
      return a;
    },
    renameAsset: function (type, id, name) {
      var p = this.current();
      name = String(name || '').trim();
      if (!p || !p.assets[type] || !name) return false;
      var a = p.assets[type].find(function (item) { return item.id === id; });
      if (!a) return false;
      a.name = name;
      this.save();
      return true;
    },
    removeAsset: function (type, id) {
      var p = this.current();
      if (!p || !p.assets[type]) return;
      
      
      if (!id) return;
      var before = p.assets[type].length;
      p.assets[type] = p.assets[type].filter(function (a) { return a.id !== id; });
      if (p.assets[type].length === before) return;   
      this.save();
    },
    allAssets: function () {
      var p = this.current();
      if (!p) return [];
      return [].concat(p.assets.person || [], p.assets.scene || [], p.assets.prop || []);
    }
  };
  
  Projects.guessType = function (prompt) {
    var t = String(prompt || '');
    if (/人物|角色|主角|配角|群演|形象|肖像|特写|脸|身穿|素衣|古装|女|男|少年|少女/.test(t)) return 'person';
    if (/场景|地点|环境|庭院|屋顶|街道|室内|室外|房间|大厅|山|湖|天|远景|全景/.test(t)) return 'scene';
    if (/道具|物件|剑|刀|灯笼|茶杯|书|伞|花|石|车|船|武器|饰品/.test(t)) return 'prop';
    return 'person';
  };

  
  Projects.autoCollect = function (url, prompt, mediaType, rowKind) {
    if (!url || (mediaType && mediaType !== 'image')) return null;
    var p = Projects.current();
    if (!p) return null;
    
    
    var type = (rowKind === 'person' || rowKind === 'scene' || rowKind === 'prop')
      ? rowKind
      : Projects.guessType(prompt);
    
    var all = [].concat(p.assets.person || [], p.assets.scene || [], p.assets.prop || [], p.assets.frame || []);
    for (var i = 0; i < all.length; i += 1) if (all[i].url === url) return all[i];
    var a = {
      id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      url: url,
      name: String(prompt || '').replace(/\s+/g, ' ').trim().slice(0, 20),
      type: type,
      from: 'generate'
    };
    p.assets[type].push(a);
    
    if (Projects.saveNow) Projects.saveNow(); else Projects.save();
    return a;
  };

  
  Projects.linesOf = function () {
    var p = this.current();
    if (!p) return [];
    if (!Array.isArray(p.lines)) p.lines = [];
    return p.lines;
  };
  Projects.addLine = function (data) {
    var p = this.current();
    if (!p) return null;
    if (!Array.isArray(p.lines)) p.lines = [];
    var line = {
      id: 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      kind: data.kind || 'video',
      prompt: data.prompt || '',
      ratio: data.ratio || '16:9',
      seconds: data.seconds || 10,
      modelId: data.modelId || '',
      node: data.node || ''
    };
    p.lines.push(line);
    this.save();
    return line;
  };
  Projects.updateLine = function (id, patch) {
    var p = this.current();
    if (!p || !Array.isArray(p.lines)) return;
    for (var i = 0; i < p.lines.length; i += 1) {
      if (p.lines[i].id === id) {
        Object.keys(patch || {}).forEach(function (k) { p.lines[i][k] = patch[k]; });
        break;
      }
    }
    this.save();
  };
  Projects.removeLine = function (id) {
    var p = this.current();
    if (!p || !Array.isArray(p.lines)) return;
    p.lines = p.lines.filter(function (l) { return l.id !== id; });
    this.save();
  };

  Projects.load();

  var MODELS = {
    video: [
      
      { id: 'seedance-2-fast', site: 'doubao', label: '豆包 · Seedance 2.0 Fast', max: 15 },
      { id: 'seedance-2-mini', site: 'doubao', label: '豆包 · Seedance 2.0 Mini', max: 15 },
      { id: 'seedance-2-pro', site: 'doubao', label: '豆包 · Seedance 2.0', max: 15 },
      { id: 'seedance-2.5', site: 'doubao', label: '豆包 · Seedance 2.5', max: 30 },   
      
      
      { id: 'dola-seedance-2-fast', site: 'dola', label: 'dola · Dreamina Seedance 2.0 Fast', max: 10 },
      { id: 'dola-seedance-1', site: 'dola', label: 'dola · Dreamina Seedance 1.0', max: 10 },
      { id: 'dola-seedance-2.5', site: 'dola', label: 'dola · Dreamina Seedance 2.5', max: 15 }
    ],
    image: [
      
      
      { id: 'seedream-5-pro', site: 'doubao', label: '豆包 · Seedream 5.0 Pro', max: 0 },
      { id: 'seedream-5-flash', site: 'doubao', label: '豆包 · Seedream 5.0 Flash', max: 0 },
      { id: 'seedream-4.5', site: 'doubao', label: '豆包 · Seedream 4.5', max: 0 },
      { id: 'seedream-4.0', site: 'doubao', label: '豆包 · Seedream 4.0', max: 0 },
      { id: 'dola-seedream-4.5', site: 'dola', label: 'dola · Seedream 4.5', max: 0 },
      { id: 'dola-seedream-5-pro', site: 'dola', label: 'dola · Seedream 5.0 Pro', max: 0 }
    ]
  };

  
  
  
  var accCache = [];
  var accLoaded = false;
  
  var runningLineIds = {};
  var accountSiteOf = function (accountId) {
    for (var i = 0; i < accCache.length; i += 1) {
      if (accCache[i].id === accountId) return accCache[i].site === 'dola' ? 'dola' : 'doubao';
    }
    return '';
  };
  
  
  var SRC_WORDS = { auto: '自动', doubao: '豆包', dola: 'dola', api: 'API' };

  
  var apiModelsFor = function (kind) {
    var opts = [];
    try {
      if (window.ApiAccess && typeof window.ApiAccess.modelOptions === 'function') {
        opts = window.ApiAccess.modelOptions(kind === 'video' ? 'video' : 'image') || [];
      }
    } catch (e) { opts = []; }
    if (!opts.length) {
      var one = String((window.__dwbSettingsApiModel || '') || '').trim();
      if (one) opts = [[one, 'API · ' + one]];
    }
    return opts.map(function (p) {
      return { id: p[0], site: 'api', label: p[1] || p[0], max: (Number(p[2]) > 0 ? Number(p[2]) : 15) };
    });
  };

  
  
  
  
  
  
  
  
  
  
  
  var captureVideoFrame = function (url, which) {
    return new Promise(function (resolve) {
      var v = document.createElement('video');
      v.muted = true; v.preload = 'auto'; v.playsInline = true;
      var done = false;
      var finish = function (r) { if (!done) { done = true; resolve(r); } };
      setTimeout(function () { finish({ ok: false, message: '读取视频超时' }); }, 15000);
      v.addEventListener('error', function () {
        finish({ ok: false, message: '视频读不出来（code ' + (v.error && v.error.code) + '）' });
      });
      v.addEventListener('loadedmetadata', function () {
        try {
          var d = Number(v.duration) || 0;
          v.currentTime = (which === 'last') ? Math.max(0, d - 0.08) : 0.02;
        } catch (e) { finish({ ok: false, message: '定位帧失败' }); }
      });
      v.addEventListener('seeked', function () {
        try {
          var cv = document.createElement('canvas');
          cv.width = v.videoWidth || 640;
          cv.height = v.videoHeight || 360;
          cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
          finish({ ok: true, dataUrl: cv.toDataURL('image/png'), width: cv.width, height: cv.height });
        } catch (e) { finish({ ok: false, message: '导出图片失败：' + String((e && e.message) || e) }); }
      });
      v.src = url;
    });
  };

  var withCountLine = function (prompt, kind, srcKind, wantCount) {
    var base = String(prompt == null ? '' : prompt);
    var cnt = Number(wantCount) || 0;
    if (kind === 'video') return base;
    if (srcKind === 'api') return base;
    if (cnt <= 0) return base;
    return base + ((cnt === 1)
      ? '\n\n（只生成 1 张图，不要多生成）'
      : ('\n\n（请一次生成 ' + cnt + ' 张图）'));
  };

  var defaultModelFor = function (kindGroupName) {
    var st = dwbSettingsRef || {};
    var d = st.defaults || {};
    var order = (st.order && st.order.length) ? st.order : ['doubao', 'dola', 'api'];
    var suffix = kindGroupName === 'video' ? 'Video' : 'Image';
    for (var i = 0; i < order.length; i += 1) {
      var id = String(d[order[i] + suffix] || '');
      if (id) return id;
    }
    return '';
  };

  var modelsForSrc = function (kind, src) {
    if (src === 'api') return apiModelsFor(kind);
    if (src === 'doubao' || src === 'dola') return modelsForSite(kind, src);
    return modelsForSite(kind, '');
  };

  var modelsForSite = function (kind, site) {
    
    var group = kind === 'video' ? 'video' : 'image';
    var list = MODELS[group] || MODELS.video;
    if (!site) return list.slice();
    var out = list.filter(function (m) { return m.site === site; });
    return out.length ? out : list.slice();
  };
  var fillAccountSelect = function (sel, current, srcFilter) {
    if (!sel) return;
    sel.innerHTML = '';
    var o0 = el('option', '', '自动（按设置顺序）');
    o0.value = '';
    sel.appendChild(o0);
    accCache.forEach(function (a) {
      var site = a.site === 'dola' ? 'dola' : 'doubao';
      
      if (srcFilter && srcFilter !== 'auto' && srcFilter !== 'api' && site !== srcFilter) return;
      var o = el('option', '', (site === 'dola' ? 'dola · ' : '豆包 · ') + String(a.name || a.email || a.id).slice(0, 14));
      o.value = a.id;
      if (a.quotaOut) o.textContent += '（额度用完）';
      sel.appendChild(o);
    });
    sel.value = current || '';
    if (sel.value !== (current || '')) sel.value = '';
  };
  var loadAccounts = function (done) {
    if (accLoaded) { if (typeof done === 'function') done(); return; }
    var ready = function (list) {
      accCache = Array.isArray(list) ? list : [];
      accLoaded = true;
      if (typeof done === 'function') done();
    };
    try {
      if (window.doubaoDesk && window.doubaoDesk.accounts && window.doubaoDesk.accounts.list) {
        window.doubaoDesk.accounts.list().then(function (r) {
          ready(Array.isArray(r) ? r : ((r && r.items) || []));
        }).catch(function () { ready([]); });
      } else { ready([]); }
    } catch (e) { ready([]); }
  };
  
  
  
  var KIND_WORDS = {
    video:  { add: '＋ 添加视频分镜', split: '⌗ 视频分镜拆分', ph: '输入视频分镜提示词（可写 @节点名 引用画布上的素材）', sheetPh: '把视频分镜提示词粘贴到这里。按下面的方式拆成多段，每段会变成一行分镜。' },
    person: { add: '＋ 添加人物分镜', split: '⌗ 人物分镜拆分', ph: '输入人物资产提示词（可写 @节点名 引用画布上的素材）', sheetPh: '把人物分镜提示词粘贴到这里。按下面的方式拆成多段，每段会变成一行人物分镜。' },
    scene:  { add: '＋ 添加场景分镜', split: '⌗ 场景分镜拆分', ph: '输入场景资产提示词（可写 @节点名 引用画布上的素材）', sheetPh: '把场景分镜提示词粘贴到这里。按下面的方式拆成多段，每段会变成一行场景分镜。' },
    prop:   { add: '＋ 添加道具分镜', split: '⌗ 道具分镜拆分', ph: '输入道具资产提示词（可写 @节点名 引用画布上的素材）', sheetPh: '把道具分镜提示词粘贴到这里。按下面的方式拆成多段，每段会变成一行道具分镜。' }
  };

  
  
  var dwbSettingsRef = null;

  var RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];
  
  
  
  
  
  var SECONDS = (function () { var a = []; for (var v = 4; v <= 30; v += 1) a.push(v); return a; })();

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function icon(name) {
    var paths = { person: '<circle cx="12" cy="8" r="3"/><path d="M5 21v-3a7 7 0 0 1 14 0v3"/>', scene: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m3 16 5-5 4 4 3-3 6 6"/>', prop: '<path d="m12 3 9 5-9 5-9-5 9-5ZM3 8v10l9 5 9-5V8M12 13v10"/>', audio: '<path d="M4 10v4m4-7v10m4-14v18m4-14v10m4-7v4"/>', library: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m4-11h4m-4 5h4"/>', settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>' };
    var n = el('span', 'dwb-svg-icon'); n.setAttribute('aria-hidden', 'true');
    n.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || paths.library) + '</svg>'; return n;
  }

  function buildPanel(pop) {
    pop.classList.add('dwb-pop');
    pop.innerHTML = '';

    
    var head = el('div', 'dwb-head');
    var brand = el('div', 'dwb-brand');
    brand.appendChild(el('i', 'dwb-dot'));
    brand.appendChild(el('b', '', '导演工作台'));
    head.appendChild(brand);

    
    var TABS = [
      { key: 'video', label: '视频生成', kind: 'video' },
      { key: 'person', label: '人物资产生成', kind: 'image', lib: 'person' },
      { key: 'scene', label: '场景资产生成', kind: 'image', lib: 'scene' },
      { key: 'prop', label: '道具资产生成', kind: 'image', lib: 'prop' }
    ];
    var tabs = el('div', 'dwb-tabs');
    var tabEls = {};
    TABS.forEach(function (t, idx) {
      var b = el('button', 'dwb-tab' + (idx === 0 ? ' active' : ''), t.label);
      b.type = 'button';
      b.dataset.tab = t.key;
      tabs.appendChild(b);
      tabEls[t.key] = b;
    });
    head.appendChild(tabs);

    var headRight = el('div', 'dwb-head-right');
    var cfgBtn = el('button', 'dwb-btn dwb-cfgbtn', '⚙ 批量提交设置');
    cfgBtn.setAttribute('aria-label', '批量提交设置'); cfgBtn.type = 'button'; cfgBtn.id = 'dwbCfg'; cfgBtn.title = '批量提交怎么跑：渠道顺序 / 一次几个 / 默认参数';
    var libBtn = el('button', 'dwb-iconbtn dwb-head-text', '资产库');
    libBtn.setAttribute('aria-label', '资产库'); libBtn.type = 'button'; libBtn.id = 'dwbLibBtn'; libBtn.title = '显示 / 隐藏资产库侧栏';
    var x = el('button', 'dwb-x', '×');
    x.type = 'button'; x.setAttribute('aria-label', '关闭');
    headRight.appendChild(libBtn); headRight.appendChild(x);
    head.appendChild(headRight);
    pop.appendChild(head);

    
    var bar = el('div', 'dwb-bar');
    var addBtn = el('button', 'dwb-btn', '＋ 添加台词');
    addBtn.type = 'button'; addBtn.id = 'dwbAdd';
    addBtn.textContent = KIND_WORDS.video.add;   
    var splitBtn = el('button', 'dwb-btn', '⌗ 提示词拆分');
    splitBtn.type = 'button'; splitBtn.id = 'dwbSplit';
    splitBtn.textContent = KIND_WORDS.video.split;
    var allBtn = el('button', 'dwb-btn dwb-btn-primary', '批量提交');
    allBtn.type = 'button'; allBtn.id = 'dwbSubmitAll';
    bar.id = 'dwbToolbar';
    bar.appendChild(addBtn); bar.appendChild(splitBtn);
    var sep = el('span', 'dwb-bar-sep');
    bar.appendChild(sep);
    bar.appendChild(allBtn);
    
    if (cfgBtn) bar.appendChild(cfgBtn);
    var tip = el('span', 'dwb-tip', '');
    tip.id = 'dwbTip';
    bar.appendChild(tip);
    pop.appendChild(bar);


    
    var projectsPage = el('div', 'dwb-projects');
    projectsPage.id = 'dwbProjectsPage';
    pop.appendChild(projectsPage);

    
    var projectView = el('div', 'dwb-project');
    projectView.id = 'dwbProjectView';
    projectView.style.display = 'none';
    pop.appendChild(projectView);

    
    var pvHead = el('div', 'dwb-pv-head');
    var backBtn = el('button', 'dwb-pv-back', '← 全部项目');
    backBtn.type = 'button';
    pvHead.appendChild(backBtn);
    var pvName = el('b', 'dwb-pv-name', '');
    pvName.id = 'dwbPvName';
    pvHead.appendChild(pvName);
    var pvTabs = null;
    var tabBoard = null;
    var tabAssets = null;
    projectView.appendChild(pvHead);

    
    var pvRow = el('div', 'dwb-pv-row');
    projectView.appendChild(pvRow);

    
    var assetsPage = el('aside', 'dwb-assets is-collapsed');
    assetsPage.id = 'dwbAssetsPage';
    assetsPage.style.display = '';
    pvRow.appendChild(assetsPage);

    
    var body = el('div', 'dwb-body');

    var side = null;
    var sideList = null;

    
    var shotList = el('aside', 'dwb-shotlist');
    shotList.id = 'dwbShotList';
    var shotListHead = el('div', 'dwb-sl-head');
    var slTitle = el('b', '', '镜头');
    shotListHead.appendChild(slTitle);
    var slCount = el('span', 'dwb-sl-count', '0');
    slCount.id = 'dwbSlCount';
    shotListHead.appendChild(slCount);
    shotList.appendChild(shotListHead);
    var slFilter = el('div', 'dwb-sl-filter');
    slFilter.id = 'dwbSlFilter';
    shotList.appendChild(slFilter);
    var slBody = el('div', 'dwb-sl-body');
    slBody.id = 'dwbSlBody';
    shotList.appendChild(slBody);
    body.appendChild(shotList);

    var editorPane = el('div', 'dwb-editor');
    editorPane.id = 'dwbEditor';
    body.appendChild(editorPane);

    var table = el('div', 'dwb-table');
    editorPane.appendChild(table);
    
    
    var rowsBoxes = {};
    ['video', 'person', 'scene', 'prop'].forEach(function (k, idx) {
      var box = el('div', 'dwb-rows');
      box.id = 'dwbRows-' + k;
      if (idx > 0) box.style.display = 'none';
      table.appendChild(box);
      rowsBoxes[k] = box;
    });
    var rowsVideo = rowsBoxes.video;
    var rowsImage = rowsBoxes.person;   
    
    pvRow.insertBefore(body, assetsPage);   

    
    var foot = el('div', 'dwb-foot');
    var count = el('span', 'dwb-stat', '共 0 条');
    count.id = 'dwbCount';
    foot.appendChild(count);
    var statMode = el('span', 'dwb-stat dwb-stat-dim', '');
    statMode.id = 'dwbStatMode';
    foot.appendChild(statMode);
    pop.appendChild(foot);

    
    var sheet = el('div', 'dwb-sheet');
    sheet.id = 'dwbSheet';
    sheet.innerHTML = ''
      + '<div class="dwb-sheet-box">'
      + '  <div class="dwb-sheet-head"><b>提示词拆分</b><button class="dwb-x" type="button" data-dwb="sheet-close" aria-label="关闭">×</button></div>'
      + '  <textarea class="dwb-sheet-text" placeholder="把分镜提示词粘贴到这里。按下面的方式拆成多段，每段会变成一行台词。"></textarea>'
      + '  <div class="dwb-sheet-row">'
      + '    <label>拆分方式<select class="dwb-sheet-method">'
      + '      <option value="auto">自动识别</option>'
      + '      <option value="blank">按空行</option>'
      + '      <option value="line">按每行</option>'
      + '      <option value="heading">按分镜/镜头标题</option>'
      + '      <option value="separator">按分隔线（--- ===）</option>'
      + '      <option value="custom">按自定义分隔符</option>'
      + '    </select></label>'
      + '    <label class="dwb-sheet-custom" style="display:none">分隔符<input class="dwb-sheet-delim" type="text" placeholder="例如 ，"></label>'
      + '  </div>'
      + '  <div class="dwb-sheet-tip" data-dwb="sheet-tip">还没有拆分</div>'
      + '  <div class="dwb-sheet-preview" data-dwb="sheet-preview"></div>'
      + '  <div class="dwb-sheet-act">'
      + '    <button class="settings-action" type="button" data-dwb="sheet-cancel">取消</button>'
      + '    <button class="settings-action primary" type="button" data-dwb="sheet-ok">确认，加这些行</button>'
      + '  </div>'
      + '</div>';
    pop.appendChild(sheet);

    return {
      x: x, tabVideo: null, tabImage: null,
      addBtn: addBtn, splitBtn: splitBtn, allBtn: allBtn, cfgBtn: cfgBtn,
      tip: tip, rowsVideo: rowsVideo, rowsImage: rowsImage, rowsBoxes: rowsBoxes, tabEls: tabEls, libBtn: libBtn,
      count: count, sheet: sheet, side: side, sideList: sideList, statMode: statMode,
      shotList: shotList, slBody: slBody, slCount: slCount, slFilter: slFilter, editorPane: editorPane,
      projectsPage: projectsPage, projectView: projectView, pvName: pvName,
      backBtn: backBtn, tabBoard: tabBoard, tabAssets: tabAssets, assetsPage: assetsPage
    };
  }

  function openPanel() {
    var mask = document.getElementById('dwbMask');
    var pop = document.getElementById('dwbPop');
    if (!mask || !pop) return;

    var ui = pop._dwbUI;
    if (!ui) {
      ui = buildPanel(pop);
      pop._dwbUI = ui;

      var state = { kind: 'video', filter: 'all', batching: false };
      var batchTools = el('div', 'dwb-batch-tools');
      var batchGo = el('button', 'dwb-btn', '生成所选(0)');
      var batchRetry = el('button', 'dwb-btn', '重试失败(0)');
      var batchDelete = el('button', 'dwb-btn', '删除所选');
      [batchGo, batchRetry, batchDelete].forEach(function (b) { b.type = 'button'; batchTools.appendChild(b); });
      ui.allBtn.parentNode.insertBefore(batchTools, ui.allBtn);
      var checkAll = document.createElement('input');
      checkAll.type = 'checkbox'; checkAll.className = 'dwb-li-check'; checkAll.setAttribute('aria-label', '全选当前筛选');
      ui.shotList.querySelector('.dwb-sl-head').prepend(checkAll);
      
      
      
      var generateOne = el('button', 'dwb-btn', '只提交这一条');
      var acceptOne = el('button', 'dwb-btn', '采用结果');
      generateOne.type = acceptOne.type = 'button';
      var batchRows = function () { return Array.prototype.slice.call(rowsOf(state.kind).querySelectorAll('.dwb-tr')); };
      var statusOf = function (r) { return r.dataset.state || 'idle'; };
      var pendingRow = function (r) { return ['idle', 'fail'].indexOf(statusOf(r)) >= 0; };
      var chosenRows = function () { return batchRows().filter(function (r) { return r._dwbLi.querySelector('input').checked; }); };
      var syncWorkbench = function () {
        pop.querySelectorAll('.dwb-tr').forEach(function (r) {
          var li = r._dwbLi; if (!li) return;
          var st = statusOf(r); li.dataset.state = st;
          li.querySelector('.dwb-li-state').textContent = ({ idle: '待生成', run: '生成中', review: '待验收', done: '已采用', fail: '失败' })[st];
          li.querySelector('.dwb-li-no').textContent = r.querySelector('.dwb-c-no').textContent;
          li.querySelector('.dwb-li-title').textContent = String(r.querySelector('.dwb-prompt').value || '').replace(/\s+/g, ' ').trim().slice(0, 40) || '（空）';
          var refs = [], audios = []; try { refs = JSON.parse(r.dataset.refs || '[]'); audios = JSON.parse(r.dataset.audios || '[]'); } catch (e) { }
          var parts = []; if (refs.length) parts.push(refs.length + ' 图'); if (audios.length) parts.push(audios.length + ' 音频'); if (r.dataset.upload) parts.push('1 上传素材');
          li.querySelector('.dwb-li-sub').textContent = parts.join(' ') || '无参考图';
          var media = r.querySelector('.dwb-thumb.has-media img, .dwb-thumb.has-media video');
          var thumb = li.querySelector('.dwb-li-thumb'), url = media ? media.getAttribute('src') : '';
          if ((thumb.dataset.url || '') !== (url || '')) { thumb.innerHTML = ''; thumb.dataset.url = url || ''; if (media) { var clone = media.cloneNode(false); clone.muted = true; thumb.appendChild(clone); } }
          li.hidden = r.dataset.kind !== state.kind || (state.filter !== 'all' && st !== state.filter);
        });
        var rows = batchRows(), visible = rows.filter(function (r) { return !r._dwbLi.hidden; }), chosen = chosenRows();
        ui.slCount.textContent = visible.length + ' / ' + rows.length;
        batchTools.hidden = !chosen.length;
        batchGo.textContent = '生成所选(' + chosen.length + ')';
        var failures = chosen.filter(function (r) { return statusOf(r) === 'fail'; });
        batchRetry.textContent = '重试失败(' + failures.length + ')';
        batchGo.disabled = state.batching || !chosen.some(pendingRow); batchRetry.disabled = state.batching || !failures.length; batchDelete.disabled = state.batching;
        checkAll.checked = visible.length > 0 && visible.every(function (r) { return r._dwbLi.querySelector('input').checked; });
        checkAll.indeterminate = !checkAll.checked && visible.some(function (r) { return r._dwbLi.querySelector('input').checked; });
        var n = rows.filter(pendingRow).length; ui.allBtn.textContent = '批量提交生成' + (n ? (' ' + n + ' 条') : ''); ui.allBtn.disabled = state.batching || !n;
        var active = pop._dwbActiveRow; if (visible.indexOf(active) < 0) active = visible[0] || null;
        if (typeof selectShot === 'function') selectShot(active);
        
        if (active) { var st = statusOf(active); generateOne.textContent = st === 'run' ? '生成中…' : st === 'idle' ? '只提交这一条' : '重新生成这一条'; generateOne.disabled = state.batching || st === 'run'; acceptOne.hidden = st !== 'review' && st !== 'done'; acceptOne.textContent = st === 'done' ? '已采用' : '采用结果'; acceptOne.disabled = st === 'done'; }
      };
            var runBatch = async function (rows, batchKind) {
        
        
        
        
        var bk = batchKind || state.kind || 'video';
        if (BATCH_LOCKS[bk]) { setTip('这个页签已经在批量跑了，等它跑完'); return; }
        rows = (rows || []).filter(pendingRow);
        if (!rows.length) { setTip('没有待提交的任务'); return; }
        BATCH_LOCKS[bk] = true;
        state.batching = true;
        syncWorkbench();
        var index = 0, success = 0, fail = 0;
        
        
        var ctx = { kind: bk, mode: settings.mode === 'concurrent' ? 'concurrent' : 'queue', holdId: '', useDefaults: true };
        var waitTries = 0;
        var WAIT_MAX = 90;            
        var worker = async function () {
          while (index < rows.length) {
            var r = rows[index++];
            if (!pop.contains(r) || !pendingRow(r)) continue;
            var out2 = await submitRow(r, true, ctx);
            if (out2 === true) { success += 1; waitTries = 0; continue; }
            if (out2 && out2.wait) {
              
              waitTries += 1;
              if (waitTries > WAIT_MAX) {
                setTip('排了 3 分钟还没有空闲账号，这批先停下 —— 检查账号是不是都被占着/没额度了', 'bad');
                return;
              }
              index -= 1;
              await new Promise(function (res) { setTimeout(res, 2000); });
              continue;
            }
            fail += 1;
            waitTries = 0;
          }
        };
        var lanes = ctx.mode === 'concurrent' ? Math.max(1, Number(settings.concurrency) || 2) : 1;
        
        var watchdog = setTimeout(function () {
          setTip('批量提交卡住了（40 分钟没结束），已强制解锁', 'bad');
          BATCH_LOCKS[bk] = false;
          state.batching = Object.keys(BATCH_LOCKS).some(function (k3) { return BATCH_LOCKS[k3]; });
          try { syncWorkbench(); } catch (eWD) { }
        }, 40 * 60 * 1000);
        try {
          await Promise.all(Array.from({ length: lanes }, worker));
          setTip('批量提交完成：成功 ' + success + ' / 失败 ' + fail, fail ? 'bad' : 'good');
        } finally {
          clearTimeout(watchdog);
          if (ctx.holdId) releaseAcc(ctx.holdId);   
          BATCH_LOCKS[bk] = false;
          state.batching = Object.keys(BATCH_LOCKS).some(function (k2) { return BATCH_LOCKS[k2]; });
          syncWorkbench();
        }
      };
      [['all', '全部'], ['idle', '待生成'], ['run', '生成中'], ['review', '待验收'], ['fail', '失败']].forEach(function (item) {
        var b = el('button', 'dwb-filter', item[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(item[0] === state.filter));
        b.addEventListener('click', function () { state.filter = item[0]; ui.slFilter.querySelectorAll('button').forEach(function (btn) { btn.setAttribute('aria-pressed', String(btn === b)); }); syncWorkbench(); }); ui.slFilter.appendChild(b);
      });
      checkAll.addEventListener('change', function () { batchRows().forEach(function (r) { if (!r._dwbLi.hidden) { r._dwbLi.querySelector('input').checked = checkAll.checked; r._dwbLi.classList.toggle('is-check', checkAll.checked); } }); syncWorkbench(); });
      batchGo.addEventListener('click', function () { runBatch(chosenRows(), state.kind); });
      batchRetry.addEventListener('click', function () { runBatch(chosenRows().filter(function (r) { return statusOf(r) === 'fail'; }), state.kind); });
      batchDelete.addEventListener('click', function () { chosenRows().forEach(function (r) { r.querySelector('.dwb-del').click(); }); });
      generateOne.addEventListener('click', function () { if (pop._dwbActiveRow) submitRow(pop._dwbActiveRow); });
      acceptOne.addEventListener('click', function () { var r = pop._dwbActiveRow; if (!r || statusOf(r) !== 'review') return; r.dataset.state = 'done'; r.querySelector('.dwb-pill').textContent = '已采用'; Projects.updateLine(r._dwbLineId, { status: 'done' }); syncWorkbench(); });
      new MutationObserver(function (changes) {
        changes.forEach(function (change) { var r = change.target; if (r._dwbLineId) Projects.updateLine(r._dwbLineId, { refs: r.dataset.refs || '[]', audios: r.dataset.audios || '[]' }); });
        syncWorkbench();
      }).observe(ui.editorPane, { subtree: true, attributes: true, attributeFilter: ['data-refs', 'data-audios', 'data-upload'] });
      
      var rowsOf = function (kind) {
        if (ui.rowsBoxes && ui.rowsBoxes[kind]) return ui.rowsBoxes[kind];
        return ui.rowsVideo;
      };
      
      var kindGroup = function (kind) { return kind === 'video' ? 'video' : 'image'; };
      
      var kindLib = function (kind) {
        return kind === 'video' ? '' : kind;
      };

      var setTip = function (text, kind) {
        ui.tip.textContent = text;
        ui.tip.style.color = kind === 'bad' ? '#e0566f' : (kind === 'good' ? '#2f9e6d' : '');
        if (kind === 'bad' && window.__dwbBridge && typeof window.__dwbBridge.showToast === 'function') {
          window.__dwbBridge.showToast(text);
        }
      };

      window.__dwbOpenPreview = function (url, kind) { openPreview(url, kind); };
      
      window.__dwbPool = {
        build: function (kind) { return buildSources(kind); },
        acquire: function (id) { acquireAcc(id); return accBusy; },
        release: function (id) { releaseAcc(id); return accBusy; },
        busy: function () { return JSON.parse(JSON.stringify(accBusy)); },
        locks: function () { return JSON.parse(JSON.stringify(BATCH_LOCKS)); },
        render: function (row, res) { renderRowMedia(row, res); },   
        simRun: function (lineId) { runningLineIds[lineId] = true; return Object.keys(runningLineIds); },
        setRunInfo: function (lineId, info) { Projects.updateLine(lineId, { runInfo: info }); return 'ok'; },
        
        countPreview: function (prompt, kind, srcKind, wantCount) { return withCountLine(prompt, kind, srcKind, wantCount); },
        resetLocks: function () { BATCH_LOCKS = {}; accBusy = {}; state.batching = false; try { syncWorkbench(); } catch (e) { } return 'cleared'; }
      };

      
      var openPreview = function (url, kind) {
        var old = document.getElementById('dwbPreview');
        if (old) old.parentNode.removeChild(old);
        var layer = document.createElement('div');
        layer.className = 'dwb-preview';
        layer.id = 'dwbPreview';
        var media;
        if (kind === 'video') {
          media = document.createElement('video');
          media.src = url; media.controls = true; media.autoplay = true; media.playsInline = true;
        } else {
          media = document.createElement('img');
          media.src = url; media.alt = '预览';
        }
        media.className = 'dwb-preview-media';
        layer.appendChild(media);
        var close = document.createElement('button');
        close.className = 'dwb-preview-close';
        close.type = 'button';
        close.textContent = '×';
        close.setAttribute('aria-label', '关闭预览');
        layer.appendChild(close);
        var closeAll = function () { if (layer.parentNode) layer.parentNode.removeChild(layer); };
        close.addEventListener('click', function (e) { e.stopPropagation(); closeAll(); });
        layer.addEventListener('click', closeAll);
        media.addEventListener('click', function (e) { e.stopPropagation(); });
        pop.appendChild(layer);
        requestAnimationFrame(function () { layer.classList.add('open'); });
      };

      
      
      var collectImageResults = function () {
        var out = [];
        
        try {
          var pj = Projects.current();
          if (pj) {
            
            ['person', 'scene', 'prop', 'frame'].forEach(function (tp) {
              (pj.assets[tp] || []).forEach(function (a) {
                if (!a || !a.url) return;
                if (out.some(function (x) { return x.url === a.url; })) return;
                out.push({ url: a.url, index: out.length + 1, desc: a.name || '', from: 'asset:' + tp });
              });
            });
          }
        } catch (e0) { }
        
        var list = pop.querySelectorAll('.dwb-rows:not(#dwbRows-video) .dwb-tr');
        for (var i = 0; i < list.length; i += 1) {
          var r = list[i];
          var media = r.querySelector('.dwb-thumb.has-media img, .dwb-thumb.has-media video');
          var url = media ? (media.src || media.getAttribute('src') || '') : '';
          if (url) {
            var pr = r.querySelector('.dwb-prompt');
            out.push({ row: r, url: url, index: out.length + 1, desc: pr ? String(pr.value || '').slice(0, 60) : '' });
          }
        }
        return out;
      };

      
      var openZoomEditor = function (row) {
        var pr = row.querySelector('.dwb-prompt');
        if (!pr) return;
        var old = document.getElementById('dwbZoom');
        if (old) old.parentNode.removeChild(old);
        var layer = el('div', 'dwb-zoom');
        layer.id = 'dwbZoom';
        var box = el('div', 'dwb-zoom-box');
        var head = el('div', 'dwb-zoom-head');
        head.appendChild(el('b', '', '编辑提示词'));
        var done = el('button', 'settings-action primary', '完成');
        done.type = 'button';
        head.appendChild(done);
        box.appendChild(head);
        var ta = el('textarea', 'dwb-zoom-text');
        ta.value = pr.value;
        box.appendChild(ta);
        var foot = el('div', 'dwb-zoom-foot');
        var stat = el('span', '', String(pr.value.length) + ' 字');
        foot.appendChild(stat);
        box.appendChild(foot);
        var close = function () { pr.value = ta.value; renderRich(row); refreshHL(row); if (layer.parentNode) layer.parentNode.removeChild(layer); };
        done.addEventListener('click', close);
        ta.addEventListener('input', function () {
          stat.textContent = ta.value.length + ' 字';
          
          handleAtKey(row, ta, function () {
            pr.value = ta.value;
            renderRich(row);
            refreshHL(row);
            stat.textContent = ta.value.length + ' 字';
          });
          
          pr.value = ta.value;
          renderRich(row);
          refreshHL(row);
        });
        ta.addEventListener('keydown', function (e) {
          if (e.key === 'Escape') { e.stopPropagation(); close(); }
        });
        layer.appendChild(box);
        pop.appendChild(layer);
        ta.focus();
      };

      
      var pickAudio = function (row) {
        if (!window.doubaoDesk || !window.doubaoDesk.media || typeof window.doubaoDesk.media.pickLocal !== 'function') {
          setTip('这个版本不支持本地上传', 'bad');
          return;
        }
        window.doubaoDesk.media.pickLocal({ kind: 'audio' }).then(function (res) {
          if (!res || !res.ok || !res.items || !res.items.length) return;
          var got = [];
          for (var i = 0; i < res.items.length; i += 1) {
            var it = res.items[i];
            var mt = it.mediaType || '';
            if (!mt || mt === 'audio') got.push(it);
          }
          if (!got.length) { setTip('只收音频文件', 'bad'); return; }
          var item = got[0];
          var url = item.fileUrl || '';
          if (!url) { setTip('这个音频读不进来', 'bad'); return; }
          var list = [];
          try { list = JSON.parse(row.dataset.audios || '[]'); } catch (e) { list = []; }
          list.push(url);
          row.dataset.audios = JSON.stringify(list);
          renderAudioStrip(row);
          setTip('已加入音频' + list.length + '（提交时一起发）', 'good');
        }).catch(function () { });
      };

      var renderAudioStrip = function (row) {
        var strip = row._dwbAudioStrip;
        if (!strip) return;
        var list = [];
        try { list = JSON.parse(row.dataset.audios || '[]'); } catch (e) { list = []; }
        strip.innerHTML = '';
        list.forEach(function (url, i) {
          var chip = el('span', 'dwb-audiochip');
          chip.appendChild(icon('audio'));
          var au = document.createElement('audio');
          au.src = url; au.controls = false; au.preload = 'none';
          chip.appendChild(el('em', '', '音频' + (i + 1)));
          var play = el('button', 'dwb-audioplay', '▶');
          play.type = 'button';
          play.addEventListener('click', function (e) {
            e.stopPropagation();
            try {
              if (au.paused) { au.play(); play.textContent = '❚❚'; } else { au.pause(); play.textContent = '▶'; }
            } catch (err) { }
          });
          chip.appendChild(play);
          var del = el('button', 'dwb-audiopdel', '×');
          del.type = 'button';
          del.title = '删掉这个音频';
          del.addEventListener('click', function (e) {
            e.stopPropagation();
            var cur = [];
            try { cur = JSON.parse(row.dataset.audios || '[]'); } catch (err) { cur = []; }
            cur.splice(i, 1);
            if (cur.length) row.dataset.audios = JSON.stringify(cur); else delete row.dataset.audios;
            renderAudioStrip(row);
          });
          chip.appendChild(del);
          strip.appendChild(chip);
        });
      };

      
      var handleAtKey = function (row, ta, onPicked) {
        var val = String(ta.value || '');
        var pos = ta.selectionStart === null ? val.length : ta.selectionStart;
        if (pos <= 0) return;
        if (val.charAt(pos - 1) !== '@') return;
        var imgs = collectImageResults();
        var audios = [];
        try { audios = JSON.parse(row.dataset.audios || '[]'); } catch (e) { audios = []; }
        if (!imgs.length && !audios.length) {
          setTip('现在还没有可引用的素材（图片生成那边出图后才有）', 'bad');
          return;
        }
        var old = document.getElementById('dwbAt');
        if (old) old.parentNode.removeChild(old);
        var layer = el('div', 'dwb-atpick');
        layer.id = 'dwbAt';
        imgs.forEach(function (item, i) {
          var cell = el('button', 'dwb-atcell');
          cell.type = 'button';
          var im = document.createElement('img');
          im.src = item.url;
          cell.appendChild(im);
          cell.appendChild(el('span', '', '@图像' + (i + 1)));
          cell.addEventListener('click', function () {
            insertToken(ta, pos - 1, '@图像' + (i + 1) + ' ');
            refreshHL(row);
            if (typeof onPicked === 'function') onPicked();
            layer.parentNode.removeChild(layer);
          });
          layer.appendChild(cell);
        });
        audios.forEach(function (url, i) {
          var cell = el('button', 'dwb-atcell dwb-atcell-audio');
          cell.type = 'button';
          cell.appendChild(icon('audio'));
          cell.appendChild(el('span', '', '@音频' + (i + 1)));
          cell.addEventListener('click', function () {
            insertToken(ta, pos - 1, '@音频' + (i + 1) + ' ');
            refreshHL(row);
            if (typeof onPicked === 'function') onPicked();
            layer.parentNode.removeChild(layer);
          });
          layer.appendChild(cell);
        });
        var r = ta.getBoundingClientRect();
        var pr = pop.getBoundingClientRect();
        layer.style.left = Math.max(8, r.left - pr.left + 8) + 'px';
        layer.style.top = (r.top - pr.top + 34) + 'px';
        pop.appendChild(layer);
        var away = function () { if (layer.parentNode) layer.parentNode.removeChild(layer); document.removeEventListener('click', away); };
        setTimeout(function () { document.addEventListener('click', away); }, 0);
      };

      
      
      var syncRefStripFromPrompt = function (row) {
        if (!row) return;
        var strip = row._dwbRefStrip;
        var ta = row.querySelector('.dwb-prompt');
        if (!strip || !ta) return;
        var text = String(ta.value || '');
        var nums = [];
        var re = /@图像([0-9]+)/g;
        var m;
        while ((m = re.exec(text)) !== null) {
          if (nums.indexOf(m[1]) < 0) nums.push(m[1]);
        }
        if (!nums.length) {
          
          if (!row.dataset.refs) strip.innerHTML = '';
          return;
        }
        var all = [];
        try { all = collectImageResults(); } catch (eC) { all = []; }
        strip.innerHTML = '';
        nums.forEach(function (numStr) {
          var idx = parseInt(numStr, 10) - 1;
          var item = all[idx];
          var th = el('span', 'dwb-refthumb');
          th.title = '图像' + numStr + (item && item.url ? '' : '（还没出图）');
          if (item && item.url) {
            var im = document.createElement('img');
            im.src = item.url;
            th.appendChild(im);
          }
          th.appendChild(el('i', '', numStr));
          strip.appendChild(th);
        });
      };

      
      
      
      
      
      
      var AUDIO_THUMB_SRC = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
        '<rect width="32" height="32" rx="6" fill="#2f3f58"/>' +
        '<g fill="#9dc0ee">' +
        '<rect x="7" y="13" width="3" height="6" rx="1.5"/>' +
        '<rect x="12" y="9" width="3" height="14" rx="1.5"/>' +
        '<rect x="17" y="11" width="3" height="10" rx="1.5"/>' +
        '<rect x="22" y="14" width="3" height="4" rx="1.5"/>' +
        '</g></svg>'
      );
      var escapeText = function (v) {
        return String(v == null ? '' : v)
          .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      };
      var tokenChipHtml = function (row, token) {
        var mt = /^@(图像|音频)([0-9]+)$/.exec(token);
        if (!mt) return '';
        var idx = parseInt(mt[2], 10) - 1;
        var url = '';
        if (mt[1] === '图像') {
          
          
          try { var _refs0 = JSON.parse(row.dataset.refs || '[]'); url = _refs0[idx] || ''; } catch (e0) { }
          if (!url) { try { var all = collectImageResults(); url = (all[idx] && all[idx].url) || ''; } catch (e) { } }
        } else {
          try { var auds = JSON.parse(row.dataset.audios || '[]'); url = auds[idx] || ''; } catch (e2) { }
        }
        var isAudio = mt[1] === '音频';
        
        
        var inner;
        if (isAudio) inner = '<img src="' + AUDIO_THUMB_SRC + '" alt="">';
        else if (url) inner = '<img src="' + escapeText(url) + '" alt="">';
        else inner = '<b>□</b>';
        return '<span class="dwb-chip' + (isAudio ? ' is-audio' : '') + '" data-token="' + escapeText(token) +
          '" contenteditable="false" title="' + escapeText(token) + '">' + inner +
          '<i>' + mt[2] + '</i></span>';
      };
      var renderRich = function (row) {
        if (!row || !row._dwbRich) return;
        var src = row.querySelector('.dwb-prompt-src');
        if (!src) return;
        var text = String(src.value || '');
        var out = '';
        var re = /(@(?:图像|音频)[0-9]+)/g;
        var last = 0, m;
        while ((m = re.exec(text)) !== null) {
          out += escapeText(text.slice(last, m.index)).replace(/\n/g, '<br>');
          out += tokenChipHtml(row, m[1]) || escapeText(m[1]);
          last = m.index + m[1].length;
        }
        out += escapeText(text.slice(last)).replace(/\n/g, '<br>');
        row._dwbRich.innerHTML = out;
      };
      var readRich = function (rich) {
        if (!rich) return '';
        var out = '';
        (function walk(node) {
          for (var i = 0; i < node.childNodes.length; i += 1) {
            var ch = node.childNodes[i];
            if (ch.nodeType === 3) { out += ch.nodeValue; continue; }
            if (ch.nodeType !== 1) continue;
            if (ch.dataset && ch.dataset.token) { out += ch.dataset.token; continue; }
            if (ch.tagName === 'BR') { out += '\n'; continue; }
            var isBlock = ch.tagName === 'DIV' || ch.tagName === 'P';
            if (isBlock && out && !/\n$/.test(out)) out += '\n';
            walk(ch);
          }
        })(rich);
        return out;
      };
      var syncRichToSrc = function (row) {
        if (!row) return;
        var rich = row._dwbRich;
        var src = row.querySelector('.dwb-prompt-src');
        if (!rich || !src) return;
        var t = readRich(rich).replace(/\u00a0/g, ' ');
        if (t !== src.value) src.value = t;
      };
      var insertChipAtCaret = function (row, token, range) {
        var rich = row._dwbRich;
        if (!rich) return;
        var html = tokenChipHtml(row, token) || escapeText(token);
        var tmp = document.createElement('span');
        tmp.innerHTML = html;
        var tail = document.createTextNode(' ');
        var frag = document.createDocumentFragment();
        while (tmp.firstChild) frag.appendChild(tmp.firstChild);
        frag.appendChild(tail);
        var r = range;
        if (!r) {
          var sel0 = window.getSelection();
          if (sel0 && sel0.rangeCount && rich.contains(sel0.getRangeAt(0).startContainer)) r = sel0.getRangeAt(0);
        }
        if (r) { r.deleteContents(); r.insertNode(frag); }
        else rich.appendChild(frag);
        try {
          var nr = document.createRange();
          nr.setStart(tail, 1);
          nr.collapse(true);
          var sel1 = window.getSelection();
          sel1.removeAllRanges(); sel1.addRange(nr);
        } catch (e3) { }
        syncRichToSrc(row);
        refreshHL(row);
        rich.focus();
      };
      
      
      var ensureChips = function (row) {
        var rich = row && row._dwbRich;
        if (!rich) return;
        if (document.getElementById('dwbAt')) return;
        var text = readRich(rich);
        var want = (text.match(/@(?:图像|音频)[0-9]+/g) || []).length;
        var have = rich.querySelectorAll('.dwb-chip').length;
        if (want <= have) return;
        var src = row.querySelector('.dwb-prompt-src');
        if (src) src.value = text;
        renderRich(row);
        try {
          var r = document.createRange();
          r.selectNodeContents(rich);
          r.collapse(false);
          var sel = window.getSelection();
          sel.removeAllRanges(); sel.addRange(r);
        } catch (e6) { }
      };
      
      
      var atCandidates = function (row) {
        var out = [];
        var p = null;
        try { p = Projects.current(); } catch (e) { p = null; }
        var A = (p && p.assets) || {};
        
        
        var groups = [
          ['person', '人物资产'],
          ['scene', '场景资产'],
          ['prop', '道具资产'],
          ['frame', '首尾帧资产']
        ];
        groups.forEach(function (pair) {
          var list = A[pair[0]] || [];
          list.forEach(function (a, i) {
            if (!a || !a.url) return;
            out.push({ group: pair[1], kind: 'image', url: a.url, label: String(a.name || (pair[1].replace('资产', '') + (i + 1))) });
          });
        });
        (A.audio || []).forEach(function (a, i) {
          if (!a || !a.url) return;
          out.push({ group: '音频资产', kind: 'audio', url: a.url, label: String(a.name || ('音频' + (i + 1))) });
        });
        
        var auds = [];
        try { auds = JSON.parse(row.dataset.audios || '[]'); } catch (e3) { auds = []; }
        auds.forEach(function (u, i) {
          if (!u) return;
          out.push({ group: '本条已加音频', kind: 'audio', url: u, label: '音频' + (i + 1) });
        });
        
        var seen = {};
        return out.filter(function (c) {
          var key = c.group + '|' + c.url;
          if (seen[key]) return false;
          seen[key] = 1;
          return true;
        });
      };
      var atMenuFromRich = function (row) {
        var rich = row && row._dwbRich;
        if (!rich) return;
        var sel = window.getSelection();
        if (!sel || !sel.rangeCount) return;
        var r = sel.getRangeAt(0);
        if (!r.collapsed) return;
        var node = r.startContainer;
        if (node.nodeType !== 3) return;
        if (r.startOffset <= 0) return;
        if (node.nodeValue.charAt(r.startOffset - 1) !== '@') return;
        
        var cands = atCandidates(row);
        if (!cands.length) {
          setTip('现在还没有可引用的素材：资产库是空的，「图片生成」那边也还没出图', 'bad');
          return;
        }
        var old = document.getElementById('dwbAt');
        if (old && old.parentNode) old.parentNode.removeChild(old);
        var layer = el('div', 'dwb-atpick');
        layer.id = 'dwbAt';
        var cache = { node: node, at: r.startOffset - 1 };
        var pick = function (cand) {
          var token = '';
          if (cand.kind === 'audio') {
            var auds = [];
            try { auds = JSON.parse(row.dataset.audios || '[]'); } catch (e) { auds = []; }
            var ai = auds.indexOf(cand.url);
            if (ai < 0) { auds.push(cand.url); row.dataset.audios = JSON.stringify(auds); ai = auds.length - 1; }
            token = '@音频' + (ai + 1);
            try { renderAudioStrip(row); } catch (eA) { }
            setTip('已引用「' + cand.label + '」，提交时一起发给豆包', 'good');
          } else {
            var refs = [];
            try { refs = JSON.parse(row.dataset.refs || '[]'); } catch (e) { refs = []; }
            var ri = refs.indexOf(cand.url);
            if (ri < 0) { refs.push(cand.url); row.dataset.refs = JSON.stringify(refs); ri = refs.length - 1; }
            token = '@图像' + (ri + 1);
          }
          var rr = document.createRange();
          try {
            rr.setStart(cache.node, cache.at);
            rr.setEnd(cache.node, cache.at + 1);
            rr.deleteContents();
            rr.collapse(true);
          } catch (e4) { }
          insertChipAtCaret(row, token, rr);
          if (layer.parentNode) layer.parentNode.removeChild(layer);
        };
        var lastGroup = '';
        cands.forEach(function (cand) {
          if (cand.group !== lastGroup) {
            lastGroup = cand.group;
            var gh = el('div', 'dwb-atgroup');
            gh.appendChild(el('b', '', cand.group));
            gh.appendChild(el('em', '', String(cands.filter(function (x) { return x.group === cand.group; }).length)));
            layer.appendChild(gh);
          }
          var cell = el('button', 'dwb-atcell' + (cand.kind === 'audio' ? ' dwb-atcell-audio' : ''));
          cell.type = 'button';
          if (cand.kind === 'audio') {
            cell.appendChild(icon('audio'));
            cell.appendChild(el('span', '', cand.label));
          } else {
            var im = document.createElement('img');
            im.src = cand.url;
            cell.appendChild(im);
            cell.appendChild(el('span', '', cand.label));
          }
          cell.addEventListener('click', function () { pick(cand); });
          layer.appendChild(cell);
        });
        var rb = rich.getBoundingClientRect();
        var pr2 = pop.getBoundingClientRect();
        layer.style.left = Math.max(8, rb.left - pr2.left + 8) + 'px';
        layer.style.top = Math.max(8, rb.top - pr2.top + 8) + 'px';
        pop.appendChild(layer);
        var away = function () { if (layer.parentNode) layer.parentNode.removeChild(layer); document.removeEventListener('click', away); };
        setTimeout(function () { document.addEventListener('click', away); }, 0);
      };

      var refreshHL = function (row) {
        if (row && typeof row._dwbSyncHL === 'function') row._dwbSyncHL();
        if (row) syncRefStripFromPrompt(row);
        if (row && row._dwbLi) {
          Projects.updateLine(row._dwbLineId, { prompt: row.querySelector('.dwb-prompt').value });
          syncWorkbench();
        }
      };

      var insertToken = function (ta, at, token) {
        var val = String(ta.value || '');
        ta.value = val.slice(0, at) + token + val.slice(at + 1);
        var p = at + token.length;
        try { ta.selectionStart = p; ta.selectionEnd = p; } catch (e) { }
        ta.focus();
      };

      
      
      
      
      
      var buildRoster = function (urls, results) {
        if (!urls.length) return '';
        var lines = [];
        for (var i = 0; i < urls.length; i += 1) {
          var desc = '';
          for (var k = 0; k < results.length; k += 1) {
            if (results[k].url === urls[i]) { desc = String(results[k].desc || '').trim(); break; }
          }
          if (!desc) desc = '图片' + (i + 1);
          if (desc.length > 20) desc = desc.slice(0, 20);
          lines.push('@图像' + (i + 1) + ' 对应节点「' + desc + '」');
        }
        return '参考素材对应关系（编号按本次提交的同类型素材顺序）：\n' + lines.join('\n');
      };

      
      var composePrompt = function (row, urls, results) {
        var pr = row.querySelector('.dwb-prompt');
        var raw = pr ? String(pr.value || '') : '';
        raw = raw.replace(/\n*参考素材对应关系[（(][^\n]*\n(?:@图像[0-9]+ 对应节点「[^」]*」\n?)+/g, '').replace(/\s+$/, '');
        var roster = buildRoster(urls, results);
        return roster ? (raw + '\n\n' + roster) : raw;
      };

      
      
      
      
      var matchRefs = function (promptText, results) {
        var text = String(promptText || '');
        if (!results.length) return [];
        var picked = [];
        var push = function (idx) {
          if (idx >= 0 && idx < results.length && picked.indexOf(results[idx].url) < 0) picked.push(results[idx].url);
        };
        
        var re = /(?:@图片|图片|第)\s*([0-9]{1,2})\s*张?/g;
        var m;
        while ((m = re.exec(text)) !== null) {
          push(parseInt(m[1], 10) - 1);
        }
        if (picked.length) return picked;
        
        results.forEach(function (item, i) {
          var desc = String(item.desc || '');
          if (!desc) return;
          
          var tokens = desc.split(/[，。、,.\s；;：:！!？?]+/).filter(function (t) { return t.length >= 2; });
          for (var k = 0; k < tokens.length; k += 1) {
            var tk = tokens[k];
            for (var len = Math.min(6, tk.length); len >= 2; len -= 1) {
              for (var st = 0; st + len <= tk.length; st += 1) {
                if (text.indexOf(tk.substr(st, len)) >= 0) { push(i); return; }
              }
            }
          }
        });
        if (picked.length) return picked;
        return null;   
      };

      
      var applyRefs = function (row, picks) {
        var prompt = row.querySelector('.dwb-prompt');
        var strip = row._dwbRefStrip;
        var urls = picks.map(function (p) { return p.url; });
        row.dataset.refs = JSON.stringify(urls);
        
        
        var text = String(prompt.value || '')
          .replace(/^@图片[0-9]+(?:[、,，]@图片[0-9]+)*[：:]?/, '')
          .replace(/@图片[0-9]+[、,，\s]*/g, '')
          .replace(/^[：:\s、,，]+/, '');
        
        var rawText = String(prompt.value || '').replace(/^@图像[0-9]+([、,，]@图像[0-9]+)*[：:]?\s*/, '');
        var tokens = picks.map(function (p, i) { return '@图像' + (i + 1); });
        prompt.value = tokens.length ? (tokens.join('、') + '：' + rawText) : rawText;
        renderRich(row);
        refreshHL(row);
        
        
        if (strip) strip.innerHTML = '';
      };

      
      var openRefPicker = function (row) {
        var res = collectImageResults();
        var old = document.getElementById('dwbRefPick');
        if (old) old.parentNode.removeChild(old);
        var layer = document.createElement('div');
        layer.className = 'dwb-refpick';
        layer.id = 'dwbRefPick';
        var box = document.createElement('div');
        box.className = 'dwb-refpick-box';
        var head = document.createElement('div');
        head.className = 'dwb-refpick-head';
        head.appendChild(el('b', '', '引用「图片生成」里的图'));
        var x = el('button', 'dwb-x', '×');
        x.type = 'button';
        head.appendChild(x);
        box.appendChild(head);

        if (!res.length) {
          box.appendChild(el('div', 'dwb-refpick-empty', '「图片生成」那边还没有出图的。先去图片页签发几张，或者直接提交——会自动引用全部。'));
        } else {
          var grid = el('div', 'dwb-refpick-grid');
          res.forEach(function (item) {
            var cell = el('button', 'dwb-refpick-cell');
            cell.type = 'button';
            var im = document.createElement('img');
            im.src = item.url;
            cell.appendChild(im);
            cell.appendChild(el('span', '', '图片' + item.index));
            cell.addEventListener('click', function () {
              var cur = [];
              try { cur = JSON.parse(row.dataset.refs || '[]'); } catch (e) { cur = []; }
              if (cur.indexOf(item.url) < 0) cur.push(item.url);
              var picks = cur.map(function (u, i) { return { url: u, index: i + 1 }; });
              applyRefs(row, picks);
              layer.parentNode.removeChild(layer);
              setTip('已引用 ' + cur.length + ' 张图（提示词里写好了 @图片1…，提交时会一起发）', 'good');
            });
            grid.appendChild(cell);
          });
          box.appendChild(grid);
          var foot = el('div', 'dwb-refpick-foot');
          var allBtn = el('button', 'settings-action', '全部引用');
          allBtn.type = 'button';
          allBtn.addEventListener('click', function () {
            applyRefs(row, res);
            layer.parentNode.removeChild(layer);
            setTip('已引用全部 ' + res.length + ' 张图', 'good');
          });
          var clr = el('button', 'settings-action', '清空引用');
          clr.type = 'button';
          clr.addEventListener('click', function () {
            delete row.dataset.refs;
            applyRefs(row, []);
            layer.parentNode.removeChild(layer);
          });
          foot.appendChild(allBtn); foot.appendChild(clr);
          box.appendChild(foot);
        }
        x.addEventListener('click', function () { if (layer.parentNode) layer.parentNode.removeChild(layer); });
        layer.addEventListener('click', function () { if (layer.parentNode) layer.parentNode.removeChild(layer); });
        box.addEventListener('click', function (e) { e.stopPropagation(); });
        layer.appendChild(box);
        pop.appendChild(layer);
      };

      
      var pickUpload = function (row, kind) {
        kind = kind === 'video' ? 'video' : 'image';
        if (!window.doubaoDesk || !window.doubaoDesk.media || typeof window.doubaoDesk.media.pickLocal !== 'function') {
          setTip('这个版本不支持本地上传', 'bad');
          return;
        }
        window.doubaoDesk.media.pickLocal({ kind: kind === 'image' ? 'image' : 'video' }).then(function (res) {
          if (!res || !res.ok || !res.items || !res.items.length) {
            if (res && res.message) setTip(String(res.message).slice(0, 50), 'bad');
            return;
          }
          var want = kind === 'image' ? 'image' : 'video';
          var wantLabel = want === 'image' ? '图片' : '视频';
          
          
          
          var picked = null;
          for (var i2 = 0; i2 < res.items.length; i2 += 1) {
            var it = res.items[i2];
            var mt = it.mediaType || '';
            if (!mt || mt === want) { picked = it; break; }
          }
          if (!picked) {
            setTip('这里是' + wantLabel + '生成，只能放' + wantLabel + '（刚才那个类型不对，没收）', 'bad');
            return;
          }
          if (res.items.length > 1) {
            setTip('一次只收一个' + wantLabel + '，已用第一个', 'bad');
          }
          var url = picked.fileUrl || picked.url || '';
          if (!url) { setTip('这个文件读不进来', 'bad'); return; }
          row.dataset.upload = url;
          row.dataset.uploadType = want;
          renderRowMedia(row, { fileUrl: url, mediaType: want });
          setTip('已放入' + wantLabel + '，提交时会一起带给豆包', 'good');
        }).catch(function (err) {
          setTip('上传失败：' + String((err && err.message) || err).slice(0, 60), 'bad');
        });
      };

      
      
      
      var fillEmptyThumb = function (box, row, kind) {
        if (!box) return;
        
        
        
        var isImg = kind !== 'video';
        box.className = 'dwb-thumb dwb-thumb-empty';
        box.innerHTML = '';
        box.appendChild(el('span', 'dwb-thumb-plus', '＋'));
        box.appendChild(el('span', 'dwb-thumb-hint', (isImg ? '暂无图片' : '暂无视频') + ' · 点这里上传'));
        box.title = isImg ? '点击上传图片' : '点击上传视频';
        box.style.cursor = 'pointer';
        box.onclick = function (e) {
          e.stopPropagation();
          pickUpload(row, kind);
        };
      };

      
      var buildRunMask = function (row) {
        var mask = el('div', 'dwb-runmask');
        mask.appendChild(el('div', 'dwb-spin'));
        mask.appendChild(el('div', 'dwb-runtx', '生成中…'));
        var info = row._dwbRunInfo || {};
        var bits = [];
        if (info.account) bits.push('账号 ' + info.account);
        if (info.model) bits.push(info.model);
        if (info.ratio) bits.push(info.ratio);
        
        if (info.sec && (row.dataset.kind === 'video')) bits.push(info.sec + ' 秒');
        if (bits.length) mask.appendChild(el('div', 'dwb-runmeta', bits.join(' · ')));
        var bar = el('div', 'dwb-runbar');
        bar.appendChild(el('i', ''));
        mask.appendChild(bar);
        return mask;
      };

      var renderRowMedia = function (row, res) {
        if (!row) return;
        
        if (row._dwbAccHeld) { releaseAcc(row._dwbAccHeld); row._dwbAccHeld = ''; }
        var resultUrl = res && (res.fileUrl || res.imageDataUrl);
      
      
      
      var slimRes = res ? (function () {
        var m2 = {};
        Object.keys(res).forEach(function (k) {
          if (k === 'imageDataUrl') return;
          m2[k] = res[k];
        });
        return m2;
      })() : null;
        
        if (row._dwbLineId && res && res.state && res.state !== 'running' && res.state !== 'submitted') {
          delete runningLineIds[row._dwbLineId];
        }
        row.dataset.state = resultUrl ? 'review' : (({ submitted: 'run', running: 'run', queued: 'run', failed: 'fail', blocked: 'fail', 'needs-user': 'fail' })[(res || {}).state] || 'idle');
        if (row._dwbLineId) {
          
          
          
          var _patch = { status: row.dataset.state, node: row.dataset.node || '' };
          if (resultUrl) _patch.media = slimRes;
          Projects.updateLine(row._dwbLineId, _patch);
        }
        var box = row.querySelector('.dwb-thumb');
        if (!box) {
          box = document.createElement('div');
          box.className = 'dwb-thumb';
          var holder = row.querySelector('.dwb-c-line-wrap');
          if (holder) holder.appendChild(box);
          else row.appendChild(box);
        }
        box.innerHTML = '';
        box.className = 'dwb-thumb';
        var url = (res && (res.fileUrl || res.imageDataUrl)) || '';
        var kind = (res && res.mediaType) || '';
        var wrap = row.querySelector('.dwb-c-line-wrap');
        var pillEl = row.querySelector('.dwb-pill');
        var setPill = function (text, tone) {
          if (!pillEl) return;
          pillEl.textContent = text;
          pillEl.className = 'dwb-pill' + (tone ? ' tone-' + tone : '');
        };
        if (url) {
          setPill('待验收', 'done');
          if (wrap) wrap.classList.add('has-result');
          box.classList.add('has-media');
          var media;
          if (kind === 'video') {
            media = document.createElement('video');
            media.src = url; media.muted = true; media.playsInline = true; media.preload = 'metadata';
          } else {
            media = document.createElement('img');
            media.src = url;
            media.alt = '生成结果';
          }
          media.className = 'dwb-thumb-media';
          box.appendChild(media);
          
          var tools = document.createElement('div');
          tools.className = 'dwb-thumb-tools';
          var badge = document.createElement('span');
          badge.className = 'dwb-thumb-btn dwb-thumb-zoom';
          badge.textContent = '⤢';
          badge.title = '预览';
          tools.appendChild(badge);
          
          var dl = document.createElement('span');
          dl.className = 'dwb-thumb-btn dwb-thumb-dl';
          dl.textContent = '↓';
          dl.title = '下载';
          dl.addEventListener('click', function (e) {
            e.stopPropagation();
            e.preventDefault();
            var real = (res && (res.fileUrl || res.imageDataUrl)) || url;
            var name = (res && res.fileName) ? String(res.fileName) : ('豆包结果.' + (kind === 'video' ? 'mp4' : 'jpg'));
            try {
              if (window.doubaoDesk && window.doubaoDesk.media && window.doubaoDesk.media.saveAs) {
                window.doubaoDesk.media.saveAs({ fileUrl: real, fileName: name }).then(function (r2) {
                  
                  
                  
                  if (r2 && r2.ok) {
                    var saved = String(r2.target || r2.filePath || '');
                    setTip('已保存到：' + saved, 'good');
                    try { if (saved && window.doubaoDesk.media.reveal) window.doubaoDesk.media.reveal({ fileUrl: saved }); } catch (eRv) { }
                  } else if (r2 && r2.canceled) {
                    setTip('已取消保存');
                  } else {
                    setTip('保存失败：' + ((r2 && r2.message) || '未知原因'), 'bad');
                  }
                });
              } else {
                setTip('这个环境不支持保存', 'bad');
              }
            } catch (eDL) { setTip('保存失败：' + String(eDL.message || eDL), 'bad'); }
          });
          tools.appendChild(dl);
          box.title = '点击预览';
          box.style.cursor = 'zoom-in';
          box.onclick = function (e) {
            e.stopPropagation();
            openPreview(url, kind || 'image');
          };
          
          var del = document.createElement('span');
          del.className = 'dwb-thumb-btn dwb-thumb-del';
          del.textContent = '×';
          del.title = '删除结果';
          del.addEventListener('click', function (e) {
            e.stopPropagation();
            e.preventDefault();
            delete row.dataset.upload;
            delete row.dataset.uploadType;
            var box2 = row.querySelector('.dwb-thumb');
            fillEmptyThumb(box2, row, row.dataset.kind || 'video');
            if (row._dwbWrap) row._dwbWrap.classList.remove('has-result');
            row.dataset.state = 'idle';
            setPill('待生成', 'idle');
            Projects.updateLine(row._dwbLineId, { status: 'idle', media: null });
            syncWorkbench();
          });
          
          if (kind === 'video') {
            var mkFrameBtn = function (which, text, title) {
              var b2 = document.createElement('span');
              b2.className = 'dwb-thumb-btn dwb-thumb-frame';
              b2.textContent = text;
              b2.title = title;
              b2.addEventListener('click', function (e) {
                e.stopPropagation();
                e.preventDefault();
                if (b2.dataset.busy) return;
                b2.dataset.busy = '1';
                b2.textContent = '…';
                var real = (res && (res.fileUrl || res.imageDataUrl)) || url;
                captureVideoFrame(real, which).then(function (cap) {
                  delete b2.dataset.busy;
                  b2.textContent = text;
                  if (!cap.ok) { setTip('截帧失败：' + cap.message, 'bad'); return; }
                  var baseName = (which === 'last' ? '尾帧' : '首帧') + '-' + new Date().toISOString().slice(5, 19).replace(/[:T]/g, '');
                  if (!(window.doubaoDesk && window.doubaoDesk.media && window.doubaoDesk.media.saveFrameImage)) {
                    setTip('这个环境存不了图', 'bad');
                    return;
                  }
                  window.doubaoDesk.media.saveFrameImage({ dataUrl: cap.dataUrl, fileName: baseName }).then(function (saved) {
                    if (!saved || !saved.ok) { setTip('存图失败：' + ((saved && saved.message) || '未知'), 'bad'); return; }
                    var fu = saved.fileUrl;
                    
                    try {
                      var pj = Projects.current();
                      if (pj) {
                        if (!pj.assets) pj.assets = {};
                        if (!Array.isArray(pj.assets.frame)) pj.assets.frame = [];
                        
                        
                        
                        Projects.addAsset('frame', {
                          url: fu,
                          name: saved.fileName || (baseName + '.png'),
                          from: 'frame'
                        });
                        if (Projects.saveNow) Projects.saveNow(); else Projects.save();
                        renderAssets();
                      }
                    } catch (eFA) { }
                    
                    try {
                      
                      var toolRowEl = row.querySelector('.dwb-toolrow');
                      var strip = row._dwbFrameStrip;
                      if (!strip && toolRowEl) {
                        strip = el('span', 'dwb-framestrip');
                        toolRowEl.appendChild(strip);
                        row._dwbFrameStrip = strip;
                      }
                      if (strip) {
                        if (!row.dataset.frames) row.dataset.frames = '[]';
                        var arrF = [];
                        try { arrF = JSON.parse(row.dataset.frames) || []; } catch (eF1) { arrF = []; }
                        arrF.push(fu);
                        row.dataset.frames = JSON.stringify(arrF);
                        var chipImg = document.createElement('img');
                        chipImg.src = fu;
                        chipImg.title = (which === 'last' ? '尾帧' : '首帧') + '（点一下 @ 进提示词）';
                        chipImg.className = 'dwb-frameimg';
                        chipImg.addEventListener('click', function (ev2) {
                          ev2.stopPropagation();
                          try {
                            var tk = '@首尾帧' + arrF.length;
                            var rr = row.querySelector('.dwb-prompt-rich');
                            if (rr) insertChipAtCaret(row, tk, null);
                          } catch (eI) { }
                        });
                        strip.appendChild(chipImg);
                      }
                    } catch (eFS2) { }
                    setTip('已截' + (which === 'last' ? '尾帧' : '首帧') + '并存入首尾帧资产库', 'good');
                  }).catch(function (eS) { setTip('存图失败：' + String((eS && eS.message) || eS), 'bad'); });
                });
              });
              return b2;
            };
          }
          tools.appendChild(del);
          
          if (kind === 'video') {
            
            tools.insertBefore(mkFrameBtn('first', '首', '截取首帧'), del);
            tools.insertBefore(mkFrameBtn('last', '尾', '截取尾帧'), del);
          }
          box.appendChild(tools);
          
          try {
            var prEl2 = row.querySelector('.dwb-prompt');
            if (window.__dwbAutoCollect) window.__dwbAutoCollect(url, prEl2 ? prEl2.value : '', kind, row.dataset.kind);
          } catch (eAuto) { }
          if (pop._dwbRefreshQueue) pop._dwbRefreshQueue();
          return;
        }
        box.classList.remove('has-media');
        box.onclick = null;
        if (wrap) wrap.classList.remove('has-result');
        var rowKind = row.dataset.kind || 'video';
        if (!(res && res.state) && !(res && res.message)) {
          setPill('待提交', 'idle');
          fillEmptyThumb(box, row, rowKind);
        }
        var st = (res && res.state) || '';
        var map = { submitted: '已提交…', running: '生成中…', generating: '生成中…', queued: '排队中…', pending: '准备中…', preparing: '准备中…', failed: '失败', cancelled: '已取消', 'needs-user': '需要处理' };
        var toneMap = { submitted: 'run', running: 'run', generating: 'run', queued: 'run', pending: 'run', preparing: 'run', failed: 'fail', cancelled: 'idle', 'needs-user': 'fail' };
        if (map[st]) setPill(map[st].replace('…', ''), toneMap[st] || 'idle');
        
        
        if (st === 'submitted' || st === 'running' || st === 'queued' || st === 'generating' || st === 'pending' || st === 'preparing') {
          
          box.textContent = '';
          box.classList.add('is-state');
          box.appendChild(buildRunMask(row));
        } else if (map[st] || (res && res.message)) {
          box.textContent = (res && res.message) ? String(res.message).slice(0, 90) : map[st];
          box.classList.add('is-state');
        } else if (!box.classList.contains('dwb-thumb-empty')) {
          
          
          box.textContent = '';
        }
        if (pop._dwbRefreshQueue) pop._dwbRefreshQueue();
      };

      
      try {
        if (window.doubaoDesk && window.doubaoDesk.canvas && typeof window.doubaoDesk.canvas.onResult === 'function') {
          window.doubaoDesk.canvas.onResult(function (res) {
            if (!res || !res.outputId) return;
            var all = Array.prototype.slice.call(pop.querySelectorAll('.dwb-tr[data-node]'));
            for (var i = 0; i < all.length; i += 1) {
              if (all[i].dataset.node === res.outputId) { renderRowMedia(all[i], res); break; }
            }
          });
        }
      } catch (e) { }

      
      var refreshQueue = function () {
        syncWorkbench();
        var all = [];
        Object.keys(ui.rowsBoxes).map(function (k) { return [k, ui.rowsBoxes[k]]; }).forEach(function (pair) {
          var kind = pair[0];
          var rows = pair[1].querySelectorAll('.dwb-tr');
          for (var i = 0; i < rows.length; i += 1) {
            var r = rows[i];
            var box = r.querySelector('.dwb-thumb');
            var cls = box ? box.className : '';
            var state = 'idle', label = '待提交';
            if (box && /has-media/.test(cls)) { state = 'done'; label = '已完成'; }
            else if (box && /is-state/.test(cls)) {
              var t = String(box.textContent || '');
              if (/生成中|已提交/.test(t)) { state = 'run'; label = '进行中'; }
              else if (/失败|拒绝|需要|用完|限流|风控/.test(t)) { state = 'fail'; label = '失败'; }
              else { state = 'queue'; label = '排队'; }
            }
            all.push({ kind: kind, state: state, label: label, no: i + 1, rowEl: r });
          }
        });
        
        var list = ui.sideList;
        if (list) {
          list.innerHTML = '';
          if (!all.length) {
            list.appendChild(el('div', 'dwb-qitem dwb-qitem-empty', '还没有台词'));
          } else {
            all.forEach(function (x) {
              var item = el('div', 'dwb-qitem is-' + (x.state === 'run' ? 'run' : x.state === 'queue' ? 'queue' : x.state === 'done' ? 'done' : x.state === 'fail' ? 'fail' : 'idle'));
              if (x.rowEl && x.rowEl === pop._dwbActiveRow) item.classList.add('is-active');
              
              var thumb = el('span', 'dwb-qthumb');
              var media = x.rowEl ? x.rowEl.querySelector('.dwb-thumb.has-media img, .dwb-thumb.has-media video') : null;
              if (media && media.src) {
                var im = document.createElement('img');
                im.src = media.src;
                thumb.appendChild(im);
              } else {
                thumb.textContent = x.kind === 'video' ? '▶' : '▣';
              }
              item.appendChild(thumb);
              var txt = el('span', 'dwb-qtext');
              var pr = x.rowEl ? x.rowEl.querySelector('.dwb-prompt') : null;
              var brief = pr ? String(pr.value || '').replace(/\s+/g, ' ').trim().slice(0, 22) : '';
              txt.appendChild(el('b', '', (x.no) + (brief ? '. ' + brief : '. 空'))); 
              txt.appendChild(el('em', '', x.label));
              item.appendChild(txt);
              item.appendChild(el('i'));
              item.addEventListener('click', function () {
                if (pop._dwbSelectRow) pop._dwbSelectRow(x.rowEl);
              });
              list.appendChild(item);
            });
          }
        }
        
        var filter = pop._dwbFilter || 'all';
        


        
        var run = all.filter(function (x) { return x.state === 'run'; }).length;
        var queue = all.filter(function (x) { return x.state === 'queue'; }).length;
        var done = all.filter(function (x) { return x.state === 'done'; }).length;
        var fail = all.filter(function (x) { return x.state === 'fail'; }).length;
        if (ui.statMode) {
          var modeText = settings.mode === 'concurrent' ? ('并发 ' + settings.concurrency + ' 个') : '队列';
          ui.statMode.textContent = '进行中 ' + run + ' ｜ 排队 ' + queue + ' ｜ 完成 ' + done + ' ｜ 失败 ' + fail + ' ｜ ' + modeText;
        }
      };

      pop._dwbRefreshQueue = refreshQueue;
      pop._dwbApplyFilter = refreshQueue;

      
      var selectRow = function (rowEl) {
        if (!rowEl) return;
        pop._dwbActiveRow = rowEl;
        
        ['#dwbRowsVideo', '#dwbRowsImage'].forEach(function (sel) {
          var cont = pop.querySelector(sel);
          if (!cont) return;
          Array.prototype.forEach.call(cont.querySelectorAll('.dwb-tr'), function (r) {
            r.style.display = '';
          });
        });
        try {
          rowEl.scrollIntoView({ block: 'center', behavior: 'smooth' });
        } catch (e) {
          rowEl.scrollIntoView();
        }
        refreshQueue();
      };
      pop._dwbSelectRow = selectRow;

      var updateCount = function () {
        var v = ui.rowsVideo.querySelectorAll('.dwb-tr').length;
        var i = pop.querySelectorAll('.dwb-rows:not(#dwbRows-video) .dwb-tr').length;
        ui.count.textContent = '视频 ' + v + ' 条 ｜ 图片 ' + i + ' 条';
        refreshQueue();
      };
      pop._dwbUpdateCount = updateCount;

      var renumber = function (kind) {
        var list = rowsOf(kind).querySelectorAll('.dwb-tr');
        for (var i = 0; i < list.length; i += 1) {
          var cell = list[i].querySelector('.dwb-c-no');
          if (cell) cell.textContent = String(i + 1);
          if (list[i]._dwbLi) list[i]._dwbLi.querySelector('.dwb-li-no').textContent = String(i + 1);
        }
      };

      
      var SETTINGS_KEY = "dwb.settings.v1";
      var settings = { order: ["doubao", "dola", "api"], ratio: "16:9", imageRatio: "16:9", imageCount: 1, seconds: 10, apiModel: "", mode: "queue", concurrency: 2, defaultModel: "", defaults: {} };
  dwbSettingsRef = settings;   
      try {
        var savedCfg = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
        if (savedCfg && typeof savedCfg === "object") settings = savedCfg;
      } catch (eCfg) { }
      
      if (!Array.isArray(settings.order)) settings.order = ["doubao", "dola", "api"];
      settings.order = settings.order.filter(function (k) { return k === "doubao" || k === "dola" || k === "api"; });
      if (!settings.order.length) settings.order = ["doubao", "dola", "api"];
      if (!settings.ratio) settings.ratio = "16:9";
  
  if (!settings.genPath) settings.genPath = 'canvas';
      if (!settings.seconds) settings.seconds = 10;
      if (settings.mode !== "queue" && settings.mode !== "concurrent") settings.mode = "queue";
      settings.concurrency = Math.max(1, Math.min(8, parseInt(settings.concurrency, 10) || 1));
      var saveSettings = function () { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (eCfg2) { } };

      var durationOf = function (kind, meta, sec) {
        if (kind !== "video") return 0;
        var want = sec || settings.seconds || 10;
        if (meta && meta.max) want = Math.min(meta.max, Math.max(4, want));
        return want;
      };

      
      var buildAssetUsage = function (atts) {
        var out = [];
        for (var u1 = 0; u1 < atts.length; u1 += 1) {
          var u = String(atts[u1] || "");
          var t = /\.(mp4|mov|webm|m4v|mkv)([?#]|$)/i.test(u) ? "video"
                : /\.(mp3|wav|m4a|aac|ogg|flac)([?#]|$)/i.test(u) ? "audio" : "image";
          out.push({ url: u, usage: t === "video" ? "reference_video" : (t === "audio" ? "reference_audio" : "reference_image") });
        }
        return out;
      };

      
      
      
      
      var accBusy = {};        
      var accLastUsed = {};    
      var BATCH_LOCKS = {};     

      var acquireAcc = function (id) {
        if (!id) return;
        accBusy[id] = (accBusy[id] || 0) + 1;
        accLastUsed[id] = Date.now();
      };
      var releaseAcc = function (id) {
        if (!id) return;
        if (!accBusy[id]) return;
        accBusy[id] -= 1;
        if (accBusy[id] <= 0) delete accBusy[id];
      };
      var ensureAccCache = async function () {
        if (accCache && accCache.length) return accCache;
        try {
          var r0 = await window.doubaoDesk.accounts.list();
          accCache = Array.isArray(r0) ? r0 : ((r0 && r0.items) || []);
        } catch (e0) { accCache = []; }
        return accCache;
      };

      var buildSources = async function (kind) {
        var out = [];
        var order = (settings.order || []).filter(function (x) { return x === "doubao" || x === "dola" || x === "api"; });
        var accs = [];
        try {
          var r = await window.doubaoDesk.accounts.list();
          accs = Array.isArray(r) ? r : ((r && r.items) || []);
        } catch (eL) { accs = []; }
        
        
        
        
        out.allBusy = false;
        for (var i = 0; i < order.length; i += 1) {
          var src = order[i];
          if (src === "api") {
            var apiModel = String(settings.apiModel || "").trim();
            if (apiModel) out.push({ kind: "api", modelId: apiModel, label: "API · " + apiModel });
            continue;
          }
          var usable = [], free = [];
          for (var k = 0; k < accs.length; k += 1) {
            var a = accs[k];
            if (!a || !a.id) continue;
            var site = a.site === "dola" ? "dola" : "doubao";
            if (site !== src) continue;
            if (Number(a.quotaOut) > 0) continue;   
            usable.push(a);
            if (!accBusy[a.id]) free.push(a);        
          }
          if (!usable.length) continue;              
          if (!free.length) { out.allBusy = true; return out; }   
          
          free.sort(function (x, y) { return (accLastUsed[x.id] || 0) - (accLastUsed[y.id] || 0); });
          free.forEach(function (a) {
            var st = a.site === "dola" ? "dola" : "doubao";
            out.push({ kind: st, accountId: a.id, label: (st === "dola" ? "dola · " : "豆包 · ") + String(a.name || a.email || a.id).slice(0, 14) });
          });
          return out;                                
        }
        return out;
      };
      
      
      var submitRow = function (row, silent, batchCtx) {
        if (statusOf(row) === 'run' || (state.batching && !silent)) return Promise.resolve(false);
        var go = row.querySelector(".dwb-go");
        var kind = row.dataset.kind || "video";
        var prEl = row.querySelector(".dwb-prompt");
        var promptRaw = prEl ? String(prEl.value || "").trim() : "";
        if (!promptRaw) { if (!silent) setTip("这一行没有提示词", "bad"); return Promise.resolve(false); }
      
        var modelId = row.querySelector(".dwb-model").value;
        
        var list = (row._dwbModelList && row._dwbModelList.length) ? row._dwbModelList : (MODELS[kindGroup(kind)] || MODELS.video);
        var meta = null;
        for (var i = 0; i < list.length; i += 1) if (list[i].id === modelId) { meta = list[i]; break; }
        if (!meta) meta = list[0];
        
        var _useDef = !!(batchCtx && batchCtx.useDefaults);
        
        var ratio = _useDef
          ? ((kind === "video") ? String(settings.ratio || "16:9") : String(settings.imageRatio || settings.ratio || "16:9"))
          : row.querySelector(".dwb-ratio").value;
        var secEl = row.querySelector(".dwb-sec");
        var sec = _useDef ? (Number(settings.seconds) || 10) : (secEl ? (parseInt(secEl.value, 10) || 0) : 0);
        
        var _countEl = row.querySelector('.dwb-count');
        
        var _wantCount = (kind === 'video')
          ? 1
          : (_useDef ? (Number(settings.imageCount) || 1) : (parseInt(_countEl && _countEl.value, 10) || 1));
      
        
        var atts = [];
        var refResults = [];
        
        
        var refRemap = {};
        try {
          var refs = JSON.parse(row.dataset.refs || "[]");
          if (refs.length) {
            var usedIdx = [];
            var seenNum = {};
            var reImg = /@图像([0-9]+)/g;
            var mi;
            while ((mi = reImg.exec(promptRaw)) !== null) {
              var numI = parseInt(mi[1], 10);
              if (seenNum[numI]) continue;
              seenNum[numI] = 1;
              var idxI = numI - 1;
              if (idxI >= 0 && idxI < refs.length && refs[idxI]) usedIdx.push(idxI);
            }
            for (var u1 = 0; u1 < usedIdx.length; u1 += 1) {
              atts.push(refs[usedIdx[u1]]);
              refRemap[usedIdx[u1] + 1] = u1 + 1;
            }
          }
        } catch (e) { }
        if (kind !== "image" && !atts.length) {
          var allRes = collectImageResults();
          var autoUrls = matchRefs(promptRaw, allRes);
          if (autoUrls === null) autoUrls = [];   
          if (autoUrls.length) { atts = autoUrls.slice(); refResults = allRes; }
        }
        if (row.dataset.upload) atts.push(row.dataset.upload);
        try {
          var auds = JSON.parse(row.dataset.audios || "[]");
          for (var r2 = 0; r2 < auds.length; r2 += 1) if (auds[r2]) atts.push(auds[r2]);
        } catch (e3) { }
      
        if (!window.doubaoDesk || !window.doubaoDesk.canvas || !window.doubaoDesk.canvas.run) {
          if (!silent) setTip("请在桌面软件里使用", "bad"); return Promise.resolve(false);
        }
        
        
      
        
        var finalPrompt = composePrompt(row, atts, refResults);
        
        
        if (Object.keys(refRemap).length) {
          var _mk = finalPrompt.indexOf('参考素材对应关系');
          var _body = _mk >= 0 ? finalPrompt.slice(0, _mk) : finalPrompt;
          var _tail = _mk >= 0 ? finalPrompt.slice(_mk) : '';
          _body = _body.replace(/@图像([0-9]+)/g, function (_all, _n) {
            var _k = parseInt(_n, 10);
            return '@图像' + (refRemap[_k] || _k);
          });
          finalPrompt = _body + _tail;
        }
      
        row.dataset.state = 'run';
        if (row._dwbLineId) runningLineIds[row._dwbLineId] = true;   
        syncWorkbench();
        if (go) go.disabled = true;
        return (async function () {
          var nodeId;
          try {
            
            
            
            nodeId = "dwb-" + String(row._dwbLineId || (Date.now().toString(36) + Math.random().toString(36).slice(2, 8)));
            row.dataset.node = nodeId;
            renderRowMedia(row, { state: "submitted" });
          } catch (err) {
            renderRowMedia(row, { state: 'failed', message: String(err.message || err) });
            if (!silent) setTip("提交失败：" + String((err && err.message) || err).slice(0, 80), "bad");
            if (go) go.disabled = false;
            return false;
          }
      
          
          var sources = await buildSources(kind);
          var wasAllBusy = !!sources.allBusy;   
          
          var rowSrc = 'auto';
          try {
            var srcSel = row.querySelector('.dwb-src');
            rowSrc = srcSel ? String(srcSel.value || 'auto') : 'auto';
          } catch (eSS) { }
          if (rowSrc === 'api') {
            var apiMid = String((row.querySelector('.dwb-model') || {}).value || '').trim();
            sources = apiMid ? [{ kind: 'api', modelId: apiMid, label: 'API · ' + apiMid }] : [];
          } else if (rowSrc === 'doubao' || rowSrc === 'dola') {
            sources = sources.filter(function (x) { return x.kind === rowSrc; });
            if (wasAllBusy) sources.allBusy = true;
          }
          
          var rowAccId = '';
          try {
            var accSel = row.querySelector('.dwb-account');
            rowAccId = accSel ? String(accSel.value || '') : '';
          } catch (eAS) { }
          if (rowAccId) {
            var only = sources.filter(function (x) { return x.accountId === rowAccId; });
            if (!only.length) {
              var accHit = null;
              for (var ai = 0; ai < accCache.length; ai += 1) if (accCache[ai].id === rowAccId) { accHit = accCache[ai]; break; }
              
              if (accHit && accBusy[accHit.id]) {
                if (!silent) setTip('这条指定的号正在跑别的任务，排队等它空出来…');
                return { wait: true };
              }
              if (accHit) {
                only = [{
                  kind: accHit.site === 'dola' ? 'dola' : 'doubao',
                  accountId: accHit.id,
                  label: (accHit.site === 'dola' ? 'dola · ' : '豆包 · ') + String(accHit.name || accHit.email || accHit.id).slice(0, 14)
                }];
              }
            }
            if (!only.length) {
              if (wasAllBusy) return { wait: true };
              row.dataset.state = '';
              syncWorkbench();
              renderRowMedia(row, { state: 'failed', message: '这条指定的账号现在用不了' });
              if (!silent) setTip('这条指定的账号现在用不了（可能额度用完了）。换一个账号，或者把账号改成「自动」', 'bad');
              if (go) go.disabled = false;
              return false;
            }
            sources = only;
          }
          if (!sources.length) {
            
            if (sources.allBusy) {
              if (!silent) setTip('号都占着，排队等一个空出来…');
              return { wait: true };
            }
            
            row.dataset.state = '';
            syncWorkbench();
            renderRowMedia(row, { state: 'failed', message: '没有可用的提交来源' });
            if (!silent) setTip("没有可用的提交来源（豆包/dola 都没有账号，API 也没配）", "bad");
            if (go) go.disabled = false;
            return false;
          }
          
          var forceSecRow = 0;
          try {
            var f30El = row.querySelector('.dwb-force30-cb');
            var f15El = row.querySelector('.dwb-force15-cb');
            if (f30El && f30El.checked) forceSecRow = 30;
            else if (f15El && f15El.checked) forceSecRow = 15;
          } catch (eFS) { forceSecRow = 0; }
          var tried = [];
          for (var s1 = 0; s1 < sources.length; s1 += 1) {
            var src = sources[s1];
            
            
            var _batchModelId = "";
            if (_useDef) {
              var _d0 = settings.defaults || {};
              var _chKey = (src.kind === "api") ? "api" : (src.kind === "dola" ? "dola" : "doubao");
              var _km = _chKey + (kindGroup(kind) === "video" ? "Video" : "Image");
              _batchModelId = String(_d0[_km] || "");
              if (_batchModelId) {
                var _allList = (MODELS[kindGroup(kind)] || []);
                var _bm = null;
                for (var _bi = 0; _bi < _allList.length; _bi += 1) if (_allList[_bi].id === _batchModelId) { _bm = _allList[_bi]; break; }
                if (_bm && _bm.max) sec = Math.min(_bm.max, sec);
              }
            }
            var _promptForSrc = withCountLine(finalPrompt, kind, src.kind, _wantCount);
            var payload = {
              accountId: src.kind === "api" ? "" : src.accountId,
              prompt: _promptForSrc,
              attachments: atts,
              outputId: nodeId,
              taskType: kind === 'video' ? 'video' : 'image',
              count: _wantCount,
              modelId: src.kind === "api"
                ? src.modelId
                : ((src.kind === "dola" && forceSecRow === 30)
                    ? "dola-seedance-2.5"
                    : (_useDef ? _batchModelId : modelId)),
              
              modelLabel: src.label,
              aspectRatio: ratio,
              durationSeconds: kind === "video" ? (forceSecRow || durationOf(kind, meta, sec)) : 0,
              
              dolaForceSeconds: (src.kind === "dola" && kind === "video" && forceSecRow) ? forceSecRow : 0,
  
  genPath: (function () { var gp = row.querySelector('.dwb-genpath'); return (gp && gp.value) || settings.genPath || 'canvas'; })(),
              protocolSubmit: true,
              forceDuration15: 0,
              forceModel: "",
              generationMode: src.kind === "dola" ? "dola" : (src.kind === "api" ? "api" : "seedance"),
              
              assetUsage: src.kind === "api" ? buildAssetUsage(atts) : undefined,
              
              apiSize: src.kind === "api" ? ratio : "",
              apiSeconds: src.kind === "api" ? String(sec || "") : "",
              apiParams: src.kind === "api" ? (function () {
                var outP = {};
                var ex = row._dwbApiParams || {};
                Object.keys(ex).forEach(function (k) { outP[k] = ex[k]; });
                outP.aspectRatio = ratio;
                outP.durationSeconds = Number(sec) || 0;
                return outP;
              })() : undefined
            };
            
            var modelSelEl = row.querySelector('.dwb-model');
            var modelText = modelSelEl && modelSelEl.selectedOptions && modelSelEl.selectedOptions[0]
              ? String(modelSelEl.selectedOptions[0].textContent || '').trim() : '';
            row._dwbRunInfo = {
              account: (src.kind === 'api') ? 'API' : String(src.label || '').trim(),
              model: (_useDef && _batchModelId)
                ? ((function () {
                    var _l2 = MODELS[kindGroup(kind)] || [];
                    for (var _j = 0; _j < _l2.length; _j += 1) if (_l2[_j].id === _batchModelId) return _l2[_j].label;
                    return _batchModelId;
                  })())
                : modelText,
              ratio: String(ratio || ''),
              sec: Number(forceSecRow || sec) || 0
            };
            
            if (row._dwbLineId) Projects.updateLine(row._dwbLineId, { runInfo: row._dwbRunInfo });
            
            var holdId = (src.kind === "api") ? "" : (src.accountId || "");
            if (holdId) acquireAcc(holdId);
            var res = null;
            try { res = await window.doubaoDesk.canvas.run(payload); } catch (err2) { res = { state: "failed", message: String((err2 && err2.message) || err2) }; }
            var st = (res && res.state) || "failed";
            tried.push(src.label + "→" + st);
            if (st !== "failed" && st !== "blocked") {
              
              if (holdId) {
                if (batchCtx && batchCtx.mode === "queue") {
                  if (!batchCtx.holdId) batchCtx.holdId = holdId;
                  else releaseAcc(holdId);   
                } else {
                  row._dwbAccHeld = holdId;
                }
              }
              if (res && res.state && res.state !== "submitted") renderRowMedia(row, res);
              if (!silent) setTip("已提交到 " + src.label + "：" + ((res && res.message) ? String(res.message).slice(0, 50) : st), st === "needs-user" ? "bad" : "good");
              if (go) go.disabled = false;
              return true;
            }
            
            if (holdId) releaseAcc(holdId);
          }
          if (!silent) setTip("全部来源都失败了（" + tried.join("；") + "）", "bad");
          renderRowMedia(row, { state: "failed", message: "全部来源都失败了" });
          if (go) go.disabled = false;
          return false;
        })();
      };

      var addRow = function (kind, presetLine, presetPrompt, existing) {
        kind = kind || state.kind;
        
        var lineRec = existing || Projects.addLine({ kind: kind, prompt: presetPrompt || presetLine || '' });
        var container = rowsOf(kind);
        var row = el('div', 'dwb-tr');
        row.dataset.kind = kind;
        var no = container.querySelectorAll('.dwb-tr').length + 1;

        var noWrap = el('div', 'dwb-c-nowrap');
        var cNo = el('span', 'dwb-c-no', String(no));
        noWrap.appendChild(cNo);
        var pill = el('span', 'dwb-pill', '待提交');
        noWrap.appendChild(pill);
        
        var cLine = el('div', 'dwb-thumb dwb-thumb-empty');
        
        var cP = el('textarea', 'dwb-prompt');
        var kindWords = KIND_WORDS[kind] || KIND_WORDS.video;
        cP.rows = 3; cP.placeholder = kindWords.ph;
        if (presetPrompt) cP.value = presetPrompt;
        if (presetLine) cP.value = presetLine;

        var opt = el('div', 'dwb-opt dwb-opt-row');
        
        
        
        
        var selSrc = el('select', 'dwb-src dwb-sel-src');
        selSrc.title = '这条从哪个渠道出片。选豆包就只列豆包账号和豆包模型；选 API 不显示账号，只列 API 模型。';
        [['auto', '自动'], ['doubao', '豆包'], ['dola', 'dola'], ['api', 'API']].forEach(function (pair) {
          var oS = el('option', '', pair[1]);
          oS.value = pair[0];
          selSrc.appendChild(oS);
        });
        selSrc.value = (existing && existing.src) || 'auto';
        if (selSrc.value !== ((existing && existing.src) || 'auto')) selSrc.value = 'auto';
        var selAcc = el('select', 'dwb-account dwb-sel-account');
        selAcc.title = '这条用哪个账号。选「自动」就按设置里的账号顺序轮询。';
        fillAccountSelect(selAcc, (existing && existing.accountId) || '', selSrc.value);
        var selModel = el('select', 'dwb-model dwb-sel-model');
        
        var rebuildModels = function (keepValue) {
          var srcNow = selSrc.value || 'auto';
          var site = (srcNow === 'auto') ? accountSiteOf(selAcc.value || '') : srcNow;
          var list = modelsForSrc(kind, site);
          var prev = keepValue || selModel.value;
          selModel.innerHTML = '';
          list.forEach(function (mm) {
            var o2 = el('option', '', mm.label);
            o2.value = mm.id;
            selModel.appendChild(o2);
          });
          var hit = false;
          for (var i2 = 0; i2 < selModel.options.length; i2 += 1) {
            if (selModel.options[i2].value === prev) { selModel.selectedIndex = i2; hit = true; break; }
          }
          if (!hit && selModel.options.length) selModel.selectedIndex = 0;
          row._dwbModelList = list;
          if (typeof row._dwbSyncForce15 === 'function') row._dwbSyncForce15();
          if (typeof row._dwbApplyApiAbilities === 'function') row._dwbApplyApiAbilities();
          if (typeof row._dwbSyncSeconds === 'function') row._dwbSyncSeconds();
        };
        rebuildModels((existing && existing.modelId) || defaultModelFor(kind === 'video' ? 'video' : 'image'));
        selAcc.addEventListener('change', function () {
          rebuildModels('');
          if (row._dwbLineId) Projects.updateLine(row._dwbLineId, { accountId: selAcc.value || '', src: selSrc.value || 'auto' });
          try {
            setTip(selAcc.value ? ('这条改用「' + selAcc.options[selAcc.selectedIndex].textContent + '」') : '这条按设置里的顺序自动轮询账号', 'good');
          } catch (eA) { }
        });
        row._dwbRebuildModels = rebuildModels;
        var syncSrcUi = function () {
          var isApi = (selSrc.value === 'api');
          selAcc.style.display = isApi ? 'none' : '';
          if (isApi) selAcc.value = '';
        };
        selSrc.addEventListener('change', function () {
          fillAccountSelect(selAcc, '', selSrc.value);
          syncSrcUi();
          rebuildModels('');
          try { syncForce15(); } catch (eF15) { }
          try { syncForce30(); } catch (eF30) { }
          try { applyApiAbilities(); } catch (eAb2) { }
          if (row._dwbLineId) Projects.updateLine(row._dwbLineId, { src: selSrc.value || 'auto', accountId: selAcc.value || '' });
          try {
            setTip(selSrc.value === 'auto' ? '这条按设置里的顺序轮询渠道' : ('这条只用「' + SRC_WORDS[selSrc.value] + '」出片'), 'good');
          } catch (eS) { }
        });
        syncSrcUi();
        
        
        var selCount = el('select', 'dwb-count');
        selCount.title = '这条要生成几张图';
        [1, 2, 4].forEach(function (cv) {
          var oc = el('option', '', cv + ' 张');
          oc.value = String(cv);
          selCount.appendChild(oc);
        });
        selCount.value = String((existing && existing.count) || Number(settings.imageCount) || 1);
        if (selCount.value !== String((existing && existing.count) || 1)) selCount.value = '1';
        selCount.addEventListener('change', function () {
          if (row._dwbLineId) Projects.updateLine(row._dwbLineId, { count: Number(selCount.value) || 1 });
        });
        var selRatio = el('select', 'dwb-ratio');
        
        var _defRatio = (kind === 'video') ? (settings.ratio || '16:9') : (settings.imageRatio || settings.ratio || '16:9');
        RATIOS.forEach(function (r) {
          var o = el('option', '', r);
          if (r === _defRatio) o.selected = true;
          selRatio.appendChild(o);
        });
        var selSec = el('select', 'dwb-sec');
        SECONDS.forEach(function (s) { var o = el('option', '', s + '秒'); if (s === 10) o.selected = true; selSec.appendChild(o); });
        
        
        var syncSeconds = function (preferSec) {
          if (!selSec) return;
          var mlist = row._dwbModelList || [];
          var mm = null;
          for (var i3 = 0; i3 < mlist.length; i3 += 1) if (mlist[i3].id === selModel.value) { mm = mlist[i3]; break; }
          
          var srcNow0 = selSrc.value || 'auto';
          if (srcNow0 === 'api' && row._dwbApiDur && row._dwbApiDur.length) {
            var keep2 = preferSec ? String(preferSec) : (parseInt(selSec.value, 10) || 0);
            selSec.innerHTML = '';
            var picked2 = false;
            row._dwbApiDur.forEach(function (dv) {
              var o5 = el('option', '', dv);
              o5.value = String(dv);
              if (String(dv) === String(keep2)) { o5.selected = true; picked2 = true; }
              selSec.appendChild(o5);
            });
            if (!picked2 && selSec.options.length) selSec.selectedIndex = 0;
            return;
          }
          var cap = (mm && mm.max) ? mm.max : 15;
          
          if (force15 && force15.checked && !force15Wrap.hiddenForModel) cap = Math.max(cap, 15);
          if (force30 && force30.checked) cap = Math.max(cap, 30);
          var keep = preferSec || parseInt(selSec.value, 10) || 10;
          if (force15 && force15.checked && !preferSec) keep = 15;
          if (force30 && force30.checked && !preferSec) keep = 30;
          selSec.innerHTML = '';
          var picked = false;
          SECONDS.forEach(function (sv) {
            if (sv > cap) return;
            var o3 = el('option', '', sv + '秒');
            o3.value = String(sv);
            if (sv === keep) { o3.selected = true; picked = true; }
            selSec.appendChild(o3);
          });
          if (!selSec.options.length) {
            var o4 = el('option', '', cap + '秒');
            o4.value = String(cap);
            selSec.appendChild(o4);
          } else if (!picked) {
            selSec.selectedIndex = selSec.options.length - 1;
          }
        };
        row._dwbSyncSeconds = syncSeconds;
        
        var force15Wrap = el('label', 'dwb-force15');
        var force15 = document.createElement('input');
        force15.type = 'checkbox';
        force15.className = 'dwb-force15-cb';
        force15Wrap.appendChild(force15);
        force15Wrap.appendChild(el('span', 'dwb-force15-tx', '强开15秒'));
        force15Wrap.title = 'dola 的时长下拉只有 5/10 秒，勾上就按 15 秒出';
        force15Wrap.style.display = 'none';
        var syncForce15 = function () {
          var site = accountSiteOf(selAcc.value || '');
          var mlist2 = row._dwbModelList || [];
          var mm2 = null;
          for (var i5 = 0; i5 < mlist2.length; i5 += 1) if (mlist2[i5].id === selModel.value) { mm2 = mlist2[i5]; break; }
          var mMax = (mm2 && mm2.max) ? mm2.max : 15;
          var srcNow2 = selSrc.value || 'auto';
          
          var show = (srcNow2 === 'dola' || (srcNow2 === 'auto' && site === 'dola')) && mMax < 15;
          force15Wrap.style.display = show ? '' : 'none';
          force15Wrap.hiddenForModel = !show;
          if (!show && force15.checked) { force15.checked = false; syncSeconds(); }
          
          try { syncForce30(); } catch (eS30) { }
        };
        
        var force30Wrap = el('label', 'dwb-force15 dwb-force30');
        var force30 = document.createElement('input');
        force30.type = 'checkbox';
        force30.className = 'dwb-force15-cb dwb-force30-cb';
        force30Wrap.appendChild(force30);
        force30Wrap.appendChild(el('span', 'dwb-force15-tx', '强开30秒'));
        force30Wrap.title = 'dola 页面的时长下拉只有 5/10 秒，勾上就把时长拨到 30 秒';
        force30Wrap.style.display = 'none';
        var syncForce30 = function () {
          var site3 = accountSiteOf(selAcc.value || '');
          var srcNow3 = selSrc.value || 'auto';
          var isDola = (srcNow3 === 'dola') || (srcNow3 === 'auto' && site3 === 'dola');
          force30Wrap.style.display = isDola ? '' : 'none';
          if (!isDola && force30.checked) { force30.checked = false; syncSeconds(); }
        };
        row._dwbSyncForce30 = syncForce30;
        
        force15.addEventListener('change', function () {
          if (force15.checked) force30.checked = false;
          syncSeconds();
        });
        force30.addEventListener('change', function () {
          if (force30.checked) force15.checked = false;
          syncSeconds();
        });
        row._dwbSyncForce15 = syncForce15;

        
        
        
        
        var apiAbWrap = el('div', 'dwb-apiab');
        apiAbWrap.style.display = 'none';
        var applyApiAbilities = function () {
          apiAbWrap.innerHTML = '';
          apiAbWrap.style.display = 'none';
          row._dwbApiParams = {};
          row._dwbApiDur = null;
          if ((selSrc.value || 'auto') !== 'api') return;
          var info = null;
          try { info = window.ApiAccess.modelInfo(selModel.value); } catch (eAb) { info = null; }
          var abs = (info && info.abilities) || [];
          if (!abs.length) {
            
            row._dwbApiDur = null;
            if (typeof row._dwbSyncSeconds === 'function') row._dwbSyncSeconds();
            return;
          }
          var extra = [];
          abs.forEach(function (ab) {
            if (!ab || !ab.label) return;
            var lb = String(ab.label);
            if (ab.kind === 'upload') {
              var chip = el('span', 'dwb-ab-chip', lb + (ab.max ? '可传' + ab.max + '张' : '可上传'));
              chip.title = '这个模型支持上传「' + lb + '」' + (ab.max ? '（最多 ' + ab.max + ' 张）' : '');
              extra.push(chip);
              return;
            }
            if (ab.kind !== 'select' || !ab.options || !ab.options.length) return;
            
            if (/时长/.test(lb)) {
              row._dwbApiDur = ab.options.slice();
              try { selSec.title = '这个 API 模型支持的时长（4~' + ab.options[ab.options.length - 1] + '）'; } catch (eT) { }
              if (typeof row._dwbSyncSeconds === 'function') row._dwbSyncSeconds();
              return;
            }
            if (/比例|宽高比/.test(lb)) {
              var prevRatio = selRatio.value;
              selRatio.innerHTML = '';
              ab.options.forEach(function (rv) {
                var o6 = el('option', '', String(rv));
                o6.value = String(rv);
                selRatio.appendChild(o6);
              });
              for (var ri = 0; ri < selRatio.options.length; ri += 1) if (selRatio.options[ri].value === prevRatio) { selRatio.selectedIndex = ri; break; }
              return;
            }
            
            var itemAb = el('label', 'dwb-ab-item');
            var lbText = lb.replace(/^视频/, '');
            itemAb.appendChild(el('span', 'dwb-ab-lb', lbText));
            var selAb = el('select', 'dwb-ab-sel');
            selAb.title = lb;
            ab.options.forEach(function (ov) {
              var o7 = el('option', '', String(ov));
              o7.value = String(ov);
              selAb.appendChild(o7);
            });
            row._dwbApiParams[lb] = selAb.value;
            selAb.addEventListener('change', function () {
              row._dwbApiParams[lb] = selAb.value;
            });
            itemAb.appendChild(selAb);
            extra.push(itemAb);
          });
          if (!extra.length) return;
          apiAbWrap.style.display = 'flex';
          extra.forEach(function (x) { apiAbWrap.appendChild(x); });
        };
        row._dwbApplyApiAbilities = applyApiAbilities;
        
        selModel.addEventListener('change', function () {
          syncForce15();
          if (typeof row._dwbApplyApiAbilities === 'function') row._dwbApplyApiAbilities();
          syncSeconds();
        });
        syncForce15();
        syncForce30();
        syncSeconds();
        opt.appendChild(selSrc);
        opt.appendChild(selAcc);
        opt.appendChild(selModel); opt.appendChild(selRatio);
  
  var selGenPath = el('select', 'dwb-genpath');
  [['canvas', '新方法'], ['legacy', '旧方法']].forEach(function (gp) {
    var og = el('option', '', gp[1]);
    og.value = gp[0];
    if (gp[0] === (settings.genPath || 'canvas')) og.selected = true;
    selGenPath.appendChild(og);
  });
  selGenPath.title = '生成方式：新方法（云画布协议）/ 旧方法（聊天协议）';
  opt.appendChild(selGenPath);   
        if (kind !== 'video') opt.appendChild(selCount);
        
        if (kind === 'video') {
          opt.appendChild(selSec);
          opt.appendChild(force15Wrap);   
          opt.appendChild(force30Wrap);   
        }
        opt.appendChild(apiAbWrap);       

        var act = el('div', 'dwb-act');
        var go = el('button', 'dwb-go', '↑');
        go.type = 'button'; go.title = '提交这一条';
        var del = el('button', 'dwb-del', '删除');
        del.type = 'button';
        act.appendChild(go); act.appendChild(del);

        var lineWrap = el('div', 'dwb-c-line-wrap');
        
        lineWrap.appendChild(el('div', 'dwb-line-spacer'));
        lineWrap.appendChild(cLine);
        fillEmptyThumb(cLine, row, kind);
        
        var promptWrap = el('div', 'dwb-c-prompt-wrap');
        
        var zoomBtn = el('button', 'dwb-zoombtn', '⤢');
        zoomBtn.type = 'button';
        zoomBtn.title = '放大编辑提示词';
        zoomBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          openZoomEditor(row);
        });
        promptWrap.appendChild(zoomBtn);
        
        var toolRow = el('div', 'dwb-toolrow');
        promptWrap.appendChild(toolRow);
        
        
        cP.className = 'dwb-prompt dwb-prompt-src';
        promptWrap.appendChild(cP);
        var rich = el('div', 'dwb-prompt dwb-prompt-rich');
        rich.contentEditable = 'true';
        rich.spellcheck = false;
        rich.setAttribute('data-placeholder', kindWords.ph);
        promptWrap.appendChild(rich);
        row._dwbRich = rich;
        row._dwbHL = null;
        
        var syncHL = function () { };
        row._dwbSyncHL = syncHL;
        renderRich(row);
        setTimeout(function () { renderRich(row); }, 0);
        
        var audioBar = el('div', 'dwb-audiobar');
        
        
        var autoAtBtn = el('button', 'dwb-refbtn dwb-autoAtBtn', '@ 一键引用');
        autoAtBtn.type = 'button';
        autoAtBtn.title = '扫描这段提示词，把资产库里同名的素材自动 @ 进来';
        autoAtBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          var pj = null;
          try { pj = Projects.current(); } catch (e0) { pj = null; }
          if (!pj || !pj.assets) { setTip('还没有资产库', 'bad'); return; }
          var text = String(cP.value || '');
          if (!text.trim()) { setTip('这段提示词是空的，没什么可引用的', 'bad'); return; }
          var refs = [];
          try { refs = JSON.parse(row.dataset.refs || '[]'); } catch (e1) { refs = []; }
          var auds = [];
          try { auds = JSON.parse(row.dataset.audios || '[]'); } catch (e2) { auds = []; }
          var addedImg = 0, addedAud = 0, dupImg = 0, dupAud = 0;
          var tokens = [];
          
          
          
          
          var scan = function (key, isAudio) {
            var list = (pj.assets && pj.assets[key]) || [];
            list.forEach(function (a) {
              if (!a || !a.url) return;
              var nm = String(a.name || '').trim();
              if (nm.length < 2) return;
              if (text.indexOf(nm) < 0) return;   
              var tk = '';
              if (isAudio) {
                var ai = auds.indexOf(a.url);
                if (ai < 0) { auds.push(a.url); ai = auds.length - 1; }
                tk = '@音频' + (ai + 1);
                if (String(cP.value || '').indexOf(tk) >= 0 || tokens.indexOf(tk) >= 0) { dupAud += 1; return; }
                tokens.push(tk);
                addedAud += 1;
              } else {
                var ri = refs.indexOf(a.url);
                if (ri < 0) { refs.push(a.url); ri = refs.length - 1; }
                tk = '@图像' + (ri + 1);
                if (String(cP.value || '').indexOf(tk) >= 0 || tokens.indexOf(tk) >= 0) { dupImg += 1; return; }
                tokens.push(tk);
                addedImg += 1;
              }
            });
          };
          scan('person', false); scan('scene', false); scan('prop', false); scan('frame', false);
          scan('audio', true);
          if (!tokens.length) {
            if (dupImg || dupAud) setTip('这些素材已经 @ 过了（' + (dupImg ? (dupImg + ' 张图') : '') + (dupAud ? ((dupImg ? '、' : '') + dupAud + ' 段音频') : '') + '）');
            else setTip('没找到同名素材（资产库里的名字要在这段文字里出现过才行）', 'bad');
            return;
          }
          row.dataset.refs = JSON.stringify(refs);
          row.dataset.audios = JSON.stringify(auds);
          try { renderAudioStrip(row); } catch (e3) { }
          
          
          var ins = [];
          var scanForPos = function (key, isAudio) {
            var list = (pj.assets && pj.assets[key]) || [];
            list.forEach(function (a) {
              if (!a || !a.url) return;
              var nm = String(a.name || '').trim();
              if (nm.length < 2) return;
              var pos = text.indexOf(nm);
              if (pos < 0) return;
              var tk = '';
              if (isAudio) {
                var ai = auds.indexOf(a.url);
                tk = ai >= 0 ? ('@音频' + (ai + 1)) : '';
              } else {
                var ri = refs.indexOf(a.url);
                tk = ri >= 0 ? ('@图像' + (ri + 1)) : '';
              }
              if (!tk) return;
              if (ins.some(function (x) { return x.tk === tk; })) return;
              ins.push({ at: pos + nm.length, tk: tk });
            });
          };
          scanForPos('person', false); scanForPos('scene', false); scanForPos('prop', false);
          scanForPos('frame', false); scanForPos('audio', true);
          ins.sort(function (x, y) { return y.at - x.at; });   
          var fixed = text;
          ins.forEach(function (x) {
            fixed = fixed.slice(0, x.at) + ' ' + x.tk + fixed.slice(x.at);
          });
          cP.value = fixed;
          try {
            var rr = row.querySelector('.dwb-prompt-rich');
            if (rr) {
              rr.textContent = cP.value;
              renderRich(row);
            }
          } catch (e4) { }
          syncCount();
          if (row._dwbLineId) Projects.updateLine(row._dwbLineId, {
            prompt: String(cP.value || ''),
            refs: row.dataset.refs,
            audios: row.dataset.audios
          });
          setTip('已引用 ' + addedImg + ' 张图' + (addedAud ? ('、' + addedAud + ' 段音频') : '') + '（' + tokens.join(' ') + '）', 'good');
        });

        var audioBtn = el('button', 'dwb-refbtn dwb-audiobtn', '＋ 上传音频');
        audioBtn.type = 'button';
        audioBtn.title = '上传一段音频，提交时一起带给豆包/dola';
        audioBar.appendChild(audioBtn);
        audioBar.appendChild(autoAtBtn);   
        var audioStrip = el('div', 'dwb-audiostrip');
        audioBar.appendChild(audioStrip);
        toolRow.appendChild(audioBar);
        row._dwbAudioStrip = audioStrip;
        audioBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          pickAudio(row);
        });
        
        row._dwbLineId = lineRec ? lineRec.id : '';
        var charCount = el('span', 'dwb-charcount', '0 字');
        toolRow.appendChild(charCount);
        var syncCount = function () { charCount.textContent = String(String(cP.value || '').length) + ' 字'; };
        
        rich.addEventListener('input', function () {
          syncRichToSrc(row);
          syncCount();
          
          
          
          atMenuFromRich(row);
          ensureChips(row);
          if (row._dwbLineId) Projects.updateLine(row._dwbLineId, { prompt: String(cP.value || '') });
          
          if (row._dwbLi) {
            var t = String(cP.value || '').replace(/\s+/g, ' ').trim();
            var titleEl = row._dwbLi.querySelector('.dwb-li-title');
            if (titleEl) titleEl.textContent = t ? t.slice(0, 40) : '（空）';
          }
        });
        rich.addEventListener('paste', function (e) {
          
          e.preventDefault();
          var txt = '';
          try { txt = (e.clipboardData || window.clipboardData).getData('text/plain') || ''; } catch (e5) { }
          
          
          
          txt = String(txt).replace(/\r\n?/g, '\n').replace(/\n{2,}/g, '\n').replace(/^\n+/, '').replace(/\n+$/, '');
          if (txt) document.execCommand('insertText', false, txt);
        });
        rich.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            
            e.preventDefault();
            document.execCommand('insertLineBreak');
            syncRichToSrc(row);
            syncWorkbench();
            if (row._dwbLineId) Projects.updateLine(row._dwbLineId, { prompt: String(cP.value || '') });
          }
        });
        setTimeout(syncCount, 0);
        
        
        
        
        var rightCol = el('div', 'dwb-c-right');
        rightCol.appendChild(opt);
        rightCol.appendChild(act);
        
        var shotHead = el('div', 'dwb-shot-head');
        shotHead.appendChild(noWrap);
        var shotHint = el('span', 'dwb-shot-hint');
        shotHint.textContent = (kind === 'video') ? '视频镜头'
          : (kind === 'person') ? '人物资产'
          : (kind === 'scene') ? '场景资产'
          : (kind === 'prop') ? '道具资产' : '镜头';
        shotHead.appendChild(shotHint);
        row.appendChild(shotHead);

        var shotMain = el('div', 'dwb-shot-main');
        shotMain.appendChild(lineWrap);
        shotMain.appendChild(promptWrap);
        row.appendChild(shotMain);

        var shotFoot = el('div', 'dwb-shot-foot');
        shotFoot.appendChild(rightCol);
        row.appendChild(shotFoot);

        row._dwbWrap = lineWrap;

        
        var li = el('div', 'dwb-li');
        li.dataset.lineId = lineRec ? lineRec.id : '';
        li.dataset.kind = kind;
        var liCheck = document.createElement('input');
        liCheck.type = 'checkbox';
        liCheck.className = 'dwb-li-check';
        li.appendChild(liCheck);
        var liNo = el('span', 'dwb-li-no', String(row.querySelector('.dwb-c-no') ? row.querySelector('.dwb-c-no').textContent : ''));
        li.appendChild(liNo);
        var liThumbWrap = el('div', 'dwb-li-thumb');
        li.appendChild(liThumbWrap);
        var liMain = el('div', 'dwb-li-main');
        var liTitle = el('b', 'dwb-li-title', '（空）');
        var liSub = el('em', 'dwb-li-sub', '');
        liMain.appendChild(liTitle);
        liMain.appendChild(liSub);
        li.appendChild(liMain);
        var liState = el('span', 'dwb-li-state', '待提交');
        li.appendChild(liState);
        if (ui.slBody) ui.slBody.appendChild(li);
        row._dwbLi = li;
        li._dwbRow = row;

        
        li.addEventListener('click', function (e) {
          if (e.target === liCheck) return;
          selectShot(row);
          syncWorkbench();
        });
        liCheck.addEventListener('change', function () {
          li.classList.toggle('is-check', liCheck.checked);
          syncWorkbench();
        });
        
        
        var box0 = row.querySelector('.dwb-thumb');
        if (box0) fillEmptyThumb(box0, row, kind);
        container.appendChild(row);

        selModel.addEventListener('change', function () {
          if (row._dwbLineId) Projects.updateLine(row._dwbLineId, { modelId: selModel.value });
        });
        selRatio.addEventListener('change', function () {
          if (row._dwbLineId) Projects.updateLine(row._dwbLineId, { ratio: selRatio.value });
        });
        selSec.addEventListener('change', function () {
          if (row._dwbLineId) Projects.updateLine(row._dwbLineId, { seconds: parseInt(selSec.value, 10) || 10 });
        });
        del.addEventListener('click', function () {
          if (statusOf(row) === 'run' || state.batching) return;
          if (row._dwbLineId) Projects.removeLine(row._dwbLineId);
          if (row._dwbLi) row._dwbLi.remove();
          row.remove(); renumber(kind); updateCount();
        });
        go.addEventListener('click', function () { submitRow(row); });
        if (existing) {
          if (existing.node) row.dataset.node = existing.node;
          if (existing.refs) row.dataset.refs = existing.refs;
          if (existing.audios) { row.dataset.audios = existing.audios; renderAudioStrip(row); }
          var savedStatus = existing.status;
          
          
          
          var _wasRunning = (savedStatus === 'run') && !!runningLineIds[existing.id];
          if (existing.media) renderRowMedia(row, existing.media);
          
          
          
          if (!_wasRunning) savedStatus = '';
          row.dataset.state = savedStatus || (existing.media ? 'review' : 'idle');
          
          
          if (savedStatus === 'run') {
            row._dwbRunInfo = existing.runInfo || row._dwbRunInfo || null;
            try { renderRowMedia(row, { state: 'running' }); } catch (eRR) { }
          }
        }
        updateCount();
        setTimeout(function () { if (pop._dwbRefreshQueue) pop._dwbRefreshQueue(); }, 0);
        return row;
      };
      pop._dwbAddRow = addRow;
      pop._dwbRenderRow = renderRowMedia;

      
      var applyKindWords = function () {
        var w = KIND_WORDS[state.kind] || KIND_WORDS.video;
        if (ui.addBtn) ui.addBtn.textContent = w.add;
        if (ui.splitBtn) ui.splitBtn.textContent = w.split;
        
        try {
          var stx = ui.sheet ? ui.sheet.querySelector('.dwb-sheet-text') : null;
          if (stx) stx.placeholder = w.sheetPh;
          var shd = ui.sheet ? ui.sheet.querySelector('.dwb-sheet-head b') : null;
          if (shd) shd.textContent = w.split.replace(/^⌗\s*/, '');
        } catch (eSK) { }
        var rows = document.querySelectorAll('#dwbPop .dwb-tr');
        Array.prototype.slice.call(rows).forEach(function (r) {
          var kk = r.dataset.kind || 'video';
          var ww = KIND_WORDS[kk] || KIND_WORDS.video;
          var rich = r.querySelector('.dwb-prompt-rich');
          if (rich) rich.setAttribute('data-placeholder', ww.ph);
          var ta = r.querySelector('.dwb-prompt-src');
          if (ta) ta.placeholder = ww.ph;
        });
      };

      var switchTab = function (kind) {
        state.kind = kind;
        
        Object.keys(ui.tabEls || {}).forEach(function (k) {
          ui.tabEls[k].classList.toggle('active', k === kind);
        });
        
        Object.keys(ui.rowsBoxes || {}).forEach(function (k) {
          ui.rowsBoxes[k].style.display = (k === kind) ? '' : 'none';
        });
        if (!rowsOf(kind).querySelectorAll('.dwb-tr').length) addRow(kind);
        applyKindWords();
        syncWorkbench();
      };
      Object.keys(ui.tabEls || {}).forEach(function (k) {
        ui.tabEls[k].addEventListener('click', function () { switchTab(k); });
      });

      ui.addBtn.addEventListener('click', function () { addRow(state.kind); });

      var sheetText = ui.sheet.querySelector('.dwb-sheet-text');
      var sheetMethod = ui.sheet.querySelector('.dwb-sheet-method');
      var sheetDelim = ui.sheet.querySelector('.dwb-sheet-delim');
      var sheetCustom = ui.sheet.querySelector('.dwb-sheet-custom');
      var sheetTip = ui.sheet.querySelector('[data-dwb="sheet-tip"]');

      
      
      var sheetPreview = ui.sheet.querySelector('[data-dwb="sheet-preview"]');
      var sheetParts = [];
      var renderSheetPreview = function (parts) {
        sheetParts = (parts || []).map(function (t) { return String(t == null ? '' : t); });
        if (!sheetPreview) return;
        sheetPreview.innerHTML = '';
        if (!sheetParts.length) { sheetPreview.style.display = 'none'; return; }
        sheetPreview.style.display = '';
        sheetParts.forEach(function (txt, idx) {
          var item = el('div', 'dwb-sp-item');
          item.appendChild(el('span', 'dwb-sp-no', String(idx + 1)));
          var ta = el('textarea', 'dwb-sp-text');
          ta.rows = 2;
          ta.value = txt;
          ta.addEventListener('input', function () { sheetParts[idx] = ta.value; });
          item.appendChild(ta);
          var del = el('button', 'dwb-sp-del', '×');
          del.type = 'button';
          del.title = '这一段不要了';
          del.addEventListener('click', function (e) {
            e.stopPropagation();
            sheetParts.splice(idx, 1);
            renderSheetPreview(sheetParts);
            sheetTip.textContent = '剩下 ' + sheetParts.length + ' 段';
          });
          item.appendChild(del);
          sheetPreview.appendChild(item);
        });
      };

      var doPreview = function () {
        var text = (sheetText.value || '').trim();
        if (!text) { sheetTip.textContent = '请先粘贴提示词'; renderSheetPreview([]); return []; }
        var Sp = window.StoryboardSplitter;
        if (!Sp || typeof Sp.split !== 'function') { sheetTip.textContent = '拆分模块没加载'; renderSheetPreview([]); return []; }
        try {
          var parts = Sp.split(text, sheetMethod.value, sheetDelim.value, state.kind) || [];
          renderSheetPreview(parts);
          sheetTip.textContent = parts.length
            ? ('会拆成 ' + parts.length + ' 段 —— 下面可以直接改，不要的点 × 删掉')
            : '没拆出内容';
          return parts;
        } catch (err) {
          sheetTip.textContent = '拆分失败：' + String((err && err.message) || err);
          renderSheetPreview([]);
          return [];
        }
      };
      sheetText.addEventListener('input', doPreview);
      sheetMethod.addEventListener('change', function () {
        sheetCustom.style.display = sheetMethod.value === 'custom' ? '' : 'none';
        doPreview();
      });

      var openSheet = function () {
        
        try { if (typeof applyKindWords === 'function') applyKindWords(); } catch (eOS) { }
        ui.sheet.classList.add('open'); sheetText.focus(); doPreview();
      };
      var closeSheet = function () { ui.sheet.classList.remove('open'); };

      ui.splitBtn.addEventListener('click', openSheet);
      ui.sheet.querySelector('[data-dwb="sheet-close"]').addEventListener('click', closeSheet);
      ui.sheet.querySelector('[data-dwb="sheet-cancel"]').addEventListener('click', closeSheet);
      ui.sheet.querySelector('[data-dwb="sheet-ok"]').addEventListener('click', function () {
        
        var tas = sheetPreview ? sheetPreview.querySelectorAll('.dwb-sp-text') : [];
        var out = [];
        for (var qi = 0; qi < tas.length; qi += 1) {
          var v = String(tas[qi].value || '').trim();
          if (v) out.push(v);
        }
        if (!out.length) {
          var fallback = doPreview();
          if (!fallback.length) return;
          out = fallback.filter(function (x) { return String(x || '').trim(); });
        }
        if (!out.length) return;
        out.forEach(function (p) { addRow(state.kind, '', p); });
        closeSheet();
        sheetText.value = '';
        renderSheetPreview([]);
        setTip('已加 ' + out.length + ' 行，检查后点 ↑ 提交', 'good');
      });

      
      var openSettings = function () {
        var oldLayer = document.getElementById("dwbCfgLayer");
        if (oldLayer) oldLayer.parentNode.removeChild(oldLayer);
        var layer = el("div", "dwb-sheet open");
        layer.id = "dwbCfgLayer";
        var box = el("div", "dwb-cfg");
        layer.appendChild(box);

        
        var head = el("div", "dwb-cfg-head");
        var hLeft = el("div", "dwb-cfg-hl");
        hLeft.appendChild(el("span", "dwb-cfg-badge", "设置"));
        hLeft.appendChild(el("b", "", "批量提交"));
        hLeft.appendChild(el("em", "", "只影响批量提交和每行的 ↑，改一次一直有效"));
        head.appendChild(hLeft);
        var x = el("button", "dwb-x", "×");
        x.type = "button";
        head.appendChild(x);
        box.appendChild(head);

        
        var main = el("div", "dwb-cfg-main");
        var nav = el("nav", "dwb-cfg-nav");
        var pane = el("div", "dwb-cfg-pane");
        main.appendChild(nav);
        main.appendChild(pane);
        box.appendChild(main);

        var SECTIONS = [
          { id: "src", title: "渠道顺序", sub: "先试谁、后试谁" },
          { id: "mode", title: "提交方式", sub: "队列 / 并发" },
          { id: "def", title: "默认参数", sub: "比例与时长" },
          { id: "api", title: "API 渠道", sub: "模型与素材用途" }
        ];
        var current = "src";
        var paneRefs = {};

        var renderNav = function () {
          nav.innerHTML = "";
          SECTIONS.forEach(function (sec, idx) {
            var item = el("button", "dwb-cfg-navitem" + (sec.id === current ? " is-on" : ""));
            item.type = "button";
            var num = el("i", "", String(idx + 1));
            item.appendChild(num);
            var txt = el("span", "");
            txt.appendChild(el("b", "", sec.title));
            txt.appendChild(el("em", "", sec.sub));
            item.appendChild(txt);
            item.addEventListener("click", function (e) {
              e.stopPropagation();
              current = sec.id;
              renderNav();
              renderPane();
            });
            nav.appendChild(item);
          });
        };

        var renderPane = function () {
          pane.innerHTML = "";
          var make = paneRefs[current];
          if (make) make();
        };

        
        paneRefs.src = function () {
          pane.appendChild(el("div", "dwb-pane-title", "先从哪里出片"));
          pane.appendChild(el("div", "dwb-pane-desc", "按上面的顺序挨个试：第一个不行，才自动换下一个。不懂就别动，默认这样就行。"));

          var orderBox = el("div", "dwb-cfg-order");
          var previewEl = el("div", "dwb-cfg-preview", "");
          var LABELS = { doubao: "豆包", dola: "dola", api: "API" };
          var DESC = { doubao: "平时就用这个", dola: "豆包不行时再用", api: "你自己配了 API 才用" };

          var render = function () {
            orderBox.innerHTML = "";
            settings.order.forEach(function (k, idx) {
              var col = el("div", "dwb-cfg-chipcol");
              var chip = el("div", "dwb-cfg-chip" + (idx === 0 ? " is-first" : ""));
              chip.appendChild(el("i", "", String(idx + 1)));
              chip.appendChild(el("em", "", LABELS[k] || k));
              var up = el("button", "dwb-cfg-mini", "往上挪");
              up.type = "button"; up.title = "让它更早被用到";
              up.addEventListener("click", function (e) {
                e.stopPropagation();
                if (idx === 0) return;
                var t = settings.order[idx - 1]; settings.order[idx - 1] = k; settings.order[idx] = t;
                saveSettings(); render();
              });
              var del = el("button", "dwb-cfg-mini", "不用它");
              del.type = "button"; del.title = "这个渠道这次不用";
              del.addEventListener("click", function (e) {
                e.stopPropagation();
                settings.order.splice(idx, 1);
                saveSettings(); render();
              });
              chip.appendChild(up); chip.appendChild(del);
              col.appendChild(chip);
              col.appendChild(el("span", "dwb-cfg-chiplabel", DESC[k] || ""));
              orderBox.appendChild(col);
            });
            ["doubao", "dola", "api"].forEach(function (k) {
              if (settings.order.indexOf(k) >= 0) return;
              var add = el("button", "dwb-cfg-add", "＋ 也加上" + (LABELS[k] || k));
              add.type = "button";
              add.addEventListener("click", function (e) { e.stopPropagation(); settings.order.push(k); saveSettings(); render(); });
              orderBox.appendChild(add);
            });
            if (!settings.order.length) {
              previewEl.textContent = "⚠ 一个都没选，点提交会失败 —— 至少留一个";
            } else {
              
              var nm = settings.order.map(function (k) { return (LABELS[k] || k); });
              if (nm.length === 1) {
                previewEl.textContent = "只用" + nm[0] + "，它不行就没有别的可用了。";
              } else if (nm.length === 2) {
                previewEl.textContent = "优先使用" + nm[0] + "轮序，账号没额度了就会切换到" + nm[1] + "跑生成任务。";
              } else {
                previewEl.textContent = "优先使用" + nm[0] + "轮序，账号没额度了就会切换到" + nm[1] + "跑生成任务，然后才到" + nm.slice(2).join("、") + "。";
              }
            }
          };
          render();
          pane.appendChild(orderBox);
          pane.appendChild(previewEl);
        };

        
        var modeEls = {};
        paneRefs.mode = function () {
          pane.appendChild(el("div", "dwb-pane-title", "一次跑几个？"));
          pane.appendChild(el("div", "dwb-pane-desc", "号少就选「一个一个来」，最稳。号多、想快点出，就选「一起跑」。不懂就保持默认。"));

          var modes = el("div", "dwb-mode-grid");
          var mk = function (val, title, sub, icon) {
            var btn = el("button", "dwb-mode-card" + (settings.mode === val ? " is-on" : ""));
            btn.type = "button";
            btn.appendChild(el("i", "", icon));
            btn.appendChild(el("b", "", title));
            btn.appendChild(el("span", "", sub));
            btn.addEventListener("click", function (e) {
              e.stopPropagation();
              settings.mode = val;
              saveSettings();
              Array.prototype.forEach.call(modes.children, function (c) { c.classList.remove("is-on"); });
              btn.classList.add("is-on");
              syncConc();
            });
            return btn;
          };
          var q = mk("queue", "一个一个来", "上一个跑完，再发下一个", "⇉");
          var c = mk("concurrent", "一起跑", "几个号同时开工", "⇶");
          modes.appendChild(q); modes.appendChild(c);
          pane.appendChild(modes);

          var concRow = el("div", "dwb-conc");
          concRow.appendChild(el("span", "", "同时最多跑几个："));
          
          var concSel = document.createElement("input");
          concSel.type = "number";
          concSel.min = "1";
          concSel.max = "20";
          concSel.step = "1";
          concSel.value = String(Number(settings.concurrency) || 2);
          concSel.title = "填几个都行（1~20）";
          concRow.appendChild(concSel);
          concRow.appendChild(el("span", "", "个"));
          var applyConc = function () {
            var v = parseInt(concSel.value, 10);
            if (!v || v < 1) v = 1;
            if (v > 20) v = 20;
            settings.concurrency = v;
            saveSettings();
          };
          concSel.addEventListener("change", applyConc);
          concSel.addEventListener("blur", function () { concSel.value = String(settings.concurrency); });
          pane.appendChild(concRow);
          pane.appendChild(el("div", "dwb-pane-note", "这个数只在「一起跑」时有用。号不够会自动排队，同一个号不会同时干两个活。"));
          modeEls.concRow = concRow;
          var syncConc = function () { concRow.style.display = settings.mode === "concurrent" ? "" : "none"; };
          syncConc();
        };

        
        paneRefs.def = function () {
          pane.appendChild(el("div", "dwb-pane-title", "新加的分镜默认用什么"));
          pane.appendChild(el("div", "dwb-pane-desc", "批量提交时用这里的参数；只用「只提交这一条」或行尾的 ↑ 时，用那一行自己下拉里选的。"));

          var grid = el("div", "dwb-pane-grid");

          
          
          
          if (!settings.defaults) settings.defaults = {};
          var DEF_DEFS = [
            { key: "doubaoImage", label: "豆包 · 生图模型", kind: "image", site: "doubao" },
            { key: "doubaoVideo", label: "豆包 · 视频模型", kind: "video", site: "doubao" },
            { key: "dolaImage", label: "dola · 生图模型", kind: "image", site: "dola" },
            { key: "dolaVideo", label: "dola · 视频模型", kind: "video", site: "dola" },
            { key: "apiImage", label: "API · 生图模型", kind: "image", site: "api" },
            { key: "apiVideo", label: "API · 视频模型", kind: "video", site: "api" }
          ];
          var apiModelsFor = function (kind) {
            var arr = [];
            try {
              if (window.ApiAccess && typeof window.ApiAccess.modelOptions === "function") {
                arr = window.ApiAccess.modelOptions(kind === "video" ? "video" : "image") || [];
              }
            } catch (eAM) { arr = []; }
            return arr.map(function (o) { return { id: o[0], label: o[1] || o[0] }; });
          };
          var modelBox = el("div", "dwb-defgrid");
          DEF_DEFS.forEach(function (dd) {
            var list = (dd.site === "api")
              ? apiModelsFor(dd.kind)
              : (MODELS[dd.kind] || []).filter(function (mm) { return mm.site === dd.site; });
            var wrap = el("div", "dwb-pane-field");
            wrap.appendChild(el("label", "", dd.label));
            if (!list.length) {
              wrap.appendChild(el("div", "dwb-defempty", "没配这个渠道的模型"));
              modelBox.appendChild(wrap);
              return;
            }
            var sel = document.createElement("select");
            sel.className = "dwb-defmodel";
            sel.dataset.key = dd.key;
            list.forEach(function (mm) {
              var o = document.createElement("option");
              o.value = mm.id;
              o.textContent = String(mm.label || mm.id);
              sel.appendChild(o);
            });
            
            var saved = String(settings.defaults[dd.key] || "");
            var hit = false;
            for (var q2 = 0; q2 < sel.options.length; q2 += 1) if (sel.options[q2].value === saved) { sel.selectedIndex = q2; hit = true; break; }
            if (!hit) sel.selectedIndex = 0;
            settings.defaults[dd.key] = sel.value;
            sel.addEventListener("change", function () {
              settings.defaults[dd.key] = sel.value || "";
              saveSettings();
            });
            wrap.appendChild(sel);
            modelBox.appendChild(wrap);
          });
          saveSettings();
          grid.appendChild(modelBox);

          
          
          var mkRatioField = function (labelText, cur, onPick) {
            var w = el("div", "dwb-pane-field");
            w.appendChild(el("label", "", labelText));
            var sel = document.createElement("select");
            ["16:9","9:16","1:1","4:3","3:4","21:9"].forEach(function (r) {
              var o = document.createElement("option"); o.textContent = r; o.value = r;
              if (r === cur) o.selected = true;
              sel.appendChild(o);
            });
            sel.addEventListener("change", function () { onPick(sel.value); });
            w.appendChild(sel);
            return w;
          };

          if (!settings.imageRatio) settings.imageRatio = settings.ratio || "16:9";

          grid.appendChild(mkRatioField("视频 · 默认比例", settings.ratio, function (v) {
            settings.ratio = v; saveSettings();
          }));

          var secWrap = el("div", "dwb-pane-field");
          secWrap.appendChild(el("label", "", "视频 · 默认时长"));
          var secSel = document.createElement("select");
          
          (function () {
            for (var v = 4; v <= 30; v += 1) {
              var o = document.createElement("option");
              o.textContent = v + " 秒";
              o.value = String(v);
              if (v === Number(settings.seconds)) o.selected = true;
              secSel.appendChild(o);
            }
          })();
          secSel.addEventListener("change", function () { settings.seconds = parseInt(secSel.value, 10) || 10; saveSettings(); });
          secWrap.appendChild(secSel);
          grid.appendChild(secWrap);

          grid.appendChild(mkRatioField("图片 · 默认比例", settings.imageRatio, function (v) {
            settings.imageRatio = v; saveSettings();
          }));
  
  {
    var gpWrap = el('div', 'dwb-field');
    var gpLabel = el('div', 'dwb-field-label', '默认生成方式');
    var gpSel = el('select', 'dwb-genpath-default');
    [['canvas', '新方法'], ['legacy', '旧方法']].forEach(function (gp) {
      var o = el('option', '', gp[1]);
      o.value = gp[0];
      if (gp[0] === (settings.genPath || 'canvas')) o.selected = true;
      gpSel.appendChild(o);
    });
    gpSel.addEventListener('change', function () { settings.genPath = gpSel.value; saveSettings(); setTip('默认生成方式已设为：' + gpSel.options[gpSel.selectedIndex].textContent, 'good'); });
    gpWrap.appendChild(gpLabel);
    gpWrap.appendChild(gpSel);
    grid.appendChild(gpWrap);
  }

          
          var cntWrap = el("div", "dwb-pane-field");
          cntWrap.appendChild(el("label", "", "图片 · 默认张数"));
          var cntSel = document.createElement("select");
          [1, 2, 4].forEach(function (v) {
            var o = document.createElement("option");
            o.textContent = v + " 张";
            o.value = String(v);
            if (v === (Number(settings.imageCount) || 1)) o.selected = true;
            cntSel.appendChild(o);
          });
          cntSel.addEventListener("change", function () {
            settings.imageCount = parseInt(cntSel.value, 10) || 1;
            saveSettings();
          });
          cntWrap.appendChild(cntSel);
          grid.appendChild(cntWrap);
          pane.appendChild(grid);

          var note = el("div", "dwb-pane-note");
          note.innerHTML = "豆包免费额度只到 <b>10 秒</b>；11~15 秒要账号有<b>标准套餐</b>；Seedance 2.5 可以到 <b>30 秒</b>。";
          pane.appendChild(note);
        };

        
        paneRefs.api = function () {
          pane.appendChild(el("div", "dwb-pane-title", "用不用 API 出片"));
          pane.appendChild(el("div", "dwb-pane-desc", "没配 API 就留空，完全不影响用豆包/dola。配了的话，填「设置 → API 接入」里那个模型的名字（一般长这样：api:xxxxx）。"));

          var wrap = el("div", "dwb-pane-field");
          wrap.appendChild(el("label", "", "模型 id"));
          var apiInput = document.createElement("input");
          apiInput.type = "text";
          apiInput.className = "dwb-cfg-input";
          apiInput.placeholder = "api:你的模型id";
          apiInput.value = settings.apiModel || "";
          apiInput.addEventListener("input", function () {
            settings.apiModel = String(apiInput.value || "").trim();
            saveSettings();
          });
          wrap.appendChild(apiInput);
          pane.appendChild(wrap);

          pane.appendChild(el("div", "dwb-pane-title", "素材会怎么发（自动判断，不用你管）"));
          var list = el("div", "dwb-usage");
          [["视频", "reference_video", "参考视频"], ["图片", "reference_image", "参考图片"], ["音频", "reference_audio", "参考音频"]].forEach(function (row) {
            var line = el("div", "dwb-usage-row");
            line.appendChild(el("i", "", row[0]));
            line.appendChild(el("code", "", row[1]));
            line.appendChild(el("em", "", row[2]));
            list.appendChild(line);
          });
          pane.appendChild(list);
          pane.appendChild(el("div", "dwb-pane-note", "提交时按文件后缀自动判断类型，不需要手选。"));
        };

        
        var foot = el("div", "dwb-cfg-foot");
        var resetBtn = el("button", "dwb-ghost", "恢复默认");
        resetBtn.type = "button";
        var ok = el("button", "dwb-primary", "完成");
        ok.type = "button";
        foot.appendChild(resetBtn);
        foot.appendChild(ok);
        box.appendChild(foot);

        var closeCfg = function () { if (layer.parentNode) layer.parentNode.removeChild(layer); };
        x.addEventListener("click", closeCfg);
        layer.addEventListener("click", closeCfg);
        box.addEventListener("click", function (e) { e.stopPropagation(); });
        ok.addEventListener("click", function () {
          closeCfg();
          var orderText = settings.order.map(function (k) { return ({ doubao: "豆包", dola: "dola", api: "API" })[k]; }).join(" → ") || "（没选渠道）";
          var modeText = settings.mode === "concurrent" ? ("并发 " + settings.concurrency + " 个") : "队列";
          setTip("已保存：" + orderText + "｜" + modeText + "｜" + settings.ratio + "｜" + settings.seconds + " 秒", "good");
        });
        resetBtn.addEventListener("click", function (e) {
          e.stopPropagation();
          settings = { order: ["doubao", "dola", "api"], ratio: "16:9", imageRatio: "16:9", imageCount: 1, seconds: 10, apiModel: "", mode: "queue", concurrency: 2, defaultModel: "", defaults: {} };
          saveSettings();
          renderNav();
          renderPane();
          setTip("已恢复默认", "good");
        });

        renderNav();
        renderPane();
        pop.appendChild(layer);
      };
      if (ui.cfgBtn) ui.cfgBtn.addEventListener('click', function (e) { e.stopPropagation(); openSettings(); });
      pop._dwbSettings = function () { return settings; };

      ui.allBtn.addEventListener('click', function () {
        runBatch(batchRows(), state.kind);
      });

      ui.x.addEventListener('click', function () {
  try { if (window.__dwbThemeBefore !== null && window.__dwbThemeBefore !== undefined) document.documentElement.setAttribute('data-theme', window.__dwbThemeBefore); } catch (e) { }
        mask.classList.remove('open');
        pop.classList.remove('open');
      });

      
      
      
      
      
      
      var syncToolbar = function (show) {
        var tb = document.getElementById('dwbToolbar');
        if (tb) tb.style.display = show ? '' : 'none';
        
        var tabsEl = document.querySelector('#dwbPop .dwb-tabs');
        if (tabsEl) tabsEl.style.display = show ? '' : 'none';
      };

      var showPage = function (which) {
        var isProjects = which === 'projects';
        if (ui.projectsPage) ui.projectsPage.style.display = isProjects ? '' : 'none';
        if (ui.projectView) ui.projectView.style.display = isProjects ? 'none' : '';
        syncToolbar(!isProjects);
      };

      
      var renderProjects = function () {
        var page = ui.projectsPage;
        if (!page) return;
        page.innerHTML = '';

        
        var notice = el('div', 'dwb-notice');
        var nIcon = el('span', 'dwb-notice-icon', '⚠');
        notice.appendChild(nIcon);
        var nBody = el('div', 'dwb-notice-body');
        nBody.appendChild(el('b', '', '当前功能正在灰度测试中，基本功能已正常，其他功能后续会陆续上架'));
        var nSub = el('div', 'dwb-notice-sub');
        nSub.appendChild(el('span', '', '教程看软件公告的飞书链接；有好的建议以及问题可加群：'));
        var nQq = el('button', 'dwb-notice-qq', 'QQ 群 1126489542');
        nQq.type = 'button';
        nQq.title = '点击复制群号';
        nQq.addEventListener('click', function (e) {
          e.stopPropagation();
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              navigator.clipboard.writeText('1126489542');
            } else {
              var ta = document.createElement('textarea');
              ta.value = '1126489542';
              document.body.appendChild(ta);
              ta.select();
              document.execCommand('copy');
              document.body.removeChild(ta);
            }
            setTip('群号已复制：1126489542', 'good');
          } catch (err) {
            setTip('群号：1126489542', 'good');
          }
        });
        nSub.appendChild(nQq);
        nBody.appendChild(nSub);
        notice.appendChild(nBody);
        page.appendChild(notice);

        var head = el('div', 'dwb-pj-head');
        var t = el('div', 'dwb-pj-title');
        t.appendChild(el('b', '', '项目'));
        t.appendChild(el('span', '', Projects.list.length + ' 个 · 点卡片进入'));
        head.appendChild(t);
        var newBtn = el('button', 'dwb-pj-new', '＋ 新建项目');
        newBtn.type = 'button';
        newBtn.addEventListener('click', function (e) {
          e.stopPropagation();
          askName('新建项目', '新项目 ' + (Projects.list.length + 1), function (nm) {
            var p = Projects.create(nm);
            renderProjects();
            openProject(p.id, 'board');
          });
        });
        head.appendChild(newBtn);
        page.appendChild(head);

        var grid = el('div', 'dwb-pj-grid');
        Projects.list.forEach(function (p, index) {
          var card = el('div', 'dwb-pj-card');
          card.tabIndex = 0; card.setAttribute('role', 'button'); card.setAttribute('aria-label', '打开项目 ' + p.name);
          card.addEventListener('keydown', function (e) { if (e.target === card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); card.click(); } });
          var cover = el('div', 'dwb-pj-cover');
          cover.appendChild(el('span', 'dwb-pj-index', String(index + 1).padStart(2, '0')));
          
          var any = (p.assets.person[0] || p.assets.scene[0] || p.assets.prop[0]);
          var hasCover = !!(any && any.url);
          if (hasCover) {
            var im = document.createElement('img');
            im.src = any.url;
            cover.appendChild(im);
            card.classList.add('has-cover');
          } else {
            
            var bigNo = el('b', 'dwb-pj-bigno', String(index + 1).padStart(2, '0'));
            cover.appendChild(bigNo);
          }
          
          var over = el('div', 'dwb-pj-over');
          over.appendChild(el('b', '', p.name));
          var nLines = (p.lines || []).length;
          var nAssets = p.assets.person.length + p.assets.scene.length + p.assets.prop.length;
          over.appendChild(el('span', '', nLines + ' 条台词 · ' + nAssets + ' 张资产'));
          cover.appendChild(over);
          card.appendChild(cover);

          var delBtn = el('button', 'dwb-pj-del', '删除');
          delBtn.type = 'button';
          delBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            if (!confirm('删除项目「' + p.name + '」？里面的台词和资产都会没。')) return;
            Projects.remove(p.id);
            renderProjects();
            renderAssets();
          });
          delBtn.setAttribute('aria-label', '删除项目 ' + p.name);
          card.appendChild(delBtn);

          card.addEventListener('click', function () {
            Projects.activeId = p.id;
            Projects.save();
            openProject(p.id, 'board');
          });
          grid.appendChild(card);
        });
        page.appendChild(grid);

        
        var cur = Projects.current();
        if (cur) {
          var sec = el('div', 'dwb-pj-assets');
          var galleryHead = el('div', 'dwb-gallery-head');
          galleryHead.appendChild(el('div', 'dwb-gallery-title', '资产'));
          var projectSelect = el('select', 'dwb-gallery-select');
          projectSelect.setAttribute('aria-label', '选择画廊项目');
          Projects.list.forEach(function (project) {
            var option = el('option', '', project.name); option.value = project.id; option.selected = project.id === cur.id;
            projectSelect.appendChild(option);
          });
          projectSelect.addEventListener('change', function () { Projects.activeId = projectSelect.value; Projects.save(); renderProjects(); renderAssets(); });
          galleryHead.appendChild(projectSelect); sec.appendChild(galleryHead);
          var holder = el('div', 'dwb-pj-ahold');
          sec.appendChild(holder);
          page.appendChild(sec);
          renderAssets(holder);          
        }
      };

      
      var askName = function (title, defaultValue, onOk) {
        var old = document.getElementById('dwbAsk');
        if (old) old.parentNode.removeChild(old);
        var layer = el('div', 'dwb-sheet open');
        layer.id = 'dwbAsk';
        var box = el('div', 'dwb-ask-box');
        var head = el('div', 'dwb-sheet-head');
        head.appendChild(el('b', '', title));
        box.appendChild(head);
        var input = document.createElement('input');
        input.type = 'text';
        input.className = 'dwb-cfg-input';
        input.value = defaultValue || '';
        input.placeholder = '给项目起个名字';
        box.appendChild(input);
        var act = el('div', 'dwb-sheet-act');
        var cancel = el('button', 'settings-action', '取消');
        cancel.type = 'button';
        var ok = el('button', 'settings-action primary', '确定');
        ok.type = 'button';
        act.appendChild(cancel); act.appendChild(ok);
        box.appendChild(act);
        var close = function () { if (layer.parentNode) layer.parentNode.removeChild(layer); };
        var submit = function () {
          var v = String(input.value || '').trim();
          if (!v) { input.focus(); return; }
          close();
          onOk(v);
        };
        ok.addEventListener('click', function (e) { e.stopPropagation(); submit(); });
        cancel.addEventListener('click', function (e) { e.stopPropagation(); close(); });
        layer.addEventListener('click', function (e) { if (e.target === layer) close(); });
        box.addEventListener('click', function (e) { e.stopPropagation(); });
        input.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); submit(); }
          if (e.key === 'Escape') { e.preventDefault(); close(); }
        });
        layer.appendChild(box);
        pop.appendChild(layer);
        setTimeout(function () { input.focus(); input.select(); }, 30);
      };

      
      var selectShot = function (row) {
        
        
        
        
        Object.keys(ui.rowsBoxes || {}).forEach(function (k) {
          var box = ui.rowsBoxes[k];
          if (!box) return;
          Array.prototype.slice.call(box.querySelectorAll('.dwb-tr')).forEach(function (r) {
            if (r.style.display === 'none') r.style.display = '';
          });
        });
        if (ui.slBody) {
          Array.prototype.slice.call(ui.slBody.querySelectorAll('.dwb-li')).forEach(function (li) {
            li.classList.toggle('is-active', li._dwbRow === row);
          });
        }
        
        var _sameRow = (pop._dwbActiveRow === row);
        pop._dwbActiveRow = row;
        if (!_sameRow && row && typeof row.scrollIntoView === 'function') {
          try { row.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) { }
        }
      };
      pop._dwbSelectShot = selectShot;

      
      var renderLines = function () {
        ui.slBody.innerHTML = '';
        pop._dwbActiveRow = null;
        
        Object.keys(ui.rowsBoxes || {}).forEach(function (k) {
          ui.rowsBoxes[k].innerHTML = '';
        });
        var lines = Projects.linesOf();
        if (!lines.length) {
          
          addRow(state.kind);
          return;
        }
        lines.forEach(function (ln) {
          
          addRow(ln.kind || 'video', '', ln.prompt || '', ln);
          
          var box = rowsOf(ln.kind || 'video');
          var rows = box.querySelectorAll('.dwb-tr');
          var row = rows[rows.length - 1];
          if (!row) return;
          var ac = row.querySelector('.dwb-account');
          var m = row.querySelector('.dwb-model');
          var r = row.querySelector('.dwb-ratio');
          var sc = row.querySelector('.dwb-sec');
          
          var sc0 = row.querySelector('.dwb-src');
          if (sc0) {
            sc0.value = ln.src || 'auto';
            if (sc0.value !== (ln.src || 'auto')) sc0.value = 'auto';
            
            try { sc0.dispatchEvent(new Event('change', { bubbles: true })); } catch (eSC) { }
          }
          var ac = row.querySelector('.dwb-account');
          if (ac) {
            ac.value = ln.accountId || '';
            if (ac.value !== (ln.accountId || '')) ac.value = '';
            if (typeof row._dwbRebuildModels === 'function') row._dwbRebuildModels(ln.modelId || '');
          }
          if (m && ln.modelId) {
            for (var i = 0; i < m.options.length; i += 1) if (m.options[i].value === ln.modelId) { m.selectedIndex = i; break; }
          }
          if (r && ln.ratio) {
            for (var j = 0; j < r.options.length; j += 1) if (r.options[j].value === ln.ratio) { r.selectedIndex = j; break; }
          }
          if (sc && ln.seconds) {
            for (var q = 0; q < sc.options.length; q += 1) if (parseInt(sc.options[q].value, 10) === Number(ln.seconds)) { sc.selectedIndex = q; break; }
          }
        });
        updateCount();
      };

      
      var refreshAccountSelects = function () {
        var rows = document.querySelectorAll('#dwbPop .dwb-tr');
        Array.prototype.slice.call(rows).forEach(function (r) {
          var sel = r.querySelector('.dwb-account');
          if (!sel) return;
          var cur = sel.value;
          fillAccountSelect(sel, cur);
          if (typeof r._dwbRebuildModels === 'function') r._dwbRebuildModels('');
        });
      };

      
      var openProject = function (id, tab) {
        
        try { if (Projects.saveNow) Projects.saveNow(); } catch (eOP) { }
        if (id) Projects.activeId = id;
        Projects.save();
        var p = Projects.current();
        if (ui.pvName) ui.pvName.textContent = p ? p.name : '未命名项目';
        showPage('project');
        switchPvTab('board');
        if (ui.assetsPage) {
          ui.assetsPage.classList.add('is-collapsed');
          if (ui.libBtn) ui.libBtn.classList.remove('is-on');
        }
        renderLines();      
        renderAssets();
        
        loadAccounts(function () { refreshAccountSelects(); });
      };

      
      
      var switchPvTab = function () {
        pop._dwbPvTab = 'board';
        if (typeof syncToolbar === 'function') syncToolbar(true);
        var bodyEl = pop.querySelector('.dwb-body');
        if (bodyEl) bodyEl.style.display = '';
        renderAssets();
      };
      if (ui.tabBoard) ui.tabBoard.addEventListener('click', function () { switchPvTab('board'); });
      if (ui.tabAssets) ui.tabAssets.addEventListener('click', function () { switchPvTab('assets'); });
      
      var toggleLib = function () {
        if (!ui.assetsPage) return;
        var hidden = ui.assetsPage.classList.toggle('is-collapsed');
        if (ui.libBtn) ui.libBtn.classList.toggle('is-on', !hidden);
      };
      if (ui.libBtn) {
        
        ui.libBtn.addEventListener('click', function (e) { e.stopPropagation(); toggleLib(); });
      }

      if (ui.backBtn) ui.backBtn.addEventListener('click', function () {
        renderProjects();
        showPage('projects');
      });

      
      var ASSET_TYPES = [
        { key: 'person', title: '人物资产库', hint: '角色形象：主角、配角、群演' },
        { key: 'scene', title: '场景资产库', hint: '地点 / 环境：庭院、屋顶、街道' },
        { key: 'prop', title: '道具资产库', hint: '物件：剑、灯笼、茶杯' },
        
        { key: 'frame', title: '首尾帧资产库', hint: '从成片里截出来的首帧 / 尾帧' },
        { key: 'audio', title: '音频资产库', hint: '配音、音效、背景乐' }
      ];

      
      
      
      
      var buildAudioPlayer = function (url) {
        var wrap = el('div', 'dwb-as-aplayer');
        var au = document.createElement('audio');
        au.preload = 'metadata';
        au.src = url;
        var play = el('button', 'dwb-as-aplay', '▶');
        play.type = 'button';
        play.title = '播放 / 暂停';
        var time = el('span', 'dwb-as-atime', '0:00');
        var bar = el('div', 'dwb-as-abar');
        var fill = el('i', '');
        bar.appendChild(fill);
        var fmt = function (sec) {
          sec = Math.max(0, Math.floor(sec || 0));
          var mm2 = Math.floor(sec / 60), ss2 = sec % 60;
          return mm2 + ':' + (ss2 < 10 ? '0' : '') + ss2;
        };
        play.addEventListener('click', function (e) {
          e.stopPropagation();
          if (au.paused) { var pr2 = au.play(); if (pr2 && pr2.catch) pr2.catch(function () { setTip('这个音频播不了', 'bad'); }); }
          else au.pause();
        });
        au.addEventListener('play', function () { play.textContent = '❚❚'; });
        au.addEventListener('pause', function () { play.textContent = '▶'; });
        au.addEventListener('loadedmetadata', function () { time.textContent = fmt(au.currentTime) + ' / ' + fmt(au.duration); });
        au.addEventListener('timeupdate', function () {
          var p2 = au.duration ? (au.currentTime / au.duration) : 0;
          fill.style.width = Math.round(p2 * 100) + '%';
          time.textContent = fmt(au.currentTime) + ' / ' + fmt(au.duration);
        });
        bar.addEventListener('click', function (e) {
          e.stopPropagation();
          if (!au.duration) return;
          var r = bar.getBoundingClientRect();
          if (!r.width) return;
          var ratio = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
          try { au.currentTime = ratio * au.duration; } catch (e2) { }
        });
        wrap.appendChild(play);
        wrap.appendChild(time);
        wrap.appendChild(bar);
        wrap.appendChild(au);
        return wrap;
      };

      var renderAssets = function (into) {
        var page = into || ui.assetsPage;
        if (!page) return;
        var p = Projects.current();
        page.innerHTML = '';
        if (!p) return;

        
        if (!into && ui.projectsPage) {
          var holder = ui.projectsPage.querySelector('.dwb-pj-ahold');
          if (holder) renderAssets(holder);
        }
        ASSET_TYPES.forEach(function (tp) {
          var sec = el('section', 'dwb-as-sec');
          var head = el('div', 'dwb-as-head');
          head.appendChild(icon(tp.key));
          var txt = el('div', '');
          txt.appendChild(el('b', '', tp.title));
          txt.appendChild(el('span', '', tp.hint));
          head.appendChild(txt);
          var count = (p.assets[tp.key] || []).length;
          head.appendChild(el('em', '', String(count) + (tp.key === 'audio' ? ' 段' : ' 张')));
          var upBtn = el('button', 'dwb-as-add', '＋ 上传');
          upBtn.type = 'button';
          upBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            uploadToLibrary(tp.key);
          });
          head.appendChild(upBtn);
          sec.appendChild(head);

          var list = el('div', 'dwb-as-grid');
          var items = p.assets[tp.key] || [];
          if (!items.length) {
            var empty = el('div', 'dwb-as-empty');
            empty.textContent = '上传素材，或生成后自动归档';
            list.appendChild(empty);
          } else {
            items.forEach(function (a) {
              var cell = el('div', 'dwb-as-cell' + (tp.key === 'audio' ? ' is-audio' : ''));
              if (tp.key !== 'audio') { cell.tabIndex = 0; cell.setAttribute('role', 'button'); cell.setAttribute('aria-label', '预览 ' + (a.name || tp.title)); }
              cell.addEventListener('keydown', function (e) { if (e.target === cell && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); cell.click(); } });
              if (tp.key === 'audio') {
                cell.appendChild(buildAudioPlayer(a.url));
              } else {
                var im = document.createElement('img');
                im.src = a.url;
                im.alt = a.name || tp.title;
                cell.appendChild(im);
              }
              var bar = el('div', 'dwb-as-bar');
              var nameLabel = el('span', 'dwb-as-name', a.name || tp.title.replace('资产库', ''));
              nameLabel.title = '双击重命名';
              var edit = el('button', 'dwb-as-edit', '✎');
              edit.type = 'button'; edit.title = '重命名'; edit.setAttribute('aria-label', '重命名 ' + (a.name || tp.title));
              var beginRename = function (e) {
                e.stopPropagation();
                if (bar.querySelector('input')) return;
                var input = el('input', 'dwb-as-name-input'); input.value = a.name || ''; input.maxLength = 160;
                input.setAttribute('aria-label', '资产名称');
                nameLabel.hidden = true; edit.hidden = true; bar.insertBefore(input, nameLabel);
                var finished = false;
                var finish = function (save) {
                  if (finished) return;
                  if (save && !input.value.trim()) { input.setCustomValidity('请输入资产名称'); input.reportValidity(); input.focus(); return; }
                  finished = true;
                  if (save) Projects.renameAsset(tp.key, a.id, input.value);
                  renderAssets();
                };
                input.addEventListener('click', function (event) { event.stopPropagation(); });
                input.addEventListener('keydown', function (event) {
                  event.stopPropagation(); if (event.isComposing) return;
                  if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); finish(event.key === 'Enter'); }
                });
                input.addEventListener('blur', function () { finish(!!input.value.trim()); });
                input.focus(); input.select();
              };
              nameLabel.addEventListener('click', function (e) { e.stopPropagation(); });
              nameLabel.addEventListener('dblclick', beginRename); edit.addEventListener('click', beginRename);
              bar.appendChild(nameLabel); bar.appendChild(edit);
              var del = el('button', 'dwb-as-del', '×');
              del.type = 'button';
              del.title = '从这个库里移除';
              del.addEventListener('click', function (e) {
                e.stopPropagation();
                Projects.removeAsset(tp.key, a.id);
                renderAssets();
              });
              bar.appendChild(del);
              cell.appendChild(bar);
              cell.addEventListener('click', function () {
                if (tp.key !== 'audio') openPreview(a.url, 'image');
              });
              list.appendChild(cell);
            });
          }
          sec.appendChild(list);
          page.appendChild(sec);
        });
      };

      
      var uploadToLibrary = function (type) {
        if (!window.doubaoDesk || !window.doubaoDesk.media || typeof window.doubaoDesk.media.pickLocal !== 'function') {
          setTip('这个版本不支持本地上传', 'bad');
          return;
        }
        var isAudio = type === 'audio';
        window.doubaoDesk.media.pickLocal({ kind: isAudio ? 'audio' : 'image' }).then(function (res) {
          if (!res || !res.ok || !res.items || !res.items.length) return;
          var added = 0;
          res.items.forEach(function (it) {
            var mt = it.mediaType || '';
            var want = isAudio ? 'audio' : 'image';
            if (mt && mt !== want) return;
            if (!it.fileUrl) return;
            Projects.addAsset(type, { url: it.fileUrl, name: it.fileName || '', from: 'upload' });
            added += 1;
          });
          if (added) {
            renderAssets();
            setTip('已加入 ' + added + (isAudio ? ' 段音频到' : ' 张图到') + ({ person: '人物', scene: '场景', prop: '道具', audio: '音频' })[type] + '库', 'good');
          } else {
            setTip(isAudio ? '请选择音频文件' : '请选择图片文件', 'bad');
          }
        }).catch(function () { });
      };

      
      window.__dwbAutoCollect = function (url, prompt, mediaType, rowKind) {
        var a = Projects.autoCollect(url, prompt, mediaType, rowKind);
        
        if (a) {
          if (pop._dwbRenderProjects) pop._dwbRenderProjects();
          if (ui.assetsPage && ui.assetsPage.style.display !== 'none') renderAssets();
        }
        return a;
      };

      pop._dwbAddAsset = function (type, asset) {
        Projects.addAsset(type, asset);
        if (ui.assetsPage && ui.assetsPage.style.display !== 'none') renderAssets();
      };
      pop._dwbRenderAssets = renderAssets;
      pop._dwbRenderLines = renderLines;
      pop._dwbRenderProjects = renderProjects;
      pop._dwbOpenProject = openProject;

      
      renderProjects();
      var _p0 = Projects.current();
      if (ui.pvName) ui.pvName.textContent = _p0 ? _p0.name : '';
      showPage('project');
      switchPvTab('assets');
      renderAssets();

    }

    if (!ui.rowsVideo.querySelectorAll('.dwb-tr').length) {
      if (pop._dwbRenderLines) pop._dwbRenderLines();
      else ui.addBtn.click();
    }
    if (pop._dwbUpdateCount) pop._dwbUpdateCount();
    
    if (ui.assetsPage) {
      ui.assetsPage.classList.add('is-collapsed');
      if (ui.libBtn) ui.libBtn.classList.remove('is-on');
    }
    
    if (ui.projectView) ui.projectView.style.display = 'none';
    if (ui.projectsPage) ui.projectsPage.style.display = '';
    var _tb0 = document.getElementById('dwbToolbar');
    if (_tb0) _tb0.style.display = 'none';
    var _tabs0 = document.querySelector('#dwbPop .dwb-tabs');
    if (_tabs0) _tabs0.style.display = 'none';
    if (pop._dwbRenderProjects) pop._dwbRenderProjects();
  
  try { window.__dwbThemeBefore = document.documentElement.getAttribute('data-theme'); document.documentElement.setAttribute('data-theme', 'dark'); } catch (e) { }
    mask.classList.add('open');
    pop.classList.add('open');
  }

  function closePanel() {
    
    try { if (Projects && Projects.saveNow) Projects.saveNow(); } catch (eCS) { }
    var mask = document.getElementById('dwbMask');
    var pop = document.getElementById('dwbPop');
    if (mask) mask.classList.remove('open');
    if (pop) pop.classList.remove('open');
  try { if (window.__dwbThemeBefore !== null && window.__dwbThemeBefore !== undefined) document.documentElement.setAttribute('data-theme', window.__dwbThemeBefore); } catch (e) { }
  }

  function init() {
    
    var surfaceCss = document.querySelector('link[href*="director-bench.css"]');
    if (surfaceCss) {
      var surfaceUrl = new URL(surfaceCss.href);
      surfaceUrl.searchParams.set('v', '20261020-surface-1');
      if (surfaceCss.href !== surfaceUrl.href) surfaceCss.href = surfaceUrl.href;
    }
    var openBtn = document.getElementById('dwbBtn');
    var mask = document.getElementById('dwbMask');
    var pop = document.getElementById('dwbPop');
    if (!openBtn || !mask || !pop) return;

    openBtn.addEventListener('click', function (e) { e.preventDefault(); openPanel(); });
    mask.addEventListener('click', closePanel);
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var sheet = document.getElementById('dwbSheet');
      if (sheet && sheet.classList.contains('open')) { sheet.classList.remove('open'); return; }
      if (pop.classList.contains('open')) closePanel();
    });

    
    window.addEventListener('beforeunload', function () {
      try { if (Projects && Projects.saveNow) Projects.saveNow(); } catch (eBU) { }
    });

    window.openDirectorBench = openPanel;
    window.closeDirectorBench = closePanel;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
