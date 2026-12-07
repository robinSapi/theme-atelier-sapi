<?php
/**
 * « Comment avez-vous connu l'atelier ? » sur la page de confirmation
 *
 * Chantier « page de remerciement » (30/11/2026). Maquette validée par Robin :
 * mockups/questionnaire-source-commande.html
 *
 * CE QUE FAIT CE FICHIER
 * - sapi_source_commande_render($order) : la carte, appelée par
 *   woocommerce/checkout/thankyou.php entre la réassurance et le détail.
 *   Réponses dans un ordre mélangé à chaque affichage, « Autre » toujours en
 *   dernier. Déjà répondu : la carte s'affiche directement en « Merci » avec
 *   le lien « Modifier ».
 * - Endpoint AJAX sapi_source_commande : enregistre la réponse dans la
 *   commande (métas _sapi_source, _sapi_source_autre, _sapi_source_date).
 *   Une modification remplace la réponse précédente.
 * - Admin : « Connu via » dans le bloc Général de la commande (« Pas de réponse »
 *   si le client n'a pas répondu).
 *
 * SÉCURITÉ
 * Paiement en invité : pas de compte, pas de nonce fiable (page de
 * confirmation sans session garantie). La preuve est la clé de commande
 * (wc_order_…), la même que WooCommerce exige pour afficher cette page.
 * Écriture refusée au-delà de 30 jours après la commande.
 * Le slug envoyé est revérifié contre la liste ; le texte « Autre » est
 * nettoyé et tronqué à 200 caractères.
 *
 * GA4
 * Le JS pousse `sapi_connu_via` dans le dataLayer UNIQUEMENT à la première
 * réponse (le serveur renvoie first=true). Une modification ne renvoie rien à
 * GA4, pour ne pas compter deux fois le même client (choix de Robin, 30/11).
 * Le texte libre « Autre » ne part jamais vers GA4 (données personnelles
 * possibles) : seulement le slug « autre ».
 *
 * @package theme-sapi-maison
 */

if (!defined('ABSPATH')) exit;

/** Réponses proposées (slug => libellé), hors « Autre » qui est ajouté en dernier. */
function sapi_source_commande_options() {
  return [
    'instagram'        => 'Instagram',
    'pinterest'        => 'Pinterest',
    'google'           => 'Google',
    'etsy'             => 'Etsy',
    'bouche-a-oreille' => 'Bouche-à-oreille',
    'marche-salon'     => 'Marché / salon',
    'facebook'         => 'Facebook',
    'presse-blog'      => 'Presse / blog',
  ];
}

/** Libellé lisible d'un slug enregistré (admin). */
function sapi_source_commande_label($slug) {
  if ($slug === 'autre') return 'Autre';
  $opts = sapi_source_commande_options();
  return isset($opts[$slug]) ? $opts[$slug] : $slug;
}

/** Vrai si le client a déjà répondu. */
function sapi_source_commande_repondu($order) {
  return $order instanceof WC_Order && (string) $order->get_meta('_sapi_source') !== '';
}

/**
 * Écran d'attente avant le « Merci » (07/12/2026, maquette v2 validée par Robin).
 * Appelé tout en haut de la page de confirmation, seulement si le client n'a
 * pas encore répondu. La question s'affiche seule ; le « Merci » et la page
 * arrivent après une réponse, sur « Passer », ou seuls au bout de 7 s si le
 * client ne touche à rien. Dès qu'il commence à répondre, le minuteur s'arrête.
 *
 * Le script en ligne gère l'affichage ET le délai de 7 s, indépendamment de
 * assets/sapi-source-commande.js : si ce fichier ne charge pas, la page se
 * dévoile quand même. <!--noptimize--> empêche Autoptimize de le déplacer en
 * pied de page (sinon la page clignoterait avant l'écran).
 */
function sapi_source_commande_attente($order) {
  if (!$order instanceof WC_Order || sapi_source_commande_repondu($order)) return;
  ?>
  <div class="sapi-attente-ecran" role="dialog" aria-modal="true" aria-labelledby="source-titre">
    <div class="attente-inner">
      <p class="attente-statut"><span class="attente-points" aria-hidden="true"><span></span><span></span><span></span></span>Votre commande file vers l'atelier…</p>
      <?php sapi_source_commande_carte($order); ?>
      <button type="button" class="attente-passer">Passer</button>
    </div>
    <!--noptimize--><script>
    (function () {
      var s = document.currentScript, o = s && s.closest('.sapi-thankyou-outer');
      if (!o) return;
      var e = s.parentNode;
      o.classList.add('sapi-attente');
      var t = setTimeout(fin, 7000);
      // « Passer » et l'arrêt du minuteur marchent même si le JS du thème
      // n'est pas encore chargé (ou ne charge pas).
      e.addEventListener('click', function (ev) {
        if (ev.target.closest('.attente-passer')) fin();
        else if (ev.target.closest('.source-pill')) clearTimeout(t);
      });
      e.addEventListener('focusin', function (ev) {
        if (ev.target.matches('.source-autre input')) clearTimeout(t);
      });
      // Page du dessous inerte pendant l'attente (clavier, lecteurs d'écran).
      function inerte(on) {
        Array.prototype.forEach.call(o.children, function (c) { if (c !== e) c.inert = on; });
      }
      document.addEventListener('DOMContentLoaded', function () {
        if (o.classList.contains('sapi-attente')) inerte(true);
      });
      function fin() {
        clearTimeout(t);
        if (!o.classList.contains('sapi-attente')) return;
        var c = o.querySelector('.sapi-attente-ecran .thankyou-source');
        var slot = o.querySelector('.thankyou-source-slot');
        if (c && slot) slot.appendChild(c);
        inerte(false);
        o.classList.remove('sapi-attente');
        window.scrollTo(0, 0);
        var h = o.querySelector('.thankyou-hero h1');
        if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
      }
      window.sapiAttente = { fin: fin, stop: function () { clearTimeout(t); } };
    })();
    </script><!--/noptimize-->
  </div>
  <?php
}

/**
 * Emplacement habituel, sous la réassurance. Déjà répondu : la carte
 * (« Merci, c'est noté » + Modifier). Sinon : un emplacement vide où l'écran
 * d'attente dépose la carte quand la page se dévoile.
 */
function sapi_source_commande_render($order) {
  if (!$order instanceof WC_Order) return;
  if (sapi_source_commande_repondu($order)) {
    sapi_source_commande_carte($order);
  } else {
    echo '<div class="thankyou-source-slot"></div>';
  }
}

/** La carte elle-même. */
function sapi_source_commande_carte($order) {
  if (!$order instanceof WC_Order) return;

  $choix = (string) $order->get_meta('_sapi_source');
  $autre = (string) $order->get_meta('_sapi_source_autre');
  $done  = $choix !== '';

  $opts = sapi_source_commande_options();
  $slugs = array_keys($opts);
  shuffle($slugs);
  $slugs[] = 'autre';
  ?>
  <section class="thankyou-source<?php echo $done ? ' done' : ''; ?>"
           aria-labelledby="source-titre"
           data-order-id="<?php echo esc_attr($order->get_id()); ?>"
           data-order-key="<?php echo esc_attr($order->get_order_key()); ?>">
    <h2 id="source-titre">Comment avez-vous connu l'atelier ?</h2>
    <p class="source-sub">Un clic suffit, et ça aide beaucoup Robin.</p>
    <div class="source-pills" role="group" aria-labelledby="source-titre">
      <?php foreach ($slugs as $slug) : ?>
        <button type="button"
                class="source-pill<?php echo $slug === $choix ? ' is-active' : ''; ?>"
                data-source="<?php echo esc_attr($slug); ?>"
                aria-pressed="<?php echo $slug === $choix ? 'true' : 'false'; ?>">
          <?php echo esc_html(sapi_source_commande_label($slug)); ?><span class="jauge" aria-hidden="true"></span>
        </button>
      <?php endforeach; ?>
    </div>
    <div class="source-autre<?php echo $choix === 'autre' ? ' open' : ''; ?>">
      <input type="text" maxlength="200" placeholder="Dites-nous en deux mots…" aria-label="Précisez"
             value="<?php echo esc_attr($autre); ?>">
      <button type="button" class="source-autre-ok">Envoyer</button>
    </div>
    <p class="source-erreur" role="alert" hidden>Oups, la réponse n'est pas partie. Vous pouvez réessayer.</p>
    <p class="source-merci" aria-live="polite">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>Merci, c'est noté !<button type="button" class="source-modifier">Modifier</button>
    </p>
  </section>
  <?php
}

/** Endpoint AJAX (invités compris). */
function sapi_ajax_source_commande() {
  $order_id = isset($_POST['order_id']) ? absint($_POST['order_id']) : 0;
  $key      = isset($_POST['order_key']) ? sanitize_text_field(wp_unslash($_POST['order_key'])) : '';
  $slug     = isset($_POST['source']) ? sanitize_key(wp_unslash($_POST['source'])) : '';

  $order = $order_id ? wc_get_order($order_id) : false;
  if (!$order || $key === '' || !$order->key_is_valid($key)) {
    wp_send_json_error(['reason' => 'order'], 403);
  }
  // Durcissement : plus de réponse au-delà de 30 jours après la commande
  $created = $order->get_date_created();
  if ($created && $created->getTimestamp() < time() - 30 * DAY_IN_SECONDS) {
    wp_send_json_error(['reason' => 'age'], 403);
  }
  if ($order->has_status('failed')) {
    wp_send_json_error(['reason' => 'status'], 400);
  }
  if ($slug !== 'autre' && !array_key_exists($slug, sapi_source_commande_options())) {
    wp_send_json_error(['reason' => 'source'], 400);
  }

  $autre = '';
  if ($slug === 'autre' && isset($_POST['autre'])) {
    $autre = mb_substr(sanitize_text_field(wp_unslash($_POST['autre'])), 0, 200);
  }

  $first = (string) $order->get_meta('_sapi_source') === '';

  $order->update_meta_data('_sapi_source', $slug);
  if ($autre !== '') {
    $order->update_meta_data('_sapi_source_autre', $autre);
  } else {
    $order->delete_meta_data('_sapi_source_autre');
  }
  $order->update_meta_data('_sapi_source_date', current_time('mysql'));
  $order->save();

  wp_send_json_success([
    'first'          => $first,
    'transaction_id' => (string) $order->get_order_number(),
  ]);
}
add_action('wp_ajax_sapi_source_commande', 'sapi_ajax_source_commande');
add_action('wp_ajax_nopriv_sapi_source_commande', 'sapi_ajax_source_commande');

/** JS, sur la page de confirmation seulement. */
function sapi_source_commande_enqueue() {
  if (!function_exists('is_wc_endpoint_url') || !is_wc_endpoint_url('order-received')) return;
  $path = get_template_directory() . '/assets/sapi-source-commande.js';
  if (!file_exists($path)) return;
  wp_enqueue_script('sapi-source-commande', get_template_directory_uri() . '/assets/sapi-source-commande.js', [], filemtime($path), true);
  wp_localize_script('sapi-source-commande', 'sapiSourceCommande', [
    'ajaxUrl' => admin_url('admin-ajax.php'),
  ]);
}
add_action('wp_enqueue_scripts', 'sapi_source_commande_enqueue');

/** Admin : « Connu via » dans le bloc Général de la commande (HPOS compatible). */
function sapi_source_commande_admin($order) {
  if (!$order instanceof WC_Order) return;
  $slug = (string) $order->get_meta('_sapi_source');
  if ($slug === '') {
    // Seulement pour les commandes passées sur le site depuis la mise en ligne
    // du questionnaire (30/11/2026) : les autres n'ont jamais pu répondre.
    $created = $order->get_date_created();
    $via = $order->get_created_via();
    if (!$created || $created->getTimestamp() < (new DateTime('2026-11-30 00:00:00', wp_timezone()))->getTimestamp()) return;
    if (!in_array($via, ['checkout', 'store-api'], true)) return;
    echo '<p class="form-field form-field-wide"><strong>Connu via :</strong> <em>Pas de réponse</em></p>';
    return;
  }
  $txt = sapi_source_commande_label($slug);
  $autre = (string) $order->get_meta('_sapi_source_autre');
  if ($autre !== '') $txt .= ' : ' . $autre;
  echo '<p class="form-field form-field-wide"><strong>Connu via :</strong> ' . esc_html($txt) . '</p>';
}
add_action('woocommerce_admin_order_data_after_order_details', 'sapi_source_commande_admin');
