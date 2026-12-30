










(function () {
  'use strict';

  function tuneImages(root) {
    (root || document).querySelectorAll('#world img').forEach(function (img) {
      if (!img.dataset.cpAsync) {
        img.dataset.cpAsync = '1';
        img.decoding = 'async';
      }
    });
  }

  function start() {
    /*
      不再用 IntersectionObserver 在平移时按视口暂停/恢复节点视频。
      无限画布的每次 transform 都可能令几十张卡片跨过 rootMargin，回调会
      抢占拖动帧，并且与“屏外资源也保持就绪”的要求相冲突。视频自身仍是
      metadata 预加载；图片创建时仍 eager + async 解码。
    */
    tuneImages(document);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
  window.addEventListener('load', function () { tuneImages(document); });
})();
