<?php
/**
 * Présentation des options de la fiche produit : une seule carte, une ligne par
 * option (matériau, taille, add-ons, ampoule). Tout le travail est côté
 * navigateur, voir assets/sapi-product-options.js et le bloc « OPTIONS FICHE
 * PRODUIT » de style.css. Maquette validée par Robin le 15/10/2026.
 *
 * La carte est construite en ligne juste après le formulaire (voir plus bas) ;
 * le script de pied de page n'en gère que le comportement.
 *
 * @package theme-sapi-maison
 */

if (!defined('ABSPATH')) exit;

add_action('wp_enqueue_scripts', function () {
  if (!function_exists('is_product') || !is_product()) return;
  $path = get_template_directory() . '/assets/sapi-product-options.js';
  if (!file_exists($path)) return;
  $deps = ['jquery'];
  if (wp_script_is('sapi-ampoule-optin', 'registered')) $deps[] = 'sapi-ampoule-optin';
  wp_enqueue_script('sapi-product-options', get_template_directory_uri() . '/assets/sapi-product-options.js', $deps, filemtime($path), true);
}, 20);

/**
 * Construction de la carte : imprimée en ligne juste après </form>, pas en
 * <script src>. Elle s'exécute dès que le formulaire est lu, avant le premier
 * affichage de la zone, donc sans passage par l'ancienne présentation, quelle
 * que soit la durée de chargement du reste de la page.
 */
add_action('woocommerce_after_add_to_cart_form', function () {
  if (!function_exists('is_product') || !is_product()) return;
  $path = get_template_directory() . '/assets/sapi-product-options-layout.js';
  if (!file_exists($path)) return;
  // noptimize : Autoptimize ne doit ni déplacer ni différer ce script, sinon
  // il tournerait après l'affichage et le flash reviendrait.
  echo "<!--noptimize--><script id=\"sapi-product-options-layout\">\n" . file_get_contents($path) . "</script><!--/noptimize-->\n";
});

/**
 * Classe sapi-js sur <html>, posée avant tout affichage : elle dit à style.css
 * que la carte va être construite, donc qu'il peut masquer le formulaire pendant
 * sa lecture. Sans JavaScript, pas de classe, la fiche reste lisible telle quelle.
 */
add_action('wp_head', function () {
  if (!function_exists('is_product') || !is_product()) return;
  if (!file_exists(get_template_directory() . '/assets/sapi-product-options-layout.js')) return;
  echo "<!--noptimize--><script>document.documentElement.classList.add('sapi-js');</script><!--/noptimize-->\n";
}, 1);
