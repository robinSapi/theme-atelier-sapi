<?php
/**
 * E-mails de commande au client : textes et retrait à l'atelier (11/12/2026)
 *
 * Maquette validée par Robin le 11/12/2026 : business/docs/emails/emails-commande-avant-apres.html
 *
 * LE PRINCIPE
 * Le client reçoit deux e-mails : « J'ai bien reçu votre commande » (paiement reçu)
 * et « Commande terminée ». Chacun montre les étapes du suivi et un seul lien, le
 * bouton « Suivre ma commande » (sapi_suivi_email_card(), dans sapi-suivi-commande.php).
 * « Commande terminée » part au passage en « Terminée » :
 *   · envoi : à la création de l'étiquette Colissimo → « Votre luminaire est en route » ;
 *     le numéro de colis est sur la page de suivi, pas dans l'e-mail ;
 *   · retrait à l'atelier : quand Robin passe la commande en « Terminée », c'est-à-dire
 *     quand le luminaire est PRÊT → « Votre luminaire vous attend », avec l'invitation à
 *     prendre rendez-vous et l'adresse du point de retrait.
 * L'e-mail de suivi de l'extension Colissimo est coupé dans ses propres réglages.
 *
 * TOUS LES TEXTES SE RÈGLENT DANS L'ADMIN (WooCommerce > Réglages > E-mails) :
 * - « Commande en cours » : champs « Texte d'introduction (envoi) » et « (retrait) » ;
 * - « Commande terminée » : mêmes champs, plus l'objet et le titre du retrait, et le
 *   téléphone proposé pour prendre rendez-vous (vide = pas de téléphone dans l'e-mail).
 * L'objet, le titre et le « contenu additionnel » d'origine de WooCommerce restent ceux
 * de l'envoi. Champ d'introduction vidé : la phrase d'origine de WooCommerce revient.
 * Ces textes sont affichés par les modèles woocommerce/emails/customer-*-order.php du thème.
 *
 * L'ADRESSE DU POINT DE RETRAIT
 * Celle que WooCommerce enregistre sur la commande (« Point de vente », paiement en blocs),
 * sinon celle du premier point de vente actif, sinon l'adresse de la boutique
 * (WooCommerce > Réglages > Général), celle utilisée au 11/12/2026 : le retrait passe
 * par l'ancienne option « Retrait local » des zones, qui n'a pas d'adresse.
 * Aucune adresse trouvée : le bloc « Adresse de l'atelier » n'apparaît pas.
 *
 * @package theme-sapi-maison
 */

defined('ABSPATH') || exit;

/** Textes proposés par défaut (modifiables dans l'admin). */
function sapi_emails_defaults() {
  return [
    'customer_processing_order' => [
      'sapi_intro'         => "Votre commande est bien reçue. Je fabrique votre luminaire à la main, ici à l'atelier, et je vous préviens dès qu'il part.",
      'sapi_intro_retrait' => "Votre commande est bien reçue. Je fabrique votre luminaire à la main, ici à l'atelier, et je vous préviens dès qu'il est prêt à retirer.",
    ],
    'customer_completed_order' => [
      'sapi_intro'           => "Votre luminaire a quitté l'atelier. Le numéro du colis et son avancée sont sur votre suivi. Une question sur le montage ? Répondez à cet e-mail.",
      'sapi_intro_retrait'   => "Votre luminaire est prêt à l'atelier. Contactez-moi pour convenir d'un rendez-vous de retrait : répondez simplement à cet e-mail.",
      'sapi_subject_retrait' => 'Votre luminaire est prêt ! Commande n°{order_number}',
      'sapi_heading_retrait' => 'Votre luminaire vous attend',
      'sapi_telephone'       => '',
    ],
  ];
}

/** Champs ajoutés aux réglages des deux e-mails, placés avant le « contenu additionnel ». */
foreach (array_keys(sapi_emails_defaults()) as $sapi_email_id) {
  add_filter('woocommerce_settings_api_form_fields_' . $sapi_email_id, function ($fields) use ($sapi_email_id) {
    $d = sapi_emails_defaults()[$sapi_email_id];
    $add = [
      'sapi_intro' => [
        'title'       => "Texte d'introduction (envoi)",
        'type'        => 'textarea',
        'description' => "Sous « Bonjour Prénom ». Vide : phrase d'origine de WooCommerce. Variables : {order_number}, {site_title}.",
        'desc_tip'    => false,
        'default'     => $d['sapi_intro'],
        'css'         => 'width:400px;height:70px;',
      ],
      'sapi_intro_retrait' => [
        'title'       => "Texte d'introduction (retrait à l'atelier)",
        'type'        => 'textarea',
        'description' => "Même place, pour une commande à retirer à l'atelier.",
        'default'     => $d['sapi_intro_retrait'],
        'css'         => 'width:400px;height:70px;',
      ],
    ];
    if ($sapi_email_id === 'customer_completed_order') {
      $add['sapi_subject_retrait'] = [
        'title' => 'Objet (retrait à l\'atelier)', 'type' => 'text', 'default' => $d['sapi_subject_retrait'],
        'description' => "Remplace l'objet ci-dessus pour une commande à retirer. Vide : même objet que l'envoi.",
      ];
      $add['sapi_heading_retrait'] = [
        'title' => 'Titre (retrait à l\'atelier)', 'type' => 'text', 'default' => $d['sapi_heading_retrait'],
        'description' => "Remplace le titre ci-dessus pour une commande à retirer. Vide : même titre que l'envoi.",
      ];
      $add['sapi_telephone'] = [
        'title' => 'Téléphone pour le retrait', 'type' => 'text', 'default' => '',
        'description' => "Ajouté après l'introduction du retrait (« Vous pouvez aussi m'appeler au … »). Vide : pas de téléphone.",
      ];
    }
    $out = [];
    foreach ($fields as $k => $f) {
      if ($k === 'additional_content') $out += $add;
      $out[$k] = $f;
    }
    return $out + $add;   // sans « contenu additionnel », à la fin
  });
}

/** La commande est-elle à retirer à l'atelier ? */
function sapi_emails_is_pickup($order) {
  return $order instanceof WC_Order && function_exists('sapi_suivi_is_pickup') && sapi_suivi_is_pickup($order);
}

/** Réglage d'un e-mail ('' si l'e-mail n'est pas un de ceux-là). */
function sapi_emails_option($email, $key) {
  if (!$email || !isset(sapi_emails_defaults()[$email->id][$key])) return '';
  // Sans 2e argument : un champ vidé reste vide (le « default » du champ couvre le jamais enregistré)
  return trim((string) $email->get_option($key));
}

/**
 * Paragraphe(s) d'introduction selon le mode (HTML prêt à afficher), ou null si le
 * champ est vide : le modèle affiche alors la phrase d'origine de WooCommerce.
 */
function sapi_emails_intro_html($order, $email) {
  $pickup = sapi_emails_is_pickup($order);
  $txt = sapi_emails_option($email, $pickup ? 'sapi_intro_retrait' : 'sapi_intro');
  if ($txt === '') return null;
  if ($pickup && $email->id === 'customer_completed_order') {
    $tel = sapi_emails_option($email, 'sapi_telephone');
    if ($tel !== '') $txt .= ' Vous pouvez aussi m\'appeler au ' . $tel . '.';
  }
  return wp_kses_post(wpautop(wptexturize($email->format_string($txt))));
}

// Objet et titre du retrait (e-mail « Commande terminée »).
add_filter('woocommerce_email_subject_customer_completed_order', function ($subject, $order, $email = null) {
  if (!$email || !sapi_emails_is_pickup($order)) return $subject;
  $s = sapi_emails_option($email, 'sapi_subject_retrait');
  return $s !== '' ? $email->format_string($s) : $subject;
}, 10, 3);
add_filter('woocommerce_email_heading_customer_completed_order', function ($heading, $order, $email = null) {
  if (!$email || !sapi_emails_is_pickup($order)) return $heading;
  $h = sapi_emails_option($email, 'sapi_heading_retrait');
  return $h !== '' ? $email->format_string($h) : $heading;
}, 10, 3);

/**
 * Adresse du point de retrait, en lignes (tableau), ou [] si introuvable.
 * 1. celle notée sur la commande par le « Retrait » de WooCommerce (paiement en blocs) ;
 * 2. sinon celle du premier point de retrait actif dans les réglages ;
 * 3. sinon l'adresse de la boutique (Réglages > Général).
 */
function sapi_emails_pickup_address($order) {
  $blocs = false;   // « Point de vente » (paiement en blocs) : seul cas où ses points s'appliquent
  foreach ($order->get_shipping_methods() as $m) {
    if ($m->get_method_id() === 'pickup_location') $blocs = true;
    $a = trim(wp_strip_all_tags((string) $m->get_meta('pickup_address')));
    if ($a !== '') return array_values(array_filter(array_map('trim', preg_split('/\s*[\r\n]+\s*/', $a))));
  }
  // Un ancien point resté actif ne doit pas remplacer l'adresse d'un « Retrait local »
  $locs = $blocs ? get_option('pickup_location_pickup_locations', []) : [];
  if (is_array($locs)) {
    foreach ($locs as $l) {
      if (empty($l['enabled']) || empty($l['address']) || !is_array($l['address'])) continue;
      $f = WC()->countries->get_formatted_address($l['address'], "\n");
      $lines = array_values(array_filter(array_map('trim', explode("\n", wp_strip_all_tags(str_replace(['<br/>', '<br>', '<br />'], "\n", $f))))));
      if ($lines) return $lines;
    }
  }
  $store = [
    'address_1' => get_option('woocommerce_store_address', ''),
    'address_2' => get_option('woocommerce_store_address_2', ''),
    'city'      => get_option('woocommerce_store_city', ''),
    'postcode'  => get_option('woocommerce_store_postcode', ''),
  ];
  if (trim($store['address_1']) === '' || trim($store['city']) === '') return [];
  return array_values(array_filter(array_map('trim', [
    $store['address_1'], $store['address_2'], trim($store['postcode'] . ' ' . $store['city']),
  ])));
}

/** Bloc « Adresse de l'atelier » (HTML d'e-mail), vide sans adresse. */
function sapi_emails_pickup_address_html($order) {
  $lines = sapi_emails_pickup_address($order);
  if (!$lines) return '';
  $t = "font-family:'Montserrat',Arial,Helvetica,sans-serif;";
  ob_start(); ?>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px;">
    <tr><td style="background-color:#FBF6EA;border-radius:12px;padding:14px 18px;<?php echo $t; ?>font-size:14px;line-height:21px;color:#323232;">
      <strong>Adresse de l'atelier</strong><br><?php echo implode('<br>', array_map('esc_html', $lines)); ?>
    </td></tr>
  </table>
  <?php
  return ob_get_clean();
}
