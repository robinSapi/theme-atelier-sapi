<?php
/**
 * Articles de la commande dans les e-mails - Atelier Sâpi
 *
 * Surcharge de woocommerce/templates/emails/email-order-items.php (base v11.2.0).
 * Appelé par email-order-details.php (même dossier) : une ligne par article.
 *
 * UNE LIGNE = la photo du produit (72 px, coins arrondis) à gauche ; au milieu
 * le nom, la catégorie et les options choisies (taille, essence, ampoule...),
 * puis la quantité ; le prix à droite.
 *
 * Photo : l'image de la variation si elle en a une, sinon celle du produit,
 * au format carré « vignette » de WooCommerce. Pas d'image : image par défaut
 * de WooCommerce.
 * Options : les mêmes que sur la commande (fonction WooCommerce wc_display_item_meta),
 * séparées par un point médian.
 *
 * Les points d'accroche WooCommerce sont conservés (woocommerce_order_item_meta_start,
 * woocommerce_order_item_meta_end, filtres sur le nom, la vignette et la quantité).
 *
 * @package theme-sapi-maison
 * @version 11.2.0
 */

defined( 'ABSPATH' ) || exit;

$sapi_texte = "font-family:'Montserrat',Arial,Helvetica,sans-serif;";
$sapi_gris  = '#717171';

// Pour savoir quelle ligne est la dernière (elle n'a pas de filet en dessous).
$sapi_visibles = array_filter(
	$items,
	function ( $item ) {
		/** This filter is documented below. */
		return apply_filters( 'woocommerce_order_item_visible', true, $item );
	}
);
$sapi_derniere = array_key_last( $sapi_visibles );

foreach ( $items as $item_id => $item ) :
	/**
	 * Email Order Item Visibility hook.
	 *
	 * @since 2.1.0
	 */
	if ( ! apply_filters( 'woocommerce_order_item_visible', true, $item ) ) {
		continue;
	}

	$product       = $item->get_product();
	$sku           = '';
	$purchase_note = '';
	$categorie     = '';
	$image_url     = '';

	if ( is_object( $product ) ) {
		$sku           = $product->get_sku();
		$purchase_note = $product->get_purchase_note();
		if ( $product->get_image_id() ) {
			// Taille « thumbnail » (150 x 150) : la seule toujours recadrée en carré sur le site.
			$image_url = wp_get_attachment_image_url( $product->get_image_id(), 'thumbnail' );
		}
		// Catégorie : la catégorie principale choisie dans Yoast, sinon la première du produit
		// (le produit parent pour une variation).
		$sapi_produit_id = $product->get_parent_id() ? $product->get_parent_id() : $product->get_id();
		$sapi_principale = (int) get_post_meta( $sapi_produit_id, '_yoast_wpseo_primary_product_cat', true );
		$sapi_terme      = $sapi_principale ? get_term( $sapi_principale, 'product_cat' ) : null;
		if ( $sapi_terme && ! is_wp_error( $sapi_terme ) ) {
			$categorie = $sapi_terme->name;
		} else {
			$sapi_categories = get_the_terms( $sapi_produit_id, 'product_cat' );
			if ( $sapi_categories && ! is_wp_error( $sapi_categories ) ) {
				$categorie = $sapi_categories[0]->name;
			}
		}
		// Pas de catégorie quand elle répète le nom (ex. « Carte cadeau »).
		if ( 0 === strcasecmp( $categorie, $item->get_name() ) ) {
			$categorie = '';
		}
	}

	// Pas de photo (produit supprimé, image effacée) : image par défaut de WooCommerce.
	if ( ! $image_url ) {
		$image_url = wc_placeholder_img_src( 'thumbnail' );
	}

	$sapi_image = '<img src="' . esc_url( $image_url ) . '" width="72" height="72" alt="" style="display:block;width:72px;height:72px;border-radius:10px;border:1px solid #EFE6D8;">';

	// Filet sous chaque article, sauf le dernier. Si l'article a une note d'achat,
	// le filet passe sous la note pour qu'elle reste rattachée à son article.
	$sapi_note_affichee = $show_purchase_note && $purchase_note;
	$sapi_filet_bas     = ( $item_id === $sapi_derniere ) ? '' : 'border-bottom:1px solid #EFE6D8;';
	$sapi_filet         = $sapi_note_affichee ? '' : $sapi_filet_bas;

	/**
	 * Email Order Item Class hook.
	 *
	 * @since 2.1.0
	 */
	$order_item_class = apply_filters( 'woocommerce_order_item_class', 'order_item', $item, $order );
	?>
	<tr class="<?php echo esc_attr( $order_item_class ); ?>">
		<td style="padding:14px 0;<?php echo $sapi_filet; ?>">
			<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
				<tr>
					<?php if ( $show_image ) : ?>
					<td width="86" valign="middle" style="padding:0;">
						<?php
						/**
						 * Email Order Item Thumbnail hook.
						 *
						 * @since 2.1.0
						 */
						echo wp_kses_post( apply_filters( 'woocommerce_order_item_thumbnail', $sapi_image, $item ) );
						?>
					</td>
					<?php endif; ?>
					<td valign="middle" style="padding:0 12px 0 0;<?php echo $sapi_texte; ?>">
						<p style="margin:0;<?php echo $sapi_texte; ?>font-size:15px;line-height:20px;font-weight:700;color:#323232;">
							<?php
							/**
							 * Order Item Name hook.
							 *
							 * @since 2.1.0
							 */
							echo wp_kses_post( apply_filters( 'woocommerce_order_item_name', $item->get_name(), $item, false ) );

							// Référence (SKU) : seulement dans les e-mails envoyés à la boutique.
							if ( $show_sku && $sku ) {
								echo wp_kses_post( ' <span style="font-weight:400;color:' . $sapi_gris . ';">(#' . $sku . ')</span>' );
							}
							?>
						</p>
						<?php
						/**
						 * Allow other plugins to add additional product information.
						 *
						 * @since 2.3.0
						 */
						do_action( 'woocommerce_order_item_meta_start', $item_id, $item, $order, $plain_text );

						// Catégorie et options choisies, sur une ligne : « Suspension · Taille : Ø50 cm · Essence : Peuplier ».
						$sapi_options = wc_display_item_meta(
							$item,
							array(
								'before'       => '',
								'after'        => '',
								'separator'    => ' &middot; ',
								'echo'         => false,
								'label_before' => '<span>',
								'label_after'  => ' :</span> ',
							)
						);
						$sapi_ligne = trim( esc_html( $categorie ) . ( $categorie && $sapi_options ? ' &middot; ' : '' ) . $sapi_options );
						if ( $sapi_ligne ) :
							?>
						<p style="margin:3px 0 0;<?php echo $sapi_texte; ?>font-size:12.5px;line-height:18px;color:<?php echo $sapi_gris; ?>;">
							<?php
							// Comme WooCommerce : on retire les blocs (paragraphes) des options, on garde les liens.
							echo wp_kses(
								$sapi_ligne,
								array(
									'br'   => array(),
									'span' => array(),
									'a'    => array(
										'href'   => true,
										'target' => true,
										'rel'    => true,
										'title'  => true,
									),
								)
							);
							?>
						</p>
							<?php
						endif;

						/**
						 * Allow other plugins to add additional product information.
						 *
						 * @since 2.3.0
						 */
						do_action( 'woocommerce_order_item_meta_end', $item_id, $item, $order, $plain_text );

						// Quantité (barrée puis corrigée si une partie a été remboursée).
						$qty          = $item->get_quantity();
						$refunded_qty = $order->get_qty_refunded_for_item( $item_id );
						if ( $refunded_qty ) {
							$qty_display = '<del>' . esc_html( $qty ) . '</del> <ins>' . esc_html( $qty - ( $refunded_qty * -1 ) ) . '</ins>';
						} else {
							$qty_display = esc_html( $qty );
						}
						/**
						 * Email Order Item Quantity hook.
						 *
						 * @since 2.4.0
						 */
						$quantity = apply_filters( 'woocommerce_email_order_item_quantity', $qty_display, $item );
						if ( '' !== $quantity ) :
							?>
						<p style="margin:3px 0 0;<?php echo $sapi_texte; ?>font-size:12.5px;line-height:18px;color:<?php echo $sapi_gris; ?>;">
							<?php echo esc_html__( 'Quantity', 'woocommerce' ) . ' : ' . wp_kses_post( $quantity ); ?>
						</p>
						<?php endif; ?>
					</td>
					<td align="right" valign="middle" style="padding:0;<?php echo $sapi_texte; ?>font-size:15px;font-weight:600;color:#323232;white-space:nowrap;">
						<?php echo wp_kses_post( $order->get_formatted_line_subtotal( $item ) ); ?>
					</td>
				</tr>
			</table>
		</td>
	</tr>
	<?php
	// Note d'achat du produit (réglée dans la fiche produit > Avancé), si elle existe.
	if ( $sapi_note_affichee ) :
		?>
	<tr>
		<td style="padding:0 0 14px;<?php echo $sapi_filet_bas; ?><?php echo $sapi_texte; ?>font-size:13px;line-height:20px;color:#585858;">
			<?php echo wp_kses_post( wpautop( do_shortcode( $purchase_note ) ) ); ?>
		</td>
	</tr>
		<?php
	endif;
endforeach;
