<?php
/**
 * Conseil de Robin — page cachée pour les réseaux sociaux (nov. 2026)
 * ─────────────────────────────────────────────────────────────────────────
 * Une publication Insta / Facebook / Pinterest renvoie vers une page cachée
 * (template `page-conseil-robin.php`). La modale du Conseiller s'y ouvre en
 * plein écran, pose ses questions, puis, AU LIEU de montrer la sélection,
 * demande prénom + email (+ un mot facultatif). Robin envoie ensuite son
 * conseil par email.
 *
 * Ce fichier porte la partie serveur :
 *   - `sapi_is_landing_conseil()` : la page courante est-elle cette landing ?
 *   - noindex de la page ;
 *   - la table `wp_sapi_conseil_demandes` (une ligne par demande) ;
 *   - l'endpoint AJAX `sapi_conseil_lead` (enregistre, inscrit à Brevo #6,
 *     prévient Robin) ;
 *   - les textes et les écrans propres à la landing (questions, email, merci).
 *
 * Étape 1 du chantier. L'envoi de l'email au visiteur (brouillon préparé,
 * validation en un clic, départ auto à 24 h sans commentaire) est l'étape 2 :
 * les colonnes `mode`, `envoi_prevu` et `envoye_le` sont posées dès
 * maintenant pour elle, mais RIEN n'envoie encore de mail au visiteur.
 *
 * ⚠️ DÉCISIONS DE ROBIN (23/11/2026)
 *   - Email obligatoire avant le conseil, avec un bouton de sortie vers
 *     /mes-creations/. Pas de miniatures floutées en appât.
 *   - « Robin prendra le temps de regarder ton cas » doit être VRAI : sans
 *     commentaire ni photo, le mail préparé part seul au bout de 24 h si Robin
 *     ne l'a pas validé avant ; avec un commentaire (ou une photo, étape 3),
 *     Robin répond lui-même, rien ne part tout seul.
 *   - -10 % BIENVENUE10 conservé, dans le mail de Robin.
 *
 * ⚠️ CETTE TABLE STOCKE DES EMAILS, à l'inverse de `wp_sapi_megafilter_sessions`
 * (décision du 27/08 : plus aucune adresse dans les sessions). Ici c'est
 * nécessaire, l'email doit partir PLUS TARD. La purge (`sapi_conseil_purger`)
 * vide prénom, email et commentaire 6 mois après la demande.
 */

if (!defined('ABSPATH')) exit;

define('SAPI_CONSEIL_TEMPLATE', 'page-conseil-robin.php');
if (!defined('SAPI_CONSEIL_DB_VERSION')) define('SAPI_CONSEIL_DB_VERSION', '5');

/** La page courante est-elle la landing « Conseil de Robin » ? */
function sapi_is_landing_conseil() {
  return is_page_template(SAPI_CONSEIL_TEMPLATE);
}

/* Page cachée : jamais indexée. Yoast passe par ce filtre (WP ≥ 5.7), mais
   cocher « Non » dans « Autoriser les moteurs de recherche… » sur la page
   reste la ceinture. */
add_filter('wp_robots', function ($robots) {
  if (sapi_is_landing_conseil()) {
    $robots['noindex']  = true;
    $robots['nofollow'] = true;
  }
  return $robots;
});

/* ─────────────────────────────────────────────────────────────────────────
   Questions de la landing (refonte du 17/12, maquette validée par Robin)
   ───────────────────────────────────────────────────────────────────────── */

/**
 * TOUS les textes des questions de la page, à modifier ici et nulle part
 * ailleurs. Trois questions seulement (pièce, taille, emplacement) : la
 * hauteur et le style ont été retirés pour perdre moins de monde avant l'email.
 *
 * Les CLÉS (`salon`, `petite`, `plafond`…) sont celles du questionnaire commun
 * (inc/guide-data.php) : ne pas les changer, le moteur de sélection les lit.
 * Les libellés, eux, ne valent que pour cette page ; le reste du site garde
 * « Salon / Salle à manger », « Entrée / Couloir », etc.
 */
function sapi_conseil_landing_textes() {
  return [
    // Questions posées, dans l'ordre. `taille_escalier` remplace `taille` pour un escalier.
    'questions' => ['piece', 'taille', 'taille_escalier', 'sortie'],
    'titres' => [
      'piece'           => "C'est pour quelle pièce ?",
      'taille'          => 'Quelle taille fait %s ?', // %s = « ton salon »
      'taille_escalier' => 'Quel type d\'escalier ?',
      'sortie'          => "Où vas-tu l'installer ?",
    ],
    // nom : la case · la : « Va pour … ! » · ta : « Quelle taille fait … ? » · f : féminin
    'pieces' => [
      'cuisine'        => ['nom' => 'Cuisine',        'la' => 'la cuisine',           'ta' => 'ta cuisine',           'f' => true],
      'bureau'         => ['nom' => 'Bureau',         'la' => 'le bureau',            'ta' => 'ton bureau',           'f' => false],
      'salon'          => ['nom' => 'Salon',          'la' => 'le salon',             'ta' => 'ton salon',            'f' => false],
      'chambre'        => ['nom' => 'Chambre',        'la' => 'la chambre',           'ta' => 'ta chambre',           'f' => true],
      'chambre-enfant' => ['nom' => 'Chambre enfant', 'la' => "la chambre d'enfant",  'ta' => "la chambre d'enfant",  'f' => true],
      'entree'         => ['nom' => 'Couloir',        'la' => 'le couloir',           'ta' => 'ton couloir',          'f' => false],
      'escalier'       => ['nom' => 'Escalier',       'la' => "l'escalier",           'ta' => 'ton escalier',         'f' => false],
    ],
    // nom : la case · nomF : la même au féminin · sous : la précision dessous
    'choix' => [
      'taille' => [
        'petite'      => ['nom' => 'Petit', 'nomF' => 'Petite',  'sous' => 'moins de 12 m²'],
        'moyenne'     => ['nom' => 'Moyen', 'nomF' => 'Moyenne', 'sous' => '12 à 25 m²'],
        'grande'      => ['nom' => 'Grand', 'nomF' => 'Grande',  'sous' => 'plus de 25 m²'],
        'ne-sais-pas' => ['nom' => 'Je ne sais pas'],
      ],
      'taille_escalier' => [
        'standard' => ['nom' => 'Standard'],
        'ouvert'   => ['nom' => 'Grand et ouvert'],
      ],
      'sortie' => [
        'plafond'       => ['nom' => 'Au plafond', 'sous' => 'suspension'],
        'mur'           => ['nom' => 'Au mur',     'sous' => 'applique'],
        'pas-de-sortie' => ['nom' => 'Sur prise',  'sous' => 'lampe, lampadaire'],
        'ne-sais-pas'   => ['nom' => 'Je ne sais pas'],
      ],
    ],
    // Icônes de cette page (les pièces gardent celles du questionnaire).
    'icones' => [
      'petite'        => '<rect x="8.5" y="8.5" width="7" height="7" rx="1"/>',
      'moyenne'       => '<rect x="5.5" y="5.5" width="13" height="13" rx="1"/>',
      'grande'        => '<rect x="2" y="2" width="20" height="20" rx="1.5"/>',
      'standard'      => '<path d="M4 21h4v-4h4v-4h4v-4h4V5"/>',
      'ouvert'        => '<path d="M2 21h3v-4h3v-4h3V9h3V5h3V2h5"/><path d="M22 21V8"/>',
      'plafond'       => '<path d="M4 3h16"/><path d="M12 3v7"/><path d="M6 17a6 6 0 0 1 12 0z"/><path d="M10.5 20h3"/>',
      'mur'           => '<path d="M5 3v18"/><path d="M5 14h6v-3"/><path d="M7.5 11l2-6h4l2 6z"/>',
      'pas-de-sortie' => '<path d="M9 3h6l3 7H6z"/><path d="M12 10v10"/><path d="M8 21h8"/>',
      'ne-sais-pas'   => '<path d="M8.5 8.5a3.6 3.6 0 0 1 7 1.2c0 2.4-3.5 3.3-3.5 5.3"/><path d="M12 19h.01"/>',
      'preciser'      => '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
    ],
  ];
}

/**
 * Libellés d'une demande tels que le visiteur les a lus (« Couloir », « Moyen
 * (12 à 25 m²) ») : c'est ce que lisent Robin, l'IA et le mail de conseil.
 */
function sapi_conseil_landing_labels(array $answers, array $labels) {
  $t = sapi_conseil_landing_textes();
  $piece = $answers['piece'] ?? '';
  if (isset($t['pieces'][$piece])) $labels['piece'] = $t['pieces'][$piece]['nom'];
  foreach ($t['choix'] as $q => $choix) {
    $c = isset($answers[$q]) ? ($choix[$answers[$q]] ?? null) : null;
    if (!$c) continue;
    /* Une réponse écrite par le visiteur prend le slug `ne-sais-pas` avec son
       propre libellé : on ne l'écrase pas. */
    if ($answers[$q] === 'ne-sais-pas' && !empty($labels[$q])) continue;
    $labels[$q] = $c['nom'] . (!empty($c['sous']) ? ' (' . $c['sous'] . ')' : '');
  }
  return $labels;
}

/**
 * « ton couloir » pour le mail de conseil. Le site dit « ton entrée » et « ta
 * cage d'escalier » pour ces deux pièces ; le visiteur de la landing a cliqué
 * « Couloir » et « Escalier », on lui répond avec ses mots.
 */
function sapi_conseil_ta_piece($piece, array $labels) {
  $textes = sapi_conseil_landing_textes()['pieces'][$piece] ?? null;
  if ($textes && in_array($piece, ['entree', 'escalier'], true) && ($labels['piece'] ?? '') === $textes['nom']) {
    return $textes['ta'];
  }
  return function_exists('sapi_piece_possessive') ? sapi_piece_possessive($piece) : 'ta pièce';
}

/* ─────────────────────────────────────────────────────────────────────────
   Table des demandes
   ───────────────────────────────────────────────────────────────────────── */
function sapi_conseil_table() {
  global $wpdb;
  return $wpdb->prefix . 'sapi_conseil_demandes';
}

function sapi_conseil_create_table() {
  global $wpdb;
  $table   = sapi_conseil_table();
  $charset = $wpdb->get_charset_collate();
  /* ⚠️ Aucun commentaire DANS la chaîne : dbDelta lirait chaque ligne comme
     une colonne (même piège que la table des sessions).
     `mode` : 'auto' (part seul à 24 h) ou 'manuel' (Robin répond).
     `statut` : 'a_traiter' → 'envoi' (verrou pendant l'envoi) → 'envoye',
     ou 'repondu' (Robin a répondu depuis sa boîte), ou 'annule'.
     `corps` : texte brut éditable par Robin ; la ligne [photo] devient la
     photo du luminaire `produit_id` à l'envoi. */
  $sql = "CREATE TABLE $table (
    id BIGINT(20) UNSIGNED NOT NULL AUTO_INCREMENT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    session_id VARCHAR(36) NOT NULL DEFAULT '',
    prenom VARCHAR(60) NOT NULL DEFAULT '',
    email VARCHAR(190) NOT NULL DEFAULT '',
    commentaire TEXT NULL,
    piece VARCHAR(40) NOT NULL DEFAULT '',
    answers LONGTEXT NULL,
    labels LONGTEXT NULL,
    nb_photos TINYINT UNSIGNED NOT NULL DEFAULT 0,
    mode VARCHAR(10) NOT NULL DEFAULT 'auto',
    statut VARCHAR(20) NOT NULL DEFAULT 'a_traiter',
    envoi_prevu DATETIME NULL DEFAULT NULL,
    envoye_le DATETIME NULL DEFAULT NULL,
    source_url VARCHAR(500) NOT NULL DEFAULT '',
    produit_id BIGINT(20) UNSIGNED NOT NULL DEFAULT 0,
    sujet VARCHAR(200) NOT NULL DEFAULT '',
    corps LONGTEXT NULL,
    brouillon_le DATETIME NULL DEFAULT NULL,
    relance_le DATETIME NULL DEFAULT NULL,
    verrou_le DATETIME NULL DEFAULT NULL,
    alternatives VARCHAR(60) NOT NULL DEFAULT '',
    photos TEXT NULL,
    PRIMARY KEY  (id),
    KEY statut (statut),
    KEY envoi_prevu (envoi_prevu),
    KEY session_id (session_id)
  ) $charset;";
  require_once ABSPATH . 'wp-admin/includes/upgrade.php';
  dbDelta($sql);
}

/* Sur `init` (pas `admin_init`) : la première demande peut arriver avant que
   Robin ne passe dans l'admin. Le contrôle ne coûte qu'un get_option. */
add_action('init', function () {
  $avant = get_option('sapi_conseil_db_version');
  if ($avant === SAPI_CONSEIL_DB_VERSION) return;
  sapi_conseil_create_table();
  global $wpdb;
  $table = sapi_conseil_table();
  /* L'option n'est posée que si la DERNIÈRE colonne existe vraiment : une
     table présente mais un ALTER raté laisserait l'étape 2 morte en silence
     (updates et SELECT sur des colonnes absentes renvoient faux sans bruit). */
  if ($wpdb->get_var($wpdb->prepare('SHOW TABLES LIKE %s', $table)) !== $table) return;
  if (!$wpdb->get_var("SHOW COLUMNS FROM $table LIKE 'photos'")) return;
  /* ⚠️ Les demandes nées AVANT l'étape 2 (recette de l'étape 1) n'ont pas de
     brouillon et leurs 24 h sont échues : sans ça, le premier cron les
     préparerait et les enverrait d'un coup, sans relecture. On les annule. */
  if ($avant === '1') {
    $wpdb->query("UPDATE $table SET statut = 'annule' WHERE statut = 'a_traiter'");
  }
  update_option('sapi_conseil_db_version', SAPI_CONSEIL_DB_VERSION, true);
});

/* ─────────────────────────────────────────────────────────────────────────
   Photos (étape 3, 24/11)
   Règles validées par Robin : 3 au plus, visibles par lui seul, effacées
   au bout de 6 mois, et une photo fait répondre Robin lui-même.
   ⚠️ Dossier FERMÉ au web (.htaccess) et noms tirés au hasard : l'adresse
   d'un fichier ne se devine pas et ne s'ouvre pas. Robin les voit par
   l'admin, qui les sert après contrôle des droits (sapi_conseil_photo).
   ⚠️ Les métadonnées (dont la position GPS d'un téléphone) sont retirées
   dans le navigateur, qui redessine la photo avant l'envoi. Le serveur la
   RÉENCODE ensuite, ce qui neutralise un fichier déguisé en image, et
   retire lui aussi les métadonnées quand l'éditeur d'image le permet.
   ───────────────────────────────────────────────────────────────────────── */
define('SAPI_CONSEIL_PHOTOS_MAX', 3);

function sapi_conseil_dossier_photos() {
  $up  = wp_upload_dir(null, false);
  $dir = trailingslashit($up['basedir']) . 'sapi-conseil-photos';
  if (!is_dir($dir)) wp_mkdir_p($dir);
  if (!file_exists($dir . '/.htaccess')) {
    @file_put_contents($dir . '/.htaccess', "<IfModule mod_authz_core.c>\nRequire all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\nDeny from all\n</IfModule>\n");
  }
  if (!file_exists($dir . '/index.php')) @file_put_contents($dir . '/index.php', "<?php\n// Silence.\n");
  return $dir;
}

/** Nom de fichier sûr (rien d'autre que ce que sapi_conseil_recevoir_photos produit). */
function sapi_conseil_nom_photo_valide($nom) {
  return is_string($nom) && preg_match('/^[a-zA-Z0-9]{24}\.jpg$/', $nom);
}

/**
 * Reçoit les photos envoyées avec la demande.
 * Renvoie ['noms' => [...fichiers enregistrés], 'recues' => n, 'refusees' => n].
 * Une photo refusée n'empêche pas la demande : Robin en est prévenu dans son mail.
 */
function sapi_conseil_recevoir_photos() {
  $res = ['noms' => [], 'recues' => 0, 'refusees' => 0];
  if (empty($_FILES['photos']) || !is_array($_FILES['photos']['tmp_name'] ?? null)) return $res;
  $f = $_FILES['photos'];
  $dir = sapi_conseil_dossier_photos();
  $n = count($f['tmp_name']);
  for ($i = 0; $i < $n; $i++) {
    if (($f['error'][$i] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) continue;
    $res['recues']++;
    if (count($res['noms']) >= SAPI_CONSEIL_PHOTOS_MAX) { $res['refusees']++; continue; }
    $tmp = $f['tmp_name'][$i];
    $ok = ($f['error'][$i] === UPLOAD_ERR_OK) && is_uploaded_file($tmp) && (int) $f['size'][$i] <= 8 * MB_IN_BYTES;
    $info = $ok ? @getimagesize($tmp) : false;
    if (!$info || !in_array($info[2], [IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_WEBP], true)) {
      $res['refusees']++;
      error_log('[sapi-conseil] Photo refusée (erreur ' . (int) ($f['error'][$i] ?? -1) . ', taille ' . (int) ($f['size'][$i] ?? 0) . ')');
      continue;
    }
    $editeur = wp_get_image_editor($tmp);
    if (is_wp_error($editeur)) {
      $res['refusees']++;
      error_log('[sapi-conseil] Photo illisible : ' . $editeur->get_error_message());
      continue;
    }
    if (method_exists($editeur, 'maybe_exif_rotate')) $editeur->maybe_exif_rotate();
    $editeur->resize(1600, 1600, false); // WP_Error si déjà plus petite : sans gravité
    $editeur->set_quality(82);
    add_filter('image_strip_meta', '__return_true');
    $nom = wp_generate_password(24, false, false) . '.jpg';
    $sauve = $editeur->save($dir . '/' . $nom, 'image/jpeg');
    if (is_wp_error($sauve)) {
      $res['refusees']++;
      error_log('[sapi-conseil] Photo non enregistrée : ' . $sauve->get_error_message());
      continue;
    }
    $res['noms'][] = $nom;
  }
  return $res;
}

function sapi_conseil_effacer_photos($json) {
  $noms = json_decode((string) $json, true);
  if (!is_array($noms)) return;
  $dir = sapi_conseil_dossier_photos();
  foreach ($noms as $nom) {
    if (sapi_conseil_nom_photo_valide($nom) && file_exists($dir . '/' . $nom)) @unlink($dir . '/' . $nom);
  }
}

/* Robin voit les photos depuis l'admin : servies ici, jamais par une adresse publique. */
add_action('admin_post_sapi_conseil_photo', function () {
  if (!current_user_can('manage_options')) wp_die('Accès refusé.', 403);
  $id = isset($_GET['demande']) ? (int) $_GET['demande'] : 0;
  $i  = isset($_GET['i']) ? (int) $_GET['i'] : -1;
  check_admin_referer('sapi_conseil_photo_' . $id);
  global $wpdb;
  $json = $wpdb->get_var($wpdb->prepare('SELECT photos FROM ' . sapi_conseil_table() . ' WHERE id = %d', $id));
  $noms = json_decode((string) $json, true);
  $nom  = (is_array($noms) && isset($noms[$i])) ? $noms[$i] : '';
  $chemin = sapi_conseil_dossier_photos() . '/' . $nom;
  if (!sapi_conseil_nom_photo_valide($nom) || !file_exists($chemin)) wp_die('Photo introuvable (effacée après 6 mois ?).', 404);
  nocache_headers();
  header('Content-Type: image/jpeg');
  header('Content-Length: ' . filesize($chemin));
  header('X-Content-Type-Options: nosniff');
  readfile($chemin);
  exit;
});

/** Vide prénom, email et commentaire des demandes de plus de 6 mois, et efface leurs photos. */
function sapi_conseil_purger() {
  global $wpdb;
  $table = sapi_conseil_table();
  if ($wpdb->get_var($wpdb->prepare('SHOW TABLES LIKE %s', $table)) !== $table) return;
  $vieilles = $wpdb->get_results(
    "SELECT id, photos FROM $table WHERE created_at < (NOW() - INTERVAL 6 MONTH) AND photos IS NOT NULL AND photos <> ''"
  );
  foreach ((array) $vieilles as $v) {
    sapi_conseil_effacer_photos($v->photos);
    $wpdb->update($table, ['photos' => ''], ['id' => (int) $v->id]);
  }
  /* Filet : un fichier sans ligne (PHP arrêté entre l'enregistrement et
     l'insertion) ne serait jamais retrouvé par la boucle ci-dessus. */
  foreach ((array) glob(sapi_conseil_dossier_photos() . '/*.jpg') as $fichier) {
    if (is_file($fichier) && filemtime($fichier) < time() - 183 * DAY_IN_SECONDS) @unlink($fichier);
  }
  $wpdb->query(
    "UPDATE $table SET prenom = '', email = '', commentaire = NULL, sujet = '', corps = NULL
      WHERE created_at < (NOW() - INTERVAL 6 MONTH) AND email <> ''"
  );
}
add_action('sapi_conseil_purge_event', 'sapi_conseil_purger');
add_action('init', function () {
  if (!wp_next_scheduled('sapi_conseil_purge_event')) {
    wp_schedule_event(time() + HOUR_IN_SECONDS, 'daily', 'sapi_conseil_purge_event');
  }
});

/* ─────────────────────────────────────────────────────────────────────────
   Endpoint : enregistrement d'une demande
   ───────────────────────────────────────────────────────────────────────── */
add_action('wp_ajax_sapi_conseil_lead', 'sapi_ajax_conseil_lead');
add_action('wp_ajax_nopriv_sapi_conseil_lead', 'sapi_ajax_conseil_lead');

function sapi_ajax_conseil_lead() {
  if (!isset($_POST['nonce']) || !wp_verify_nonce(sanitize_text_field(wp_unslash($_POST['nonce'])), 'sapi-megafilter')) {
    wp_send_json_error(['message' => 'nonce', 'fallback' => 'La page a expiré. Recharge-la et réessaie, tes réponses sont gardées.']);
  }

  if (!sapi_guide_check_rate_limit()) {
    wp_send_json_error([
      'message'  => 'rate_limit',
      'fallback' => 'Trop de demandes pour le moment. Réessaie dans une heure ou écris directement à robin@atelier-sapi.fr.',
    ]);
  }

  $prenom      = isset($_POST['prenom']) ? sanitize_text_field(wp_unslash($_POST['prenom'])) : '';
  $email       = isset($_POST['email']) ? sanitize_email(wp_unslash($_POST['email'])) : '';
  $commentaire = isset($_POST['commentaire']) ? sanitize_textarea_field(wp_unslash($_POST['commentaire'])) : '';
  /* Réponses écrites dans « Préciser ma réponse » (24/11), une par ligne.
     Elles sont rangées avec le mot et, comme lui, font répondre Robin. */
  $precisions = isset($_POST['precisions']) ? sanitize_textarea_field(wp_unslash($_POST['precisions'])) : '';
  $precisions = trim(mb_substr($precisions, 0, 1500));
  $prenom      = trim(mb_substr($prenom, 0, 60));

  /* ⚠️ Le prénom est recopié dans l'objet et la première ligne du mail que
     Robin envoie. Sans ce filtre, un bot pourrait y glisser un lien ou une
     arnaque et faire envoyer son message, par robin@, à l'adresse d'un tiers.
     Un prénom n'a ni chiffre, ni @, ni « www », ni « mot.domaine ». */
  /* Prénom FACULTATIF (24/11). S'il est donné, même filtre qu'avant. */
  if ($prenom !== '' && preg_match('~[0-9@/:]|www|\.\p{L}{2,}~iu', $prenom)) {
    wp_send_json_error(['message' => 'prenom', 'fallback' => 'Ce prénom ne semble pas valide.']);
  }
  if (!is_email($email)) {
    wp_send_json_error(['message' => 'email', 'fallback' => 'Cet email ne semble pas valide.']);
  }
  if (mb_strlen($commentaire) > 1500) {
    wp_send_json_error(['message' => 'long', 'fallback' => 'Ton message est un peu long (1500 caractères maximum).']);
  }

  /* Honeypot, time-trap, anti-junk : mêmes couches que les autres contacts,
     rejet SILENCIEUX (succès sans rien faire) pour ne rien apprendre au bot. */
  if (!empty($_POST['website'])) {
    wp_send_json_success(['prenom' => $prenom]);
  }
  if (!sapi_time_trap_valid($_POST['sapi_ts'] ?? 0, $_POST['sapi_tsig'] ?? '')) {
    wp_send_json_success(['prenom' => $prenom]);
  }
  /* ⚠️ Le test anti-junk porte sur l'EMAIL seulement. Avec le commentaire,
     un mot court (« top ! », « 3m ») faisait jeter la demande entière en
     silence : le visiteur voyait « Merci » et ne recevait jamais rien. */
  if (sapi_is_junk_contact($email, '', false)) {
    wp_send_json_success(['prenom' => $prenom]);
  }

  // Projet : confronté au questionnaire, comme partout ailleurs.
  $answers = [];
  $labels  = [];
  if (isset($_POST['project'])) {
    $project_raw = json_decode(wp_unslash($_POST['project']), true);
    if (is_array($project_raw)) {
      list($answers, $labels) = sapi_megafilter_sanitize_project(
        $project_raw['answers'] ?? [],
        $project_raw['labels'] ?? []
      );
      $labels = sapi_conseil_landing_labels($answers, $labels);
    }
  }
  $piece = $answers['piece'] ?? '';

  /* Après les contrôles anti-spam (une demande jetée n'enregistre rien). */
  $photos = sapi_conseil_recevoir_photos();

  $session_id = isset($_POST['session_id']) ? sanitize_text_field(wp_unslash($_POST['session_id'])) : '';
  $session_id = mb_substr($session_id, 0, 36);
  $source_url = isset($_POST['source_url']) ? esc_url_raw(wp_unslash($_POST['source_url'])) : '';

  /* Mode : un commentaire = Robin répond lui-même, rien ne part seul.
     (Étape 3 : une photo aura le même effet.) */
  $mot_et_precisions = trim(
    ($precisions !== '' ? "Ses précisions :\n" . $precisions : '')
    . ($precisions !== '' && $commentaire !== '' ? "\n\nSon mot :\n" : '')
    . $commentaire
  );
  /* Une photo, même refusée, fait répondre Robin : le visiteur s'attend à ce
     qu'on la regarde. */
  $mode        = ($mot_et_precisions !== '' || $photos['recues'] > 0) ? 'manuel' : 'auto';
  $envoi_prevu = ($mode === 'auto')
    ? gmdate('Y-m-d H:i:s', time() + DAY_IN_SECONDS + (int) (get_option('gmt_offset') * HOUR_IN_SECONDS))
    : null;

  global $wpdb;
  $inserted = $wpdb->insert(sapi_conseil_table(), [
    'created_at'  => current_time('mysql'),
    'session_id'  => $session_id,
    'prenom'      => $prenom,
    'email'       => $email,
    'commentaire' => $mot_et_precisions,
    'piece'       => $piece,
    'answers'     => wp_json_encode($answers),
    'labels'      => wp_json_encode($labels),
    /* Photos REÇUES, pas seulement enregistrées : le brouillon recalcule le
       mode sur ce nombre, et une photo refusée doit quand même faire
       répondre Robin (sinon le mail partait seul à 24 h). */
    'nb_photos'   => $photos['recues'],
    'photos'      => $photos['noms'] ? wp_json_encode($photos['noms']) : '',
    'mode'        => $mode,
    'statut'      => 'a_traiter',
    'envoi_prevu' => $envoi_prevu,
    'source_url'  => mb_substr($source_url, 0, 500),
  ]);
  $demande_id = $inserted ? (int) $wpdb->insert_id : 0;
  if (!$inserted && $photos['noms']) {
    /* Sans ligne en base, personne ne pourrait voir ni effacer ces fichiers. */
    sapi_conseil_effacer_photos(wp_json_encode($photos['noms']));
    $photos['refusees'] += count($photos['noms']);
    $photos['noms'] = [];
  }
  if (!$inserted) {
    /* On ne perd pas la demande pour autant : le mail à Robin part quand même
       et contient tout. Mais l'étape 2 ne pourra pas la traiter seule. */
    error_log('[sapi-conseil] Insert échoué (session ' . $session_id . ') : ' . $wpdb->last_error);
  }

  /* Brevo #6, SOURCE=reseaux. On n'envoie QUE `SOURCE` (tout autre attribut
     inconnu fait rejeter l'ajout entier en 400).
     ⚠️ `reseaux` NE DOIT PAS entrer dans la branche A de l'automatisation
     d'accueil : son E1 (code BIENVENUE10) arriverait AVANT le mail de Robin
     et trahirait l'automatique. Non bloquant si Brevo échoue. */
  $api_key = defined('BREVO_API_KEY') ? BREVO_API_KEY : '';
  if ($api_key) {
    $brevo = wp_remote_post('https://api.brevo.com/v3/contacts', [
      'headers' => [
        'api-key'      => $api_key,
        'Content-Type' => 'application/json',
        'Accept'       => 'application/json',
      ],
      'body'    => wp_json_encode([
        'email'         => $email,
        'listIds'       => [6],
        'attributes'    => ['SOURCE' => 'reseaux'],
        'updateEnabled' => true,
      ]),
      'timeout' => 15,
    ]);
    if (is_wp_error($brevo)) {
      error_log('[sapi-conseil] Brevo HTTP (demande ' . $demande_id . ') : ' . $brevo->get_error_message());
    } else {
      $code = wp_remote_retrieve_response_code($brevo);
      if ($code < 200 || $code >= 300) {
        error_log('[sapi-conseil] Brevo ' . $code . ' (demande ' . $demande_id . ') : ' . wp_remote_retrieve_body($brevo));
      }
    }
  }

  // Mail à Robin
  $piece_label = $labels['piece'] ?? '';
  $subject = ($mode === 'manuel' ? '[Conseil réseaux · à toi de répondre] ' : '[Conseil réseaux] ')
    . ($prenom !== '' ? $prenom : $email) . ($piece_label !== '' ? ' · ' . $piece_label : '');

  $body  = "Nouvelle demande depuis la page Conseil de Robin (réseaux sociaux).\n\n";
  $body .= "── Visiteur ──\n" . $prenom . ' <' . $email . ">\n\n";
  $body .= "── Projet ──\n" . (!empty($answers) ? sapi_megafilter_format_project_text($answers, $labels) : '(aucune réponse transmise)') . "\n\n";
  if ($precisions !== '') {
    $body .= "── Ses précisions ──\n" . $precisions . "\n\n";
  }
  $body .= "── Son mot ──\n" . ($commentaire !== '' ? $commentaire : '(aucun)') . "\n\n";
  if ($photos['recues'] > 0) {
    $body .= "── Photos ──\n" . count($photos['noms']) . " photo(s), à voir dans l'admin (lien ci-dessous)."
      . ($photos['refusees'] ? "\n⚠️ " . $photos['refusees'] . " photo(s) n'ont pas pu être enregistrées : demande-les-lui par mail." : '')
      . "\n\n";
  }
  if ($mode === 'manuel') {
    $body .= "── À faire ──\nIl ou elle a " . ($photos['recues'] > 0 ? 'envoyé des photos' : ($precisions !== '' ? 'écrit des précisions' : 'écrit un mot')) . ", réponds toi-même, sous 3 jours (promis à l'écran).\n\n";
  } else {
    $body .= "── À faire ──\nPas de mot, le conseil préparé partira seul dans 24 h. Tu peux le relire, le modifier ou l'envoyer avant.\n\n";
  }
  if ($demande_id) {
    $body .= "── Brouillon et envoi ──\n" . admin_url('admin.php?page=sapi-conseil-reseaux&demande=' . $demande_id) . "\n\n";
  }
  $body .= "── Source ──\n";
  $body .= 'Page : ' . ($source_url !== '' ? $source_url : '(non transmise)') . "\n";
  $body .= 'Demande n° : ' . ($demande_id ?: '(non enregistrée)') . "\n";
  $body .= 'Session : ' . ($session_id !== '' ? $session_id : '(non transmise)') . "\n";
  $body .= 'Date : ' . current_time('mysql') . "\n";

  $sent = wp_mail('robin@atelier-sapi.fr', $subject, $body, [
    'Content-Type: text/plain; charset=UTF-8',
    // Adresse seule : un prénom avec virgule casserait l'en-tête.
    'Reply-To: ' . $email,
    'X-Sapi-Origine: Page « Conseil de Robin » (réseaux sociaux)',
  ]);
  if (!$sent) {
    error_log('[sapi-conseil] wp_mail vers Robin échoué pour la demande ' . $demande_id);
  }

  /* Ni l'insert ni le mail : la demande est perdue, on le dit au visiteur
     plutôt que de lui promettre un mail qui ne viendra jamais. */
  if (!$inserted && !$sent) {
    wp_send_json_error([
      'message'  => 'save_failed',
      'fallback' => 'Petit souci de mon côté. Tu peux réessayer ou écrire directement à robin@atelier-sapi.fr.',
    ]);
  }

  /* Brouillon préparé hors de la requête du visiteur : l'appel IA prend
     plusieurs secondes et il n'a pas à les attendre. Le cron horaire et la
     page admin rattrapent si cet événement ne passe pas. */
  if ($demande_id) {
    wp_schedule_single_event(time(), 'sapi_conseil_preparer_event', [$demande_id]);
  }

  /* Accusé de réception immédiat, avec le code -10 %. Non bloquant. */
  if ($demande_id && function_exists('sapi_conseil_envoyer_accuse')) {
    sapi_conseil_envoyer_accuse($demande_id);
  }

  if (function_exists('sapi_megafilter_marquer_contact_envoye')) {
    sapi_megafilter_marquer_contact_envoye($session_id);
  }

  wp_send_json_success(['prenom' => $prenom]);
}

/* ─────────────────────────────────────────────────────────────────────────
   Écrans de la modale propres à la landing
   Appelé depuis sapi_render_conseiller_modal(), uniquement sur la landing.
   ───────────────────────────────────────────────────────────────────────── */
function sapi_conseil_landing_entete($id, $mot) {
  /* Photo de Robin, un mot manuscrit, une ligne dessous : le même haut
     d'écran du début à la fin. */
  ?>
            <div class="landing-tete">
              <span class="landing-tete__photo"><?php echo sapi_image('2026/03/Robin-face-avec-Alice-lhelice.jpg', 'medium', ['alt' => 'Robin, artisan de l\'Atelier Sâpi', 'class' => 'landing-tete__img']); // phpcs:ignore WordPress.Security.EscapeOutput ?></span>
              <span class="landing-tete__textes">
                <span class="landing-tete__mot" data-landing-mot="<?php echo esc_attr($id); ?>"><?php echo esc_html($mot); ?></span>
                <span class="landing-tete__sous" data-landing-sous="<?php echo esc_attr($id); ?>"></span>
                <?php if ($id === 'question') : ?>
                <span class="landing-tete__sous" data-landing-promesse><?php echo wp_kses(__('3 questions, et je t\'envoie ton <strong>projet personnalisé</strong> par mail.', 'theme-sapi-maison'), ['strong' => []]); ?></span>
                <?php endif; ?>
              </span>
            </div>
  <?php
}

function sapi_render_conseil_lead_screens() {
  $retour = '<button type="button" class="landing-retour" data-action="back" data-landing-retour>' . esc_html__('Retour', 'theme-sapi-maison') . '</button>';
  ?>
      <!-- ═══ Landing réseaux — les 3 questions (17/12) ═══════════════
           Un seul écran, rempli par showLandingQuestion() à chaque question.
           Pas d'écran d'accueil : on arrive directement sur la pièce. -->
      <section class="modal__screen" data-screen="s-question" hidden>
        <div class="modal__body">
          <div class="modal__body-content landing-ecran">
            <?php sapi_conseil_landing_entete('question', 'Salut, moi c\'est Robin'); ?>
            <h2 class="h2 landing-titre" data-landing-titre></h2>
            <div class="landing-cases" data-landing-cases></div>
            <div class="landing-precision" data-question-extras hidden>
              <div class="q-precision" data-precision hidden>
                <textarea rows="3" maxlength="200" placeholder="<?php esc_attr_e('Ex. : une mezzanine sous les toits', 'theme-sapi-maison'); ?>" aria-label="<?php esc_attr_e('Préciser ma réponse', 'theme-sapi-maison'); ?>"></textarea>
                <div class="q-precision__pied">
                  <span><?php esc_html_e('Je lirai ta précision moi-même.', 'theme-sapi-maison'); ?></span>
                  <button type="button" class="q-precision__valider" data-action="preciser-valider"><?php esc_html_e('Valider', 'theme-sapi-maison'); ?></button>
                </div>
              </div>
            </div>
            <?php echo $retour; // phpcs:ignore WordPress.Security.EscapeOutput ?>
          </div>
        </div>
      </section>

      <!-- ═══ Landing réseaux — email ═══════ -->
      <section class="modal__screen" data-screen="s-lead" hidden>
        <div class="modal__body">
          <div class="modal__body-content landing-ecran">
            <?php /* Écran le plus stratégique du parcours : UN seul champ, l'email.
                     Le mot et la photo sont des boutons discrets qui n'ouvrent
                     leur champ qu'au clic. Le prénom et « Non merci » ont été
                     retirés le 17/12 ; la croix suffit pour sortir. Le -10 %
                     part dans l'accusé de réception envoyé tout de suite. */ ?>
            <?php sapi_conseil_landing_entete('lead', 'C\'est noté !'); ?>
            <h2 class="h2 landing-titre"><?php echo esc_html(str_replace(' ?', "\u{00A0}?", __('Où je t\'envoie ton projet ?', 'theme-sapi-maison'))); ?></h2>

            <form class="lead-form" data-lead-form novalidate>
              <label class="lead-form__email">
                <span class="lead-form__label"><?php esc_html_e('Ton email', 'theme-sapi-maison'); ?></span>
                <input type="email" name="email" required autocomplete="email" inputmode="email"
                       placeholder="<?php esc_attr_e('prenom@exemple.fr', 'theme-sapi-maison'); ?>">
              </label>
              <input type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" style="position:absolute;left:-10000px;width:1px;height:1px;">
              <button type="submit" class="lead-form__submit" data-lead-submit><?php esc_html_e('Recevoir mon projet', 'theme-sapi-maison'); ?></button>
              <?php /* ⚠️ OBLIGATOIRE : le contact entre dans la newsletter (#6).
                       On peut raccourcir cette ligne, pas la retirer. */ ?>
              <p class="lead-form__legal"><?php esc_html_e('Tu recevras aussi les nouvelles de l\'atelier.', 'theme-sapi-maison'); ?><br><?php esc_html_e('Désinscription en un clic.', 'theme-sapi-maison'); ?></p>

              <div class="lead-form__mot" data-lead-mot hidden>
                <span class="lead-form__mot-head">
                  <label for="sapi-lead-mot"><?php esc_html_e('Ton mot pour Robin', 'theme-sapi-maison'); ?></label>
                  <button type="button" class="lead-form__retirer" data-action="lead-mot-retirer"><?php esc_html_e('Retirer', 'theme-sapi-maison'); ?></button>
                </span>
                <textarea id="sapi-lead-mot" name="commentaire" rows="3" maxlength="1500"></textarea>
              </div>
              <div class="lead-form__extras">
                <button type="button" class="lead-form__ajout" data-action="lead-mot-ouvrir">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
                  <?php esc_html_e('Ajouter un mot', 'theme-sapi-maison'); ?>
                </button>
                <button type="button" class="lead-form__ajout" data-action="lead-photo-ouvrir">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>
                  <?php esc_html_e('Une photo', 'theme-sapi-maison'); ?>
                </button>
                <input type="file" accept="image/*" multiple hidden data-lead-photo-input aria-label="<?php esc_attr_e('Photos de ta pièce', 'theme-sapi-maison'); ?>">
              </div>
              <div class="lead-photos" data-lead-photos hidden>
                <div class="lead-photos__liste" data-lead-photos-liste></div>
                <p class="lead-photos__note"><?php esc_html_e('Visibles par moi seul, effacées au bout de 6 mois.', 'theme-sapi-maison'); ?></p>
              </div>
            </form>
            <?php echo $retour; // phpcs:ignore WordPress.Security.EscapeOutput ?>
          </div>
        </div>
      </section>

      <!-- ═══ Landing réseaux — merci ═══════ -->
      <section class="modal__screen" data-screen="s-lead-merci" hidden>
        <div class="modal__body">
          <div class="modal__body-content landing-ecran">
            <?php sapi_conseil_landing_entete('merci', 'À très vite'); ?>
            <h2 class="h2 landing-titre"><?php esc_html_e('Merci', 'theme-sapi-maison'); ?></h2>
            <p class="landing-merci"><?php esc_html_e('Tu viens de recevoir un mail de confirmation. Je regarde ton projet et je t\'envoie mon conseil sous 3 jours.', 'theme-sapi-maison'); ?></p>
            <button type="button" class="lead-form__submit" data-action="lead-exit"><?php esc_html_e('Voir les créations', 'theme-sapi-maison'); ?></button>
          </div>
        </div>
      </section>
  <?php
}

/* Étape 2 : brouillon, page admin « Demandes réseaux », envoi et cron. */
require_once __DIR__ . '/sapi-conseil-reseaux-envoi.php';
require_once __DIR__ . '/sapi-conseil-reseaux-email.php';
