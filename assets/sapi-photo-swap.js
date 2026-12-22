/**
 * Sapi Photo Swap (S28 Phase 4b) — swap des photos produits par pièce
 * via lecture de sapiProject.answers.piece (+ essence dérivée).
 *
 * Surfaces ciblées :
 *  - Cards /mes-creations/ ............. <el data-piece-swap data-product-id data-piece-swap-type="ambiance" data-piece-swap-size="large">
 *  - Cards page catégorie .............. idem (taille différente "woocommerce_thumbnail")
 *  - Home featured (coup de cœur) ...... idem (type "detail")
 *  - Fiche produit positions 1+2 ....... <img data-piece-swap-slide="1|2" data-product-id> (cas spécial : 2 slides depuis le même produit)
 *
 * Pattern :
 *  - Lit sapiProject (lecture seule via window.sapiProject)
 *  - Au DOMContentLoaded + à chaque sapiProject.subscribe notification :
 *    1. Cards : groupe par (type, size), un AJAX par groupe, swap chaque img.src
 *    2. Slides fiche produit : 1 AJAX dédié (count=2), swap les 2 positions
 *  - Si pas de pièce, ou AJAX échoue, ou pièce sans photo : le rendu PHP par défaut
 *    reste affiché (progressive enhancement strict, jamais de trou).
 *
 * Échecs silencieux. Le swap est un "plus" : un échec ne casse jamais l'affichage.
 */
(function () {
  'use strict';

  var config = window.SAPI_PHOTO_SWAP || {};
  if (!config.ajaxUrl) return;

  /* La table vit dans `sapi-project.js`, source unique — c'est le seul fichier
     chargé partout où ce script tourne (sélection, catégories, accueil), là où
     `sapi-product-preselect.js` n'existe pas.
     ⚠️ Pas de repli sur une table locale : deux tables qui divergent sans que
     rien ne plante, c'est le défaut qu'on vient de supprimer. */
  function deriveEssence(answers) {
    return (window.sapiProject && window.sapiProject.styleToEssence)
      ? window.sapiProject.styleToEssence(answers)
      : '';
  }

  function fetchWithTimeout(url, timeout) {
    if (typeof AbortController === 'undefined') return fetch(url); // vieux navigateurs : pas de timeout
    var controller = new AbortController();
    var id = setTimeout(function () { controller.abort(); }, timeout || 5000);
    return fetch(url, { signal: controller.signal }).finally(function () { clearTimeout(id); });
  }

  function buildUrl(params) {
    var qs = [];
    Object.keys(params).forEach(function (k) {
      qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
    });
    return config.ajaxUrl + '?' + qs.join('&');
  }

  // Swap d'une <img> : remplace src ET RESET srcset (cf CLAUDE.md règle #9 :
  // changer src sans reset srcset → le navigateur reste sur l'ancien srcset).
  // `cadrage` = object-position de la NOUVELLE photo : il est réglé photo par
  // photo, garder celui de l'ancienne coupait le luminaire.
  function applySwap(img, url, cadrage) {
    if (!img || !url) return;
    if (!img._sapiOrigine) {
      img._sapiOrigine = { src: img.src, srcset: img.getAttribute('srcset'), cadrage: img.style.objectPosition };
    }
    img.style.objectPosition = cadrage || '';
    if (img.src === url && !img.srcset) return; // déjà à jour
    img.src = url;
    img.srcset = '';
    img.removeAttribute('srcset');
  }

  // Remet la photo posée par le serveur (pièce changée ou effacée).
  function restaurer(img) {
    var o = img && img._sapiOrigine;
    if (!o) return;
    img.src = o.src;
    if (o.srcset) img.setAttribute('srcset', o.srcset);
    img.style.objectPosition = o.cadrage || '';
    delete img._sapiOrigine;
  }

  /* Une réponse n'est appliquée que si la pièce n'a pas changé depuis la demande :
     deux changements rapides, et la plus lente des réponses gagnait. */
  var demande = 0;
  var derniereCle = '';

  /* ─────────────────────────────────────────────
     Mode 1 — Cards (1 image par produit)
     ───────────────────────────────────────────── */
  function collectCards() {
    var cards = document.querySelectorAll('[data-piece-swap]:not([data-piece-swap-slide])');
    if (!cards.length) return [];
    var out = [];
    for (var i = 0; i < cards.length; i++) {
      var el = cards[i];
      var pid = el.getAttribute('data-product-id');
      if (!pid) continue;
      out.push({
        el:   el,
        pid:  pid,
        type: el.getAttribute('data-piece-swap-type') || 'ambiance',
        size: el.getAttribute('data-piece-swap-size') || 'large',
      });
    }
    return out;
  }

  /* Pièce choisie : les modèles qui ont une photo dans cette pièce passent devant.
     L'ordre de base (`data-ordre`, posé par le serveur) est gardé dans chaque
     groupe, donc si TOUS les modèles ont une photo, on retrouve l'ordre normal.
     Seules les cartes qui portent `data-ordre` bougent : réassurance, carte
     cadeau et bouton « Affiner » restent à leur place. Accessoires à la fin. */
  function reclasser(conteneur, map) {
    if (!conteneur) return;
    var enfants = Array.prototype.slice.call(conteneur.children);
    var cartes = enfants.filter(function (el) { return el.hasAttribute('data-ordre'); });

    function groupe(el) {
      if (/(^|\s)accessoires(\s|$)/.test(el.getAttribute('data-categories') || '')) return 2;
      var urls = map[el.getAttribute('data-product-id')];
      return (urls && urls.length) ? 0 : 1;
    }
    var triees = cartes.slice().sort(function (a, b) {
      return groupe(a) - groupe(b) || a.getAttribute('data-ordre') - b.getAttribute('data-ordre');
    });
    if (!triees.some(function (el, i) { return el !== cartes[i]; })) return; // déjà bon

    var i = 0;
    enfants.forEach(function (el) {
      conteneur.appendChild(el.hasAttribute('data-ordre') ? triees[i++] : el);
    });
    // Pages de catégorie : photo à droite, puis à gauche, selon la NOUVELLE position.
    triees.forEach(function (el, n) {
      if (!el.classList.contains('sapi-showcase-card')) return;
      el.classList.toggle('showcase-left', n % 2 === 0);
      el.classList.toggle('showcase-right', n % 2 === 1);
    });
  }

  /* Pages de catégorie : classement + photo de la pièce en premier dans le
     diaporama. Si elle y était déjà plus loin, les deux photos échangent leur place. */
  function nomPhoto(url) {
    return String(url || '').split('?')[0].replace(/(-\d+x\d+|-scaled)?\.\w+$/, '');
  }
  function swapVitrine(piece, essence) {
    var grille = document.querySelector('.sapi-showcase-grid');
    if (!grille) return;
    var cartes = Array.prototype.slice.call(grille.querySelectorAll('.sapi-showcase-card[data-product-id]'));
    if (!cartes.length) return;
    var maDemande = demande;
    var url = buildUrl({
      action:   'sapi_get_piece_photos',
      piece:    piece,
      essence:  essence || '',
      type:     'ambiance',
      size:     'large',
      count:    1,
      ids:      cartes.map(function (c) { return c.getAttribute('data-product-id'); }).join(','),
    });
    fetchWithTimeout(url, 5000)
      .then(function (r) { return r.json(); })
      .then(function (map) {
        if (maDemande !== demande || !map || typeof map !== 'object') return;
        var cadrages = map._cadrages || {};
        reclasser(grille, map);
        cartes.forEach(function (c) {
          var urls = map[c.getAttribute('data-product-id')];
          var photos = c.querySelectorAll('.showcase-bg');
          Array.prototype.forEach.call(photos, restaurer);
          if (!urls || !urls.length || !photos.length) return;
          if (nomPhoto(photos[0].src) === nomPhoto(urls[0])) return;
          for (var k = 1; k < photos.length; k++) {
            if (nomPhoto(photos[k].src) === nomPhoto(urls[0])) { applySwap(photos[k], photos[0].src, photos[0].style.objectPosition); break; }
          }
          applySwap(photos[0], urls[0], cadrages[urls[0]]);
        });
      })
      .catch(function () { if (maDemande === demande) derniereCle = ''; /* ordre et photos conservés, nouvel essai au prochain changement */ });
  }

  function swapCards(piece, essence) {
    if (!piece) return; // pas de pièce → rien à faire, défaut reste
    var cards = collectCards();
    if (!cards.length) return;

    // Groupe par (type, size) → 1 AJAX par groupe
    var maDemande = demande;
    var groups = {};
    cards.forEach(function (c) {
      var key = c.type + '|' + c.size;
      if (!groups[key]) groups[key] = { type: c.type, size: c.size, cards: [] };
      groups[key].cards.push(c);
    });

    Object.keys(groups).forEach(function (key) {
      var g = groups[key];
      var ids = g.cards.map(function (c) { return c.pid; }).join(',');
      var url = buildUrl({
        action:   'sapi_get_piece_photos',
        piece:    piece,
        essence:  essence || '',
        type:     g.type,
        size:     g.size,
        count:    1,
        ids:      ids,
      });

      fetchWithTimeout(url, 5000)
        .then(function (r) { return r.json(); })
        .then(function (map) {
          if (maDemande !== demande || !map || typeof map !== 'object') return;
          var cadrages = map._cadrages || {};
          if (g.type === 'ambiance') reclasser(document.getElementById('sapi-product-grid'), map);
          g.cards.forEach(function (c) {
            var urls = map[c.pid];
            var img = c.el.querySelector('img');
            if (!img) return;
            if (!urls || !urls.length) { restaurer(img); return; } // pas de photo de la pièce → celle du serveur
            applySwap(img, urls[0], cadrages[urls[0]]);
          });
        })
        .catch(function () { if (maDemande === demande) derniereCle = ''; /* défaut conservé */ });
    });
  }

  /* ─────────────────────────────────────────────
     Mode 2 — Slides fiche produit (positions 1+2)
     ───────────────────────────────────────────── */
  function collectSlides() {
    var slides = document.querySelectorAll('[data-piece-swap-slide]');
    if (!slides.length) return null;
    // Tous les slides partagent le même product-id (fiche produit unique)
    var pid = null;
    var byPosition = {};
    for (var i = 0; i < slides.length; i++) {
      var el = slides[i];
      var slidePid = el.getAttribute('data-product-id');
      if (!slidePid) continue;
      if (!pid) pid = slidePid;
      var pos = parseInt(el.getAttribute('data-piece-swap-slide'), 10);
      if (pos >= 1 && pos <= 4) byPosition[pos] = el;
    }
    if (!pid) return null;
    var positions = Object.keys(byPosition).map(Number);
    if (!positions.length) return null;
    var maxPos = Math.max.apply(null, positions);
    return { pid: pid, byPosition: byPosition, count: maxPos };
  }

  function swapProductSlides(piece, essence) {
    if (!piece) return;
    var data = collectSlides();
    if (!data) return;

    var maDemande = demande;
    var url = buildUrl({
      action:   'sapi_get_piece_photos',
      piece:    piece,
      essence:  essence || '',
      type:     'ambiance',
      size:     'full',
      count:    data.count,
      ids:      data.pid,
    });

    fetchWithTimeout(url, 5000)
      .then(function (r) { return r.json(); })
      .then(function (map) {
        if (maDemande !== demande || !map || typeof map !== 'object') return;
        var urls = map[data.pid] || [];
        var cadrages = map._cadrages || {};
        // Swap chaque position avec l'URL correspondante (1-indexed → 0-indexed)
        Object.keys(data.byPosition).forEach(function (posStr) {
          var pos = parseInt(posStr, 10);
          var swapUrl = urls[pos - 1];
          var el = data.byPosition[pos];
          var img = el.tagName === 'IMG' ? el : el.querySelector('img');
          if (!swapUrl) { restaurer(img); return; } // moins de photos que de positions → photo du serveur
          applySwap(img, swapUrl, cadrages[swapUrl]);
        });
      })
      .catch(function () { /* silencieux */ });
  }

  /* ─────────────────────────────────────────────
     Orchestration
     ───────────────────────────────────────────── */
  function swapAll(project) {
    var answers = (project && project.answers) || {};
    var piece   = answers.piece || '';
    var essence = deriveEssence(answers);
    var cle = piece + '|' + essence;
    if (cle === derniereCle) return; // autre réponse du projet modifiée : rien à changer ici
    derniereCle = cle;
    demande++;
    if (!piece) { // pièce effacée : on revient aux photos et à l'ordre du serveur
      if (demande === 1) return; // premier passage : rien n'a encore été échangé
      Array.prototype.forEach.call(document.querySelectorAll('[data-piece-swap] img, img[data-piece-swap-slide], [data-piece-swap-slide] img, .showcase-bg'), restaurer);
      reclasser(document.getElementById('sapi-product-grid'), {});
      reclasser(document.querySelector('.sapi-showcase-grid'), {});
      return;
    }
    swapCards(piece, essence);
    swapVitrine(piece, essence);
    swapProductSlides(piece, essence);
  }

  function init() {
    // Pas d'éléments à swapper sur cette page → no-op total
    var hasCards  = !!document.querySelector('[data-piece-swap]:not([data-piece-swap-slide])');
    var hasSlides = !!document.querySelector('[data-piece-swap-slide]');
    var hasVitrine = !!document.querySelector('.sapi-showcase-card[data-product-id]');
    if (!hasCards && !hasSlides && !hasVitrine) return;

    if (!window.sapiProject) return;

    // Swap initial
    swapAll(window.sapiProject.get());

    // Re-swap si la pièce change in-session (modale fermée sans reload,
    // changement inter-onglets via storage event, etc.)
    if (typeof window.sapiProject.subscribe === 'function') {
      window.sapiProject.subscribe(function (project) {
        swapAll(project);
      });
    }
  }

  /* ⚠️ « complete », PAS « loading ». Ce fichier doit démarrer APRÈS
     `sapi-project.js`, parce que elle échange les photos d'après la pièce du projet, au chargement — or
     ce projet n'est complet qu'une fois l'adresse ingérée par `sapi-project`,
     ce qui arrive à `DOMContentLoaded`.
     Le test naïf `readyState === 'loading'` ne le garantit pas : **en
     production, Autoptimize ajoute `defer` à tous les scripts**, et dans un
     script différé `readyState` vaut déjà « interactive ». On tombait donc
     dans le `else` et `init()` partait trop tôt.
     Avec le test sur « complete », on attend `DOMContentLoaded` dans tous les
     cas sauf si la page est DÉJÀ entièrement chargée — donc en production on
     démarre à `DOMContentLoaded`, pas immédiatement. C'est bien l'effet
     recherché : ne pas confondre « le test dit complete » et « on s'exécute
     tout de suite ».
     ⚠️ Le site de test n'a PAS Autoptimize : cette classe de bug ne peut pas
     être montrée en recette. Ne pas « simplifier » ce test parce qu'il a l'air
     de marcher sur test. Explication complète dans sapi-project.js. */
  if (document.readyState === 'complete') {
    init();
  } else {
    document.addEventListener('DOMContentLoaded', init);
  }
})();
