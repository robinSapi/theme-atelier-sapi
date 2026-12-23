<?php
/**
 * Page admin « Règles de filtrage » du Conseiller.
 *
 * Permet à Robin d'éditer les règles du moteur (cf. sapi_conseiller_default_rules /
 * sapi_conseiller_get_rules) sans toucher au code. Sauvegarde dans l'option
 * `sapi_conseiller_rules` ; le moteur la lit clé par clé par-dessus les défauts.
 * Refonte du 23/12/2026 : deux parcours (pièce seule, projet affiné), puis les
 * réglages communs. Pas d'aperçu, décision de Robin.
 *
 * Sous-menu de « Robin Conseiller » (slug parent : sapi-conseiller-sessions).
 * Sécurité : capability manage_woocommerce + nonce sur chaque écriture.
 *
 * @package theme-sapi-maison
 */

if (!defined('ABSPATH')) exit;

const SAPI_RULES_OPTION = 'sapi_conseiller_rules';
const SAPI_RULES_PAGE   = 'sapi-conseiller-regles';
const SAPI_RULES_CAP    = 'manage_woocommerce';

/* ─────────────────────────────────────────────────────────────────────────
   Vocabulaires (slugs valides + libellés). Servent à la fois au rendu
   (options) et à la sanitization (whitelists).
   ───────────────────────────────────────────────────────────────────────── */
function sapi_rules_vocab() {
  $pieces = [];
  if (function_exists('sapi_room_choices')) {
    foreach (sapi_room_choices() as $r) { $pieces[$r['slug']] = $r['label']; }
  }
  return [
    'pieces'   => $pieces, // salon, cuisine, chambre, chambre-enfant, bureau, entree, escalier
    'sorties'  => [
      'plafond'       => 'Au plafond',
      'mur'           => 'Au mur',
      'pas-de-sortie' => 'Sur prise',
    ],
    'types'    => [
      'suspensions'  => 'Suspension',
      'lampadaires'  => 'Lampadaire',
      'lampesaposer' => 'Lampe à poser',
      'appliques'    => 'Applique',
    ],
    'ampoules' => [
      'ampoule_entouree' => 'Entourée',
      'semi_degagee'     => 'Semi-dégagée',
      'ampoule_degagee'  => 'Dégagée',
      ''                 => 'Aucune',
    ],
    'essences' => [
      'peuplier' => 'Peuplier',
      'okoume'   => 'Okoumé',
      ''         => 'Aucune',
    ],
    'styles'   => [
      'moderne' => 'Moderne',
      'ancien'  => 'Ancien',
      'neutre'  => 'Pas de préférence',
    ],
    // Réponse à « Quelle taille fait ta pièce ? » → ce que lit le visiteur
    // (mêmes tranches que sapi_conseil_landing_textes() et sapi-help-pill.js).
    'surfaces' => [
      'petite'  => ['Petite', 'moins de 12 m²'],
      'moyenne' => ['Standard', '12 à 25 m²'],
      'grande'  => ['Grande', 'plus de 25 m²'],
    ],
    'cas_taille' => [
      'petite'      => 'Petite',
      'moyenne'     => 'Standard',
      'grande'      => 'Grande',
      'ne-sais-pas' => 'Je ne sais pas',
      'escalier'    => 'Couloir / Escalier',
    ],
    'rangs'    => [
      'petite'   => 'La plus petite',
      'deuxieme' => 'La 2e taille',
      'grande'   => 'La plus grande',
    ],
    'hauteurs' => [
      'standard'    => 'Moins de 2,50 m',
      'confortable' => '2,50 à 3 m',
      'haute'       => 'Plus de 3 m',
    ],
    'effets'   => [
      'exclure' => 'Exclure',
      'dernier' => 'En dernier',
    ],
    // Voir sapi_conseiller_regle_vise().
    'modeles'  => [
      'horizontales'   => 'Suspensions horizontales',
      'verticales'     => 'Suspensions verticales',
      'non_verticales' => 'Suspensions non verticales',
      'plus'           => 'Suspensions de plus de…',
      'moins'          => 'Suspensions de moins de…',
      'lampadaires'    => 'Tous les lampadaires',
      'lampesaposer'   => 'Toutes les lampes à poser',
      'appliques'      => 'Toutes les appliques',
    ],
  ];
}

/* ─────────────────────────────────────────────────────────────────────────
   Menu
   ───────────────────────────────────────────────────────────────────────── */
// Priorité 11 : APRÈS l'enregistrement du menu parent « Robin Conseiller »
// (sapi_megafilter_admin_menu, priorité 10). Sinon add_submenu_page s'exécute
// avant que le parent existe → page mal enregistrée (404 au clic).
add_action('admin_menu', function () {
  add_submenu_page(
    'sapi-conseiller-sessions',
    'Règles de filtrage',
    'Règles de filtrage',
    SAPI_RULES_CAP,
    SAPI_RULES_PAGE,
    'sapi_rules_admin_render'
  );
}, 11);

/* ─────────────────────────────────────────────────────────────────────────
   Écriture : enregistrement + réinitialisation (via admin-post.php)
   ───────────────────────────────────────────────────────────────────────── */
add_action('admin_post_sapi_save_conseiller_rules', 'sapi_rules_handle_save');
add_action('admin_post_sapi_reset_conseiller_rules', 'sapi_rules_handle_reset');

function sapi_rules_redirect_back($status) {
  $url = add_query_arg(
    ['page' => SAPI_RULES_PAGE, 'sapi_rules_msg' => $status],
    admin_url('admin.php')
  );
  wp_safe_redirect($url);
  exit;
}

function sapi_rules_handle_reset() {
  if (!current_user_can(SAPI_RULES_CAP)) wp_die('Accès refusé.');
  check_admin_referer('sapi_reset_conseiller_rules');
  delete_option(SAPI_RULES_OPTION);
  sapi_rules_redirect_back('reset');
}

function sapi_rules_handle_save() {
  if (!current_user_can(SAPI_RULES_CAP)) wp_die('Accès refusé.');
  check_admin_referer('sapi_save_conseiller_rules');

  $posted = (isset($_POST['rules']) && is_array($_POST['rules'])) ? wp_unslash($_POST['rules']) : [];
  list($clean, $errors) = sapi_rules_sanitize($posted);

  if ($errors) {
    set_transient('sapi_rules_errors_' . get_current_user_id(), $errors, 60);
    sapi_rules_redirect_back('error');
  }

  update_option(SAPI_RULES_OPTION, $clean);
  sapi_rules_redirect_back('saved');
}

/* ─────────────────────────────────────────────────────────────────────────
   Sanitization (whitelist-driven) + garde-fous de cohérence.
   On reconstruit une config COMPLÈTE : on n'écrit que des valeurs validées,
   jamais la structure brute de $_POST. Une valeur absente ou inconnue retombe
   sur le DÉFAUT, jamais sur du vide.
   Retour : [config_propre, erreurs[]].
   ───────────────────────────────────────────────────────────────────────── */
function sapi_rules_sanitize($posted) {
  $V = sapi_rules_vocab();
  $D = sapi_conseiller_default_rules();
  $c = [];
  $errors = [];

  /* `fin` est le DERNIER champ du formulaire. S'il manque, le serveur a coupé l'envoi :
     enregistrer effacerait les exclusions sans rien dire. */
  if (empty($posted['fin'])) return [$D, ['Le formulaire est arrivé incomplet, rien n\'a été enregistré. Recharge la page et recommence.']];

  $pick = function ($raw, array $vocab, $fallback) {
    return is_string($raw) && isset($vocab[$raw]) ? $raw : $fallback;
  };
  $nombre = function ($raw, $min, $max, $fallback) {
    $raw = is_string($raw) ? str_replace(',', '.', $raw) : '';
    return is_numeric($raw) ? min($max, max($min, (float) $raw)) : $fallback;
  };

  foreach (array_keys($V['pieces']) as $p) {
    // 4 places, type de remplacement
    foreach ([0, 1, 2, 3] as $i) {
      $c['places_par_piece'][$p][$i] = $pick($posted['places_par_piece'][$p][$i] ?? null, $V['types'], $D['places_par_piece'][$p][$i] ?? 'suspensions');
    }
    $c['remplacement_par_piece'][$p] = $pick($posted['remplacement_par_piece'][$p] ?? null, $V['types'], $D['remplacement_par_piece'][$p] ?? 'appliques');
    // 2 ampoules
    foreach ([0, 1] as $i) {
      $c['ampoules_par_piece'][$p][$i] = $pick($posted['ampoules_par_piece'][$p][$i] ?? null, $V['ampoules'], $D['ampoules_par_piece'][$p][$i] ?? '');
    }
  }

  // Emplacement → types. Cases à nom UNIQUE (clé = option) : des `[]` de même nom
  // étaient fusionnés par le serveur, on perdait toutes les valeurs sauf une.
  foreach ($V['sorties'] as $s => $lab) {
    $c['cats_by_sortie'][$s] = array_values(array_filter(array_keys($V['types']), function ($t) use ($posted, $s) {
      return !empty($posted['cats_by_sortie'][$s][$t]);
    }));
    if (!$c['cats_by_sortie'][$s]) $errors[] = sprintf('« %s » doit avoir au moins un type de luminaire.', $lab);
  }

  // Tailles
  $c['suspension_pct']  = $nombre($posted['suspension_pct'] ?? null, 5, 50, $D['suspension_pct']);
  $c['passage_largeur'] = $nombre($posted['passage_largeur'] ?? null, 0.5, 10, $D['passage_largeur']);
  foreach (array_keys($V['surfaces']) as $t) {
    $c['surfaces'][$t] = $nombre($posted['surfaces'][$t] ?? null, 1, 200, $D['surfaces'][$t]);
  }
  foreach (array_keys($V['cas_taille']) as $t) {
    $c['taille_autres'][$t] = $pick($posted['taille_autres'][$t] ?? null, $V['rangs'], $D['taille_autres'][$t]);
  }
  foreach (array_keys($V['styles']) as $st) {
    $c['style_essence'][$st] = $pick($posted['style_essence'][$st] ?? null, $V['essences'], $D['style_essence'][$st]);
  }

  $c['univers_by_piece'] = !empty($posted['enfant_seulement']) ? $D['univers_by_piece'] : [];

  // Exclusions : une ligne invalide est refusée, jamais devinée.
  $c['exclusions'] = [];
  foreach (array_slice((array) ($posted['exclusions'] ?? []), 0, 40) as $r) {
    $r = is_array($r) ? $r : [];
    $regle = [
      'piece'   => $pick($r['piece'] ?? null, $V['pieces'], ''),
      'taille'  => $pick($r['taille'] ?? null, $V['surfaces'], ''),
      'hauteur' => $pick($r['hauteur'] ?? null, $V['hauteurs'], ''),
      'effet'   => $pick($r['effet'] ?? null, $V['effets'], ''),
      'modeles' => $pick($r['modeles'] ?? null, $V['modeles'], ''),
      'cm'      => (int) $nombre($r['cm'] ?? null, 0, 300, 0),
    ];
    // Une condition inconnue deviendrait « peu importe » : la règle s'élargirait toute seule.
    $perdue = array_filter(['piece', 'taille', 'hauteur'], function ($k) use ($r, $regle) { return !empty($r[$k]) && $regle[$k] === ''; });
    if ($perdue || $regle['effet'] === '' || $regle['modeles'] === '') {
      $errors[] = 'Une ligne des exclusions est incomplète.';
      continue;
    }
    if (!in_array($regle['modeles'], ['plus', 'moins'], true)) $regle['cm'] = 0;
    elseif ($regle['cm'] < 1) $errors[] = 'Une exclusion « ' . $V['modeles'][$regle['modeles']] . ' » n\'a pas de dimension.';
    $c['exclusions'][] = $regle;
  }

  return [$c, $errors];
}

/* ─────────────────────────────────────────────────────────────────────────
   Rendu de la page
   ───────────────────────────────────────────────────────────────────────── */
function sapi_rules_admin_render() {
  if (!current_user_can(SAPI_RULES_CAP)) wp_die('Accès refusé.');
  $V = sapi_rules_vocab();
  $R = sapi_conseiller_get_rules(); // effectif (défauts + option)
  $is_custom = (get_option(SAPI_RULES_OPTION, null) !== null);
  $msg = isset($_GET['sapi_rules_msg']) ? sanitize_key($_GET['sapi_rules_msg']) : '';
  $n = function ($x) { return rtrim(rtrim(number_format((float) $x, 2, '.', ''), '0'), '.'); };
  ?>
  <div class="wrap sapi-rules">
    <h1>Règles de filtrage du Conseiller</h1>
    <p>Le visiteur suit un des deux parcours ci-dessous. Chacun a ses réglages, puis quelques règles sont communes.
      <?php echo $is_custom ? '<strong>Réglages personnalisés actifs.</strong>' : '<strong>Réglages par défaut.</strong>'; ?></p>

    <?php if ($msg === 'saved') : ?>
      <div class="notice notice-success is-dismissible"><p>Règles enregistrées. Pense à vider le cache du site pour que les fiches produit suivent.</p></div>
    <?php elseif ($msg === 'reset') : ?>
      <div class="notice notice-success is-dismissible"><p>Règles revenues aux valeurs de départ. Pense à vider le cache du site pour que les fiches produit suivent.</p></div>
    <?php elseif ($msg === 'error') :
      $errs = get_transient('sapi_rules_errors_' . get_current_user_id());
      delete_transient('sapi_rules_errors_' . get_current_user_id());
      ?>
      <div class="notice notice-error"><p><strong>Rien n'a été enregistré :</strong></p>
        <ul style="list-style:disc;margin-left:20px">
          <?php foreach ((array) $errs as $e) : ?><li><?php echo esc_html($e); ?></li><?php endforeach; ?>
        </ul>
      </div>
    <?php endif; ?>

    <style>
      .sapi-rules form>*{max-width:1200px}
      .sapi-rules p{max-width:76ch;color:#50575e}
      .sapi-rules h2{font-size:21px;margin:34px 0 4px}
      .sapi-rules h2+p{margin-top:0}
      .sapi-rules section{background:#fff;border:1px solid #c3c4c7;border-radius:4px;padding:18px 22px;margin:14px 0}
      .sapi-rules h3{font-size:16px;margin:0 0 4px}
      .sapi-rules h3+p{margin-top:0}
      .sapi-rules h4{font-size:14px;margin:18px 0 8px}
      .sapi-rules .large{overflow-x:auto}
      .sapi-rules table{border-collapse:collapse;width:100%}
      .sapi-rules th{text-align:left;font-size:13px;color:#50575e;padding:8px 7px;border-bottom:1px solid #c3c4c7}
      .sapi-rules td{padding:6px 7px;border-bottom:1px solid #f0f0f1;font-size:14px}
      .sapi-rules td:first-child{font-weight:600}
      .sapi-rules td select{width:100%;max-width:none}
      .sapi-rules select,.sapi-rules input[type=number]{min-height:36px}
      .sapi-rules input[type=number]{width:80px}
      .sapi-rules .cases{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px 20px}
      .sapi-rules .cases label{display:flex;flex-direction:column;gap:4px}
      .sapi-rules .cases select{max-width:none}
      .sapi-rules .paires{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,400px));gap:10px 60px}
      .sapi-rules .paires label{display:grid;grid-template-columns:1fr 160px;gap:12px;align-items:center;text-align:right;margin-bottom:8px}
      .sapi-rules .paires h4{text-align:right}
      .sapi-rules .cm{display:flex;gap:8px;align-items:center}
      .sapi-rules .cm select{flex:1 1 190px;width:auto}
      .sapi-rules .barre{position:sticky;bottom:0;background:#f0f0f1;border-top:1px solid #c3c4c7;padding:14px 0;max-width:none;z-index:2}
      .sapi-rules [hidden]{display:none!important}
    </style>

    <form method="post" id="sapi-rules-form" action="<?php echo esc_url(admin_url('admin-post.php')); ?>">
      <input type="hidden" name="action" value="sapi_save_conseiller_rules">
      <?php wp_nonce_field('sapi_save_conseiller_rules'); ?>

      <h2>Parcours 1 : le visiteur ne choisit que sa pièce</h2>
      <p>Le site affiche 4 modèles et invite à affiner.</p>

      <section>
        <h3>Ce qui s'affiche, dans l'ordre</h3>
        <p>Le type de luminaire montré à chacune des 4 places. Chaque place reçoit le meilleur modèle de ce type, jamais deux fois le même.</p>
        <div class="large"><table style="min-width:820px">
          <thead><tr><th style="width:170px">Pièce</th><th>1re place</th><th>2e place</th><th>3e place</th><th>4e place</th></tr></thead>
          <tbody>
          <?php foreach ($V['pieces'] as $p => $lab) : ?>
            <tr><td><?php echo esc_html($lab); ?></td>
            <?php foreach ([0, 1, 2, 3] as $i) : ?>
              <td><?php sapi_rules_select("places_par_piece][$p][$i", $V['types'], $R['places_par_piece'][$p][$i] ?? '', $lab . ', place ' . ($i + 1)); ?></td>
            <?php endforeach; ?></tr>
          <?php endforeach; ?>
          </tbody>
        </table></div>
        <h4>S'il manque un modèle, on prend à la place</h4>
        <div class="cases">
          <?php foreach ($V['pieces'] as $p => $lab) : ?>
            <label><span><?php echo esc_html($lab); ?></span><?php sapi_rules_select("remplacement_par_piece][$p", $V['types'], $R['remplacement_par_piece'][$p] ?? ''); ?></label>
          <?php endforeach; ?>
        </div>
      </section>

      <h2>Parcours 2 : le visiteur affine son projet</h2>
      <p>La réponse automatique propose un modèle conseillé et deux alternatives.</p>

      <section>
        <h3>Types de luminaires par emplacement</h3>
        <p>L'emplacement décide seul, dans toutes les pièces. S'il y a plusieurs types, ils alternent. Si le visiteur répond « Je ne sais pas », on reprend le tableau du parcours 1.</p>
        <div class="large"><table style="min-width:600px">
          <thead><tr><th>Emplacement</th><?php foreach ($V['types'] as $lab) echo '<th>' . esc_html($lab) . '</th>'; ?></tr></thead>
          <tbody>
          <?php foreach ($V['sorties'] as $s => $lab) : ?>
            <tr data-emplacement><td><?php echo esc_html($lab); ?></td>
            <?php foreach ($V['types'] as $t => $tlab) : ?>
              <td><input type="checkbox" value="1" name="<?php echo esc_attr("rules[cats_by_sortie][$s][$t]"); ?>" aria-label="<?php echo esc_attr($lab . ', ' . $tlab); ?>"<?php checked(in_array($t, (array) ($R['cats_by_sortie'][$s] ?? []), true)); ?>></td>
            <?php endforeach; ?></tr>
          <?php endforeach; ?>
          </tbody>
        </table></div>
      </section>

      <section>
        <h3>Taille conseillée pour les suspensions</h3>
        <p>La taille idéale est un pourcentage de la largeur de la pièce. La largeur se déduit de la surface annoncée au visiteur, comme si la pièce était carrée. « Je ne sais pas » compte comme une pièce standard.</p>
        <p><label>Taille idéale = <input type="number" required min="5" max="50" step="any" name="rules[suspension_pct]" data-pct value="<?php echo esc_attr($n($R['suspension_pct'])); ?>"> % de la largeur de la pièce</label></p>
        <div class="large"><table style="min-width:680px">
          <thead><tr><th>Réponse</th><th>Affiché au visiteur</th><th>Surface retenue</th><th>Largeur</th><th>Taille idéale</th></tr></thead>
          <tbody>
          <?php foreach ($V['surfaces'] as $t => $lab) : ?>
            <tr data-largeur="surface"><td><?php echo esc_html($lab[0]); ?></td><td><?php echo esc_html($lab[1]); ?></td>
              <td><label><input type="number" required min="1" max="200" step="any" name="rules[surfaces][<?php echo esc_attr($t); ?>]" aria-label="<?php echo esc_attr($lab[0] . ', surface en m²'); ?>" value="<?php echo esc_attr($n($R['surfaces'][$t])); ?>"> m²</label></td><td data-m></td><td data-cm></td></tr>
          <?php endforeach; ?>
            <tr data-largeur="metres"><td>Couloir / Escalier</td><td>non demandé</td>
              <td><label><input type="number" required min="0.5" max="10" step="any" name="rules[passage_largeur]" aria-label="Couloir / Escalier, largeur en mètres" value="<?php echo esc_attr($n($R['passage_largeur'])); ?>"> m de large</label></td><td data-m></td><td data-cm></td></tr>
          </tbody>
        </table></div>
        <?php $susp = sapi_rules_tailles_suspensions(); if ($susp) : ?>
        <h4>La vraie taille la plus proche, pour chacune de tes suspensions</h4>
        <div class="large"><table style="min-width:680px" data-exemples>
          <thead><tr><th>Modèle</th><th>Tailles existantes</th><th>Petite</th><th>Standard</th><th>Grande</th><th>Couloir / Escalier</th></tr></thead>
          <tbody>
          <?php foreach ($susp as $nom => $tailles) : ?>
            <tr data-tailles="<?php echo esc_attr(wp_json_encode($tailles)); ?>"><td><?php echo esc_html($nom); ?></td><td><?php echo esc_html(implode(', ', $tailles)); ?></td><td></td><td></td><td></td><td></td></tr>
          <?php endforeach; ?>
          </tbody>
        </table></div>
        <?php endif; ?>
      </section>

      <section>
        <h3>Taille des autres luminaires, et bois conseillé</h3>
        <p>Pour les lampes à poser, lampadaires et appliques, la taille monte avec la pièce. Si un modèle n'a qu'une taille, on la prend.</p>
        <div class="paires">
          <div><h4>Si la pièce est</h4>
            <?php foreach ($V['cas_taille'] as $t => $lab) : ?>
              <label><span><?php echo esc_html($lab); ?></span><?php sapi_rules_select("taille_autres][$t", $V['rangs'], $R['taille_autres'][$t] ?? ''); ?></label>
            <?php endforeach; ?></div>
          <div><h4>Si le style est</h4>
            <?php foreach ($V['styles'] as $st => $lab) : ?>
              <label><span><?php echo esc_html($lab); ?></span><?php sapi_rules_select("style_essence][$st", $V['essences'], $R['style_essence'][$st] ?? ''); ?></label>
            <?php endforeach; ?></div>
        </div>
      </section>

      <h2>Dans les deux parcours</h2>
      <p>Ces réglages servent à choisir les modèles du parcours 1 comme du parcours 2.</p>

      <section>
        <h3>Ampoules préférées par pièce</h3>
        <p>Les modèles du 1er choix passent devant, puis ceux du 2e, puis les autres. À égalité, les meilleures ventes par mois d'abord. L'ampoule n'écarte aucun modèle.</p>
        <div class="large"><table style="min-width:520px;max-width:760px">
          <thead><tr><th style="width:190px">Pièce</th><th>1er choix</th><th>2e choix</th></tr></thead>
          <tbody>
          <?php foreach ($V['pieces'] as $p => $lab) : ?>
            <tr><td><?php echo esc_html($lab); ?></td>
            <?php foreach ([0, 1] as $i) : ?>
              <td><?php sapi_rules_select("ampoules_par_piece][$p][$i", $V['ampoules'], $R['ampoules_par_piece'][$p][$i] ?? '', $lab . ', choix ' . ($i + 1)); ?></td>
            <?php endforeach; ?></tr>
          <?php endforeach; ?>
          </tbody>
        </table></div>
        <p><label><input type="checkbox" name="rules[enfant_seulement]" value="1"<?php checked(!empty($R['univers_by_piece']['chambre-enfant'])); ?>> En chambre d'enfant, ne montrer que les modèles étiquetés « Enfant »</label></p>
      </section>

      <section>
        <h3>Exclusions et priorités</h3>
        <p>Une règle par ligne, appliquée si toutes ses conditions sont vraies. Celles qui parlent de taille ou de plafond ne jouent que si le visiteur a répondu à cette question. La taille n'est jamais demandée en couloir ou escalier. Un modèle exclu ne revient, en dernier, que s'il manque des modèles.</p>
        <div class="large"><table style="min-width:1040px" id="sapi-exclusions">
          <thead><tr><th style="width:170px">Si la pièce est</th><th style="width:130px">et sa taille</th><th style="width:150px">et le plafond fait</th><th style="width:120px">alors</th><th>les modèles</th><th style="width:80px">Parcours</th><th style="width:90px"></th></tr></thead>
          <tbody>
          <?php foreach (array_values((array) $R['exclusions']) as $i => $regle) sapi_rules_ligne_exclusion($i, (array) $regle, $V); ?>
          </tbody>
        </table></div>
        <template id="sapi-exclusion-modele"><?php sapi_rules_ligne_exclusion('__N__', ['effet' => 'exclure', 'modeles' => 'horizontales', 'cm' => 50], $V); ?></template>
        <p><button type="button" class="button" id="sapi-exclusion-ajouter">Ajouter une règle</button></p>
      </section>

      <input type="hidden" name="rules[fin]" value="1">
      <div class="barre"><button type="submit" class="button button-primary button-hero">Enregistrer les règles</button></div>
    </form>

    <form method="post" action="<?php echo esc_url(admin_url('admin-post.php')); ?>" style="margin-top:12px"
          onsubmit="return confirm('Revenir aux valeurs de départ pour toutes les règles ?');">
      <input type="hidden" name="action" value="sapi_reset_conseiller_rules">
      <?php wp_nonce_field('sapi_reset_conseiller_rules'); ?>
      <button type="submit" class="button">Revenir aux valeurs de départ</button>
    </form>

    <script>
    (function(){
      var form=document.getElementById('sapi-rules-form');
      var corps=document.querySelector('#sapi-exclusions tbody');
      var modele=document.getElementById('sapi-exclusion-modele');
      var suivant=corps.rows.length;

      /* Tailles calculées en direct. Même calcul que sapi_conseiller_indice_taille()
         (functions.php) : largeur la plus proche, la plus petite à égalité. */
      function largeur(nom){var m=/\d+(?:[.,]\d+)?/.exec(nom);return m?parseFloat(m[0].replace(',','.')):0;}
      function tailles(){
        var pct=parseFloat(form.querySelector('[data-pct]').value)||0;
        var ideales=[].map.call(form.querySelectorAll('tr[data-largeur]'),function(tr){
          var v=parseFloat(tr.querySelector('input').value)||0;
          var m=tr.getAttribute('data-largeur')==='surface'?Math.sqrt(v):v;
          tr.querySelector('[data-m]').textContent=m.toFixed(2).replace('.',',')+' m';
          tr.querySelector('[data-cm]').textContent=Math.round(pct*m)+' cm';
          return pct*m;
        });
        form.querySelectorAll('tr[data-tailles]').forEach(function(tr){
          var noms=JSON.parse(tr.getAttribute('data-tailles'));
          ideales.forEach(function(cible,i){
            var choix=null;
            noms.forEach(function(nom){
              var l=largeur(nom);if(!l)return;
              var e=Math.abs(l-cible);
              if(!choix||e<choix.e||(e===choix.e&&l<choix.l))choix={e:e,l:l,nom:nom};
            });
            tr.cells[i+2].textContent=choix?choix.nom:'—';
          });
        });
      }
      // Dimension visible seulement si elle sert ; parcours déduit des conditions.
      function lignes(){
        [].forEach.call(corps.rows,function(tr){
          var v=function(k){return tr.querySelector('[data-k="'+k+'"]').value;};
          var mesure=v('modeles')==='plus'||v('modeles')==='moins';
          var cm=tr.querySelector('[data-cm-champ]');
          cm.hidden=!mesure;
          cm.querySelector('input').disabled=!mesure;
          tr.querySelector('[data-parcours]').textContent=v('taille')||v('hauteur')?'2':'1 et 2';
        });
      }
      form.addEventListener('input',function(){tailles();lignes();});
      form.addEventListener('change',lignes);
      corps.addEventListener('click',function(e){
        var b=e.target.closest('[data-supprimer]');
        if(b)b.closest('tr').remove();
      });
      document.getElementById('sapi-exclusion-ajouter').addEventListener('click',function(){
        corps.insertAdjacentHTML('beforeend',modele.innerHTML.replace(/__N__/g,suivant++));
        lignes();
        corps.lastElementChild.querySelector('select').focus();
      });
      // Un emplacement sans aucun type serait refusé par le serveur, et la saisie perdue.
      form.addEventListener('submit',function(e){
        var vide=[].filter.call(form.querySelectorAll('[data-emplacement]'),function(tr){return !tr.querySelector('input:checked');})[0];
        if(!vide)return;
        e.preventDefault();
        alert('Coche au moins un type de luminaire pour « '+vide.cells[0].textContent+' ».');
        vide.querySelector('input').focus();
      });
      tailles();lignes();
    })();
    </script>
  </div>
  <?php
}

/* ── Helpers de rendu ── */

// Menu déroulant. $nom sans les crochets de bout : « places_par_piece][salon][0 ».
function sapi_rules_select($nom, array $options, $actuel, $label = '', $attr = '') {
  echo '<select name="' . esc_attr("rules[$nom]") . '"' . ($label !== '' ? ' aria-label="' . esc_attr($label) . '"' : '') . ($attr !== '' ? ' data-k="' . esc_attr($attr) . '"' : '') . '>';
  foreach ($options as $slug => $lab) {
    echo '<option value="' . esc_attr($slug) . '"' . selected((string) $actuel, (string) $slug, false) . '>' . esc_html(is_array($lab) ? $lab[0] : $lab) . '</option>';
  }
  echo '</select>';
}

function sapi_rules_ligne_exclusion($i, array $r, array $V) {
  $tout = ['' => 'Peu importe'];
  echo '<tr><td>';
  sapi_rules_select("exclusions][$i][piece", $tout + $V['pieces'], $r['piece'] ?? '', 'Pièce', 'piece');
  echo '</td><td>';
  sapi_rules_select("exclusions][$i][taille", $tout + $V['surfaces'], $r['taille'] ?? '', 'Taille de la pièce', 'taille');
  echo '</td><td>';
  sapi_rules_select("exclusions][$i][hauteur", $tout + $V['hauteurs'], $r['hauteur'] ?? '', 'Hauteur sous plafond', 'hauteur');
  echo '</td><td>';
  sapi_rules_select("exclusions][$i][effet", $V['effets'], $r['effet'] ?? 'exclure', 'Effet de la règle', 'effet');
  echo '</td><td><div class="cm">';
  sapi_rules_select("exclusions][$i][modeles", $V['modeles'], $r['modeles'] ?? 'horizontales', 'Modèles visés', 'modeles');
  echo '<label data-cm-champ><input type="number" required min="1" max="300" name="' . esc_attr("rules[exclusions][$i][cm]") . '" value="' . esc_attr((int) ($r['cm'] ?? 0) ?: 50) . '" aria-label="Dimension en centimètres"> cm</label>';
  echo '</div></td><td data-parcours></td><td><button type="button" class="button-link button-link-delete" data-supprimer>Supprimer</button></td></tr>';
}

// Suspensions en ligne → noms de leurs tailles, de la plus petite à la plus grande.
function sapi_rules_tailles_suspensions() {
  $out = [];
  foreach (wc_get_products(['status' => 'publish', 'limit' => -1, 'category' => ['suspensions'], 'orderby' => 'title', 'order' => 'ASC']) as $produit) {
    $noms = wc_get_product_terms($produit->get_id(), 'pa_taille', ['orderby' => 'menu_order', 'fields' => 'names']);
    if ($noms) $out[$produit->get_name()] = array_values($noms);
  }
  return $out;
}
