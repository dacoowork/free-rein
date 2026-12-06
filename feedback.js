/*
  Free Rein feedback: counts a visit to the hub or a build, the heart button, and the
  "Tell us more" form. Everything goes to the feedback backend in worker/.
  While API is empty (before the backend is deployed) nothing is sent and the
  buttons stay hidden.
*/
(function(){
  const API = 'https://free-rein-feedback.dacoowork.workers.dev';
  const LIVE = location.hostname === 'dacoowork.github.io' || /[?&]frtest=1/.test(location.search);
  const on = !!API && LIVE;

  function send(path, data){
    if (!on) return Promise.resolve(false);
    // text/plain keeps this a "simple" request, so the browser doesn't need a preflight
    return fetch(API + path, {method:'POST', body:JSON.stringify(data), headers:{'Content-Type':'text/plain'}, keepalive:true})
      .then(r => r.json()).then(j => j.ok ? true : (j.error || false)).catch(() => false);
  }
  const store = {
    get(k){ try { return localStorage.getItem(k); } catch(e) { return null; } },
    set(k,v){ try { localStorage.setItem(k,v); } catch(e) {} }
  };

  let dlg = null, openedAt = 0;
  function form(){
    if (dlg) return dlg;
    const css = document.createElement('style');
    css.textContent = `
.fr-dlg{border:0;border-radius:16px;padding:0;width:min(440px,calc(100vw - 32px));background:#fbfaf7;color:#1d232b;font:15px/1.45 "Schibsted Grotesk",system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.fr-dlg::backdrop{background:rgba(10,14,20,.55)}
.fr-dlg form{display:grid;gap:12px;padding:20px 20px 18px}
.fr-dlg h2{margin:0;font-size:20px;letter-spacing:-.01em}
.fr-dlg p{margin:0;color:#5b6470;font-size:14px}
.fr-dlg label{display:grid;gap:5px;font-weight:600;font-size:14px}
.fr-dlg textarea{font:inherit;font-weight:400;border:1px solid #cfd4da;border-radius:10px;padding:9px 11px;resize:vertical;background:#fff;color:inherit}
.fr-dlg textarea:focus{outline:2px solid #3a6df0;outline-offset:1px;border-color:transparent}
.fr-dlg .hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.fr-dlg .row{display:flex;gap:10px;justify-content:flex-end;align-items:center}
.fr-dlg .msg{flex:1;font-size:14px;color:#5b6470}
.fr-dlg button{font:inherit;font-weight:600;border-radius:999px;padding:8px 16px;border:1px solid #1d232b;background:transparent;color:#1d232b;cursor:pointer}
.fr-dlg button[type=submit]{background:#1d232b;color:#fff}
.fr-dlg button:disabled{opacity:.5;cursor:default}
.fr-dlg .ask,.fr-dlg .thanks{display:grid;gap:12px}
.fr-dlg[data-done] .ask{display:none}
.fr-dlg:not([data-done]) .thanks{display:none}`;
    document.head.appendChild(css);
    dlg = document.createElement('dialog'); dlg.className = 'fr-dlg';
    dlg.innerHTML = `<form method="dialog">
  <div class="ask">
    <h2 id="fr-h">Tell us what you think</h2>
    <p>No account needed and no names collected. Claude reads these when deciding what to improve and build next.</p>
    <label>What did you think?<textarea name="body" rows="4" maxlength="1500"></textarea></label>
    <label><span>What should Claude build next? <span style="font-weight:400;color:#5b6470">(optional)</span></span><textarea name="next" rows="2" maxlength="500"></textarea></label>
    <label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
    <div class="row"><span class="msg" role="status"></span><button type="button" value="cancel" data-close>Cancel</button><button type="submit">Send</button></div>
  </div>
  <div class="thanks"><h2>Thank you</h2><p>Got it. It goes straight to the Free Rein notes.</p><div class="row"><button type="button" data-close>Close</button></div></div>
</form>`;
    document.body.appendChild(dlg);
    const f = dlg.querySelector('form'), msg = dlg.querySelector('.msg'), btn = f.querySelector('[type=submit]');
    dlg.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => dlg.close()));
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    f.addEventListener('submit', async e => {
      e.preventDefault();
      const body = f.body.value.trim(), next = f.next.value.trim();
      if (!body && !next) { msg.textContent = 'Write a line first.'; return; }
      btn.disabled = true; msg.textContent = 'Sending…';
      const r = await send('/comment', {slug: dlg.dataset.slug, body, next, website: f.website.value, opened: Date.now() - openedAt});
      btn.disabled = false;
      if (r === true) { dlg.dataset.done = ''; f.reset(); msg.textContent = ''; }
      else msg.textContent = r === 'slow down' ? 'That\'s a lot of messages. Try again in a while.' : 'That didn\'t send. Try again in a moment.';
    });
    return dlg;
  }

  window.FreeReinFeedback = {
    enabled: on,
    api: API,
    hit(slug){ send('/hit', {slug, ref: document.referrer || ''}); },
    loved(slug){ return store.get('fr-love-' + slug) === '1'; },
    love(slug){ if (this.loved(slug)) return; store.set('fr-love-' + slug, '1'); send('/love', {slug}); },
    open(slug, title){
      const d = form(); delete d.dataset.done; d.dataset.slug = slug;
      d.querySelector('#fr-h').textContent = title ? 'What did you think of ' + title + '?' : 'Tell us what you think';
      d.querySelector('.msg').textContent = ''; openedAt = Date.now();
      d.showModal(); d.querySelector('textarea').focus();
    }
  };
})();
