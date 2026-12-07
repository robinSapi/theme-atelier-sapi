<?php
$is_simplified = function_exists('is_cart') && (is_cart() || is_checkout());
$logo_id  = get_theme_mod('custom_logo');
$logo_url = $logo_id ? wp_get_attachment_image_url($logo_id, 'full') : home_url('/wp-content/uploads/2024/12/logo_sapi.svg');
$logo_alt = get_bloginfo('name');
?><!doctype html>
<html <?php language_attributes(); ?>>
<head>
  <meta charset="<?php bloginfo('charset'); ?>">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <?php wp_head(); ?>
</head>
<body <?php body_class(); ?>>
<?php wp_body_open(); ?>

<a class="skip-to-content" href="#main-content"><?php esc_html_e('Aller au contenu', 'theme-sapi-maison'); ?></a>

<?php if ($is_simplified) : ?>

<header class="site-header site-header--simplified">
  <div class="header-inner header-inner--centered">
    <div class="site-logo">
      <a href="<?php echo esc_url(home_url('/')); ?>">
        <img src="<?php echo esc_url($logo_url); ?>" alt="<?php echo esc_attr($logo_alt); ?>" class="custom-logo">
      </a>
    </div>
  </div>
</header>

<?php else : ?>

<header class="site-header">
  <div class="header-inner">
    <div class="site-logo">
      <a href="<?php echo esc_url(home_url('/')); ?>">
        <img src="<?php echo esc_url($logo_url); ?>" alt="<?php echo esc_attr($logo_alt); ?>" class="custom-logo">
      </a>
    </div>

    <!-- Menu Desktop -->
    <?php
    wp_nav_menu([
      'theme_location' => 'primary',
      'container'      => 'nav',
      'container_class' => 'primary-nav',
      'container_aria_label' => __('Menu principal', 'theme-sapi-maison'),
      'menu_class'     => 'nav-menu',
      'menu_id'        => '',
      'fallback_cb'    => 'sapi_fallback_primary_menu',
    ]);
    ?>

    <div class="header-actions">
      <!-- Global Search Button -->
      <button class="search-toggle" aria-label="<?php esc_attr_e('Rechercher', 'theme-sapi-maison'); ?>" aria-expanded="false" aria-controls="global-search-modal" title="Rechercher (Ctrl+K)">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="8"></circle>
          <path d="m21 21-4.35-4.35"></path>
        </svg>
      </button>

      <button class="cart-link mini-cart-toggle" aria-label="<?php esc_attr_e('Ouvrir le panier', 'theme-sapi-maison'); ?>" aria-expanded="false" aria-controls="mini-cart">
        <span class="cart-icon">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M6 2L3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/>
            <line x1="3" y1="6" x2="21" y2="6"/>
            <path d="M16 10a4 4 0 0 1-8 0"/>
          </svg>
        </span>
        <?php $cart_count = sapi_maison_cart_count(); ?>
        <span class="cart-count<?php echo $cart_count === 0 ? ' cart-count--empty' : ''; ?>" aria-live="polite" aria-atomic="true"><?php echo $cart_count > 0 ? esc_html($cart_count) : ''; ?></span>
      </button>

      <?php $sapi_suivi_url = function_exists('sapi_suivi_page_url') ? sapi_suivi_page_url() : ''; ?>
      <?php if ($sapi_suivi_url) : ?>
      <!-- Suivre ma commande, après le panier (ordinateur ; au téléphone, dans le menu) -->
      <a class="order-track-link" href="<?php echo esc_url($sapi_suivi_url); ?>" aria-label="<?php esc_attr_e('Suivre ma commande', 'theme-sapi-maison'); ?>" data-tip="<?php esc_attr_e('Suivre ma commande', 'theme-sapi-maison'); ?>">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/>
          <path d="M15 18H9"/>
          <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/>
          <circle cx="17" cy="18" r="2"/>
          <circle cx="7" cy="18" r="2"/>
        </svg>
      </a>
      <?php endif; ?>

      <!-- Menu Burger Toggle -->
      <button class="menu-toggle" aria-label="Menu" aria-expanded="false" aria-controls="mobile-menu">
        <span class="menu-burger">
          <span class="burger-line"></span>
          <span class="burger-line"></span>
          <span class="burger-line"></span>
        </span>
        <span class="menu-toggle-text">Menu</span>
      </button>
    </div>
  </div>

  <!-- Mobile Menu Overlay -->
  <div class="mobile-menu-overlay" id="mobile-menu">
    <button class="mobile-menu-close" aria-label="<?php esc_attr_e('Fermer le menu', 'theme-sapi-maison'); ?>">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <line x1="18" y1="6" x2="6" y2="18"></line>
        <line x1="6" y1="6" x2="18" y2="18"></line>
      </svg>
    </button>
    <?php
    wp_nav_menu([
      'theme_location' => 'primary',
      'container'      => 'nav',
      'container_class' => 'mobile-menu-nav',
      'container_aria_label' => __('Menu mobile', 'theme-sapi-maison'),
      'menu_class'     => 'mobile-nav-menu',
      'menu_id'        => 'mobile-nav-menu',
      'fallback_cb'    => 'sapi_fallback_mobile_menu',
    ]);
    ?>
    <?php if ($sapi_suivi_url) : ?>
    <a class="mobile-menu-track" href="<?php echo esc_url($sapi_suivi_url); ?>">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>
      <?php esc_html_e('Suivre ma commande', 'theme-sapi-maison'); ?>
    </a>
    <?php endif; ?>
  </div>

  <!-- Mini Cart Sliding Panel -->
  <div class="mini-cart" id="mini-cart" aria-hidden="true">
    <div class="mini-cart-header">
      <h3><?php esc_html_e('Votre panier', 'theme-sapi-maison'); ?></h3>
      <button class="mini-cart-close" aria-label="<?php esc_attr_e('Fermer le panier', 'theme-sapi-maison'); ?>">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
    </div>
    <?php if (function_exists('sapi_render_mini_cart_contents')) : ?>
      <?php sapi_render_mini_cart_contents(); ?>
    <?php endif; ?>
    <?php if (function_exists('WC') && WC()->cart) : ?>
    <div class="mini-cart-footer">
      <div class="mini-cart-total">
        <span><?php esc_html_e('Total', 'theme-sapi-maison'); ?></span>
        <strong class="total-amount"><?php echo WC()->cart->get_cart_total(); ?></strong>
      </div>
      <a href="<?php echo esc_url(wc_get_cart_url()); ?>" class="btn-view-cart">
        <?php esc_html_e('Voir le panier', 'theme-sapi-maison'); ?>
      </a>
      <a href="<?php echo esc_url(wc_get_checkout_url()); ?>" class="btn-checkout">
        <?php esc_html_e('Commander', 'theme-sapi-maison'); ?> →
      </a>
    </div>
    <?php endif; ?>
  </div>
  <div class="mini-cart-overlay" id="mini-cart-overlay"></div>
  <?php if (function_exists('sapi_render_cart_suggestions')) sapi_render_cart_suggestions(); ?>

  <!-- Global Search Modal -->
  <div class="global-search-modal" id="global-search-modal" aria-hidden="true">
    <div class="global-search-content">
      <div class="global-search-header">
        <svg class="search-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8"></circle>
          <path d="m21 21-4.35-4.35"></path>
        </svg>
        <input
          type="text"
          id="global-search-input"
          class="global-search-input"
          placeholder="<?php esc_attr_e('Rechercher un luminaire...', 'theme-sapi-maison'); ?>"
          autocomplete="off"
          aria-label="<?php esc_attr_e('Recherche globale', 'theme-sapi-maison'); ?>"
        />
        <button class="global-search-close" aria-label="<?php esc_attr_e('Fermer la recherche', 'theme-sapi-maison'); ?>">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </div>
      <div class="global-search-results">
        <div class="search-results-empty">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="11" cy="11" r="8"></circle>
            <path d="m21 21-4.35-4.35"></path>
          </svg>
          <p><?php esc_html_e('Commencez à taper pour rechercher...', 'theme-sapi-maison'); ?></p>
        </div>
        <ul class="search-results-list" style="display: none;"></ul>
      </div>
    </div>
  </div>
  <div class="global-search-overlay" id="global-search-overlay"></div>
</header>

<!-- Bandeau réassurance (4 items statiques) -->
<?php
require_once get_template_directory() . '/inc/template-robin-bandeau-v2.php';
sapi_robin_bandeau_v2();
?>

<?php endif; // $is_simplified ?>

<main class="site-content" id="main-content">
