<?php
/**
 * Taille des photos « plein cadre » demandée au navigateur (17/12/2026).
 *
 * PROBLÈME
 * Pour choisir un fichier dans le srcset, le navigateur lit l'attribut `sizes`.
 * WordPress le calcule d'après la largeur du FICHIER, pas d'après la place que
 * la photo occupe. Et ces photos sont en object-fit: cover : une photo
 * horizontale dans un cadre vertical (téléphone) est agrandie jusqu'à remplir la
 * HAUTEUR, donc bien plus large que l'écran. Le navigateur prenait un fichier
 * trop petit, puis l'étirait : photo floue.
 *
 * CE QUE FAIT CE FICHIER
 * Un tableau unique, classe CSS => taille du cadre, et un `sizes` calculé avec
 * les proportions réelles de chaque photo : max(largeur, hauteur × ratio).
 * Aucun gabarit à modifier : il suffit que l'<img> sorte de
 * wp_get_attachment_image() ou sapi_image() avec l'une des classes du tableau.
 *
 * SI UNE MISE EN PAGE CHANGE
 * Mettre à jour la ligne correspondante. Trop grand = page plus lourde, trop
 * petit = photo floue. Les mesures ont été prises de 390 à 1920 px de large.
 */

if (!defined('ABSPATH')) exit;

/**
 * Cadres : liste de [largeur d'écran max en px ou null, largeur CSS, hauteur CSS].
 * Du plus petit écran au plus grand ; la dernière ligne (null) vaut pour le reste.
 */
function sapi_image_frames() {
  return [
    // Accueil
    'carousel-slide-img'     => [[null, '100vw', '90vh']],
    'collection-visual-img'  => [[768, '70vw', '105vw'], [null, 'min(28vw, 440px)', 'min(42vw, 660px)']],
    'creation-star-img'      => [[880, '96vw', '280px'], [null, 'min(45vw, 720px)', '690px']],
    'home-atelier__bgimg'    => [[768, '100vw', '1030px'], [null, '100vw', '880px']],
    'quote-band__bg'         => [[700, '100vw', '98vh'], [null, '100vw', '72vh']],
    'newsletter__bg'         => [[null, '106vw', '490px']],
    // Fiche produit
    'product-slideshow-img'  => [[768, '100vw', '85vh'], [null, '100vw', '88vh']],
    'gallery-main-image'     => [[600, '92vw', '70vw'], [1024, '92vw', '92vw'], [null, 'min(42vw, 605px)', 'min(42vw, 605px)']],
    'gallery-slide-extra'    => [[null, '92vw', '70vw']], // visibles sur mobile seulement
    'client-photo-image'     => [[768, '94vw', '53vw'], [null, 'min(88vw, 1104px)', '473px']],
    // Pages catégories
    'showcase-bg'            => [[600, '88vw', '250px'], [null, 'min(75vw, 1070px)', '450px']],
    'category-editorial-img' => [[768, '100vw', '480px'], [null, '100vw', '1400px']],
    // Autres pages
    'steps-slide-image-img'  => [[768, '85vw', '460px'], [null, '525px', '540px']],
    'artisan-quote-img'      => [[null, '100vw', '410px']],
    'surmesure-hero-bg-img'  => [[768, '100vw', '60vh'], [null, '100vw', '70vh']],
    'advice-hero-artisan-img' => [[768, '100vw', '370px'], [null, '100vw', '500px']],
    'contact-hero-img'       => [[768, '100vw', '320px'], [null, '100vw', '480px']],
    'star-hero__bg'          => [[768, '100vw', '85vh'], [null, '100vw', '100vh']],
  ];
}

/**
 * Attribut `sizes` d'une photo plein cadre, ou '' si la classe n'est pas connue
 * ou si les dimensions de la photo manquent (WordPress garde alors le sien).
 *
 * Sur téléphone, la taille est plafonnée à 1024 px CSS, et les écrans ×3 sont
 * servis comme des ×2 : la différence ne se voit pas, le poids si.
 * (0.66 et pas 0.667 : 1024 × 0.667 × 3 dépasse 2048 d'un pixel, et le
 * navigateur sauterait au fichier original.)
 */
function sapi_image_cover_sizes($attachment_id, $class) {
  $frames = sapi_image_frames();
  if (!isset($frames[$class])) return '';

  $meta = wp_get_attachment_metadata($attachment_id);
  if (empty($meta['width']) || empty($meta['height'])) return '';
  // number_format : toujours un point décimal, quelle que soit la langue du serveur.
  $ratio = number_format($meta['width'] / $meta['height'], 3, '.', '');

  $phone   = 768;
  $covered = 0; // largeur d'écran déjà couverte par les entrées précédentes
  $entries = [];
  foreach ($frames[$class] as list($max_width, $width, $height)) {
    $size = "max($width, calc($height * $ratio))";

    if ($covered < $phone) {
      $small = "min(1024px, $size)";
      $limit = $max_width === null ? $phone : min($phone, $max_width);
      $entries[] = "(max-width: {$limit}px) and (min-resolution: 2.5dppx) calc($small * 0.66)";
      $entries[] = "(max-width: {$limit}px) $small";
      $covered = $limit;
    }
    if ($max_width === null) {
      $entries[] = $size;
    } elseif ($max_width > $phone) {
      $entries[] = "(max-width: {$max_width}px) $size";
      $covered = $max_width;
    }
  }
  return implode(', ', $entries);
}

/**
 * Remplace le `sizes` de WordPress, y compris son préfixe « auto » des images
 * lazy, qui ne tient compte que de la largeur du cadre.
 */
add_filter('wp_get_attachment_image_attributes', function ($attr, $attachment) {
  if (empty($attr['srcset']) || empty($attr['class']) || empty($attachment->ID)) return $attr;

  foreach (preg_split('/\s+/', $attr['class'], -1, PREG_SPLIT_NO_EMPTY) as $class) {
    $sizes = sapi_image_cover_sizes($attachment->ID, $class);
    if ($sizes !== '') {
      $attr['sizes'] = $sizes;
      break;
    }
  }
  return $attr;
}, 20, 2);
