/**
 * Sapi Modal Conseiller — Modale tunnel S0/S1/S3 (F2a Phase 3)
 *
 * État S0 : écran 2 portes (Je choisis / Je décris)
 * État S1 : questions guidées (boutons-cards, avance auto, retour, progress)
 * État S3 : récap (chips + phrase IA Sonnet + CTA "Voir la sélection")
 *
 * Listener : event 'sapi:open-modal' (dispatché par l'immersion /mes-creations/,
 * la pill fiche produit, ou le param ?freetext= au load)
 *   detail.state = 's0' → tunnel complet depuis le début
 *   detail.state = 's3' → récap direct (projet existant, mode Modifier)
 *
 * Phase 4 ajoutera S2 (mode texte libre).
 */
(function () {
  'use strict';

  /* ─────────────────────────────────────────────
     sapiSafeFetch (audit #5) — fetch JSON avec :
       - timeout configurable (15s Haiku, 25s Sonnet)
       - check r.ok (sinon throw HTTP <status>)
       - support d'un AbortSignal externe (cancel quand modale ferme)
     Throw une Error 'timeout' / 'aborted' / 'HTTP xxx' au caller, qui
     décide du message UX et du reset state.transition.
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
  // F2b Phase 2 — Mode court (fiche produit) : whitelist des steps autorisés
  var SHORT_STEPS = Array.isArray(config.shortSteps) ? config.shortSteps : ['piece', 'taille', 'taille_escalier', 'style'];
  var STYLE_CONSEILS = config.styleConseils || {};
  var SIZE_CONSEILS  = config.sizeConseils  || {};
  var PRODUCT_CTX = config.product || null;
  // Round 3 — Lot C2/C4 : URLs pour les CTAs de l'écran s-contact.
  var CONTACT_SURMESURE_URL = config.contactSurmesureUrl || '/sur-mesure/';
  var CONTACT_EMAIL         = config.contactEmail || 'robin@atelier-sapi.fr';
  /* Les trois textes de l'entrée directe par la card sur-mesure du carrousel,
     et les possessifs à la PREMIÈRE personne (c'est le visiteur qui écrit).
     Repli vide plutôt qu'un texte inventé : mieux vaut un champ vide qu'une
     phrase que Robin n'a jamais relue. */
  var SURMESURE        = config.surmesure || {};
  var POSSESSIFS_MIENS = config.possessifsMiens || {};
  /* Landing « Conseil de Robin » (réseaux sociaux, nov. 2026). La modale
     s'ouvre seule, pose 3 questions sur ses propres écrans (s-question) et ne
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

  /* ⚠️ LES TABLES DE TRADUCTION DU PROJET VIVENT DANS `sapi-project.js`.
     `style → essence` existait ici, dans `sapi-product-preselect.js` et dans
     `sapi-photo-swap.js` ; `taille → index` existait ici et là-bas, **avec une
     divergence réelle sur l'escalier** qui faisait appliquer une taille et en
     annoncer une autre sur le même écran. Ne pas les réintroduire.
     Seuls restent ici les libellés d'affichage, qui ne sont lus que par la
     modale. */
  var ESSENCE_LABEL      = { peuplier: 'Peuplier', okoume: 'Okoumé' };

  /* ─────────────────────────────────────────────
     State
     ───────────────────────────────────────────── */
  var state = {
    open: false,
    screen: null,         // 's0' | 's1' | 's2-chat' | 's3' | 's-product-recap'
    answers: {},
    labels: {},
    currentQuestion: null,
    questionHistory: [],  // pile des questions traversées (pour Retour)
    transition: false,    // F2a-bis : true pendant l'écran "Robin réfléchit"
    aiController: null,   // Audit #7 : AbortController de la requête IA en cours, abort sur close/replace
    shortMode: false,     // F2b Phase 2 — true quand ouvert depuis fiche produit
    /* Où revenir après avoir corrigé une réponse depuis une pastille.
       `null` = on n'édite pas. Sinon `'s3'` (écran « Voir ton projet ») ou
       `'product'` (récap de la fiche produit).
       ⚠️ C'était un BOOLÉEN `editFromS3`, et le retour était codé en dur vers
       l'écran S3. Rendre les pastilles du récap produit cliquables avec ce
       booléen aurait éjecté le visiteur de la fiche qu'il regardait : le bouton
       principal de S3 fait quitter le produit.
       ⚠️ Une DESTINATION, pas un second drapeau. Ce drapeau-ci a déjà fui d'une
       ouverture à l'autre une fois ; en ajouter un deuxième rouvrirait la même
       famille de défaut. */
    retourApresEdition: null,
    /* Réponses écrites (« Préciser ma réponse ») et valeurs des sliders.
       Une précision ne compte que tant que la réponse de sa question vaut
       encore le slug avec lequel elle a été donnée : voir precisionsActives(). */
    precisions: {},       // { stepId: { texte, slug } }
    mesures: {},          // { taille: 18, hauteur: 2.7 }
    photos: [],           // landing : [{ blob, url }] déjà réduites, 3 au plus
    origine: '',          // parcours par mail : 'selection' | 'carte' | 'categorie'
    questions: null,      // parcours par mail : questions de CETTE ouverture (null = toutes)
    suite: '',            // après l'email : 'details' | 'tout' (on complète la même demande)
    ref: '',              // référence de la demande, rendue par le serveur
    depuisMerci: false,   // détails ouverts depuis l'écran « C'est envoyé ! »
    chat: {
      conversation: [],   // [{role:'user'|'assistant', content:'...'}]
      sessionId: null,
      status: 'idle',     // 'idle' | 'thinking'
      maxUserMessages: config.maxMessages || 15,
      // Catégorie déduite par le serveur quand il n'en trouve qu'UNE. Sert de
      // destination au bouton « Voir… » lorsque le projet n'a pas de pièce.
    },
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
  /* ⚠️ LU AU CHARGEMENT DU SCRIPT, AVANT TOUT LE RESTE — ne pas déplacer.
     `init()` retire `?freetext=` de l'URL puis ouvre la modale 100 ms plus
     tard. Lu plus tard, on relirait une adresse DÉJÀ NETTOYÉE et la phrase
     serait perdue : c'est la seule occasion de l'attraper.
     ⚠️ CE QU'ELLE NE SERT PLUS À FAIRE (28/08) : décider de la provenance.
     `entry_point` répond désormais à « sur quelle PAGE ? » et pas à « par
     quelle méthode ? » — avoir écrit une phrase n'est pas un endroit. La
     phrase elle-même part dans `ai_freetext_input`.
     ⚠️ CETTE COLONNE NE DIT PAS « le visiteur a écrit quelque part » : elle ne
     contient QUE ce qui a été saisi avant l'arrivée, dans un des sélecteurs.
     Quelqu'un qui clique une pièce puis écrit DANS la modale la laisse vide —
     ses mots sont dans `ai_chat_messages`.
     `entry_url` ne portera donc plus `freetext` non plus : sans importance,
     puisque la phrase a sa propre colonne. */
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
  /* Le visiteur n'a rien RETAPÉ, mais il a explicitement VALIDÉ son projet —
     « Voir ma sélection » depuis le récap, « Appliquer cette sélection » sur
     une fiche produit, et « Voir la sélection » à la sortie du chat. C'est un
     acte d'aujourd'hui, pas un souvenir de localStorage.
     Les trois appellent `noterValidation()` — le troisième ne le faisait pas,
     et sa session partait sans pièce. Si un quatrième chemin de validation
     apparaît un jour, il doit l'appeler aussi.
     Sans ça, le visiteur fidèle qui revient, valide et repart disparaissait des
     statistiques : la règle « rien de répondu, rien d'enregistré » supprimait
     bien les lignes en double, mais elle emportait aussi les vrais retours.
     Une confirmation vaut une réponse. */
  function noterValidation() {
    Object.keys(state.answers || {}).forEach(noterReponse);
  }

  /* ⚠️ MÊME RAISONNEMENT QUE `REPONSES_DE_CETTE_SESSION`, POUR LE CONSEIL.
     L'export du 28/08 l'a montré noir sur blanc : sur 31 lignes portant un
     conseil, 9 nommaient une AUTRE pièce que la leur (« Pour ton salon… » sur
     une session cuisine) et 2 en portaient un sans avoir aucune pièce. Le
     conseil partait sans condition, y compris quand il traînait dans le
     localStorage depuis une visite d'il y a trois semaines.
     Une colonne vide se remarque. Une colonne remplie de la mauvaise phrase,
     non : Robin l'aurait lue comme ce que Robin a dit à ce visiteur-là.
     On n'envoie donc que ce qui a été produit pendant cette visite. */
  var CONSEIL_DE_CETTE_SESSION = false;
  function noterConseil() { CONSEIL_DE_CETTE_SESSION = true; }

  /* La pièce hors catalogue signalée par l'IA pendant cette visite. Sert
     uniquement au tableau de bord de Robin : savoir quelles pièces on lui
     demande et qu'il ne fait pas. Jamais affichée au visiteur. */
  var PIECE_HORS_PERIMETRE = '';
  function noterPieceHorsPerimetre(mot) {
    /* ⚠️ ON ÉCRASE AUSSI AVEC DU VIDE, ET C'EST VOULU. Si le visiteur parle
       d'abord d'une salle de bain puis redécrit son projet en salon, l'IA ne
       renvoie plus de pièce hors périmètre : garder l'ancien mot collerait
       « salle de bain » à une session qui a fini sur un salon, et gonflerait
       le classement de Robin avec des demandes qui n'existent pas. */
    PIECE_HORS_PERIMETRE = (typeof mot === 'string' && mot) ? mot : '';
  }

  /* Questions vues, pour savoir où les gens décrochent (18/12). Lu par
     inc/sapi-conseiller-parcours.php. « Vue » = affichée à l'écran : une
     question jamais posée à quelqu'un n'y figure pas. Un parcours fini le
     reste, même si on rouvre ensuite pour corriger une réponse. */
  var TRACE = { parcours: '', vues: [], derniere: '', fin: '' };
  function noterQuestionVue(stepId) {
    if (!stepId || TRACE.fin === 'fini') return;
    if (state.suite) return; // détails donnés après l'email : le parcours est déjà fini
    /* Corriger une réponse depuis le récap n'est pas remplir un
       questionnaire : le projet était déjà complet. */
    if (state.retourApresEdition && state.answers[stepId]) return;
    var parcours = LANDING ? (PAGE_CONSEIL ? 'conseil' : 'projet') : (state.shortMode ? 'court' : 'complet');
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
  // 'fini' : questions terminées · 'chat' : a préféré écrire à l'IA.
  function noterFinParcours(fin) {
    if (TRACE.parcours && TRACE.fin !== 'fini') TRACE.fin = fin;
  }

  var ENTREE_FREETEXT = '';
  /* Posée par les TROIS sélecteurs de pièce : `from=home` (accueil),
     `from=conseils` (Conseils éclairés), `from=mes_creations` (le sélecteur qui
     sert de hero à /mes-creations/ tant qu'aucune pièce n'est choisie).
     Lue au chargement du script, comme `freetext` et pour la même raison :
     l'adresse est réécrite ensuite — et depuis le 28/08, `from` en est même
     retiré explicitement une fois la session ouverte.
     Le champ libre de l'accueil et de Conseils porte les DEUX paramètres : la
     phrase part dans `ai_freetext_input`, la provenance reste celle de la PAGE.
     Celui de /mes-creations/ est un formulaire GET natif, sans JavaScript : il
     ne porte que `freetext`, et sa provenance sort correctement du test de
     chemin plus bas. */
  var ORIGINE_ANNONCEE = '';
  try {
    var qs = new URLSearchParams(window.location.search);
    ENTREE_FREETEXT = qs.get('freetext') || '';
    ORIGINE_ANNONCEE = qs.get('from') || '';
  } catch (e) { /* URLSearchParams indisponible — silencieux */ }

  var SessionTracker = (function () {
    var sessionId = null;
    var aiCallCount = 0;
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
      /* ⚠️ CETTE COLONNE RÉPOND À « SUR QUELLE PAGE ? », PAS À « COMMENT ? ».
         Décision Robin du 28/08. Elle contenait aussi `freetext`, qui est une
         MÉTHODE (avoir écrit une phrase plutôt que cliqué une pièce) et non un
         endroit : une même page pouvait donc ressortir sous deux provenances,
         et il fallait arbitrer entre les deux dans un ordre que rien ne rendait
         évident. C'est ce mélange qui m'a fait casser le compteur du texte
         libre en réparant celui de l'accueil.
         Une seule question par colonne. On ne perd rien : la phrase saisie
         AVANT l'arrivée, sur un des trois sélecteurs, part dans
         `ai_freetext_input`. (Celles tapées DANS la modale — champ de la
         première question, messages du chat — vivent dans `ai_chat_messages`,
         et n'ont jamais eu de rapport avec cette colonne.)
         `freetext` reste lisible dans le tableau pour les anciennes lignes,
         mais plus rien ne l'écrit. */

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
      /* ⚠️ DEUX GARDE-FOUS, MÊME PRINCIPE : on n'enregistre que ce qui a été
         fait PENDANT cette visite. `answers` est gardé par
         REPONSES_DE_CETTE_SESSION, `advice_text` par CONSEIL_DE_CETTE_SESSION.
         Les champs de contact partent sans condition, et ils DOIVENT donc
         rester propres à cette visite. ⚠️ C'est pour ça que l'entrée par la
         card sur-mesure ne remplit PAS `contact_message` mais une clé
         `prefill` qui ne va nulle part : sinon un simple clic déposerait ici
         une phrase que le visiteur n'a jamais écrite, et le tableau de bord
         l'afficherait comme son message, marqué « abandon ».
         Ne pas retirer l'une de ces deux conditions en croyant simplifier :
         c'est exactement le défaut mesuré sur l'export du 28/08.
         Le projet mémorisé vient peut-être d'une visite d'il y a trois
         semaines : l'enregistrer ferait passer une simple ouverture de modale
         pour un questionnaire rempli. Voir REPONSES_DE_CETTE_SESSION.
         Conséquence assumée : une session « ouverte puis refermée » n'a plus
         ni pièce ni réponses en base. C'est la vérité — et ça supprime du même
         coup les lignes en double d'un visiteur qui ouvre la pastille sur
         quatre fiches produit. */
      var aReponduIci = Object.keys(REPONSES_DE_CETTE_SESSION).length > 0;
      if (project) {
        /* Envoyé même vide : le serveur efface les questions absentes. Et
           nettoyé, car le projet mémorisé garde la taille de pièce après un
           passage à « Cage d'escalier ». */
        if (aReponduIci && project.answers) {
          payload.answers = (!LANDING && window.sapiProject && window.sapiProject.cleanInvisibleAnswers)
            ? window.sapiProject.cleanInvisibleAnswers(project.answers, STEPS)
            : project.answers;
          /* Aide rapide sans pièce connue : le nettoyage retire la taille (une
             taille « sans pièce » n'est pas visible), or elle a été donnée. */
          payload.answers = Object.assign({}, REPONSES_AIDE, payload.answers);
        }
        if (project.advice_text && CONSEIL_DE_CETTE_SESSION) {
          payload.advice_text = project.advice_text;
        }
        if (project.contact_kind) payload.contact_kind = project.contact_kind;
        /* La pièce que le catalogue ne couvre pas, telle que le visiteur l'a
           nommée. Vit dans `state`, pas dans le projet : ce n'est pas une
           réponse du visiteur, c'est une observation faite pendant CETTE
           conversation — la mémoriser d'une visite à l'autre la collerait à des
           sessions qui n'ont rien demandé de tel. */
        if (PIECE_HORS_PERIMETRE) payload.piece_hors_perimetre = PIECE_HORS_PERIMETRE;
        if (project.contact_subject) payload.contact_subject = project.contact_subject;
        if (project.contact_message) payload.contact_message = project.contact_message;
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
      // Conversation chat
      if (state.chat && state.chat.conversation && state.chat.conversation.length) {
        payload.ai_chat_messages = state.chat.conversation;
      }
      /* La phrase saisie sur la home. Le serveur sait la stocker depuis le
         début (`ai_freetext_input`) mais le client ne l'envoyait JAMAIS : la
         colonne était vide sur 100 % des lignes, `ai_freetext_used` restait à
         0, l'encart « saisie initiale » du détail ne s'affichait jamais, et
         surtout la recherche du tableau de bord — qui promet « texte libre » —
         interrogeait une colonne toujours NULL. */
      if (ENTREE_FREETEXT) payload.ai_freetext_input = ENTREE_FREETEXT;
      if (aiCallCount > 0) payload.ai_call_count = aiCallCount;
      /* ⚠️ `matching_product_ids` N'EST PLUS ENVOYÉ, ET C'EST VOULU.
         Un scan du DOM cherchait ici `ul.products li.product` et la classe
         `is-filtered-out` : **ni l'un ni l'autre n'existe dans ce thème** (la
         grille est `#sapi-product-grid > .product-card-cinetique`, la classe
         est `is-cat-filtered`). Deux sélecteurs faux, aucune erreur levée, une
         colonne vide depuis le premier jour — et l'écran « Catalogue présenté »
         du détail ne s'est donc jamais affiché.
         ⚠️ NE PAS « RÉPARER » LES SÉLECTEURS : même justes, ils viseraient la
         grille BASSE du catalogue, alors que ce que le visiteur voit comme sa
         sélection est le carrousel de l'immersion (4 modèles). Le scan répondrait
         à la mauvaise question.
         La bonne source est le serveur, qui calcule déjà cette liste dans les
         deux endpoints IA. La rattacher à la session est un chantier à part,
         noté dans questions_ouvertes.md. */
      return payload;
    }

    /* ⚠️ IDEMPOTENT DEPUIS LE 28/08. `start()` peut désormais être appelé à
       deux moments : à l'arrivée quand le visiteur vient de cliquer un
       sélecteur de pièce, puis à l'ouverture de la modale. Sans ce garde-fou,
       le second appel remettrait `aiCallCount` à zéro et renverrait un
       `entry_point` — ce qui est inoffensif en base (même `session_id`, donc
       même ligne) mais effacerait le compteur d'appels IA au pire moment. */
    var demarree = false;
    function start(extra) {
      if (demarree) return;
      demarree = true;
      aiCallCount = 0;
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

    function incrementAiCallCount() {
      aiCallCount++;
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
      incrementAiCallCount: incrementAiCallCount,
      /* Exposé pour que le formulaire de contact puisse le transmettre au
         serveur : c'est lui, et lui seul, qui saura marquer la session comme
         « mail réellement reçu ». */
      getSessionId: getSessionId,
    };
  })();

  /* ─────────────────────────────────────────────
     Helpers visibilité (proxy vers sapiProject — Round 2 / 3.2)
     ───────────────────────────────────────────── */
  // Visibilité BRUTE (sans short mode) — utilisée par cleanInvisibleAnswers
  // pour ne pas effacer eclairage/sortie/hauteur/table juste parce qu'on est
  // sur une fiche produit en short mode.
  function computeRawVisibleSteps(answers) {
    if (window.sapiProject && typeof window.sapiProject.computeVisibleStepIds === 'function') {
      return window.sapiProject.computeVisibleStepIds(answers, STEPS);
    }
    return [];
  }

  // Visibilité effective pour le flow modale : applique le filtre mode court
  // si actif. C'est la liste utilisée pour les questions affichées, la barre
  // de progression, les chips récap et le routing fin-de-parcours.
  function getVisibleStepIds(answers) {
    var visible = computeRawVisibleSteps(answers);
    if (state.shortMode) {
      visible = visible.filter(function (id) { return SHORT_STEPS.indexOf(id) !== -1; });
    }
    /* Landing réseaux : 3 questions seulement (Robin, 17/12), listées dans
       sapi_conseil_landing_textes(). Le moteur de sélection se passe des
       autres : sans « éclairage », la pièce compte en éclairage principal ;
       sans style, l'essence n'est pas orientée ; sans hauteur, les suspensions
       verticales ne sont proposées que pour un escalier. */
    if (LANDING) {
      var posees = state.questions || LANDING_T.questions;
      visible = visible.filter(function (id) { return posees.indexOf(id) !== -1; });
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

  function getDynamicQuestion(step) {
    if (step.dynamic_question && step.dynamic_question.piece) {
      var p = state.answers.piece;
      if (p && step.dynamic_question.piece[p]) return step.dynamic_question.piece[p];
    }
    return step.question;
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

  /* ═══════════════════════════════════════════════════════════════════
     RÉPONSES LIBRES ET SLIDERS (24/11)
     ───────────────────────────────────────────────────────────────────
     Sous les cartes, « Préciser ma réponse » ouvre un champ libre. Une
     réponse écrite veut dire que le cas sort des cases : c'est Robin qui
     répond. Landing réseaux → la demande passe en manuel (le texte part
     avec le mot). Conseiller du site → pas de sélection à l'écran, on
     bascule sur le contact, précisions pré-remplies.
     Taille et hauteur : un slider remplace les cartes. Le slider SEUL ne
     déclenche rien de manuel : il donne la catégorie (seuils validés par
     Robin le 24/11) et la valeur exacte voyage dans le libellé.
     ⚠️ Une réponse écrite prend un slug EXISTANT (`ne-sais-pas`) pour que
     le parcours continue normalement. Seule la pièce écrite prend `autre`,
     ajouté aux règles de visibilité de guide-data.php ; il n'est JAMAIS
     mémorisé dans le projet (voir persisterProjet) : les autres pages ne
     connaissent pas cette pièce.
     ═══════════════════════════════════════════════════════════════════ */
  /* Espace insécable avant ? ! : ; — sinon un titre passe à la ligne pour
     un « ? » tout seul (Robin, 30/11). */
  function insecable(t) { return String(t || '').replace(/ ([?!:;])/g, '\u00A0$1'); }

  var PRECISABLES = ['piece', 'taille', 'taille_escalier', 'sortie', 'hauteur'];
  var PRECISION_MAX = 200;
  var PRECISION_EXEMPLES = {
    piece: 'Ex. : une mezzanine sous les toits',
    taille: 'Ex. : 35 m², en forme de L',
    taille_escalier: 'Ex. : escalier en colimaçon, 6 m de haut',
    sortie: 'Ex. : sortie décentrée, deux points lumineux',
    hauteur: 'Ex. : 4,20 m sous rampant'
  };
  var SLIDERS = {
    taille: {
      min: 5, max: 60, pas: 1, defaut: 15, unite: 'm²',
      presets: { petite: 9, moyenne: 18, grande: 35 },
      aria: 'Surface de la pièce en mètres carrés',
      reperes: [5, 12, 25, 60],
      versSlug: function (v) { return v < 12 ? 'petite' : (v <= 25 ? 'moyenne' : 'grande'); }
    },
    hauteur: {
      min: 2.2, max: 5, pas: 0.05, defaut: 2.4, unite: 'm',
      presets: { standard: 2.4, confortable: 2.7, haute: 3.5 },
      aria: 'Hauteur sous plafond en mètres',
      reperes: [2.2, 2.5, 3, 5],
      versSlug: function (v) { return v < 2.5 ? 'standard' : (v <= 3 ? 'confortable' : 'haute'); }
    }
  };

  function nombreMesure(cfg, v) {
    return cfg.pas < 1 ? String(Math.round(v * 100) / 100).replace('.', ',') : String(Math.round(v));
  }
  function texteMesure(cfg, v) {
    return nombreMesure(cfg, v) + ' ' + cfg.unite + (v >= cfg.max ? ' et +' : '');
  }
  function lireSlider(range, cfg) {
    var v = parseFloat(range.value);
    if (isNaN(v)) v = cfg.defaut;
    v = Math.round(v * 100) / 100;
    return Math.min(cfg.max, Math.max(cfg.min, v));
  }
  function majAffichageSlider(range) {
    var bloc = range.closest('[data-slider]');
    var cfg = bloc && SLIDERS[bloc.getAttribute('data-slider')];
    if (!cfg) return;
    var v = lireSlider(range, cfg);
    var val = bloc.querySelector('[data-slider-val]');
    if (val) val.textContent = range.__touche ? texteMesure(cfg, v) : '…';
    range.style.setProperty('--pct', ((v - cfg.min) / (cfg.max - cfg.min) * 100) + '%');
    range.setAttribute('aria-valuetext', texteMesure(cfg, v));
    // Le bouton allumé suit le curseur s'il a bougé, sinon le dernier bouton cliqué.
    var actif = range.__touche ? cfg.versSlug(v) : (bloc.__seg || '');
    bloc.querySelectorAll('.q-seg__btn').forEach(function (b) {
      var on = b.getAttribute('data-seg') === actif;
      b.classList.toggle('is-selected', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var ok = bloc.querySelector('.q-slider__valider');
    if (ok) ok.disabled = !actif;
  }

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
      return (S3_KEY_LABELS[p.step] || p.step) + ' : ' + p.texte;
    });
  }

  /* ⚠️ `autre` NE SORT JAMAIS DE LA MODALE. Les sélecteurs de pièce, la
     page /mes-creations/ et le serveur ne connaissent que les 7 pièces.
     Sans pièce valable, on écrit le projet SANS pièce, et en `set` : un
     `update` aurait gardé la pièce d'une visite précédente. */
  function persisterProjet(fusion) {
    if (!window.sapiProject) return;
    /* ⚠️ LANDING : RIEN N'EST MÉMORISÉ AVANT L'EMAIL (Robin, 24/11). Sinon
       « Non merci » menait au site avec la sélection déjà prête, et le mail
       n'avait plus d'intérêt. Écrit une seule fois, après un envoi réussi. */
    if (LANDING && !state.leadEnvoye) return;
    var a = {}, l = {};
    var retire = false;
    Object.keys(state.answers).forEach(function (k) {
      var slug = state.answers[k];
      var step = getStep(k);
      /* ⚠️ Seuls les slugs du questionnaire sortent de la modale. `autre`
         (pièce écrite) et `ne-sais-pas` sur une question qui ne l'a pas
         (escalier, hauteur) resteraient sinon en mémoire après un
         rechargement, sans leur précision. */
      if (step && !(step.choices || []).some(function (c) { return c.slug === slug; })) { retire = true; return; }
      a[k] = slug;
      /* Le texte libre reste dans la modale : la mémoire garde le libellé
         de la catégorie, pas la phrase du visiteur. */
      var p = state.precisions[k];
      var ecrite = p && p.slug === slug && state.labels[k] === precisionCourte(p.texte);
      var lab = ecrite ? getChoiceLabel(k, slug) : state.labels[k];
      if (lab) l[k] = lab;
    });
    if (retire) fusion = false;
    if (fusion) window.sapiProject.update(a, l);
    else window.sapiProject.set(a, l);
  }

  // Bloc sous les cartes : slider, « Je ne sais pas », « Préciser ma réponse ».
  function renderExtras(choicesEl, stepId, avecPrecision) {
    if (!choicesEl || !choicesEl.parentNode) return;
    var box = choicesEl.nextElementSibling;
    if (!box || !box.hasAttribute('data-question-extras')) {
      box = document.createElement('div');
      box.className = 'question-extras';
      box.setAttribute('data-question-extras', '');
      choicesEl.parentNode.insertBefore(box, choicesEl.nextSibling);
    }
    box.innerHTML = '';
    var step = getStep(stepId);
    var cfg = SLIDERS[stepId];
    /* Taille et hauteur (maquette validée le 30/11) : UN cadre qui mêle les
       deux. Trois boutons en haut (Petit / Standard / Grand), le slider
       dessous, liés : un bouton place le curseur sur une valeur typique, le
       curseur allume le bouton correspondant. « Valider » passe à la suite.
       Les cartes habituelles sont masquées sur ces deux questions. */
    choicesEl.style.display = cfg ? 'none' : '';
    var outils = document.createElement('div');
    outils.className = 'q-outils';

    if (cfg) {
      var mesure = state.mesures[stepId];
      var aMesure = (typeof mesure === 'number' && cfg.versSlug(mesure) === state.answers[stepId]);
      var bloc = document.createElement('div');
      bloc.className = 'q-slider';
      bloc.setAttribute('data-slider', stepId);
      /* Catégorie choisie par bouton (sans mesure) : gardée pour Valider. */
      var dejaSlug = state.answers[stepId];
      var vraies = (step && step.choices || []).filter(function (c) { return c.slug !== 'ne-sais-pas'; });
      bloc.__seg = (!aMesure && vraies.some(function (c) { return c.slug === dejaSlug; })) ? dejaSlug : '';

      var seg = document.createElement('div');
      seg.className = 'q-seg';
      vraies.forEach(function (c) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'q-seg__btn';
        b.setAttribute('data-action', 'seg-choisir');
        b.setAttribute('data-seg', c.slug);
        var l = document.createElement('span'); l.className = 'q-seg__label'; l.textContent = c.label; b.appendChild(l);
        if (c.dim) { var d = document.createElement('span'); d.className = 'q-seg__dim'; d.textContent = c.dim; b.appendChild(d); }
        seg.appendChild(b);
      });

      var val = document.createElement('div');
      val.className = 'q-slider__val';
      val.setAttribute('aria-hidden', 'true');
      val.innerHTML = '<span class="q-slider__ou">ou au plus juste :</span> <span data-slider-val></span>';
      var range = document.createElement('input');
      range.type = 'range';
      range.className = 'q-slider__range';
      range.min = String(cfg.min);
      range.max = String(cfg.max);
      range.step = String(cfg.pas);
      range.value = String(aMesure ? mesure : (cfg.presets[bloc.__seg] || cfg.defaut));
      range.setAttribute('aria-label', cfg.aria);
      /* Touché = une vraie mesure donnée par le visiteur. Un bouton seul
         n'en est pas une : on n'inventera pas « 18 m² ». */
      range.__touche = aMesure;
      var ok = document.createElement('button');
      ok.type = 'button';
      ok.className = 'q-slider__valider';
      ok.setAttribute('data-action', 'slider-valider');
      ok.textContent = 'Valider';
      bloc.appendChild(seg);
      bloc.appendChild(val);
      bloc.appendChild(range);
      bloc.appendChild(ok);
      box.appendChild(bloc);
      majAffichageSlider(range);

      if ((step && step.choices || []).some(function (c) { return c.slug === 'ne-sais-pas'; })) {
        var nsp = document.createElement('button');
        nsp.type = 'button';
        nsp.className = 'q-preciser q-preciser--nsp';
        nsp.setAttribute('data-action', 'slider-nsp');
        nsp.textContent = getChoiceLabel(stepId, 'ne-sais-pas') || 'Je ne sais pas';
        outils.appendChild(nsp);
      }
    }

    if (avecPrecision && PRECISABLES.indexOf(stepId) !== -1) {
      var deja = state.precisions[stepId];
      var texteDeja = (deja && state.answers[stepId] === deja.slug) ? deja.texte : '';
      var ouvrir = document.createElement('button');
      ouvrir.type = 'button';
      ouvrir.className = 'q-preciser';
      ouvrir.setAttribute('data-action', 'preciser-ouvrir');
      ouvrir.textContent = 'Préciser ma réponse';
      ouvrir.hidden = !!texteDeja;
      var champ = document.createElement('div');
      champ.className = 'q-precision';
      champ.setAttribute('data-precision', '');
      champ.hidden = !texteDeja;
      var ta = document.createElement('textarea');
      ta.rows = 3;
      ta.maxLength = PRECISION_MAX;
      ta.placeholder = PRECISION_EXEMPLES[stepId] || '';
      ta.setAttribute('aria-label', 'Préciser ma réponse');
      ta.value = texteDeja;
      var pied = document.createElement('div');
      pied.className = 'q-precision__pied';
      var note = document.createElement('span');
      note.textContent = 'Je lirai ta précision moi-même.';
      var valider = document.createElement('button');
      valider.type = 'button';
      valider.className = 'q-precision__valider';
      valider.setAttribute('data-action', 'preciser-valider');
      valider.textContent = 'Valider';
      pied.appendChild(note);
      pied.appendChild(valider);
      champ.appendChild(ta);
      champ.appendChild(pied);
      outils.appendChild(ouvrir);
      box.appendChild(champ);
    }
    if (outils.firstChild) box.insertBefore(outils, box.firstChild);
    box.hidden = !box.firstChild;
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

  /* Une seule porte de sortie pour le slider, « Je ne sais pas » et le
     champ libre : un texte tapé n'est jamais perdu, quel que soit le bouton
     pressé ensuite. */
  function validerExtras(source) {
    var stepId = state.currentQuestion;
    if (!stepId) return;
    var box = extrasCourants();
    var texte = lirePrecisionOuverte();
    if (source === 'precision' && !texte) {
      var ta = box && box.querySelector('[data-precision] textarea');
      if (ta) { ta.classList.add('is-invalid'); ta.focus(); }
      return;
    }
    var cfg = SLIDERS[stepId];
    var range = box && box.querySelector('.q-slider__range');
    var slug = '', label = '';
    if (source === 'nsp') {
      slug = 'ne-sais-pas';
    } else if (cfg && range && !range.__touche && range.closest('[data-slider]').__seg) {
      // Un bouton, pas de mesure : la catégorie seule.
      slug = range.closest('[data-slider]').__seg;
      delete state.mesures[stepId];
    } else if (cfg && range && range.__touche) {
      var v = lireSlider(range, cfg);
      slug = cfg.versSlug(v);
      state.mesures[stepId] = v;
      label = (getChoiceLabel(stepId, slug) || slug) + ' · ' + texteMesure(cfg, v);
    }
    if (!slug) slug = (stepId === 'piece') ? 'autre' : 'ne-sais-pas';
    if (slug === 'ne-sais-pas' && cfg) delete state.mesures[stepId];

    if (texte) {
      state.precisions[stepId] = { texte: texte, slug: slug };
      if (!label) label = precisionCourte(texte);
    } else {
      delete state.precisions[stepId];
    }
    if (!label) label = getChoiceLabel(stepId, slug) || 'Je ne sais pas';
    answerCurrentQuestion(slug, label);
  }

  /* Conseiller du site : des précisions = Robin répond par mail. */
  function showContactPrecisions() {
    persisterProjet(false);
    showContact({
      message: 'Tu m’as donné des précisions : je préfère regarder ton projet moi-même. Laisse-moi ton mail, je te réponds par mail.',
      contact_subject: '',
      prefill: 'Mes précisions :\n' + lignesPrecisions().join('\n') + '\n\n',
      contact_kind: 'simple'
    });
  }

  /* ═══ LANDING RÉSEAUX : LES 3 QUESTIONS (17/12) ═══════════════════════
     Écran à part (`s-question`), pour ne rien changer au Conseiller du site.
     Les réponses passent par answerCurrentQuestion(), comme partout : mêmes
     slugs, même suivi, même moteur. Seuls les mots et les cases diffèrent,
     et ils viennent de sapi_conseil_landing_textes(). */
  function landingPiece() { return LANDING_T.pieces[state.answers.piece] || null; }
  function landingNom(stepId, slug) {
    var c = (LANDING_T.choix[stepId] || {})[slug];
    if (!c) return '';
    var piece = landingPiece();
    return (piece && piece.f && c.nomF) ? c.nomF : c.nom;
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
    if (stepId === 'sortie') {
      var t = state.answers.taille;
      if (t !== 'petite' && t !== 'grande') return 'Parfait !';
      var nom = piece.la.replace(/^(le|la) /, '');
      return (piece.f ? 'Une ' : 'Un ') + landingNom('taille', t).toLowerCase() + ' ' + nom + ', parfait !';
    }
    return 'Va pour ' + piece.la + ' !';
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
    /* Pièce pas encore choisie : taille et emplacement suivront, on annonce 3. */
    var total = premiere ? 3 : visibles.length;
    landingTexte('mot', 'question', landingMot(stepId));
    landingTexte('sous', 'question', accueil || (state.suite === 'details' && visibles.length < 2) ? ''
      : (state.suite === 'details' ? 'Détail ' : 'Question ') + (visibles.indexOf(stepId) + 1) + ' sur ' + total);
    var promesse = els.modal.querySelector('[data-landing-promesse]');
    if (promesse) {
      promesse.hidden = !accueil;
      var nb = promesse.querySelector('span');
      if (nb) nb.textContent = total + ' questions';
    }
    var titre = els.modal.querySelector('[data-landing-titre]');
    var piece = landingPiece();
    if (titre) titre.textContent = insecable((LANDING_T.titres[stepId] || step.question).replace('%s', piece ? piece.ta : 'ta pièce'));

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

  function showQuestion(stepId) {
    if (LANDING) { showLandingQuestion(stepId); return; }
    state.currentQuestion = stepId;
    var step = getStep(stepId);
    if (!step) return;
    noterQuestionVue(stepId);

    // Title (dynamique pour 'table' selon pièce)
    if (els.questionTitle) {
      els.questionTitle.textContent = insecable(getDynamicQuestion(step));
    }

    // Choices
    if (els.choices) {
      els.choices.innerHTML = '';
      var choices = step.choices || [];
      // Round 4 — mockup-11 : 2 cols pour 2 choix, 4 cols pour 4 choix,
      // sinon 3 cols par défaut. Évite les items isolés sur la dernière ligne.
      els.choices.classList.toggle('choices--2col', choices.length === 2);
      els.choices.classList.toggle('choices--4col', choices.length === 4);
      choices.forEach(function (choice) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'choice';
        btn.setAttribute('data-choice', choice.slug);
        btn.setAttribute('data-label', choice.label);
        if (state.answers[stepId] === choice.slug) btn.classList.add('is-selected');

        var iconWrap = document.createElement('span');
        iconWrap.className = 'choice__icon';
        iconWrap.innerHTML = ICONS[choice.icon] || '';
        btn.appendChild(iconWrap);

        var label = document.createElement('span');
        label.className = 'choice__label';
        label.textContent = choice.label;
        btn.appendChild(label);

        if (choice.dim) {
          var dim = document.createElement('span');
          dim.className = 'choice__dim';
          dim.textContent = choice.dim;
          btn.appendChild(dim);
        }

        els.choices.appendChild(btn);
      });
    }

    // Progress bar
    if (els.progressFill) {
      var visible = getVisibleStepIds(state.answers);
      var idx = visible.indexOf(stepId);
      var pct = visible.length > 0 ? Math.max(8, Math.round(((idx + 1) / visible.length) * 100)) : 8;
      els.progressFill.style.width = pct + '%';
    }

    renderExtras(els.choices, stepId, true);
    /* D'une question à l'autre l'écran reste `s1`, donc showScreen() n'est pas
       rappelé : sans cet envoi, un onglet fermé ici perdrait la question. */
    if (state.screen === 's1') SessionTracker.snapshot();
  }

  function answerCurrentQuestion(slug, label) {
    if (!state.currentQuestion) return;
    var step = state.currentQuestion;
    state.answers[step] = slug;
    state.labels[step] = label;
    noterReponse(step); // réponse donnée MAINTENANT — cf. REPONSES_DE_CETTE_SESSION
    cleanInvisibleAnswers();
    noterEcrite(step, slug);
    if (TRACE.fin === 'chat') TRACE.fin = ''; // revenu de l'IA au questionnaire

    // Sauvegarde incrémentale dans sapiProject (partielle OK)
    /* Landing : `set` et pas `update`. La modale y repart de zéro ; `update`
       fusionnerait avec un ancien projet mémorisé, et le tracking compterait
       des réponses d'une visite précédente comme données aujourd'hui. */
    persisterProjet(!LANDING);

    // Empile la question dans l'historique pour permettre Retour
    if (state.questionHistory[state.questionHistory.length - 1] !== step) {
      state.questionHistory.push(step);
    }

    // Round 4 — Cherche la prochaine question visible NON RÉPONDUE après
    // la courante. Skip celles déjà répondues : utile en mode édition S3
    // (clic sur chip) où on modifie une chip et les questions suivantes
    // ont déjà des réponses valides, donc on retourne direct au récap.
    var visible = getVisibleStepIds(state.answers);
    var idx = visible.indexOf(step);
    var nextStep = null;
    for (var i = idx + 1; i < visible.length; i++) {
      /* Landing : pas de récap où corriger une réponse isolée. Après un
         « Retour », on repasse par toutes les questions suivantes. */
      if (LANDING || !state.answers[visible[i]]) {
        nextStep = visible[i];
        break;
      }
    }

    // Landing : c'est l'email qui termine le parcours, pas la dernière question.
    if (!nextStep && !LANDING) noterFinParcours('fini');

    if (nextStep) {
      showQuestion(nextStep);
      // F2a-quater : bascule visuelle S0→S1 (ou no-op si déjà S1)
      if (!LANDING && state.screen !== 's1') showScreen('s1');
    } else if (state.retourApresEdition) {
      /* Correction d'une réponse depuis une pastille : on revient à l'écran
         D'OÙ ON VENAIT, pas à un écran choisi une fois pour toutes. Les
         questions suivantes ont déjà des réponses valides, il n'y a rien à
         redemander. */
      var destination = state.retourApresEdition;
      state.retourApresEdition = null;
      /* `set` et non `update` : après une correction pièce → escalier,
         `cleanInvisibleAnswers` a retiré `taille` de l'état, mais un patch
         fusionnant l'aurait laissée en mémoire. L'écran aurait été juste et
         le stockage faux. */
      persisterProjet(false);
      /* Une précision vient d'être écrite en corrigeant : le récap mènerait
         à une sélection, alors que c'est à Robin de répondre. */
      if (!LANDING && precisionsActives().length) { showContactPrecisions(); return; }
      if (destination === 'product') { showProductRecap(); } else { showS3Recap(); }
    } else if (state.shortMode) {
      // F2b Phase 2 — fin du parcours court : récap produit + IA dédiée (pas de
      // morphing modale→card, on reste dans la modale ouverte).
      persisterProjet(false);
      if (precisionsActives().length) { showContactPrecisions(); return; }
      showProductRecap();
    } else if (LANDING) {
      /* Landing réseaux : PAS de sélection à l'écran. Robin enverra son
         conseil par mail ; on demande l'email. */
      if (state.suite) { envoyerAffinage(); return; } // l'email est déjà donné
      persisterProjet(false);
      noterValidation();
      showLeadScreen();
    } else {
      // F2a-bis : dernière question répondue → écran transition + appel IA + close
      /* Envoyé tout de suite : l'envoi final attend le conseil de l'IA, et une
         page quittée entre-temps passerait pour un abandon au style. */
      SessionTracker.snapshot();
      showTransitionAndExit({ source: 's1' });
    }
  }

  function backFromQuestion() {
    // F2a-quater : Retour depuis S1 → revient à la question précédente, ou à
    // l'écran S0 hybride si on est sur la 1re question (history vide).
    if (state.questionHistory.length === 0) {
      /* ⚠️ CUL-DE-SAC CORRIGÉ. `determineInitialState()` peut renvoyer
         `s3-carrefour` (toutes les réponses visibles sont données), mais
         `renderS0Hybrid` ne sait traiter que `s0-initial` et `s0-partiel` : il
         tombait dans la branche « initial » et réaffichait la première
         question comme si le projet était vide — alors qu'il était complet et
         toujours en mémoire, et sans aucun chemin de retour vers le récap.
         Chemin exact : récap → clic sur une chip (qui vide volontairement la
         pile d'historique) → « Étape précédente ». */

      /* ⚠️ CE CHEMIN AUSSI DOIT CONNAÎTRE LA DESTINATION.
         Le clic sur une pastille vide l'historique, donc « Étape précédente »
         tombe TOUJOURS ici. Le retour était codé en dur vers l'écran de la
         page de sélection : le visiteur qui corrigeait une réponse depuis une
         fiche produit puis se ravisait était éjecté de sa fiche, au deuxième
         clic, à tous les coups. C'est exactement l'éjection que ce lot
         supprime — je l'avais convertie dans la branche de réponse et oubliée
         ici. Trouvé en relecture. */
      if (state.retourApresEdition) {
        var retour = state.retourApresEdition;
        state.retourApresEdition = null;
        if (retour === 'product') { showProductRecap(); return; }
        showS3Recap();
        return;
      }
      var back = determineInitialState();
      if (back === 's3-carrefour') { showS3Recap(); return; }
      renderS0Hybrid(back);
      return;
    }
    var prev = state.questionHistory.pop();
    showQuestion(prev);
  }

  /* ─────────────────────────────────────────────
     F2a-bis — Écran transition + 1 seul appel IA à la sortie de la modale
     S3 récap supprimé. À la dernière question répondue (S1) ou au CTA
     "Voir la sélection" (S2.chat), on affiche un écran "Robin réfléchit",
     on appelle sapi_megafilter_advice (Sonnet), on stocke le résultat
     dans sapiProject.advice_text, puis on ferme la modale.
     ───────────────────────────────────────────── */

  /* Où le visiteur doit-il atterrir en sortant de la modale ?
     ⚠️ CE TEST MANQUAIT, ET C'EST LE DÉFAUT LE PLUS COÛTEUX DU PARCOURS.
     La sortie de la modale a été conçue pour la page /mes-creations/ EN MODE
     IMMERSION : elle émet des événements que le hero écoute pour rafraîchir sa
     sélection. Mais le hero n'existe que si l'URL porte `?piece=`. Or le champ
     libre (home, /conseils-eclaires/, état A) envoie vers `?freetext=` SANS
     pièce : la page n'a donc ni hero, ni slider, personne pour écouter. Le
     bouton « Voir la sélection pour mon projet » fermait la modale et rien
     d'autre — alors que le message au-dessus venait d'annoncer des filtres.
     Quand le filtrage est passé côté serveur, seul le chemin de l'immersion a
     été rebranché ; la recette de l'époque ne vérifiait que l'OUVERTURE du
     champ libre, jamais sa sortie.
     → Sans immersion et avec une pièce connue, on RECHARGE vers
       /mes-creations/?piece=<pièce> : le visiteur atterrit exactement là où
       l'aurait mené un clic sur la carte de cette pièce, et `advice_text`,
       déjà stocké, y est repris et tapé par le hero. On réutilise un chemin
       éprouvé au lieu d'en inventer un.
     → Sans pièce du tout (l'extraction n'a rien trouvé : « salle de bain »
       n'existe pas dans les sept pièces du référentiel), il n'y a nulle part
       où aller. Décision de Robin : on l'emmène vers le CONTACT plutôt que de
       le laisser sur une page vide. C'est le seul moment du parcours où il a
       décidé quelque chose. */
  function immersionIsOnPage() {
    return !!document.querySelector('[data-immersion]');
  }
  function projectPiece() {
    try {
      var p = window.sapiProject && window.sapiProject.get ? window.sapiProject.get() : null;
      if (p && p.answers && p.answers.piece) return p.answers.piece;
    } catch (e) { /* swallow */ }
    return (state.answers && state.answers.piece) || '';
  }
  /* ⚠️ ON EMMÈNE LE PROJET ENTIER, PAS SEULEMENT LA PIÈCE.
     Ce chemin est celui du texte libre : le visiteur a décrit son projet en
     mots, l'IA en a tiré une pièce, une sortie, un style. N'écrire que la
     pièce revenait à jeter tout ce qu'il venait de dire — la page d'arrivée
     recalculait une sélection générique, et le conseil affiché parlait d'autre
     chose que les produits montrés. C'est exactement la capture du couloir.
     L'écriture passe par la source unique (`ecrireProjetDansUrl`) : mêmes clés,
     même ordre que partout ailleurs. */
  function goToSelectionPage(piece) {
    var answers = {};
    try {
      var p = window.sapiProject && window.sapiProject.get ? window.sapiProject.get() : null;
      if (p && p.answers) answers = p.answers;
    } catch (e) { /* swallow */ }
    if (piece) answers = Object.assign({}, answers, { piece: piece });
    try {
      var url = new URL(window.location.href);
      url.pathname = '/mes-creations/';
      url.searchParams.delete('freetext');
      if (window.sapiProject && window.sapiProject.ecrireProjetDansUrl) {
        window.sapiProject.ecrireProjetDansUrl(url, answers);
      } else {
        /* Repli inatteignable, mais propre : voir la note jumelle dans
           sapi-mescreations-immersion.js. Une adresse neuve plutôt qu'une
           adresse à moitié corrigée. */
        url.search = '';
        url.searchParams.set('piece', piece);
      }
      window.location.assign(url.toString());
    } catch (err) {
      window.location.href = '/mes-creations/?piece=' + encodeURIComponent(piece);
    }
  }

  function showTransitionAndExit(opts) {
    opts = opts || {};
    if (state.transition) return; // évite double-trigger

    /* Réponses écrites : pas de sélection, Robin répond lui-même. */
    if (!LANDING && precisionsActives().length) { showContactPrecisions(); return; }

    /* Aucune sélection à révéler sur cette page : on redirige (ou on bascule
       sur le contact) AVANT de lancer l'animation de sortie et l'appel IA.
       ⚠️ L'appel IA n'est pas perdu dans le cas « avec pièce » : il est lancé
       plus bas, son texte est stocké dans le projet, et la page d'arrivée le
       lit et le tape. C'est justement ce qui rend la redirection gratuite. */
    if (!immersionIsOnPage()) {
      var piece = projectPiece();
      if (!piece) {
        persisterProjet(false);
        showContact({
          message: 'Je n’ai pas encore assez d’éléments pour te proposer une sélection. Laisse-moi ton mail et deux mots sur ton projet, je te réponds moi-même.'
        });
        return;
      }
      state.transition = true;
      persisterProjet(false);
      fetchAdviceFromIA(opts).then(function (advice) {
        if (advice && window.sapiProject && typeof window.sapiProject.setAdviceText === 'function') {
          window.sapiProject.setAdviceText(advice);
          noterConseil();
        }
        /* ⚠️ CE CHEMIN NE FINALISAIT RIEN DU TOUT. Depuis une fiche produit ou
           la boutique, la modale ne se ferme pas : la page part vers
           /mes-creations/. `closeModal()` n'est donc jamais appelé, et aucun
           envoi final ne partait — ni le conseil, ni les dernières réponses.
           `send()` passe par `sendBeacon`, qui survit à la navigation : l'appel
           est sûr ici, juste avant de quitter la page. */
        SessionTracker.finalize();
        goToSelectionPage(piece);
      });
      return;
    }

    state.transition = true;

    // 1. Lancer le fetch IA en parallèle (résolu indépendamment de l'anim)
    var pendingAdvice = null;
    var adviceResolved = false;
    var fetchPromise = fetchAdviceFromIA(opts).then(function (advice) {
      pendingAdvice = advice;
      adviceResolved = true;
      return advice;
    });

    // Immersion /mes-creations/ : dès le DÉBUT du calcul (modale encore ouverte),
    // on fait disparaître la phrase générique et on affiche le loader (3 points).
    // Le commentaire IA personnalisé la remplacera via 'sapi:advice-ready'.
    // On porte les réponses dans le detail : l'immersion précharge SA sélection
    // maintenant (~300ms), pendant que l'IA calcule et que l'animation de sortie
    // se joue (~1,9s). Les deux attentes se recouvrent au lieu de s'additionner.
    document.dispatchEvent(new CustomEvent('sapi:advice-loading', {
      detail: { answers: state.answers || {} }
    }));

    // 2. Save les réponses dans sapiProject SANS advice_text. Add la class
    //    .is-awaiting-advice sur la card AVANT le set, pour que le subscribe
    //    qui fire ne déclenche pas un typewriter sur le texte générique.
    var monProjetCard = document.querySelector('.conseiller-card--mon-projet');
    if (monProjetCard) monProjetCard.classList.add('is-awaiting-advice');
    if (window.sapiProject) {
      persisterProjet(false);
    }

    // 3. Lancer la séquence d'animation (fade-out contenu → fade-out modale →
    //    scroll vers la card). La modale + sa logique sont nettoyées dedans.
    runExitSequence(monProjetCard).then(function () {
      state.open = false;
      exitChatMode();

      /* ⚠️ LA FINALISATION N'EST PLUS ICI, ET C'EST TOUT L'OBJET DU CORRECTIF.
         Elle partait à cet instant, c'est-à-dire AVANT l'étape 5 où le conseil
         de Robin est écrit dans le projet. Le dernier envoi ne le contenait
         donc jamais — et comme `finalize()` pose `hasStarted = false`, tout
         envoi ultérieur était refusé en silence. Résultat : `advice_text` vide
         sur 100 % des sessions, alors que c'est le texte le plus visible de
         tout le parcours. Elle est maintenant appelée dans `finishAdvice()`,
         une fois le conseil posé. `fetchAdviceFromIA` résout toujours (son
         `catch` renvoie `null`), donc `finishAdvice` est toujours atteint :
         déplacer l'appel ne risque pas de perdre la finalisation.
         Le `resumeNotifications` ci-dessous, lui, reste ici : il n'a rien à
         voir avec le tracking, il flushe l'affichage des cartes. */
      if (window.sapiProject && typeof window.sapiProject.resumeNotifications === 'function') {
        window.sapiProject.resumeNotifications();
      }
      dispatchConseillerClosed();

      // 4. Refilter la grille (idempotent — déjà déclenché par resume → render)
      if (typeof window.sapiShopRefilter === 'function') window.sapiShopRefilter();

      // 5. Le texte apparaît maintenant : retire .is-awaiting-advice +
      //    setAdviceText → trigger typewriter via le subscribe cards.
      //    Si l'IA n'est pas encore arrivée, on patiente.
      if (adviceResolved) {
        finishAdvice(monProjetCard, pendingAdvice);
      } else {
        fetchPromise.then(function (advice) {
          finishAdvice(monProjetCard, advice);
        });
      }

      state.transition = false;
    });
  }

  // Calcule la meta du filtre à la volée avec les answers donnés (élargissement
  // Audit #7 : démarre une nouvelle requête IA — abort la précédente s'il y en
  // a une en cours. Retourne le signal à passer à sapiSafeFetch.
  function startAiRequest() {
    if (state.aiController) {
      try { state.aiController.abort(); } catch (e) { /* swallow */ }
    }
    state.aiController = new AbortController();
    return state.aiController.signal;
  }
  function clearAiRequest() {
    state.aiController = null;
  }

  // Helper : appel IA dédié, isolé pour pouvoir le tester séparément
  function fetchAdviceFromIA(opts) {
    var signal = startAiRequest();

    var fd = new FormData();
    fd.append('action', 'sapi_megafilter_advice');
    fd.append('nonce', config.nonce || '');
    fd.append('answers', JSON.stringify(state.answers));
    fd.append('labels',  JSON.stringify(state.labels));
    /* ⚠️ NI `matching_product_ids` NI `ignored_answers` NE SONT ENVOYÉS.
       Ils venaient de `buildFilterMeta()`, qui lisait un objet global
       supprimé lors d'une refonte et retombait donc TOUJOURS sur son repli
       vide. Le serveur recalcule les produits correspondants lui-même, et
       lit les contraintes relâchées directement dans la sortie du moteur
       (`sapi_megafilter_format_fallback_notes`) : il ne demande plus au
       navigateur ce qu'il sait déjà. */
    if (opts.conversation && Array.isArray(opts.conversation) && opts.conversation.length) {
      fd.append('conversation', JSON.stringify(opts.conversation));
    }
    // Sonnet : 25s de timeout (plus lent que Haiku)
    return sapiSafeFetch(config.ajaxUrl, { method: 'POST', body: fd, credentials: 'same-origin' }, { timeout: 25000, signal: signal })
      .then(function (resp) {
        clearAiRequest();
        SessionTracker.incrementAiCallCount();
        if (resp && resp.success && resp.data && typeof resp.data.advice_text === 'string' && resp.data.advice_text) {
          return resp.data.advice_text;
        }
        return null;
      })
      .catch(function (err) {
        clearAiRequest();
        // Pour advice : on garde le fallback générique côté JS (la card "Mon
        // projet" affichera le texte générique de la pièce, pas d'erreur
        // visible). MAIS on reset state.transition pour ne pas bloquer la
        // modale si l'animation de sortie est en cours.
        state.transition = false;
        // eslint-disable-next-line no-console
        console.warn('[sapi] advice fetch fail:', err && err.message);
        return null;
      });
  }

  function finishAdvice(card, advice) {
    if (card) card.classList.remove('is-awaiting-advice');
    if (advice && window.sapiProject) {
      window.sapiProject.setAdviceText(advice);
      noterConseil();
    } else if (window.sapiProject) {
      // Force un re-render même sans advice pour sortir des dots et afficher
      // le texte générique de la pièce. Le typewriter va se déclencher.
      // Hack : notify manuel via un setAdviceText(null) — pas idéal mais OK.
      window.sapiProject.setAdviceText(null);
    }
    // Immersion : remplacer le loader par le commentaire IA (ou revenir au
    // texte générique si l'IA n'a rien renvoyé → advice vide).
    document.dispatchEvent(new CustomEvent('sapi:advice-ready', {
      detail: { advice: (typeof advice === 'string' ? advice : '') }
    }));
    /* La finalisation se fait ICI, et nulle part ailleurs sur ce chemin :
       c'est le premier instant où `advice_text` existe dans le projet, donc
       le premier instant où l'envoi final peut le contenir. Voir la note à
       l'endroit d'où cet appel a été déplacé. */
    SessionTracker.finalize();
  }

  // Séquence de sortie en 3 phases (~2s) :
  //   Phase 1 (0–600ms)     : fade-out du contenu interne (screens)
  //   Phase 2 (500–1100ms)  : fade-out de la modale entière (overlay + dialog)
  //   Phase 3 (1100–1900ms) : hide modale + cleanup styles puis resolve
  //                           (le texte apparaît ensuite via finishAdvice +
  //                           typewriter sur la card "Mon projet")
  // Round 6 — scroll auto retiré : trop perturbant avec la chorégraphie
  // 4 phases de la card "Ton projet" (apparition étagée typewriter →
  // chip-question → cards → nav). Le visiteur garde sa position de scroll.
  function runExitSequence(targetCard) {
    return new Promise(function (resolve) {
      var modalCard = els.modalCard;
      if (!els.modal || !modalCard) {
        if (els.modal) els.modal.hidden = true;
        resolve();
        return;
      }

      // Phase 1 — Fade-out du contenu interne (screen visible)
      var visibleScreen = els.modal.querySelector('[data-screen]:not([hidden])');
      if (visibleScreen) {
        visibleScreen.style.transition = 'opacity 0.6s ease';
        visibleScreen.style.opacity = '0';
      }

      // Phase 2 — Délai 500ms puis fade-out de la modale entière
      setTimeout(function () {
        els.modal.style.transition = 'background-color 0.6s ease';
        els.modal.style.backgroundColor = 'transparent';
        modalCard.style.transition = 'opacity 0.6s ease, transform 0.6s ease';
        modalCard.style.transform = 'scale(0.96)';
        modalCard.style.opacity = '0';
      }, 500);

      // Phase 3 — À 1100ms : hide modale + start scroll smooth
      setTimeout(function () {
        // Cleanup styles inline modale
        els.modal.hidden = true;
        els.modal.style.transition = '';
        els.modal.style.backgroundColor = '';
        modalCard.style.transition = '';
        modalCard.style.opacity = '';
        modalCard.style.transform = '';
        if (visibleScreen) {
          visibleScreen.style.transition = '';
          visibleScreen.style.opacity = '';
        }
        document.documentElement.style.overflow = '';
        document.body.style.overflow = '';

        // Round 6 — scroll auto retiré. Le délai 800ms est conservé pour
        // laisser le fade-out modale finir avant que le texte typewriter
        // ne démarre sur la card "Ton projet".
        setTimeout(resolve, 800);
      }, 1100);
    });
  }

  /* ─────────────────────────────────────────────
     S2 — Mode texte libre + chat IA (F1b réutilisé)
     ───────────────────────────────────────────── */

  function getChoiceLabel(stepId, slug) {
    var step = getStep(stepId);
    if (!step) return slug;
    var choices = step.choices || [];
    for (var i = 0; i < choices.length; i++) {
      if (choices[i].slug === slug) return choices[i].label;
    }
    return slug;
  }

  /* Merge un patch {key: slug | null} dans state.answers + state.labels.
     `replaceAll` : la description libre REMPLACE le projet au lieu de le
     compléter.
     ⚠️ SANS CE PARAMÈTRE, L'INTENTION ÉCRITE N'ÉTAIT PAS RÉALISÉE. Le chemin
     du texte libre vide bien `state.answers` avec le commentaire « nouvelle
     description complète, on remplace les chips » — mais il appelait ensuite
     cette fonction, qui termine par `sapiProject.update()`, une FUSION. Vider
     l'état côté JS ne supprime rien dans la mémoire du navigateur.
     Cas réel constaté par Robin : mémoire « salon », il écrit « salle de bain ».
     Cette pièce n'existe pas dans les sept du référentiel, l'extraction ne peut
     donc rien renvoyer pour `piece` — et « salon » survivait. Le visiteur avait
     explicitement contredit son projet, l'écran affichait toujours « Salon »,
     l'IA était nourrie de « salon », et la sélection finale était celle d'un
     salon. Les deux coexistaient, l'ancien gagnait.
     `set()` remet aussi `advice_text` et l'état contact à zéro, ce qui est
     exactement ce qu'on veut quand le projet est redécrit. */
  function applyFiltersBatch(filters, replaceAll) {
    if (!filters || typeof filters !== 'object') return;
    Object.keys(filters).forEach(function (key) {
      var val = filters[key];
      if (val === null) {
        delete state.answers[key];
        delete state.labels[key];
      } else if (typeof val === 'string' && val) {
        /* Réponse tirée du chat : une précision écrite plus tôt sur cette
           question ne la décrit plus. */
        delete state.precisions[key];
        state.answers[key] = val;
        state.labels[key]  = getChoiceLabel(key, val);
        noterReponse(key); // extraite de ce que le visiteur vient d'écrire
      }
    });
    cleanInvisibleAnswers();
    if (window.sapiProject) {
      if (replaceAll) {
        persisterProjet(false);
      } else {
        persisterProjet(true); // sauvegarde incrémentale
      }
    }
  }

  function enterChatMode() {
    if (els.modalCard) els.modalCard.classList.add('is-chat-mode');
    noterFinParcours('chat');
    showScreen('s2-chat');
  }

  function exitChatMode() {
    if (els.modalCard) els.modalCard.classList.remove('is-chat-mode');
  }

  // F2a-quater : startFreetextFlow supprimé. Le champ texte est intégré dans
  // S0 hybride et submitFromS0Text() bascule directement vers S2.chat.

  function addUserBubble(text) {
    if (!els.chatMessages) return;
    // Round 4 — markup mockup-11 : flat <div class="chat-bubble chat-bubble--visitor">
    var bubble = document.createElement('div');
    bubble.className = 'chat-bubble chat-bubble--visitor';
    bubble.textContent = text;
    els.chatMessages.appendChild(bubble);
    scrollChatToBottom();
  }

  function addRobinBubble(text, opts) {
    if (!els.chatMessages) return;
    opts = opts || {};
    // Round 4 — markup mockup-11 : flat <div class="chat-bubble chat-bubble--robin">
    var bubble = document.createElement('div');
    bubble.className = 'chat-bubble chat-bubble--robin';
    bubble.textContent = text || '';
    els.chatMessages.appendChild(bubble);

    // Encart "Filtres appliqués" — affiché en dessous de la bulle, classe
    // dédiée (déviation mockup justifiée : cas dynamique non couvert par le mockup).
    if (opts.filters && typeof opts.filters === 'object') {
      var parts = [];
      Object.keys(opts.filters).forEach(function (k) {
        var slug = opts.filters[k];
        if (slug === null) return;
        parts.push(getChoiceLabel(k, slug));
      });
      if (parts.length) {
        var fb = document.createElement('div');
        fb.className = 'chat-bubble-filters';
        var label = document.createElement('span');
        label.className = 'chat-bubble-filters__label';
        label.textContent = 'Filtres appliqués';
        fb.appendChild(label);
        var chips = document.createElement('span');
        chips.className = 'chat-bubble-filters__chips';
        chips.textContent = parts.join(' · ');
        fb.appendChild(chips);
        els.chatMessages.appendChild(fb);
      }
    }

    scrollChatToBottom();
  }

  function addThinkingBubble() {
    if (!els.chatMessages) return;
    if (document.getElementById('conseiller-chat-thinking')) return;
    // Round 4 — markup mockup-11 : flat chat-bubble + classe thinking
    var bubble = document.createElement('div');
    bubble.className = 'chat-bubble chat-bubble--robin chat-bubble-thinking';
    bubble.id = 'conseiller-chat-thinking';
    bubble.setAttribute('aria-label', 'Réponse en cours de préparation');
    for (var i = 0; i < 3; i++) {
      var dot = document.createElement('span');
      dot.className = 'chat-bubble-thinking__dot';
      bubble.appendChild(dot);
    }
    els.chatMessages.appendChild(bubble);
    scrollChatToBottom();
  }

  function removeThinkingBubble() {
    var el = document.getElementById('conseiller-chat-thinking');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  /* Fait défiler la conversation jusqu'à la dernière bulle.
     ⚠️ ON CHERCHE QUI DÉFILE, ON NE LE SUPPOSE PLUS. La version précédente
     visait `.modal__body` en dur, avec le commentaire « Round 4 — le scrollable
     est .modal__body ». C'était vrai à l'époque. Depuis, une passe CSS a posé
     `flex: 1` + `overflow-y: auto` sur `.chat-bubbles` : c'est ce cadre qui
     débordait, `.modal__body` avait exactement la hauteur de son contenu, et
     lui écrire un `scrollTop` ne faisait donc RIEN. La dernière réponse de
     Robin restait coupée en plein milieu — le défaut visible sur la capture.
     Une modification CSS avait silencieusement invalidé une hypothèse JS.
     En remontant jusqu'au premier ancêtre qui déborde réellement, le code
     survit aux deux mises en page : le cadre en desktop, le corps de la modale
     en mobile depuis qu'on a retiré le cadre. La recherche s'arrête à la carte
     de la modale — jamais question de faire défiler la page derrière. */
  function scrollChatToBottom() {
    if (!els.chatMessages) return;
    var el = els.chatMessages;
    var stop = els.modalCard || document.body;
    while (el) {
      if (el.scrollHeight > el.clientHeight + 2) {
        el.scrollTop = el.scrollHeight;
        return;
      }
      if (el === stop) return;
      el = el.parentElement;
    }
  }

  function setChatFooterState(mode) {
    if (!els.chatInput || !els.chatSend) return;
    if (mode === 'loading') {
      els.chatInput.disabled = true;
      els.chatSend.disabled = true;
    } else if (mode === 'locked') {
      els.chatInput.disabled = true;
      els.chatSend.disabled = true;
      els.chatInput.value = '';
      els.chatInput.placeholder = 'Tu as atteint la limite. Clique sur Voir la sélection.';
    } else {
      els.chatInput.disabled = false;
      els.chatSend.disabled = false;
    }
  }

  /* Les deux sorties du chat.
     ⚠️ UN SEUL BOUTON DEVAIT DEVINER, ET SE TROMPAIT. Quand le projet n'a pas
     de pièce — cas fréquent : le visiteur nomme une pièce absente des sept du
     référentiel, « salle de bain » par exemple — le bouton unique basculait
     sur le contact, alors qu'une vraie sélection existait. Le moteur de
     filtrage n'a jamais eu besoin de la pièce : « au mur » suffit à déduire
     les appliques. C'est la PAGE de sélection qui est indexée sur la pièce.
     L'IA, elle, posait déjà la bonne question : « tu veux qu'on regarde les
     appliques, ou tu veux en parler directement avec Robin ? ». Les deux
     boutons reprennent exactement ces deux chemins, et on cesse de choisir à
     la place du visiteur.
     Quand la pièce EST connue, le second bouton reste masqué : un seul chemin
     a du sens, et on ne dilue pas l'action principale. */
  /* ── LA BARRE DE SORTIE DU CHAT ────────────────────────────────────────────
     Trois situations, et une seule question pour les départager : **connaît-on
     la pièce ?** Elle suffit, parce que la page de sélection est indexée
     dessus — sans pièce, il n'existe aucune URL où envoyer le visiteur.

     1. Pièce connue → un seul bouton, « Voir la sélection ». On ne dilue pas
        l'action principale avec une sortie contact dont personne n'a besoin.
     2. Pièce inconnue, conversation EN COURS → **aucune barre**. L'IA vient de
        poser une question ; lui montrer la sortie au même instant, c'est lui
        répondre « laisse tomber » pendant qu'on lui demande de préciser.
     3. Pièce inconnue, conversation TERMINÉE (`forceExit`) → le contact seul,
        en bouton plein. Là il faut bien proposer quelque chose.

     ⚠️ Le cas « pièce hors périmètre » (salle de bain, garage) ne passe PAS
     par ici : le serveur renvoie `action: "contact"` et les deux appelants
     partent sur `showContact()` avant d'arriver à cette fonction. Ne pas
     confondre « la pièce est hors périmètre » et « on ne connaît pas encore la
     pièce » — c'est la confusion qui a produit les deux derniers défauts, une
     fois dans chaque sens. */
  function revealChatCta(opts) {
    if (!els.chatCta) return;
    var forceExit = !!(opts && opts.forceExit);
    var canSelect = !!projectPiece();

    if (!canSelect && !forceExit) { els.chatCta.hidden = true; return; }
    els.chatCta.hidden = false;

    var contactBtn = els.chatCta.querySelector('[data-chat-cta-contact]');
    var primaryBtn = els.chatCta.querySelector('[data-chat-cta-primary]');

    if (primaryBtn) primaryBtn.hidden = !canSelect;
    if (contactBtn) {
      contactBtn.hidden = canSelect;
      /* Seul en piste, le bouton contact cesse d'être secondaire : le style
         fantôme signifierait « il y a mieux ailleurs », et il n'y a rien. */
      contactBtn.classList.toggle('action-btn--ghost', false);
      contactBtn.classList.toggle('action-btn--primary', true);
    }
  }

  // Appel IA : extraction freetext (Haiku) — endpoint F1b existant
  function submitFreetext(text) {
    if (state.chat.status !== 'idle') return;
    text = (text || '').trim();
    if (!text) return;

    // Transition S2-start → S2-chat (mode chat layout)
    enterChatMode();
    addUserBubble(text);
    addThinkingBubble();
    state.chat.status = 'thinking';
    setChatFooterState('loading');

    var fd = new FormData();
    fd.append('action', 'sapi_megafilter_freetext');
    fd.append('nonce', config.nonce || '');
    fd.append('message', text);
    if (state.chat.sessionId) fd.append('session_id', state.chat.sessionId);

    var signal = startAiRequest();
    // Haiku : 15s de timeout
    sapiSafeFetch(config.ajaxUrl, { method: 'POST', body: fd, credentials: 'same-origin' }, { timeout: 15000, signal: signal })
      .then(function (resp) {
        clearAiRequest();
        SessionTracker.incrementAiCallCount();
        // Audit #7 : garde-fou DOM démonté (modale fermée pendant le fetch)
        if (!state.open) return;
        removeThinkingBubble();
        state.chat.status = 'idle';
        setChatFooterState('idle');

        if (!resp || !resp.success) {
          var fallback = (resp && resp.data && resp.data.fallback) ||
            'Je n\'arrive pas à analyser ton message. Tu peux réessayer ou m\'écrire directement.';
          addRobinBubble(fallback);
          state.chat.conversation.push({ role: 'user', content: text });
          state.chat.conversation.push({ role: 'assistant', content: fallback });
          return;
        }

        var data = resp.data || {};
        state.chat.sessionId = data.session_id || state.chat.sessionId;
        // Catégorie déduite côté serveur : destination du bouton « Voir… »
        // quand le projet n'a pas de pièce (cf. revealChatCta).

        /* Freetext = nouvelle description complète : on REMPLACE, et on le fait
           MÊME QUAND L'EXTRACTION NE RENVOIE RIEN.
           ⚠️ C'ÉTAIT LE TROU DU PREMIER CORRECTIF. Le remplacement était
           conditionné à `if (Object.keys(filters).length)` : quand le visiteur
           décrivait quelque chose que le référentiel ne sait pas nommer, le
           modèle ne renvoyait aucun filtre, la branche était sautée, et
           l'ANCIEN PROJET SURVIVAIT INTACT — le pire des cas, puisque c'est
           précisément là que le visiteur a décrit autre chose.
           Cas réel (Robin) : « une petite lampe pour une salle de bain ». La
           salle de bain n'existe pas dans les sept pièces, rien n'est extrait,
           et le site lui reservait la sélection de son projet précédent.
           Sur ce chemin, le message EST une description de projet par
           construction (le champ dit « Décris ton projet en quelques mots ») :
           il n'y a donc pas de cas où l'on voudrait conserver l'ancien.
           Placé dans la branche de SUCCÈS : une panne réseau ou une erreur IA
           ne détruit pas le projet du visiteur. */
        var filters = data.filters || {};
        state.answers = {};
        state.labels = {};
        state.precisions = {}; // les réponses repartent de zéro : leurs précisions aussi
        state.mesures = {};
        applyFiltersBatch(filters, true);

        addRobinBubble(data.message || '', { filters: filters });
        state.chat.conversation.push({ role: 'user', content: text });
        state.chat.conversation.push({ role: 'assistant', content: data.message || '' });

        // Round 3 — Lot C2 : action=contact → écran s-contact dédié (CTAs
        // formulaire/email selon contact_kind, pré-remplis subject/message).
        // Si filters non vide en plus (cas par cas, écart modéré), on passe
        // d'abord showContact mais sapiProject.action est stocké pour que
        // la grille montre la card sur-mesure en 1re position (Lot C3).
        if (data.action === 'contact') {
          /* Noté avant `showContact`, qui peut interrompre le fil : c'est la
             seule occasion de le relever, le serveur ne le renvoie qu'ici. */
          noterPieceHorsPerimetre(data.piece_hors_perimetre);
          showContact(data);
          return;
        }
        revealChatCta();
      })
      .catch(function (err) {
        clearAiRequest();
        // Aborted (modal close ou replaced) : silence — la modale est fermée ou un nouveau fetch a démarré
        if (err && (err.message === 'aborted' || err.message === 'timeout')) {
          if (err.message === 'timeout' && state.open) {
            removeThinkingBubble();
            state.chat.status = 'idle';
            setChatFooterState('idle');
            addRobinBubble('Le serveur ne répond pas. Tu peux réessayer ou contacter Robin via le formulaire.');
          }
          return;
        }
        if (!state.open) return;
        removeThinkingBubble();
        state.chat.status = 'idle';
        setChatFooterState('idle');
        addRobinBubble('Je n\'arrive pas à te répondre pour l\'instant. Tu peux réessayer ou contacter Robin via le formulaire.');
      });
  }

  // Appel IA : chat conversationnel (Sonnet) — endpoint F1b existant
  function submitChat(text) {
    if (state.chat.status !== 'idle') return;
    text = (text || '').trim();
    if (!text) return;

    // Garde-fou client : 15 messages max
    var userMsgCount = 0;
    for (var i = 0; i < state.chat.conversation.length; i++) {
      if (state.chat.conversation[i].role === 'user') userMsgCount++;
    }
    if (userMsgCount >= state.chat.maxUserMessages) {
      /* Plafond atteint : la saisie se verrouille, donc la barre DOIT proposer
         une sortie — d'où `forceExit`. Et le message doit nommer le bouton qui
         sera réellement là : sans pièce, « clique sur Voir la sélection »
         désignait un bouton masqué, sur un écran où l'on ne pouvait plus
         écrire. Cul-de-sac complet, rare mais total. */
      var hasPiece = !!projectPiece();
      addRobinBubble(hasPiece
        ? 'On a bien discuté ! Clique sur Voir la sélection pour découvrir les modèles.'
        : 'On a bien discuté ! Pour aller plus loin sur ce projet, le mieux est qu’on en parle directement.');
      setChatFooterState('locked');
      revealChatCta({ forceExit: true });
      return;
    }

    addUserBubble(text);
    addThinkingBubble();
    state.chat.status = 'thinking';
    setChatFooterState('loading');


    var fd = new FormData();
    fd.append('action', 'sapi_megafilter_chat');
    fd.append('nonce', config.nonce || '');
    fd.append('user_message', text);
    /* ⚠️ NI `matching_product_ids` NI `ignored_answers` NE SONT ENVOYÉS.
       Ils venaient de `buildFilterMeta()`, qui lisait un objet global
       supprimé lors d'une refonte et retombait donc TOUJOURS sur son repli
       vide. Le serveur recalcule les produits correspondants lui-même, et
       lit les contraintes relâchées directement dans la sortie du moteur
       (`sapi_megafilter_format_fallback_notes`) : il ne demande plus au
       navigateur ce qu'il sait déjà. */
    fd.append('current_filters', JSON.stringify(state.answers));
    fd.append('conversation', JSON.stringify(state.chat.conversation));
    if (state.chat.sessionId) fd.append('session_id', state.chat.sessionId);

    var signal = startAiRequest();
    // Sonnet : 25s de timeout (plus lent que Haiku)
    sapiSafeFetch(config.ajaxUrl, { method: 'POST', body: fd, credentials: 'same-origin' }, { timeout: 25000, signal: signal })
      .then(function (resp) {
        clearAiRequest();
        SessionTracker.incrementAiCallCount();
        // Audit #7 : garde-fou DOM démonté (modale fermée pendant le fetch)
        if (!state.open) return;
        removeThinkingBubble();
        state.chat.status = 'idle';
        setChatFooterState('idle');

        if (!resp || !resp.success) {
          var fallback = (resp && resp.data && resp.data.fallback) ||
            'Je n\'arrive pas à te répondre. Tu peux retenter ou cliquer sur Voir la sélection.';
          addRobinBubble(fallback);
          state.chat.conversation.push({ role: 'user', content: text });
          state.chat.conversation.push({ role: 'assistant', content: fallback });
          return;
        }

        var data = resp.data || {};
        state.chat.sessionId = data.session_id || state.chat.sessionId;
        // Catégorie déduite côté serveur : destination du bouton « Voir… »
        // quand le projet n'a pas de pièce (cf. revealChatCta).

        if (data.filters_update) {
          applyFiltersBatch(data.filters_update);
        }
        addRobinBubble(data.message || '', { filters: data.filters_update });

        if (Array.isArray(data.conversation)) {
          state.chat.conversation = data.conversation;
        } else {
          state.chat.conversation.push({ role: 'user', content: text });
          state.chat.conversation.push({ role: 'assistant', content: data.message || '' });
        }

        // Round 3 — Lot C2 : action=contact → écran s-contact dédié.
        if (data.action === 'contact') {
          /* Noté avant `showContact`, qui peut interrompre le fil : c'est la
             seule occasion de le relever, le serveur ne le renvoie qu'ici. */
          noterPieceHorsPerimetre(data.piece_hors_perimetre);
          showContact(data);
          return;
        }

        revealChatCta();
      })
      .catch(function (err) {
        clearAiRequest();
        if (err && (err.message === 'aborted' || err.message === 'timeout')) {
          if (err.message === 'timeout' && state.open) {
            removeThinkingBubble();
            state.chat.status = 'idle';
            setChatFooterState('idle');
            addRobinBubble('Le serveur ne répond pas. Tu peux réessayer ou contacter Robin via le formulaire.');
          }
          return;
        }
        if (!state.open) return;
        removeThinkingBubble();
        state.chat.status = 'idle';
        setChatFooterState('idle');
        addRobinBubble('Je n\'arrive pas à te répondre pour l\'instant. Tu peux réessayer ou contacter Robin via le formulaire.');
      });
  }

  /* ─────────────────────────────────────────────
     F2a-quater — S0 hybride (question + choices + "ou" + texte libre)
     Remplace l'ancien S0 "Que préfères-tu ?" avec 2 portes.
     3 sous-états selon sapiProject : initial / partiel / complet (S3).
     ───────────────────────────────────────────── */

  // Décide quel écran afficher quand on ouvre la modale via state="s0".
  // Renvoie 's0-initial' | 's0-partiel' | 's3-carrefour'.
  function determineInitialState() {
    /* Landing : seule compte la visite en cours, jamais un projet du site. */
    if (LANDING) return Object.keys(state.answers).length ? 's0-partiel' : 's0-initial';
    if (!window.sapiProject || !window.sapiProject.hasProject()) return 's0-initial';
    var visible = getVisibleStepIds(state.answers);
    if (visible.length === 0) return 's0-initial';
    var anyAnswered = false;
    var allAnswered = true;
    for (var i = 0; i < visible.length; i++) {
      if (state.answers[visible[i]]) anyAnswered = true;
      else allAnswered = false;
    }
    if (allAnswered) return 's3-carrefour';
    if (anyAnswered) return 's0-partiel';
    return 's0-initial';
  }

  // Trouve la prochaine question visible non répondue (1re question si initial).
  function getNextUnansweredVisibleStep() {
    var visible = getVisibleStepIds(state.answers);
    for (var i = 0; i < visible.length; i++) {
      if (!state.answers[visible[i]]) return visible[i];
    }
    return null;
  }

  // Peuple le S0 hybride selon le mode (initial ou partiel) et l'affiche.
  function renderS0Hybrid(mode) {
    var nextStepId, badgeText, placeholderText, resetVisible;

    if (mode === 's0-partiel') {
      nextStepId = getNextUnansweredVisibleStep() || 'piece';
      badgeText = 'Ton projet';
      // ⚠️ « Précise » laissait croire à un complément ; le texte saisi
      // REMPLACE le projet (cf. applyFiltersBatch). Le libellé le dit.
      placeholderText = 'Décris ton projet en quelques mots…';
      resetVisible = true;
    } else {
      // 's0-initial' (fallback)
      var visible = getVisibleStepIds(state.answers);
      nextStepId = visible[0] || 'piece';
      badgeText = 'Conseil de Robin';
      placeholderText = 'Décris ton projet en quelques mots…';
      resetVisible = false;
    }

    // Update badge text
    if (els.s0BadgeText) els.s0BadgeText.textContent = badgeText;

    // Update question + choices
    var step = getStep(nextStepId);
    if (step) {
      state.currentQuestion = nextStepId;
      noterQuestionVue(nextStepId);
      /* Premier écran d'un projet vierge : la question arrive sans rien
         avant elle, on l'introduit (Robin, 24/11). Pas en reprise ni en
         correction, où « pour commencer » serait faux. */
      var titreS0 = getDynamicQuestion(step);
      if (mode !== 's0-partiel' && nextStepId === 'piece') titreS0 = 'Pour commencer, c’est pour quelle pièce ?';
      if (els.s0Question) els.s0Question.textContent = insecable(titreS0);
      if (els.s0Choices) {
        els.s0Choices.innerHTML = '';
        var choices = step.choices || [];
        // Round 4 — mockup-11 : 2 cols pour 2 choix, 4 cols pour 4 choix, 3 par défaut.
        els.s0Choices.classList.toggle('choices--2col', choices.length === 2);
        els.s0Choices.classList.toggle('choices--4col', choices.length === 4);
        choices.forEach(function (choice) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'choice';
          btn.setAttribute('data-choice', choice.slug);
          btn.setAttribute('data-label', choice.label);
          var iconWrap = document.createElement('span');
          iconWrap.className = 'choice__icon';
          iconWrap.innerHTML = ICONS[choice.icon] || '';
          btn.appendChild(iconWrap);
          var label = document.createElement('span');
          label.className = 'choice__label';
          label.textContent = choice.label;
          btn.appendChild(label);
          if (choice.dim) {
            var dim = document.createElement('span');
            dim.className = 'choice__dim';
            dim.textContent = choice.dim;
            btn.appendChild(dim);
          }
          els.s0Choices.appendChild(btn);
        });
        /* Écran d'accueil du site : son champ « Décris ton projet » fait
           déjà office de réponse libre, on n'en ajoute pas un second. */
        renderExtras(els.s0Choices, nextStepId, false);
      }
    }

    // Placeholder + value reset du champ texte
    if (els.s0Input) {
      els.s0Input.placeholder = placeholderText;
      els.s0Input.value = '';
    }

    // Toggle reset link (visible uniquement état partiel)
    if (els.s0ResetWrap) els.s0ResetWrap.hidden = !resetVisible;
    // Round 4 — mode initial : réassurance "Robin t'aide à choisir" visible.
    // Mode partiel : remplacée par le bouton "Effacer et recommencer".
    if (els.s0Reassure) els.s0Reassure.hidden = resetVisible;

    // Reset questionHistory : si state partiel, on pré-remplit avec les
    // questions déjà répondues avant la prochaine (pour permettre Retour).
    state.questionHistory = [];
    if (mode === 's0-partiel') {
      var visibleSteps = getVisibleStepIds(state.answers);
      for (var i = 0; i < visibleSteps.length; i++) {
        if (visibleSteps[i] === nextStepId) break;
        state.questionHistory.push(visibleSteps[i]);
      }
    }

    showScreen('s0');
  }

  // Soumission du champ texte S0 → bascule vers S2.chat avec bulle initiale.
  function submitFromS0Text(text) {
    /* Landing : le texte libre mène au chat, qui montre la sélection et peut
       ouvrir le contact sur-mesure. Le champ est masqué en CSS ; cette garde
       couvre le cas où il serait quand même soumis. */
    if (LANDING) return;
    text = (text || '').trim();
    if (!text) return;

    // Reset complet de l'état chat
    state.chat.conversation = [];
    state.chat.sessionId = null;
    state.chat.status = 'idle';
    if (els.chatMessages) els.chatMessages.innerHTML = '';
    if (els.chatCta) els.chatCta.hidden = true;
    if (els.chatInput) {
      els.chatInput.value = '';
      els.chatInput.disabled = false;
      if (els.chatInputDefaultPlaceholder) {
        els.chatInput.placeholder = els.chatInputDefaultPlaceholder;
      }
    }
    if (els.chatSend) els.chatSend.disabled = false;

    /* ⚠️ PAS DE BULLE D'ACCUEIL SUR CE CHEMIN — retiré le 25/08.
       Elle a été conçue pour « Préciser avec Robin » depuis le récapitulatif
       (`refineFromS3`), où elle a du sens : le visiteur vient de lire le
       conseil et demande à l'affiner. Réutilisée telle quelle ici, sa prémisse
       est fausse : le visiteur ne précise rien, il décrit un projet NEUF.
       Ce que Robin a constaté : il tape « une grande suspension pour une salle
       de bain », et la conversation s'ouvre sur « Pour un salon, je te propose
       des luminaires à ampoule entourée… » — le conseil du projet mémorisé,
       affiché AVANT son propre message, et parlant d'autre chose.
       Aggravant, et c'était le vrai bug : la bulle était empilée dans
       `conversation`, donc renvoyée à l'IA aux tours suivants. Le modèle lisait
       une phrase que Robin n'a jamais dite, affirmant que le projet était un
       salon, et restait ancré sur la mauvaise pièce.
       Le fil commence désormais par le message du visiteur, comme il se doit. */
    enterChatMode();

    // Soumet le texte saisi via le flow freetext existant (Haiku + transition)
    submitFreetext(text);
  }

  // Bulle d'accueil de l'assistant selon l'état du projet (zéro appel IA).
  function getInitialChatGreeting() {
    if (!window.sapiProject || !window.sapiProject.hasProject()) {
      return 'Décris-moi ton projet, je vais t\'aider à trouver une sélection adaptée dans le catalogue de Robin.';
    }
    return getInitialChatAdvice() + ' Qu\'est-ce que tu veux affiner ?';
  }

  // Action "Effacer et recommencer" depuis S0 (état partiel) : vide le projet
  // et bascule vers l'état initial dans la même modale. Pas de fermeture.
  function resetFromS0() {
    if (window.sapiProject && !LANDING) window.sapiProject.clear(); // landing : ne jamais effacer un projet du site
    state.answers = {};
    state.labels = {};
    state.precisions = {}; // les réponses repartent de zéro : leurs précisions aussi
    state.mesures = {};
    state.questionHistory = [];
    state.retourApresEdition = null; // on repart de zéro : plus d'édition en cours
    renderS0Hybrid('s0-initial');
  }

  /* ─────────────────────────────────────────────
     S3 — Carrefour "Modifier mon projet" (F2a-ter)
     Chips récap lecture seule + 3 actions : Voir / Préciser / Effacer.
     Aucun appel IA — la bulle initiale en mode "Préciser" est construite
     côté client à partir de sapiProject.advice_text déjà stocké.
     ───────────────────────────────────────────── */

  // Round 4 — mockup-11 : recap groupé par thème (Espace / Installation /
  // Esthétique) avec chips icône + label uppercase + valeur.
  var S3_GROUPS = [
    { title: 'Espace',       steps: ['piece', 'taille', 'taille_escalier'] },
    { title: 'Installation', steps: ['sortie', 'eclairage', 'hauteur'] },
    { title: 'Esthétique',   steps: ['style'] }
  ];
  var S3_KEY_LABELS = {
    piece: 'Pièce',
    taille: 'Taille',
    taille_escalier: 'Escalier',
    eclairage: 'Éclairage',
    sortie: 'Sortie électrique',
    hauteur: 'Hauteur sous plafond',
    style: 'Style'
  };

  /* ═══════════════════════════════════════════════════════════
     UNE PASTILLE DE PROJET — le markup n'existe QU'ICI
     ═══════════════════════════════════════════════════════════
     ⚠️ Le projet est affiché à plusieurs endroits de la modale, et les formes
     ont DÉJÀ divergé : l'écran contact et l'encart « Filtres appliqués »
     affichent la valeur SANS son mot-clé. Résultat, le récap contact dit
     littéralement « Salon / Salle à manger · Grand · Moderne » — et « Grand »
     tout seul ne veut rien dire.
     Cette forme-ci est la canonique : mot-clé + valeur + icône. C'est la seule
     qui reste juste quand on la sort de son contexte. **Ne pas en écrire une
     quatrième** ; appeler ce constructeur.

     @param sid       clé de la réponse (piece, taille, style…)
     @param opts      { cliquable: bool, motCle: string }
                      `cliquable` : un <button> qui édite la réponse. Le
                      retour se fait sur l'écran d'où part le clic — voir
                      `state.retourApresEdition`.
                      `motCle` : remplace le libellé par défaut (la fiche
                      produit dit « Taille de la pièce », pas « Taille »). */
  function buildProjectChip(sid, opts) {
    opts = opts || {};
    var slug = state.answers[sid];
    if (!slug) return null;
    var step = getStep(sid);
    /* ⚠️ `state.labels` D'ABORD, comme avant ce refactor. `getChoiceLabel`
       ne renvoie jamais de chaîne vide — à défaut de correspondance elle rend
       le slug brut. La mettre en premier rendait les deux termes suivants
       inatteignables : le jour où un slug disparaît du référentiel, le
       visiteur lirait « Pièce : chambre-enfant » alors que le libellé humain
       était disponible juste à côté. Repli silencieux évité. */
    var labelText = state.labels[sid] || getChoiceLabel(sid, slug) || slug;
    var keyLabel = opts.motCle || S3_KEY_LABELS[sid] || sid;

    var chip;
    if (opts.cliquable) {
      /* ⚠️ `data-step-edit` est écouté sur TOUTE la modale, pas sur un écran :
         toute pastille qui le porte devient cliquable où qu'elle soit. C'est
         sans danger depuis que le retour après édition est une DESTINATION
         (`state.retourApresEdition`) déduite de l'écran d'où part le clic, et
         non plus un retour codé en dur vers l'écran de la page de sélection.
         ⚠️ Si tu ajoutes un troisième écran portant ces pastilles, ajoute-lui
         sa destination dans l'écouteur — sinon il retombera sur `'s3'` et
         éjectera le visiteur de l'endroit où il était. */
      chip = document.createElement('button');
      chip.type = 'button';
      chip.setAttribute('data-step-edit', sid);
      chip.setAttribute('aria-label', 'Modifier ' + keyLabel + ' : ' + labelText);
    } else {
      chip = document.createElement('span');
    }
    chip.className = 'chip chip--project' + (opts.empile ? ' chip--stacked' : '');

    // Icône du choix sélectionné
    var iconName = null;
    if (step && step.choices) {
      for (var i = 0; i < step.choices.length; i++) {
        if (step.choices[i].slug === slug) { iconName = step.choices[i].icon; break; }
      }
    }
    if (iconName && ICONS[iconName]) {
      var iconEl = document.createElement('span');
      iconEl.className = 'chip__icon';
      iconEl.innerHTML = ICONS[iconName];
      chip.appendChild(iconEl);
    }

    var textWrap = document.createElement('span');
    var labelEl = document.createElement('span');
    labelEl.className = 'chip__label';
    labelEl.textContent = keyLabel;
    var valueEl = document.createElement('span');
    valueEl.className = 'chip__value';
    valueEl.textContent = labelText;
    textWrap.appendChild(labelEl);
    textWrap.appendChild(valueEl);
    chip.appendChild(textWrap);
    return chip;
  }

  function populateRecapChips() {
    if (!els.recapChips) return;
    els.recapChips.innerHTML = '';

    S3_GROUPS.forEach(function (group) {
      var stepsWithValue = group.steps.filter(function (sid) {
        return state.answers[sid];
      });
      if (!stepsWithValue.length) return; // skip groupe si aucune réponse

      var groupEl = document.createElement('div');
      groupEl.className = 'recap-group';

      var titleEl = document.createElement('div');
      titleEl.className = 'recap-group__title';
      titleEl.textContent = group.title;
      groupEl.appendChild(titleEl);

      var chipsEl = document.createElement('div');
      chipsEl.className = 'recap-group__chips';

      stepsWithValue.forEach(function (sid) {
        var chip = buildProjectChip(sid, { cliquable: true });
        if (chip) chipsEl.appendChild(chip);
      });

      groupEl.appendChild(chipsEl);
      els.recapChips.appendChild(groupEl);
    });
  }

  function showS3Recap() {
    populateRecapChips();
    showScreen('s3');
  }

  // Action "Voir la sélection" depuis S3 : ferme la modale + scroll grille.
  // Round 4 — Si le projet a été modifié depuis le dernier appel IA (chips
  // éditables, sapiProject.update invalide advice_text à null quand answers
  // change), on relance un nouveau fetch advice via showTransitionAndExit
  // pour avoir une phrase à jour sur la card "Mon projet". Sinon ferme direct.
  /* ⚠️ LE LIBELLÉ NE DÉCRIVAIT PAS L'EFFET. « Voir la sélection pour mon
     projet » faisait défiler vers `#sapi-product-grid`, c'est-à-dire le
     CATALOGUE COMPLET, non filtré (`posts_per_page => -1`). Séquelle de la
     suppression du filtrage navigateur : la grille n'est plus filtrée par
     personne, donc y descendre ne montre pas « ma sélection » mais « tous les
     modèles ». On route désormais comme le CTA du chat : vers la page de
     sélection de la pièce, ou vers le contact si aucune pièce n'est connue. */
  function viewSelectionFromS3() {
    noterValidation(); // validation explicite du projet — cf. noterValidation()
    if (!LANDING && precisionsActives().length) { showContactPrecisions(); return; }
    var project = window.sapiProject ? window.sapiProject.get() : null;
    var needsNewAdvice = !project || !project.advice_text;
    if (needsNewAdvice) {
      showTransitionAndExit({ source: 's3' });
      return;
    }
    // Le conseil est déjà en mémoire : pas d'appel IA, on emmène directement.
    if (!immersionIsOnPage()) {
      var piece = projectPiece();
      if (piece) {
        /* Même raison qu'au départ de `showTransitionAndExit` : on quitte la
           page sans passer par `closeModal()`, donc sans rien finaliser.
           ⚠️ Le conseil est bien dans le projet ici, mais il ne partira PAS
           forcément : sur ce chemin il vient souvent du localStorage d'une
           visite précédente, et CONSEIL_DE_CETTE_SESSION le retient alors.
           C'est voulu — voir la note sur ce drapeau. */
        SessionTracker.finalize();
        goToSelectionPage(piece);
        return;
      }
      showContact({
        message: 'Je n’ai pas encore assez d’éléments pour te proposer une sélection. Laisse-moi ton mail et deux mots sur ton projet, je te réponds moi-même.'
      });
      return;
    }
    closeModal();
    var grid = document.getElementById('sapi-product-grid');
    if (grid && grid.scrollIntoView) {
      grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  // Action "Préciser avec Robin" depuis S3 : bascule vers S2.chat avec une
  // bulle initiale construite à partir de sapiProject.advice_text (zéro IA).
  function refineFromS3() {
    state.chat.conversation = [];
    state.chat.sessionId = null;
    state.chat.status = 'idle';
    if (els.chatMessages) els.chatMessages.innerHTML = '';
    /* Le CTA est visible d'emblée (le conseil est déjà en mémoire), mais il
       DOIT passer par revealChatCta : c'était le seul chemin du fichier qui
       forçait `hidden = false` à la main, et il ressortait donc avec l'état
       visuel laissé par la conversation précédente. */
    revealChatCta();
    if (els.chatInput) {
      els.chatInput.value = '';
      els.chatInput.disabled = false;
      if (els.chatInputDefaultPlaceholder) {
        els.chatInput.placeholder = els.chatInputDefaultPlaceholder;
      }
    }
    if (els.chatSend) els.chatSend.disabled = false;

    var initialMsg = getInitialChatAdvice() + ' Qu\'est-ce que tu veux affiner ?';
    enterChatMode();
    addRobinBubble(initialMsg);
    state.chat.conversation.push({ role: 'assistant', content: initialMsg });

    setTimeout(function () {
      if (els.chatInput) els.chatInput.focus();
    }, 100);
  }

  // Récupère le texte conseil à utiliser dans la bulle initiale chat :
  // priorité advice_text → texte générique de la pièce (depuis SAPI_CARDS_CONSEILLER)
  // → fallback ultime.
  function getInitialChatAdvice() {
    var project = window.sapiProject ? window.sapiProject.get() : null;
    if (project && typeof project.advice_text === 'string' && project.advice_text) {
      return project.advice_text;
    }
    var piece = project && project.answers && project.answers.piece;
    var cardsConfig = window.SAPI_CARDS_CONSEILLER || {};
    var generics = cardsConfig.genericAdvice || {};
    if (piece && generics[piece]) return generics[piece];
    return cardsConfig.fallbackAdvice || 'Voici la sélection que je te propose dans le catalogue de Robin.';
  }

  // Action "Effacer et recommencer" depuis S3 : vide sapiProject + revient
  // à S0 hybride en mode initial (peuplé via renderS0Hybrid pour avoir le
  // badge, la question, les choices et le placeholder corrects).
  function resetFromS3() {
    if (window.sapiProject && !LANDING) {
      window.sapiProject.clear(); // landing : ne jamais effacer un projet du site
    }
    state.answers = {};
    state.labels = {};
    state.precisions = {}; // les réponses repartent de zéro : leurs précisions aussi
    state.mesures = {};
    state.questionHistory = [];
    state.retourApresEdition = null; // on repart de zéro : plus d'édition en cours
    renderS0Hybrid('s0-initial');
  }

  /* ─────────────────────────────────────────────
     F2b Phase 2 — s-product-recap : récap fiche produit, 100% statique
     Pattern repris du legacy renderProductGuideResult() pré-F1c :
       - intro construite côté client (pas d'IA)
       - récap Essence + Taille (label lu depuis le select WC du produit)
       - conseil de style fixe (mapping styleConseils localisé via PHP)
     ───────────────────────────────────────────── */

  // Lit le label de l'option taille effectivement disponible sur le produit
  // (correspondant à l'index dérivé du projet). Renvoie '' si pas de match.
  /* ⚠️ MÊME CALCUL QUE LA PRÉSÉLECTION, JAMAIS UN DEUXIÈME.
     Cette fonction refaisait tout de son côté : sa propre table `taille →
     index`, son propre `querySelector` sur le seul nom `attribute_pa_taille`,
     et sa propre règle pour l'escalier. Résultat, sur le MÊME écran : l'encart
     affichait la taille du milieu pour un escalier ouvert, et la phrase juste
     en dessous annonçait « cette grande taille ». Le site appliquait une chose
     et en écrivait une autre.

     ⚠️ POURQUOI ON PARTAGE LE CALCUL ET NON LE RÉSULTAT. Il serait tentant de
     lire l'étiquette `data-sapi-recommandation` que la présélection pose sur le
     formulaire. Ça ne marche pas ici : `openModal()` MET EN PAUSE les
     notifications du projet, donc l'étiquette n'est réécrite qu'à la FERMETURE
     de la modale — après cet écran. On lirait une étiquette absente (visiteur
     sans projet préalable, le parcours le plus fréquent) ou périmée, et le
     conseil de taille juste en dessous, lui calculé sur les réponses
     courantes, la contredirait. Le défaut d'origine, revenu par une porte de
     service. Trouvé en relecture, avant livraison. */
  function readTailleLabelFromProductSelect(answers) {
    var form = document.querySelector('form.variations_form');
    if (!form) return '';
    // Le menu de TAILLE : celui des variations qui n'est pas la matière.
    var sel = null;
    var sels = form.querySelectorAll('.variations select');
    for (var i = 0; i < sels.length; i++) {
      var n = sels[i].name || '';
      if (n.indexOf('materiau') === -1 && n.indexOf('essence') === -1) { sel = sels[i]; break; }
    }
    if (!sel) return '';
    var options = [];
    for (var j = 0; j < sel.options.length; j++) {
      if (sel.options[j].value) options.push(sel.options[j]);
    }
    if (!options.length || !window.sapiProject || !window.sapiProject.resoudreTaille) return '';
    var option = window.sapiProject.resoudreTaille(options, window.sapiProject.tailleIntention(answers));
    return option ? (option.textContent || option.text || '').trim() : '';
  }

  // Construit l'intro "Pour <ta/ton pièce>, Robin recommande :" — tutoiement,
  // possessif accordé au genre via une table piece-clé → forme tutoyée
  // (« votre » est neutre, pas « ton/ta » → table explicite pour éviter
  // « ton chambre »). Repli sur « ta pièce » si la clé est inconnue.
  /* `PIECE_TUTOIEMENT` a été retirée le 28/08. Elle n'avait aucun lecteur ici
     et attendait « le prochain écran qui tutoiera une pièce ». Cet écran est
     arrivé — le rappel de projet du sélecteur — mais il vit sur des pages où ce
     fichier n'est pas chargé. La table est donc partie là où tout le monde peut
     la lire : PHP la transmet dans `SAPI_PROJECT.possessifs`, à partir de
     `sapi_piece_possessive()`. Une seule table, plus de recopie. */
  /* `buildRecapIntro` produisait « Pour ton bureau, Robin recommande : ». Elle
     a été retirée avec la phrase : la pastille « Pièce : Bureau » dit la même
     chose en moins de place, et le bandeau « Ce que je te recommande sur ce
     modèle » dit le reste.
     Pour tutoyer une pièce, lire `SAPI_PROJECT.possessifs` — voir la note
     juste au-dessus. */

  // Affiche l'écran s-product-recap (immédiat, aucun fetch).
  function showProductRecap() {
    state.shortMode = true;

    var answers = state.answers;
    var labels = state.labels;
    var style = answers.style;
    var essence = (window.sapiProject && window.sapiProject.styleToEssence)
      ? (window.sapiProject.styleToEssence(answers) || null)
      : null;
    var essenceLabel = essence ? ESSENCE_LABEL[essence] : '';
    var tailleLabel = readTailleLabelFromProductSelect(answers);

    /* ── TON PROJET ────────────────────────────────────────────────────────
       On n'affiche QUE les réponses dont sort le conseil : la pièce donne le
       contexte, la taille de la pièce donne la taille du luminaire, le style
       donne l'essence. Sortie électrique, hauteur et éclairage servent à
       choisir QUELS modèles montrer, pas quelle version de celui-ci : les
       afficher ici promettrait un effet qu'elles n'ont pas sur cet écran.
       La phrase à se raconter : « on montre les réponses dont sort le conseil,
       et rien d'autre. »
       Pastilles CLIQUABLES : un clic corrige la réponse et ramène ICI, sur la
       fiche produit — pas sur l'écran de la page de sélection, dont le bouton
       principal ferait quitter le produit qu'on regarde. C'est ce que rend
       possible `state.retourApresEdition`. */
    /* ⚠️ MÊME LISTE QUE LES QUESTIONS POSÉES, PAR CONSTRUCTION. Cette liste
       était recopiée à la main ici, alors qu'elle doit être exactement celle
       du mode court : on montre les réponses dont sort le conseil, donc celles
       qu'on a posées. Une copie manuelle reste exacte jusqu'au jour où on
       ajoute ou retire une question du mode court — et ce jour-là, la fiche
       produit afficherait une pastille de moins ou de trop, sans rien casser.
       `SHORT_STEPS` vient de PHP (`shortSteps`), qui est la source. */
    /* 25/11/2026 : plus de pastilles, une phrase discrète
       « Ton projet : Bureau / Atelier · Standard · 15 m² · Moderne… ».
       Chaque réponse reste un bouton `data-step-edit` (même écouteur que les
       anciennes pastilles, même retour sur cet écran). Les pastilles avaient
       presque le poids de la recommandation et se lisaient comme des choix. */
    if (els.productRecapProject) {
      els.productRecapProject.innerHTML = '';
      var nbRep = 0;
      SHORT_STEPS.forEach(function (sid) {
        var slug = state.answers[sid];
        if (!slug) return;
        var txt = state.labels[sid] || getChoiceLabel(sid, slug) || slug;
        if (nbRep) els.productRecapProject.appendChild(document.createTextNode(' · '));
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'recap-projet__rep';
        b.setAttribute('data-step-edit', sid);
        b.setAttribute('aria-label', 'Modifier : ' + txt);
        b.textContent = txt;
        els.productRecapProject.appendChild(b);
        nbRep++;
      });
      if (nbRep) {
        var lead = document.createElement('span');
        lead.className = 'recap-projet__lead';
        lead.textContent = 'Ton projet : ';
        els.productRecapProject.insertBefore(lead, els.productRecapProject.firstChild);
      }
      els.productRecapProject.hidden = !nbRep;
    }

    // Récap card : Essence + Taille (chacune masquée si non disponible)
    var hasEssence = !!essence;
    var hasTaille = !!tailleLabel;
    var aReco = hasEssence || hasTaille;
    if (els.productRecapCard) els.productRecapCard.hidden = !aReco;
    if (els.productRecapRecoLabel) els.productRecapRecoLabel.hidden = !aReco;
    if (els.productRecapEssence) {
      els.productRecapEssence.hidden = !hasEssence;
      if (hasEssence && els.productRecapEssenceValue) {
        els.productRecapEssenceValue.textContent = essenceLabel;
      }
    }
    if (els.productRecapTaille) {
      els.productRecapTaille.hidden = !hasTaille;
      if (hasTaille && els.productRecapTailleValue) {
        els.productRecapTailleValue.textContent = tailleLabel;
      }
    }

    /* Conseil de style — il suit SA ligne, comme celui de la taille.
       La note vit maintenant DANS la carte, juste sous « Essence / Okoumé » :
       si cette ligne n'est pas affichée, sa phrase n'a rien à commenter. */
    if (els.productRecapConseil) {
      var conseil = (hasEssence && style && STYLE_CONSEILS[style]) || '';
      els.productRecapConseil.textContent = conseil;
      els.productRecapConseil.hidden = !conseil;
    }

    /* Conseil de taille — LE MÊME CALCUL QUE L'ENCART, pas un deuxième.
       ⚠️ Ce bloc dérivait son slug tout seul : `ouvert → grande`,
       `standard → petite`. L'encart, lui, affichait la taille du milieu pour
       un escalier ouvert et rien du tout pour un standard. Les deux étaient sur
       le même écran, l'un sous l'autre : le site appliquait une taille et en
       annonçait une autre, et il commentait une taille qu'il n'affichait pas.
       L'intention vient maintenant de la source unique (`sapi-project.js`), la
       même qui pilote la présélection.

       Et la phrase suit la LIGNE : si l'encart n'annonce aucune taille, il n'y
       a rien à commenter. Une phrase orpheline sous une ligne absente. */
    if (els.productRecapConseilTaille) {
      var intention = (window.sapiProject && window.sapiProject.tailleIntention)
        ? window.sapiProject.tailleIntention(answers)
        : null;
      // 'max' = la plus grande disponible : c'est bien du grand qu'on parle.
      var slugConseil = (intention === 'max') ? 'grande' : intention;
      var conseilTaille = (hasTaille && slugConseil && SIZE_CONSEILS[slugConseil]) || '';
      /* « Cette grande taille… » seulement si le luminaire EST grand. En grande
         pièce, la plus grande taille de Gédéon fait 25 cm (Robin, 17/12). Seuil :
         50 cm dans sa plus grande dimension. « 85x40cm » → 85. */
      if (slugConseil === 'grande') {
        var cotes = (String(tailleLabel || '').match(/\d+/g) || []).map(Number);
        if (!cotes.length || Math.max.apply(null, cotes) < 50) conseilTaille = '';
      }
      els.productRecapConseilTaille.textContent = conseilTaille;
      els.productRecapConseilTaille.hidden = !conseilTaille;
    }

    /* Titre de la carte : « Morane en peuplier, taille 45x20cm. » */
    var titreEl = els.modal && els.modal.querySelector('[data-product-recap-title]');
    if (titreEl) {
      var prenomEl = document.querySelector('.product-title-v2 .product-firstname, .product-title-mobile .product-firstname');
      var prenom = prenomEl ? (prenomEl.textContent || '').trim() : '';
      if (prenom) prenom = prenom.charAt(0).toUpperCase() + prenom.slice(1).toLowerCase();
      titreEl.innerHTML = '';
      /* Morane en <b>peuplier</b>, taille <b>45x20cm</b>. — chaque morceau seulement s'il existe */
      var ajoute = function (txt, gras) {
        var n = gras ? document.createElement('b') : document.createTextNode(txt);
        if (gras) n.textContent = txt;
        titreEl.appendChild(n);
      };
      if (prenom) ajoute(prenom);
      if (hasEssence) { ajoute(prenom ? ' en ' : 'En '); ajoute(essenceLabel.toLowerCase(), true); }
      if (hasTaille) { ajoute(prenom || hasEssence ? ', taille ' : 'Taille '); ajoute(tailleLabel, true); }
      ajoute('.');
      titreEl.hidden = !aReco;
    }

    /* Bouton : « Sélection appliquée » quand la fiche montre déjà la recommandation */
    var applyBtn = els.modal && els.modal.querySelector('[data-action="product-apply"]');
    var applyTxt = applyBtn && applyBtn.querySelector('[data-product-apply-text]');
    if (applyBtn && applyTxt) {
      var deja = selectionDejaAppliquee();
      applyBtn.classList.toggle('is-done', deja);
      applyTxt.textContent = deja ? 'Sélection appliquée' : 'Appliquer ma sélection';
    }

    showScreen('s-product-recap');
  }

  /* Même règle que la pastille de la fiche (sapi-help-pill.js) : chaque menu
     de variation porte la valeur déclarée dans data-sapi-recommandation. */
  function selectionDejaAppliquee() {
    var form = document.querySelector('form.variations_form');
    if (!form) return false;
    var reco;
    try { reco = JSON.parse(form.getAttribute('data-sapi-recommandation') || '{}') || {}; } catch (e) { return false; }
    var menus = [].slice.call(form.querySelectorAll('.variations select'));
    if (!menus.length) return false;
    return menus.every(function (m) { return m.name && reco[m.name] && m.value === reco[m.name]; });
  }

  // CTA "Appliquer cette sélection" : ferme la modale, dispatch un event pour
  // que la fiche produit applique la pré-sélection variation.
  function applyProductSelection() {
    if (!LANDING && precisionsActives().length) { showContactPrecisions(); return; }
    noterValidation(); // validation explicite du projet — cf. noterValidation()
    /* `answers` seulement : `productId` et `labels` n'étaient lus par personne.
       Trois clés inutiles ne cassent rien, mais elles racontent une histoire
       fausse — un lecteur croirait que la modale doit dire à la fiche produit
       QUEL produit et QUELS libellés, alors qu'elle a juste besoin de dire
       « vas-y, applique ». */
    var detail = { answers: state.answers };
    document.dispatchEvent(new CustomEvent('sapi:apply-product-selection', { detail: detail }));
    closeModal();
    // Scroll smooth vers les variations WC pour montrer le résultat
    setTimeout(function () {
      var form = document.querySelector('form.variations_form');
      if (form && form.scrollIntoView) {
        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 150);
  }

  // Action "Modifier mes réponses" depuis s-product-recap : reset complet,
  // pattern éprouvé pré-F1c (renderProductGuideResult > redoBtn) — efface le
  // projet entièrement et redémarre le parcours court à la 1re question.
  function modifyProductAnswers() {
    if (window.sapiProject && !LANDING) window.sapiProject.clear(); // landing : ne jamais effacer un projet du site
    state.answers = {};
    state.labels = {};
    state.precisions = {}; // les réponses repartent de zéro : leurs précisions aussi
    state.mesures = {};
    state.questionHistory = [];
    state.retourApresEdition = null; // on repart de zéro : plus d'édition en cours
    renderS0Hybrid('s0-initial');
  }

  /* ─────────────────────────────────────────────
     Round 3 — Lot C2 v2 : écran s-contact avec formulaire intégré
     Remplace les anciens CTAs externes (formulaire sur-mesure / mailto)
     par un form AJAX direct → endpoint sapi_megafilter_surmesure existant.
     ───────────────────────────────────────────── */
  /* Le récap projet de l'écran contact, en texte.
     ⚠️ DEUX DÉFAUTS CORRIGÉS ICI LE 28/08, ET LE SECOND PART DANS TON MAIL.
     1. L'ordre des questions était recopié à la main. Il vient maintenant de
        `clesProjet()`, la même source que l'URL et le reste du parcours : au
        premier ajout de question, cet écran suivra tout seul.
     2. Les pastilles ne portaient QUE la valeur : le visiteur lisait « Grand »
        sans savoir grand quoi, juste avant de laisser son adresse. On y remet
        le mot de la question avec `S3_KEY_LABELS`, la même table que les
        pastilles cliquables.
        ⚠️ Ces lignes ne partent PAS dans le mail à Robin, contrairement à ce
        que j'avais écrit ici : le mail est construit côté serveur par
        `sapi_megafilter_format_project_text()`, avec sa propre table de
        libellés. Ne pas compter sur cette fonction pour corriger le mail.
     On ne peut pas appeler `buildProjectChip` ici : elle rend un élément HTML,
     alors que ce récap doit aussi voyager en texte dans le mail. Les deux
     partagent en revanche leurs deux sources — libellés et mots de question. */
  function buildContactRecap(answers, labels) {
    var cles = (window.sapiProject && window.sapiProject.clesProjet)
      ? window.sapiProject.clesProjet()
      : ['piece', 'taille', 'taille_escalier', 'eclairage', 'sortie', 'hauteur', 'style'];
    var lines = [];
    cles.forEach(function (k) {
      var slug = answers && answers[k];
      if (!slug) return;
      var valeur = (labels && labels[k]) || getChoiceLabel(k, slug) || slug;
      var motCle = S3_KEY_LABELS[k];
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
     Le chemin normal arrive ici en fin de questionnaire, avec un texte rédigé
     par l'IA. Par la card, on saute tout ça : il n'y a rien de rédigé, et il
     ne faut surtout pas attendre un aller-retour serveur — l'intérêt du
     chemin, c'est que l'écran s'ouvre instantanément.
     On réutilise donc `showContact` en lui fabriquant le même payload que
     l'IA aurait produit. Une seule fonction remplit cet écran, quel que soit
     le chemin : deux copies auraient divergé au premier changement.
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

    // Message IA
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

    // Pré-remplit le textarea avec contact_subject + contact_message générés par l'IA
    if (els.contactMessageField) {
      var pre = '';
      if (payload && payload.contact_subject) pre += payload.contact_subject + '\n\n';
      if (payload && payload.contact_message) pre += payload.contact_message;
      /* Entrée directe par la card sur-mesure : le texte vient de `prefill`,
         qui n'est pas mémorisé dans le projet (voir showContactSurmesure). */
      else if (payload && payload.prefill) pre += payload.prefill;
      /* Sortie du chat vers le contact avec des précisions encore valables :
         elles partent avec le message, sinon Robin ne les verrait jamais. */
      if (!LANDING && precisionsActives().length && pre.indexOf('Mes précisions :') === -1) {
        pre += (pre ? '\n\n' : '') + 'Mes précisions :\n' + lignesPrecisions().join('\n') + '\n\n';
      }
      /* ⚠️ ON NE ROGNE QUE LE DÉBUT. Un `trim()` complet mangeait la ligne
         vide finale du modèle, qui existe pour que le visiteur écrive À LA
         LIGNE plutôt qu'au bout de la phrase. */
      els.contactMessageField.value = pre.replace(/^\s+/, '');
    }

    // Email vide (le visiteur le remplit)
    var emailInput = els.contactForm.querySelector('input[name="email"]');
    if (emailInput) emailInput.value = '';

    // Persiste l'état contact dans sapiProject — utilisé par Lot C3 pour la
    // card sur-mesure en 1re position de la grille /mes-creations/.
    if (window.sapiProject && typeof window.sapiProject.setContactState === 'function') {
      window.sapiProject.setContactState({
        action: 'contact',
        contact_kind: payload.contact_kind || null,
        contact_subject: payload.contact_subject || '',
        contact_message: payload.contact_message || '',
      });
    }

    /* ⚠️ « ← REPRENDRE LA DISCUSSION » N'A RIEN À REPRENDRE PAR CE CHEMIN.
       Le pied de cet écran ramène au chat. Arrivé par la card sur-mesure, le
       chat n'a jamais eu lieu : le visiteur atterrirait sur un panneau vide
       avec un champ de saisie, après un bouton qui lui promettait une
       discussion. Pire s'il avait discuté plus tôt dans la même page — les
       anciennes bulles sont encore dans le DOM alors que la conversation est
       vide côté état : il répondrait à un fil que l'IA ne verra pas.
       On masque donc le pied entier sur ce chemin, et on le rétablit sur tous
       les autres — les trois appels qui restent viennent du chat. */
    var pied = els.contactForm.closest('[data-screen="s-contact"]');
    pied = pied && pied.querySelector('[data-action="back-to-chat"]');
    pied = pied && (pied.closest('.modal__foot') || pied);
    if (pied) pied.hidden = !!(payload && payload.prefill);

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
    state.mesures = {};
    if (p && p.answers) {
      Object.keys(p.answers).forEach(function (k) { state.answers[k] = p.answers[k]; });
    }
    if (p && p.labels) {
      Object.keys(p.labels).forEach(function (k) { state.labels[k] = p.labels[k]; });
    }
    cleanInvisibleAnswers();
  }

  /* `opts.sansEcran` : ouvre la modale SANS rendre d'écran de départ. Sert
     aux entrées directes qui affichent elles-mêmes leur écran juste après.
     ⚠️ Ce n'est pas une coquetterie : chaque `showScreen` envoie un instantané
     de session. Rendre s0 pour le remplacer aussitôt ferait partir quatre
     requêtes dans la même image, sur un point d'entrée qui insère puis met à
     jour la même ligne sans garde-fou — c'est la course déjà payée une fois
     ici, celle qui perdait la provenance ou la pièce. */
  function openModal(initialScreen, opts) {
    if (!els.modal) return;
    // F2b Phase 2 — Active le mode court UNIQUEMENT pour l'état "product".
    // Doit être positionné AVANT hydrateFromProject pour que cleanInvisibleAnswers
    // utilise la bonne liste de visibles (sinon des steps non-court restent en answers).
    state.shortMode = (initialScreen === 'product');

    LANDING = PAGE_CONSEIL || initialScreen === 'projet';
    state.origine = (opts && opts.origine) || '';
    state.questions = null;
    state.suite = '';
    state.ref = '';
    state.depuisMerci = false;
    state.leadEnvoye = false;
    state.landingFini = false;
    state.affinageEnCours = false;
    state.envoyees = '';

    /* Landing : on repart de zéro. Un ancien projet mémorisé enverrait le
       visiteur directement sur le récap S3 (qui mène à la sélection), alors
       que cette page doit toujours finir sur le formulaire. */
    if (LANDING) {
      state.answers = {};
      state.labels = {};
      state.precisions = {};
      state.mesures = {};
      viderPhotos();
      remettreFormulaireEmail();
      preparerProjet(opts || {});
      demanderJeton();
    } else {
      hydrateFromProject();
    }
    state.questionHistory = [];
    state.transition = false;
    /* ⚠️ CES DEUX-LÀ FUYAIENT D'UNE OUVERTURE À L'AUTRE.
       `retourApresEdition` (alors booléen `editFromS3`) n'était remis à zéro que dans UNE branche de
       `answerCurrentQuestion`. Le visiteur qui ouvrait le récap, cliquait une
       chip pour corriger, puis se ravisait et fermait, laissait le drapeau
       levé : à la session suivante, arrivé au bout du questionnaire, il
       retombait sur le récap au lieu d'obtenir le conseil de Robin et sa
       sélection. Le conseil n'était jamais calculé.
       `chat.conversation` n'était vidé que sur deux chemins d'entrée : le
       tracking pouvait donc réémettre la conversation de la session
       précédente. */
    state.retourApresEdition = null;
    state.chat.conversation = [];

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

    // F2a-quater : state="s0" → détermine dynamiquement le sous-état
    //   (initial / partiel / s3-carrefour) selon le contenu du sapiProject.
    // F2a-ter : state="s3" force le carrefour (compat avec anciens liens).
    // F2b Phase 2 : state="product" → mode court fiche produit.
    //   - Si tous les steps courts sont répondus → directement s-product-recap
    //   - Sinon → S0 hybride avec mode court actif (la prochaine question est
    //     la 1re question du parcours court non répondue)
    if (opts && opts.sansEcran) {
      /* L'appelant affiche son propre écran juste après ce retour. */
    } else if (LANDING) {
      /* Landing réseaux : directement la première question (Robin, 17/12). */
      showLandingQuestion(getVisibleStepIds(state.answers)[0] || 'piece');
    } else if (initialScreen === 'product') {
      var visible = getVisibleStepIds(state.answers); // filtré short mode
      var allAnswered = visible.length > 0 && visible.every(function (id) { return !!state.answers[id]; });
      if (allAnswered) {
        showProductRecap();
      } else {
        var anyAnswered = visible.some(function (id) { return !!state.answers[id]; });
        renderS0Hybrid(anyAnswered ? 's0-partiel' : 's0-initial');
      }
    } else if (initialScreen === 's3' && window.sapiProject && window.sapiProject.hasProject()) {
      showS3Recap();
    } else if (initialScreen === 's0' || !initialScreen) {
      var detected = determineInitialState();
      if (detected === 's3-carrefour') {
        showS3Recap();
      } else {
        renderS0Hybrid(detected); // 's0-initial' ou 's0-partiel'
      }
    } else {
      // Fallback ultime (autres valeurs anciennes) → S0 hybride
      renderS0Hybrid(determineInitialState());
    }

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
    // Round 2 — 3.1 : reset shortMode pour ne pas leak l'état "fiche produit"
    // dans une réouverture suivante (sinon modifyProductAnswers reste en mode
    // court, et la modale rouvre filtrée sur 4 steps au lieu du parcours
    // complet — confusion observée en navigation fiche→shop→fiche).
    state.shortMode = false;
    // Audit #7 : abort tout fetch IA en cours (chat/freetext) — évite que la
    // réponse arrive après la fermeture et tente d'écrire dans le DOM démonté.
    if (state.aiController) {
      try { state.aiController.abort(); } catch (e) { /* swallow */ }
      state.aiController = null;
    }
    // Annule l'éventuel auto-avance confirmStep en attente (sinon snapshot
    // tracking inutile + risque d'avancer dans une modale fermée).
    if (state.confirmAdvanceTimer) {
      clearTimeout(state.confirmAdvanceTimer);
      state.confirmAdvanceTimer = null;
    }
    els.modal.hidden = true;
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
    exitChatMode();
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
      ? computeRawVisibleSteps(state.answers).filter(function (id) { return LANDING_T.details.indexOf(id) !== -1; }).length : 0;
    if (details) details.hidden = !n;
    if (note) {
      note.hidden = !n;
      note.textContent = (n > 1 ? n + ' questions' : '1 question') + ' de plus, pour un conseil encore plus précis.';
    }
    showLandingEcran('s-lead-merci');
  }

  function ouvrirDetails() {
    state.suite = 'details';
    state.questions = LANDING_T.details;
    state.depuisMerci = true;
    state.questionHistory = [];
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
      persisterProjet(false);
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
      message = 'Indique ton email pour recevoir ton projet.';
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
          persisterProjet(false);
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

  // Événement déterministe émis à CHAQUE fermeture de la modale (fin ou
  // abandon), porteur des réponses finales. Plus fiable que d'écouter le
  // subscribe sapiProject côté immersion (qui dépend du flush pendingNotify
  // du resume → « ne se recharge pas tout le temps »).
  function dispatchConseillerClosed() {
    var answers = {};
    /* Parcours par mail : sans réponses, pour que /mes-creations/ ne rejoue pas
       sa chorégraphie. Après l'email, c'est voirMaSelection() qui recharge. */
    try {
      if (!LANDING && window.sapiProject && typeof window.sapiProject.get === 'function') {
        answers = window.sapiProject.get().answers || {};
      }
    } catch (e) { /* swallow */ }
    document.dispatchEvent(new CustomEvent('sapi:conseiller-closed', {
      detail: { answers: answers }
    }));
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
      var st = (e.detail && e.detail.state) || 's0';
      /* ⚠️ `surmesure` N'EST PAS UN ÉCRAN, C'EST UNE PORTE D'ENTRÉE. On ouvre
         la modale normalement (elle hydrate le projet depuis sapiProject),
         PUIS on bascule sur l'écran contact déjà rempli. L'ordre compte :
         `showContactSurmesure` lit `state.answers`, qui n'existe qu'après
         l'ouverture. */
      if (st === 'surmesure') {
        /* ⚠️ APPEL SYNCHRONE, ET AUCUN ÉCRAN INTERMÉDIAIRE. L'hydratation du
           projet dans `openModal` est synchrone : `state.answers` est prêt au
           retour, aucune image d'attente n'est nécessaire. Et ne pas rendre s0
           évite d'envoyer un instantané pour un écran que personne ne voit. */
        openModal('s0', { sansEcran: true });
        showContactSurmesure();
        return;
      }
      // Round 2 — 2.1 : garde-fou. state='product' sans config.product (pas
      // sur fiche produit) déclencherait applyProductSelection avec
      // productId:0 silencieux. Mieux vaut abort et logger.
      if (st === 'projet') {
        openModal('projet', e.detail);
        return;
      }
      if (st === 'product' && !PRODUCT_CTX) {
        // eslint-disable-next-line no-console
        console.warn('[sapi-modal] open-modal state=product reçu sans config.product, abort.');
        return;
      }
      openModal(st);
      // Round 4 — Si detail.freetext fourni (depuis le room picker de la
      // card Conseil sur /mes-creations/), bascule en chat S2 avec le texte
      // initial — même mécanique que le param URL ?freetext= sur load.
      var freetext = (e.detail && typeof e.detail.freetext === 'string') ? e.detail.freetext.trim() : '';
      if (freetext) {
        setTimeout(function () { submitFromS0Text(freetext); }, 50);
      }
      // Confirm-step : la card chip-question a déjà enregistré la réponse,
      // on ouvre la modale sur la question répondue (pill selected via
      // state.answers hydraté), puis on auto-avance après 700ms vers la
      // suivante. Feedback visuel "ma réponse a bien été prise".
      var confirmStep  = e.detail && e.detail.confirmStep;
      var confirmSlug  = e.detail && e.detail.confirmSlug;
      var confirmLabel = e.detail && e.detail.confirmLabel;
      if (confirmStep && confirmSlug) {
        requestAnimationFrame(function () {
          state.currentQuestion = confirmStep;
          showQuestion(confirmStep);
          if (state.screen !== 's1') showScreen('s1');
          // Auto-avance : reuse answerCurrentQuestion qui gère history +
          // sapiProject sync + transition vers la prochaine question.
          // Tracker le timer pour pouvoir l'annuler si l'utilisateur ferme
          // la modale dans l'intervalle (sinon snapshot tracking inutile).
          if (state.confirmAdvanceTimer) clearTimeout(state.confirmAdvanceTimer);
          state.confirmAdvanceTimer = setTimeout(function () {
            state.confirmAdvanceTimer = null;
            if (!state.open) return;
            answerCurrentQuestion(confirmSlug, confirmLabel);
          }, 700);
        });
      }
    });

    // ESC pour fermer — désactivé pendant l'animation morph (state.transition)
    document.addEventListener('keydown', function (e) {
      /* Landing : Échap ne doit pas éjecter le visiteur de la page. */
      if (e.key === 'Escape' && state.open && !state.transition && !PAGE_CONSEIL) {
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
      if (d.question) { state.shortMode = true; noterQuestionVue(d.question); state.shortMode = false; }
      if (d.fini) {
        REPONSES_AIDE = d.answers || {};
        Object.keys(REPONSES_AIDE).forEach(noterReponse);
        noterFinParcours('fini');
      }
      SessionTracker.snapshot();
    });

    if (!els.modal) return;

    // Délégation : clics dans la modale (close, door, choice, back, apply)
    els.modal.addEventListener('click', function (e) {
      // Pendant l'animation morph, on ignore les clics pour ne pas casser
      if (state.transition) return;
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
          if (LANDING) { if (!landingTropTot()) landingRetour(); }
          else backFromQuestion();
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
        case 'slider-valider':
          validerExtras('slider');
          break;
        case 'slider-nsp':
          validerExtras('nsp');
          break;
        case 'seg-choisir': {
          var blocSeg = actionBtn.closest('[data-slider]');
          var cfgSeg = blocSeg && SLIDERS[blocSeg.getAttribute('data-slider')];
          var rSeg = blocSeg && blocSeg.querySelector('.q-slider__range');
          if (!cfgSeg || !rSeg) break;
          blocSeg.__seg = actionBtn.getAttribute('data-seg');
          rSeg.__touche = false;
          rSeg.value = String(cfgSeg.presets[blocSeg.__seg] || cfgSeg.defaut);
          majAffichageSlider(rSeg);
          break;
        }
        case 'slider-ouvrir': {
          var boiteS = actionBtn.closest('[data-question-extras]');
          var blocS = boiteS && boiteS.querySelector('[data-slider]');
          if (blocS) { blocS.hidden = false; actionBtn.hidden = true; var r = blocS.querySelector('input'); if (r) r.focus(); }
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
          validerExtras('precision');
          break;
        case 'preciser-ouvrir': {
          var boite = actionBtn.closest('[data-question-extras]');
          var zone = boite && boite.querySelector('[data-precision]');
          if (zone) {
            zone.hidden = false;
            actionBtn.hidden = true;
            var champTexte = zone.querySelector('textarea');
            if (champTexte) champTexte.focus();
          }
          break;
        }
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
        case 'apply':
          /* CTA « Voir la sélection » du chat.

             Garde-fou : sans pièce ni critère, il n'y a rien à montrer. Le
             bouton est déjà masqué dans ce cas (revealChatCta) — ceci est la
             ceinture, pas la bretelle. Elle compte quand même : SUR LA PAGE
             D'IMMERSION, le chemin normal repartait en « moment 2 » et
             re-servait la sélection de l'ancienne pièce, la page derrière
             n'ayant jamais changé. C'est exactement ce que Robin a vu — les
             modèles du projet précédent sous une conversation sur une salle
             de bain. */
          if (!projectPiece()) {
            showContact({
              message: 'Pour cette pièce, je préfère te répondre moi-même. Laisse-moi ton mail et un mot sur ton projet.'
            });
            break;
          }
          /* Troisième acte de validation, longtemps oublié ici. Ce bouton
             n'apparaît que si une pièce est connue — souvent celle d'une
             visite précédente, relue du localStorage. Sans cette ligne,
             `aReponduIci` restait faux et l'envoi final partait SANS pièce ni
             réponses : la session existait, mais hors de « Top pièces » et
             hors du filtre Pièce. Le visiteur fidèle, exactement celui que
             `noterValidation()` a été écrit pour rattraper. */
          noterValidation();
          // F2a-bis : écran transition + appel IA unique (avec la conversation),
          // puis save + close.
          showTransitionAndExit({
            source: 's2',
            conversation: (state.chat && state.chat.conversation) || [],
          });
          break;
        case 'chat-contact':
          // Seconde sortie du chat, celle que l'IA propose elle-même quand
          // elle sent que le projet mérite un échange direct.
          persisterProjet(false);
          showContact({
            message: 'Dis-m’en un peu plus et laisse-moi ton mail : je te réponds moi-même.'
          });
          break;
        // F2a-ter : 3 actions du carrefour S3 "Modifier mon projet"
        case 's3-view':
          viewSelectionFromS3();
          break;
        case 's3-refine':
          refineFromS3();
          break;
        case 's3-reset':
          resetFromS3();
          break;
        // F2a-quater : lien "Effacer et recommencer" sur S0 hybride (état partiel)
        case 's0-reset':
          resetFromS0();
          break;
        // F2b Phase 2 : actions de l'écran s-product-recap
        case 'product-apply':
          applyProductSelection();
          break;
        case 'product-modify':
          modifyProductAnswers();
          break;
        case 'back-to-chat':
          // Round 3 — Lot C2 : retour au chat depuis l'écran s-contact.
          // Le state.chat.conversation est préservé, on bascule juste la vue.
          if (window.sapiProject && typeof window.sapiProject.setContactState === 'function') {
            window.sapiProject.setContactState(null);
          }
          enterChatMode();
          break;
      }
    });

    // Click sur un choix (S0 hybride OU S1) — délégué sur toute la modale
    // pour couvrir les 2 contextes (refs DOM distinctes pour S0 et S1).
    els.modal.addEventListener('click', function (e) {
      var btn = e.target.closest('.choice');
      if (!btn) return;
      var slug = btn.getAttribute('data-choice');
      var label = btn.getAttribute('data-label') || btn.textContent.trim();
      /* Carte cliquée avec un texte tapé dans « Préciser » : le texte
         complète la carte, il n'est pas perdu. Sans texte, la carte
         remplace une précision donnée plus tôt. */
      if (state.currentQuestion) {
        /* Une carte remplace une surface ou une hauteur exacte donnée plus tôt :
           sinon le slider rouvrirait sur l'ancienne valeur, et une précision
           validée ensuite reprendrait sa catégorie à la place de la carte. */
        if (SLIDERS[state.currentQuestion]) delete state.mesures[state.currentQuestion];
        var texte = lirePrecisionOuverte();
        if (texte) state.precisions[state.currentQuestion] = { texte: texte, slug: slug };
        else delete state.precisions[state.currentQuestion];
      }
      answerCurrentQuestion(slug, label);
    });

    els.modal.addEventListener('change', function (e) {
      var t = e.target;
      if (t && t.hasAttribute && t.hasAttribute('data-lead-photo-input')) ajouterPhotos(t.files);
    });

    // Slider : affichage en direct de la valeur et de la catégorie.
    els.modal.addEventListener('input', function (e) {
      var r = e.target;
      if (!r || !r.classList || !r.classList.contains('q-slider__range')) return;
      r.__touche = true;
      majAffichageSlider(r);
    });
    els.modal.addEventListener('input', function (e) {
      var t = e.target;
      if (t && t.tagName === 'TEXTAREA' && t.closest('[data-precision]')) t.classList.remove('is-invalid');
    });

    // Round 4 — Click sur une chip de récap S3 → édite ce step.
    // Bascule sur S1 avec la question correspondante, en mode édition
    // pour qu'à la fin du flow (qui peut être immédiate si aucune réponse
    // n'est invalidée par le changement), on retourne directement au récap.
    els.modal.addEventListener('click', function (e) {
      var editChip = e.target.closest('[data-step-edit]');
      if (!editChip) return;
      var stepId = editChip.getAttribute('data-step-edit');
      if (!stepId) return;
      /* La destination se déduit de l'écran courant. C'est la seule
         information qui manquait pour rendre les pastilles du récap produit
         cliquables sans éjecter le visiteur de sa fiche. */
      state.retourApresEdition = (state.screen === 's-product-recap') ? 'product' : 's3';
      // Reset questionHistory pour que le retour de S1 ne ramène pas à
      // d'anciennes questions du parcours initial — depuis S3 on est
      // "hors-flow", on permet juste l'édition ponctuelle.
      state.questionHistory = [];
      showQuestion(stepId);
      showScreen('s1');
    });

    // F2a-quater : submit du champ texte S0 hybride → bascule vers S2.chat
    var s0Form = els.modal.querySelector('[data-s0-form]');
    if (s0Form) {
      s0Form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!els.s0Input) return;
        var val = els.s0Input.value;
        els.s0Input.value = '';
        submitFromS0Text(val);
      });
    }

    // S2.chat : submit message dans le footer chat
    var chatForm = els.modal.querySelector('[data-chat-form]');
    if (chatForm) {
      chatForm.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!els.chatInput) return;
        var val = els.chatInput.value;
        els.chatInput.value = '';
        submitChat(val);
      });
    }

    // Landing réseaux : formulaire email + un mot
    if (els.leadForm) {
      els.leadForm.addEventListener('submit', function (e) {
        e.preventDefault();
        submitLeadForm(els.leadForm);
      });
    }

    // Round 3 — Lot C2 v2 : submit du form contact intégré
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
    // S0 hybride (F2a-quater)
    els.s0BadgeText   = els.modal.querySelector('[data-s0-badge-text]');
    els.s0Question    = els.modal.querySelector('[data-s0-question]');
    els.s0Choices     = els.modal.querySelector('[data-s0-choices]');
    els.s0Input       = els.modal.querySelector('[data-s0-input]');
    els.s0ResetWrap   = els.modal.querySelector('[data-s0-reset-wrap]');
    els.s0Reassure    = els.modal.querySelector('[data-s0-reassure]');
    // S1 (questions guidées)
    els.questionTitle = els.modal.querySelector('[data-question-title]');
    els.choices       = els.modal.querySelector('[data-choices]');
    els.progressFill  = els.modal.querySelector('[data-progress-fill]');
    // S2 chat
    els.chatMessages  = els.modal.querySelector('[data-chat-messages]');
    els.chatCta       = els.modal.querySelector('[data-chat-cta]');
    els.chatInput     = els.modal.querySelector('[data-chat-input]');
    els.chatSend      = els.modal.querySelector('[data-chat-form] button[type="submit"]');
    els.chatInputDefaultPlaceholder = els.chatInput ? els.chatInput.getAttribute('placeholder') : '';
    // S3 carrefour
    els.recapChips    = els.modal.querySelector('[data-recap-chips]');
    // s-product-recap (F2b Phase 2 — récap statique sans IA)
    els.productRecapProject      = els.modal.querySelector('[data-product-recap-project]');
    els.productRecapRecoLabel    = els.modal.querySelector('[data-product-recap-reco-label]');
    els.productRecapCard         = els.modal.querySelector('[data-product-recap-card]');
    els.productRecapEssence      = els.modal.querySelector('[data-product-recap-essence]');
    els.productRecapEssenceValue = els.modal.querySelector('[data-product-recap-essence-value]');
    els.productRecapTaille       = els.modal.querySelector('[data-product-recap-taille]');
    els.productRecapTailleValue  = els.modal.querySelector('[data-product-recap-taille-value]');
    els.productRecapConseil      = els.modal.querySelector('[data-product-recap-conseil]');
    els.productRecapConseilTaille = els.modal.querySelector('[data-product-recap-conseil-taille]');
    // Round 3 — Lot C2 v2 : écran s-contact avec form intégré
    els.contactMessage      = els.modal.querySelector('[data-contact-message]');
    els.contactRecap        = els.modal.querySelector('[data-contact-recap]');
    els.contactForm         = els.modal.querySelector('[data-contact-form]');
    els.contactMessageField = els.modal.querySelector('[data-contact-message-field]');
    // Landing réseaux
    els.leadForm            = els.modal.querySelector('[data-lead-form]');

    // Marqueur pour les cards Phase 2 (évite leur fallback console.info)
    window.__sapiModalReady = true;

    bindEvents();

    /* Landing réseaux : la modale EST la page, elle s'ouvre seule. */
    if (PAGE_CONSEIL) {
      pushLandingEvent('arrivee');
      setTimeout(function () { openModal('s0'); }, 50);
    }

    // Round 4 — Si un param URL ?freetext=… est présent (depuis le room
    // picker homepage), auto-ouvre la modale en S0 puis bascule en chat S2
    // avec le texte saisi. Nettoie ensuite l'URL pour éviter retrigger
    // au refresh.
    try {
      var params = new URLSearchParams(window.location.search);
      /* « Compléter mon projet » depuis l'accueil (24/11) : on arrive sur la
         sélection, modale ouverte là où le visiteur s'était arrêté. */
      if (params.get('completer') === '1' && !LANDING) {
        params.delete('completer');
        var resteCompleter = params.toString();
        window.history.replaceState({}, '', window.location.pathname + (resteCompleter ? '?' + resteCompleter : '') + (window.location.hash || ''));
        setTimeout(function () { openModal('s0'); }, 300);
      }
      var initialFreetext = params.get('freetext');
      if (initialFreetext && initialFreetext.length) {
        // Nettoyer l'URL
        params.delete('freetext');
        var newSearch = params.toString();
        var newUrl = window.location.pathname + (newSearch ? '?' + newSearch : '') + (window.location.hash || '');
        window.history.replaceState({}, '', newUrl);
        // Ouvrir la modale en S0 puis basculer en chat S2 avec le texte
        setTimeout(function () {
          openModal('s0');
          submitFromS0Text(initialFreetext);
        }, 100);
      }
    } catch (e) { /* URLSearchParams indisponible — silencieux */ }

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
