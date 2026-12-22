/* ═══════════════════════════════════════════════════════════
   Admin Conseiller V3 — JS drill-down
   Gère l'ouverture/fermeture de la modale détail de session
   via AJAX (endpoint sapi_megafilter_get_session_detail).
   ═══════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  var config = window.SAPI_ADMIN_CONSEILLER || {};
  if (!config.ajaxUrl) return;

  var overlay = document.getElementById('sapi-drill');
  if (!overlay) return;

  var body = overlay.querySelector('.drill__body');
  var headerH2 = overlay.querySelector('.drill__header h2');
  var actionsLeft = overlay.querySelector('.drill__actions .left');
  var deleteBtn = overlay.querySelector('.delete-button');
  var currentSessionId = null;

  function openDrill(rowEl) {
    var sid = rowEl.getAttribute('data-session-id');
    if (!sid) return;
    currentSessionId = sid;
    if (body) body.innerHTML = '<div class="drill-loading">Chargement…</div>';
    if (headerH2) headerH2.textContent = 'Session ' + sid;
    if (actionsLeft) actionsLeft.innerHTML = '';
    overlay.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    var fd = new FormData();
    fd.append('action', 'sapi_megafilter_get_session_detail');
    fd.append('nonce', config.nonce || '');
    fd.append('session_id', sid);

    fetch(config.ajaxUrl, { method: 'POST', body: fd, credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (resp) {
        if (resp && resp.success && resp.data) {
          if (headerH2 && resp.data.title) headerH2.innerHTML = resp.data.title;
          if (body && resp.data.html) body.innerHTML = resp.data.html;
          if (actionsLeft && resp.data.actions_left) actionsLeft.innerHTML = resp.data.actions_left;
        } else {
          if (body) body.innerHTML = '<div class="drill-loading">Erreur de chargement.</div>';
        }
      })
      .catch(function () {
        if (body) body.innerHTML = '<div class="drill-loading">Erreur réseau.</div>';
      });
  }

  function closeDrill() {
    overlay.classList.remove('is-open');
    document.body.style.overflow = '';
    currentSessionId = null;
  }

  // Délégation : clic sur ligne du tableau
  document.addEventListener('click', function (e) {
    var row = e.target && e.target.closest ? e.target.closest('tr[data-session-id]') : null;
    if (row && !e.target.closest('a, button')) {
      openDrill(row);
      return;
    }
    // Bouton close
    if (e.target.classList && e.target.classList.contains('drill__close')) {
      closeDrill();
      return;
    }
    // Clic en dehors de la modale
    if (e.target === overlay) {
      closeDrill();
      return;
    }
  });

  // Echap
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && overlay.classList.contains('is-open')) {
      closeDrill();
    }
  });

  // Bouton supprimer
  if (deleteBtn) {
    deleteBtn.addEventListener('click', function () {
      if (!currentSessionId) return;
      if (!confirm('Supprimer cette session ?')) return;
      var fd = new FormData();
      fd.append('action', 'sapi_megafilter_delete_session');
      fd.append('nonce', config.nonce || '');
      fd.append('session_id', currentSessionId);
      fetch(config.ajaxUrl, { method: 'POST', body: fd, credentials: 'same-origin' })
        .then(function (r) { return r.json(); })
        .then(function (resp) {
          if (resp && resp.success) {
            window.location.reload();
          } else {
            alert('Erreur lors de la suppression.');
          }
        });
    });
  }
})();

/* ═══════════════════════════════════════════════════════════
   Période, filtres dans les en-têtes, recherche (18/12/2026)
   Les filtres vivent dans l'adresse (f[colonne][]=valeur) : la page se
   recharge, se partage et s'exporte avec eux. Cocher une case ne recharge
   que le tableau, pour que le menu reste ouvert.
   ═══════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var page = document.querySelector('.sapi-conseiller-admin');
  var lignes = page && page.querySelector('[data-lignes]');
  if (!lignes) return;

  var recherche = page.querySelector('[data-recherche]');
  var effacer = page.querySelector('[data-effacer]');
  var periode = page.querySelector('[data-periode]');
  var enTetes = [].slice.call(page.querySelectorAll('[data-filtre]'));
  var envoi = 0;

  function adresse() {
    var p = new URLSearchParams();
    p.set('page', 'sapi-conseiller-sessions');
    p.set('period', periode.value);
    if (recherche.value.trim()) p.set('q', recherche.value.trim());
    enTetes.forEach(function (th) {
      th.querySelectorAll('input:checked').forEach(function (c) {
        p.append('f[' + th.getAttribute('data-filtre') + '][]', c.value);
      });
    });
    return window.location.pathname + '?' + p.toString();
  }

  function rafraichir() {
    var url = adresse();
    var numero = ++envoi;
    var actifs = 0;
    enTetes.forEach(function (th) {
      var oui = !!th.querySelector('input:checked');
      th.classList.toggle('is-actif', oui);
      if (oui) actifs++;
    });
    effacer.hidden = !actifs && !recherche.value.trim();
    lignes.style.opacity = '.45';
    fetch(url, { credentials: 'same-origin' })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); })
      .then(function (html) {
        if (numero !== envoi) return; // une case cochée depuis : réponse périmée
        var doc = new DOMParser().parseFromString(html, 'text/html');
        ['[data-lignes]', '[data-pagination]', '[data-compte]'].forEach(function (sel) {
          var neuf = doc.querySelector(sel);
          if (!neuf) throw new Error('page inattendue'); // session expirée, par exemple
          page.querySelector(sel).innerHTML = neuf.innerHTML;
        });
        page.querySelector('[data-export]').href = doc.querySelector('[data-export]').getAttribute('href');
        lignes.style.opacity = '';
        window.history.replaceState({}, '', url);
      })
      .catch(function () { if (numero === envoi) window.location.assign(url); });
  }

  function fermerMenus(sauf) {
    enTetes.forEach(function (th) {
      if (th === sauf) return;
      th.querySelector('.th-filtre__menu').hidden = true;
      th.querySelector('.th-filtre__btn').setAttribute('aria-expanded', 'false');
    });
  }

  enTetes.forEach(function (th) {
    var btn = th.querySelector('.th-filtre__btn');
    var menu = th.querySelector('.th-filtre__menu');
    btn.addEventListener('click', function () {
      fermerMenus(th);
      menu.hidden = !menu.hidden;
      btn.setAttribute('aria-expanded', menu.hidden ? 'false' : 'true');
      // Près du bord droit, le menu s'ouvre vers la gauche.
      menu.classList.remove('is-droite');
      if (!menu.hidden && menu.getBoundingClientRect().right > document.documentElement.clientWidth - 12) {
        menu.classList.add('is-droite');
      }
    });
    menu.addEventListener('change', rafraichir);
  });
  document.addEventListener('click', function (e) {
    if (!e.target.closest('[data-filtre]')) fermerMenus(null);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var ouvert = enTetes.filter(function (th) { return !th.querySelector('.th-filtre__menu').hidden; })[0];
    if (!ouvert) return;
    fermerMenus(null);
    ouvert.querySelector('.th-filtre__btn').focus();
  });

  var attente = null;
  recherche.addEventListener('input', function () {
    clearTimeout(attente);
    attente = setTimeout(rafraichir, 350);
  });
  effacer.addEventListener('click', function () {
    enTetes.forEach(function (th) {
      th.querySelectorAll('input:checked').forEach(function (c) { c.checked = false; });
    });
    recherche.value = '';
    fermerMenus(null);
    rafraichir();
  });
  // La période change toute la page, elle se recharge en entier.
  periode.addEventListener('change', function () { window.location.assign(adresse()); });
})();
