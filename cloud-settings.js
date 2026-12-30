







(function () {
  'use strict';

  var el = function (tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  var ICON = {
    'ali-oss': ['阿', 'ali'],
    'tencent-cos': ['腾', 'cos'],
    'qiniu': ['七', 'qn'],
    'bitiful': ['缤', 's3'],
    's3-generic': ['S', 's3']
  };

  var state = {
    providers: [],
    cfg: { active: '', items: {} },
    curId: '',
    testing: false,
    lastTest: {}
  };

  var ui = {};

  function api() { return (window.doubaoDesk && window.doubaoDesk.cloud) || null; }

  function icoOf(provider, size) {
    var m = ICON[provider] || ['云', 's3'];
    return el('span', 'cld-ico ' + m[1] + (size === 'lg' ? ' lg' : ''), m[0]);
  }

  function presetOf(id) {
    for (var i = 0; i < state.providers.length; i += 1) if (state.providers[i].id === id) return state.providers[i];
    return null;
  }

  function newId() { return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  function loadAll() {
    var c = api();
    if (!c) return Promise.resolve();
    return Promise.all([c.providers(), c.get()]).then(function (arr) {
      state.providers = Array.isArray(arr[0]) ? arr[0] : [];
      var got = arr[1] || {};
      state.cfg = { active: got.active || '', items: got.items || {} };
      if (!state.curId) {
        var keys = Object.keys(state.cfg.items);
        state.curId = state.cfg.active || keys[0] || '';
      }
    }).catch(function () { });
  }

  function setMsg(text, tone) {
    if (!ui.msg) return;
    ui.msg.textContent = text || '';
    ui.msg.title = text || '';
    ui.msg.className = 'cld-msg' + (tone ? (' ' + tone) : '');
  }

  
  function build() {
    if (ui.layer) return;

    var layer = el('div');
    layer.id = 'cldLayer';
    layer.addEventListener('click', function (e) { if (e.target === layer) close(); });

    var pop = el('div', 'cld-pop');
    pop.id = 'cldPop';
    pop.tabIndex = -1;

    var head = el('div', 'cld-head');
    var logo = el('div', 'cld-logo');
    logo.innerHTML = '<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="#fff" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19a4.5 4.5 0 0 0 .5-8.97A6 6 0 0 0 6.2 9.4 4.3 4.3 0 0 0 7 19h10.5Z"/><path d="M12 15.5v-4"/><path d="m10.2 13 1.8-1.8 1.8 1.8"/></svg>';
    head.appendChild(logo);
    var headTxt = el('div', 'cld-head-txt');
    headTxt.appendChild(el('div', 'cld-title', '云端存储'));
    headTxt.appendChild(el('div', 'cld-sub', '素材与出片放云端，本地不留文件 · 密钥加密保存'));
    head.appendChild(headTxt);

    ui.statusPill = el('span', 'cld-pill', '未启用');
    head.appendChild(ui.statusPill);

    var x = el('button', 'cld-x', '✕');
    x.type = 'button';
    x.addEventListener('click', close);
    head.appendChild(x);
    pop.appendChild(head);

    ui.tabs = el('div', 'cld-tabs');
    pop.appendChild(ui.tabs);

    var body = el('div', 'cld-body');
    var left = el('div', 'cld-left');
    var lh = el('div', 'cld-left-h');
    lh.appendChild(el('span', '', '我的存储'));
    left.appendChild(lh);
    ui.list = el('div', 'cld-list');
    left.appendChild(ui.list);
    body.appendChild(left);

    var right = el('div', 'cld-right');
    ui.hero = el('div', 'cld-hero');
    right.appendChild(ui.hero);
    ui.form = el('div', 'cld-form');
    right.appendChild(ui.form);
    body.appendChild(right);
    pop.appendChild(body);

    var foot = el('div', 'cld-foot');
    ui.msg = el('div', 'cld-msg', '');
    foot.appendChild(ui.msg);
    foot.appendChild(el('div', 'cld-spacer'));
    ui.testBtn = el('button', 'cld-btn', '测试连接');
    ui.testBtn.type = 'button';
    ui.testBtn.addEventListener('click', doTest);
    foot.appendChild(ui.testBtn);
    
    ui.migrateBtn = el('button', 'cld-btn', '搬运画布素材');
    ui.migrateBtn.type = 'button';
    ui.migrateBtn.title = '把当前画布里的本地图片/视频传到云存储，成功后删掉本地文件，画布改引用云端地址';
    ui.migrateBtn.addEventListener('click', doMigrate);
    foot.appendChild(ui.migrateBtn);
    ui.saveBtn = el('button', 'cld-btn cld-primary', '保存设置');
    ui.saveBtn.type = 'button';
    ui.saveBtn.addEventListener('click', doSave);
    foot.appendChild(ui.saveBtn);
    pop.appendChild(foot);

    layer.appendChild(pop);
    document.body.appendChild(layer);
    ui.layer = layer;
    ui.pop = pop;
  }

  
  function renderTabs() {
    if (!ui.tabs) return;
    ui.tabs.textContent = '';
    state.providers.forEach(function (p) {
      var b = el('button', 'cld-tab');
      b.type = 'button';
      b.title = '新建一个「' + p.name + '」配置';
      b.appendChild(icoOf(p.id));
      b.appendChild(el('span', '', p.name));
      b.addEventListener('click', function () { addProvider(p.id); });
      ui.tabs.appendChild(b);
    });
    var custom = el('button', 'cld-tab cld-tab-custom');
    custom.type = 'button';
    custom.appendChild(el('span', '', '＋ 自定义'));
    custom.addEventListener('click', function () { addProvider('s3-generic', true); });
    ui.tabs.appendChild(custom);
    ui.tabs.appendChild(el('div', 'cld-tabs-hint', '点厂商 = 新建一个配置'));
  }

  function addProvider(providerId, isCustom) {
    var p = presetOf(providerId);
    var id = newId();
    var fields = {};
    ((p && p.fields) || [
      { key: 'accessKeyId' }, { key: 'accessKeySecret' }, { key: 'bucket' },
      { key: 'region' }, { key: 'endpoint' }, { key: 'publicDomain' }
    ]).forEach(function (fd) { fields[fd.key] = fd.def || ''; });
    state.cfg.items[id] = {
      provider: providerId,
      label: isCustom ? '自定义 S3' : (p ? p.name : '自定义 S3'),
      enabled: true,
      fields: fields
    };
    state.curId = id;
    if (!state.cfg.active) state.cfg.active = id;
    renderAll();
    setMsg('已新建「' + state.cfg.items[id].label + '」——填密钥后点「测试连接」');
  }

  
  function renderList() {
    if (!ui.list) return;
    ui.list.textContent = '';
    var ids = Object.keys(state.cfg.items);
    if (!ids.length) {
      ui.list.appendChild(el('div', 'cld-list-empty', '暂无配置'));
      return;
    }
    ids.forEach(function (id) {
      var item = state.cfg.items[id];
      var p = presetOf(item.provider);
      var isActive = state.cfg.active === id;
      var row = el('div', 'cld-row' + (id === state.curId ? ' sel' : '') + (isActive ? ' on' : ''));
      row.appendChild(icoOf(item.provider));
      var main = el('div', 'cld-row-main');
      main.appendChild(el('div', 'cld-row-name', item.label || (p ? p.name : id)));
      main.appendChild(el('div', 'cld-row-sub', (p ? p.name : 'S3') + (item.fields && item.fields.bucket ? (' · ' + item.fields.bucket) : '')));
      row.appendChild(main);
      if (isActive) row.appendChild(el('span', 'cld-dot-live'));
      var del = el('button', 'cld-del', '✕');
      del.type = 'button';
      del.title = '删除';
      del.addEventListener('click', function (e) {
        e.stopPropagation();
        delete state.cfg.items[id];
        if (state.cfg.active === id) state.cfg.active = '';
        if (state.curId === id) state.curId = '';
        renderAll();
        setMsg('已删除，记得点「保存设置」');
      });
      row.appendChild(del);
      row.addEventListener('click', function () { state.curId = id; renderAll(); setMsg(''); });
      ui.list.appendChild(row);
    });
  }

  
  function renderHero() {
    if (!ui.hero) return;
    ui.hero.textContent = '';
    var item = state.cfg.items[state.curId];
    if (!item) { ui.hero.style.display = 'none'; return; }
    ui.hero.style.display = '';
    var p = presetOf(item.provider);

    ui.hero.appendChild(icoOf(item.provider, 'lg'));

    var info = el('div', 'cld-hero-info');
    var name = el('div', 'cld-hero-name');
    name.appendChild(el('span', '', item.label || (p ? p.name : '自定义')));
    if (state.cfg.active === state.curId) name.appendChild(el('span', 'cld-tag', '当前使用'));
    info.appendChild(name);

    var meta = el('div', 'cld-hero-meta');
    meta.appendChild(el('span', 'cld-chip', p ? p.name : 'S3 兼容'));
    if (item.fields && item.fields.bucket) meta.appendChild(el('span', 'cld-chip', '桶 ' + item.fields.bucket));
    if (item.fields && item.fields.region) meta.appendChild(el('span', 'cld-chip', String(item.fields.region)));
    info.appendChild(meta);
    ui.hero.appendChild(info);

    var tested = state.lastTest[state.curId];
    var sbox = el('div', 'cld-hero-state');
    sbox.appendChild(el('span', 'cld-live' + (tested === true ? ' ok' : (tested === false ? ' bad' : ''))));
    sbox.appendChild(el('span', '', tested === true ? '连接正常' : (tested === false ? '连接失败' : '未测试')));
    ui.hero.appendChild(sbox);
  }

  
  function groupBox(title, sub) {
    var g = el('div', 'cld-group');
    var h = el('div', 'cld-group-h');
    h.appendChild(el('span', '', title));
    if (sub) h.appendChild(el('span', 'cld-group-sub', sub));
    g.appendChild(h);
    return g;
  }

  function fieldRow(label, opt) {
    opt = opt || {};
    var row = el('label', 'cld-field');
    row.appendChild(el('span', '', label));
    var inp;
    if (opt.node) {
      inp = opt.node;
    } else {
      inp = document.createElement('input');
      inp.type = opt.secret ? 'password' : 'text';
      inp.placeholder = opt.placeholder || '';
      inp.value = opt.value || '';
      if (opt.onInput) inp.addEventListener('input', function () { opt.onInput(inp.value); });
    }
    row.appendChild(inp);
    return row;
  }

  function renderOne(item, fd) {
    if (fd.type === 'select' && fd.options) {
      var cur = (item.fields && item.fields[fd.key]) || fd.def || (fd.options[0] && fd.options[0][0]) || '';
      var sel = document.createElement('select');
      sel.className = 'cld-sel';
      fd.options.forEach(function (op) {
        var o = document.createElement('option');
        o.value = op[0];
        o.textContent = op[1] + '（' + op[0] + '）';
        if (op[0] === cur) o.selected = true;
        sel.appendChild(o);
      });
      item.fields = item.fields || {};
      if (!item.fields[fd.key]) item.fields[fd.key] = cur;
      sel.addEventListener('change', function () { item.fields[fd.key] = sel.value; renderHero(); });
      return fieldRow(fd.label, { node: sel });
    }
    return fieldRow(fd.label, {
      value: (item.fields && item.fields[fd.key]) || '',
      placeholder: fd.placeholder || '',
      secret: !!fd.secret,
      onInput: function (v) {
        item.fields = item.fields || {};
        item.fields[fd.key] = v;
        if (fd.key === 'bucket') renderHero();
      }
    });
  }

  function renderForm() {
    if (!ui.form) return;
    ui.form.textContent = '';
    var item = state.cfg.items[state.curId];
    if (!item) {
      var blank = el('div', 'cld-blank');
      var bico = el('div', 'cld-blank-ico');
      bico.innerHTML = '<svg viewBox="0 0 64 64" width="64" height="64" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M46 44H20a9 9 0 0 1-1-17.94A14 14 0 0 1 45.8 24.6 10 10 0 0 1 46 44Z"/><path d="M32 38V26"/><path d="m27.5 30.5 4.5-4.5 4.5 4.5"/></svg>';
      blank.appendChild(bico);
      blank.appendChild(el('div', 'cld-blank-t', '选一家云存储开始'));
      blank.appendChild(el('div', 'cld-blank-d', '点顶部任一厂商开始配置。桶会自动创建，不用去控制台手动建；填完密钥点「测试连接」通过后打开开关即可。'));
      ui.form.appendChild(blank);
      return;
    }
    var p = presetOf(item.provider);
    var fields = (p && p.fields) || [
      { key: 'accessKeyId', label: 'Access Key' },
      { key: 'accessKeySecret', label: 'Secret Key', secret: true },
      { key: 'bucket', label: 'Bucket 名（可留空）' },
      { key: 'region', label: 'Region' },
      { key: 'endpoint', label: 'Endpoint' }
    ];

    
    var g1 = groupBox('凭据', '只填密钥就行');
    g1.appendChild(fieldRow('配置名称', {
      value: item.label || '',
      placeholder: '给这个配置起个名（可留空）',
      onInput: function (v) { item.label = v; renderList(); renderHero(); }
    }));
    fields.filter(function (fd) {
      return fd.key === 'accessKeyId' || fd.key === 'accessKeySecret' || fd.key === 'accessKey' ||
        fd.key === 'secretId' || fd.key === 'secretKey';
    }).forEach(function (fd) { g1.appendChild(renderOne(item, fd)); });
    ui.form.appendChild(g1);

    
    var storeFields = fields.filter(function (fd) { return fd.key === 'bucket' || fd.key === 'region' || fd.key === 'endpoint'; });
    if (storeFields.length) {
      var g2 = groupBox('存储', '桶留空会自动创建');
      storeFields.forEach(function (fd) { g2.appendChild(renderOne(item, fd)); });
      if (p && p.bucketNote) g2.appendChild(el('div', 'cld-note', p.bucketNote));
      ui.form.appendChild(g2);
    }

    
    fields.filter(function (fd) { return fd.key === 'publicDomain' && item.provider === 'qiniu'; })
      .forEach(function (fd) {
        var g3 = groupBox('访问域名', '七牛必须绑定域名');
        g3.appendChild(renderOne(item, fd));
        ui.form.appendChild(g3);
      });

    
    var advFields = fields.filter(function (fd) {
      if (!fd.advanced) return false;
      if (item.provider === 'qiniu' && fd.key === 'publicDomain') return false;
      return true;
    });
    var adv = el('div', 'cld-adv');
    var tgl = el('button', 'cld-adv-toggle', '高级选项');
    tgl.type = 'button';
    var inner = el('div', 'cld-adv-inner');
    inner.style.display = 'none';
    tgl.addEventListener('click', function () {
      var opened = inner.style.display !== 'none';
      inner.style.display = opened ? 'none' : '';
      tgl.classList.toggle('open', !opened);
    });
    adv.appendChild(tgl);
    advFields.forEach(function (fd) { inner.appendChild(renderOne(item, fd)); });
    inner.appendChild(fieldRow('路径前缀', {
      value: (item.fields && item.fields.prefix) || '',
      placeholder: 'huabu/（可留空）',
      onInput: function (v) { item.fields = item.fields || {}; item.fields.prefix = v; }
    }));
    adv.appendChild(inner);
    ui.form.appendChild(adv);

    
    var onRow = el('label', 'cld-check');
    var cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = state.cfg.active === state.curId;
    cb.addEventListener('change', function () {
      state.cfg.active = cb.checked ? state.curId : '';
      renderAll();
      setMsg(cb.checked ? '已设为当前使用（保存后生效）' : '已取消启用（保存后生效）');
    });
    onRow.appendChild(cb);
    onRow.appendChild(el('span', 'cld-switch'));
    var onTxt = el('div', 'cld-check-txt');
    onTxt.appendChild(el('div', 'cld-check-t', '启用云端存储'));
    onTxt.appendChild(el('div', 'cld-check-d', '开启后素材/出片都走云端，本地不留文件；关闭则一切照旧走本地'));
    onRow.appendChild(onTxt);
    ui.form.appendChild(onRow);
  }

  function renderAll() {
    renderTabs();
    renderList();
    renderHero();
    renderForm();
    if (ui.statusPill) {
      var on = !!(state.cfg.active && state.cfg.items[state.cfg.active]);
      ui.statusPill.textContent = on ? '已启用' : '未启用';
      ui.statusPill.classList.toggle('on', on);
    }
  }

  
  function doSave() {
    var c = api();
    if (!c) { setMsg('接口没加载', 'bad'); return; }
    setMsg('保存中…');
    c.save(state.cfg).then(function (r) {
      if (r && r.ok) { setMsg('已保存 · 密钥已加密写入本机', 'good'); renderAll(); }
      else setMsg('保存失败：' + ((r && r.message) || '未知'), 'bad');
    }).catch(function (e) { setMsg('保存出错：' + String((e && e.message) || e), 'bad'); });
  }

  function doTest() {
    var c = api();
    if (!c) { setMsg('接口没加载', 'bad'); return; }
    if (!state.curId) { setMsg('先新建/选一个配置', 'bad'); return; }
    if (state.testing) return;
    state.testing = true;
    if (ui.testBtn) { ui.testBtn.disabled = true; ui.testBtn.textContent = '测试中…'; }
    setMsg('正在上传测试文件…');
    c.save(state.cfg).then(function () {
      return c.test(state.curId);
    }).then(function (r) {
      var ok = !!(r && r.ok);
      state.lastTest[state.curId] = ok;
      renderHero();
      if (ok) setMsg('连接成功 · ' + String(r.message || '').replace(/^上传成功：/, ''), 'good');
      else setMsg(String((r && r.message) || '失败'), 'bad');
    }).catch(function (e) {
      state.lastTest[state.curId] = false;
      renderHero();
      setMsg('测试出错：' + String((e && e.message) || e), 'bad');
    }).then(function () {
      state.testing = false;
      if (ui.testBtn) { ui.testBtn.disabled = false; ui.testBtn.textContent = '测试连接'; }
    });
  }

  function doMigrate() {
    var c = api();
    if (!c || !c.migrateAssets) { setMsg("接口没加载（重启软件）", "bad"); return; }
    if (!window.confirm("把当前画布里的本地素材全部传到云端，成功后删除本地文件？\n（会先备份画布数据，失败的不动）")) return;
    setMsg("正在搬运…（图片多的话要一会儿）");
    if (ui.migrateBtn) ui.migrateBtn.disabled = true;
    c.migrateAssets().then(function (r) {
      var ok = r && r.ok;
      setMsg((ok ? "" : "失败：") + ((r && r.message) || ""), ok ? "good" : "bad");
      if (ok && r.uploaded > 0) {
        setTimeout(function () {
          try { if (window.closeCloudSettings) window.closeCloudSettings(); } catch (e) { }
          try { location.reload(); } catch (e) { }
        }, 1200);
      }
    }).catch(function (e) {
      setMsg("搬运出错：" + String((e && e.message) || e), "bad");
    }).then(function () {
      if (ui.migrateBtn) ui.migrateBtn.disabled = false;
    });
  }

  function open() {
    build();
    ui.layer.classList.add('open');
    if (ui.pop) { try { ui.pop.focus(); } catch (e) { } }
    loadAll().then(function () {
      if (!state.curId) {
        var keys = Object.keys(state.cfg.items);
        state.curId = state.cfg.active || keys[0] || '';
      }
      renderAll();
      setMsg('');
    });
  }

  function close() {
    if (ui.layer) ui.layer.classList.remove('open');
  }

  window.openCloudSettings = open;
  window.closeCloudSettings = close;

  function mountButton() {
    if (document.getElementById('cloudBtn')) return;
    var dwb = document.getElementById('dwbBtn');
    if (!dwb || !dwb.parentNode) return;
    var b = document.createElement('button');
    b.className = 'share';
    b.id = 'cloudBtn';
    b.type = 'button';
    b.title = '云端存储：素材与出片放阿里云 OSS / 腾讯云 COS / 七牛 / 缤纷云';
    b.textContent = '云端存储设置';
    b.addEventListener('click', open);
    dwb.parentNode.insertBefore(b, dwb.nextSibling);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountButton);
  else mountButton();
  window.addEventListener('load', mountButton);
})();
