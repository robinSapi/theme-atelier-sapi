<?php
/**
 * Menu mobile (07/12/2026). Maquette validée par Robin : mockups/menu-mobile.html
 * (sans les réseaux sociaux en bas, retirés à sa demande).
 *
 * CE QUE FAIT CE FICHIER
 * sapi_menu_mobile_render() remplit le panneau .mobile-menu-overlay de header.php :
 * - en haut : logo (lien accueil) et bouton fermer (.mobile-menu-close, géré par menu.js) ;
 * - recherche : bouton qui ouvre la recherche existante (menu.js clique .search-toggle) ;
 * - « Mes créations » : une tuile photo par catégorie (sapi_menu_mobile_tiles()) ;
 * - « Un luminaire sur mesure » ;
 * - « L'atelier » : les liens du menu WordPress « primary » SAUF Accueil,
 *   Mes créations (et ses sous-catégories) et Sur mesure, déjà présents plus haut.
 *   Robin garde donc la main sur ces liens dans Apparence > Menus ;
 * - en bas, toujours visibles : « Ma commande » (si la page de suivi existe) et
 *   « Panier » (menu.js ouvre le mini-panier).
 *
 * TUILES
 * Un picto au trait par catégorie (sapi_menu_mobile_cat_icon), nom en dessous.
 *
 * @package theme-sapi-maison
 */

if (!defined('ABSPATH')) exit;

/** Catégories affichées en tuiles, dans l'ordre. */
function sapi_menu_mobile_cats() {
  return ['suspensions', 'lampadaires', 'appliques', 'lampesaposer', 'accessoires', 'carte-cadeau'];
}

/** Tuiles : [ ['slug', 'name', 'url'], ... ] des catégories qui existent. */
function sapi_menu_mobile_tiles() {
  $tiles = [];
  foreach (sapi_menu_mobile_cats() as $slug) {
    $term = get_term_by('slug', $slug, 'product_cat');
    if (!$term || is_wp_error($term)) continue;
    $url = get_term_link($term);
    if (is_wp_error($url)) continue;
    $tiles[] = ['slug' => $slug, 'name' => $term->name, 'url' => $url];
  }
  return $tiles;
}

/**
 * Picto au trait de chaque catégorie (couleur bois). Choix de Robin, 07/12/2026 :
 * les photos (ambiance puis packshot) rendaient les tuiles peu lisibles.
 */
function sapi_menu_mobile_cat_icon($slug) {
  $p = [
    'suspensions'  => '<line x1="12" y1="2" x2="12" y2="8"/><path d="M4 16a8 8 0 0 1 16 0z"/><path d="M10 19a2 2 0 0 0 4 0"/>',
    'lampadaires'  => '<path d="M9 2h6l2 6H7z"/><line x1="12" y1="8" x2="12" y2="21"/><line x1="8" y1="21" x2="16" y2="21"/>',
    'appliques'    => '<rect x="3" y="6" width="2.5" height="10" rx="1"/><path d="M5.5 11h4"/><path d="M10 6h8l3 8H7z"/>',
    'lampesaposer' => '<path d="M6 3h12l3 9H3z"/><line x1="12" y1="12" x2="12" y2="18"/><path d="M7 21h10l-1-3H8z"/>',
    'accessoires'  => '<path d="M9 18h6"/><path d="M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5V16h8v-2.5A6 6 0 0 0 12 3z"/>',
    'carte-cadeau' => '<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M5 12v9h14v-9"/><line x1="12" y1="8" x2="12" y2="21"/><path d="M12 8C10 4 6 4 6 6.5S12 8 12 8z"/><path d="M12 8c2-4 6-4 6-1.5S12 8 12 8z"/>',
  ];
  if (!isset($p[$slug])) return '';
  return '<svg class="mm-tile-ico" width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' . $p[$slug] . '</svg>';
}

/** Liens « L'atelier » : menu WordPress « primary » sans ce qui est déjà plus haut. */
function sapi_menu_mobile_links() {
  $locations = get_nav_menu_locations();
  if (empty($locations['primary'])) return [];
  $items = wp_get_nav_menu_items($locations['primary']);
  if (!$items) return [];

  $skip_ids = [];
  $links = [];
  foreach ($items as $it) {
    $path = trim((string) wp_parse_url($it->url, PHP_URL_PATH), '/');
    $home = untrailingslashit($it->url) === untrailingslashit(home_url('/'))
      || ($it->object === 'page' && (int) $it->object_id === (int) get_option('page_on_front'));
    $is_skip = $home                                 // Accueil (le logo y mène)
      || $path === 'mes-creations'                   // Mes créations : les tuiles
      || $path === 'sur-mesure'                      // Sur mesure : l'encadré
      || in_array((int) $it->menu_item_parent, $skip_ids, true); // sous-menu de ce qui précède
    if ($is_skip) { $skip_ids[] = (int) $it->ID; continue; }
    // Pas de sous-niveaux au téléphone : un sous-élément ajouté dans Apparence > Menus
    // n'apparaît pas dans ce menu (seuls les éléments de premier niveau).
    if ((int) $it->menu_item_parent !== 0) continue;
    $links[] = ['title' => $it->title, 'url' => $it->url, 'path' => $path, 'target' => $it->target];
  }
  return $links;
}

/** Picto d'un lien « L'atelier », d'après son adresse. */
function sapi_menu_mobile_icon($path) {
  $p = [
    'inspiration'       => '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    'lumiere-dartisan'  => '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    'conseils-eclaires' => '<path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"/>',
    'contact'           => '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  ];
  $d = isset($p[$path]) ? $p[$path] : '<circle cx="12" cy="12" r="3"/>';
  return '<svg class="mm-ico" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' . $d . '</svg>';
}

/** Contenu du panneau. $suivi_url : page de suivi ('' si elle n'existe pas). */
function sapi_menu_mobile_render($logo_url, $logo_alt, $suivi_url) {
  $surmesure = get_page_by_path('sur-mesure');
  $surmesure_url = ($surmesure && $surmesure->post_status === 'publish') ? get_permalink($surmesure) : '';
  $creations = get_page_by_path('mes-creations');
  $creations_url = ($creations && $creations->post_status === 'publish') ? get_permalink($creations) : (function_exists('wc_get_page_permalink') ? wc_get_page_permalink('shop') : home_url('/'));
  $count = function_exists('sapi_maison_cart_count') ? sapi_maison_cart_count() : 0;
  ?>
  <div class="mm-panel" role="dialog" aria-modal="true" aria-label="<?php esc_attr_e('Menu', 'theme-sapi-maison'); ?>">
    <div class="mm-top">
      <a class="mm-logo" href="<?php echo esc_url(home_url('/')); ?>"><img src="<?php echo esc_url($logo_url); ?>" alt="<?php echo esc_attr($logo_alt); ?>" width="42" height="42"></a>
      <button class="mobile-menu-close" aria-label="<?php esc_attr_e('Fermer le menu', 'theme-sapi-maison'); ?>">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
      </button>
    </div>

    <nav class="mm-scroll" aria-label="<?php esc_attr_e('Menu mobile', 'theme-sapi-maison'); ?>">
      <button type="button" class="mm-search">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.35-4.35"></path></svg>
        <?php esc_html_e('Rechercher un luminaire…', 'theme-sapi-maison'); ?>
      </button>

      <?php $tiles = sapi_menu_mobile_tiles(); if ($tiles) : ?>
      <p class="mm-title"><?php esc_html_e('Mes créations', 'theme-sapi-maison'); ?></p>
      <div class="mm-tiles">
        <?php foreach ($tiles as $t) : ?>
          <a class="mm-tile" href="<?php echo esc_url($t['url']); ?>">
            <?php echo sapi_menu_mobile_cat_icon($t['slug']); // SVG fixe ?>
            <span><?php echo esc_html($t['name']); ?></span>
          </a>
        <?php endforeach; ?>
      </div>
      <?php endif; ?>
      <a class="mm-all" href="<?php echo esc_url($creations_url); ?>"><?php esc_html_e('Voir toutes les créations', 'theme-sapi-maison'); ?> <span aria-hidden="true">→</span></a>

      <?php if ($surmesure_url) : ?>
      <a class="mm-surmesure" href="<?php echo esc_url($surmesure_url); ?>">
        <span class="mm-surmesure-ic" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg></span>
        <span><b><?php esc_html_e('Un luminaire sur mesure', 'theme-sapi-maison'); ?></b><small><?php esc_html_e('Taille, bois, couleur : Robin le dessine avec vous', 'theme-sapi-maison'); ?></small></span>
      </a>
      <?php endif; ?>

      <?php $links = sapi_menu_mobile_links(); if ($links) : ?>
      <p class="mm-title"><?php esc_html_e("L'atelier", 'theme-sapi-maison'); ?></p>
      <ul class="mm-links">
        <?php foreach ($links as $l) : ?>
          <?php $courant = untrailingslashit($l['url']) === untrailingslashit(home_url(add_query_arg([]))); ?>
          <li><a href="<?php echo esc_url($l['url']); ?>"<?php echo $l['target'] === '_blank' ? ' target="_blank" rel="noopener"' : ''; ?><?php echo $courant ? ' aria-current="page"' : ''; ?>><?php echo sapi_menu_mobile_icon($l['path']); // SVG fixe ?><?php echo esc_html($l['title']); ?><span class="mm-chev" aria-hidden="true">›</span></a></li>
        <?php endforeach; ?>
      </ul>
      <?php endif; ?>
    </nav>

    <div class="mm-foot<?php echo $suivi_url ? '' : ' mm-foot--seul'; ?>">
      <?php if ($suivi_url) : ?>
      <a class="mm-btn mm-btn--suivi" href="<?php echo esc_url($suivi_url); ?>">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1" y="3" width="15" height="13"></rect><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"></polygon><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle></svg>
        <?php esc_html_e('Ma commande', 'theme-sapi-maison'); ?>
      </a>
      <?php endif; ?>
      <button type="button" class="mm-btn mm-btn--panier">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
        <?php esc_html_e('Panier', 'theme-sapi-maison'); ?>
        <span class="cart-count<?php echo $count === 0 ? ' cart-count--empty' : ''; ?>"><?php echo $count > 0 ? esc_html($count) : ''; ?></span>
      </button>
    </div>
  </div>
  <?php
}
