// 合言葉の門：サービスワーカー用の共通部品
// 正本はこのファイル（＊アプリ開発＊\00_合言葉の門\gate\gate-sw.js）。各アプリの public\gate-sw.js はこの写し。
// 各アプリの sw.js の「いちばん上」に次の1行を書くだけで使える（アプリごとの sw.js の作りは変えない）。
//   importScripts("gate-sw.js");
//
// やること
//   1. 門を通った応答に付く通行証の期限（X-Pass-Exp）を覚えておく
//   2. 期限切れなら、キャッシュから表示しない（オンラインなら門へ、オフラインなら「ネットにつないで」の画面）
//   3. ログイン画面への転送やエラーの応答をキャッシュに残さない
// 期限の記録が一度もない（門のない公開）ときは何もしないのと同じ動きになる。
(function () {
  "use strict";
  var DB = "gate-pass", STORE = "kv", KEY = "exp";
  var EXPIRED_MARK = "X-Gate-Expired";
  var memo = null; // 期限の値（ミリ秒）。null はまだ読んでいない

  function db() {
    return new Promise(function (resolve, reject) {
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { r.result.createObjectStore(STORE); };
      r.onsuccess = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
    });
  }
  function readExp() {
    if (memo !== null) return Promise.resolve(memo);
    return db().then(function (d) {
      return new Promise(function (resolve) {
        var q = d.transaction(STORE).objectStore(STORE).get(KEY);
        q.onsuccess = function () { memo = Number(q.result || 0); resolve(memo); };
        q.onerror = function () { resolve(0); };
      });
    }).catch(function () { return 0; });
  }
  function saveExp(v) {
    if (v === memo) return;
    memo = v;
    db().then(function (d) { d.transaction(STORE, "readwrite").objectStore(STORE).put(v, KEY); }).catch(function () {});
  }
  // 期限切れか（記録がなければ false＝門のない公開）
  function expired() {
    return readExp().then(function (v) { return v > 0 && v <= Date.now(); });
  }

  function expiredResponse(isPage) {
    var h = { "Content-Type": "text/html; charset=utf-8" };
    h[EXPIRED_MARK] = "1";
    if (!isPage) return new Response("", { status: 401, headers: h });
    var html = '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>通行証の期限切れ</title></head>' +
      '<body style="font-family:system-ui,sans-serif;max-width:420px;margin:15vh auto;padding:0 20px;line-height:1.7">' +
      '<h1 style="font-size:1.2rem">通行証の期限が切れています</h1><p>インターネットにつないでから、もう一度開いてください。合言葉の入力画面が出ます。</p></body></html>';
    return new Response(html, { status: 200, headers: h });
  }

  function sameOrigin(input) {
    try { return new URL(typeof input === "string" ? input : input.url, self.location.href).origin === self.location.origin; }
    catch (e) { return false; }
  }

  // 1・2：fetch を包む
  var origFetch = self.fetch.bind(self);
  self.fetch = function (input, init) {
    var own = sameOrigin(input);
    var isPage = typeof input !== "string" && input.mode === "navigate";
    return origFetch(input, init).then(function (res) {
      var exp = own && res.headers.get("X-Pass-Exp");
      if (exp) saveExp(Number(exp));
      return res;
    }, function (err) {
      if (!own) throw err;
      return expired().then(function (x) {
        if (x) return expiredResponse(isPage);
        throw err;
      });
    });
  };

  // 2：期限切れなら、キャッシュにあっても「ない」ことにする（ネットへ取りに行かせて門を通す）
  function wrapMatch(proto) {
    var orig = proto.match;
    proto.match = function (req) {
      var self_ = this, args = arguments;
      if (!sameOrigin(req)) return orig.apply(self_, args);
      return expired().then(function (x) { return x ? undefined : orig.apply(self_, args); });
    };
  }
  wrapMatch(Cache.prototype);
  wrapMatch(CacheStorage.prototype);

  // 3：転送・エラー・期限切れ画面はキャッシュに残さない（他サイトの地図などの応答はそのまま）
  var origPut = Cache.prototype.put;
  Cache.prototype.put = function (req, res) {
    if (res && (res.type === "opaqueredirect" || res.redirected || (!res.ok && res.type !== "opaque") || res.headers.get(EXPIRED_MARK))) {
      return Promise.resolve();
    }
    return origPut.apply(this, arguments);
  };
})();
