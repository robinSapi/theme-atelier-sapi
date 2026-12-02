<?php
/**
 * Frais de fabrication de la carte cadeau physique (bois)
 *
 * POURQUOI
 * La valeur d'une carte cadeau est un bon à usages multiples : pas de TVA à
 * la vente, elle sera due quand le bon sera utilisé. La fiche « Carte cadeau
 * Sâpi » est donc réglée « Aucune taxe ». En revanche, les 5 € facturés pour
 * la version physique en bois rémunèrent un objet fabriqué et expédié : eux
 * sont soumis à la TVA à 20 %.
 * Tant que ces 5 € étaient compris dans le prix de la variation, ils partaient
 * sans TVA. Ce fichier les sort en frais de panier taxable.
 *
 * CE QUE FAIT CE FICHIER
 * Pour chaque carte de la variation « Carte physique en bois » (ID 10298) dans
 * le panier, ajoute un frais de 5 € TTC (4,17 € HT + 0,83 € de TVA), taxe
 * standard. Les codes promo ne s'appliquent jamais aux frais.
 *
 * SÉCURITÉ DE BASCULE
 * Le frais n'est ajouté QUE si le prix de la variation physique vaut 0.
 * - Variation à 5 € (avant bascule) : rien ne change, pas de double facturation.
 * - Variation à 0 € (après bascule) : le frais prend le relais.
 * On bascule en passant la variation à 0 € une fois ce fichier en ligne.
 *
 * LIMITES CONNUES
 * - Commande créée à la main dans l'admin : le hook ne tourne pas, ajouter
 *   le frais à la main.
 * - Le frais n'apparaît qu'au panier (pas sur la fiche ni dans le mini-panier) :
 *   la description de la variation l'annonce.
 * - Client exonéré de TVA : il paierait 4,17 € (cas inexistant aujourd'hui).
 */

if (!defined('ABSPATH')) exit;

const SAPI_CARTE_PHYSIQUE_FRAIS_TTC = 5.00;
// Variation « Carte physique en bois » du produit 7392. Repérée par son ID et
// non par son libellé : renommer l'option dans l'admin ne doit pas faire
// disparaître le frais sans bruit.
const SAPI_CARTE_PHYSIQUE_VARIATION = 10298;

add_action('woocommerce_cart_calculate_fees', function ($cart) {
  if (is_admin() && !defined('DOING_AJAX')) return;
  if (!$cart) return;

  $qty = 0;
  foreach ($cart->get_cart() as $item) {
    if ((int) ($item['variation_id'] ?? 0) !== SAPI_CARTE_PHYSIQUE_VARIATION) continue;
    $variation = wc_get_product($item['variation_id']);
    if (!$variation || (float) $variation->get_regular_price('edit') > 0) continue;
    $qty += (int) $item['quantity'];
  }
  if ($qty < 1) return;

  $ttc = SAPI_CARTE_PHYSIQUE_FRAIS_TTC * $qty;
  $net = $ttc;
  if (wc_tax_enabled()) {
    $taxes = WC_Tax::calc_tax($ttc, WC_Tax::get_rates(''), true);
    $net   = $ttc - array_sum($taxes);
  }

  $libelle = $qty > 1
    ? sprintf('Cartes physiques en bois (×%d)', $qty)
    : 'Carte physique en bois';
  $cart->add_fee($libelle, $net, wc_tax_enabled(), '');
}, 20);
