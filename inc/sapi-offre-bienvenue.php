<?php
/**
 * Offre de bienvenue « −10 % contre un email » (18/12/2026)
 * =========================================================
 * Remplace l'écran −10 % de la popup cookies. L'offre vit à deux endroits :
 *  - fiche produit, sous « Ajouter au panier » : carte repliée, le champ email
 *    s'ouvre au clic (sapi_offre_bienvenue_render(), appelée par
 *    woocommerce/single-product.php ; jamais sur la carte cadeau) ;
 *  - accueil, bloc newsletter : une ligne de texte (front-page.php).
 *
 * Après l'envoi, le navigateur pose deux cookies :
 *  - sapi_pending_coupon : lu par sapi_auto_apply_welcome_coupon() (functions.php),
 *    qui applique BIENVENUE10 au panier. La remise elle-même se règle dans WooCommerce.
 *  - sapi_offre_prise : masque la carte pour les personnes déjà inscrites.
 *
 * Brevo : liste #6 Newsletter, SOURCE = ficheproduit. Cette valeur fait partie de
 * celles qui déclenchent l'email du code dans l'automatisation « Message de bienvenue ».
 * Toute nouvelle valeur devrait d'abord y être ajoutée, sinon l'email ne part pas.
 *
 * Mesure : le snippet « Sapi Trafic » observe les éléments [data-sapi-offre]
 * et l'événement « sapi:offre » (ouverte / envoyee).
 */

defined('ABSPATH') || exit;

function sapi_offre_bienvenue_render() {
  ?>
  <div class="offre-bienvenue" data-offre-bienvenue data-sapi-offre="fiche" hidden>
    <button type="button" class="offre-bienvenue__ouvrir" data-offre-ouvrir aria-expanded="false" aria-controls="offre-bienvenue-form">
      <span class="offre-bienvenue__taux">−10%</span>
      <span class="offre-bienvenue__texte">sur votre première commande</span>
      <span class="offre-bienvenue__cta">En profiter</span>
    </button>

    <form class="offre-bienvenue__form" id="offre-bienvenue-form" data-offre-form novalidate hidden>
      <div class="offre-bienvenue__intro">
        <span class="offre-bienvenue__taux" aria-hidden="true">−10%</span>
        <label for="offre-bienvenue-email">Laissez-moi votre email, la réduction s'appliquera toute seule au panier.</label>
      </div>
      <div style="display:none;" aria-hidden="true"><input type="text" name="website" tabindex="-1" autocomplete="off"></div>
      <div class="offre-bienvenue__ligne">
        <input type="email" id="offre-bienvenue-email" name="email" placeholder="votre@email.fr" autocomplete="email" required aria-describedby="offre-bienvenue-erreur">
        <button type="submit" class="offre-bienvenue__cta">C'est parti</button>
      </div>
      <p class="offre-bienvenue__erreur" id="offre-bienvenue-erreur" role="alert"></p>
      <p class="offre-bienvenue__legal">Vous recevrez aussi les nouvelles de l'atelier. Désinscription en un clic.</p>
    </form>

    <p class="offre-bienvenue__merci" data-offre-merci role="status" tabindex="-1" hidden>
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>
      <span><strong>C'est noté !</strong> Vos 10 % s'appliqueront dès l'ajout au panier.</span>
    </p>
  </div>
  <?php
}

add_action('wp_enqueue_scripts', function () {
  if (!function_exists('is_product') || !is_product()) return;
  $path = get_template_directory() . '/assets/sapi-offre-bienvenue.js';
  if (!file_exists($path)) return;
  wp_enqueue_script('sapi-offre-bienvenue', get_template_directory_uri() . '/assets/sapi-offre-bienvenue.js', [], filemtime($path), true);
  wp_localize_script('sapi-offre-bienvenue', 'sapiOffreBienvenue', ['ajaxUrl' => admin_url('admin-ajax.php')]);
});

/* Pas de nonce : la fiche produit est servie par le cache, un jeton périmé
   refuserait de vraies personnes, et il n'arrête aucun robot (il se lit dans la
   page). Protections : piège à robots, délai de saisie, 5 envois par heure. */
add_action('wp_ajax_nopriv_sapi_offre_bienvenue', 'sapi_offre_bienvenue_inscrire');
add_action('wp_ajax_sapi_offre_bienvenue', 'sapi_offre_bienvenue_inscrire');
function sapi_offre_bienvenue_inscrire() {
  $delai = isset($_POST['delai_ms']) ? (int) $_POST['delai_ms'] : -1;
  if (!empty($_POST['website']) || $delai < 2000) {
    wp_send_json_error(['message' => 'spam'], 400);
  }

  // L'adresse est vérifiée avant de consommer le quota : une faute de frappe ne compte pas.
  $email = isset($_POST['email']) ? sanitize_email(wp_unslash($_POST['email'])) : '';
  if (!is_email($email)) {
    wp_send_json_error(['message' => 'invalid_email'], 400);
  }
  if (!sapi_check_form_rate_limit('offre_bienvenue')) {
    wp_send_json_error(['message' => 'rate_limited'], 429);
  }

  $api_key = sapi_get_brevo_api_key();
  if (empty($api_key)) {
    error_log('[sapi-offre-bienvenue] Clé API Brevo introuvable.');
    wp_send_json_error(['message' => 'no_api_key'], 500);
  }

  $response = wp_remote_post('https://api.brevo.com/v3/contacts', [
    'timeout' => 10,
    'headers' => [
      'accept'       => 'application/json',
      'content-type' => 'application/json',
      'api-key'      => $api_key,
    ],
    // ⚠️ Seul l'attribut SOURCE : un attribut inconnu de Brevo fait rejeter tout le contact.
    'body' => wp_json_encode([
      'email'         => $email,
      'listIds'       => [6],
      'updateEnabled' => true,
      'attributes'    => ['SOURCE' => 'ficheproduit'],
    ]),
  ]);

  $code = is_wp_error($response) ? 0 : (int) wp_remote_retrieve_response_code($response);
  if ($code >= 200 && $code < 300) {
    wp_send_json_success();
  }

  error_log('[sapi-offre-bienvenue] Échec Brevo (' . $code . ') : ' . (is_wp_error($response) ? $response->get_error_message() : wp_remote_retrieve_body($response)));
  wp_send_json_error(['message' => 'brevo_error'], 502);
}
