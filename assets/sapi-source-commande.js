/**
 * « Comment avez-vous connu l'atelier ? » — page de confirmation.
 * PHP : inc/sapi-source-commande.php
 *
 * Clic sur une réponse : jauge de 1,5 s, puis envoi. Un autre clic pendant la
 * jauge change le choix et la relance. « Autre » ouvre un champ + Envoyer.
 * Après enregistrement : « Merci, c'est noté ! » + « Modifier ».
 * GA4 : event `sapi_connu_via` poussé une seule fois, à la première réponse
 * (le serveur renvoie first=true), jamais à une modification.
 *
 * Écran d'attente (07/12/2026) : géré par le script en ligne de
 * sapi_source_commande_attente() via window.sapiAttente. Ici on arrête son
 * minuteur dès que le client commence à répondre, on dévoile la page 0,9 s
 * après une réponse enregistrée, et tout de suite sur « Passer ».
 */
(function () {
  'use strict';

  var DELAI = 1500;
  var card = document.querySelector('.thankyou-source');
  if (!card || !window.sapiSourceCommande || !window.fetch) return;

  var pills = card.querySelectorAll('.source-pill');
  var autreBox = card.querySelector('.source-autre');
  var autreInput = autreBox.querySelector('input');
  var autreOk = autreBox.querySelector('.source-autre-ok');
  var erreur = card.querySelector('.source-erreur');
  var timer = null;
  var envoiEnCours = false;
  var enAttente = null; // choix fait pendant un envoi : renvoyé juste après
  var actifInitial = card.querySelector('.source-pill.is-active');
  var enregistre = actifInitial ? actifInitial.dataset.source : null; // dernier choix confirmé par le serveur

  function enAttenteEcran() {
    return !!(window.sapiAttente && card.closest('.sapi-attente-ecran') && card.closest('.sapi-attente'));
  }
  function stopMinuteur() { if (window.sapiAttente) window.sapiAttente.stop(); }

  function activer(pill) {
    pills.forEach(function (p) {
      var on = p === pill;
      p.classList.toggle('is-active', on);
      p.classList.remove('is-pending');
      p.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function envoyer(slug) {
    if (slug === 'autre' && !autreInput.value.trim()) { autreInput.focus(); return; }
    if (envoiEnCours) { enAttente = slug; return; }
    envoiEnCours = true;
    erreur.hidden = true;

    var body = new FormData();
    body.append('action', 'sapi_source_commande');
    body.append('order_id', card.dataset.orderId);
    body.append('order_key', card.dataset.orderKey);
    body.append('source', slug);
    if (slug === 'autre') body.append('autre', autreInput.value.trim());

    fetch(window.sapiSourceCommande.ajaxUrl, { method: 'POST', body: body, credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (!res || !res.success) throw new Error('refus');
        enregistre = slug;
        if (enAttente !== null) return; // un autre choix suit : on attend sa réponse
        card.classList.add('done');
        if (enAttenteEcran()) {
          setTimeout(function () { window.sapiAttente.fin(); }, 900);
        } else {
          card.querySelector('.source-modifier').focus({ preventScroll: true });
        }
        if (res.data && res.data.first) {
          window.dataLayer = window.dataLayer || [];
          window.dataLayer.push({
            event: 'sapi_connu_via',
            connu_via: slug,
            transaction_id: res.data.transaction_id || ''
          });
        }
      })
      .catch(function () {
        // Revenir à ce qui est réellement enregistré (ou à rien)
        var ok = null;
        pills.forEach(function (p) { if (p.dataset.source === enregistre) ok = p; });
        activer(ok);
        autreBox.classList.toggle('open', enregistre === 'autre');
        erreur.hidden = false;
      })
      .then(function () {
        envoiEnCours = false;
        if (enAttente !== null) { var s = enAttente; enAttente = null; envoyer(s); }
      });
  }

  pills.forEach(function (pill) {
    pill.addEventListener('click', function () {
      stopMinuteur();
      clearTimeout(timer);
      erreur.hidden = true;
      activer(pill);
      var slug = pill.dataset.source;

      if (slug === 'autre') {
        autreBox.classList.add('open');
        autreInput.focus();
        return;
      }
      autreBox.classList.remove('open');
      void pill.offsetWidth; // relance l'animation de la jauge
      pill.classList.add('is-pending');
      timer = setTimeout(function () { envoyer(slug); }, DELAI);
    });
  });

  autreInput.addEventListener('focus', stopMinuteur);
  autreOk.addEventListener('click', function () { clearTimeout(timer); envoyer('autre'); });
  autreInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); envoyer('autre'); }
  });

  card.querySelector('.source-modifier').addEventListener('click', function () {
    card.classList.remove('done');
    var actif = card.querySelector('.source-pill.is-active');
    autreBox.classList.toggle('open', !!actif && actif.dataset.source === 'autre');
    if (actif) actif.focus();
  });
})();
