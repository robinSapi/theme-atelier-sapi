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

/**
 * Picto au trait de chaque réponse (couleur du texte). Instagram et Facebook
 * reprennent les icônes du bas de la page ; Pinterest = une épingle, Google =
 * une loupe, Etsy = un sac de boutique : pictos génériques, pas les logos.
 */
function sapi_source_commande_icone($slug) {
  $p = [
    'instagram'        => '<rect x="2" y="2" width="20" height="20" rx="5" ry="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/>',
    'facebook'         => '<path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/>',
    'pinterest'        => '<path d="M9 3h6l-1 6 3 3v2H7v-2l3-3z"/><line x1="12" y1="14" x2="12" y2="21"/>',
    'google'           => '<circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
    'etsy'             => '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/>',
    'bouche-a-oreille' => '<path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 8.6 8.6 0 0 1-3.8-.9L3 21l1.9-5.2A8.4 8.4 0 0 1 12 3a8.4 8.4 0 0 1 9 8.5z"/>',
    'marche-salon'     => '<path d="M3 9 5 4h14l2 5"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M5 12v8h14v-8"/>',
    'presse-blog'      => '<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="7" y1="9" x2="17" y2="9"/><line x1="7" y1="13" x2="17" y2="13"/><line x1="7" y1="17" x2="13" y2="17"/>',
    'autre'            => '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  ];
  if (!isset($p[$slug])) return '';
  return '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' . $p[$slug] . '</svg>';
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
 * arrivent après une réponse, sur « Passer », ou seuls au bout de 9 s si le
 * client ne touche à rien. Dès qu'il commence à répondre, le minuteur s'arrête.
 * Sans réponse, la question glisse de l'écran jusqu'à sa place dans la page
 * (maquette v3, 07/12/2026) ; avec réponse, elle s'efface avec l'écran et
 * n'apparaît plus dans la page.
 *
 * Le script en ligne gère l'affichage ET le délai de 9 s, indépendamment de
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
      var carte = e.querySelector('.thankyou-source');
      var cle = 'sapiAttente-' + (carte ? carte.getAttribute('data-order-key') : '');
      var vu = false;
      try { vu = sessionStorage.getItem(cle) === '1'; } catch (x) {}
      if (vu) {
        // Écran déjà vu dans cette session (rechargement, retour) : la question va
        // directement à sa place, sans écran ni attente.
        document.addEventListener('DOMContentLoaded', function () {
          var slot = o.querySelector('.thankyou-source-slot');
          if (carte && slot) { carte.classList.add('depuis-attente'); slot.appendChild(carte); }
        });
        return;
      }
      o.classList.add('sapi-attente');
      var t = setTimeout(fin, 9000);
      // « Passer » et l'arrêt du minuteur marchent même si le JS du thème
      // n'est pas encore chargé (ou ne charge pas).
      e.addEventListener('click', function (ev) {
        if (ev.target.closest('.attente-passer')) fin();
        // Minuteur arrêté seulement si le JS du thème est là pour enregistrer la réponse.
        else if (window.sapiSourceCommande && ev.target.closest('.source-pill')) clearTimeout(t);
      });
      e.addEventListener('focusin', function (ev) {
        if (window.sapiSourceCommande && ev.target.matches('.source-autre input')) clearTimeout(t);
      });
      document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') fin(); });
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
        try { sessionStorage.setItem(cle, '1'); } catch (x) {}
        e.removeAttribute('role');
        e.removeAttribute('aria-modal');
        window.scrollTo(0, 0);
        var c = o.querySelector('.sapi-attente-ecran .thankyou-source');
        var slot = o.querySelector('.thankyou-source-slot');
        inerte(false);
        // L'écran reste affiché le temps de s'effacer (.sapi-attente-sortie).
        o.classList.add('sapi-attente-sortie');
        o.classList.remove('sapi-attente');
        setTimeout(function () { o.classList.remove('sapi-attente-sortie'); }, 600);
        // Pas encore répondu : la question glisse jusqu'à sa place dans la page.
        // Déjà répondu : elle reste dans l'écran et s'efface avec lui.
        if (c && slot && !c.classList.contains('done')) {
          var avant = c.getBoundingClientRect();
          // Bloc vide à sa place : le texte d'attente et « Passer » ne sautent pas pendant le fondu.
          var vide = document.createElement('div');
          vide.style.height = avant.height + 'px';
          c.parentNode.insertBefore(vide, c);
          c.classList.add('depuis-attente');
          slot.appendChild(c);
          var calme = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          if (!calme) {
            var apres = c.getBoundingClientRect();
            c.style.position = 'relative';
            c.style.zIndex = '100001'; // au-dessus de l'écran, le temps du glissement
            c.style.transition = 'none';
            c.style.transform = 'translate(' + (avant.left - apres.left) + 'px,' + (avant.top - apres.top) + 'px)';
            c.getBoundingClientRect();
            c.style.transition = 'transform .8s cubic-bezier(.2,.8,.2,1)';
            c.style.transform = 'none';
            setTimeout(function () { c.style.transition = ''; c.style.transform = ''; c.style.position = ''; c.style.zIndex = ''; }, 900);
          }
        }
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
 * Emplacement habituel, sous la réassurance. Déjà répondu : rien (choix de
 * Robin, 07/12/2026). Sinon : un emplacement vide où l'écran d'attente dépose
 * la question quand la page se dévoile.
 */
function sapi_source_commande_render($order) {
  if (!$order instanceof WC_Order) return;
  if (!sapi_source_commande_repondu($order)) {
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
          <?php echo sapi_source_commande_icone($slug); // SVG fixe, défini ci-dessus ?><span><?php echo esc_html(sapi_source_commande_label($slug)); ?></span><span class="jauge" aria-hidden="true"></span>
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
