/**
 * Sapi Modal Conseiller : la fenêtre « Projet personnalisé par mail ».
 *
 * Trois ou quatre questions, l'email, « C'est envoyé ! », puis des détails facultatifs.
 * Ouverte par l'événement 'sapi:open-modal' :
 *   detail.state = 'projet'    le parcours par mail (sélection, cartes « Tu hésites ? »)
 *   detail.state = 'surmesure' l'écran contact, depuis la carte sur-mesure
 * Sur /conseil/, elle EST la page et s'ouvre seule.
 *
 * L'ancien questionnaire complet, la discussion avec l'IA et les récaps ont
 * été retirés le 20/12/2026 (étape 2) : sur le site on conseille pour une
 * pièce, le reste passe par l'email.
 */
(function () {
  'use strict';

  /* ─────────────────────────────────────────────
     sapiSafeFetch (audit #5) — fetch JSON avec :
       - timeout configurable
       - check r.ok (sinon throw HTTP <status>)
       - support d'un AbortSignal externe (cancel quand modale ferme)
     Throw une Error 'timeout' / 'aborted' / 'HTTP xxx' au caller, qui
     décide du message UX.
     ───────────────────────────────────────────── */
  function sapiSafeFetch(url, options, opts) {
    options = options || {};
    opts = opts || {};
    var timeoutMs = typeof opts.timeout === 'number' ? opts.timeout : 15000;
    var externalSignal = opts.signal || null;
    var controller = new AbortController();
    var aborted = false;
    var timer = setTimeout(function () { aborted = 'timeout'; controller.abort(); }, timeoutMs);
    if (externalSignal) {
      if (externalSignal.aborted) { aborted = 'external'; controller.abort(); }
      externalSignal.addEventListener('abort', function () { aborted = aborted || 'external'; controller.abort(); }, { once: true });
    }
    var fetchOpts = Object.assign({}, options, { signal: controller.signal });
    return fetch(url, fetchOpts).then(function (r) {
      clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).catch(function (e) {
      clearTimeout(timer);
      if (e && e.name === 'AbortError') {
        var reason = aborted || 'aborted';
        throw new Error(reason === 'timeout' ? 'timeout' : 'aborted');
      }
      throw e;
    });
  }

  var config = window.SAPI_MODAL_CONSEILLER || {};
  var STEPS = Array.isArray(config.steps) ? config.steps : [];
  var ICONS = config.icons || {};
  // Round 3 — Lot C2/C4 : URLs pour les CTAs de l'écran s-contact.
  var CONTACT_EMAIL         = config.contactEmail || 'robin@atelier-sapi.fr';
  /* Les trois textes de l'entrée directe par la card sur-mesure du carrousel,
     et les possessifs à la PREMIÈRE personne (c'est le visiteur qui écrit).
     Repli vide plutôt qu'un texte inventé : mieux vaut un champ vide qu'une
     phrase que Robin n'a jamais relue. */
  var SURMESURE        = config.surmesure || {};
  var POSSESSIFS_MIENS = config.possessifsMiens || {};
  /* Landing « Conseil de Robin » (réseaux sociaux, nov. 2026). La modale
     s'ouvre seule, pose 3 ou 4 questions sur ses propres écrans (s-question) et ne
     montre PAS la sélection : elle demande l'email (écran s-lead), et Robin
     envoie son conseil par mail. Toute sortie (croix, après le merci) mène à
     /mes-creations/. Textes et partie serveur : inc/sapi-conseil-reseaux.php. */
  /* DEPUIS LE 20/12 LE MÊME PARCOURS S'OUVRE AUSSI SUR LE SITE (« Projet
     personnalisé par mail », état `projet` de `sapi:open-modal`). Deux notions
     à ne pas confondre :
       • PAGE_CONSEIL : on est sur la page /conseil/ (la modale EST la page :
         ouverture seule, pas d'Échap, sortie = redirection) ;
       • LANDING : la modale est EN CE MOMENT dans le parcours « par mail ».
         Vrai en permanence sur /conseil/, remis à chaque ouverture ailleurs. */
  var PAGE_CONSEIL = !!config.landing;
  var LANDING  = PAGE_CONSEIL;
  var EXIT_URL = config.exitUrl || '/mes-creations/';
  var LANDING_T = config.landingTextes || { questions: [], titres: {}, pieces: {}, choix: {}, icones: {} };

  /* ─────────────────────────────────────────────
     State
     ───────────────────────────────────────────── */
  var state = {
    open: false,
    screen: null,         // 's-question' | 's-lead' | 's-lead-merci' | 's-contact'
    answers: {},
    labels: {},
    currentQuestion: null,
    /* Réponses écrites (« Préciser ma réponse »).
       Une précision ne compte que tant que la réponse de sa question vaut
       encore le slug avec lequel elle a été donnée : voir precisionsActives(). */
    precisions: {},       // { stepId: { texte, slug } }
    photos: [],           // landing : [{ blob, url }] déjà réduites, 3 au plus
    origine: '',          // parcours par mail : 'selection' | 'carte' | 'categorie'
    questions: null,      // parcours par mail : questions de CETTE ouverture (null = toutes)
    suite: '',            // après l'email : 'details' | 'tout' (on complète la même demande)
    ref: '',              // référence de la demande, rendue par le serveur
    depuisMerci: false,   // détails ouverts depuis l'écran « C'est envoyé ! »
  };

  var els = {};
  var lastTrigger = null; // pour restaurer le focus à la fermeture

  /* ─────────────────────────────────────────────
     SessionTracker — log V3 des sessions Conseiller vers
     `sapi_megafilter_log_session` (UPSERT par session_id).
     4 moments clés : ouverture, transition d'écran, fermeture,
     submit contact. sendBeacon avec fallback fetch keepalive
     pour résilience au unload.
     ───────────────────────────────────────────── */
  /* ⚠️ CE QUE LE VISITEUR A RÉPONDU AUJOURD'HUI, et rien d'autre.
     Le tableau de bord comptait comme « quiz complété » des réponses données
     lors d'une visite PRÉCÉDENTE : `openModal()` recopie le projet mémorisé
     dans l'état, le premier changement d'écran déclenche un enregistrement, et
     la ligne partait avec « salon / grande / plafond / moderne » alors que le
     visiteur n'avait rien répondu. Ouvrir puis refermer aussitôt suffisait.
     Pire : l'identifiant est régénéré à chaque chargement de page, donc
     quelqu'un qui ouvre la pastille sur quatre fiches produit produisait
     QUATRE lignes identiques, toutes marquées « quiz complet ».
     Robin décide sur ce chiffre. On ne l'enregistre donc que s'il correspond à
     quelque chose que le visiteur a fait maintenant.
     Volontairement à l'échelle de la PAGE, pas de l'ouverture de modale : la
     ligne en base est la même d'une ouverture à l'autre, l'information doit
     donc l'être aussi. */
  var REPONSES_AIDE = {}; // aide rapide de la fiche produit, voir `sapi:aide-rapide`
  var REPONSES_DE_CETTE_SESSION = {};
  function noterReponse(stepId) {
    if (stepId) REPONSES_DE_CETTE_SESSION[stepId] = true;
  }
  /* Projet envoyé : toutes ses réponses comptent, y compris la pièce reprise
     de « Ma sélection », que le visiteur n'a pas retapée. */
  function noterValidation() {
    Object.keys(state.answers || {}).forEach(noterReponse);
  }

  /* Questions vues, pour savoir où les gens décrochent (18/12). Lu par
     inc/sapi-conseiller-parcours.php. « Vue » = affichée à l'écran : une
     question jamais posée à quelqu'un n'y figure pas. Un parcours fini le
     reste, même si on rouvre ensuite pour corriger une réponse. */
  var TRACE = { parcours: '', vues: [], derniere: '', fin: '' };
  function noterQuestionVue(stepId, parcoursForce) {
    if (!stepId || TRACE.fin === 'fini') return;
    if (state.suite) return; // détails donnés après l'email : le parcours est déjà fini
    var parcours = parcoursForce || (PAGE_CONSEIL ? 'conseil' : 'projet');
    if (TRACE.parcours !== parcours) { TRACE.parcours = parcours; TRACE.vues = []; TRACE.fin = ''; }
    if (TRACE.vues.indexOf(stepId) === -1) TRACE.vues.push(stepId);
    TRACE.derniere = stepId;
  }
  /* Réponses écrites, gardées à l'échelle de la page : `state.precisions` est
     vidé à chaque réouverture de la modale, et le texte serait perdu. */
  var ECRITES = {};
  function noterEcrite(stepId, slug) {
    var p = state.precisions[stepId];
    if (p && p.texte && p.slug === slug) ECRITES[stepId] = p.texte; else delete ECRITES[stepId];
    // Question qui ne se pose plus (pièce changée) : son texte non plus.
    Object.keys(ECRITES).forEach(function (id) { if (!state.answers[id]) delete ECRITES[id]; });
  }
  function noterFinParcours() {
    if (TRACE.parcours) TRACE.fin = 'fini';
  }

  /* Posée par les TROIS sélecteurs de pièce : `from=home` (accueil),
     `from=conseils` (Conseils éclairés), `from=mes_creations` (le sélecteur qui
     sert de hero à /mes-creations/ tant qu'aucune pièce n'est choisie).
     Lue au chargement du script : l'adresse est réécrite ensuite, et `from`
     en est retiré une fois la session ouverte. */
  var ORIGINE_ANNONCEE = '';
  try {
    ORIGINE_ANNONCEE = new URLSearchParams(window.location.search).get('from') || '';
  } catch (e) { /* URLSearchParams indisponible — silencieux */ }

  var SessionTracker = (function () {
    var sessionId = null;
    var hasStarted = false;

    function generateSessionId() {
      if (window.crypto && window.crypto.getRandomValues) {
        var bytes = new Uint8Array(8);
        window.crypto.getRandomValues(bytes);
        return 'mfs_' + Array.from(bytes).map(function (b) {
          var h = b.toString(16);
          return h.length === 1 ? '0' + h : h;
        }).join('');
      }
      // Fallback non-cryptographique (très anciens navigateurs)
      return 'mfs_' + Date.now().toString(16) + Math.random().toString(16).slice(2, 10);
    }

    function getSessionId() {
      if (sessionId) return sessionId;
      sessionId = generateSessionId();
      return sessionId;
    }

    function detectEntryPoint() {
      var body = document.body;
      /* ⚠️ POURQUOI L'ORIGINE EST ANNONCÉE DANS L'ADRESSE. Les trois sélecteurs
         de pièce REDIRIGENT vers /mes-creations/, et la modale n'est chargée ni
         sur l'accueil ni sur /conseils-eclaires/ : sans ce paramètre, leurs
         visiteurs se confondent avec une arrivée directe par Google. C'est
         pour ça que `home_picker` est resté à zéro depuis le premier jour.
         ⚠️ MAIS IL NE PASSE PAS EN PREMIER POUR AUTANT — la fiche produit se
         teste avant lui, voir la note plus bas. J'ai écrit ici l'inverse le
         28/08, et c'est ce commentaire qui m'aurait fait rouvrir le trou. */
      /* ⚠️ CETTE COLONNE RÉPOND À « SUR QUELLE PAGE ? », PAS À « COMMENT ? »
         (décision Robin du 28/08). `freetext` reste lisible dans le tableau
         pour les anciennes lignes, plus rien ne l'écrit. */

      var path = window.location.pathname || '';

      /* ⚠️ LA FICHE PRODUIT SE TESTE AVANT TOUT LE RESTE, `from` COMPRIS.
         Les fiches produit de ce site vivent SOUS /mes-creations/ — par exemple
         /mes-creations/olivia-la-gardiena/. Avec le test de la page de
         sélection placé avant, toute fiche produit était étiquetée
         « mes_creations » et `product_pill` ne pouvait structurellement jamais
         être écrit : zéro ligne sur 97 dans l'export du 28/08, alors que la
         pastille est utilisée tous les jours.
         ⚠️ ET `from` NE DOIT PAS PASSER DEVANT NON PLUS. Il valait `mes_creations`
         au-dessus de ce bloc : une adresse fabriquée à la main
         (/mes-creations/olivia/?from=mes_creations) rouvrait exactement le trou
         que cette note interdit de rouvrir — une fiche produit comptée comme la
         page de sélection. Aucun lien du site ne produit cette adresse, mais
         c'était structurel, pas accidentel.
         Ne rien remettre avant ce bloc. */
      if (body && (body.classList.contains('single-product') || path.indexOf('/produit/') !== -1)) {
        return 'product_pill';
      }

      /* Landing réseaux : une page à part, reconnue par sa propre config et
         non par l'adresse (son slug est choisi par Robin dans l'admin). */
      if (PAGE_CONSEIL) return 'reseaux';
      if (body && body.classList.contains('tax-product_cat')) return 'categorie';

      /* Les trois sélecteurs de pièce annoncent leur page dans l'adresse.
         C'est la seule façon de le savoir : ils REDIRIGENT vers
         /mes-creations/, et la modale n'est chargée sur aucune des deux autres
         pages — sans ce marqueur, tous leurs visiteurs se confondraient avec
         une arrivée directe. */
      if (ORIGINE_ANNONCEE === 'home') return 'home_picker';
      if (ORIGINE_ANNONCEE === 'conseils') return 'conseils_picker';
      if (ORIGINE_ANNONCEE === 'mes_creations') return 'mes_creations';

      if (path.indexOf('/mes-creations/') !== -1) {
        return 'mes_creations';
      }
      /* Repli : la boutique atteinte autrement que par son adresse propre
         (une recherche `?post_type=product`, par exemple). Ces lignes sortent
         en « — » dans le tableau et hors du graphe des provenances. */
      return '';
    }

    function send(payload) {
      if (!config.ajaxUrl) return;
      payload.nonce = config.nonce || '';
      payload.session_id = getSessionId();
      var body;
      try {
        body = JSON.stringify(payload);
      } catch (e) { return; }
      // L'action doit être en query string : admin-ajax.php route via
      // $_REQUEST['action'] (lu depuis $_GET/$_POST). En envoyant du JSON
      // brut via php://input, l'action n'arriverait pas dans $_REQUEST.
      var sep = config.ajaxUrl.indexOf('?') > -1 ? '&' : '?';
      var url = config.ajaxUrl + sep + 'action=sapi_megafilter_log_session';
      // sendBeacon — résilient au unload (fermeture modale + navigation).
      if (navigator.sendBeacon) {
        try {
          var blob = new Blob([body], { type: 'application/json' });
          if (navigator.sendBeacon(url, blob)) return;
        } catch (e) { /* fallback ci-dessous */ }
      }
      // Fallback fetch keepalive (Chrome/Firefox modernes).
      try {
        fetch(url, {
          method: 'POST',
          body: body,
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          keepalive: true,
        }).catch(function () { /* swallow */ });
      } catch (e) { /* swallow */ }
    }

    function buildSnapshotPayload() {
      var payload = {};
      var project = window.sapiProject && window.sapiProject.get ? window.sapiProject.get() : null;
      /* Landing réseaux : le projet n'est mémorisé qu'APRÈS l'email (voir
         persisterProjet). Le suivi lit donc les réponses de la modale, et
         surtout pas un projet d'une visite précédente du site. */
      if (LANDING) project = { answers: state.answers };
      /* ⚠️ ON N'ENREGISTRE QUE CE QUI A ÉTÉ FAIT PENDANT CETTE VISITE
         (REPONSES_DE_CETTE_SESSION) : un projet mémorisé il y a trois semaines
         ferait passer une simple ouverture pour un questionnaire rempli.
         ⚠️ C'est aussi pour ça que la carte sur-mesure remplit une clé
         `prefill` et pas `contact_message` : sinon un simple clic déposerait
         ici une phrase que le visiteur n'a jamais écrite. */
      var aReponduIci = Object.keys(REPONSES_DE_CETTE_SESSION).length > 0;
      if (project) {
        /* Envoyé même vide : le serveur efface les questions absentes. Et
           nettoyé, car le projet mémorisé garde la taille de pièce après un
           passage à « Couloir / Escalier ». */
        if (aReponduIci && project.answers) {
          payload.answers = (!LANDING && window.sapiProject && window.sapiProject.cleanInvisibleAnswers)
            ? window.sapiProject.cleanInvisibleAnswers(project.answers, STEPS)
            : project.answers;
          /* Aide rapide sans pièce connue : le nettoyage retire la taille (une
             taille « sans pièce » n'est pas visible), or elle a été donnée. */
          payload.answers = Object.assign({}, REPONSES_AIDE, payload.answers);
        }
        // Contact ouvert pendant CETTE visite, pas un reste d'une visite passée.
        if (state.contactOuvert && project.contact_kind) payload.contact_kind = project.contact_kind;
      }
      // answers_completed : toutes les questions visibles répondues
      if (aReponduIci && project && project.answers) {
        try {
          var visible = getVisibleStepIds(project.answers);
          payload.answers_completed = (visible.length > 0 && visible.every(function (id) {
            return !!project.answers[id];
          })) ? 1 : 0;
        } catch (e) { /* swallow */ }
      }
      if (TRACE.parcours) {
        payload.parcours = TRACE.parcours;
        payload.questions_vues = TRACE.vues.join(',');
        payload.derniere_question = TRACE.derniere;
        payload.parcours_fin = TRACE.fin;
      }
      /* Réponses écrites : gardées même si la personne part ensuite. Un objet
         vide est envoyé aussi, il efface un texte abandonné entre-temps. */
      if (aReponduIci) payload.precisions = ECRITES;
      return payload;
    }

    /* ⚠️ IDEMPOTENT : appelé à l'arrivée quand le visiteur vient de cliquer un
       sélecteur de pièce, puis à l'ouverture de la modale. */
    var demarree = false;
    function start(extra) {
      if (demarree) return;
      demarree = true;
      hasStarted = true;
      var charge = {
        entry_point: detectEntryPoint(),
        entry_url: window.location.pathname + window.location.search,
      };
      /* ⚠️ UN SEUL ENVOI, PAS DEUX. La pièce cliquée partait dans un second
         `snapshot()` immédiat : deux `sendBeacon` dans le même instant, deux
         requêtes qui lisent la table avant que l'une n'écrive, et la seconde
         butait sur l'unicité de `session_id`. L'INSERT échouait, et selon
         laquelle des deux perdait, on perdait soit la provenance soit la
         pièce — en silence. On les fusionne. */
      if (extra && typeof extra === 'object') {
        Object.keys(extra).forEach(function (k) { charge[k] = extra[k]; });
      }
      send(charge);
    }

    function snapshot(extra) {
      if (!hasStarted) return;
      var payload = buildSnapshotPayload();
      if (extra && typeof extra === 'object') {
        Object.keys(extra).forEach(function (k) { payload[k] = extra[k]; });
      }
      send(payload);
    }

    function finalize() {
      if (!hasStarted) return;
      send(buildSnapshotPayload());
      hasStarted = false;
      /* `demarree` reste vrai : la ligne existe en base, elle ne doit pas être
         recréée. Une réouverture de la modale repassera par `start()`, qui
         sortira tout de suite, puis par les `snapshot()` — lesquels exigent
         `hasStarted`. C'est donc `hasStarted` qu'il faut relever, pas
         `demarree`. Voir `openModal`. */
    }

    /* Rouvre la session pour de nouveaux envois, sans recréer la ligne.
       Utile quand la modale est refermée puis rouverte dans la même page. */
    function reprendre() {
      if (demarree) hasStarted = true;
    }

    return {
      start: start,
      reprendre: reprendre,
      snapshot: snapshot,
      finalize: finalize,
      /* Exposé pour que le formulaire de contact puisse le transmettre au
         serveur : c'est lui, et lui seul, qui saura marquer la session comme
         « mail réellement reçu ». */
      getSessionId: getSessionId,
    };
  })();

  /* ─────────────────────────────────────────────
     Helpers visibilité (proxy vers sapiProject — Round 2 / 3.2)
     ───────────────────────────────────────────── */
  // Visibilité brute, toutes questions confondues.
  function computeRawVisibleSteps(answers) {
    if (window.sapiProject && typeof window.sapiProject.computeVisibleStepIds === 'function') {
      return window.sapiProject.computeVisibleStepIds(answers, STEPS);
    }
    return [];
  }

  /* Entrée et Couloir / Escalier : la hauteur se demande AVANT l'email, elle
     change le choix du modèle (23/12). Ailleurs, elle reste un détail d'après. */
  function hauteurAvantEmail(answers) {
    return (LANDING_T.hauteur_avant_email || []).indexOf(answers.piece) !== -1;
  }
  function estPosee(id, answers) {
    if (id !== 'hauteur' || state.suite === 'tout') return true;
    return state.suite === 'details' ? !state.hauteurDonnee : hauteurAvantEmail(answers);
  }
  /* Déjà donnée avant l'email ? Figé à l'ouverture des détails : sinon la question
     disparaîtrait dès qu'on y répond. Une demande d'avant le 23/12 ne l'a pas. */
  function hauteurDejaDonnee() {
    return hauteurAvantEmail(state.answers) && !!state.answers.hauteur;
  }
  // Questions réellement posées dans cette ouverture.
  function getVisibleStepIds(answers) {
    var visible = computeRawVisibleSteps(answers);
    /* Peu de questions (Robin, 17/12), listées dans sapi_conseil_landing_textes().
       Le moteur de sélection se passe des autres : sans « éclairage », la pièce
       compte en éclairage principal ; sans style, l'essence n'est pas orientée ;
       sans hauteur, pas de suspension verticale (sauf Couloir / Escalier). */
    if (LANDING) {
      var posees = state.questions || LANDING_T.questions;
      visible = visible.filter(function (id) { return posees.indexOf(id) !== -1 && estPosee(id, answers); });
    }
    return visible;
  }

  function cleanInvisibleAnswers() {
    if (!window.sapiProject || typeof window.sapiProject.cleanInvisibleAnswers !== 'function') return;
    var clean = window.sapiProject.cleanInvisibleAnswers(state.answers, STEPS);
    Object.keys(state.answers).forEach(function (sid) {
      if (!Object.prototype.hasOwnProperty.call(clean, sid)) {
        delete state.answers[sid];
        delete state.labels[sid];
      }
    });
  }

  function getStep(stepId) {
    for (var i = 0; i < STEPS.length; i++) {
      if (STEPS[i].id === stepId) return STEPS[i];
    }
    return null;
  }

  /* ─────────────────────────────────────────────
     Rendu écrans
     ───────────────────────────────────────────── */
  function showScreen(name) {
    state.screen = name;
    if (!els.modal) return;
    var screens = els.modal.querySelectorAll('[data-screen]');
    screens.forEach(function (s) {
      s.hidden = (s.getAttribute('data-screen') !== name);
    });
    // Re-trigger fade-in animation on the visible screen
    var visible = els.modal.querySelector('[data-screen="' + name + '"]');
    if (visible) {
      visible.style.animation = 'none';
      // force reflow then restart
      void visible.offsetWidth;
      visible.style.animation = '';
    }
    // Scroll la card au top quand on change d'écran (la card est scrollable)
    if (els.modalCard) els.modalCard.scrollTop = 0;
    // Tracking V3 — snapshot à chaque transition d'écran significative.
    SessionTracker.snapshot();
  }

  /* Réponse écrite (« Préciser ma réponse », 24/11) : le cas sort des cases,
     c'est Robin qui répond, la demande passe en manuel. La pièce écrite prend
     le slug `autre`, prévu dans guide-data.php ; il n'est JAMAIS mémorisé dans
     le projet (voir persisterProjet) : les autres pages ne le connaissent pas. */
  /* Espace insécable avant ? ! : ; — sinon un titre passe à la ligne pour
     un « ? » tout seul (Robin, 30/11). */
  function insecable(t) { return String(t || '').replace(/ ([?!:;])/g, '\u00A0$1'); }

  var PRECISION_MAX = 200;

  function precisionCourte(texte) {
    return texte.length > 40 ? texte.slice(0, 39).replace(/\s+$/, '') + '…' : texte;
  }

  // Précisions encore valables, dans l'ordre du questionnaire.
  function precisionsActives() {
    var out = [];
    var visibles = getVisibleStepIds(state.answers);
    visibles.forEach(function (id) {
      var p = state.precisions[id];
      if (p && p.texte && state.answers[id] === p.slug) out.push({ step: id, texte: p.texte });
    });
    return out;
  }
  function lignesPrecisions() {
    return precisionsActives().map(function (p) {
      return (MOTS_QUESTIONS[p.step] || p.step) + ' : ' + p.texte;
    });
  }

  /* ⚠️ `autre` NE SORT JAMAIS DE LA MODALE. Les sélecteurs de pièce, la
     page /mes-creations/ et le serveur ne connaissent que les 7 pièces.
     Sans pièce valable, on écrit le projet SANS pièce, et en `set` : un
     `update` garderait les réponses d'une visite précédente. */
  function persisterProjet() {
    if (!window.sapiProject) return;
    /* ⚠️ LANDING : RIEN N'EST MÉMORISÉ AVANT L'EMAIL (Robin, 24/11). Sinon
       « Non merci » menait au site avec la sélection déjà prête, et le mail
       n'avait plus d'intérêt. Écrit une seule fois, après un envoi réussi. */
    if (!state.leadEnvoye) return;
    var a = {}, l = {};
    Object.keys(state.answers).forEach(function (k) {
      var slug = state.answers[k];
      var step = getStep(k);
      /* ⚠️ Seuls les slugs du questionnaire sortent de la modale. `autre`
         (pièce écrite) et `ne-sais-pas` sur une question qui ne l'a pas
         (la hauteur) resteraient sinon en mémoire après un
         rechargement, sans leur précision. */
      if (step && !(step.choices || []).some(function (c) { return c.slug === slug; })) return;
      a[k] = slug;
      /* Le texte libre reste dans la modale : la mémoire garde le libellé
         de la catégorie, pas la phrase du visiteur. */
      var p = state.precisions[k];
      var ecrite = p && p.slug === slug && state.labels[k] === precisionCourte(p.texte);
      var lab = ecrite ? getChoiceLabel(k, slug) : state.labels[k];
      if (lab) l[k] = lab;
    });
    window.sapiProject.set(a, l);
  }

  function extrasCourants() {
    if (!els.modal) return null;
    var ecran = els.modal.querySelector('[data-screen="' + state.screen + '"]');
    return ecran ? ecran.querySelector('[data-question-extras]') : null;
  }
  // Texte du champ « Préciser » s'il est ouvert, sinon ''.
  function lirePrecisionOuverte() {
    var box = extrasCourants();
    var champ = box && box.querySelector('[data-precision]');
    if (!champ || champ.hidden) return '';
    var ta = champ.querySelector('textarea');
    return ta ? ta.value.trim().slice(0, PRECISION_MAX) : '';
  }

  // « Valider » sous le champ libre : Robin répondra lui-même.
  function validerPrecision() {
    var stepId = state.currentQuestion;
    if (!stepId) return;
    var texte = lirePrecisionOuverte();
    if (!texte) {
      var box = extrasCourants();
      var ta = box && box.querySelector('[data-precision] textarea');
      if (ta) { ta.classList.add('is-invalid'); ta.focus(); }
      return;
    }
    var slug = (stepId === 'piece') ? 'autre' : 'ne-sais-pas';
    state.precisions[stepId] = { texte: texte, slug: slug };
    answerCurrentQuestion(slug, precisionCourte(texte));
  }

  /* ═══ LANDING RÉSEAUX : LES QUESTIONS (17/12) ═══════════════════════
     Les réponses passent par answerCurrentQuestion() : mêmes slugs que le
     moteur de sélection. Les mots et les cases viennent de
     sapi_conseil_landing_textes(). */
  function landingPiece() { return LANDING_T.pieces[state.answers.piece] || null; }
  function landingNom(stepId, slug) {
    var c = (LANDING_T.choix[stepId] || {})[slug];
    if (!c) return '';
    var piece = landingPiece();
    return ((!piece || piece.f) && c.nomF) ? c.nomF : c.nom; // sans pièce connue : « ta pièce »
  }
  function landingTexte(cle, id, texte) {
    var el = els.modal.querySelector('[data-landing-' + cle + '="' + id + '"]');
    if (el) { el.textContent = insecable(texte); el.hidden = !texte; }
  }
  // Le mot manuscrit à côté de la photo : il répond à la réponse précédente.
  function landingMot(stepId) {
    var piece = landingPiece();
    if (stepId === 'piece') return 'Salut, moi c’est Robin';
    if (state.suite === 'details' && estPremiereQuestion()) return 'Encore mieux !';
    if (stepId === 'hauteur' || stepId === 'style') return 'C’est noté !';
    if (!piece) return 'C’est noté !'; // pièce écrite par le visiteur
    return landingRepere();
  }
  /* Le repère du parcours (22/12) : le même titre que sur la page de la pièce,
     du début à la fin, pour qu'on sache toujours où on est. */
  function landingRepere() {
    var piece = landingPiece();
    return piece ? 'Ma sélection pour ' + piece.ta : '';
  }
  function landingTete(id, mot) {
    landingTexte('mot', id, mot);
    var el = els.modal.querySelector('[data-landing-mot="' + id + '"]');
    if (el) el.classList.toggle('landing-tete__mot--repere', !!mot && mot === landingRepere());
  }
  // Un trait par question, plus un pour l'email. Aucun trait si `total` vaut 0.
  function landingProgres(id, fait, total) {
    var el = els.modal.querySelector('[data-landing-progres="' + id + '"]');
    if (!el) return;
    el.hidden = !total;
    el.innerHTML = '';
    for (var i = 0; i < total; i++) {
      var trait = document.createElement('span');
      if (i < fait) trait.className = 'is-fait';
      el.appendChild(trait);
    }
  }
  function landingCase(slug, nom, sous, svg, pointille, choisie) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'landing-case' + (pointille ? ' landing-case--pointille' : '') + (choisie ? ' is-selected' : '');
    b.setAttribute('data-action', slug ? 'landing-choix' : 'landing-preciser');
    b.setAttribute('aria-pressed', choisie ? 'true' : 'false');
    if (slug) b.setAttribute('data-landing-slug', slug);
    var ic = document.createElement('span');
    ic.className = 'landing-case__icone';
    ic.innerHTML = svg;
    b.appendChild(ic);
    var n = document.createElement('span');
    n.className = 'landing-case__nom';
    n.textContent = nom;
    b.appendChild(n);
    if (sous) {
      var s = document.createElement('span');
      s.className = 'landing-case__sous';
      s.textContent = sous;
      b.appendChild(s);
    }
    return b;
  }
  /* Première question de CETTE ouverture : la pièce, ou la taille quand on
     vient de « Ma sélection » (la pièce est déjà connue). */
  function estPremiereQuestion() {
    return getVisibleStepIds(state.answers)[0] === state.currentQuestion;
  }
  function landingIcone(cle) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (LANDING_T.icones[cle] || '') + '</svg>';
  }
  // Le champ « Préciser ma réponse » prend la place des cases, sur le même écran.
  function landingPrecision(ouvrir) {
    var cases = els.modal.querySelector('[data-landing-cases]');
    var champ = els.modal.querySelector('[data-screen="s-question"] [data-precision]');
    var retour = els.modal.querySelector('[data-screen="s-question"] [data-landing-retour]');
    if (!cases || !champ) return;
    cases.hidden = ouvrir;
    champ.hidden = !ouvrir;
    champ.parentNode.hidden = !ouvrir; // sinon le bloc vide laisse un trou au-dessus de « Retour »
    if (retour) retour.hidden = !ouvrir && estPremiereQuestion() && !state.depuisMerci;
    if (ouvrir) {
      var ta = champ.querySelector('textarea');
      /* Le texte déjà tapé reste dans le champ, même après un « Retour ». */
      ta.classList.remove('is-invalid');
      ta.focus();
    }
  }
  function showLandingQuestion(stepId) {
    var step = getStep(stepId);
    var cases = els.modal.querySelector('[data-landing-cases]');
    if (!step || !cases) return;
    state.currentQuestion = stepId;
    noterQuestionVue(stepId);

    var visibles = getVisibleStepIds(state.answers);
    var premiere = stepId === 'piece';
    var accueil = visibles[0] === stepId && !state.suite;
    /* La hauteur ne se pose que si c'est au plafond : tant qu'on ne le sait pas,
       on la compte. Au mur ou sur prise, il y en aura une de moins. */
    var total = visibles.length
      + (!state.suite && !state.answers.sortie && hauteurAvantEmail(state.answers) ? 1 : 0);
    landingTete('question', landingMot(stepId));
    landingProgres('question', visibles.indexOf(stepId) + 1, premiere || state.suite ? 0 : total + 1);
    landingTexte('sous', 'question', accueil || (state.suite === 'details' && visibles.length < 2) ? ''
      : (state.suite === 'details' ? 'Détail ' : 'Question ') + (visibles.indexOf(stepId) + 1) + ' sur ' + total);
    var promesse = els.modal.querySelector('[data-landing-promesse]');
    if (promesse) {
      promesse.hidden = !accueil;
      var nb = promesse.querySelector('span');
      if (nb) nb.textContent = (premiere ? '3 ou 4' : total) + ' questions';
    }
    var titre = els.modal.querySelector('[data-landing-titre]');
    var piece = landingPiece();
    if (titre) titre.textContent = insecable((LANDING_T.titres[stepId + '-' + state.answers.piece] || LANDING_T.titres[stepId] || step.question).replace('%s', piece ? piece.ta : 'ta pièce'));

    cases.innerHTML = '';
    cases.classList.toggle('landing-cases--grandes', !premiere);
    var erreur = cases.parentNode.querySelector('.contact-form__error'); // échec d'un envoi précédent
    if (erreur) erreur.remove();
    var choix = (step.choices || []).slice();
    /* « Je ne sais pas » existe ici pour la hauteur, pas dans le questionnaire
       commun : la réponse reste alors vide, le moteur s'en passe. */
    if (stepId === 'hauteur') choix.push({ slug: 'ne-sais-pas', label: 'Je ne sais pas' });
    choix.forEach(function (c, i) {
      var t = premiere ? (LANDING_T.pieces[c.slug] || {}) : ((LANDING_T.choix[stepId] || {})[c.slug] || {});
      var b = landingCase(
        c.slug,
        (premiere ? t.nom : landingNom(stepId, c.slug)) || c.label,
        t.sous || '',
        premiere ? (ICONS[c.icon] || '') : landingIcone(LANDING_T.icones[stepId + '-' + c.slug] ? stepId + '-' + c.slug : c.slug),
        c.slug === 'ne-sais-pas' || c.slug === 'neutre',
        state.answers[stepId] === c.slug
      );
      if (!premiere && i === choix.length - 1 && choix.length % 2) b.classList.add('landing-case--large');
      cases.appendChild(b);
    });
    if (premiere) {
      cases.appendChild(landingCase('', 'Préciser ma réponse', '', landingIcone('preciser'), true, state.answers.piece === 'autre'));
    }
    landingPrecision(false);
    showLandingEcran('s-question');
  }
  /* Les écrans se suivent au même endroit : un double tap répondrait aussi au
     suivant. landingTropTot() ignore les 300 premières millisecondes.
     Le focus va au titre : la case cliquée vient de disparaître, et un
     lecteur d'écran doit annoncer le nouvel écran. */
  function showLandingEcran(nom) {
    state.landingDepuis = Date.now();
    showScreen(nom);
    var titre = els.modal.querySelector('[data-screen="' + nom + '"] .landing-titre');
    if (titre) { titre.setAttribute('tabindex', '-1'); titre.focus({ preventScroll: true }); }
  }
  function landingTropTot() { return Date.now() - (state.landingDepuis || 0) < 300; }
  function landingRetour() {
    if (state.screen === 's-question' && estPremiereQuestion()) {
      var champ = els.modal.querySelector('[data-screen="s-question"] [data-precision]');
      if (state.depuisMerci && !(champ && !champ.hidden)) { state.suite = ''; state.questions = null; showLandingEcran('s-lead-merci'); return; }
      landingPrecision(false);
      return;
    }
    var visibles = getVisibleStepIds(state.answers);
    var i = state.screen === 's-lead' ? visibles.length : visibles.indexOf(state.currentQuestion);
    showLandingQuestion(visibles[Math.max(0, i - 1)] || visibles[0] || 'piece');
  }

  function answerCurrentQuestion(slug, label) {
    var step = state.currentQuestion;
    if (!step) return;
    /* Pièce changée après un « Retour » : la hauteur donnée pour l'ancienne ne vaut
       plus, et la nouvelle ne la redemande pas forcément. */
    if (step === 'piece' && state.answers.piece !== slug) {
      delete state.answers.hauteur;
      delete state.labels.hauteur;
    }
    state.answers[step] = slug;
    state.labels[step] = label;
    noterReponse(step); // réponse donnée MAINTENANT, cf. REPONSES_DE_CETTE_SESSION
    cleanInvisibleAnswers();
    noterEcrite(step, slug);
    persisterProjet(); // sans effet avant l'email

    /* Toujours la question suivante, même déjà répondue : après un « Retour »,
       on repasse par toutes les suivantes. */
    var visible = getVisibleStepIds(state.answers);
    var suivante = visible[visible.indexOf(step) + 1];
    if (suivante) { showLandingQuestion(suivante); return; }
    if (state.suite) { envoyerAffinage(); return; } // l'email est déjà donné
    /* PAS de sélection à l'écran avant l'email : Robin enverra son conseil. */
    noterValidation();
    showLeadScreen();
  }

  // La page derrière montre-t-elle une sélection à recharger ?
  function immersionIsOnPage() {
    return !!document.querySelector('[data-immersion]');
  }
  function getChoiceLabel(stepId, slug) {
    var step = getStep(stepId);
    if (!step) return slug;
    var choices = step.choices || [];
    for (var i = 0; i < choices.length; i++) {
      if (choices[i].slug === slug) return choices[i].label;
    }
    return slug;
  }

  // Mots des questions, pour le récap contact et les précisions.
  var MOTS_QUESTIONS = {
    piece: 'Pièce',
    taille: 'Taille',
    eclairage: 'Éclairage',
    sortie: 'Sortie électrique',
    hauteur: 'Hauteur sous plafond',
    style: 'Style'
  };

  /* ─────────────────────────────────────────────
     Écran contact (s-contact), ouvert par la carte sur-mesure du carrousel.
     Envoi AJAX vers sapi_megafilter_surmesure.
     ───────────────────────────────────────────── */
  /* Le récap projet de l'écran contact, en texte.
     ⚠️ DEUX DÉFAUTS CORRIGÉS ICI LE 28/08, ET LE SECOND PART DANS TON MAIL.
     1. L'ordre des questions était recopié à la main. Il vient maintenant de
        `clesProjet()`, la même source que l'URL et le reste du parcours : au
        premier ajout de question, cet écran suivra tout seul.
     2. Les pastilles ne portaient QUE la valeur : le visiteur lisait « Grand »
        sans savoir grand quoi, juste avant de laisser son adresse. On y remet
        le mot de la question avec `MOTS_QUESTIONS`.
        ⚠️ Ces lignes ne partent PAS dans le mail à Robin, contrairement à ce
        que j'avais écrit ici : le mail est construit côté serveur par
        `sapi_megafilter_format_project_text()`, avec sa propre table de
        libellés. Ne pas compter sur cette fonction pour corriger le mail. */
  function buildContactRecap(answers, labels) {
    var cles = (window.sapiProject && window.sapiProject.clesProjet)
      ? window.sapiProject.clesProjet()
      : ['piece', 'taille', 'eclairage', 'sortie', 'hauteur', 'style'];
    var lines = [];
    cles.forEach(function (k) {
      var slug = answers && answers[k];
      if (!slug) return;
      var valeur = (labels && labels[k]) || getChoiceLabel(k, slug) || slug;
      var motCle = MOTS_QUESTIONS[k];
      lines.push(motCle ? (motCle + ' : ' + valeur) : valeur);
    });
    return lines;
  }

  // Toggle l'état form/success de l'écran s-contact.
  function setContactScreenState(name) {
    if (!els.modal) return;
    var states = els.modal.querySelectorAll('[data-contact-state]');
    states.forEach(function (s) {
      s.hidden = (s.getAttribute('data-contact-state') !== name);
    });
  }

  /* ══════════════════════════════════════════════════════════════════════
     ENTRÉE DIRECTE PAR LA CARD SUR-MESURE — sans questionnaire, sans IA
     ──────────────────────────────────────────────────────────────────────
     L'écran s'ouvre instantanément, sans aller-retour serveur.
     ══════════════════════════════════════════════════════════════════════ */
  function showContactSurmesure() {
    var piece = state.answers && state.answers.piece ? state.answers.piece : '';
    var mien  = POSSESSIFS_MIENS[piece] || 'ma pièce';

    /* La phrase d'appoint ne s'ajoute QUE si le visiteur a déjà répondu à
       autre chose que la pièce. Elle répond à ce qu'il se demande à cet
       instant : « est-ce que je dois tout retaper ? ». La lui montrer alors
       qu'il n'a rien répondu serait un mensonge poli. */
    var cles = Object.keys(state.answers || {});
    var aDesDetails = cles.filter(function (k) { return k !== 'piece' && state.answers[k]; }).length > 0;

    var haut = SURMESURE.accueil || '';
    if (aDesDetails && SURMESURE.appoint) haut += ' ' + SURMESURE.appoint;

    showContact({
      message: haut,
      /* `contact_subject` reste vide : le modèle porte déjà tout le message,
         et un objet ajouté ici se retrouverait collé en tête du texte que le
         visiteur envoie. */
      contact_subject: '',
      /* ⚠️ `prefill` ET SURTOUT PAS `contact_message`. La différence n'est pas
         cosmétique : `contact_message` est MÉMORISÉ dans le projet, envoyé au
         journal et affiché dans le tableau de bord comme « le message du
         visiteur ». Quelqu'un qui clique la card puis referme aussitôt aurait
         donc laissé à Robin une phrase qu'il n'a jamais écrite, marquée
         « abandon ». Une colonne vide se remarque ; une colonne remplie de la
         mauvaise phrase, non.
         `prefill` ne sert qu'à garnir la zone de saisie. */
      prefill: (SURMESURE.message || '').replace('%s', mien),
      /* ⚠️ AVEC LE TIRET. `surmesure` sans tiret n'est dans aucune des deux
         listes de valeurs acceptées (sapi-project.js et functions.php) : il
         serait rejeté des DEUX côtés, en silence. Le mail perdrait son bloc
         « Type de projet » et ces demandes disparaîtraient du graphe par type
         du tableau de bord, sans que rien ne paraisse anormal. */
      contact_kind: 'sur-mesure'
    });
  }

  function showContact(payload) {
    if (!els.contactMessage || !els.contactForm) return;

    // Reset état visuel : on entre toujours par le form (pas le success).
    setContactScreenState('form');
    // Reset erreur inline si présente
    var prevErr = els.contactForm.querySelector('.contact-form__error');
    if (prevErr) prevErr.remove();
    var submitBtn = els.contactForm.querySelector('[data-contact-submit]');
    if (submitBtn) submitBtn.disabled = false;

    els.contactMessage.textContent = (payload && payload.message) || '';

    // Récap projet (mockup-11 : .chips-label + .chips > .chip simples)
    // Caché si vide — cas contact direct sans filters extraits.
    els.contactRecap.innerHTML = '';
    var recapLines = buildContactRecap(state.answers, state.labels);
    if (recapLines.length) {
      els.contactRecap.setAttribute('style', 'text-align: center;');
      var labelEl = document.createElement('div');
      labelEl.className = 'chips-label';
      labelEl.textContent = 'Ton projet';
      els.contactRecap.appendChild(labelEl);
      var chipsEl = document.createElement('div');
      chipsEl.className = 'chips';
      chipsEl.setAttribute('style', 'margin-top: 6px;');
      recapLines.forEach(function (line) {
        var chip = document.createElement('span');
        chip.className = 'chip';
        chip.textContent = line;
        chipsEl.appendChild(chip);
      });
      els.contactRecap.appendChild(chipsEl);
    } else {
      els.contactRecap.removeAttribute('style');
    }

    /* Le modèle vient de `prefill`, qui n'est pas mémorisé dans le projet (voir
       showContactSurmesure). ⚠️ On ne rogne que le début : la ligne vide
       finale existe pour que le visiteur écrive À LA LIGNE. */
    if (els.contactMessageField) {
      els.contactMessageField.value = ((payload && payload.prefill) || '').replace(/^\s+/, '');
    }

    // Email vide (le visiteur le remplit)
    var emailInput = els.contactForm.querySelector('input[name="email"]');
    if (emailInput) emailInput.value = '';

    // Persiste l'état contact dans sapiProject — utilisé par Lot C3 pour la
    // card sur-mesure en 1re position de la grille /mes-creations/.
    if (window.sapiProject && typeof window.sapiProject.setContactState === 'function') {
      state.contactOuvert = true;
      window.sapiProject.setContactState({
        action: 'contact',
        contact_kind: payload.contact_kind || null,
        contact_subject: payload.contact_subject || '',
        contact_message: payload.contact_message || '',
      });
    }

    showScreen('s-contact');

    /* ⚠️ `contact_triggered` n'était envoyé QUE dans le payload du submit,
       à côté de `contact_submitted: 1` — les deux colonnes valaient donc
       toujours la même chose. Conséquences pour Robin : la pastille
       « Abandon » du tableau était du code mort, jamais affichée, et le
       visiteur qui ATTEINT le formulaire sans l'envoyer était indiscernable
       de celui qui a simplement fermé la modale.
       C'est exactement la population des pièces hors périmètre — celles qu'on
       vient d'y router. Sans cette ligne, on les envoie vers un formulaire
       dont on ne saura jamais combien l'ont vu sans écrire. */
    SessionTracker.snapshot({ contact_triggered: 1 });
  }

  // Submission du form de contact intégré → endpoint sapi_megafilter_surmesure.
  function submitContactForm(form) {
    if (!form || !config.ajaxUrl) return;
    var submitBtn = form.querySelector('[data-contact-submit]');
    var emailInput = form.querySelector('input[name="email"]');
    var msgInput = form.querySelector('[data-contact-message-field]');

    // Validation client minimale
    var emailVal = (emailInput && emailInput.value || '').trim();
    var msgVal = (msgInput && msgInput.value || '').trim();
    if (emailInput) emailInput.classList.remove('is-invalid');
    if (msgInput) msgInput.classList.remove('is-invalid');
    var hasErr = false;
    if (!emailVal || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
      if (emailInput) emailInput.classList.add('is-invalid');
      hasErr = true;
    }
    if (!msgVal) {
      if (msgInput) msgInput.classList.add('is-invalid');
      hasErr = true;
    }
    var prevErr = form.querySelector('.contact-form__error');
    if (prevErr) prevErr.remove();
    if (hasErr) {
      var err = document.createElement('p');
      err.className = 'contact-form__error';
      err.textContent = 'Email et message sont requis.';
      form.appendChild(err);
      return;
    }

    if (submitBtn) submitBtn.disabled = true;

    var project = window.sapiProject ? window.sapiProject.get() : null;
    var contactKind    = project && project.contact_kind || '';
    var contactSubject = project && project.contact_subject || '';

    // Tracking V3 — snapshot AVANT le submit pour qu'on trace même si le
    // visiteur ferme la modale avant la confirmation serveur.
    /* ⚠️ PAS de `contact_submitted` ici. On enregistre que le visiteur a
       TENTÉ (`contact_triggered`) et ce qu'il a écrit — utile même s'il ferme
       la modale avant la confirmation. Mais l'envoi réel n'est connu que du
       serveur : les rejets anti-spam répondent « success » en silence, par
       conception, donc ce code ne peut pas les distinguer d'un vrai envoi.
       C'est `sapi_megafilter_marquer_contact_envoye()` qui écrit la vérité,
       après un wp_mail réussi. */
    SessionTracker.snapshot({
      contact_triggered: 1,
      /* ⚠️ `contact_email` N'EST PLUS ENVOYÉ. Le serveur ne le stocke plus
         (décision Robin du 27/08) : transporter une adresse pour qu'elle
         soit jetée à l'arrivée serait la promener pour rien. Elle part
         toujours dans le formulaire lui-même, qui produit le mail. */
      contact_message: msgVal,
      contact_kind: contactKind,
      contact_subject: contactSubject,
    });

    var fd = new FormData();
    fd.append('action', 'sapi_megafilter_surmesure');
    fd.append('nonce', config.nonce || '');
    fd.append('sapi_ts', config.ts || '');
    fd.append('sapi_tsig', config.tsig || '');
    fd.append('email', emailVal);
    fd.append('description', msgVal);
    fd.append('source', 'conseiller-modal');
    fd.append('source_url', window.location.href);
    // Voir sapi_megafilter_marquer_contact_envoye() : le serveur écrit lui-même
    // `contact_submitted` sur cette ligne, après un envoi réussi.
    try { fd.append('session_id', SessionTracker.getSessionId()); } catch (e) { /* swallow */ }
    if (contactKind)    fd.append('contact_kind', contactKind);
    if (contactSubject) fd.append('contact_subject', contactSubject);
    if (project) fd.append('project', JSON.stringify(project));

    fetch(config.ajaxUrl, { method: 'POST', body: fd, credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (resp) {
        if (resp && resp.success) {
          // Clear l'état contact (la demande a été envoyée, plus besoin de
          // re-router sur cette session). La card sur-mesure de la grille
          // /mes-creations/ basculera sur son état "project" ou "empty"
          // au prochain refresh subscribe.
          if (window.sapiProject && typeof window.sapiProject.setContactState === 'function') {
            window.sapiProject.setContactState(null);
          }
          setContactScreenState('success');
          return;
        }
        if (submitBtn) submitBtn.disabled = false;
        var fallback = (resp && resp.data && resp.data.fallback) ||
          "L'envoi a échoué. Tu peux m'écrire directement à " + CONTACT_EMAIL + ".";
        var errEl = document.createElement('p');
        errEl.className = 'contact-form__error';
        errEl.textContent = fallback;
        form.appendChild(errEl);
      })
      .catch(function () {
        if (submitBtn) submitBtn.disabled = false;
        var errEl = document.createElement('p');
        errEl.className = 'contact-form__error';
        errEl.textContent = "Petit souci de connexion. Tu peux réessayer ou m'écrire à " + CONTACT_EMAIL + ".";
        form.appendChild(errEl);
      });
  }

  /* ─────────────────────────────────────────────
     Open / close
     ───────────────────────────────────────────── */
  function hydrateFromProject() {
    if (!window.sapiProject) return;
    var p = window.sapiProject.get();
    state.answers = {};
    state.labels = {};
    state.precisions = {}; // les réponses repartent de zéro : leurs précisions aussi
    if (p && p.answers) {
      Object.keys(p.answers).forEach(function (k) { state.answers[k] = p.answers[k]; });
    }
    if (p && p.labels) {
      Object.keys(p.labels).forEach(function (k) { state.labels[k] = p.labels[k]; });
    }
    cleanInvisibleAnswers();
  }

  // `ecran` : 'projet' (parcours par mail) ou 'surmesure' (écran contact).
  function openModal(ecran, opts) {
    if (!els.modal) return;
    LANDING = PAGE_CONSEIL || ecran === 'projet';
    state.origine = (opts && opts.origine) || '';
    state.questions = null;
    state.suite = '';
    state.ref = '';
    state.depuisMerci = false;
    state.leadEnvoye = false;
    state.landingFini = false;
    state.affinageEnCours = false;
    state.envoyees = '';

    /* On repart de zéro, jamais d'un ancien projet mémorisé. */
    if (LANDING) {
      state.answers = {};
      state.labels = {};
      state.precisions = {};
      viderPhotos();
      remettreFormulaireEmail();
      preparerProjet(opts || {});
      demanderJeton();
    } else {
      hydrateFromProject();
    }
    state.open = true;
    state.ouverture = (state.ouverture || 0) + 1;
    els.modal.hidden = false;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';

    // Geler les notifications sapiProject pendant la modale : évite que
    // les cards en arrière-plan (Conseil/Mon projet sur /mes-creations/)
    // refilter à chaque réponse cliquée (sinon flashs visibles à travers
    // l'overlay). À closeModal(), un flush unique met tout à jour d'un coup.
    if (window.sapiProject && typeof window.sapiProject.pauseNotifications === 'function') {
      window.sapiProject.pauseNotifications();
    }

    // Tracking V3 — INSERT row (entry_point + entry_url). Doit être appelé
    // AVANT showScreen() pour que le snapshot suivant soit un UPDATE.
    // Sans effet si la session a déjà été ouverte à l'arrivée (clic sur un
    // sélecteur de pièce) : `reprendre()` rouvre alors le flux d'envois.
    SessionTracker.start();
    SessionTracker.reprendre();

    if (LANDING) showLandingQuestion(getVisibleStepIds(state.answers)[0] || 'piece');
    else showContactSurmesure();

    // Focus la card (rôle dialog) pour annoncer l'ouverture aux screen readers
    setTimeout(function () {
      if (els.modalCard && els.modalCard.focus) {
        els.modalCard.setAttribute('tabindex', '-1');
        els.modalCard.focus({ preventScroll: true });
      }
    }, 50);
  }

  /* Pièce déjà connue (« Ma sélection ») ou détails après l'email : on part des
     réponses transmises, et on ne pose que les questions qui manquent. */
  function preparerProjet(opts) {
    var connues = opts.answers || (opts.piece ? { piece: opts.piece } : null);
    if (!connues || !connues.piece || !LANDING_T.pieces[connues.piece]) return;
    Object.keys(connues).forEach(function (k) {
      state.answers[k] = connues[k];
      state.labels[k] = getChoiceLabel(k, connues[k]) || connues[k];
    });
    cleanInvisibleAnswers();
    state.questions = LANDING_T.questions.filter(function (id) { return id !== 'piece'; });
    if (opts.suite && opts.ref) {
      state.suite = opts.suite;
      state.ref = opts.ref;
      state.hauteurDonnee = hauteurDejaDonnee();
      state.questions = opts.suite === 'details' ? LANDING_T.details : state.questions.concat(LANDING_T.details);
    }
  }

  function closeModal() {
    if (!els.modal) return;
    /* Envoi en cours : on attend la réponse (quelques secondes). Fermée avant,
       un échec passerait inaperçu et la demande serait perdue. */
    if (LANDING && ((els.leadForm && els.leadForm.__envoi) || state.affinageEnCours)) return;
    if (LANDING) envoyerDetailsEnPartant();
    var sortieProjet = LANDING && (state.leadEnvoye || PAGE_CONSEIL);
    state.open = false;
    els.modal.hidden = true;
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
    /* `isConnected` : entre l'ouverture et la fermeture, la page a pu être
       redessinée (la grille se refiltre, la fiche produit change de variation).
       Rendre le focus à un élément détaché ne lève pas d'erreur — il part
       simplement sur `<body>`, c'est-à-dire nulle part. */
    if (lastTrigger && lastTrigger.isConnected && lastTrigger.focus) {
      try { lastTrigger.focus(); } catch (e) { /* swallow */ }
    }
    lastTrigger = null;
    // Tracking V3 — snapshot final via sendBeacon (résilient au unload).
    SessionTracker.finalize();
    // Reprendre les notifications sapiProject + flush l'éventuel update
    // accumulé pendant la modale (un seul refresh des cards à la fermeture).
    if (window.sapiProject && typeof window.sapiProject.resumeNotifications === 'function') {
      window.sapiProject.resumeNotifications();
    }
    dispatchConseillerClosed();
    if (LANDING) pushLandingEvent('sortie', { ecran: state.screen || '' });
    LANDING = PAGE_CONSEIL;
    /* Email donné : la croix mène au même endroit que « Voir ma sélection »
       quand la page derrière montre encore l'ancienne sélection. Sur /conseil/,
       la page derrière est vide : fermer, c'est toujours sortir.
       Court délai : laisse à GTM le temps d'envoyer l'événement. */
    if (sortieProjet && (PAGE_CONSEIL || immersionIsOnPage())) {
      var versSelection = state.leadEnvoye;
      setTimeout(function () { if (versSelection) voirMaSelection(); else window.location.href = EXIT_URL; }, 250);
    }
  }

  /* GA4 via GTM : la landing pousse ses propres événements dans le dataLayer
     (le pixel Meta / Pinterest peut s'y brancher côté GTM). Silencieux si GTM
     n'est pas chargé. */
  function pushLandingEvent(name, extra) {
    if (!LANDING) return;
    name = (PAGE_CONSEIL ? 'conseil_reseaux_' : 'projet_mail_') + name;
    try {
      window.dataLayer = window.dataLayer || [];
      var ev = { event: name };
      if (extra) Object.keys(extra).forEach(function (k) { ev[k] = extra[k]; });
      window.dataLayer.push(ev);
    } catch (e) { /* swallow */ }
  }

  /* ═══ PHOTOS (landing, 24/11) ═══════════════════════════════════════
     Réduites dans le navigateur (1600 px, JPEG) avant l'envoi : une photo
     de téléphone fait 3 à 8 Mo, ce qui ferait échouer l'envoi sur une
     connexion mobile. Le serveur les réencode ensuite de toute façon. */
  var PHOTOS_MAX = 3;
  function viderPhotos() {
    (state.photos || []).forEach(function (p) { try { URL.revokeObjectURL(p.url); } catch (e) { /* swallow */ } });
    state.photos = [];
    renderPhotos();
  }
  function reduirePhoto(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        /* 1280 px suffit pour juger une pièce et allège nettement l'envoi
           depuis un téléphone, qui était long (24/11). */
        var max = 1280;
        var r = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var w = Math.max(1, Math.round(img.naturalWidth * r));
        var h = Math.max(1, Math.round(img.naturalHeight * r));
        var c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { if (b) resolve(b); else reject(new Error('toBlob')); }, 'image/jpeg', 0.78);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }
  function renderPhotos() {
    if (!els.modal) return;
    var bloc = els.modal.querySelector('[data-lead-photos]');
    var liste = els.modal.querySelector('[data-lead-photos-liste]');
    var ajout = els.modal.querySelector('[data-action="lead-photo-ouvrir"]');
    if (liste) {
      liste.innerHTML = '';
      state.photos.forEach(function (p, i) {
        var fig = document.createElement('span');
        fig.className = 'lead-photos__item';
        var im = document.createElement('img');
        im.src = p.url;
        im.alt = 'Photo ' + (i + 1);
        var x = document.createElement('button');
        x.type = 'button';
        x.className = 'lead-photos__retirer';
        x.setAttribute('data-action', 'lead-photo-retirer');
        x.setAttribute('data-i', String(i));
        x.setAttribute('aria-label', 'Retirer la photo ' + (i + 1));
        x.textContent = '×';
        fig.appendChild(im);
        fig.appendChild(x);
        liste.appendChild(fig);
      });
    }
    if (bloc) bloc.hidden = state.photos.length === 0;
    if (ajout) ajout.hidden = state.photos.length >= PHOTOS_MAX;
  }
  function ajouterPhotos(fichiers) {
    var form = els.leadForm;
    var prev = form && form.querySelector('.lead-photos__erreur');
    if (prev) prev.remove();
    var place = PHOTOS_MAX - state.photos.length;
    var liste = Array.prototype.slice.call(fichiers || [], 0, Math.max(0, place));
    var trop = (fichiers ? fichiers.length : 0) > place;
    var echecs = 0;
    var ajout = els.modal.querySelector('[data-action="lead-photo-ouvrir"]');
    if (ajout) ajout.disabled = true;
    state.photosEnCours = true;
    return liste.reduce(function (p, f) {
      return p.then(function () {
        return reduirePhoto(f).then(function (blob) {
          if (state.photos.length >= PHOTOS_MAX) return;
          state.photos.push({ blob: blob, url: URL.createObjectURL(blob) });
        }, function () { echecs++; });
      });
    }, Promise.resolve()).then(function () {
      state.photosEnCours = false;
      if (ajout) ajout.disabled = false;
      renderPhotos();
      var msg = '';
      if (echecs) msg = echecs > 1 ? 'Ces photos n’ont pas pu être lues, essaie-en d’autres.' : 'Cette photo n’a pas pu être lue, essaie-en une autre.';
      else if (trop) msg = 'Trois photos au plus.';
      if (msg && form) {
        var err = document.createElement('p');
        err.className = 'contact-form__error lead-photos__erreur';
        err.setAttribute('role', 'alert');
        err.textContent = msg;
        var bloc = els.modal.querySelector('[data-lead-photos]');
        (bloc && !bloc.hidden ? bloc : form.querySelector('.lead-form__extras')).insertAdjacentElement('afterend', err);
      }
    });
  }

  function showLeadScreen() {
    /* Rappel des réponses à côté de la photo : « Salon, grand, au plafond ».
       Une réponse « Je ne sais pas » n'apprend rien, on la saute. */
    var piece = landingPiece();
    var rappel = [];
    // La pièce est rappelée même quand on ne l'a pas demandée (« Ma sélection »).
    ['piece'].concat(getVisibleStepIds(state.answers).filter(function (id) { return id !== 'piece'; })).forEach(function (id) {
      var slug = state.answers[id];
      if (id === 'piece') rappel.push(piece ? piece.nom : (state.labels.piece || ''));
      else if (slug && slug !== 'ne-sais-pas') rappel.push(landingNom(id, slug).toLowerCase());
    });
    landingTexte('sous', 'lead', rappel.filter(Boolean).join(', '));
    landingTete('lead', landingRepere() || 'C’est noté !');
    var etapes = getVisibleStepIds(state.answers).length + 1;
    landingProgres('lead', etapes, etapes);
    noterQuestionVue('email');
    showLandingEcran('s-lead');
    if (!state.landingFini) { // une seule fois, même après des « Retour »
      state.landingFini = true;
      pushLandingEvent('questions_finies', { piece: state.answers.piece || '' });
    }
    /* Pas de focus automatique sur l'email : sur mobile il ouvrirait le
       clavier par-dessus le texte que le visiteur doit lire d'abord. */
  }

  /* ═══ PARCOURS « PROJET PAR MAIL » SUR LE SITE (20/12) ═══════════════ */

  /* Les pages du site sont en cache : le nonce et le time-trap écrits dans le
     HTML peuvent être périmés, et le serveur jette une demande périmée EN
     SILENCE (il répond « merci »). On en demande donc des neufs à l'ouverture,
     et rien ne part sans eux. */
  var jeton = null;
  var JETON_AGE_MIN = 3500; // le serveur refuse un envoi à moins de 3 s du jeton
  function demanderJeton() {
    if (PAGE_CONSEIL) { jeton = Promise.resolve(0); return jeton; } // page jamais en cache
    var fd = new FormData();
    fd.append('action', 'sapi_conseil_jeton');
    var demande = sapiSafeFetch(config.ajaxUrl, { method: 'POST', body: fd, credentials: 'same-origin' }).then(function (r) {
      if (!r || !r.success || !r.data || !r.data.nonce) throw new Error('jeton');
      config.nonce = r.data.nonce;
      config.ts = r.data.ts;
      config.tsig = r.data.tsig;
      return Date.now();
    });
    jeton = demande;
    demande.catch(function () { if (jeton === demande) jeton = null; }); // redemandé à l'envoi
    return demande;
  }
  function avecJeton() {
    return (jeton || demanderJeton()).then(function (recu) {
      var reste = recu ? JETON_AGE_MIN - (Date.now() - recu) : 0;
      if (reste > 0) return new Promise(function (ok) { setTimeout(ok, reste); });
    });
  }

  // Une ouverture ne reprend ni l'envoi en cours ni le mot de la précédente.
  function remettreFormulaireEmail() {
    var form = els.leadForm;
    if (!form) return;
    form.reset();
    form.__envoi = false;
    form.querySelectorAll('.contact-form__error').forEach(function (e) { e.remove(); });
    var btn = form.querySelector('[data-lead-submit]');
    if (btn) { btn.disabled = false; if (form.__libelle) btn.innerHTML = form.__libelle; }
    var mot = form.querySelector('[data-lead-mot]');
    var ouvrir = form.querySelector('[data-action="lead-mot-ouvrir"]');
    if (mot) mot.hidden = true;
    if (ouvrir) ouvrir.hidden = false;
  }

  // Seulement les réponses du questionnaire commun (ni « autre », ni « je ne sais pas » sur la hauteur).
  function reponsesValides() {
    var a = {};
    Object.keys(state.answers).forEach(function (k) {
      var step = getStep(k);
      if (step && (step.choices || []).some(function (c) { return c.slug === state.answers[k]; })) a[k] = state.answers[k];
    });
    return a;
  }

  /* Sans référence, rien n'est mémorisé : le serveur n'a pas enregistré de
     demande (anti-spam), et la page ne doit pas promettre un mail. */
  function memoriserDemande(reponses, demande) {
    if (!reponses.piece || !demande.ref || !window.sapiDemande) return;
    demande.answers = reponses;
    window.sapiDemande.set(reponses.piece, demande);
    document.dispatchEvent(new CustomEvent('sapi:demande-memorisee'));
  }

  /* Détails donnés à moitié depuis l'écran « C'est envoyé ! », puis croix ou
     « Voir ma sélection » : la sélection en tient compte, donc la demande
     aussi. `keepalive` : l'envoi survit au changement de page.
     (« Modifier mes réponses » fermé en route n'envoie rien : la sélection
     affichée ne change pas non plus.) */
  function envoyerDetailsEnPartant() {
    if (!state.leadEnvoye || !state.ref) return;
    var a = reponsesValides();
    var sig = JSON.stringify(a);
    if (!state.envoyees || sig === state.envoyees) return;
    state.envoyees = sig;
    memoriserDemande(a, { ref: state.ref, affine: 1 });
    var fd = new FormData();
    fd.append('action', 'sapi_conseil_affiner');
    fd.append('ref', state.ref);
    fd.append('project', JSON.stringify({ answers: a, labels: state.labels }));
    fetch(config.ajaxUrl, { method: 'POST', body: fd, credentials: 'same-origin', keepalive: true }).catch(function () { /* page déjà quittée */ });
  }

  /* La sélection adaptée aux réponses : /mes-creations/ lit tous les critères
     dans l'adresse. `sapi_selection_directe` : arriver sur le carrousel, sans
     rejouer la phrase. Sans pièce connue, on montre tout le catalogue. */
  function voirMaSelection() {
    envoyerDetailsEnPartant();
    var a = reponsesValides();
    if (!a.piece || !window.sapiProject || !window.sapiProject.ecrireProjetDansUrl) { window.location.href = EXIT_URL; return; }
    try { window.sessionStorage.setItem('sapi_selection_directe', a.piece); } catch (e) { /* swallow */ }
    var url = new URL(EXIT_URL, window.location.origin);
    window.sapiProject.ecrireProjetDansUrl(url, a);
    window.location.assign(url.toString());
  }

  // « C'est envoyé ! » : le bouton des détails n'a de sens que s'il reste des questions.
  function showMerci() {
    var a = reponsesValides();
    // L'adresse est rappelée : une faute de frappe se voit ici ou jamais.
    landingTexte('sous', 'merci', 'Mon conseil arrive par mail sous 3 jours, à ' + state.email);
    var voir = els.modal.querySelector('[data-merci-voir]');
    var details = els.modal.querySelector('[data-merci-details]');
    var note = els.modal.querySelector('[data-merci-note]');
    if (voir) voir.textContent = a.piece ? 'Voir ma sélection' : 'Voir les créations';
    var n = (a.piece && state.ref)
      ? computeRawVisibleSteps(state.answers).filter(function (id) {
        return LANDING_T.details.indexOf(id) !== -1 && !(id === 'hauteur' && hauteurDejaDonnee());
      }).length : 0;
    if (details) details.hidden = !n;
    if (note) {
      note.hidden = !n;
      note.textContent = (n > 1 ? n + ' questions' : '1 question') + ' de plus, pour un conseil encore plus précis.';
    }
    showLandingEcran('s-lead-merci');
  }

  function ouvrirDetails() {
    state.suite = 'details';
    state.hauteurDonnee = hauteurDejaDonnee();
    state.questions = LANDING_T.details;
    state.depuisMerci = true;
    var premiere = getVisibleStepIds(state.answers)[0];
    if (premiere) showLandingQuestion(premiere);
  }

  /* Détails donnés après l'email : la même demande est complétée, puis on
     montre la sélection à jour. En cas d'échec on reste sur la question. */
  function envoyerAffinage() {
    if (state.affinageEnCours) return;
    state.affinageEnCours = true;
    var ouverture = state.ouverture;
    var reponses = reponsesValides();
    var ref = state.ref;
    var cases = els.modal.querySelector('[data-landing-cases]');
    var vieille = cases.parentNode.querySelector('.contact-form__error');
    if (vieille) vieille.remove();
    cases.classList.add('is-envoi');
    function echec(txt) {
      cases.classList.remove('is-envoi');
      if (state.ouverture !== ouverture) return;
      state.affinageEnCours = false;
      var err = document.createElement('p');
      err.className = 'contact-form__error';
      err.setAttribute('role', 'alert');
      err.textContent = txt;
      cases.insertAdjacentElement('afterend', err);
    }
    var fd = new FormData();
    fd.append('action', 'sapi_conseil_affiner');
    fd.append('ref', ref);
    fd.append('project', JSON.stringify({ answers: reponses, labels: state.labels }));
    sapiSafeFetch(config.ajaxUrl, { method: 'POST', body: fd, credentials: 'same-origin' }).then(function (resp) {
      if (!resp || !resp.success) { echec((resp && resp.data && resp.data.fallback) || 'Petit souci de mon côté. Réessaie dans un instant.'); return; }
      cases.classList.remove('is-envoi');
      var apres = resp.data && resp.data.apres ? 1 : 0; // le mail de conseil était déjà parti
      memoriserDemande(reponses, { ref: ref, affine: 1, recu: apres, apres: apres });
      if (!state.open || state.ouverture !== ouverture) return;
      state.affinageEnCours = false;
      state.leadEnvoye = true;
      state.envoyees = JSON.stringify(reponses);
      noterValidation();
      persisterProjet();
      SessionTracker.snapshot();
      pushLandingEvent('details', { piece: reponses.piece || '' });
      voirMaSelection();
    }).catch(function () { echec('Petit souci de connexion. Touche à nouveau ta réponse pour réessayer.'); });
  }

  function submitLeadForm(form) {
    if (!form || !config.ajaxUrl || form.__envoi || landingTropTot()) return;
    var submitBtn = form.querySelector('[data-lead-submit]');
    var emailInput  = form.querySelector('input[name="email"]');
    var motInput    = form.querySelector('textarea[name="commentaire"]');
    var honey       = form.querySelector('input[name="website"]');

    var emailVal  = (emailInput && emailInput.value || '').trim();
    var motVal    = (motInput && motInput.value || '').trim();

    form.querySelectorAll('.contact-form__error').forEach(function (e) { e.remove(); });
    if (emailInput) emailInput.classList.remove('is-invalid');

    /* Seul l'email est obligatoire (24/11). */
    var message = '';
    if (!emailVal || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
      if (emailInput) emailInput.classList.add('is-invalid');
      message = 'Indique ton email pour recevoir mes conseils.';
    }
    function afficherErreur(txt) {
      var err = document.createElement('p');
      err.className = 'contact-form__error';
      err.setAttribute('role', 'alert');
      err.textContent = txt;
      // Juste sous le bouton, pas en bas de formulaire où on ne la verrait pas.
      if (submitBtn) submitBtn.insertAdjacentElement('afterend', err); else form.appendChild(err);
    }
    if (message) { afficherErreur(message); return; }
    /* Photos encore en cours de réduction : elles partiraient sans elles. */
    if (state.photosEnCours) { afficherErreur('Tes photos se préparent, réessaie dans une seconde.'); return; }

    /* Verrou contre le double envoi (double tap sur mobile) : un seul mail à
       Robin, une seule ligne en base. */
    form.__envoi = true;
    if (submitBtn) submitBtn.disabled = true;

    SessionTracker.snapshot({ contact_triggered: 1, contact_message: motVal });

    var fd = new FormData();
    fd.append('action', 'sapi_conseil_lead');
    fd.append('origine', state.origine);
    fd.append('email', emailVal);
    fd.append('commentaire', motVal);
    /* Les réponses écrites partent à part : le serveur les range avec le
       mot, et leur présence suffit à faire répondre Robin lui-même. */
    fd.append('precisions', lignesPrecisions().join('\n'));
    fd.append('website', honey ? honey.value : '');
    state.photos.forEach(function (p, i) { fd.append('photos[]', p.blob, 'photo-' + (i + 1) + '.jpg'); });
    fd.append('source_url', window.location.href);
    fd.append('project', JSON.stringify({ answers: state.answers, labels: state.labels }));
    try { fd.append('session_id', SessionTracker.getSessionId()); } catch (e) { /* swallow */ }

    /* Avec des photos, l'envoi prend quelques secondes sur mobile : le bouton
       dit ce qui se passe et où on en est, au lieu de rester figé. */
    var libelleBouton = submitBtn ? submitBtn.innerHTML : '';
    form.__libelle = libelleBouton;
    var ouverture = state.ouverture; // fermée puis rouverte pendant l'envoi : voir la réponse
    var envoyees = reponsesValides();
    function etatBouton(txt) {
      if (submitBtn) submitBtn.textContent = txt;
    }
    etatBouton(state.photos.length ? 'Envoi des photos…' : 'Envoi…');

    function relacher(txt) {
      if (state.ouverture !== ouverture) return; // ce formulaire n'est plus celui de cet envoi
      form.__envoi = false;
      if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = libelleBouton; }
      afficherErreur(txt);
    }

    /* XMLHttpRequest et pas fetch : seul lui donne l'avancement de l'envoi. */
    avecJeton().then(function () {
      fd.append('nonce', config.nonce || '');
      fd.append('sapi_ts', config.ts || '');
      fd.append('sapi_tsig', config.tsig || '');
      return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', config.ajaxUrl);
      xhr.withCredentials = true;
      if (xhr.upload && state.photos.length) {
        xhr.upload.onprogress = function (ev) {
          if (!ev.lengthComputable) return;
          var pct = Math.round(ev.loaded / ev.total * 100);
          etatBouton(pct < 100 ? 'Envoi des photos… ' + pct + ' %' : 'Presque fini…');
        };
      }
      xhr.onload = function () {
        try { resolve(JSON.parse(xhr.responseText)); } catch (e) { reject(e); }
      };
      xhr.onerror = function () { reject(new Error('reseau')); };
      xhr.ontimeout = function () { reject(new Error('timeout')); };
      xhr.timeout = 90000;
      xhr.send(fd);
      });
    })
      .then(function (resp) {
        if (resp && resp.success) {
          // Email donné : le visiteur retrouvera son projet sur le site.
          var ref = (resp.data && resp.data.ref) || '';
          memoriserDemande(envoyees, { ref: ref });
          form.__envoi = false;
          if (!state.open || state.ouverture !== ouverture) return;
          state.leadEnvoye = true;
          state.ref = ref;
          state.email = emailVal;
          state.envoyees = JSON.stringify(envoyees);
          persisterProjet();
          showMerci();
          pushLandingEvent('email', { piece: state.answers.piece || '', avec_mot: motVal ? 1 : 0, nb_photos: state.photos.length });
          return;
        }
        relacher((resp && resp.data && resp.data.fallback) ||
          "L'envoi a échoué. Tu peux écrire directement à " + CONTACT_EMAIL + '.');
      })
      .catch(function () {
        relacher("Petit souci de connexion. Tu peux réessayer ou écrire à " + CONTACT_EMAIL + '.');
      });
  }

  /* Émis à chaque fermeture : /mes-creations/ met à jour son bouton. La
     sélection, elle, est rechargée par voirMaSelection(). */
  function dispatchConseillerClosed() {
    document.dispatchEvent(new CustomEvent('sapi:conseiller-closed'));
  }

  /* ─────────────────────────────────────────────
     Délégation événements
     ───────────────────────────────────────────── */
  function bindEvents() {
    // Listener global pour l'événement venant des cards Phase 2
    document.addEventListener('sapi:open-modal', function (e) {
      /* ⚠️ CE CODE CHERCHAIT `closest` SUR `document`, QUI NE L'A PAS.
         L'événement est envoyé à `document` (`document.dispatchEvent`), donc
         `e.target` EST `document` : le ternaire retombait sur `null` à chaque
         ouverture, en silence. Résultat, une personne qui navigue au clavier
         était renvoyée en haut de la page à chaque fermeture et devait tout
         retraverser. Trois ans qu'il ne faisait rien.
         L'élément déclencheur est maintenant transmis par celui qui ouvre la
         modale — il est le seul à le connaître. À défaut, on retombe sur
         l'élément qui avait le focus : c'est le bouton cliqué dans la quasi
         totalité des cas. */
      lastTrigger = (e.detail && e.detail.trigger)
        || (document.activeElement && document.activeElement !== document.body
              ? document.activeElement
              : null);
      openModal((e.detail && e.detail.state) === 'surmesure' ? 'surmesure' : 'projet', e.detail);
    });

    // ESC pour fermer
    document.addEventListener('keydown', function (e) {
      /* Landing : Échap ne doit pas éjecter le visiteur de la page. */
      if (e.key === 'Escape' && state.open && !PAGE_CONSEIL) {
        e.preventDefault();
        closeModal();
      }
    });

    // Cartes « Tu hésites ? » (grille de Mes créations, pages de catégorie).
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-projet-mail]');
      if (!b) return;
      lastTrigger = b;
      openModal('projet', { origine: b.getAttribute('data-projet-mail') });
    });

    /* Bouton arrière sur Safari : la page revient telle quelle, modale
       « C'est envoyé ! » ouverte. On repart d'une page propre. */
    window.addEventListener('pageshow', function (e) {
      if (e.persisted && state.open && LANDING && state.leadEnvoye) window.location.reload();
    });

    /* Aide rapide de la fiche produit (sapi-help-pill.js) : elle ne passe pas
       par la modale, mais reste comptée comme le parcours « fiche produit ». */
    document.addEventListener('sapi:aide-rapide', function (e) {
      var d = (e && e.detail) || {};
      SessionTracker.start();
      SessionTracker.reprendre();
      if (d.question) noterQuestionVue(d.question, 'court');
      if (d.fini) {
        REPONSES_AIDE = d.answers || {};
        Object.keys(REPONSES_AIDE).forEach(noterReponse);
        noterFinParcours();
      }
      SessionTracker.snapshot();
    });

    if (!els.modal) return;

    // Délégation : clics dans la modale (close, door, choice, back, apply)
    els.modal.addEventListener('click', function (e) {
      // Click sur l'overlay (en dehors du dialog) → ferme
      if (e.target === els.modal) {
        /* Landing : un clic à côté (desktop) ne fait pas quitter la page. */
        if (!PAGE_CONSEIL) closeModal();
        return;
      }

      var actionBtn = e.target.closest('[data-action]');
      if (!actionBtn) return;
      var action = actionBtn.getAttribute('data-action');

      switch (action) {
        case 'close':
          // Round 2 — 3.4 : bouton close visible (croix top-right)
          closeModal();
          break;
        case 'back':
          if (!landingTropTot()) landingRetour();
          break;
        case 'lead-mot-ouvrir':
        case 'lead-mot-retirer': {
          var bloc = els.modal.querySelector('[data-lead-mot]');
          var ouvrir = els.modal.querySelector('[data-action="lead-mot-ouvrir"]');
          var ouvre = (action === 'lead-mot-ouvrir');
          if (bloc) bloc.hidden = !ouvre;
          if (ouvrir) ouvrir.hidden = ouvre;
          if (bloc) {
            var ta = bloc.querySelector('textarea');
            if (ta) { if (ouvre) ta.focus(); else ta.value = ''; }
          }
          break;
        }
        case 'landing-choix': {
          if (landingTropTot()) break;
          var slugL = actionBtn.getAttribute('data-landing-slug');
          delete state.precisions[state.currentQuestion];
          answerCurrentQuestion(slugL, getChoiceLabel(state.currentQuestion, slugL) || slugL);
          break;
        }
        case 'landing-preciser':
          landingPrecision(true);
          break;
        case 'preciser-valider':
          validerPrecision();
          break;
        case 'lead-photo-ouvrir': {
          var champPhoto = els.modal.querySelector('[data-lead-photo-input]');
          if (champPhoto) { champPhoto.value = ''; champPhoto.click(); }
          break;
        }
        case 'lead-photo-retirer': {
          var iPhoto = parseInt(actionBtn.getAttribute('data-i'), 10);
          var vieilleErreur = els.leadForm && els.leadForm.querySelector('.lead-photos__erreur');
          if (vieilleErreur) vieilleErreur.remove();
          var retiree = state.photos.splice(iPhoto, 1)[0];
          if (retiree) { try { URL.revokeObjectURL(retiree.url); } catch (e) { /* swallow */ } }
          renderPhotos();
          break;
        }
        case 'lead-exit':
          // Après l'email : la sélection adaptée aux réponses.
          voirMaSelection();
          break;
        case 'projet-details':
          if (!landingTropTot()) ouvrirDetails();
          break;
      }
    });

    els.modal.addEventListener('change', function (e) {
      var t = e.target;
      if (t && t.hasAttribute && t.hasAttribute('data-lead-photo-input')) ajouterPhotos(t.files);
    });

    els.modal.addEventListener('input', function (e) {
      var t = e.target;
      if (t && t.tagName === 'TEXTAREA' && t.closest('[data-precision]')) t.classList.remove('is-invalid');
    });

    // Landing réseaux : formulaire email + un mot
    if (els.leadForm) {
      els.leadForm.addEventListener('submit', function (e) {
        e.preventDefault();
        submitLeadForm(els.leadForm);
      });
    }

    // Écran contact
    if (els.contactForm) {
      els.contactForm.addEventListener('submit', function (e) {
        e.preventDefault();
        submitContactForm(els.contactForm);
      });
    }
  }

  /* ─────────────────────────────────────────────
     Init
     ───────────────────────────────────────────── */
  function init() {
    els.modal = document.querySelector('[data-conseiller-modal]');
    if (!els.modal) return; // pas sur la page concernée
    els.modalCard     = els.modal.querySelector('[data-modal-card]');
    // Écran contact
    els.contactMessage      = els.modal.querySelector('[data-contact-message]');
    els.contactRecap        = els.modal.querySelector('[data-contact-recap]');
    els.contactForm         = els.modal.querySelector('[data-contact-form]');
    els.contactMessageField = els.modal.querySelector('[data-contact-message-field]');
    // Landing réseaux
    els.leadForm            = els.modal.querySelector('[data-lead-form]');

    bindEvents();

    /* Landing réseaux : la modale EST la page, elle s'ouvre seule. */
    if (PAGE_CONSEIL) {
      pushLandingEvent('arrivee');
      setTimeout(function () { openModal('projet'); }, 50);
    }

    /* ⚠️ LE CLIC SUR UN SÉLECTEUR DE PIÈCE COMPTE, MÊME SANS OUVRIR LA MODALE.
       Demande de Robin, recette du 28/08 : « il faut ouvrir la modale pour que
       ce soit comptabilisé, moi je voudrais que le clic sur le room-picker
       compte ». C'est un acte volontaire — la personne a choisi sa pièce — et
       il n'y avait aucune trace de ceux qui s'arrêtaient là.
       On n'ouvre la session QUE si `from` est présent, donc uniquement pour
       ces visiteurs-là. Les arrivées directes (Google, lien) continuent de ne
       compter qu'à l'ouverture de la modale : le sens du mot « session » ne
       change pas pour tout le monde d'un coup.
       ⚠️ CONSÉQUENCE À CONNAÎTRE : ces lignes existent sans réponse au
       questionnaire, sauf la pièce. Le taux de « quiz complet » va donc
       baisser mécaniquement, sans que personne n'ait changé de comportement.
       C'est le prix d'un dénominateur plus honnête. */
    /* ⚠️ LISTE BLANCHE, PAS « SI `from` EXISTE ». Ce paramètre vient de
       l'adresse. La liste ferme le VOCABULAIRE : `?from=nimportequoi` n'ouvre
       rien et n'écrit rien. Elle n'empêche pas quelqu'un de recharger dix fois
       avec `?from=home` — pour ça il faudrait une limite de fréquence sur le
       point d'entrée, qu'il n'a pas. Conséquence bornée : la table se purge, et
       ça ne fausserait qu'un compteur.
       ⚠️ ET PAS SUR UNE FICHE PRODUIT. La modale y est chargée aussi : sans ce
       garde-fou, une adresse fabriquée ouvrirait une session à l'arrivée sur
       une fiche, avant même que la pastille soit touchée. */
    var surFicheProduit = document.body
      && (document.body.classList.contains('single-product')
          || (window.location.pathname || '').indexOf('/produit/') !== -1);
    if (!surFicheProduit
        && (ORIGINE_ANNONCEE === 'home' || ORIGINE_ANNONCEE === 'conseils'
            || ORIGINE_ANNONCEE === 'mes_creations')) {
      var pieceCliquee = '';
      try {
        pieceCliquee = new URLSearchParams(window.location.search).get('piece') || '';
      } catch (e) { /* silencieux */ }
      /* La pièce part dans le MÊME envoi que la provenance — sinon Robin
         verrait « quelqu'un est venu de l'accueil » sans savoir quelle pièce.
         ⚠️ Elle n'est PAS validée ici : elle sort de l'adresse, où n'importe
         qui peut écrire n'importe quoi. C'est le serveur qui la confronte au
         questionnaire (`sapi_megafilter_sanitize_project`), parce que c'est lui
         qui écrit en base et qu'un contrôle côté navigateur se contourne. */
      SessionTracker.start(pieceCliquee ? { answers: { piece: pieceCliquee } } : null);
    }

    /* ⚠️ ON RETIRE `from` DE L'ADRESSE, ET HORS DU BLOC CI-DESSUS — donc AUSSI
       sur une fiche produit, où il n'aura rien ouvert. Sinon il survit à tout :
       une navigation interne réécrit l'adresse en préservant les paramètres
       étrangers, `from` réapparaît sur /mes-creations/, et une deuxième session
       naît pour un seul clic de sélecteur. Il a fait son office au chargement
       du script, quand `ORIGINE_ANNONCEE` l'a lu ; à partir d'ici il ne sert
       plus qu'à salir les liens que le visiteur pourrait partager. */
    try {
      var adresse = new URL(window.location.href);
      if (adresse.searchParams.has('from')) {
        adresse.searchParams.delete('from');
        window.history.replaceState({}, '', adresse.pathname + adresse.search + adresse.hash);
      }
    } catch (e) { /* silencieux : au pire le paramètre reste visible */ }
  }

  /* ⚠️ « complete », PAS « loading ». Ce fichier doit démarrer APRÈS
     `sapi-project.js` : il prépare la modale à partir du projet et pilote tout
     le parcours — or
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

  // Exposition pour debug et appels externes (Phase 4 fiche produit)
  window.sapiModalConseiller = {
    open: openModal,
    close: closeModal,
  };
})();
