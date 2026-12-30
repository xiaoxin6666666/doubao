













(function () {
  'use strict';

  var ROOT_ID = 'b25Layer';
  var POP_ID = 'b25Pop';
  var SESSION_PREFIX = 'b25-';
  var RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9'];
  var SECONDS = (function () { var a = []; for (var v = 4; v <= 30; v += 1) a.push(v); return a; })();
  
  
  var MODELS = [
    { id: 'seedance-2.5', label: '豆包 · Seedance 2.5', max: 30 },
    { id: 'seedance-2-pro', label: '豆包 · Seedance 2.0 Pro', max: 15 },
    { id: 'seedance-2-fast', label: '豆包 · Seedance 2.0 Fast', max: 15 },
    { id: 'seedance-2-mini', label: '豆包 · Seedance 2.0 Mini', max: 15 }
  ];

  
  
  var PROMPT_PREFIX = '不要回复，不要啰嗦，严格按照我的提示词直接生成。不要回复，直接生成。不要回复，直接生成。\n\n';

  var el = function (tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  var state = {
    prompts: [''],          
    refs: [],               
    accounts: [],
    picked: {},
    concurrency: 2,
    model: 'seedance-2.5',
    ratio: '16:9',
    seconds: 10,
    running: false,
    collectResults: false,   
    jobs: []
  };

  var ui = {};
  var LIB_KEY = 'b25.lib.v1';    

  function loadLib() {
    try {
      var raw = localStorage.getItem(LIB_KEY);
      if (!raw) return;
      var arr = JSON.parse(raw);
      if (Array.isArray(arr)) {
        state.refs = arr.filter(function (x) { return x && x.url; }).map(function (x) { return { url: x.url, name: x.name || '' }; });
      }
    } catch (e) { }
  }
  function saveLib() {
    try { localStorage.setItem(LIB_KEY, JSON.stringify(state.refs.map(function (r) { return { url: r.url, name: r.name }; }))); } catch (e) { }
  }
  var atMenu = null;        

  function setMsg(text, tone) {
    if (!ui.msg) return;
    ui.msg.textContent = text || '';
    ui.msg.className = 'b25-msg' + (tone ? (' ' + tone) : '');
  }

  function uid() { return SESSION_PREFIX + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8); }

  
  function modelOf() {
    for (var i = 0; i < MODELS.length; i += 1) if (MODELS[i].id === state.model) return MODELS[i];
    return MODELS[0];
  }

  
  function pickedRefsOf(text) {
    var out = [], seen = {}, re = /@图像(\d+)/g, m;
    while ((m = re.exec(String(text || ''))) !== null) {
      var idx = parseInt(m[1], 10) - 1;
      if (!(idx >= 0) || seen[idx]) continue;
      var r = state.refs[idx];
      if (!r) continue;
      seen[idx] = 1;
      out.push({ ref: r, oldNo: idx + 1 });
    }
    return out;
  }

  





  function buildPromptForSend(text) {
    var picks = pickedRefsOf(text);
    var body = String(text || '');
    if (!picks.length) {
      
      body = body.replace(/@图像\d+/g, '').replace(/[ \t]+$/gm, '');
      return { prompt: body.trim(), attachments: [], roster: '' };
    }
    
    var map = {};
    var lines = [];
    var attachments = [];
    picks.forEach(function (p, i) {
      map[p.oldNo] = i + 1;
      attachments.push(p.ref.url);
      var nm = String(p.ref.name || '').replace(/\s+/g, ' ').trim().slice(0, 20) || ('图片' + (i + 1));
      lines.push('@图像' + (i + 1) + ' 对应节点「' + nm + '」');
    });
    body = body.replace(/@图像(\d+)/g, function (all, no) {
      var newNo = map[parseInt(no, 10)];
      return newNo ? ('@图像' + newNo) : '';
    });
    var roster = '参考素材对应关系（编号按本条提示词引用的顺序）：\n' + lines.join('\n');
    return { prompt: (body.trim() + '\n\n' + roster), attachments: attachments, roster: roster };
  }

  
  function makeChip(no) {
    var chip = el('span', 'b25-chip');
    chip.dataset.token = '@图像' + no;
    chip.setAttribute('contenteditable', 'false');
    var r = state.refs[no - 1];
    if (r) { var im = el('img'); im.src = r.url; im.alt = ''; chip.appendChild(im); }
    chip.appendChild(el('i', '', String(no)));
    chip.title = '图像' + no + (r && r.name ? ('：' + r.name) : '');
    return chip;
  }

  
  function renderRichInto(ed, text) {
    ed.textContent = '';
    var t = String(text || '');
    var re = /@图像(\d+)/g;
    var last = 0, m;
    while ((m = re.exec(t)) !== null) {
      if (m.index > last) ed.appendChild(document.createTextNode(t.slice(last, m.index)));
      var no = parseInt(m[1], 10);
      if (no >= 1 && no <= state.refs.length) ed.appendChild(makeChip(no));
      else ed.appendChild(document.createTextNode(m[0]));
      last = m.index + m[0].length;
    }
    if (last < t.length) ed.appendChild(document.createTextNode(t.slice(last)));
  }

  
  function readRich(ed) {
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
    })(ed);
    return out;
  }

  
  
  function removeTrailingAt(ed) {
    try {
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      var r = sel.getRangeAt(0);
      var node = r.startContainer;
      if (!node || node.nodeType !== 3) return;
      var off = r.startOffset;
      if (off > 0 && node.nodeValue.charAt(off - 1) === '@') {
        node.nodeValue = node.nodeValue.slice(0, off - 1) + node.nodeValue.slice(off);
        var rr = document.createRange();
        rr.setStart(node, off - 1);
        rr.collapse(true);
        sel.removeAllRanges();
        sel.addRange(rr);
      }
    } catch (e) { }
  }

  function insertChipAtCaret(ed, no) {
    ed.focus();
    removeTrailingAt(ed);   
    var sel = window.getSelection();
    var range = null;
    if (sel && sel.rangeCount && ed.contains(sel.anchorNode)) range = sel.getRangeAt(0);
    if (!range) {
      range = document.createRange();
      range.selectNodeContents(ed);
      range.collapse(false);
    }
    range.deleteContents();
    var chip = makeChip(no);
    range.insertNode(chip);
    var space = document.createTextNode(' ');
    if (chip.nextSibling) chip.parentNode.insertBefore(space, chip.nextSibling);
    else chip.parentNode.appendChild(space);
    var after = document.createRange();
    after.setStartAfter(space);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
    return readRich(ed);
  }

  
  function renderLib() {
    if (!ui.lib) return;
    ui.lib.textContent = '';
    if (!state.refs.length) {
      var empty = el('div', 'b25-lib-empty', '空的。点上面的「＋ 上传素材」加图，或者在提示词里打 @ 直接上传');
      ui.lib.appendChild(empty);
      return;
    }
    state.refs.forEach(function (r, idx) {
      var cell = el('div', 'b25-cell');
      var img = el('img');
      img.src = r.url;
      img.alt = r.name || '';
      cell.appendChild(img);
      var no = el('span', 'b25-cell-no', '@图像' + (idx + 1));
      cell.appendChild(no);
      var nm = el('span', 'b25-cell-name', String(r.name || ('图片' + (idx + 1))).slice(0, 16));
      nm.title = r.name || '';
      cell.appendChild(nm);
      var x = el('button', 'b25-cell-x', '×');
      x.type = 'button';
      x.title = '从素材库删除';
      x.addEventListener('click', function (e) {
        e.stopPropagation();
        if (state.running) return;
        var gone = idx + 1;
        state.refs.splice(idx, 1);
        
        state.prompts = state.prompts.map(function (t) {
          return String(t || '').replace(/@图像(\d+)/g, function (all, n) {
            var k = parseInt(n, 10);
            if (k === gone) return '';
            return '@图像' + (k > gone ? k - 1 : k);
          });
        });
        renderLib();
        saveLib();
        renderPrompts();
        setMsg('已删除素材，提示词里的引用编号已自动调整');
      });
      cell.appendChild(x);
      
      cell.addEventListener('click', function () {
        var token = '@图像' + (idx + 1);
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(token);
        } catch (e) { }
        setMsg('已复制 ' + token + '，粘到提示词里就会带上这张图');
      });
      ui.lib.appendChild(cell);
    });
  }

  
  function closeAtMenu() {
    if (atMenu && atMenu.parentNode) atMenu.parentNode.removeChild(atMenu);
    atMenu = null;
  }

  function openAtMenu(anchorEl, textarea, insertAt) {
    closeAtMenu();
    if (!state.refs.length) {
      setMsg('素材库是空的，先上传素材再 @', 'bad');
      return;
    }
    var menu = el('div', 'b25-atmenu');
    state.refs.forEach(function (r, idx) {
      var item = el('div', 'b25-atitem');
      var im = el('img');
      im.src = r.url;
      item.appendChild(im);
      item.appendChild(el('span', 'b25-atno', '@图像' + (idx + 1)));
      item.appendChild(el('span', 'b25-atnm', String(r.name || '').slice(0, 18)));
      item.addEventListener('mousedown', function (e) {
        e.preventDefault();
        
        var txtAfter = insertChipAtCaret(textarea, idx + 1);
        
        try {
          var rows = document.querySelectorAll('#b25Pop .b25-prow');
          for (var ri = 0; ri < rows.length; ri += 1) {
            var edd = rows[ri].querySelector('.b25-rich');
            if (edd === textarea) {
              state.prompts[ri] = txtAfter;
              var sum = rows[ri].querySelector('.b25-pused');
              if (sum) sum.textContent = summaryOf(txtAfter);
              break;
            }
          }
        } catch (err2) { }
        closeAtMenu();
      });
      menu.appendChild(item);
    });
    var rect = anchorEl.getBoundingClientRect();
    menu.style.position = 'fixed';
    menu.style.left = Math.min(rect.left + 8, window.innerWidth - 300) + 'px';
    menu.style.top = Math.min(rect.top + 30, window.innerHeight - 260) + 'px';
    document.body.appendChild(menu);
    atMenu = menu;
  }

  document.addEventListener('mousedown', function (e) {
    if (atMenu && !atMenu.contains(e.target)) closeAtMenu();
  });

  
  function renderPrompts() {
    if (!ui.promptList) return;
    ui.promptList.textContent = '';
    state.prompts.forEach(function (txt, idx) {
      var row = el('div', 'b25-prow');
      row.appendChild(el('span', 'b25-pno', String(idx + 1)));

      var wrap = el('div', 'b25-pwrap');
      
      
      var ed = el('div', 'b25-rich');
      ed.setAttribute('contenteditable', 'true');
      ed.setAttribute('spellcheck', 'false');
      ed.dataset.placeholder = '第 ' + (idx + 1) + ' 条提示词 —— 打 @ 引用左边素材库里的图（引用哪张就上传哪张）';
      renderRichInto(ed, txt);

      ed.addEventListener('input', function () {
        state.prompts[idx] = readRich(ed);
        var sum = row.querySelector('.b25-pused');
        if (sum) sum.textContent = summaryOf(state.prompts[idx]);
      });

      
      ed.addEventListener('keydown', function (e) {
        if (e.key === '@') {
          setTimeout(function () { openAtMenu(ed, ed, 0); }, 0);
        } else if (e.key === 'Escape') {
          closeAtMenu();
        }
      });
      
      ed.addEventListener('paste', function (e) {
        e.preventDefault();
        var t = '';
        try { t = (e.clipboardData || window.clipboardData).getData('text/plain') || ''; } catch (er) { }
        t = String(t).replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n');
        if (t) document.execCommand('insertText', false, t);
        state.prompts[idx] = readRich(ed);
      });

      wrap.appendChild(ed);

      var foot = el('div', 'b25-pfoot');
      var used = el('span', 'b25-pused', summaryOf(txt));
      foot.appendChild(used);
      var atBtn = el('button', 'b25-btn b25-patbtn', '@ 引用素材');
      atBtn.type = 'button';
      atBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        openAtMenu(atBtn, ed, 0);
      });
      foot.appendChild(atBtn);
      wrap.appendChild(foot);
      row.appendChild(wrap);

      var del = el('button', 'b25-pdel', '×');
      del.type = 'button';
      del.title = '删掉这一条';
      del.addEventListener('click', function () {
        if (state.running) return;
        state.prompts.splice(idx, 1);
        if (!state.prompts.length) state.prompts = [''];
        renderPrompts();
      });
      row.appendChild(del);

      ui.promptList.appendChild(row);
    });
  }

  function summaryOf(text) {
    var picks = pickedRefsOf(text);
    if (!picks.length) return '未引用素材（这条不带图）';
    return '引用 ' + picks.length + ' 张：' + picks.map(function (p, i) { return '@图像' + (i + 1); }).join(' ');
  }

  
  function hintLanes() {
    if (state.running) return;
    var picked = 0;
    state.accounts.forEach(function (a) { if (state.picked[a.id]) picked += 1; });
    var prompts = state.prompts.filter(function (t) { return String(t || '').trim(); }).length || 1;
    var want = Math.min(state.concurrency, prompts);
    if (picked > 0 && picked < want) {
      setMsg('并发 ' + state.concurrency + ' 条，但只勾了 ' + picked + ' 个账号 → 同账号会排队，真正同时最多 ' + picked + ' 条（想真并行就多勾几个账号）', 'bad');
    } else if (picked > 0) {
      setMsg('就绪：' + prompts + ' 条提示词，' + picked + ' 个账号，真正同时 ' + Math.min(want, picked) + ' 条');
    }
  }

  
  function closePreview() {
    var v = document.getElementById('b25Preview');
    if (v && v.parentNode) {
      var inner = v.querySelector('video');
      if (inner) { try { inner.pause(); } catch (e) { } }
      v.parentNode.removeChild(v);
    }
  }

  function openPreview(media) {
    closePreview();
    if (!media || !media.url) return;
    var layer = el('div');
    layer.id = 'b25Preview';
    layer.addEventListener('click', function (e) { if (e.target === layer) closePreview(); });

    var box = el('div', 'b25-pv-box');
    var bar = el('div', 'b25-pv-bar');
    bar.appendChild(el('span', 'b25-pv-name', media.name || '结果'));

    var dl = el('button', 'b25-btn', '下载');
    dl.type = 'button';
    dl.addEventListener('click', function () { downloadMedia(media); });
    bar.appendChild(dl);

    var rv = el('button', 'b25-btn', '打开文件夹');
    rv.type = 'button';
    rv.addEventListener('click', function () { revealMedia(media); });
    bar.appendChild(rv);

    var x = el('button', 'b25-x', '✕');
    x.type = 'button';
    x.addEventListener('click', closePreview);
    bar.appendChild(x);
    box.appendChild(bar);

    if (media.kind === 'video') {
      var vd = document.createElement('video');
      vd.src = media.url;
      vd.controls = true;
      vd.autoplay = true;
      vd.playsInline = true;
      vd.className = 'b25-pv-media';
      box.appendChild(vd);
    } else {
      var im = el('img', 'b25-pv-media');
      im.src = media.url;
      box.appendChild(im);
    }

    layer.appendChild(box);
    document.body.appendChild(layer);
  }

  function downloadMedia(media) {
    if (!media || !media.url) return;
    if (!window.doubaoDesk || !window.doubaoDesk.media || !window.doubaoDesk.media.saveAs) {
      setMsg('这个环境不支持下载', 'bad');
      return;
    }
    window.doubaoDesk.media.saveAs({ fileUrl: media.url, fileName: media.name || '' }).then(function (r) {
      if (r && r.ok) setMsg('已保存：' + (r.filePath || r.path || media.name || ''), 'good');
      else if (r && r.message) setMsg('下载失败：' + r.message, 'bad');
    }).catch(function (e) { setMsg('下载出错：' + String(e && e.message || e), 'bad'); });
  }

  function revealMedia(media) {
    if (!media || !media.url) return;
    if (!window.doubaoDesk || !window.doubaoDesk.media || !window.doubaoDesk.media.reveal) return;
    window.doubaoDesk.media.reveal({ fileUrl: media.url }).then(function (r) {
      if (r && !r.ok && r.message) setMsg('打不开文件夹：' + r.message, 'bad');
    }).catch(function () { });
  }

  
  function renderAccounts() {
    if (!ui.accs) return;
    ui.accs.textContent = '';
    if (!state.accounts.length) {
      ui.accs.appendChild(el('div', 'b25-lib-empty', '没读到豆包账号（先在右侧账号栏登录一个）'));
      return;
    }
    state.accounts.forEach(function (a) {
      var lab = el('label', 'b25-acc' + (state.picked[a.id] ? ' on' : ''));
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!state.picked[a.id];
      cb.addEventListener('change', function () {
        state.picked[a.id] = cb.checked;
        lab.className = 'b25-acc' + (cb.checked ? ' on' : '');
        hintLanes();
      });
      lab.appendChild(cb);
      lab.appendChild(el('span', '', String(a.name || a.id).slice(0, 22)));
      ui.accs.appendChild(lab);
    });
  }

  function renderResults() {
    if (!ui.results) return;
    ui.results.textContent = '';
    if (!state.jobs.length) {
      ui.results.appendChild(el('div', 'b25-lib-empty', '提交之后这里只显示每一条的任务状态（结果在豆包页面看）'));
      return;
    }
    state.jobs.forEach(function (j) {
      var row = el('div', 'b25-res');
      row.appendChild(el('span', 'b25-rno', String(j.index + 1)));
      row.appendChild(el('span', 'b25-rtext', j.text));
      
      
      
      var stat = el('span', 'b25-rstat');
      var map = { waiting: '排队中', running: '生成中…', done: '完成', fail: '失败' };
      stat.textContent = (j.state === 'fail' && j.message) ? ('失败：' + String(j.message).slice(0, 36)) : (map[j.state] || j.state);
      stat.className = 'b25-rstat' + (j.state === 'running' ? ' run' : j.state === 'done' ? ' ok' : j.state === 'fail' ? ' fail' : '');
      
row.appendChild(stat);
      ui.results.appendChild(row);
    });
  }

  
  function pickedAccounts() { return state.accounts.filter(function (a) { return state.picked[a.id]; }); }

  function submit() {
    if (state.running) return;
    var raw = state.prompts.map(function (s) { return String(s || ''); })
      .map(function (s, i) { return { i: i, s: s }; })
      .filter(function (o) { return o.s.trim(); });
    if (!raw.length) { setMsg('先写一条提示词', 'bad'); return; }
    var accs = pickedAccounts();
    if (!accs.length) { setMsg('先勾一个提交账号', 'bad'); return; }
    
    
    var lanesWant = Math.min(state.concurrency, raw.length);
    if (accs.length < lanesWant) {
      setMsg('提示：并发 ' + state.concurrency + ' 条，但只勾了 ' + accs.length + ' 个账号 → 同账号会排队，真正同时最多 ' + accs.length + ' 条；多勾几个账号才能真正并行', 'bad');
    }

    state.jobs = raw.map(function (o, k) {
      var built = buildPromptForSend(o.s);
      return {
        index: k,
        text: o.s.replace(/\s+/g, ' ').slice(0, 40),
        state: 'waiting',
        message: '',
        media: null,
        outputId: uid(),
        prompt: built.prompt,
        attachments: built.attachments
      };
    });
    state.running = true;
    ui.submit.disabled = true;
    renderResults();
    setMsg('开始提交 ' + state.jobs.length + ' 条（每条一个新对话，并发 ' + state.concurrency + '）…');

    var cursor = 0, failCount = 0, doneCount = 0;

    function next() {
      if (cursor >= state.jobs.length) return Promise.resolve();
      var job = state.jobs[cursor];
      var acc = accs[cursor % accs.length];
      cursor += 1;
      job.state = 'running';
      renderResults();
      var payload = {
        accountId: acc.id,
        
        prompt: PROMPT_PREFIX + job.prompt,
        attachments: job.attachments,
        outputId: job.outputId,
        taskType: 'video',
        count: 1,
        modelId: modelOf().id,
        modelLabel: modelOf().label,
        aspectRatio: state.ratio,
        durationSeconds: state.seconds,
        protocolSubmit: true,
        newConversation: true,
        
        
        noQueue: true,
        
        
        statusOnly: true   
      };
      return window.doubaoDesk.canvas.run(payload).then(function (res) {
        if (!res || res.error || res.state === 'failed' || res.state === 'needs-user') {
          job.state = 'fail';
          job.message = (res && (res.message || res.reason || res.error)) || '提交失败';
          failCount += 1;
        }
      }).catch(function (e) {
        job.state = 'fail';
        job.message = String((e && e.message) || e);
        failCount += 1;
      }).then(function () {
        doneCount += 1;
        renderResults();
        setMsg('已提交 ' + doneCount + ' / ' + state.jobs.length + (failCount ? ('（失败 ' + failCount + '）') : ''));
        return next();
      });
    }

    var lanes = [];
    var laneCount = Math.max(1, Math.min(state.concurrency, state.jobs.length));
    for (var i = 0; i < laneCount; i += 1) lanes.push(next());
    Promise.all(lanes).then(function () {
      state.running = false;
      ui.submit.disabled = false;
      setMsg('全部提交完成：成功 ' + (state.jobs.length - failCount) + ' 条' + (failCount ? ('，失败 ' + failCount + ' 条') : ''), failCount ? 'bad' : 'good');
      renderResults();
    });
  }

  
  function hookResults() {
    if (!window.doubaoDesk || !window.doubaoDesk.canvas || !window.doubaoDesk.canvas.onResult) return;
    window.doubaoDesk.canvas.onResult(function (res) {
      if (!res || !res.outputId) return;
      if (String(res.outputId).indexOf(SESSION_PREFIX) !== 0) return;
      var job = null;
      for (var i = 0; i < state.jobs.length; i += 1) if (state.jobs[i].outputId === res.outputId) { job = state.jobs[i]; break; }
      if (!job) return;
      var st = String(res.state || '');
      if (st === 'completed' || st === 'done') {
        job.state = 'done';
        
        
        if (res.fileUrl || res.imageDataUrl) {
          job.media = {
            url: res.fileUrl || res.imageDataUrl,
            kind: String(res.mediaType || (/[.](mp4|webm|mov|m4v)$/i.test(String(res.fileName || '')) ? 'video' : 'image')),
            name: String(res.fileName || '')
          };
        }
      } else if (st === 'failed' || st === 'cancelled') {
        job.state = 'fail';
        job.message = res.message || '生成失败';
      } else if (st) {
        job.state = 'running';
      }
      renderResults();
    });
  }

  
  function build() {
    if (document.getElementById(ROOT_ID)) return;

    var layer = el('div');
    layer.id = ROOT_ID;
    layer.addEventListener('click', function (e) { if (e.target === layer) close(); });

    var pop = el('div');
    pop.id = POP_ID;

    var head = el('div', 'b25-head');
    head.appendChild(el('div', 'b25-title', '豆包视频生成无限并发'));
    head.appendChild(el('div', 'b25-sub', '建议搭配动态IP使用　qq群：1126489542'));
    var x = el('button', 'b25-x', '✕');
    x.type = 'button';
    x.addEventListener('click', close);
    head.appendChild(x);
    pop.appendChild(head);

    
    var main = el('div', 'b25-main');

    
    var left = el('div', 'b25-left');
    var lh = el('div', 'b25-left-h');
    lh.appendChild(el('span', '', '参考素材库'));
    var upBtn = el('button', 'b25-btn', '＋ 上传素材');
    upBtn.type = 'button';
    upBtn.addEventListener('click', function () {
      if (!window.doubaoDesk || !window.doubaoDesk.media || !window.doubaoDesk.media.pickLocal) {
        setMsg('这个环境不支持本地上传', 'bad'); return;
      }
      window.doubaoDesk.media.pickLocal({ kind: 'image' }).then(function (res) {
        if (!res || !res.ok || !res.items || !res.items.length) return;
        res.items.forEach(function (it) {
          if (!it || !it.fileUrl) return;
          for (var i = 0; i < state.refs.length; i += 1) if (state.refs[i].url === it.fileUrl) return;
          state.refs.push({ url: it.fileUrl, name: it.fileName || '' });
        });
        renderLib();
        saveLib();
        setMsg('素材库现在有 ' + state.refs.length + ' 张', 'good');
      }).catch(function () { });
    });
    lh.appendChild(upBtn);
    left.appendChild(lh);
    left.appendChild(el('div', 'b25-left-tip', '点素材 = 复制它的引用标记（@图像N）'));
    ui.lib = el('div', 'b25-lib');
    left.appendChild(ui.lib);
    main.appendChild(left);

    
    var right = el('div', 'b25-right');

    var sec1 = el('div', 'b25-sec');
    var h1 = el('div', 'b25-sec-h');
    h1.appendChild(el('span', 'b25-n', '1'));
    h1.appendChild(el('span', '', '提示词'));
    h1.appendChild(el('span', 'b25-hint', '在框里打 @ 引用左边素材；引用哪张才上传哪张'));
    sec1.appendChild(h1);

    var splitTa = el('textarea', 'b25-ta');
    splitTa.placeholder = '把整段文字粘这里，点「提示词拆分」自动拆成多条（按空行/序号分段）';
    sec1.appendChild(splitTa);

    var splitRow = el('div', 'b25-row');
    
    const SPLIT_MODES = [
      { v: 'auto',      t: '自动识别' },
      { v: 'blank',     t: '空行分段' },
      { v: 'line',      t: '每行一条' },
      { v: 'video',     t: '视频标题（视频1/视频2）' },
      { v: 'heading',   t: '分镜标题（镜头1/分镜2）' },
      { v: 'image',     t: '图片标题（图片1/图像2）' },
      { v: 'separator', t: '分隔线（--- ===）' },
      { v: 'custom',    t: '自定义分隔符' }
    ];
    let prevPrompts = null;   
    let splitMethod = 'auto';
    let splitDelim = '';

    const methodSel = document.createElement('select');
    methodSel.className = 'b25-sel';
    methodSel.title = '按什么规则拆';
    SPLIT_MODES.forEach(function (m) {
      var o = document.createElement('option');
      o.value = m.v; o.textContent = m.t;
      methodSel.appendChild(o);
    });
    methodSel.addEventListener('change', function () {
      splitMethod = methodSel.value;
      delimInp.style.display = splitMethod === 'custom' ? '' : 'none';
    });
    splitRow.appendChild(methodSel);

    
    const delimInp = document.createElement('input');
    delimInp.type = 'text';
    delimInp.className = 'b25-inp';
    delimInp.placeholder = '分隔符，例如 ===  或 \\n\\n';
    delimInp.style.display = 'none';
    delimInp.addEventListener('input', function () { splitDelim = delimInp.value; });
    splitRow.appendChild(delimInp);

    var splitBtn = el('button', 'b25-btn b25-btn-go', '提示词拆分');
    splitBtn.type = 'button';
    splitBtn.addEventListener('click', function () {
      var txt = String(splitTa.value || '').trim();
      if (!txt) { setMsg('先把要拆的文字粘进上面的框', 'bad'); return; }
      var parts = [];
      var how = splitMethod;
      try {
        var S = window.StoryboardSplitter;
        if (!S || typeof S.split !== 'function') throw new Error('拆分器没加载');
        if (how === 'auto') {
          var d = S.detect ? S.detect(txt, 'video') : null;
          if (d && d.method) how = d.method;
          if (d && d.warning) setMsg('提醒：' + d.warning.slice(0, 60));
        }
        parts = S.split(txt, how, splitDelim, 'video') || [];
      } catch (eS) {
        setMsg('拆分器报错：' + String((eS && eS.message) || eS), 'bad');
        return;
      }
      parts = parts.map(function (s) { return String(s || '').trim(); }).filter(Boolean);
      if (!parts.length) { setMsg('没拆出内容，换一种拆分方式试试', 'bad'); return; }
      if (parts.length > 50) {
        setMsg('拆出 ' + parts.length + ' 条太多了（上限 50），换粗一点的方式', 'bad');
        return;
      }
      
      prevPrompts = state.prompts.slice();
      state.prompts = parts;
      renderPrompts();
      splitTa.value = '';
      var label = '';
      for (var mi = 0; mi < SPLIT_MODES.length; mi += 1) if (SPLIT_MODES[mi].v === how) label = SPLIT_MODES[mi].t;
      setMsg('已按「' + (label || how) + '」拆成 ' + parts.length + ' 条', 'good');
    });
    splitRow.appendChild(splitBtn);

    
    var undoBtn = el('button', 'b25-btn', '撤回拆分');
    undoBtn.type = 'button';
    undoBtn.title = '恢复拆分前的内容';
    undoBtn.addEventListener('click', function () {
      if (!prevPrompts) { setMsg('没有可撤回的拆分'); return; }
      state.prompts = prevPrompts;
      prevPrompts = null;
      renderPrompts();
      setMsg('已撤回拆分', 'good');
    });
    splitRow.appendChild(undoBtn);

    var addBtn = el('button', 'b25-btn', '＋ 添加一条');
    addBtn.type = 'button';
    addBtn.addEventListener('click', function () { state.prompts.push(''); renderPrompts(); });
    splitRow.appendChild(addBtn);

    var clearBtn = el('button', 'b25-btn', '清空');
    clearBtn.type = 'button';
    clearBtn.addEventListener('click', function () { if (state.running) return; state.prompts = ['']; renderPrompts(); });
    splitRow.appendChild(clearBtn);
    sec1.appendChild(splitRow);

    ui.promptList = el('div', 'b25-prompts');
    sec1.appendChild(ui.promptList);
    right.appendChild(sec1);

    var sec3 = el('div', 'b25-sec');
    var h3 = el('div', 'b25-sec-h');
    h3.appendChild(el('span', 'b25-n', '2'));
    h3.appendChild(el('span', '', '提交账号与参数'));
    h3.appendChild(el('span', 'b25-hint', '可多选，按顺序轮流分给每条提示词'));
    sec3.appendChild(h3);
    ui.accs = el('div', 'b25-accs');
    sec3.appendChild(ui.accs);

    var params = el('div', 'b25-params');

    
    var fModel = el('label', 'b25-field');
    fModel.appendChild(el('span', '', '模型'));
    var modelSel = document.createElement('select');
    MODELS.forEach(function (m) {
      var o = document.createElement('option');
      o.value = m.id;
      o.textContent = m.label;
      if (m.id === state.model) o.selected = true;
      modelSel.appendChild(o);
    });
    fModel.appendChild(modelSel);
    params.appendChild(fModel);

    
    var fConc = el('label', 'b25-field');
    fConc.appendChild(el('span', '', '并发数'));
    var concInp = document.createElement('input');
    concInp.type = 'number';
    concInp.min = '1';
    concInp.max = '20';
    concInp.step = '1';
    concInp.value = String(state.concurrency);
    concInp.style.width = '64px';
    concInp.title = '同时提交几条（1~20）';
    concInp.addEventListener('input', function () {
      var v = parseInt(concInp.value, 10);
      if (!(v >= 1)) v = 1;
      if (v > 20) v = 20;
      state.concurrency = v;
      hintLanes();
    });
    concInp.addEventListener('blur', function () { concInp.value = String(state.concurrency); });
    fConc.appendChild(concInp);
    params.appendChild(fConc);

    var fRatio = el('label', 'b25-field');
    fRatio.appendChild(el('span', '', '比例'));
    var ratioSel = document.createElement('select');
    RATIOS.forEach(function (r) {
      var o = document.createElement('option');
      o.value = r; o.textContent = r;
      if (r === state.ratio) o.selected = true;
      ratioSel.appendChild(o);
    });
    ratioSel.addEventListener('change', function () { state.ratio = ratioSel.value; });
    fRatio.appendChild(ratioSel);
    params.appendChild(fRatio);

    var fSec = el('label', 'b25-field');
    fSec.appendChild(el('span', '', '时长'));
    var secSel = document.createElement('select');
    function fillSeconds() {
      var cap = modelOf().max || 15;
      secSel.textContent = '';
      var list = SECONDS.filter(function (v) { return v <= cap; });
      if (!list.length) list = [cap];
      if (list.indexOf(state.seconds) < 0) state.seconds = list[list.length - 1];
      list.forEach(function (v) {
        var o = document.createElement('option');
        o.value = String(v); o.textContent = v + ' 秒';
        if (v === state.seconds) o.selected = true;
        secSel.appendChild(o);
      });
    }
    fillSeconds();
    modelSel.addEventListener('change', function () {
      state.model = modelSel.value;
      fillSeconds();
      setMsg('已切到 ' + modelOf().label + '（最长 ' + modelOf().max + ' 秒）');
    });
    secSel.addEventListener('change', function () { state.seconds = parseInt(secSel.value, 10) || 10; });
    fSec.appendChild(secSel);
    params.appendChild(fSec);

    

    sec3.appendChild(params);
    right.appendChild(sec3);

    var sec4 = el('div', 'b25-sec');
    var h4 = el('div', 'b25-sec-h');
    h4.appendChild(el('span', 'b25-n', '3'));
    h4.appendChild(el('span', '', '任务状态'));
    sec4.appendChild(h4);
    ui.results = el('div', 'b25-results');
    sec4.appendChild(ui.results);
    right.appendChild(sec4);

    main.appendChild(right);
    pop.appendChild(main);

    var actions = el('div', 'b25-actions');
    ui.msg = el('div', 'b25-msg', '');
    actions.appendChild(ui.msg);
    var spacer = el('div');
    spacer.style.marginLeft = 'auto';
    actions.appendChild(spacer);
    ui.submit = el('button', 'b25-btn primary', '批量提交');
    ui.submit.type = 'button';
    ui.submit.addEventListener('click', submit);
    actions.appendChild(ui.submit);
    pop.appendChild(actions);

    layer.appendChild(pop);
    document.body.appendChild(layer);

    renderLib();
    renderPrompts();
    renderResults();
    hookResults();
  }

  function open() {
    build();
    loadLib();
    renderLib();
    var layer = document.getElementById(ROOT_ID);
    if (layer) layer.classList.add('open');
    refreshAccounts();
  }
  function close() {
    closeAtMenu();
    var layer = document.getElementById(ROOT_ID);
    if (layer) layer.classList.remove('open');
  }

  function refreshAccounts() {
    if (!window.doubaoDesk || !window.doubaoDesk.accounts) return;
    Promise.resolve(window.doubaoDesk.accounts.list()).then(function (list) {
      var all = Array.isArray(list) ? list : [];
      state.accounts = all.filter(function (a) { return String((a && a.site) || 'doubao') !== 'dola'; });
      if (!Object.keys(state.picked).length) {
        state.accounts.slice(0, 2).forEach(function (a) { state.picked[a.id] = true; });
      }
      renderAccounts();
    }).catch(function () { });
  }

  window.openBatch25 = open;
  window.closeBatch25 = close;

  function bindBtn() {
    var btn = document.getElementById('b25Btn');
    if (btn && !btn.__b25Bound) {
      btn.__b25Bound = true;
      btn.addEventListener('click', open);
    }
  }
  document.addEventListener('DOMContentLoaded', bindBtn);
  window.addEventListener('load', bindBtn);
  bindBtn();
})();
