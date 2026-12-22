/**
 * Sapi Help Pill — la pill de Robin sur la fiche produit.
 *
 * TROIS ÉTATS (25/11/2026, maquette conseiller-fin-et-pastille) :
 *   - pas de projet, ou pas de recommandation sur ce produit :
 *     « Je t'aide à choisir la bonne version » ;
 *   - projet + CHAQUE menu de variation sur la valeur recommandée :
 *     « Idéal pour ton bureau », fond blanc + coche verte (.is-ideal) ;
 *   - projet + une option s'en écarte : « Ma recommandation pour ton bureau »,
 *     fond sombre, sans coche, avec un petit bouton « Appliquer » (.is-reco)
 *     qui remet la variante recommandée sans ouvrir la modale.
 *   Le clic sur la pastille DÉPLIE L'AIDE RAPIDE juste dessous, dans les trois
 *   états (20/12/2026, maquette « Projet personnalisé par mail ») : deux
 *   questions en un clic chacune, puis la bonne version est sélectionnée. Ni
 *   modale, ni IA, ni email : c'est la seule aide donnée sans email au-delà de
 *   la pièce.
 *   Les classes sont posées sur l'enveloppe [data-help-pill-wrap].
 *   « ton bureau » vient de SAPI_PROJECT.possessifs (repli : « ton projet »).
 *
 * C'est un message d'ÉTAT, pas d'action. Conséquence voulue par Robin le
 * 26/08 : la pill REVIENT si le visiteur s'éloigne puis retombe sur la version
 * recommandée. Il n'y a donc aucun verrou, aucun historique — juste une
 * comparaison, refaite à chaque changement.
 *
 * ⚠️ CE FICHIER A DÉJÀ ÉTÉ ÉCRIT DEUX FOIS AUTREMENT. Ce qui suit dit pourquoi,
 * pour que personne ne refasse le chemin.
 *
 * 1. Il a d'abord DEVINÉ la recommandation, en observant les événements émis
 *    par `sapi-product-preselect.js` et en séparant l'humain du code avec
 *    `event.isTrusted`. Deux raisons de l'abandonner, les deux mesurées sur la
 *    page réelle :
 *      • quand la valeur est déjà la bonne, la présélection n'écrit rien et
 *        n'émet rien : il n'y avait donc RIEN à observer, et la pill se taisait
 *        devant la recommandation affichée à l'écran ;
 *      • `isTrusted` ne sépare pas ce qu'on croit. Le bouton radio du plugin de
 *        pastilles émet un `change` natif ET trusted même déclenché par script,
 *        tandis que la pastille image n'émet aucun `change` du tout. Deux
 *        attributs de la même page, deux comportements opposés.
 *    Elle affirmait aussi le faux : ne connaissant qu'un historique et jamais
 *    l'écran, elle restait allumée sur une version qui n'était plus la sienne.
 *
 * 2. C'est maintenant `sapi-product-preselect.js` qui DÉCLARE sa
 *    recommandation, dans `data-sapi-recommandation` sur le formulaire. On la
 *    lit, on compare, c'est tout.
 *
 * ⚠️ LE DÉCLENCHEUR EST `found_variation` / `reset_data`, en jQuery, SUR LE
 * FORMULAIRE. WooCommerce émet toujours l'un des deux à chaque changement
 * d'attribut, 4 à 12 ms après le geste, les menus déjà à jour. Ça couvre
 * indifféremment le plugin de pastilles, les menus natifs, le lien « Effacer »
 * et les écritures de la présélection — une seule porte au lieu de trois.
 * Ce motif tourne DÉJÀ sur cette page (single-product.php) pour le prix, la
 * photo et la barre collante : la pill parle la même langue que le reste.
 * Écouter SUR LE FORMULAIRE, pas sur `document` : ce sont des événements
 * jQuery, invisibles d'un `addEventListener` natif, et c'est le formulaire qui
 * les émet. (Ils remontent bien jusqu'à `document` côté jQuery — le plugin de
 * pastilles s'en sert d'ailleurs — mais écouter à la source évite d'attraper un
 * autre formulaire de variation le jour où la page en portera deux.)
 */
(function () {
  'use strict';

  /* « ton bureau », « ta chambre »… : la table partagée avec PHP, jamais recopiée ici. */
  function possessifProjet() {
    try {
      var piece = window.sapiProject && window.sapiProject.getAnswer ? window.sapiProject.getAnswer('piece') : null;
      var table = (window.SAPI_PROJECT || {}).possessifs || {};
      return (piece && table[piece]) || 'ton projet';
    } catch (e) { return 'ton projet'; }
  }

  /* ═══ L'AIDE RAPIDE ═══════════════════════════════════════════════════
     Les réponses sont celles du questionnaire commun (`taille`,
     `hauteur`, `style`) : c'est sapi-product-preselect.js qui choisit
     la version, avec les mêmes règles qu'avant. On ne pose une question que si
     ce luminaire a vraiment le choix. */
  var QUESTIONS = {
    taille: { titre: 'Ta pièce est plutôt…', choix: [
      ['petite', 'Petite', 'moins de 12 m²'], ['moyenne', 'Moyenne', '12 à 25 m²'], ['grande', 'Grande', 'plus de 25 m²']] },
    // Couloir / Escalier : la taille vient de la hauteur (voir tailleIntention).
    hauteur: { titre: 'Là où tu l’accroches, ton plafond est à…', choix: [
      ['standard', 'Moins de 2,50 m', ''], ['confortable', '2,50 à 3 m', ''], ['haute', 'Plus de 3 m', '']] },
    style: { titre: 'Et ton intérieur ?', seul: 'Ton intérieur est plutôt…', choix: [
      ['moderne', 'Moderne', 'tons clairs'], ['ancien', 'Ancien', 'pierre, bois, tons chauds']] }
  };

  function aideRapide(pill) {
    var boite = document.querySelector('[data-aide-rapide]');
    var form  = document.querySelector('form.variations_form');
    if (!boite || !form) return;

    function options(noms) {
      var s = null;
      noms.some(function (n) { s = form.querySelector('select[name^="attribute_pa_' + n + '"]'); return !!s; });
      return s ? [].slice.call(s.options).filter(function (o) { return o.value; }) : [];
    }
    function projet() {
      try { return (window.sapiProject && window.sapiProject.get().answers) || {}; } catch (e) { return {}; }
    }
    function aPoser() {
      var q = [];
      if (options(['taille', 'format']).length > 1) {
        if (projet().piece !== 'escalier') q.push('taille');
        // La hauteur n'a de sens que pour une suspension.
        else if (boite.hasAttribute('data-suspension')) q.push('hauteur');
      }
      if (options(['materiau', 'essence']).length > 1) q.push('style');
      return q;
    }
    // Un seul format, une seule essence : il n'y a rien à choisir, donc rien à aider.
    if (!aPoser().length) {
      var wrap = pill.closest('[data-help-pill-wrap]');
      if (wrap) wrap.hidden = true;
      return;
    }

    var reponses = {};
    function suivi(detail) { document.dispatchEvent(new CustomEvent('sapi:aide-rapide', { detail: detail })); }

    function el(tag, classe, texte) {
      var e = document.createElement(tag);
      if (classe) e.className = classe;
      if (texte) e.textContent = texte;
      return e;
    }

    /* Les deux questions ensemble, la réponse dessous : on voit tout, on change
       d'avis d'un clic. La version est posée dès que tout est répondu. */
    var recu = null;
    function dessiner() {
      boite.innerHTML = '';
      aPoser().forEach(function (id, i) {
        suivi({ question: id });
        var q = QUESTIONS[id];
        boite.appendChild(el('p', 'aide-rapide__titre', (i === 0 && q.seul) || q.titre));
        var cases = el('div', 'aide-rapide__choix');
        q.choix.forEach(function (c) {
          var b = el('button', 'aide-rapide__case');
          b.type = 'button';
          marquer(b, reponses[id] === c[0]);
          b.appendChild(el('span', 'aide-rapide__nom', c[1]));
          if (c[2]) b.appendChild(el('span', 'aide-rapide__sous', c[2]));
          b.addEventListener('click', function () {
            reponses[id] = c[0];
            [].slice.call(cases.children).forEach(function (autre) { marquer(autre, autre === b); });
            if (posees.every(function (k) { return !!reponses[k]; })) appliquer();
          });
          cases.appendChild(b);
        });
        boite.appendChild(cases);
      });
      recu = el('p', 'aide-rapide__resultat');
      recu.setAttribute('role', 'status');
      boite.appendChild(recu);
    }
    function marquer(b, oui) {
      b.classList.toggle('is-selected', oui);
      b.setAttribute('aria-pressed', oui ? 'true' : 'false');
    }

    var attente = null;
    function appliquer() {
      var tous = {};
      var avant = projet();
      var aGarder = {};
      Object.keys(avant).forEach(function (k) { tous[k] = avant[k]; });
      Object.keys(reponses).forEach(function (k) { tous[k] = reponses[k]; aGarder[k] = reponses[k]; });
      if (aGarder.hauteur) {
        /* Une hauteur ne vaut qu'au plafond. Emplacement inconnu : cette suspension
           le donne. Projet au mur ou sur prise : elle ne sert qu'à cette fiche. */
        if (!avant.sortie) aGarder.sortie = 'plafond';
        else if (avant.sortie !== 'plafond') delete aGarder.hauteur;
      }
      if (avant.piece === 'escalier' && !boite.hasAttribute('data-suspension')) {
        // Pas une suspension : la taille « au mur ou sur prise » du réglage de Robin.
        delete tous.hauteur;
        if (!tous.sortie) tous.sortie = 'mur';
      }
      /* Mémorisé comme le reste du projet : les autres fiches présélectionnent
         la même taille et la même essence. */
      if (window.sapiProject) window.sapiProject.update(aGarder, {});
      document.dispatchEvent(new CustomEvent('sapi:apply-product-selection', { detail: { answers: tous } }));
      suivi({ fini: true, answers: reponses });
      // La présélection pose l'essence tout de suite et la taille 400 ms plus tard.
      clearTimeout(attente);
      attente = setTimeout(conclure, 700);
    }

    /* On annonce ce qui est VRAIMENT sélectionné dans le formulaire, jamais ce
       qu'on croyait avoir demandé. */
    function conclure() {
      var reco = {};
      try { reco = JSON.parse(form.getAttribute('data-sapi-recommandation') || '{}') || {}; } catch (e) { /* swallow */ }
      var essence = '', taille = '', rate = false;
      [].slice.call(form.querySelectorAll('.variations select')).forEach(function (s) {
        if (!reco[s.name]) return;
        if (s.value !== reco[s.name]) { rate = true; return; }
        var txt = s.options[s.selectedIndex].textContent.trim();
        if (/materiau|essence/.test(s.name)) essence = txt.toLowerCase();
        else taille = txt;
      });
      if (rate || (!essence && !taille)) {
        recu.textContent = 'Cette version n’est pas disponible, choisis celle qui te plaît juste au-dessus.';
        return;
      }
      var nom = boite.getAttribute('data-produit') || '';
      var premier = nom.split(' ')[0];
      if (premier && !/^(la|le|les)$/i.test(premier)) nom = premier; // « Olivia », mais « La Galaxie »
      recu.textContent = '✓ Pour toi : ';
      recu.appendChild(el('strong', '', nom + (essence ? ' en ' + essence : '') + (taille ? ', ' + taille : '')));
      recu.appendChild(document.createTextNode('. C’est déjà sélectionné.'));
    }

    var posees = [];
    pill.addEventListener('click', function () {
      var ouvrir = boite.hidden;
      boite.hidden = !ouvrir;
      pill.setAttribute('aria-expanded', ouvrir ? 'true' : 'false');
      if (!ouvrir) return;
      posees = aPoser();
      reponses = {};
      posees.forEach(function (id) { if (projet()[id]) reponses[id] = projet()[id]; });
      dessiner();
    });
  }

  /* Le même délai que WooCommerce s'impose avant de réafficher le bloc de
     variation. Trois effets : le texte de la pill et le prix juste en dessous
     bougent ensemble ; on absorbe le double `found_variation` que chaque
     écriture de la présélection provoque ; et on couvre les 400 ms entre la
     pose de l'essence et celle de la taille, donc pas de clignotement au
     chargement. Avec le fondu, le changement est perçu à ~480 ms : franc,
     jamais nerveux. */
  var ATTENTE = 300;

  function init() {
    var pill = document.querySelector('[data-help-pill]');
    if (!pill) return;

    /* Garde d'idempotence. La prod sert les scripts via un cache qui peut les
       combiner : si ce fichier s'exécutait deux fois, le clic ouvrirait la
       modale en double. */
    if (pill.getAttribute('data-help-pill-ready') === '1') return;
    pill.setAttribute('data-help-pill-ready', '1');

    aideRapide(pill);

    /* « Appliquer » : le MÊME événement que le bouton de la modale, donc la
       même présélection (sapi-product-preselect.js), sans ouvrir la modale. */
    var applyBtn = document.querySelector('[data-help-pill-apply]');
    if (applyBtn) {
      applyBtn.addEventListener('click', function () {
        var answers = {};
        try { answers = (window.sapiProject && window.sapiProject.get().answers) || {}; } catch (e) { /* swallow */ }
        document.dispatchEvent(new CustomEvent('sapi:apply-product-selection', { detail: { answers: answers } }));
      });
    }

    var textEl = pill.querySelector('[data-help-pill-text]');
    var form = document.querySelector('form.variations_form');
    if (!textEl || !form) return;

    /* Le texte normal vient de l'ATTRIBUT posé par le PHP, jamais du contenu
       affiché — une lecture faite après une annonce prendrait « C'est le mieux
       pour ton projet » pour le texte de repli et ne reviendrait plus jamais en
       arrière. Le repli sur `textContent` couvre le cas d'un cache page qui
       servirait encore l'ancien HTML : à cet instant, il est la bonne valeur. */
    var TEXTE_NORMAL = textEl.getAttribute('data-help-pill-default') || textEl.textContent;

    /* Le MÊME périmètre que WooCommerce (`.variations select`), pas
       `select[name^="attribute_"]`. Le formulaire contient déjà un menu
       d'options payantes hors `.variations` ; le jour où un module en nomme un
       `attribute_…`, il entrerait dans le compte et la pill se tairait pour
       toujours, sans que rien ne casse. */
    function menusDeVariation() {
      return [].slice.call(form.querySelectorAll('.variations select'));
    }

    function recommandation() {
      try {
        return JSON.parse(form.getAttribute('data-sapi-recommandation') || '{}') || {};
      } catch (e) { return {}; }
    }

    function projetExiste() {
      try {
        return !!(window.sapiProject && window.sapiProject.hasProject && window.sapiProject.hasProject());
      } catch (e) { return false; }
    }

    function cestLeMieux() {
      var menus = menusDeVariation();
      /* ⚠️ LE REMPART. `every()` sur un tableau vide renvoie `true` : sans
         cette ligne, une page sans menu de variation allumerait la pill. */
      if (!menus.length) return false;
      var reco = recommandation();
      /* Chaque menu, sans exception. Un seul attribut recommandé sur deux ne
         suffit pas : « c'est le mieux » porte sur une VERSION, et une version
         c'est la combinaison entière. Tant qu'il en manque un, WooCommerce
         n'affiche d'ailleurs ni prix ni bouton d'achat — annoncer le meilleur
         au-dessus d'un formulaire qui réclame encore une réponse serait
         incohérent à l'œil autant que sur le fond.
         Cette règle se généralise seule : sur un produit à un seul attribut,
         une version entière fait un attribut. */
      return menus.every(function (s) {
        return s.name && reco[s.name] && s.value === reco[s.name];
      });
    }

    var texteActuel = TEXTE_NORMAL;
    var minuteur = null;

    /* Recommandation COMPLÈTE : chaque menu de variation en a une. Sinon
       (taille non résolue…), « Ma recommandation » resterait affichée à vie,
       puisque « Idéal » exige tous les menus : on garde le texte normal. */
    function aUneReco() {
      var reco = recommandation();
      var menus = menusDeVariation();
      return menus.length > 0 && menus.every(function (s) { return s.name && reco[s.name]; });
    }

    function rendre() {
      var avecProjet = projetExiste() && aUneReco();
      var ideal = avecProjet && cestLeMieux();
      var voulu = !avecProjet ? TEXTE_NORMAL
        : (ideal ? 'Idéal pour ' : 'Ma recommandation pour ') + possessifProjet();
      var wrap = pill.closest('[data-help-pill-wrap]') || pill;
      wrap.classList.toggle('is-ideal', avecProjet && ideal);
      wrap.classList.toggle('is-reco', avecProjet && !ideal);
      if (applyBtn) applyBtn.hidden = !(avecProjet && !ideal);
      if (voulu === texteActuel) return; // indispensable : found_variation arrive en double
      texteActuel = voulu;
      textEl.style.transition = 'opacity .18s ease';
      textEl.style.opacity = '0';
      setTimeout(function () {
        textEl.textContent = voulu;
        textEl.style.opacity = '1';
      }, 180);
    }

    function rendrePlusTard() {
      clearTimeout(minuteur);
      minuteur = setTimeout(rendre, ATTENTE);
    }

    if (typeof jQuery !== 'undefined') {
      jQuery(form).on('found_variation reset_data', rendrePlusTard);
    } else {
      // Sans jQuery, WooCommerce ne fonctionne pas non plus — filet symbolique.
      form.addEventListener('change', rendrePlusTard, true);
    }

    // La présélection vient d'écrire sa carte : ne pas attendre le geste suivant.
    document.addEventListener('sapi:recommandation-declaree', rendrePlusTard);

    /* Le projet peut disparaître ou changer en cours de visite (« Recommencer
       mon projet »). La pill ne peut plus parler d'un projet qui n'existe plus.

       ⚠️ ORDRE DES ABONNÉS : ce fichier est chargé AVANT la présélection, donc
       il est notifié EN PREMIER — avant que l'étiquette n'ait été réécrite.
       C'est `rendrePlusTard` qui rend ça sûr : ses 300 ms laissent largement le
       temps à la présélection de mettre l'étiquette à jour, de façon synchrone,
       dans le même cycle de notification. **Ne jamais brancher `rendre`
       directement ici** — la pill lirait l'étiquette d'avant. */
    try {
      if (window.sapiProject && window.sapiProject.subscribe) {
        window.sapiProject.subscribe(rendrePlusTard);
      }
    } catch (e) { /* swallow */ }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
