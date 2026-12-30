/* ═══════════════════════════════════════════════════════════════════════════
   api-access-ui.js —— API 接入界面（2026-11-18 重写）

   背景：原来这份是混淆后的产物，源码已丢失，且它的内部模型数组从启动起
         就是 undefined —— 导致面板空白、modelOptions() 永远返回空、
         modelInfo() / refreshAttachments() / syncNodeControls() 直接抛
         "Cannot read properties of undefined (reading 'slice')"。

   本次重写原则（用户明确要求）：
     ① 只动这一个文件，index.html / main.js / openai-provider.js / CSS 一律不碰
     ② 对外暴露的 10 个方法签名保持一模一样（index.html 有 29 处调用）
     ③ 样式复用现有的 CSS 类名，外观和原来一致
     ④ 对接 OpenAI 兼容接口；模型能力（abilities）按服务端返回动态渲染

   数据契约（实测自 preload 桥接）：
     get()      → { baseUrl, hasKey, upstream, upstreams[], models[] }
     save(x)    → 合并保存，返回保存后的完整配置
     models(x)  → { baseUrl, models[], upstreams[] }
                   model: { id, kind, apiCallable, enabled, displayName, icon,
                            provider, apiFormat, available, abilities[], price }
     estimate(x)→ { provider, kind, billingMode, unit, notice, range, min, max, lines[] }
     details(x) → 模型详情

   abilities 结构：
     { label: '参考图片', kind: 'upload', max: 16 }
     { label: '模型版本', kind: 'select', options: [...] }
     { label: '自定义尺寸', kind: 'text', options: [] }
   ═══════════════════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  /* ══════════════════ 状态 ══════════════════ */
  var allModels = [];
  var enabledSet = {};
  var curKind = 'text';
  var filterText = '';
  var cfgBaseUrl = '';
  var cfgHasKey = false;
  var upstreams = [];
  var curUpstream = '';
  var mounted = false;
  var busy = false;

  /* ══════════════════ 工具 ══════════════════ */
  function $(id) { return document.getElementById(id); }

  function bridge() {
    try { return window.doubaoDesk && window.doubaoDesk['api-access']; } catch (e) { return null; }
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function log() {
    try {
      var a = Array.prototype.slice.call(arguments);
      console.log.apply(console, ['[ApiAccess]'].concat(a));
    } catch (e) { }
  }

  function kindLabel(k) {
    return ({ text: '文本', image: '图片', video: '视频', audio: '音频', connected: '已接入' })[k] || k;
  }

  /* ══════════════════ 面板 DOM ══════════════════ */
  function buildPanel() {
    var old = $('apiAccessPop');
    if (old && old.parentNode) old.parentNode.removeChild(old);

    var html = [
      '<div class="sc-head">',
      '<strong id="apiTitle">API接入 · OpenAI 兼容接口</strong>',
      '<button id="apiGetKey" type="button" title="用默认浏览器打开接入平台">获取秘钥</button>',
      '<button class="sc-close" type="button" aria-label="关闭">×</button>',
      '</div>',

      '<div class="sb-body">',

      '<section class="api-card">',
      '<div class="api-card-head">',
      '<span class="api-card-title">① 接口</span>',
      '<span class="api-card-note">密钥保存在本机，加密存储</span>',
      '</div>',
      '<label for="apiBase">接口地址（Base URL）</label>',
      '<input id="apiBase" placeholder="https://你的接口地址/v1" autocomplete="off">',
      '<label for="apiKey">API 密钥</label>',
      '<input id="apiKey" type="password" placeholder="填写密钥" autocomplete="off" spellcheck="false">',
      '<div class="api-inline-actions">',
      '<button id="apiSaveBase" type="button">保存</button>',
      '<span class="api-inline-note" id="apiBaseHint">填好地址和密钥就能保存 —— 不必先获取模型</span>',
      '</div>',
      '</section>',

      '<section class="api-card">',
      '<div class="api-card-head">',
      '<span class="api-card-title">② 模型</span>',
      '<span class="api-card-note">想用哪些就勾哪些</span>',
      '</div>',
      '<div class="sb-options">',
      '<button id="apiFetch" type="button">获取模型列表</button>',
      '<input id="apiFilter" placeholder="搜索模型名称" aria-label="搜索模型名称">',
      '</div>',
      '<div class="api-kind-tabs" role="tablist" aria-label="模型分类">',
      '<button id="apiTabText" type="button" role="tab" data-kind="text">文本 <span data-kind-count="text">0</span></button>',
      '<button id="apiTabImage" type="button" role="tab" data-kind="image">图片 <span data-kind-count="image">0</span></button>',
      '<button id="apiTabVideo" type="button" role="tab" data-kind="video">视频 <span data-kind-count="video">0</span></button>',
      '<button id="apiTabAudio" type="button" role="tab" data-kind="audio">音频 <span data-kind-count="audio">0</span></button>',
      '<button id="apiTabConnected" type="button" role="tab" data-kind="connected">已接入 <span data-kind-count="connected">0</span></button>',
      '</div>',
      '<p id="apiStatus" role="status" aria-live="polite"></p>',
      '<div id="apiModelList" role="tabpanel"></div>',
      '</section>',

      '</div>',

      '<div class="sb-foot">',
      '<span id="apiCount">0 个模型 · 已启用 0 个</span>',
      '<div>',
      '<button id="apiRemove" type="button">移除所选模型</button> ',
      '<button id="apiSave" type="button" title="地址、密钥、线路、勾选的模型一起保存">保存</button>',
      '</div>',
      '</div>'
    ].join('');

    var pop = document.createElement('section');
    pop.className = 'sc-pop sb-pop api-pop';
    pop.id = 'apiAccessPop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-modal', 'true');
    pop.setAttribute('aria-labelledby', 'apiTitle');
    pop.innerHTML = html;
    document.body.appendChild(pop);

    bindEvents(pop);
    return pop;
  }

  /* ══════════════════ 事件绑定 ══════════════════ */
  function bindEvents(pop) {
    var close = pop.querySelector('.sc-close');
    if (close) close.addEventListener('click', function () { pop.classList.remove('open'); });

    var getKey = $('apiGetKey');
    if (getKey) getKey.addEventListener('click', function () {
      var url = 'https://ai.mxlg.cn';
      try {
        if (window.doubaoDesk && window.doubaoDesk.shell && window.doubaoDesk.shell.openExternal) {
          window.doubaoDesk.shell.openExternal(url);
        } else {
          window.open(url, '_blank');
        }
      } catch (e) { try { window.open(url, '_blank'); } catch (e2) { } }
    });

    var saveBase = $('apiSaveBase');
    if (saveBase) saveBase.addEventListener('click', function () { doSave(true); });

    var fetchBtn = $('apiFetch');
    if (fetchBtn) fetchBtn.addEventListener('click', function () { doFetchModels(); });

    var filter = $('apiFilter');
    if (filter) filter.addEventListener('input', function () {
      filterText = String(filter.value || '').trim().toLowerCase();
      renderList();
    });

    ['text', 'image', 'video', 'audio', 'connected'].forEach(function (k) {
      var btn = pop.querySelector('[data-kind="' + k + '"]');
      if (!btn) return;
      btn.addEventListener('click', function () {
        curKind = k;
        renderTabs();
        renderList();
        renderFoot();
      });
    });

    var removeBtn = $('apiRemove');
    if (removeBtn) removeBtn.addEventListener('click', function () {
      var keep = {};
      Object.keys(enabledSet).forEach(function (id) {
        var m = findModel(id);
        var inCur = m && (curKind === 'connected' ? true : m.kind === curKind);
        if (!inCur) keep[id] = true;
      });
      enabledSet = keep;
      doSave(false);
    });

    var saveBtn = $('apiSave');
    if (saveBtn) saveBtn.addEventListener('click', function () { doSave(false); });

    ['apiBase', 'apiKey'].forEach(function (id) {
      var el = $(id);
      if (!el) return;
      el.addEventListener('input', function () {
        var b = $('apiSaveBase');
        if (b) b.disabled = false;
      });
    });
  }

  /* ══════════════════ 数据 ══════════════════ */
  function findModel(id) {
    for (var i = 0; i < allModels.length; i++) {
      if (allModels[i].id === id) return allModels[i];
    }
    return null;
  }

  async function loadConfig() {
    var B = bridge();
    if (!B) return;
    try {
      var cfg = await B.get();
      if (!cfg) return;
      cfgBaseUrl = String(cfg.baseUrl || '');
      cfgHasKey = !!cfg.hasKey;
      curUpstream = String(cfg.upstream || '');
      upstreams = Array.isArray(cfg.upstreams) ? cfg.upstreams : [];

      var baseEl = $('apiBase');
      if (baseEl && !baseEl.value) baseEl.value = cfgBaseUrl;
      var keyEl = $('apiKey');
      if (keyEl) keyEl.placeholder = cfgHasKey ? '已保存（留空表示不修改）' : '填写密钥';

      var saved = Array.isArray(cfg.models) ? cfg.models : [];
      saved.forEach(function (x) {
        var id = typeof x === 'string' ? x : String((x && x.id) || '');
        if (id) enabledSet[id] = true;
      });

      setStatus(cfgHasKey
        ? '已配置（密钥已保存）。点「获取模型列表」拉取可用模型。'
        : '还没配置密钥 —— 填好接口地址和密钥后点保存。');
    } catch (e) {
      log('loadConfig 失败', e && e.message);
      setStatus('读取配置失败：' + String((e && e.message) || e).slice(0, 80));
    }
  }

  async function loadModels(silent) {
    var B = bridge();
    if (!B) { setStatus('未检测到桌面环境，无法读取模型列表。'); return; }
    if (busy) return;
    busy = true;
    var fetchBtn = $('apiFetch');
    if (fetchBtn) { fetchBtn.disabled = true; fetchBtn.textContent = '获取中…'; }
    if (!silent) setStatus('正在从接口拉取模型列表…');

    try {
      var r = await B.models({});
      var list = (r && Array.isArray(r.models)) ? r.models : [];
      allModels = list;
      if (r && r.baseUrl) cfgBaseUrl = String(r.baseUrl);
      if (r && Array.isArray(r.upstreams)) upstreams = r.upstreams;

      list.forEach(function (m) { if (m.enabled) enabledSet[m.id] = true; });

      if (!list.length) {
        setStatus('接口没有返回任何模型。检查地址和密钥是否正确。');
      } else {
        var cnt = { text: 0, image: 0, video: 0, audio: 0 };
        list.forEach(function (m) { if (cnt[m.kind] != null) cnt[m.kind]++; });
        setStatus('已拉取 ' + list.length + ' 个模型（文本 ' + cnt.text
          + ' · 图片 ' + cnt.image + ' · 视频 ' + cnt.video + ' · 音频 ' + cnt.audio + '）。');
      }
      renderTabs();
      renderList();
      renderFoot();
    } catch (e) {
      log('loadModels 失败', e && e.message);
      setStatus('拉取模型失败：' + String((e && e.message) || e).slice(0, 100));
    } finally {
      busy = false;
      if (fetchBtn) { fetchBtn.disabled = false; fetchBtn.textContent = '获取模型列表'; }
    }
  }

  /* ══════════════════ 渲染 ══════════════════ */
  function setStatus(text) {
    var el = $('apiStatus');
    if (el) el.textContent = String(text || '');
  }

  function countByKind() {
    var c = { text: 0, image: 0, video: 0, audio: 0, connected: 0 };
    allModels.forEach(function (m) {
      if (c[m.kind] != null) c[m.kind]++;
      if (enabledSet[m.id]) c.connected++;
    });
    return c;
  }

  function renderTabs() {
    var c = countByKind();
    var pop = $('apiAccessPop');
    if (!pop) return;
    ['text', 'image', 'video', 'audio', 'connected'].forEach(function (k) {
      var btn = pop.querySelector('[data-kind="' + k + '"]');
      if (!btn) return;
      var span = btn.querySelector('[data-kind-count="' + k + '"]');
      if (span) span.textContent = String(c[k] || 0);
      var on = (k === curKind);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.setAttribute('tabindex', on ? '0' : '-1');
      if (on) btn.classList.add('on'); else btn.classList.remove('on');
    });
  }

  function listForCur() {
    var out = allModels.filter(function (m) {
      if (curKind === 'connected') return !!enabledSet[m.id];
      return m.kind === curKind;
    });
    if (filterText) {
      out = out.filter(function (m) {
        var s = (String(m.displayName || '') + ' ' + String(m.id || '')).toLowerCase();
        return s.indexOf(filterText) >= 0;
      });
    }
    return out;
  }

  function renderList() {
    var box = $('apiModelList');
    if (!box) return;
    var items = listForCur();

    if (!items.length) {
      var empty = curKind === 'connected'
        ? '尚无已接入模型。请在文本、图片、视频或音频分类中勾选模型并保存。'
        : ('暂无' + kindLabel(curKind) + '模型。模型分类以服务商能力为准，可在其他分类调整节点类型。');
      box.innerHTML = '<div class="api-model-empty">' + esc(empty) + '</div>';
      return;
    }

    var html = items.map(function (m) {
      var on = !!enabledSet[m.id];
      var priceTxt = '';
      try {
        var p = m.price || {};
        if (p.billingMode) {
          if (p.min != null && p.max != null && p.min !== p.max) {
            priceTxt = '¥' + p.min + '~' + p.max + ' / ' + p.billingMode;
          } else if (p.min != null) {
            priceTxt = '¥' + p.min + ' / ' + p.billingMode;
          } else {
            priceTxt = p.billingMode;
          }
        }
      } catch (e) { }

      var subBits = [];
      if (m.provider) subBits.push(m.provider);
      if (m.apiFormat) subBits.push(m.apiFormat);
      if (priceTxt) subBits.push(priceTxt);
      if (m.apiCallable === false) subBits.push('网页端专用');

      return [
        '<div class="api-model-row" data-model-id="', esc(m.id), '">',
        '<input type="checkbox" ', on ? 'checked' : '', ' data-role="pick">',
        m.icon ? '<span class="api-model-icon"><img src="' + esc(m.icon) + '" alt=""></span>' : '<span class="api-model-icon"></span>',
        '<span class="api-model-text">',
        '<span class="api-model-name">', esc(m.displayName || m.id), '</span>',
        subBits.length ? '<span class="api-model-sub">' + esc(subBits.join(' · ')) + '</span>' : '',
        '</span>',
        '</div>'
      ].join('');
    }).join('');

    box.innerHTML = html;

    Array.prototype.slice.call(box.querySelectorAll('.api-model-row')).forEach(function (row) {
      var id = row.getAttribute('data-model-id');
      var cb = row.querySelector('[data-role="pick"]');
      if (!cb) return;
      cb.addEventListener('change', function () {
        if (cb.checked) enabledSet[id] = true;
        else delete enabledSet[id];
        renderTabs();
        renderFoot();
        var sb = $('apiSave');
        if (sb) sb.disabled = false;
      });
    });
  }

  function renderFoot() {
    var c = countByKind();
    var cnt = $('apiCount');
    if (cnt) cnt.textContent = allModels.length + ' 个模型 · 已启用 ' + c.connected + ' 个';
    var rm = $('apiRemove');
    if (rm) rm.disabled = !listForCur().some(function (m) { return enabledSet[m.id]; });
  }

  /* ══════════════════ 动作 ══════════════════ */
  async function doSave(onlyBase) {
    var B = bridge();
    if (!B) { setStatus('未检测到桌面环境，无法保存。'); return; }
    var baseEl = $('apiBase');
    var keyEl = $('apiKey');
    var baseUrl = String((baseEl && baseEl.value) || '').trim();
    var keyVal = String((keyEl && keyEl.value) || '').trim();

    if (!baseUrl) { setStatus('请先填接口地址（Base URL）。'); return; }

    var payload = { baseUrl: baseUrl };
    if (keyVal) {
      payload.apiKey = keyVal;
      payload.key = keyVal;
    }
    if (curUpstream) payload.upstream = curUpstream;

    if (!onlyBase) {
      /* MODELS_OBJECT_ARRAY（2026-11-18，实测 save 的契约）：
         save 只认对象数组，且 enabled 必须自己传 true：
           传 ["id","id"]            → 被静默忽略，get 回来 models 还是 []
           传 [{id,kind}]           → 写进去了，但 enabled:false
           传 [{id,kind,enabled:true}] → 正确，models() 里能看到 enabled
         主进程校验模型「是否启用」读的就是这个 enabled，传错会导致节点报
         「该 API 模型未启用或节点类型不匹配」。 */
      payload.models = Object.keys(enabledSet).map(function (id) {
        var m = findModel(id);
        return {
          id: id,
          kind: (m && m.kind) || 'text',
          enabled: true,
          displayName: (m && m.displayName) || id,
          provider: (m && m.provider) || '',
          apiFormat: (m && m.apiFormat) || '',
          apiCallable: m ? (m.apiCallable !== false) : true
        };
      });
    }

    try {
      var saveBtn = onlyBase ? $('apiSaveBase') : $('apiSave');
      if (saveBtn) saveBtn.disabled = true;
      var r = await B.save(payload);
      cfgHasKey = !!(r && r.hasKey);
      if (keyEl) {
        keyEl.value = '';
        keyEl.placeholder = cfgHasKey ? '已保存（留空表示不修改）' : '填写密钥';
      }
      setStatus(onlyBase
        ? '接口已保存。点「获取模型列表」拉取可用模型。'
        : ('已保存 —— 启用 ' + Object.keys(enabledSet).length + ' 个模型。'));
      renderTabs();
      renderFoot();
      if (!onlyBase) await loadModels(true);
    } catch (e) {
      log('save 失败', e && e.message);
      setStatus('保存失败：' + String((e && e.message) || e).slice(0, 100));
    }
  }

  async function doFetchModels() {
    var baseEl = $('apiBase');
    var keyEl = $('apiKey');
    var baseUrl = String((baseEl && baseEl.value) || '').trim();
    var keyVal = String((keyEl && keyEl.value) || '').trim();
    if (baseUrl && (keyVal || !cfgHasKey)) {
      await doSave(true);
    }
    await loadModels(false);
  }

  /* ══════════════════ 节点参数面板（PARAMS_FROM_DETAILS 2026-11-18）══════════════════
     关键：参数定义必须来自桥接的 details({ modelId })，不能用 models().abilities ——
     实测 abilities 只给 { label, kind, options:[中文文本] }，而 openai-provider 校验 /
     提交用的是 details().params 里的：
        name      → apiParams 的 key（如 size / quality）
        options[] → { value, label }：value 才是要提交的值（如 1024x1536），label 仅显示
        required  → 为 true 且没填就报「请填写必填参数：xxx」
     abilities 里「竖版 (2:3)」这类中文只能当显示名，直接当值提交会报
     「参数选项不受模型支持：图片比例」。 */

  var detailsCache = {};

  function getDetails(modelId) {
    var id = stripPrefix(modelId);
    if (!id) return Promise.resolve(null);
    if (detailsCache[id]) return Promise.resolve(detailsCache[id]);
    var B = bridge();
    if (!B || typeof B.details !== 'function') return Promise.resolve(null);
    return B.details({ modelId: id }).then(function (d) {
      if (d && Array.isArray(d.params)) detailsCache[id] = d;
      return detailsCache[id] || null;
    }).catch(function () { return null; });
  }

  function paramsHost(popover) {
    if (!popover || !popover.querySelector) return null;
    var host = popover.querySelector('.api-provider-params');
    if (!host) {
      host = document.createElement('div');
      host.className = 'api-provider-params';
      var anchor = popover.querySelector('.pop-params') || popover.querySelector('.sc-body') || popover;
      anchor.appendChild(host);
    }
    return host;
  }

  function lineHost(popover) {
    if (!popover || !popover.querySelector) return null;
    var host = popover.querySelector('.api-line-pick');
    if (!host) {
      host = document.createElement('div');
      host.className = 'api-line-pick';
      var anchor = popover.querySelector('.pop-params') || popover.querySelector('.sc-body') || popover;
      anchor.appendChild(host);
    }
    return host;
  }

  var PARAM_ATTR = 'data-api-param';

  /* 某个参数该不该渲染成控件：
     - prompt 交给节点自己的输入框
     - upload（参考图片/首帧/尾帧）交给节点自己的附件区
     - 其余 select / text / textarea 都渲染 */
  function shouldRender(p) {
    var n = String(p.name || '');
    var t = String(p.type || '');
    if (n === 'prompt') return false;
    if (t === 'upload') return false;
    if (!n) return false;
    return true;
  }

  function buildParamField(p, idx) {
    var name = String(p.name || ('p' + idx));
    var label = String(p.label || name);
    var type = String(p.type || 'text');
    var req = p.required ? ' required' : '';

    /* SEGMENT_AS_SELECT（2026-11-18）：视频模型里「生成模式」这类参数 type 是 'segment'
       （首尾帧 / 参考生），它不是自由输入，必须当下拉渲染 —— 否则 mode 为空，
       依赖它的 upload 参数（images / image_url）就全被判定不可用。 */
    if ((type === 'select' || type === 'segment') && Array.isArray(p.options) && p.options.length) {
      var opts = p.options.map(function (o) {
        /* options 可能是 { value, label }，也可能直接是字符串 */
        var v = (o && typeof o === 'object') ? String(o.value != null ? o.value : o.label) : String(o);
        var l = (o && typeof o === 'object') ? String(o.label != null ? o.label : o.value) : String(o);
        return '<option value="' + esc(v) + '">' + esc(l) + '</option>';
      }).join('');
      return '<label>' + esc(label) + '<select ' + PARAM_ATTR + '="' + esc(name)
        + '" data-label="' + esc(label) + '"' + req + '>' + opts + '</select></label>';
    }

    if (type === 'textarea') {
      return '<label>' + esc(label) + '<textarea ' + PARAM_ATTR + '="' + esc(name)
        + '" data-label="' + esc(label) + '" rows="2" placeholder="' + esc(label) + '"' + req + '></textarea></label>';
    }

    return '<label>' + esc(label) + '<input ' + PARAM_ATTR + '="' + esc(name)
      + '" data-label="' + esc(label) + '" placeholder="' + esc(label) + '" autocomplete="off"' + req + '></label>';
  }

  function fillParams(popover, params) {
    var host = paramsHost(popover);
    if (!host) return;
    var renderable = (params || []).filter(shouldRender);
    if (!renderable.length) {
      host.hidden = true;
      host.innerHTML = '';
      host.dataset.ready = '';
      return;
    }
    host.hidden = false;
    host.innerHTML = renderable.map(buildParamField).join('');
    host.dataset.ready = 'true';
    /* 记下是哪个模型渲染的，供上面的幂等判断用 */
    try {
      var __sel = popover.querySelector('#taskModel');
      host.dataset.modelId = __sel ? String(__sel.value || '') : '';
    } catch (e) { }
    /* 记住完整的 params（readParams 校验必填用） */
    try { host.__apiParams = params; } catch (e) { }
  }

  function fillUpstream(popover) {
    var lp = lineHost(popover);
    if (!lp) return;
    if (!upstreams || upstreams.length < 2) {
      lp.hidden = true;
      lp.innerHTML = '';
      return;
    }
    lp.hidden = false;
    var opts = ['<option value="">自动（系统挑最优）</option>'].concat(
      upstreams.map(function (u) {
        var nm = String(u.name || u.id || '');
        if (u.count) nm += '（' + u.count + '）';
        return '<option value="' + esc(u.id) + '"'
          + (String(u.id) === curUpstream ? ' selected' : '') + '>' + esc(nm) + '</option>';
      })
    ).join('');
    lp.innerHTML = '<span class="alp-label">线路</span>'
      + '<div class="api-line-row"><select data-api-upstream>' + opts + '</select></div>'
      + '<span class="alp-note">不选就是系统自动挑一条最合适的</span>';
    var s2 = lp.querySelector('[data-api-upstream]');
    if (s2) s2.addEventListener('change', function () { curUpstream = String(s2.value || ''); });
  }

  function syncNodeControlsImpl(popover, kind) {
    if (!popover) return;

    var modelId = '';
    try {
      var sel = popover.querySelector('#taskModel');
      modelId = sel ? String(sel.value || '') : '';
    } catch (e) { }

    var bare = stripPrefix(modelId);
    var isApiModel = modelId ? (modelId.indexOf(API_PREFIX) === 0 || !!findModel(bare) || !!enabledSet[bare]) : false;

    var host = paramsHost(popover);
    var lp = lineHost(popover);

    if (!isApiModel) {
      if (host) { host.hidden = true; host.innerHTML = ''; host.dataset.ready = ''; }
      if (lp) { lp.hidden = true; lp.innerHTML = ''; }
      return;
    }

    /* SYNC_IDEMPOTENT（2026-11-19，用户报「面板一直在闪」）：
       index.html:3286 每次刷新账号/状态都会调一次 syncNodeControls，
       原来这里每次都把参数区 innerHTML 整个重建 → DOM 反复销毁重建 → 看起来一直在闪。
       现在：同一个模型、且已经渲染完（ready=true）就直接返回。 */
    if (host && host.dataset.modelId === String(modelId) && host.dataset.ready === 'true') {
      fillUpstream(popover);
      return;
    }

    /* 先给个占位，避免界面空着（只在真的没有内容时才写，避免覆盖已有控件） */
    if (host) {
      host.hidden = false;
      host.dataset.ready = '';
      if (!host.innerHTML) host.innerHTML = '<p>正在读取该模型的参数…</p>';
    }
    fillUpstream(popover);

    getDetails(bare).then(function (d) {
      if (!d || !Array.isArray(d.params)) {
        if (host) {
          host.innerHTML = '<p>没拿到这个模型的参数定义，检查接口地址和密钥。</p>';
          host.dataset.ready = '';
        }
        return;
      }
      fillParams(popover, d.params);
    });
  }

  /* ATTACH_ROLE_PICK（2026-11-18）：视频/图片模型的 upload 参数要求「每个参考素材指定用途」，
     openai-provider 校验的是 apiAttachmentFields —— 一个字符串数组，元素是 upload 参数的 name
     （如 images / image_url / video_url），顺序和 attachments 一一对应。
     实测：apiAttachmentFields 传 ["images"] 能过用途校验（传对象数组或中文名都被拒）。
     所以这里给每个附件渲染一个「用途」下拉，选项来自 details().params 里 type=upload 的项。 */

  function uploadParamsOf(modelId) {
    var bare = stripPrefix(modelId);
    var d = detailsCache[bare];
    if (!d || !Array.isArray(d.params)) return [];
    return d.params.filter(function (p) { return String(p.type || '') === 'upload'; });
  }

  /* 当前参数取值（用来判断 available_when） */
  function currentParamValues(popover) {
    return readParamsImpl(popover);
  }

  /* 某个 upload 参数在当前参数组合下是否可用 */
  function uploadUsable(p, vals) {
    var aw = p.available_when;
    if (!aw || typeof aw !== 'object') return true;
    var keys = Object.keys(aw);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      var allow = aw[k];
      var cur = vals[k];
      if (Array.isArray(allow) && allow.length) {
        if (!cur) return false;
        if (allow.indexOf(String(cur)) < 0) return false;
      }
    }
    return true;
  }

  function refreshAttachmentsImpl(popover, attachments) {
    if (!popover || !popover.querySelector) return;

    /* ATTACH_ONLY_API_MODEL（2026-11-19，用户实测截图）：
       index.html:8052 的 refreshRefRow 是**无条件**调用 refreshAttachments 的，
       不管你用的是豆包模型还是 API 模型。结果拿豆包模型（Seedance 2.0 Mini / 旧方法生成）时，
       上面已经有一排连线缩略图，下面又被我画了一遍同样的图 —— 纯重复。
       所以：只有当前选中的是 API 接入的模型才渲染这块，其它情况直接清掉。 */
    var __mid = currentModelId(popover);
    var __bare = stripPrefix(__mid);
    var __isApi = __mid ? (__mid.indexOf(API_PREFIX) === 0 || !!findModel(__bare) || !!enabledSet[__bare]) : false;
    if (!__isApi) {
      var __old = popover.querySelector('.api-attach-preview');
      if (__old) { __old.innerHTML = ''; __old.hidden = true; }
      try { popover.apiAttachments = []; } catch (e0) { }
      return;
    }

    var host = popover.querySelector('.api-attach-preview');
    if (!host) {
      host = document.createElement('div');
      host.className = 'api-attach-preview';
      var anchor = popover.querySelector('.api-provider-params') || popover.querySelector('.pop-params');
      if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(host, anchor.nextSibling);
      else popover.appendChild(host);
    }
    var list = Array.isArray(attachments) ? attachments : [];
    if (!list.length) {
      host.innerHTML = '';
      host.hidden = true;
      return;
    }

    /* 当前模型可选的用途 */
    var modelId = '';
    try {
      var sel = popover.querySelector('#taskModel');
      modelId = sel ? String(sel.value || '') : '';
    } catch (e) { }
    /* ATTACH_ASYNC_RENDER（2026-11-18）：refreshAttachments 常在 syncNodeControls 的
       details 请求返回之前被调用（index.html 的 refreshRefRow 一挂载就跑），那时缓存里
       还没有 upload 参数 → 用途下拉渲染不出来 → 提交时报「请为每个参考素材选择用途」。
       所以：缓存里没有就先建壳，等 details 回来再渲染一遍。 */
    var ups = uploadParamsOf(modelId);
    if (!ups.length && modelId) {
      host.dataset.pending = '1';
      getDetails(modelId).then(function () {
        if (host.dataset.pending === '1') {
          host.dataset.pending = '';
          refreshAttachmentsImpl(popover, list);
        }
      });
    }
    var vals = currentParamValues(popover);
    var usable = ups.filter(function (p) { return uploadUsable(p, vals); });
    if (!usable.length) usable = ups;

    /* 记到 popover 上：index.html 提交前会拿 popoverElement.apiAttachments 和当前素材比对，
       不一致就拦下来要求确认。不记的话每次提交都会被当成「素材变了」。 */
    try { popover.apiAttachments = list.slice(); } catch (e2) { }
    try { popover.__apiAttachList = list.slice(); } catch (e3) { }

    /* 同样的附件 + 同样的用途 → 不重建（否则也会闪） */
    var sig = modelId + '|' + list.join(',') + '|' + usable.map(function (p) { return p.name; }).join(',');
    if (host.dataset.sig === sig && host.innerHTML) return;
    host.dataset.sig = sig;

    host.hidden = false;
    host.innerHTML = list.map(function (a, i) {
      var src = '';
      if (typeof a === 'string') src = a;
      else if (a && (a.url || a.src || a.path)) src = String(a.url || a.src || a.path);

      var optsHtml = '';
      if (usable.length) {
        optsHtml = '<select data-api-attach-role="' + i + '">' + usable.map(function (p) {
          var nm = String(p.name || '');
          var lb = String(p.upload_role || p.label || nm);
          return '<option value="' + esc(nm) + '">' + esc(lb) + '</option>';
        }).join('') + '</select>';
      }

      return '<span class="api-attach-item" title="' + esc(src) + '">'
        + (src ? '<img src="' + esc(src) + '" alt="">' : String(i + 1))
        + optsHtml
        + '</span>';
    }).join('');
  }

  function readParamsImpl(popover) {
    var out = {};
    if (!popover || !popover.querySelectorAll) return out;
    var host = popover.querySelector('.api-provider-params');
    if (!host) return out;
    Array.prototype.slice.call(host.querySelectorAll('[' + PARAM_ATTR + ']')).forEach(function (el) {
      var name = String(el.getAttribute(PARAM_ATTR) || '');
      var val = String(el.value != null ? el.value : '').trim();
      if (name && val) out[name] = val;
    });
    return out;
  }

  function readUpstreamImpl(popover) {
    if (!popover || !popover.querySelector) return curUpstream || '';
    var sel = popover.querySelector('[data-api-upstream]');
    if (sel) return String(sel.value || '');
    return curUpstream || '';
  }

  /* 从 params 里取「比例 / 时长 / 尺寸」给节点状态显示用。
     size 的值是像素（如 1024x1536），这里换算成比例字符串。 */
  function paramSummaryImpl(popover) {
    var p = readParamsImpl(popover);
    var out = { aspectRatio: '', durationSeconds: 0 };

    if (p.size) {
      var v = String(p.size);
      if (/^auto$/i.test(v)) out.aspectRatio = 'auto';
      else {
        var m1 = v.match(/(\d{2,4})\s*[x×*]\s*(\d{2,4})/);
        if (m1) {
          var w = Number(m1[1]), h = Number(m1[2]);
          out.size = m1[1] + 'x' + m1[2];
          /* 用最大公约数化简成 16:9 这种 */
          var g = (function gcd(a, b) { return b ? gcd(b, a % b) : a; })(w, h);
          out.aspectRatio = (w / g) + ':' + (h / g);
        } else if (/:/.test(v)) {
          out.aspectRatio = v;
        }
      }
    }

    if (p.duration != null) out.durationSeconds = Number(String(p.duration).replace(/[^0-9.]/g, '')) || 0;
    if (!out.durationSeconds && p.seconds != null) out.durationSeconds = Number(String(p.seconds).replace(/[^0-9.]/g, '')) || 0;

    return out;
  }

  /* 返回一个「用途」字符串数组，顺序和 attachments 一一对应：
     ["images"] / ["image_url","image_url"] …
     （实测 openai-provider 只接受这种形式，对象数组 / 中文名都会被判成「没选用途」） */
  /* ATTACH_AUTO_ASSIGN（2026-11-18）：
     实测日志：attachments 有 1 个（huabu://local/xxx.jpg），apiAttachmentFields 却是 []。
     原因是 refreshAttachments 的调用时机（index.html refreshRefRow）常常拿不到附件列表，
     容器建了又清空，用途下拉压根没渲染 → readAttachmentFields 读到空 → 主进程报
     「请为每个参考素材选择模型对应的用途」。

     所以这里改成分三步：
       ① 优先用用户在下拉里选的（数量对齐才认）
       ② 否则按附件扩展名自动匹配用途（mp4/mov→video_url，mp3/wav→audio_url，
          png/jpg/webp→image_url，首尾帧模式下就是 images）
       ③ 再不行就用当前模型第一个可用的 upload 参数
     这样即使下拉没渲染出来，提交也不会因为「没选用途」被拦。 */
  function extOf(p) {
    var t = String(p || '');
    var q = t.split('?')[0];
    var m = q.match(/\.([a-z0-9]{2,5})$/i);
    return m ? m[1].toLowerCase() : '';
  }

  function pickRoleFor(attach, ups) {
    if (!ups || !ups.length) return '';
    var ext = extOf(attach);
    var isVideo = ['mp4', 'mov', 'webm', 'mkv'].indexOf(ext) >= 0;
    var isAudio = ['mp3', 'wav', 'm4a', 'aac', 'ogg'].indexOf(ext) >= 0;
    var isImage = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'].indexOf(ext) >= 0;

    var want = isVideo ? ['video_url', 'video'] : isAudio ? ['audio_url', 'audio'] : isImage ? ['images', 'image_url', 'image'] : [];
    for (var i = 0; i < want.length; i++) {
      for (var j = 0; j < ups.length; j++) {
        if (String(ups[j].name) === want[i]) return String(ups[j].name);
      }
    }
    /* 兜底：图片类附件优先给 images / image_url 之类 */
    if (isImage) {
      for (var k = 0; k < ups.length; k++) {
        var nm = String(ups[k].name || '');
        if (/imag/i.test(nm) || /frame/i.test(nm)) return nm;
      }
    }
    return String(ups[0].name || '');
  }

  function currentModelId(popover) {
    try {
      var sel = popover.querySelector('#taskModel');
      return sel ? String(sel.value || '') : '';
    } catch (e) { return ''; }
  }

  function readAttachmentFieldsImpl(popover) {
    if (!popover || !popover.querySelectorAll) return [];

    /* ① 用户在下拉里选的 */
    var sels = Array.prototype.slice.call(popover.querySelectorAll('[data-api-attach-role]'));
    sels.sort(function (a, b) {
      return Number(a.getAttribute('data-api-attach-role')) - Number(b.getAttribute('data-api-attach-role'));
    });
    var picked = [];
    sels.forEach(function (el) {
      var v = String(el.value || '').trim();
      if (v) picked.push(v);
    });

    /* ② 附件列表：优先用 refreshAttachments 记下的；
       没有的话（index.html 还没调用过它）就从面板 DOM 里的参考图反推，
       否则用途数组永远是空，提交时必定被主进程拦下。 */
    var list = Array.isArray(popover.apiAttachments) ? popover.apiAttachments : [];
    if (!list.length) {
      /* ATTACH_DOM_FALLBACK：找面板里所有 huabu:// 的图（参考图行 / 附件缩略图都算） */
      var seen = {};
      var found = [];
      Array.prototype.slice.call(popover.querySelectorAll('img[src]')).forEach(function (img) {
        var src = String(img.getAttribute('src') || '');
        if (src.indexOf('huabu:') === 0 && !seen[src]) { seen[src] = 1; found.push(src); }
      });
      if (found.length) list = found;
    }

    if (picked.length && (!list.length || picked.length === list.length)) return picked;
    if (!list.length) return picked;

    /* ③ 自动分配 */
    var mid = currentModelId(popover);
    var ups = uploadParamsOf(mid);
    var vals = readParamsImpl(popover);
    var usable = ups.filter(function (p) { return uploadUsable(p, vals); });
    if (!usable.length) usable = ups;

    var out = [];
    for (var i = 0; i < list.length; i++) {
      var a = list[i];
      var src = (typeof a === 'string') ? a : String((a && (a.url || a.src || a.path)) || '');
      var role = (i < picked.length && picked[i]) ? picked[i] : pickRoleFor(src, usable);
      if (role) out.push(role);
    }
    return out;
  }

  /* ══════════════════ 对外 10 个方法 ══════════════════ */

  /* API 模型的 id 前缀 —— main.js:15282 靠它分流：
       if (modelId.startsWith('api:')) return runApiCanvasTask(payload);
     不带这个前缀就会被当成豆包模型，掉进 canvas/legacy 分支，
     于是报「新方法需要先选一个豆包账号」。 */
  var API_PREFIX = 'api:';

  function stripPrefix(id) {
    var s = String(id || '');
    return s.indexOf(API_PREFIX) === 0 ? s.slice(API_PREFIX.length) : s;
  }

  /* ══════════════════ 顶栏按钮绑定 ══════════════════
     提醒：index.html 里只有 <button id="apiAccessBtn">API接入</button> 这段 HTML，
     点击处理器原来写在旧脚本里（已替换）—— 必须在这里自己绑，否则按钮点不动。 */
  function wireTopButton() {
    var btn = document.getElementById('apiAccessBtn');
    if (!btn || btn.__apiWired) return;
    btn.__apiWired = true;
    btn.addEventListener('click', function (ev) {
      try { ev.stopPropagation(); } catch (e) { }
      var pop = $('apiAccessPop');
      if (!pop) { pop = buildPanel(); }
      var on = pop.classList.contains('open');
      if (on) {
        pop.classList.remove('open');
      } else {
        pop.classList.add('open');
        /* 每次打开都刷一次数据，保证看到的是最新的 */
        loadConfig().then(function () {
          if (cfgHasKey) return loadModels(true);
        }).then(function () {
          renderTabs(); renderList(); renderFoot();
        }).catch(function (e) { log('打开时刷新失败', e && e.message); });
      }
    });
    log('顶栏「API接入」按钮已绑定');
  }

  async function mount() {
    /* 先把按钮接上（不管后面数据加载成不成功，按钮必须能点） */
    wireTopButton();

    if (mounted) {
      await loadConfig();
      if (!allModels.length && cfgHasKey) await loadModels(true);
      renderTabs();
      renderList();
      renderFoot();
      return;
    }
    mounted = true;

    buildPanel();
    await loadConfig();
    if (cfgHasKey) {
      await loadModels(true);
    } else {
      setStatus('还没配置密钥 —— 填好接口地址和密钥后点保存。');
    }
    renderTabs();
    renderList();
    renderFoot();
    log('mount 完成：模型 ' + allModels.length + ' 个，已启用 ' + Object.keys(enabledSet).length + ' 个');
  }

  function modelOptions(kind) {
    var k = String(kind || '');
    var out = [];
    allModels.forEach(function (m) {
      if (!enabledSet[m.id]) return;
      if (k && m.kind !== k) return;
      var label = String(m.displayName || m.id);
      if (m.apiCallable === false) label += ' · API 未开放';
      out.push([API_PREFIX + String(m.id), label]);
    });
    if (!out.length && Object.keys(enabledSet).length) {
      Object.keys(enabledSet).forEach(function (id) {
        var m2 = findModel(id);
        if (k && m2 && m2.kind !== k) return;
        out.push([API_PREFIX + id, m2 ? String(m2.displayName || id) : id]);
      });
    }
    return out;
  }

  function modelInfo(id) {
    var m = findModel(stripPrefix(id));
    if (!m) return null;
    return {
      id: m.id,
      kind: m.kind,
      displayName: m.displayName || m.id,
      icon: m.icon || '',
      provider: m.provider || '',
      apiFormat: m.apiFormat || '',
      apiCallable: m.apiCallable !== false,
      enabled: !!enabledSet[m.id],
      available: m.available !== false,
      abilities: Array.isArray(m.abilities) ? m.abilities : [],
      price: m.price || null
    };
  }

  function isApi(id) {
    var s = String(id || '');
    if (!s) return false;
    /* 带 api: 前缀的一律算 API 模型（main.js 就是按这个前缀分流的） */
    if (s.indexOf(API_PREFIX) === 0) return true;
    var bare = stripPrefix(s);
    if (findModel(bare)) return true;
    if (enabledSet[bare]) return true;
    return false;
  }

  function readParams(popover) { return readParamsImpl(popover); }

  function readAttachmentFields(popover) { return readAttachmentFieldsImpl(popover); }

  function readUpstream(popover) {
    if (!popover || !popover.querySelector) return curUpstream || '';
    var sel = popover.querySelector('[data-api-upstream]');
    if (sel) return String(sel.value || '');
    return curUpstream || '';
  }

  function paramSummary(popover) { return paramSummaryImpl(popover); }

  function refreshAttachments(popover, attachments) { refreshAttachmentsImpl(popover, attachments); }

  function syncNodeControls(popover, kind) {
    try { syncNodeControlsImpl(popover, kind); }
    catch (e) { log('syncNodeControls 失败', e && e.message); }
  }

  /* ══════════════════ 导出 ══════════════════ */
  window.ApiAccess = {
    mount: mount,
    modelOptions: modelOptions,
    modelInfo: modelInfo,
    readParams: readParams,
    readAttachmentFields: readAttachmentFields,
    readUpstream: readUpstream,
    paramSummary: paramSummary,
    refreshAttachments: refreshAttachments,
    isApi: isApi,
    syncNodeControls: syncNodeControls
  };

  log('已加载（重写版 2026-11-18）');
})();
