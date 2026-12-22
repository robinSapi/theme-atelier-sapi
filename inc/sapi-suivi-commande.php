<?php
/**
 * Suivi d'une commande du site : étapes, affichage, e-mails
 *
 * Chantier du 07/12/2026. Maquette validée par Robin :
 * mockups/suivi_commande_site.html (dossier Cowork).
 * Depuis le 22/12/2026, l'accès (page « Mon compte », code par e-mail, connexion) est
 * dans inc/sapi-compte.php. Ici : quelles commandes le navigateur retient, et leur affichage.
 *
 * CE QUE FAIT CE FICHIER
 * - Lien des e-mails et de la page de confirmation : ?commande=ID&cle=wc_order_…
 *   (sapi_suivi_order_url). La clé est vérifiée, la commande retenue dans le navigateur,
 *   puis on redirige vers ?commande=ID seul. La clé ne reste donc jamais dans l'adresse
 *   affichée (ni GA4, ni Pinterest, ni référent).
 * - Affichage d'une commande : sapi_suivi_render_order() (étapes, pièces, livraison, colis).
 * - Cadre « étapes + bouton Suivre ma commande » des e-mails client (en attente, en
 *   cours, terminée) : sapi_suivi_email_card(), appelé par les modèles
 *   woocommerce/emails/customer-*-order.php (11/12/2026). En texte brut, un simple lien.
 * - sapi_suivi_page_url() : adresse de l'espace client, utilisée par l'en-tête et le menu.
 *
 * D'OÙ VIENNENT LES ÉTAPES
 * Du kanban du hub (taches.atelier-sapi.fr/api/suivi.php), lu de serveur à
 * serveur avec la clé de la commande, gardé 5 minutes. Le hub ne renvoie que
 * l'étape, ses dates et le suivi du colis (jamais « En attente » ni une note).
 * Hub injoignable ou commande inconnue du hub : étape déduite du statut
 * WooCommerce (en cours → reçue, terminée → partie, ou prête à retirer pour un
 * retrait à l'atelier : « Terminée » y veut dire « prête », cf. sapi-emails-commande.php). Une commande
 * annulée, remboursée ou échouée sur le site l'emporte toujours.
 *
 * SÉCURITÉ
 * La preuve est la clé de commande WooCommerce (wc_order_…), celle des e-mails
 * et de la page de confirmation. Le cookie « sapi_suivi » (HttpOnly, 6 mois) ne porte que
 * des ID, chacun avec sa signature wp_hash(ID|clé). Page jamais mise en cache
 * (DONOTCACHEPAGE, en-têtes no-cache), ni indexée, sans référent. Le hub reçoit
 * la clé dans un en-tête (X-Order-Key), jamais dans l'adresse.
 *
 * @package theme-sapi-maison
 */

if (!defined('ABSPATH')) exit;

/** Adresse du hub (sans / final). Définir SAPI_HUB_URL dans wp-config.php pour la changer. */
function sapi_suivi_hub_url() {
  return defined('SAPI_HUB_URL') ? rtrim(SAPI_HUB_URL, '/') : 'https://taches.atelier-sapi.fr';
}

const SAPI_SUIVI_SLUG = 'suivre-ma-commande';

/** Adresse de l'espace client : « Mon compte », sinon l'ancienne page de suivi, sinon ''. */
function sapi_suivi_page_url() {
  static $url = null;
  if ($url !== null) return $url;
  $url = sapi_compte_page_url();
  if ($url !== '') return $url;
  $page = get_page_by_path(SAPI_SUIVI_SLUG);
  return $url = ($page && $page->post_status === 'publish') ? get_permalink($page) : '';
}

/** Lien direct vers le suivi d'une commande (avec sa clé). */
function sapi_suivi_order_url($order) {
  $base = sapi_suivi_page_url();
  if ($base === '' || !$order) return '';
  return add_query_arg(['commande' => $order->get_id(), 'cle' => $order->get_order_key()], $base);
}

/** La page affichée est-elle l'espace client (« Mon compte » ou l'ancienne page de suivi) ? */
function sapi_suivi_is_page() {
  if (!is_page()) return false;
  $post = get_post();
  return $post && ($post->post_name === SAPI_SUIVI_SLUG
    || has_shortcode((string) $post->post_content, 'sapi_mon_compte')
    || has_shortcode((string) $post->post_content, 'sapi_suivi_commande'));
}

const SAPI_SUIVI_COOKIE = 'sapi_suivi';
const SAPI_SUIVI_MAX = 10;   // commandes retenues par navigateur

/** Commande affichable (ni remboursement, ni brouillon de paiement jamais validé), ou null. */
function sapi_suivi_get_order($id) {
  if (!$id || !function_exists('wc_get_order')) return null;
  $order = wc_get_order($id);
  if (!$order || is_a($order, 'WC_Order_Refund') || $order->get_status() === 'checkout-draft') return null;
  return $order;
}

/** Signature du cookie de suivi pour une commande. */
function sapi_suivi_sig($order) {
  return wp_hash($order->get_id() . '|' . $order->get_order_key());
}

/** Commandes retenues par ce navigateur (signatures vérifiées), la plus récemment ouverte d'abord. */
function sapi_suivi_cookie_orders() {
  $raw = isset($_COOKIE[SAPI_SUIVI_COOKIE]) ? (string) wp_unslash($_COOKIE[SAPI_SUIVI_COOKIE]) : '';
  $orders = [];
  foreach (array_slice(explode('~', $raw), 0, SAPI_SUIVI_MAX) as $part) {
    $p = explode('.', $part, 2);
    $order = count($p) === 2 ? sapi_suivi_get_order(absint($p[0])) : null;
    if ($order && hash_equals(sapi_suivi_sig($order), $p[1])) $orders[$order->get_id()] = $order;
  }
  return $orders;
}

/** Retient des commandes dans ce navigateur pour 6 mois. $remplacer : oublie les précédentes. */
function sapi_suivi_retenir($orders, $remplacer = false) {
  $tout = [];
  foreach ($orders as $o) $tout[$o->get_id()] = $o;
  if (!$remplacer) $tout += sapi_suivi_cookie_orders();
  $parts = [];
  foreach (array_slice($tout, 0, SAPI_SUIVI_MAX, true) as $id => $o) $parts[] = $id . '.' . sapi_suivi_sig($o);
  $value = implode('~', $parts);
  setcookie(SAPI_SUIVI_COOKIE, $value, [
    'expires' => $value === '' ? time() - DAY_IN_SECONDS : time() + SAPI_COMPTE_DUREE,
    'path' => COOKIEPATH ?: '/', 'domain' => COOKIE_DOMAIN ?: '',
    'secure' => is_ssl(), 'httponly' => true, 'samesite' => 'Lax',
  ]);
  $_COOKIE[SAPI_SUIVI_COOKIE] = $value;
}

/** Limites de l'espace client : +1 sur un compteur, renvoie la nouvelle valeur (atomique avec le cache objet Redis). */
function sapi_suivi_incr($key, $ttl) {
  if (wp_using_ext_object_cache()) {
    wp_cache_add($key, 0, 'sapi_suivi', $ttl);
    $n = wp_cache_incr($key, 1, 'sapi_suivi');
    return $n === false ? PHP_INT_MAX : (int) $n;
  }
  $n = (int) get_transient($key) + 1;
  set_transient($key, $n, $ttl);
  return $n;
}
/** Adresse IP du visiteur, IPv6 ramenée à son /64. */
function sapi_suivi_ip_key() {
  $ip = isset($_SERVER['REMOTE_ADDR']) ? (string) $_SERVER['REMOTE_ADDR'] : '';
  if (strpos($ip, ':') !== false && ($bin = @inet_pton($ip)) !== false) $ip = bin2hex(substr($bin, 0, 8));
  return 'ip_' . md5($ip);
}

// ── Page (accès et formulaires : inc/sapi-compte.php) ──────────────────────

// Aucun référent ne quitte cette page (lien La Poste compris)
add_action('wp_head', function () {
  if (sapi_suivi_is_page()) echo '<meta name="referrer" content="no-referrer">' . "\n";
}, 1);

add_filter('wp_robots', function ($robots) {
  if (sapi_suivi_is_page()) { $robots['noindex'] = true; $robots['nofollow'] = true; }
  return $robots;
});

add_action('wp_enqueue_scripts', function () {
  if (!sapi_suivi_is_page()) return;
  $f = get_template_directory() . '/assets/suivi-commande.css';
  wp_enqueue_style('sapi-suivi-commande', get_template_directory_uri() . '/assets/suivi-commande.css', [], file_exists($f) ? filemtime($f) : null);
});

// ── Étapes ─────────────────────────────────────────────────────────────────

/** Données du hub pour une commande (gardées 5 min), ou null. */
function sapi_suivi_hub_data($order) {
  $tk = 'sapi_suivi_hub_' . $order->get_id();
  $cached = get_transient($tk);
  if (is_array($cached)) return $cached['d'];
  if (get_transient('sapi_suivi_hub_ko')) return null;   // il vient de ne pas répondre : on n'attend pas encore pour chaque commande
  $url = add_query_arg('wc', $order->get_id(), sapi_suivi_hub_url() . '/api/suivi.php');
  $res = wp_remote_get($url, ['timeout' => 4, 'redirection' => 0, 'headers' => ['X-Order-Key' => $order->get_order_key()]]);
  $code = is_wp_error($res) ? 0 : (int) wp_remote_retrieve_response_code($res);
  $d = null;
  if ($code === 200) {
    $j = json_decode((string) wp_remote_retrieve_body($res), true);
    if (is_array($j) && !empty($j['ok'])) $d = $j;
  }
  if ($code === 0 || $code >= 500) set_transient('sapi_suivi_hub_ko', 1, MINUTE_IN_SECONDS);
  // Hub injoignable : nouvel essai dans 1 min ; réponse nette (trouvée ou non) : 5 min
  set_transient($tk, ['d' => $d], ($code === 200 || $code === 404) ? 5 * MINUTE_IN_SECONDS : MINUTE_IN_SECONDS);
  return $d;
}

/** Retrait ou remise en main (sans colis) d'après le mode de livraison du site. */
function sapi_suivi_is_pickup($order) {
  foreach ($order->get_shipping_methods() as $m) {
    // Même règle que le hub (hub_map_wc_delivery) : identifiant, ou libellé « Retrait… »
    if (in_array($m->get_method_id(), ['local_pickup', 'pickup_location'], true)) return true;
    if (preg_match('/retrait|click.?(and|&|et).?collect|à l.atelier/iu', (string) $m->get_method_title())) return true;
  }
  return false;
}

/**
 * État affiché : ['cancelled' => bool, 'unpaid' => bool, 'step' => 0..4, 'mode' => envoi|main, 'dates' => [], suivi du colis].
 */
function sapi_suivi_state($order) {
  $wc = $order->get_status();
  $base = ['cancelled' => false, 'unpaid' => false, 'step' => 0, 'mode' => sapi_suivi_is_pickup($order) ? 'main' : 'envoi',
           'dates' => ['recue' => $order->get_date_created() ? $order->get_date_created()->date('Y-m-d') : null],
           'carrier' => '', 'tracking' => '', 'tracking_url' => ''];
  if (in_array($wc, ['cancelled', 'refunded'], true)) return array_merge($base, ['cancelled' => true]);
  if ($wc === 'failed') return array_merge($base, ['cancelled' => true, 'failed' => true]);
  if (in_array($wc, ['pending', 'on-hold'], true)) $base['unpaid'] = true;

  $hub = sapi_suivi_hub_data($order);
  if ($hub && empty($hub['cancelled']) && isset($hub['step'])) {
    return array_merge($base, [
      'step' => max(0, min(4, (int) $hub['step'])),
      'stage' => (string) ($hub['stage'] ?? ''),
      'mode' => $hub['mode'] === 'main' ? 'main' : 'envoi',
      'dates' => array_merge(array_filter((array) ($hub['dates'] ?? [])), array_filter($base['dates'])),
      'carrier' => (string) ($hub['carrier'] ?? ''),
      'tracking' => (string) ($hub['tracking'] ?? ''),
      'tracking_url' => (string) ($hub['tracking_url'] ?? ''),
    ]);
  }
  if ($hub && !empty($hub['cancelled'])) return array_merge($base, ['cancelled' => true]);
  // Sans le hub : ce que dit WooCommerce
  if ($wc === 'completed') {
    // Partie (ou prête) depuis plus d'un mois et inconnue du hub : on la considère arrivée
    if ($order->get_date_completed() && $order->get_date_completed()->getTimestamp() < time() - MONTH_IN_SECONDS) return array_merge($base, ['step' => 4]);
    $done = $order->get_date_completed() ? $order->get_date_completed()->date('Y-m-d') : null;
    // Retrait : « Terminée » = prête, le client est invité à prendre rendez-vous (11/12/2026)
    return $base['mode'] === 'main'
      ? array_merge($base, ['step' => 3, 'dates' => $base['dates'] + ['prevenu' => $done]])
      : array_merge($base, ['step' => 3, 'dates' => $base['dates'] + ['partie' => $done]]);
  }
  return $base;
}

/** Libellés des étapes vus par le client : le détail de l'atelier (colonnes du kanban du hub). */
function sapi_suivi_labels($mode) {
  return $mode === 'main'
    ? ['Commande reçue', 'Découpe du bois', 'Ponçage et finition', 'Emballage', 'Prête à retirer', 'Remise']
    : ['Commande reçue', 'Découpe du bois', 'Ponçage et finition', 'Emballage', 'Expédiée', 'Livrée'];
}

/**
 * Place dans les 6 étapes : 0 reçue, 1 découpe, 2 ponçage, 3 emballage (et prête à partir),
 * 4 expédiée ou prête à retirer, 5 livrée ou remise. Étape du hub 0..4 + sous-colonne.
 */
function sapi_suivi_pos($s) {
  switch ((int) $s['step']) {
    case 1: return ($s['stage'] ?? '') === 'finition' ? 2 : 1;
    case 2: return 3;
    case 3: return 4;
    case 4: return 5;
  }
  return 0;
}

/** Message sous les étapes : [titre, texte]. */
function sapi_suivi_message($s) {
  if ($s['unpaid'] && $s['step'] === 0) return ['Votre commande est enregistrée.', 'Sa fabrication commencera dès la réception de votre paiement.'];
  $main = $s['mode'] === 'main';
  $ready = ($s['stage'] ?? '') === 'pret';
  switch (sapi_suivi_pos($s)) {
    case 1: return ['Le bois de votre luminaire est en cours de découpe.', 'Chaque pièce est découpée à l\'atelier.'];
    case 2: return ['Votre luminaire est en ponçage et finition.', 'Chaque pièce est poncée et assemblée à la main.'];
    case 3:
      if ($main) return $ready ? ['Votre commande est prête.', 'Je vous contacte pour convenir de la remise.'] : ['Votre commande est en cours d\'emballage.', 'Je vous contacte dès qu\'elle est prête.'];
      return $ready ? ['Votre colis est prêt.', 'Il part très prochainement. Vous recevrez un e-mail avec le numéro de suivi.'] : ['Votre commande est en cours d\'emballage.', 'Elle part très prochainement.'];
    case 4: return $main ? ['Votre commande vous attend.', 'Elle est prête à être retirée.'] : ['Votre colis est en route.', ''];
    case 5: return $main ? ['Votre commande vous a été remise.', 'Merci et belle lumière !'] : ['Votre colis a été livré.', 'Merci et belle lumière !'];
  }
  return ['Votre commande est bien reçue.', 'Elle sera fabriquée à la main à l\'atelier.'];
}

/** Date courte (« 8 déc. »). */
function sapi_suivi_day($ymd) {
  if (!$ymd) return '';
  $t = strtotime($ymd . ' 12:00:00');
  return $t ? date_i18n('j M', $t) : '';
}

// ── Affichage ──────────────────────────────────────────────────────────────
function sapi_suivi_render_order($order) {
  $s = sapi_suivi_state($order);
  $created = $order->get_date_created();
  ?>
  <div class="sapi-suivi__card">
    <div class="sapi-suivi__head">
      <h2>Commande #<?php echo esc_html($order->get_order_number()); ?></h2>
      <?php if ($created) : ?><span>passée le <?php echo esc_html(wc_format_datetime($created, 'j F Y')); ?></span><?php endif; ?>
    </div>

    <?php if ($s['cancelled']) : ?>
      <div class="sapi-suivi__msg"><?php if (!empty($s['failed'])) : ?><strong>Le paiement de cette commande n'a pas abouti.</strong><br>Elle n'a pas été validée. Une question ? Écrivez-moi depuis la page Contact.<?php else : ?><strong>Cette commande a été annulée.</strong><br>Une question ? Écrivez-moi depuis la page Contact.<?php endif; ?></div>
    <?php else :
      $labels = sapi_suivi_labels($s['mode']);
      $keys = ['recue', '', '', 'prete', $s['mode'] === 'main' ? 'prevenu' : 'partie', 'livree'];
      $pos = sapi_suivi_pos($s);
      [$title, $text] = sapi_suivi_message($s);
      ?>
      <ol class="sapi-suivi__steps" style="--sapi-suivi-step: <?php echo (int) $pos; ?>">
        <?php foreach ($labels as $i => $label) :
          $cls = $i < $pos ? 'is-done' : ($i === $pos ? 'is-current' : '');
          $d = $keys[$i] !== '' && $i <= $pos ? sapi_suivi_day($s['dates'][$keys[$i]] ?? null) : '';
          ?>
          <li class="<?php echo esc_attr($cls); ?>"<?php echo $i === $pos ? ' aria-current="step"' : ''; ?>>
            <span class="sapi-suivi__dot" aria-hidden="true"><?php echo $i < $pos ? '✓' : ''; ?></span>
            <span class="sapi-suivi__label"><?php echo esc_html($label); ?></span>
            <?php if ($d !== '') : ?><small><?php echo esc_html($d); ?></small><?php endif; ?>
          </li>
        <?php endforeach; ?>
      </ol>
      <div class="sapi-suivi__msg">
        <strong><?php echo esc_html($title); ?></strong>
        <?php if ($text !== '') : ?><br><?php echo esc_html($text); ?><?php endif; ?>
        <?php if ($s['tracking'] !== '') : ?>
          <br><?php if ($s['tracking_url'] !== '') : ?>
            <a class="sapi-suivi__track" href="<?php echo esc_url($s['tracking_url']); ?>" target="_blank" rel="noopener noreferrer">Suivre le colis<?php echo $s['carrier'] !== '' ? ' (' . esc_html($s['carrier']) . ')' : ''; ?> ↗</a>
          <?php else : ?>
            <span>Numéro de suivi<?php echo $s['carrier'] !== '' ? ' ' . esc_html($s['carrier']) : ''; ?> : <?php echo esc_html($s['tracking']); ?></span>
          <?php endif; ?>
        <?php endif; ?>
      </div>
    <?php endif; ?>

    <div class="sapi-suivi__grid">
      <div>
        <h3>Votre commande</h3>
        <?php foreach ($order->get_items() as $item) :
          $product = $item->get_product();
          $parent_id = $product ? ($product->get_parent_id() ?: $product->get_id()) : 0;
          $name = $parent_id ? get_the_title($parent_id) : $item->get_name();
          $cats = $parent_id ? wp_get_post_terms($parent_id, 'product_cat', ['fields' => 'slugs']) : [];
          $var = ($product && $product->is_type('variation')) ? wc_get_formatted_variation($product, true, false, false) : '';
          ?>
          <div class="sapi-suivi__item" data-product-cat="<?php echo esc_attr(is_array($cats) ? implode(' ', $cats) : ''); ?>">
            <span class="sapi-suivi__thumb"><?php echo $product ? wp_kses_post($product->get_image('thumbnail')) : ''; ?></span>
            <span class="sapi-suivi__iname">
              <span class="product-name"><?php echo esc_html($name); ?></span>
              <small><?php echo esc_html(trim($var . ($item->get_quantity() > 1 ? ($var ? ' · ' : '') . '× ' . $item->get_quantity() : ''))); ?></small>
            </span>
            <span class="sapi-suivi__prix"><?php echo wp_kses_post($order->get_formatted_line_subtotal($item)); ?></span>
          </div>
        <?php endforeach; ?>
      </div>
      <div>
        <h3>Livraison</h3>
        <div class="sapi-suivi__ship">
          <?php
          $method = $order->get_shipping_method();
          if ($method) echo '<p class="sapi-suivi__method">' . esc_html($method) . '</p>';
          if ($s['mode'] !== 'main') {
            $addr = $order->get_formatted_shipping_address();
            if ($addr) echo '<address class="sapi-suivi__addr">' . wp_kses($addr, ['br' => []]) . '</address>';
          }
          ?>
          <?php if (!$s['cancelled'] && $s['mode'] !== 'main' && $s['tracking'] === '' && $s['step'] < 3) : ?>
            <p class="sapi-suivi__help">Le numéro de suivi s'affichera ici dès l'expédition.</p>
          <?php endif; ?>
        </div>
      </div>
      <?php sapi_suivi_render_paiement($order); ?>
    </div>
  </div>
  <?php
}

/** Bloc « Paiement » : les totaux de WooCommerce (livraison, remise, moyen de paiement…) et la date. */
function sapi_suivi_render_paiement($order) {
  $lignes = [];
  foreach ($order->get_order_item_totals() as $cle => $t) {
    $lignes[$cle] = [preg_replace('/[\s\x{00A0}:]+$/u', '', wp_strip_all_tags((string) $t['label'])), (string) $t['value']];
    if (strpos((string) $cle, 'refund') === 0) $lignes[$cle][0] = 'Remboursement';   // sans le motif saisi dans l'admin
  }
  $total = $lignes['order_total'] ?? null;
  unset($lignes['order_total']);
  $paye = $order->get_date_paid();
  if ($paye) $lignes['paye'] = ['Payée le', esc_html(wc_format_datetime($paye, 'j F Y'))];
  if ($total) $lignes['order_total'] = $total;   // toujours en dernier
  if (!$lignes) return;
  ?>
  <div class="sapi-suivi__paiement">
    <h3>Paiement</h3>
    <dl>
      <?php foreach ($lignes as $cle => [$label, $value]) : ?>
        <div<?php echo $cle === 'order_total' ? ' class="is-total"' : ''; ?>><dt><?php echo esc_html($label); ?></dt><dd><?php echo wp_kses_post($value); ?></dd></div>
      <?php endforeach; ?>
    </dl>
  </div>
  <?php
}

// ── Étapes et bouton dans les e-mails client ───────────────────────────────
// Maquette du 11/12/2026 (business/docs/emails/emails-commande-avant-apres.html) :
// le texte de Robin, puis ce cadre, puis le détail de la commande. Même dessin que la
// page de suivi : étapes passées cochées, étape en cours entourée, la suite en gris.
// Tableaux et styles en ligne : les messageries ignorent le CSS et les positions.

/**
 * Cadre « étapes + Suivre ma commande » d'un e-mail client ('' sans page de suivi).
 * $pos : place dans les 6 étapes (0 reçue … 4 expédiée ou prête à retirer).
 */
function sapi_suivi_email_card($order, $pos) {
  $url = sapi_suivi_order_url($order);
  if ($url === '') return '';
  $labels = sapi_suivi_labels(sapi_suivi_is_pickup($order) ? 'main' : 'envoi');
  $n = count($labels);
  $pos = max(0, min($n - 1, (int) $pos));
  $t = "font-family:'Montserrat',Arial,Helvetica,sans-serif;";
  $orange = '#E35B24';
  $gris = '#E6E1DA';
  $line = function ($on, $show) use ($orange, $gris) {
    $bg = !$show ? 'transparent' : ($on ? $orange : $gris);
    return '<div style="height:3px;line-height:3px;font-size:0;background-color:' . $bg . ';">&nbsp;</div>';
  };
  $cells = '';
  foreach ($labels as $i => $label) {
    if ($i < $pos) {
      $dot = '<div style="width:24px;height:24px;border-radius:12px;background-color:' . $orange . ';color:#FFFFFF;' . $t . 'font-size:12px;font-weight:700;line-height:24px;text-align:center;">&#10003;</div>';
      $col = '#323232';
    } elseif ($i === $pos) {
      $dot = '<div style="width:20px;height:20px;border:2px solid ' . $orange . ';border-radius:12px;background-color:#FFFFFF;box-shadow:0 0 0 4px rgba(227,91,36,.15);"><div style="width:8px;height:8px;border-radius:4px;background-color:' . $orange . ';margin:6px auto 0;font-size:0;line-height:0;">&nbsp;</div></div>';
      $col = $orange;
    } else {
      $dot = '<div style="width:20px;height:20px;border:2px solid ' . $gris . ';border-radius:12px;background-color:#FFFFFF;font-size:0;line-height:0;">&nbsp;</div>';
      $col = '#9A9A9A';
    }
    $cells .= '<td valign="top" align="center" width="' . floor(100 / $n) . '%" style="padding:0;">'
      . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>'
      . '<td valign="middle" style="padding:0;">' . $line($i <= $pos, $i > 0) . '</td>'
      . '<td valign="middle" width="24" style="padding:0;width:24px;">' . $dot . '</td>'
      . '<td valign="middle" style="padding:0;">' . $line($i < $pos, $i < $n - 1) . '</td>'
      . '</tr></table>'
      . '<div style="' . $t . 'font-size:10.5px;line-height:13px;font-weight:600;color:' . $col . ';padding:7px 2px 0;">' . esc_html($label) . '</div>'
      . '</td>';
  }
  ob_start(); ?>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 28px;border:1px solid #EFE6D8;border-radius:12px;">
    <tr><td style="padding:20px 10px 18px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><?php echo $cells; // construit ci-dessus, libellés échappés ?></tr></table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:18px;"><tr><td align="center">
        <a href="<?php echo esc_url($url); ?>" style="display:inline-block;background-color:<?php echo $orange; ?>;color:#FFFFFF;<?php echo $t; ?>font-size:15px;font-weight:700;text-decoration:none;padding:14px 30px;border-radius:999px;">Suivre ma commande</a>
      </td></tr></table>
    </td></tr>
  </table>
  <?php
  return ob_get_clean();
}

// En texte brut, le cadre devient un simple lien, avant le détail de la commande.
add_action('woocommerce_email_before_order_table', function ($order, $sent_to_admin, $plain_text, $email) {
  if (!$plain_text || $sent_to_admin || !$order || !is_a($order, 'WC_Order')) return;
  $ids = ['customer_on_hold_order', 'customer_processing_order', 'customer_completed_order'];
  if (!$email || !in_array($email->id, $ids, true)) return;
  $url = sapi_suivi_order_url($order);
  if ($url !== '') echo "Suivre ma commande : " . esc_url_raw($url) . "\n\n";
}, 5, 4);
