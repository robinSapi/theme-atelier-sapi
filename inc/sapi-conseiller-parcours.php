<?php
/**
 * Robin Conseiller : où les gens décrochent, et filtres du tableau (18/12/2026).
 *
 * Un projet se remplit de quatre façons, et elles ne se comparent pas :
 *   - `conseil` : la page Conseil (pièce, taille, emplacement, email) ;
 *   - `complet` : la modale du site, toutes les questions ;
 *   - `court`   : la même modale sur une fiche produit (voir `shortSteps`) ;
 *   - le sélecteur de pièce : un seul clic, donc pas de décrochage possible.
 * Chacune a son bloc dans la page admin, jamais de total commun.
 *
 * Le navigateur envoie la liste des questions VUES et la dernière affichée
 * (`noterQuestionVue()` dans sapi-modal-conseiller.js). « Parti à la taille »
 * veut dire : la taille est la question la plus avancée qu'il ait vue, et le
 * parcours n'est pas fini. Une question jamais posée à quelqu'un ne compte donc pas contre elle.
 *
 * @package Theme_Sapi_Maison
 */

if (!defined('ABSPATH')) exit;

/** Colonnes ajoutées à la table des sessions (schéma 2). */
function sapi_conseiller_parcours_colonnes() {
  return ['parcours', 'questions_vues', 'derniere_question', 'parcours_fin', 'precisions'];
}

/** Le schéma est-il à jour ? Sinon on n'écrit pas ces colonnes : mieux vaut
    perdre le détail du parcours que la session entière. */
function sapi_conseiller_schema_pret() {
  return get_option('sapi_megafilter_db_version') === SAPI_SESSIONS_DB_VERSION;
}

/** Les provenances : nom affiché et couleur, une seule fois pour tout l'admin. */
function sapi_conseiller_provenances() {
  return [
    'reseaux'         => ['Page Conseil', '#C2185B'],
    'mes_creations'   => ['Mes créations', '#E35B24'],
    'home_picker'     => ['Accueil', '#2E7D32'],
    'product_pill'    => ['Fiche produit', '#1565C0'],
    'categorie'       => ['Catégorie', '#00838F'],
    'conseils_picker' => ['Conseils éclairés', '#558B2F'],
    // Plus écrite depuis le 28/08 : gardée pour que les anciennes lignes restent lisibles.
    'freetext'        => ['Texte libre (ancien)', '#7B1FA2'],
  ];
}

function sapi_conseiller_pastille($entry_point) {
  $p = sapi_conseiller_provenances()[$entry_point] ?? null;
  if (!$p) return '<span class="dash">—</span>';
  return '<span class="pill pill--small" style="background:' . esc_attr($p[1]) . ';">' . esc_html($p[0]) . '</span>';
}

/** Questions suivies, dans l'ordre. `taille_escalier` compte comme « taille ». */
function sapi_conseiller_etapes() {
  return [
    'piece'     => 'Pièce',
    'taille'    => 'Taille',
    'eclairage' => 'Éclairage',
    'sortie'    => 'Emplacement',
    'hauteur'   => 'Hauteur',
    'style'     => 'Style',
    'email'     => 'Email',
  ];
}

/* ─────────────────────────────────────────────────────────────────────────
   Réception (appelé par sapi_megafilter_log_session)
   ───────────────────────────────────────────────────────────────────────── */

/**
 * Champs de parcours reçus du navigateur, validés. Tout ce qui n'est pas dans
 * les listes est ignoré. Retourne [colonne => texte].
 */
function sapi_conseiller_lire_parcours(array $data) {
  if (!sapi_conseiller_schema_pret()) return [];
  $out = [];
  $questions = array_merge(array_keys(sapi_conseiller_etapes()), ['taille_escalier']);

  if (isset($data['parcours'], $data['questions_vues'], $data['derniere_question'])
      && is_string($data['questions_vues'])
      && in_array($data['parcours'], ['conseil', 'projet', 'complet', 'court'], true)
      && in_array($data['derniere_question'], $questions, true)) {
    $vues = array_values(array_unique(array_intersect(explode(',', $data['questions_vues']), $questions)));
    if (!in_array($data['derniere_question'], $vues, true)) $vues[] = $data['derniere_question'];
    $fin = isset($data['parcours_fin']) ? $data['parcours_fin'] : '';
    $out['parcours']          = $data['parcours'];
    $out['questions_vues']    = implode(',', $vues);
    $out['derniere_question'] = $data['derniere_question'];
    $out['parcours_fin']      = in_array($fin, ['fini', 'chat'], true) ? $fin : '';
  }

  /* Réponses écrites (« Préciser ma réponse »). Un objet vide efface : la
     personne est revenue en arrière et a finalement cliqué une case. */
  if (isset($data['precisions']) && is_array($data['precisions'])) {
    $textes = [];
    foreach ($data['precisions'] as $id => $texte) {
      if (!in_array($id, $questions, true) || !is_string($texte)) continue;
      $texte = mb_substr(sanitize_text_field($texte), 0, 200);
      if ($texte !== '') $textes[$id] = $texte;
    }
    // JSON_UNESCAPED_UNICODE : sans lui, la recherche ne retrouve aucun mot accentué.
    $out['precisions'] = $textes ? wp_json_encode($textes, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : '';
  }
  return $out;
}

/** Réponses écrites d'une ligne : [question => texte]. */
function sapi_conseiller_precisions($row) {
  $p = !empty($row->precisions) ? json_decode($row->precisions, true) : null;
  return is_array($p) ? $p : [];
}

/* ─────────────────────────────────────────────────────────────────────────
   Où les gens décrochent
   ───────────────────────────────────────────────────────────────────────── */

/** @param string $where_sql clause de période seule ('' ou 'WHERE …') */
function sapi_conseiller_calculer_parcours($where_sql, array $args) {
  global $wpdb;
  $table = $wpdb->prefix . 'sapi_megafilter_sessions';
  $et    = $where_sql ? "$where_sql AND" : 'WHERE';
  $lire  = function ($sql) use ($wpdb, $args) {
    return $wpdb->get_results($args ? $wpdb->prepare($sql, $args) : $sql) ?: [];
  };

  $vide = ['ouverts' => 0, 'finis' => 0, 'chat' => 0, 'etapes' => []];
  $out  = ['conseil' => $vide, 'projet' => $vide, 'complet' => $vide, 'court' => $vide];

  $lignes = $lire("SELECT parcours, questions_vues, derniere_question, parcours_fin, contact_submitted, COUNT(*) AS c
    FROM $table $et parcours <> ''
    GROUP BY parcours, questions_vues, derniere_question, parcours_fin, contact_submitted");
  foreach ($lignes as $l) {
    if (!isset($out[$l->parcours])) continue;
    $p = &$out[$l->parcours];
    $c = (int) $l->c;
    /* Page Conseil et projet par mail : fini = email RÉELLEMENT reçu, posé par le serveur.
       Le navigateur ne peut pas le savoir (l'anti-spam répond « succès »). */
    $fini = in_array($l->parcours, ['conseil', 'projet'], true) ? (int) $l->contact_submitted === 1 : $l->parcours_fin === 'fini';
    /* Passé à l'IA en cours de route : ni fini ni parti. Hors du calcul,
       mais annoncé sous le bloc. */
    if (!$fini && $l->parcours_fin === 'chat') { $p['chat'] += $c; unset($p); continue; }

    $norme = function ($id) { return $id === 'taille_escalier' ? 'taille' : $id; };
    $vues  = array_unique(array_map($norme, array_filter(explode(',', $l->questions_vues))));
    /* Parti à la question LA PLUS AVANCÉE qu'il ait vue, pas à la dernière
       affichée : qui voit l'email, fait « Retour » puis ferme, a calé sur
       l'email. Sinon l'email passerait pour « répondu ». */
    $vues  = array_values(array_intersect(array_keys(sapi_conseiller_etapes()), $vues));
    if (!$vues) { unset($p); continue; }
    $arret = end($vues);
    $p['ouverts'] += $c;
    if ($fini) $p['finis'] += $c;
    foreach ($vues as $id) {
      if (!isset($p['etapes'][$id])) $p['etapes'][$id] = ['vus' => 0, 'partis' => 0];
      $p['etapes'][$id]['vus'] += $c;
      if (!$fini && $id === $arret) $p['etapes'][$id]['partis'] += $c;
    }
    unset($p);
  }

  /* Sélecteur de pièce : reconnu à `from=` dans l'adresse d'arrivée, seul
     signe qui le distingue d'une ouverture directe sur /mes-creations/.
     Chaque visiteur est compté une fois, dans le premier cas qui le décrit. */
  $suite = $lire("SELECT CASE
      WHEN ai_chat_used = 1 OR COALESCE(ai_freetext_input, '') <> '' THEN 'ia'
      WHEN parcours <> '' OR taille <> '' OR taille_escalier <> '' OR eclairage <> '' OR sortie <> '' OR hauteur <> '' OR style <> '' THEN 'affine'
      WHEN contact_triggered = 1 THEN 'contact'
      ELSE 'selection' END AS suite, COUNT(*) AS c
    FROM $table $et entry_point IN ('home_picker', 'conseils_picker', 'mes_creations') AND INSTR(entry_url, 'from=') > 0
    GROUP BY suite");
  $out['selecteur'] = ['affine' => 0, 'selection' => 0, 'ia' => 0, 'contact' => 0];
  foreach ($suite as $l) $out['selecteur'][$l->suite] = (int) $l->c;

  return $out;
}

function sapi_conseiller_pct($n, $sur) {
  return $sur > 0 ? round($n / $sur * 100) . ' %' : '—';
}

function sapi_conseiller_bloc_tete($nom, $sous, $couleur, $grand, $texte) { ?>
  <div class="parcours__tete">
    <div>
      <h3><span class="parcours__point" style="background:<?php echo esc_attr($couleur); ?>;"></span><?php echo esc_html($nom); ?></h3>
      <p><?php echo esc_html($sous); ?></p>
    </div>
    <p class="parcours__total"><strong><?php echo esc_html($grand); ?></strong><?php echo esc_html($texte); ?></p>
  </div>
<?php }

function sapi_conseiller_bloc_parcours($cle, array $p) {
  $blocs = [
    'conseil' => ['Page Conseil', "Pièce, taille, emplacement, puis l'email", 'reseaux', 'email'],
    'projet'  => ['Projet par mail, sur le site', "« Recevoir mes conseils » et cartes « Tu hésites ? »", 'mes_creations', 'email'],
    'complet' => ['Ancien questionnaire', 'Retiré du site le 20/12/2026', 'mes_creations', 'fini'],
    'court'   => ['Fiche produit', 'Aide rapide : taille et style', 'product_pill', 'fini'],
  ];
  $notes = $cle === 'complet' ? ['eclairage' => 'si grande pièce', 'hauteur' => 'si plafond'] : [];
  list($nom, $sous, $prov, $mot) = $blocs[$cle];
  $pire = '';
  $max  = 0;
  foreach ($p['etapes'] as $id => $e) {
    $taux = $e['vus'] ? $e['partis'] / $e['vus'] : 0;
    if ($taux > $max) { $max = $taux; $pire = $id; }
  }
  ?>
  <section class="parcours">
    <?php sapi_conseiller_bloc_tete($nom, $sous, sapi_conseiller_provenances()[$prov][1],
      sapi_conseiller_pct($p['finis'], $p['ouverts']), $p['finis'] . ' ' . ($p['finis'] > 1 ? $mot . 's' : $mot) . ' sur ' . $p['ouverts']); ?>
    <?php if (!$p['ouverts']) : ?>
      <p class="parcours__vide">Personne sur cette période.</p>
    <?php endif; ?>
    <?php foreach (sapi_conseiller_etapes() as $id => $libelle) :
      if (empty($p['etapes'][$id])) continue;
      $e = $p['etapes'][$id]; ?>
      <div class="parcours__ligne<?php echo $id === $pire ? ' is-pire' : ''; ?>">
        <span class="parcours__nom"><?php echo esc_html($libelle); ?><?php if (isset($notes[$id])) : ?><small><?php echo esc_html($notes[$id]); ?></small><?php endif; ?></span>
        <span class="parcours__barre">
          <span style="width:<?php echo esc_attr(round(($e['vus'] - $e['partis']) / $p['ouverts'] * 100, 1)); ?>%;background:#C9B9A6;"></span>
          <span style="width:<?php echo esc_attr(round($e['partis'] / $p['ouverts'] * 100, 1)); ?>%;background:#E35B24;"></span>
        </span>
        <span class="parcours__nb"><?php echo esc_html($e['partis'] . ($e['partis'] > 1 ? ' partis' : ' parti') . ' / ' . $e['vus']); ?></span>
        <strong><?php echo esc_html(sapi_conseiller_pct($e['partis'], $e['vus'])); ?></strong>
      </div>
    <?php endforeach; ?>
    <?php if ($p['chat']) : ?>
      <p class="parcours__note"><?php echo esc_html($p['chat'] > 1 ? $p['chat'] . " autres ont préféré décrire leur projet à l'IA." : "1 autre a préféré décrire son projet à l'IA."); ?></p>
    <?php endif; ?>
  </section>
<?php }

function sapi_conseiller_bloc_selecteur(array $s) {
  $total  = array_sum($s);
  $lignes = [
    'affine'    => 'Affinent leur sélection',
    'selection' => 'Regardent juste leur sélection',
    'ia'        => "Décrivent leur projet à l'IA",
    'contact'   => 'Ouvrent le formulaire de contact',
  ];
  $max = max(1, max($s));
  ?>
  <section class="parcours">
    <?php sapi_conseiller_bloc_tete('Sélecteur de pièce', 'Un seul clic sur une pièce, puis la sélection', '#2E7D32', (string) $total, $total > 1 ? 'sessions' : 'session'); ?>
    <p class="parcours__note">Une seule question, donc pas de décrochage. Ce qu'ils font ensuite :</p>
    <?php foreach ($lignes as $id => $libelle) :
      if (in_array($id, ['contact', 'ia'], true) && !$s[$id]) continue; ?>
      <div class="parcours__ligne parcours__ligne--suite">
        <span class="parcours__nom"><?php echo esc_html($libelle); ?></span>
        <span class="parcours__barre is-pleine"><span style="width:<?php echo esc_attr(round($s[$id] / $max * 100, 1)); ?>%;background:#6B8F5E;"></span></span>
        <span class="parcours__nb"><?php echo esc_html($s[$id]); ?></span>
        <strong><?php echo esc_html(sapi_conseiller_pct($s[$id], $total)); ?></strong>
      </div>
    <?php endforeach; ?>
  </section>
<?php }

function sapi_conseiller_render_parcours($period) {
  list($where_sql, $args) = sapi_megafilter_admin_build_where(['period' => $period]);
  $p = sapi_conseiller_calculer_parcours($where_sql, $args);

  /* Les questions vues ne sont enregistrées que depuis la mise en ligne de ce
     lot : on le dit tant que la période choisie remonte plus loin. */
  $depuis = (string) get_option('sapi_conseiller_parcours_depuis', '');
  $jours  = ['7d' => 7, '30d' => 30][$period] ?? 0;
  $avant  = $depuis !== '' && (!$jours || strtotime($depuis) > strtotime(current_time('mysql')) - $jours * DAY_IN_SECONDS);
  ?>
  <div class="section-tete">
    <h2>Où les gens décrochent, parcours par parcours</h2>
    <p class="parcours-legende">
      <?php if ($avant) : ?><em>Questions comptées depuis le <?php echo esc_html(sapi_megafilter_date_fr($depuis, 'd/m/Y')); ?></em><?php endif; ?>
      <span><i style="background:#C9B9A6;"></i> ont répondu</span>
      <span><i style="background:#E35B24;"></i> partis à cette question</span>
    </p>
  </div>
  <div class="parcours-grille">
    <?php
    sapi_conseiller_bloc_parcours('conseil', $p['conseil']);
    sapi_conseiller_bloc_parcours('projet', $p['projet']);
    if ($p['complet']['ouverts'] || $p['complet']['chat']) sapi_conseiller_bloc_parcours('complet', $p['complet']); // retiré du site le 20/12/2026
    sapi_conseiller_bloc_selecteur($p['selecteur']);
    sapi_conseiller_bloc_parcours('court', $p['court']);
    ?>
  </div>
<?php }

/* ─────────────────────────────────────────────────────────────────────────
   Filtres dans les en-têtes du tableau
   Adresse : f[colonne][]=valeur, plusieurs valeurs possibles par colonne.
   Ils n'agissent que sur le tableau et l'export, jamais sur les blocs du haut.
   ───────────────────────────────────────────────────────────────────────── */

define('SAPI_FILTRE_VIDE', '_vide');

/** Colonnes filtrables et choix fixes. Les villes dépendent des données. */
function sapi_conseiller_filtres() {
  $q     = sapi_megafilter_admin_labels();
  $vide  = [SAPI_FILTRE_VIDE => 'Pas de réponse'];
  $provs = array_map(function ($p) { return $p[0]; }, sapi_conseiller_provenances());
  return [
    'prov'    => ['Provenance', $provs + [SAPI_FILTRE_VIDE => 'Inconnue']],
    'dev'     => ['Device', ['Mobile' => 'Mobile', 'Desktop' => 'Desktop', 'Tablette' => 'Tablette']],
    'lieu'    => ['Lieu', null],
    'piece'   => ['Pièce', ($q['piece'] ?? []) + ['_ecrite' => 'Écrite à la main'] + $vide],
    'taille'  => ['Taille', ($q['taille'] ?? []) + ($q['taille_escalier'] ?? []) + $vide],
    'sortie'  => ['Sortie', ($q['sortie'] ?? []) + $vide],
    'style'   => ['Style', ($q['style'] ?? []) + $vide],
    'chat'    => ['Chat', ['1' => 'Oui', '0' => 'Non']],
    'contact' => ['Contact', ['email' => 'Email (projet par mail)', 'simple' => 'Simple', 'sur-mesure' => 'Sur-mesure', 'pro' => 'Pro', 'autre' => 'Autre', 'abandon' => 'Abandon', SAPI_FILTRE_VIDE => 'Aucun']],
  ];
}

/** Villes présentes sur la période, pour le menu « Lieu ». */
function sapi_conseiller_villes($period) {
  global $wpdb;
  $table = $wpdb->prefix . 'sapi_megafilter_sessions';
  list($where_sql, $args) = sapi_megafilter_admin_build_where(['period' => $period]);
  $sql = "SELECT DISTINCT SUBSTRING_INDEX(COALESCE(location, ''), ',', 1) AS ville FROM $table $where_sql ORDER BY ville";
  $villes = $wpdb->get_col($args ? $wpdb->prepare($sql, $args) : $sql);
  $out = [];
  foreach ($villes as $v) if ($v !== '') $out[$v] = $v;
  return $out + [SAPI_FILTRE_VIDE => 'Inconnu'];
}

/** Lit f[…][] dans l'adresse. Une valeur inconnue est ignorée. */
function sapi_conseiller_lire_filtres_tableau() {
  $brut = isset($_GET['f']) && is_array($_GET['f']) ? wp_unslash($_GET['f']) : [];
  $out  = [];
  foreach (sapi_conseiller_filtres() as $col => $def) {
    if (empty($brut[$col]) || !is_array($brut[$col])) continue;
    $vals = [];
    foreach ($brut[$col] as $v) {
      if (!is_string($v)) continue;
      $v = sanitize_text_field($v);
      // `isset` et pas `in_array` : PHP transforme la clé '1' en entier.
      if ($v !== '' && ($def[1] === null || isset($def[1][$v]))) $vals[] = $v;
    }
    if ($vals) $out[$col] = array_values(array_unique($vals));
  }
  return $out;
}

/** Conditions SQL des filtres de colonnes : [[condition, …], [args]]. */
function sapi_conseiller_where_tableau(array $choix) {
  global $wpdb;
  $where = [];
  $args  = [];
  $champs = [
    'prov'   => "COALESCE(entry_point, '')",
    'lieu'   => "SUBSTRING_INDEX(COALESCE(location, ''), ',', 1)",
    'taille' => "COALESCE(NULLIF(taille, ''), taille_escalier, '')",
    'sortie' => "COALESCE(sortie, '')",
    'style'  => "COALESCE(style, '')",
    'chat'   => 'ai_chat_used',
  ];
  $ecrite = '%' . $wpdb->esc_like('"piece":') . '%';
  foreach ($choix as $col => $vals) {
    $ou = [];
    foreach ($vals as $v) {
      if (isset($champs[$col])) {
        $ou[]   = $champs[$col] . ' = %s';
        $args[] = $v === SAPI_FILTRE_VIDE ? '' : $v;
      } elseif ($col === 'dev') {
        $ou[]   = 'device_type LIKE %s';
        $args[] = $wpdb->esc_like($v) . '%';
      } elseif ($col === 'piece') {
        if ($v === '_ecrite') {
          $ou[] = "(piece = '' AND COALESCE(precisions, '') LIKE %s)";
          $args[] = $ecrite;
        } elseif ($v === SAPI_FILTRE_VIDE) {
          $ou[] = "(piece = '' AND COALESCE(precisions, '') NOT LIKE %s)";
          $args[] = $ecrite;
        } else {
          $ou[] = 'piece = %s';
          $args[] = $v;
        }
      } elseif ($col === 'contact') {
        if ($v === 'email')                $ou[] = "(contact_submitted = 1 AND (entry_point = 'reseaux' OR parcours = 'projet'))";
        elseif ($v === 'autre')            $ou[] = "(contact_submitted = 1 AND contact_kind = '' AND entry_point <> 'reseaux' AND parcours <> 'projet')";
        elseif ($v === 'abandon')         $ou[] = '(contact_submitted = 0 AND contact_triggered = 1)';
        elseif ($v === SAPI_FILTRE_VIDE)   $ou[] = '(contact_submitted = 0 AND contact_triggered = 0)';
        else { $ou[] = '(contact_submitted = 1 AND contact_kind = %s)'; $args[] = $v; }
      }
    }
    if ($ou) $where[] = '(' . implode(' OR ', $ou) . ')';
  }
  return [$where, $args];
}

/** Les en-têtes du tableau, chacun avec son menu de cases à cocher. */
function sapi_conseiller_render_entetes(array $filters) {
  $villes = sapi_conseiller_villes($filters['period']);
  foreach (sapi_conseiller_filtres() as $col => $def) {
    $options = $def[1] === null ? $villes : $def[1];
    $choix   = $filters['f'][$col] ?? [];
    // Une ville cochée puis absente de la nouvelle période reste décochable.
    foreach ($choix as $v) if (!isset($options[$v])) $options = [$v => $v] + $options;
    ?>
    <th class="th-filtre<?php echo $choix ? ' is-actif' : ''; ?>" data-filtre="<?php echo esc_attr($col); ?>">
      <button type="button" class="th-filtre__btn" aria-expanded="false"><?php echo esc_html($def[0]); ?> <span aria-hidden="true">▾</span></button>
      <div class="th-filtre__menu" hidden>
        <?php foreach ($options as $val => $libelle) : ?>
          <label><input type="checkbox" value="<?php echo esc_attr($val); ?>" <?php checked(in_array((string) $val, $choix, true)); ?>> <?php echo esc_html($libelle); ?></label>
        <?php endforeach; ?>
      </div>
    </th>
    <?php
  }
}
