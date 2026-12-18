/**
 * Offre de bienvenue −10 % sur la fiche produit (voir inc/sapi-offre-bienvenue.php).
 * Trois états : fermée, champ email ouvert, merci.
 */
(function () {
  'use strict';

  var AFFICHE_A = Date.now(); // mesure le délai de saisie : un robot poste en quelques millisecondes

  function aCookie(nom) {
    return new RegExp('(?:^|;\\s*)' + nom + '=[^;]').test(document.cookie || '');
  }
  function poserCookie(nom, valeur) {
    var d = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    document.cookie = nom + '=' + valeur + '; expires=' + d.toUTCString() + '; path=/; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
  }
  function signaler(etat) {
    document.dispatchEvent(new CustomEvent('sapi:offre', { detail: { etat: etat } }));
  }

  function init() {
    var bloc = document.querySelector('[data-offre-bienvenue]');
    if (!bloc || !window.sapiOffreBienvenue) return;
    // Déjà inscrit : rien à proposer.
    if (aCookie('sapi_offre_prise') || aCookie('sapi_pending_coupon')) return;

    var ouvrir = bloc.querySelector('[data-offre-ouvrir]');
    var form = bloc.querySelector('[data-offre-form]');
    var merci = bloc.querySelector('[data-offre-merci]');
    var champ = form.querySelector('input[type="email"]');
    var envoi = form.querySelector('button[type="submit"]');
    var erreur = form.querySelector('.offre-bienvenue__erreur');

    bloc.hidden = false;

    ouvrir.addEventListener('click', function () {
      ouvrir.setAttribute('aria-expanded', 'true');
      ouvrir.hidden = true;
      form.hidden = false;
      champ.focus();
      signaler('ouverte');
    });

    champ.addEventListener('input', function () { montrerErreur(''); });

    function montrerErreur(texte) {
      erreur.textContent = texte;
      if (texte) champ.setAttribute('aria-invalid', 'true');
      else champ.removeAttribute('aria-invalid');
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = champ.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        montrerErreur('Cette adresse email semble incomplète.');
        champ.focus();
        return;
      }
      montrerErreur('');
      envoi.disabled = true;

      var corps = new URLSearchParams();
      corps.append('action', 'sapi_offre_bienvenue');
      corps.append('email', email);
      corps.append('website', form.querySelector('input[name="website"]').value);
      corps.append('delai_ms', String(Date.now() - AFFICHE_A));

      fetch(window.sapiOffreBienvenue.ajaxUrl, { method: 'POST', credentials: 'same-origin', body: corps })
        .then(function (r) { return r.json(); })
        .then(function (json) {
          if (!json || !json.success) {
            var motif = json && json.data && json.data.message;
            montrerErreur(motif === 'invalid_email' ? 'Cette adresse email semble incorrecte.'
              : motif === 'rate_limited' ? 'Trop de tentatives. Réessayez dans une heure.'
              : 'L\'envoi n\'a pas fonctionné. Réessayez dans un instant.');
            return;
          }
          poserCookie('sapi_pending_coupon', 'BIENVENUE10');
          poserCookie('sapi_offre_prise', '1');
          form.hidden = true;
          merci.hidden = false;
          merci.focus();
          signaler('envoyee');
          // Même événement GA4 que l'ancienne popup, pour garder l'historique.
          window.dataLayer = window.dataLayer || [];
          window.dataLayer.push({ event: 'popup_email', email_action: 'submit' });
        })
        .catch(function () { montrerErreur('Connexion impossible. Réessayez dans un instant.'); })
        .then(function () { envoi.disabled = false; });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
