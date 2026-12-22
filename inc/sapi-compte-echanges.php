<?php
/**
 * « Mon compte » et le hub : messages et factures (22/12/2026)
 *
 * CE QUI PART VERS LE HUB
 * Un message ou une demande de facture devient un ticket de Commandes › Demandes
 * (taches.atelier-sapi.fr, api/suivi.php, avec la clé de la commande). La demande est d'abord
 * notée sur la commande (méta _sapi_hub_attente), puis retirée quand le hub l'a confirmée :
 * hub injoignable, ou commande pas encore importée (15 min), rien ne se perd. Nouvel essai
 * tous les quarts d'heure pendant 2 jours. L'e-mail d'alerte à Robin part dans tous les cas.
 *
 * CE QUI EN REVIENT
 * Le fil complet est lu dans le hub avec les étapes (sapi_suivi_hub_data, gardé 5 min).
 * Quand Robin répond, le hub appelle POST /wp-json/sapi/v1/echanges { commande }, avec la clé
 * de la commande dans l'en-tête X-Order-Key. L'appel ne porte pas le texte : le site relit le
 * fil dans le hub et envoie par e-mail les réponses pas encore parties (méta
 * _sapi_reponses_mail). Personne ne peut donc faire envoyer un faux message, et rappeler deux
 * fois n'envoie qu'un e-mail.
 *
 * Le site de test a les mêmes commandes que la prod : le hub refuse ses demandes, et ce site
 * n'envoie aucune réponse (sapi_echanges_actifs).
 *
 * @package theme-sapi-maison
 */

if (!defined('ABSPATH')) exit;

const SAPI_HUB_ESSAIS = 192;   // un par quart d'heure : 2 jours

/** Site relié au hub ? (pas le site de test, copie de la prod) */
function sapi_echanges_actifs() {
  return strpos((string) wp_parse_url(home_url(), PHP_URL_HOST), 'test.') !== 0;
}

/** Oublie l'état gardé 5 min : la page relit le hub. */
function sapi_echanges_rafraichir($order) {
  delete_transient('sapi_suivi_hub_' . $order->get_id());
  delete_transient('sapi_suivi_hub_ko');
}

/**
 * Une seule demande ou réponse à la fois par commande (verrou de la base, rendu tout seul à la
 * fin de la page), puis métas relues : deux clics ou deux appels simultanés ne s'écrasent pas.
 */
function sapi_echanges_verrou($order) {
  global $wpdb;
  $ok = (string) $wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, 20)', 'sapi_ech_' . $order->get_id())) === '1';
  $order->read_meta_data(true);
  return $ok;
}

// ── Vers le hub ────────────────────────────────────────────────────────────

/** Demandes notées sur la commande, pas encore confirmées par le hub. */
function sapi_echanges_attente($order) {
  $a = $order->get_meta('_sapi_hub_attente');
  return is_array($a) ? $a : [];
}

/** Note une demande et l'envoie au hub ; vrai si le hub l'a. $uid : numéro du formulaire, jamais enregistré deux fois. */
function sapi_echanges_envoyer($order, $type, $uid, $texte = '') {
  $attente = sapi_echanges_attente($order);
  $attente[$uid] = ['type' => $type, 'texte' => $texte, 'le' => current_time('Y-m-d H:i:s')];
  $order->update_meta_data('_sapi_hub_attente', $attente);
  $order->save();
  sapi_echanges_vider($order);
  if (!isset(sapi_echanges_attente($order)[$uid])) return true;
  sapi_echanges_programmer($order->get_id(), 1);
  return false;
}

/** Retire de l'attente la dernière demande (rien n'est parti, le client est invité à recommencer). */
function sapi_echanges_annuler_derniere($order) {
  $attente = sapi_echanges_attente($order);
  array_pop($attente);
  $order->update_meta_data('_sapi_hub_attente', $attente);
  $order->save();
}

/** Envoie au hub tout ce qui attend, dans l'ordre ; s'arrête au premier refus. */
function sapi_echanges_vider($order) {
  if (!sapi_echanges_actifs()) return;
  $attente = sapi_echanges_attente($order);
  $parti = false;
  foreach ($attente as $uid => $d) {
    $res = wp_remote_post(add_query_arg('wc', $order->get_id(), sapi_suivi_hub_url() . '/api/suivi.php'), [
      'timeout' => 6, 'redirection' => 0,
      'headers' => ['X-Order-Key' => $order->get_order_key(), 'Content-Type' => 'application/json'],
      'body' => wp_json_encode(['site' => home_url(), 'type' => $d['type'], 'uid' => (string) $uid, 'texte' => $d['texte']]),
    ]);
    $j = is_wp_error($res) ? null : json_decode((string) wp_remote_retrieve_body($res), true);
    if (is_wp_error($res) || (int) wp_remote_retrieve_response_code($res) !== 200 || !is_array($j) || empty($j['ok'])) {
      $pourquoi = is_wp_error($res) ? $res->get_error_message() : 'réponse ' . wp_remote_retrieve_response_code($res);
      wc_get_logger()->info('Commande #' . $order->get_order_number() . ' : le hub n\'a pas encore la demande (' . $pourquoi . ').', ['source' => 'sapi-compte']);
      break;
    }
    unset($attente[$uid]);
    $parti = true;
  }
  if (!$parti) return;
  $order->update_meta_data('_sapi_hub_attente', $attente);
  $order->update_meta_data('_sapi_echanges', 'yes');   // le hub a quelque chose sur cette commande
  $order->save();
  sapi_echanges_rafraichir($order);
}

function sapi_echanges_programmer($id, $essai) {
  if (!wp_next_scheduled('sapi_echanges_essai', [$id, $essai])) {
    wp_schedule_single_event(time() + 15 * MINUTE_IN_SECONDS, 'sapi_echanges_essai', [$id, $essai]);
  }
}
add_action('sapi_echanges_essai', function ($id, $essai) {
  $order = sapi_suivi_get_order((int) $id);
  if (!$order || !sapi_echanges_actifs() || !sapi_echanges_attente($order)) return;
  sapi_echanges_verrou($order);
  sapi_echanges_vider($order);
  if (!sapi_echanges_attente($order)) return;
  if ($essai < SAPI_HUB_ESSAIS) { sapi_echanges_programmer((int) $id, $essai + 1); return; }
  wc_get_logger()->error('Commande #' . $order->get_order_number() . ' : demande jamais reçue par le hub (e-mail envoyé à Robin).', ['source' => 'sapi-compte']);
}, 10, 2);

// ── Réponse de Robin : l'e-mail au client ──────────────────────────────────

add_action('rest_api_init', function () {
  register_rest_route('sapi/v1', '/echanges', [
    'methods' => 'POST',
    'permission_callback' => '__return_true',   // la preuve est la clé de la commande, vérifiée dans l'appel
    'callback' => 'sapi_echanges_rest',
  ]);
});

function sapi_echanges_rest($request) {
  $refus = new WP_REST_Response(['ok' => false], 404);
  $order = sapi_suivi_get_order(absint($request->get_param('commande')));
  $key = (string) $request->get_header('X-Order-Key');
  if (!$order || $key === '' || !hash_equals((string) $order->get_order_key(), $key) || !sapi_echanges_actifs()) return $refus;
  if (sapi_suivi_incr('echanges_' . $order->get_id(), HOUR_IN_SECONDS) > 60) return new WP_REST_Response(['ok' => false], 429);

  if (!sapi_echanges_verrou($order)) return new WP_REST_Response(['ok' => false], 503);
  sapi_echanges_rafraichir($order);
  $hub = sapi_suivi_hub_data($order);
  if (!$hub) return new WP_REST_Response(['ok' => false], 503);

  $partis = array_map('intval', (array) ($order->get_meta('_sapi_reponses_mail') ?: []));
  foreach ((array) ($hub['echanges'] ?? []) as $m) {
    $id = (int) ($m['id'] ?? 0);
    if (($m['qui'] ?? '') !== 'robin' || !$id || in_array($id, $partis, true)) continue;
    $mail = WC()->mailer()->get_emails()['Sapi_Email_Reponse'] ?? null;
    if ($mail && $mail->trigger($order, (string) $m['texte'])) {
      $partis[] = $id;   // notée seulement une fois l'envoi confirmé
      $order->update_meta_data('_sapi_reponses_mail', $partis);
      $order->save();
      $order->add_order_note("Réponse envoyée au client depuis le hub :\n" . esc_html((string) $m['texte']));
      continue;
    }
    wc_get_logger()->error('Réponse au client non envoyée par e-mail (commande #' . $order->get_order_number() . ').', ['source' => 'sapi-compte']);
    break;
  }
  return new WP_REST_Response(['ok' => true, 'envoyes' => array_values($partis)], 200);
}

add_filter('woocommerce_email_classes', function ($emails) {
  require_once get_template_directory() . '/inc/class-sapi-email-reponse.php';
  $emails['Sapi_Email_Reponse'] = new Sapi_Email_Reponse();
  return $emails;
});

// ── Dans « Mon compte » ────────────────────────────────────────────────────

/** Le fil d'une commande : [['qui' => client|robin, 'texte', 'le']], messages en attente compris. */
function sapi_echanges_fil($order) {
  $hub = sapi_suivi_hub_data($order);
  $fil = (array) ($hub['echanges'] ?? []);
  $connus = array_column($fil, 'uid');
  foreach (sapi_echanges_attente($order) as $uid => $d) {
    if ($d['type'] === 'message' && !in_array((string) $uid, $connus, true)) $fil[] = ['qui' => 'client', 'texte' => $d['texte'], 'le' => $d['le']];
  }
  return $fil;
}

/** Le hub ne répond pas alors qu'il a des échanges sur cette commande ? */
function sapi_echanges_indisponibles($order) {
  return $order->get_meta('_sapi_echanges') === 'yes' && !sapi_suivi_hub_data($order);
}

/** Bloc « Vos échanges avec Robin » ; renvoie faux s'il n'y a rien à montrer. */
function sapi_echanges_render($order) {
  $fil = sapi_echanges_fil($order);
  $panne = sapi_echanges_indisponibles($order);
  if (!$fil && !$panne) return false;
  ?>
  <section class="sapi-suivi__fil" id="echanges">
    <h3>Vos échanges avec Robin</h3>
    <?php if ($panne) : ?><p class="sapi-suivi__help">Vos échanges précédents sont momentanément indisponibles. Réessayez dans quelques minutes.</p><?php endif; ?>
    <?php foreach ($fil as $m) :
      $robin = ($m['qui'] ?? '') === 'robin';
      $t = strtotime((string) ($m['le'] ?? ''));
      ?>
      <div class="sapi-suivi__bulle<?php echo $robin ? ' is-robin' : ''; ?>">
        <small><?php echo $robin ? 'Robin' : 'Vous'; ?><?php echo $t ? ' · ' . esc_html(date_i18n('j M', $t) . ' à ' . date_i18n('G:i', $t)) : ''; ?></small>
        <?php echo nl2br(esc_html((string) ($m['texte'] ?? ''))); ?>
      </div>
    <?php endforeach; ?>
    <?php sapi_compte_render_message($order, 'Votre réponse'); ?>
  </section>
  <?php
  return true;
}
