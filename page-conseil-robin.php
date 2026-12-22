<?php
/**
 * Template Name: Conseil de Robin (réseaux)
 *
 * Page cachée pour les publications Instagram / Facebook / Pinterest. Pas de
 * menu ni de pied de page : la modale du Conseiller s'ouvre seule, en plein
 * écran, et c'est tout ce que le visiteur voit. La partie serveur vit dans
 * inc/sapi-conseil-reseaux.php.
 *
 * Mise en place : créer une page WordPress (slug libre, ex. /conseil/), lui
 * donner ce modèle, ne la mettre dans aucun menu. Elle est en noindex.
 */

/* ⚠️ JAMAIS EN CACHE. Le nonce et le time-trap du formulaire sont écrits dans
   le HTML : servie depuis le cache LiteSpeed au-delà de 12-24 h, la page
   refuserait chaque envoi (« la page a expiré »), et recharger resservirait
   la même page. Pour une page qui reçoit tout le trafic des pubs, bloquant. */
if (!defined('DONOTCACHEPAGE')) define('DONOTCACHEPAGE', true);
do_action('litespeed_control_set_nocache', 'landing Conseil de Robin : nonce dans le formulaire');
nocache_headers();
?><!doctype html>
<html <?php language_attributes(); ?>>
<head>
  <meta charset="<?php bloginfo('charset'); ?>">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <?php wp_head(); ?>
</head>
<body <?php body_class('sapi-landing-conseil'); ?>>
<?php wp_body_open(); ?>
<?php /* Qui parle, dès le premier écran (22/12) : on arrive ici d'une pub. */ ?>
<header class="landing-marque">
  <?php echo wp_get_attachment_image((int) get_theme_mod('custom_logo'), 'full', false, ['class' => 'landing-marque__logo', 'alt' => '', 'loading' => 'eager']); // phpcs:ignore WordPress.Security.EscapeOutput ?>
  <p class="landing-marque__texte"><strong>Atelier Sâpi</strong><span><?php esc_html_e('Luminaires en bois faits main', 'theme-sapi-maison'); ?></span></p>
</header>
<main class="landing-conseil">
  <noscript>
    <p class="landing-conseil__noscript">
      <?php esc_html_e('Le conseil de Robin a besoin de JavaScript.', 'theme-sapi-maison'); ?>
      <a href="<?php echo esc_url(home_url('/mes-creations/')); ?>"><?php esc_html_e('Voir toutes les créations', 'theme-sapi-maison'); ?></a>
    </p>
  </noscript>
</main>
<?php wp_footer(); ?>

<?php /* ⚠️ AUCUNE DEMANDE DE COOKIES SUR CETTE PAGE (décision Robin, 17/12).
         Le but ici est un seul geste : laisser son email. La fenêtre du
         snippet cookies est donc masquée, et la barre discrète posée le 24/11
         a été retirée.
         Ne rien demander vaut REFUS : ni Meta ni Pinterest ne se chargent ici
         (vérifié en prod le 17/12). Ne jamais compenser en donnant l'accord à
         la place du visiteur.
         ⚠️ Microsoft Clarity, lui, se charge sans accord, ici comme ailleurs :
         réglage de son extension, pas de cette page.
         Le suivi maison (Robin Conseiller, Trafic) n'en dépend pas.
         Le snippet n'est pas modifié : il reste maître partout ailleurs, et
         pose sa question si le visiteur continue sur le site. */ ?>
<style>body.sapi-landing-conseil #sapi-cookie-overlay { display: none !important; }</style>
</body>
</html>
