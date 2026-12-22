<?php
/**
 * « Mon compte » : l'espace client, sans mot de passe (22/12/2026)
 *
 * POUR LE CLIENT
 * - Il commande : son navigateur retient la commande 6 mois (cookie « sapi_suivi »).
 *   Il revient, clique sur « Mon compte » et la retrouve, sans rien taper.
 * - Il change d'appareil : il tape son e-mail, reçoit un code à 6 chiffres, le saisit,
 *   et retrouve toutes les commandes passées avec cette adresse. Il reste connecté 6 mois.
 *
 * LA PAGE
 * La page « Mon compte » de WooCommerce, avec le shortcode [sapi_mon_compte]. L'ancienne page
 * « Suivre ma commande » y renvoie (liens des e-mails déjà partis compris). Tant que la page
 * « Mon compte » ne contient pas le shortcode, l'ancienne page affiche le même espace.
 * L'affichage d'une commande et ses étapes restent dans inc/sapi-suivi-commande.php.
 *
 * QUAND LE COMPTE WORDPRESS EST CRÉÉ
 * Au premier code validé (rôle Client), jamais au paiement : payer ne prouve pas qu'on possède
 * l'adresse tapée. Avant cela, le navigateur ne montre que les commandes passées ou ouvertes
 * avec lui.
 *
 * SÉCURITÉ
 * - Code : 10 minutes, une seule utilisation, 5 essais, valable seulement dans le navigateur
 *   qui l'a demandé (cookie « sapi_code »). Seule son empreinte est gardée.
 * - Demandes limitées : 5 par adresse et par heure, 10 par IP par quart d'heure, 100 envois
 *   en tout par heure (noté dans WooCommerce > État > Journaux, « sapi-compte »). Hors panne,
 *   la page affiche la même chose, que l'adresse ait des commandes ou non.
 * - Les commandes d'une adresse ne s'affichent que si cette adresse a été confirmée par un code
 *   (méta _sapi_email_verifie). L'e-mail du compte ne suffit pas : il peut être modifié sans preuve.
 * - Les comptes de l'équipe (admin, gestion de boutique) ne sont jamais connectés par code : le
 *   navigateur retient seulement leurs commandes, comme pour une commande qui vient d'être passée.
 *
 * SOUS CHAQUE COMMANDE
 * Demander une facture, écrire à Robin (ticket dans le hub, e-mail d'alerte à Robin et note
 * privée sur la commande : inc/sapi-compte-echanges.php), recevoir la newsletter (Brevo #6).
 *
 * L'E-MAIL DU CODE se règle dans WooCommerce > Réglages > E-mails > « Code de connexion ».
 *
 * @package theme-sapi-maison
 */

if (!defined('ABSPATH')) exit;

require_once get_template_directory() . '/inc/sapi-compte-echanges.php';

const SAPI_COMPTE_DUREE = 180 * DAY_IN_SECONDS;      // client reconnu : 6 mois, relancés à la visite
const SAPI_COMPTE_CODE_COOKIE = 'sapi_code';
const SAPI_COMPTE_CODE_DUREE = 10 * MINUTE_IN_SECONDS;
const SAPI_COMPTE_CODE_ESSAIS = 5;

// ── La page ────────────────────────────────────────────────────────────────

/** Adresse de la page « Mon compte » ('' tant qu'elle ne contient pas [sapi_mon_compte]). */
function sapi_compte_page_url() {
  static $url = null;
  if ($url !== null) return $url;
  $id = function_exists('wc_get_page_id') ? (int) wc_get_page_id('myaccount') : 0;
  $page = $id > 0 ? get_post($id) : null;   // get_post(0) renverrait la page affichée
  $ok = $page && $page->post_type === 'page' && $page->post_status === 'publish' && has_shortcode((string) $page->post_content, 'sapi_mon_compte');
  return $url = $ok ? get_permalink($page) : '';
}

/** Redirection dans l'espace client. */
function sapi_compte_aller($args = []) {
  wp_safe_redirect(add_query_arg($args, sapi_suivi_page_url() ?: home_url('/')));
  exit;
}

/** Compte de l'équipe (jamais connecté par code) ? */
function sapi_compte_est_equipe($user) {
  return user_can($user, 'edit_posts') || user_can($user, 'manage_woocommerce') || user_can($user, 'manage_options');
}

// Tout se traite avant l'affichage, puis on redirige : recharger la page ne renvoie rien.
add_action('template_redirect', function () {
  if (!sapi_suivi_is_page()) return;
  if (!defined('DONOTCACHEPAGE')) define('DONOTCACHEPAGE', true);
  nocache_headers();

  // Lien des e-mails : la clé ouvre la commande, puis disparaît de l'adresse
  if (isset($_GET['cle'])) {
    $order = sapi_suivi_get_order(isset($_GET['commande']) ? absint(wp_unslash($_GET['commande'])) : 0);
    $key = sanitize_text_field(wp_unslash($_GET['cle']));
    if ($order && $key !== '' && hash_equals((string) $order->get_order_key(), $key)) {
      sapi_suivi_retenir([$order]);
      sapi_compte_aller(['commande' => $order->get_id()]);
    }
    sapi_compte_aller(['compte' => 'lien']);
  }

  // Ancienne page « Suivre ma commande » : tout se passe dans « Mon compte »
  $compte = sapi_compte_page_url();
  if ($compte !== '' && !is_page(wc_get_page_id('myaccount'))) {
    sapi_compte_aller(isset($_GET['commande']) ? ['commande' => absint(wp_unslash($_GET['commande']))] : []);
  }

  if (($_SERVER['REQUEST_METHOD'] ?? '') === 'POST' && isset($_POST['sapi_compte_action'])) {
    $action = sanitize_key(wp_unslash($_POST['sapi_compte_action']));
    if ($action === 'demander') sapi_compte_demander_code();
    if ($action === 'valider') sapi_compte_valider_code();
    if (in_array($action, ['facture', 'message', 'newsletter'], true)) sapi_compte_action_commande($action);
    if ($action === 'sortir') {
      sapi_suivi_retenir([], true);
      sapi_compte_code_cookie('');
      if (is_user_logged_in()) wp_logout();
      sapi_compte_aller();
    }
    sapi_compte_aller();
  }

  // Chaque visite relance les 6 mois du navigateur
  $orders = sapi_suivi_cookie_orders();
  if ($orders) sapi_suivi_retenir($orders, true);
});

// Page de confirmation : le navigateur qui vient de payer retient la commande.
add_action('template_redirect', function () {
  if (!function_exists('is_wc_endpoint_url') || !is_wc_endpoint_url('order-received')) return;
  $order = sapi_suivi_get_order(absint(get_query_var('order-received')));
  $key = isset($_GET['key']) ? sanitize_text_field(wp_unslash($_GET['key'])) : '';
  if (!$order || $key === '' || $order->has_status('failed') || !hash_equals((string) $order->get_order_key(), $key)) return;
  sapi_suivi_retenir([$order]);
}, 5);

// ── Le code par e-mail ─────────────────────────────────────────────────────

/** Pose (ou efface, avec '') le cookie de la demande de code en cours. */
function sapi_compte_code_cookie($id) {
  setcookie(SAPI_COMPTE_CODE_COOKIE, $id, [
    'expires' => $id === '' ? time() - DAY_IN_SECONDS : time() + SAPI_COMPTE_CODE_DUREE,
    'path' => COOKIEPATH ?: '/', 'domain' => COOKIE_DOMAIN ?: '',
    'secure' => is_ssl(), 'httponly' => true, 'samesite' => 'Lax',
  ]);
}

/** Demande de code en cours dans ce navigateur : ['id', 'email', 'hash', 'fin'], ou null. */
function sapi_compte_code_en_cours() {
  $id = isset($_COOKIE[SAPI_COMPTE_CODE_COOKIE]) ? (string) wp_unslash($_COOKIE[SAPI_COMPTE_CODE_COOKIE]) : '';
  if (!preg_match('/^[a-f0-9]{32}$/', $id)) return null;
  $d = get_transient('sapi_code_' . $id);
  return is_array($d) && $d['fin'] > time() ? $d + ['id' => $id] : null;
}

function sapi_compte_demander_code() {
  $email = strtolower(trim(sanitize_email(wp_unslash($_POST['sapi_email'] ?? ''))));
  if (!is_email($email)) sapi_compte_aller(['compte' => 'email']);

  $trop = sapi_suivi_incr('code_' . sapi_suivi_ip_key(), 15 * MINUTE_IN_SECONDS) > 10;
  $trop = $trop || sapi_suivi_incr('code_mail_' . md5($email), HOUR_IN_SECONDS) > 5;
  if ($trop) sapi_compte_aller(['compte' => 'trop']);

  $id = bin2hex(random_bytes(16));
  $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
  $connue = (bool) sapi_compte_commandes_de([$email], 1);
  if (!$connue && ($user = get_user_by('email', $email)) && !sapi_compte_est_equipe($user)) {
    $connue = (bool) sapi_compte_commandes_de([$user->ID], 1);   // compte dont les commandes portent une autre adresse
  }
  // Limite générale, sur les seuls vrais envois : des adresses au hasard ne bloquent pas les clients
  if ($connue && sapi_suivi_incr('code_tous', HOUR_IN_SECONDS) > 100) {
    wc_get_logger()->warning('Plus de 100 codes demandés en une heure : envois suspendus.', ['source' => 'sapi-compte']);
    sapi_compte_aller(['compte' => 'trop']);
  }
  // Adresse sans commande : même réponse à l'écran, mais aucun e-mail et aucun code valable
  set_transient('sapi_code_' . $id, [
    'email' => $email, 'hash' => $connue ? wp_hash($id . '|' . $code) : '', 'fin' => time() + SAPI_COMPTE_CODE_DUREE,
  ], SAPI_COMPTE_CODE_DUREE);

  if ($connue) {
    $emails = WC()->mailer()->get_emails();
    $mail = $emails['Sapi_Email_Code'] ?? null;
    if (!$mail || !$mail->trigger($email, $code)) {
      delete_transient('sapi_code_' . $id);
      wc_get_logger()->error('E-mail du code de connexion non envoyé.', ['source' => 'sapi-compte']);
      sapi_compte_aller(['compte' => 'envoi']);
    }
  }
  sapi_compte_code_cookie($id);
  sapi_compte_aller(['etape' => 'code']);
}

function sapi_compte_valider_code() {
  $d = sapi_compte_code_en_cours();
  if (!$d) sapi_compte_aller(['compte' => 'expire']);
  // L'essai est compté avant d'être vérifié : deux envois simultanés ne contournent pas la limite
  if (sapi_suivi_incr('code_essai_' . $d['id'], SAPI_COMPTE_CODE_DUREE) > SAPI_COMPTE_CODE_ESSAIS) {
    delete_transient('sapi_code_' . $d['id']);
    sapi_compte_code_cookie('');
    sapi_compte_aller(['compte' => 'expire']);
  }
  $code = preg_replace('/\D+/', '', (string) wp_unslash($_POST['sapi_code'] ?? ''));
  if ($d['hash'] === '' || strlen($code) !== 6 || !hash_equals($d['hash'], wp_hash($d['id'] . '|' . $code))) {
    sapi_compte_aller(['etape' => 'code', 'compte' => 'code']);
  }
  delete_transient('sapi_code_' . $d['id']);
  sapi_compte_code_cookie('');
  if (!sapi_compte_connecter($d['email'])) sapi_compte_aller(['compte' => 'envoi']);
  sapi_compte_aller();
}

/** Adresse confirmée par un code : connecte son compte, créé au besoin. */
function sapi_compte_connecter($email) {
  $orders = sapi_compte_commandes_de([$email], 10);
  $user = get_user_by('email', $email);

  if ($user && sapi_compte_est_equipe($user)) {
    sapi_suivi_retenir($orders);
    return true;
  }
  if (!$user) {
    $last = $orders ? reset($orders) : null;
    $id = wp_insert_user([
      'user_login' => 'client-' . strtolower(wp_generate_password(12, false)),
      'user_pass'  => wp_generate_password(32),
      'user_email' => $email,
      'first_name' => $last ? $last->get_billing_first_name() : '',
      'last_name'  => $last ? $last->get_billing_last_name() : '',
      'display_name' => ($last ? $last->get_billing_first_name() : '') ?: 'Client',
      'role'       => 'customer',
    ]);
    if (is_wp_error($id)) {
      wc_get_logger()->error('Compte client non créé : ' . $id->get_error_message(), ['source' => 'sapi-compte']);
      return false;
    }
    $user = get_user_by('id', $id);
  } elseif (get_user_meta($user->ID, '_sapi_email_verifie', true) !== $email) {
    // Compte existant dont l'adresse n'avait jamais été prouvée : on ferme les accès d'avant
    WP_Session_Tokens::get_instance($user->ID)->destroy_all();
    wp_set_password(wp_generate_password(32), $user->ID);
  }
  update_user_meta($user->ID, '_sapi_email_verifie', $email);
  wc_set_customer_auth_cookie($user->ID);
  return true;
}

// ── Actions sous une commande ──────────────────────────────────────────────

/** Facture, message ou newsletter, pour une commande visible dans ce navigateur. */
function sapi_compte_action_commande($action) {
  $id = absint(wp_unslash($_POST['commande'] ?? 0));
  $order = sapi_compte_commandes()[$id] ?? null;
  if (!$order) sapi_compte_aller(['compte' => 'perdu']);
  $retour = function ($suite) use ($id) { sapi_compte_aller(['commande' => $id, 'suite' => $suite]); };
  if (!wp_verify_nonce(sanitize_text_field(wp_unslash($_POST['_wpnonce'] ?? '')), 'sapi_compte')) $retour('expire');

  // Double clic, page renvoyée : la même demande n'est traitée qu'une fois (le second clic attend le premier)
  $uid = (string) wp_unslash($_POST['demande'] ?? '');
  if (!preg_match('/^[a-f0-9]{32}$/', $uid)) $uid = bin2hex(random_bytes(16));
  sapi_echanges_verrou($order);
  if (get_transient('sapi_demande_' . $uid)) $retour($action);

  $texte = $action === 'message' ? trim(sanitize_textarea_field(wp_unslash($_POST['sapi_message'] ?? ''))) : '';
  if ($action === 'message' && $texte === '') $retour('vide');
  if ($action === 'facture' && (!$order->get_date_paid() || $order->get_meta('_sapi_facture_demandee'))) $retour('');
  if (sapi_suivi_incr('action_' . $id, HOUR_IN_SECONDS) > 8 || sapi_suivi_incr('action_' . sapi_suivi_ip_key(), HOUR_IN_SECONDS) > 15) $retour('trop');

  if ($action === 'newsletter') $retour(sapi_compte_inscrire_newsletter($order));

  $num = $order->get_order_number();
  $nom = trim($order->get_formatted_billing_full_name());
  $texte = mb_substr(str_replace("\r\n", "\n", $texte), 0, 3000);
  $facture = $action === 'facture';
  $sujet = $facture ? '[Facture] Commande #' . $num . ' : ' . $nom : '[Commande #' . $num . '] Message de ' . $nom;
  // Le hub d'abord : l'e-mail dit à Robin où répondre
  $hub = sapi_echanges_envoyer($order, $action, $uid, $texte);
  $corps = ($facture ? "Le client demande la facture de sa commande." : $texte) . "\n\n"
    . "Commande #" . $num . "\nClient : " . $nom . "\nE-mail : " . $order->get_billing_email()
    . "\nTotal : " . html_entity_decode(wp_strip_all_tags($order->get_formatted_order_total('', false)), ENT_QUOTES, 'UTF-8')
    . "\n" . $order->get_edit_order_url() . "\n\n" . ($hub
      ? ($facture ? 'À traiter dans le hub, Commandes › Demandes : ' : 'Répondre depuis le hub, Commandes › Demandes, pour que le client garde la conversation dans « Mon compte » : ') . sapi_suivi_hub_url()
      : "Cette demande n'est pas encore arrivée dans le hub (commande trop récente, trop ancienne, ou hub injoignable). Répondre à cet e-mail écrit directement au client.");
  $test = !sapi_echanges_actifs();   // site de test : jamais de réponse possible à un vrai client
  $ok = wp_mail('robin@atelier-sapi.fr', ($test ? '[TEST] ' : '') . $sujet, $test ? 'Envoyé depuis le site de test, ne pas répondre.' . "\n\n" . $corps : $corps, [
    'Content-Type: text/plain; charset=UTF-8',
    'Reply-To: ' . ($test ? 'robin@atelier-sapi.fr' : $order->get_billing_email()),
    'X-Sapi-Origine: Page « Mon compte » (' . ($facture ? 'demande de facture' : 'message') . ')',
  ]);
  if (!$ok) {
    wc_get_logger()->error('E-mail à Robin non envoyé (' . $action . ', commande #' . $num . ').', ['source' => 'sapi-compte']);
    if (!$hub) {   // ni hub ni e-mail : rien n'est parti, le client peut recommencer
      sapi_echanges_annuler_derniere($order);
      $retour('echec');
    }
  }
  set_transient('sapi_demande_' . $uid, 1, DAY_IN_SECONDS);
  if ($facture) {
    $order->update_meta_data('_sapi_facture_demandee', current_time('Y-m-d'));
    $order->save();
  }
  $order->add_order_note($facture ? 'Le client a demandé sa facture depuis « Mon compte ».' : "Message du client depuis « Mon compte » :\n" . esc_html($texte));
  $retour($action);
}

/** Inscrit l'adresse de la commande à la newsletter ; renvoie le message à afficher. */
function sapi_compte_inscrire_newsletter($order) {
  $email = strtolower(trim((string) $order->get_billing_email()));
  $key = function_exists('sapi_get_brevo_api_key') ? sapi_get_brevo_api_key() : null;
  $echec = function ($quoi) { wc_get_logger()->error('Newsletter : ' . $quoi, ['source' => 'sapi-compte']); return 'echec'; };
  if (!$key || !is_email($email)) return $echec('clé Brevo ou adresse absente.');
  $http = ['timeout' => 10, 'headers' => ['accept' => 'application/json', 'content-type' => 'application/json', 'api-key' => $key]];

  $r = wp_remote_get('https://api.brevo.com/v3/contacts/' . rawurlencode($email), $http);
  $code = is_wp_error($r) ? 0 : (int) wp_remote_retrieve_response_code($r);
  if ($code !== 200 && $code !== 404) return $echec('contact illisible (' . $code . ').');
  $c = $code === 200 ? (array) json_decode((string) wp_remote_retrieve_body($r), true) : [];
  if (!empty($c['emailBlacklisted'])) {
    // Bloqué ET dans la liste #11 : c'est Brevo qui a bloqué l'acheteur après sa commande, pas
    // le client (voir le snippet « Brevo - Sync commandes »). Sinon, vraie désinscription :
    // seul le propriétaire de l'adresse, confirmée par un code, peut revenir dessus.
    $auto = in_array(11, array_map('intval', (array) ($c['listIds'] ?? [])), true) && empty($c['statistics']['hardBounces']);
    $confirmee = is_user_logged_in() && get_user_meta(get_current_user_id(), '_sapi_email_verifie', true) === $email;
    if (!$auto && !$confirmee) return 'desinscrit';
    if (!function_exists('sapi_brevo_unblock_contact') || !sapi_brevo_unblock_contact($email, '[sapi-compte]')) return $echec('déblocage impossible.');
  }
  // ⚠️ Seul l'attribut SOURCE : un attribut inconnu de Brevo fait rejeter tout le contact.
  $corps = ['email' => $email, 'listIds' => [6], 'updateEnabled' => true, 'attributes' => ['SOURCE' => 'moncompte']];
  $r = wp_remote_post('https://api.brevo.com/v3/contacts', $http + ['body' => wp_json_encode($corps)]);
  $code = is_wp_error($r) ? 0 : (int) wp_remote_retrieve_response_code($r);
  if ($code < 200 || $code >= 300) return $echec('inscription refusée (' . $code . ').');
  // Mêmes métas que la case du paiement : déjà inscrit, déjà transmis à Brevo
  $order->update_meta_data('_sapi_newsletter_optin', 'yes');
  $order->update_meta_data('_sapi_newsletter_brevo_synced', 'yes');
  $order->save();
  // Clic juste après l'achat : Brevo peut encore bloquer l'adresse, le snippet repasse derrière
  if (function_exists('sapi_brevo_schedule_newsletter_recheck')) sapi_brevo_schedule_newsletter_recheck($order->get_id());
  return 'newsletter';
}

// ── Connexion gardée 6 mois (clients seulement) ────────────────────────────
add_filter('auth_cookie_expiration', function ($length, $user_id, $remember) {
  return $remember && !sapi_compte_est_equipe($user_id) ? SAPI_COMPTE_DUREE : $length;
}, 10, 3);

// À la visite, la même session repart pour 6 mois (au plus une fois par semaine).
add_action('template_redirect', function () {
  if (!is_user_logged_in()) return;
  $id = get_current_user_id();
  if (sapi_compte_est_equipe($id)) return;
  $cookie = wp_parse_auth_cookie('', 'logged_in');
  $token = wp_get_session_token();
  if (!$cookie || $token === '') return;
  $reste = (int) $cookie['expiration'] - time();
  // Moins de 3 jours : connexion courte (sans « Se souvenir de moi »), on ne l'allonge pas
  if ($reste < 3 * DAY_IN_SECONDS || $reste > SAPI_COMPTE_DUREE - WEEK_IN_SECONDS) return;
  $sessions = WP_Session_Tokens::get_instance($id);
  $session = $sessions->get($token);
  if (!$session) return;
  $session['expiration'] = time() + SAPI_COMPTE_DUREE;
  $sessions->update($token, $session);
  wp_set_auth_cookie($id, true, '', $token);
}, 6);

// ── Payer et voir sa confirmation sans être connecté ───────────────────────
// WooCommerce demande un mot de passe pour les commandes liées à un compte ; nos clients n'en
// ont pas. La clé de la commande, présente dans le lien, suffit, comme pour un invité (et
// WooCommerce garde sa vérification par e-mail).
add_filter('woocommerce_order_received_verify_known_shoppers', '__return_false');
add_filter('user_has_cap', function ($caps, $cap, $args) {
  if (($args[0] ?? '') !== 'pay_for_order' || is_user_logged_in() || empty($args[2]) || empty($_GET['key'])) return $caps;
  $order = wc_get_order($args[2]);
  $key = sanitize_text_field(wp_unslash($_GET['key']));
  if ($order && hash_equals((string) $order->get_order_key(), $key)) $caps['pay_for_order'] = true;
  return $caps;
}, 20, 3);

// ── Les commandes ──────────────────────────────────────────────────────────

/** Commandes d'un ou plusieurs clients (e-mail de facturation ou n° de compte), récentes d'abord. */
function sapi_compte_commandes_de($clients, $limit) {
  $clients = array_values(array_filter($clients));
  if (!$clients) return [];   // sans filtre, WooCommerce renverrait les commandes de tout le monde
  return wc_get_orders([
    'customer' => $clients, 'type' => 'shop_order', 'limit' => $limit, 'orderby' => 'date', 'order' => 'DESC',
    // Ni brouillon, ni paiement abandonné ou refusé
    'status' => array_values(array_diff(array_keys(wc_get_order_statuses()), ['wc-pending', 'wc-failed', 'wc-checkout-draft'])),
  ]);
}

/** Commandes visibles ici : celles du compte connecté et celles que le navigateur retient. */
function sapi_compte_commandes() {
  $list = [];
  if (is_user_logged_in()) {
    $id = get_current_user_id();
    $list = sapi_compte_commandes_de([$id, (string) get_user_meta($id, '_sapi_email_verifie', true)], 30);
  }
  $out = [];
  foreach (array_merge($list, sapi_suivi_cookie_orders()) as $o) $out[$o->get_id()] = $o;
  uasort($out, function ($a, $b) {
    return ($b->get_date_created() ? $b->get_date_created()->getTimestamp() : 0) <=> ($a->get_date_created() ? $a->get_date_created()->getTimestamp() : 0);
  });
  return $out;
}

// ── Affichage ──────────────────────────────────────────────────────────────
add_shortcode('sapi_mon_compte', 'sapi_compte_render');
add_shortcode('sapi_suivi_commande', 'sapi_compte_render');   // ancienne page « Suivre ma commande »

function sapi_compte_render() {
  if (!function_exists('wc_get_orders')) return '';
  $orders = sapi_compte_commandes();
  $voulue = isset($_GET['commande']) ? absint(wp_unslash($_GET['commande'])) : 0;
  $msg = isset($_GET['compte']) ? sanitize_key(wp_unslash($_GET['compte'])) : '';
  $saisie = isset($_GET['etape']) || isset($_GET['retrouver']) || $msg !== '';
  ob_start();
  echo '<div class="sapi-suivi">';
  if (!$orders || $saisie || ($voulue && !isset($orders[$voulue]))) {
    if (isset($_GET['etape']) && ($d = sapi_compte_code_en_cours())) {
      sapi_compte_render_code($d['email'], $msg);
    } else {
      sapi_compte_render_email(isset($_GET['etape']) ? 'expire' : $msg, $voulue);
    }
    if ($orders) echo '<p class="sapi-suivi__liens"><a href="' . esc_url(sapi_suivi_page_url()) . '">Revenir à mes commandes</a></p>';
    elseif (is_user_logged_in()) sapi_compte_render_sortie(false);
  } else {
    $order = $voulue ? $orders[$voulue] : reset($orders);
    if (count($orders) > 1) sapi_compte_render_choix($orders, $order->get_id());
    sapi_compte_render_suite($order);
    sapi_suivi_render_order($order);
    sapi_compte_render_notice($order);
    sapi_compte_render_actions($order, $orders);
    sapi_compte_render_sortie(!is_user_logged_in());
  }
  echo '</div>';
  return ob_get_clean();
}

/** Première étape : l'e-mail. */
function sapi_compte_render_email($msg, $voulue) {
  $erreurs = [
    'email'  => "Cette adresse e-mail n'est pas valide.",
    'trop'   => "Trop de demandes. Réessayez un peu plus tard, ou écrivez-moi depuis la page Contact.",
    'expire' => "Ce code n'est plus valable. Demandez-en un nouveau.",
    'envoi'  => "Un problème technique est survenu. Réessayez, ou écrivez-moi depuis la page Contact.",
    'perdu'  => "Votre demande n'a pas été envoyée : vous étiez déconnecté. Retrouvez d'abord votre commande.",
    'lien'   => "Ce lien ne correspond à aucune commande. Retrouvez-la avec votre e-mail.",
  ];
  ?>
  <p class="sapi-suivi__intro"><?php echo $voulue ? 'Pour voir cette commande sur cet appareil, indiquez votre e-mail.' : 'Retrouvez vos commandes et suivez leur fabrication.'; ?></p>
  <form class="sapi-suivi__form" method="post" action="<?php echo esc_url(sapi_suivi_page_url()); ?>">
    <input type="hidden" name="sapi_compte_action" value="demander">
    <label for="sapi-email">Adresse e-mail utilisée pour commander</label>
    <input id="sapi-email" name="sapi_email" type="email" autocomplete="email" required>
    <p class="sapi-suivi__help">Vous recevrez un code à 6 chiffres. Aucun mot de passe à retenir.</p>
    <button type="submit" class="sapi-suivi__btn">Recevoir mon code</button>
    <?php if (isset($erreurs[$msg])) : ?><p class="sapi-suivi__err" role="alert"><?php echo esc_html($erreurs[$msg]); ?></p><?php endif; ?>
  </form>
  <?php
}

/** Deuxième étape : le code. */
function sapi_compte_render_code($email, $msg) {
  $page = sapi_suivi_page_url();
  ?>
  <p class="sapi-suivi__intro">Si des commandes existent pour <strong><?php echo esc_html($email); ?></strong>, un code vient d'y être envoyé.</p>
  <form class="sapi-suivi__form" method="post" action="<?php echo esc_url($page); ?>">
    <input type="hidden" name="sapi_compte_action" value="valider">
    <label for="sapi-code">Code à 6 chiffres</label>
    <input id="sapi-code" class="sapi-suivi__code" name="sapi_code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="9" required autofocus>
    <p class="sapi-suivi__help">Valable 10 minutes. Pensez à regarder dans les indésirables.</p>
    <button type="submit" class="sapi-suivi__btn">Voir mes commandes</button>
    <?php if ($msg === 'code') : ?><p class="sapi-suivi__err" role="alert">Ce code n'est pas le bon.</p><?php endif; ?>
  </form>
  <p class="sapi-suivi__liens"><a href="<?php echo esc_url(add_query_arg('retrouver', 1, $page)); ?>">Changer d'adresse ou recevoir un nouveau code</a></p>
  <?php
}

/**
 * Plusieurs commandes, de la plus ancienne à la plus récente : une rangée de cartes sur ordinateur,
 * un sélecteur sur téléphone (la commande ouverte, qui déroule les autres).
 */
function sapi_compte_render_choix($orders, $courante) {
  $exactes = array_slice(array_keys($orders), 0, 6);   // les plus récentes : statut lu dans le hub
  $cartes = [];
  foreach (array_reverse($orders, true) as $id => $o) {
    $cartes[$id] = sapi_compte_carte($o, $id === $courante || in_array($id, $exactes, true));
  }
  $lien = function ($id) use ($cartes, $courante) {
    printf('<a href="%s"%s>%s</a>', esc_url(add_query_arg('commande', $id, sapi_suivi_page_url())), $id === $courante ? ' aria-current="page"' : '', $cartes[$id]);   // carte échappée dans sapi_compte_carte
  };
  ?>
  <nav class="sapi-suivi__choix" aria-label="Mes commandes"><?php foreach ($cartes as $id => $c) $lien($id); ?></nav>
  <script>(function(n){var a=n.querySelector('[aria-current]');if(a)n.scrollLeft=a.offsetLeft-n.offsetLeft-(n.clientWidth-a.offsetWidth)/2;})(document.currentScript.previousElementSibling);</script>
  <details class="sapi-suivi__select">
    <summary><?php echo $cartes[$courante]; ?></summary>
    <nav aria-label="Mes autres commandes"><?php foreach ($cartes as $id => $c) if ($id !== $courante) $lien($id); ?></nav>
  </details>
  <?php
}

/** Contenu d'une carte : photo, produit, numéro, date, statut (déjà échappé). */
function sapi_compte_carte($o, $exact) {
  $items = array_values($o->get_items());
  $product = $items ? $items[0]->get_product() : null;
  $parent = $product ? ($product->get_parent_id() ?: $product->get_id()) : 0;
  $nom = $parent ? get_the_title($parent) : ($items ? $items[0]->get_name() : '');
  $autres = count($items) - 1;
  [$statut, $cls] = sapi_compte_statut($o, $exact);
  $date = $o->get_date_created();
  return '<span class="sapi-suivi__thumb">' . ($product ? wp_kses_post($product->get_image('thumbnail')) : '') . '</span>'
    . '<span class="sapi-suivi__choix-txt"><strong>' . esc_html($nom) . '</strong>'
    . ($autres > 0 ? '<span>+ ' . $autres . ($autres > 1 ? ' autres articles' : ' autre article') . '</span>' : '')
    . '<span>Commande #' . esc_html($o->get_order_number()) . '</span>'
    . ($date ? '<span>le ' . esc_html(wc_format_datetime($date, 'j F Y')) . '</span>' : '')
    . '<em class="' . esc_attr($cls) . '">' . esc_html($statut) . '</em></span>';
}

/**
 * Statut d'une commande dans la liste : [libellé, classe], le même que sous ses étapes.
 * $exact faux (au-delà des 6 dernières) : une commande terminée depuis plus d'un mois est
 * donnée pour arrivée, sans interroger le hub une par une.
 */
function sapi_compte_statut($order, $exact) {
  $fin = $order->get_date_completed();
  if (!$exact && $order->has_status('completed') && $fin && $fin->getTimestamp() < time() - MONTH_IN_SECONDS) {
    return [sapi_suivi_is_pickup($order) ? 'Remise' : 'Livrée', 'is-fini'];
  }
  $s = sapi_suivi_state($order);
  if ($s['cancelled']) return [!empty($s['failed']) ? 'Paiement refusé' : 'Annulée', 'is-annule'];
  if ($s['unpaid'] && (int) $s['step'] === 0) return ['En attente de paiement', ''];
  $pos = sapi_suivi_pos($s);
  if ($pos === 3 && ($s['stage'] ?? '') === 'pret') return [$s['mode'] === 'main' ? 'Prête' : 'Prête à partir', ''];
  return [sapi_suivi_labels($s['mode'])[$pos], $pos === 5 ? 'is-fini' : ''];
}

/**
 * Notice de montage de chaque luminaire de la commande (inc/sapi-centre-assemblage.php).
 * Lien si sa notice est publiée et complète, sinon en grisé. Rien pour une ampoule, un
 * accessoire ou une carte cadeau.
 */
function sapi_compte_render_notice($order) {
  if ($order->has_status(['cancelled', 'refunded', 'failed'])) return;
  $lignes = [];
  foreach ($order->get_items() as $item) {
    $id = (int) $item->get_product_id();   // le produit, jamais sa variation
    if (!$id || isset($lignes[$id])) continue;
    $spec = sapi_notice_specs_for_product($id);
    if ($spec && !sapi_notice_is_complete($spec['notice_id'])) $spec = null;
    if (!$spec && !sapi_ampoule_is_luminaire($id)) continue;
    $lignes[$id] = ['nom' => get_the_title($id) ?: $item->get_name(), 'url' => $spec ? $spec['url'] : ''];
  }
  $icone = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2z"/><path d="M22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/></svg>';
  foreach ($lignes as $l) {
    $texte = $icone . '<span>Notice de montage' . (count($lignes) > 1 ? ' · ' . esc_html($l['nom']) : '') . '</span>';
    if ($l['url'] !== '') echo '<a class="sapi-suivi__notice" href="' . esc_url($l['url']) . '">' . $texte . '<small>Ouvrir →</small></a>';
    else echo '<div class="sapi-suivi__notice is-bientot" aria-disabled="true">' . $texte . '<small>Bientôt disponible</small></div>';
  }
}

/** Résultat de l'action qui vient d'être faite, au-dessus de la commande. */
function sapi_compte_render_suite($order) {
  $suite = isset($_GET['suite']) ? sanitize_key(wp_unslash($_GET['suite'])) : '';
  $ok = [
    'facture'    => 'Votre demande de facture est envoyée. Vous la recevrez par e-mail.',
    'message'    => 'Votre message est envoyé. Je vous réponds ici et par e-mail à ' . $order->get_billing_email() . '.',
    'newsletter' => 'Vous êtes inscrit à la newsletter. À bientôt !',
  ];
  $ko = [
    'vide'       => 'Votre message est vide.',
    'expire'     => "Rien n'a été envoyé : la page avait expiré. Recommencez.",
    'trop'       => 'Trop de demandes. Réessayez un peu plus tard.',
    'echec'      => "L'envoi n'a pas fonctionné. Réessayez, ou écrivez-moi depuis la page Contact.",
    'desinscrit' => 'Cette adresse a été désinscrite de la newsletter. Écrivez-moi pour la réactiver.',
  ];
  if (isset($ok[$suite])) echo '<p class="sapi-suivi__ok" role="status">' . esc_html($ok[$suite]) . '</p>';
  elseif (isset($ko[$suite])) echo '<p class="sapi-suivi__ok is-ko" role="alert">' . esc_html($ko[$suite]) . '</p>';
}

/** Facture, message à Robin, newsletter. */
function sapi_compte_render_actions($order, $orders) {
  $url = sapi_suivi_page_url();
  $form = function ($action, $label) use ($url, $order) {
    printf('<form method="post" action="%s"><input type="hidden" name="sapi_compte_action" value="%s"><input type="hidden" name="commande" value="%d"><input type="hidden" name="demande" value="%s">%s<button type="submit" class="sapi-suivi__action">%s</button></form>',
      esc_url($url), esc_attr($action), $order->get_id(), bin2hex(random_bytes(16)), wp_nonce_field('sapi_compte', '_wpnonce', false, false), esc_html($label));
  };
  $inscrit = false;
  foreach ($orders as $o) {
    $inscrit = $inscrit || ($o->get_meta('_sapi_newsletter_optin') === 'yes' && $o->get_meta('_sapi_newsletter_brevo_synced') === 'yes'
      && strcasecmp($o->get_billing_email(), $order->get_billing_email()) === 0);
  }
  $facture = (string) $order->get_meta('_sapi_facture_demandee');
  $envoyee = (string) (sapi_suivi_hub_data($order)['facture']['envoyee'] ?? '');
  $fil = sapi_echanges_render($order);
  ?>
  <div class="sapi-suivi__actions">
    <?php
    if ($envoyee !== '') echo '<span class="sapi-suivi__action is-fait">Facture envoyée le ' . esc_html(sapi_suivi_day($envoyee)) . '</span>';
    elseif ($facture !== '') echo '<span class="sapi-suivi__action is-fait">Facture demandée le ' . esc_html(sapi_suivi_day($facture)) . '</span>';
    elseif ($order->get_date_paid()) $form('facture', 'Demander une facture');
    if (!$inscrit) $form('newsletter', 'Recevoir la newsletter');
    ?>
    <?php if (!$fil) : ?>
    <details class="sapi-suivi__contact">
      <summary class="sapi-suivi__action">Contacter Robin</summary>
      <?php sapi_compte_render_message($order, 'Votre message à propos de la commande #' . $order->get_order_number()); ?>
    </details>
    <?php endif; ?>
  </div>
  <?php
}

/** Formulaire d'un message : premier message, ou suite de la conversation. */
function sapi_compte_render_message($order, $label) {
  ?>
  <form method="post" action="<?php echo esc_url(sapi_suivi_page_url()); ?>">
    <input type="hidden" name="sapi_compte_action" value="message">
    <input type="hidden" name="commande" value="<?php echo (int) $order->get_id(); ?>">
    <input type="hidden" name="demande" value="<?php echo bin2hex(random_bytes(16)); ?>">
    <?php wp_nonce_field('sapi_compte', '_wpnonce', false); ?>
    <label for="sapi-message"><?php echo esc_html($label); ?></label>
    <textarea id="sapi-message" name="sapi_message" rows="4" maxlength="3000" required></textarea>
    <button type="submit" class="sapi-suivi__btn">Envoyer</button>
  </form>
  <?php
}

/** Bas de page : retrouver d'autres commandes, se déconnecter. */
function sapi_compte_render_sortie($retrouver) {
  ?>
  <div class="sapi-suivi__liens">
    <?php if ($retrouver) : ?><a href="<?php echo esc_url(add_query_arg('retrouver', 1, sapi_suivi_page_url())); ?>">Retrouver une autre commande</a><?php endif; ?>
    <form method="post" action="<?php echo esc_url(sapi_suivi_page_url()); ?>">
      <input type="hidden" name="sapi_compte_action" value="sortir">
      <button type="submit" class="sapi-suivi__sortir">Se déconnecter</button>
    </form>
  </div>
  <?php
}

// ── E-mail « Code de connexion » (WooCommerce > Réglages > E-mails) ────────
add_filter('woocommerce_email_classes', function ($emails) {
  require_once get_template_directory() . '/inc/class-sapi-email-code.php';
  $emails['Sapi_Email_Code'] = new Sapi_Email_Code();
  return $emails;
});
