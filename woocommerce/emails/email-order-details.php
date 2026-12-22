<?php
/**
 * Détail de la commande dans les e-mails - Atelier Sâpi
 *
 * Surcharge de woocommerce/templates/emails/email-order-details.php (base v11.2.0).
 * Maquette validée par Robin le 08/12/2026 : business/docs/emails/maquette-email-commande.html
 *
 * CE QUE CE FICHIER AFFICHE (dans tous les e-mails de commande, client et boutique) :
 * 1. le titre « Votre commande » avec le numéro et la date à droite ;
 * 2. les articles, un par ligne avec leur photo (fichier email-order-items.php) ;
 * 3. les totaux dans un encadré crème, le total en orange ;
 * 4. la note laissée par le client, s'il y en a une.
 * Les adresses sont dans email-addresses.php.
 *
 * CE QUI SE RÈGLE SANS TOUCHER À CE FICHIER (WooCommerce > Réglages > E-mails) :
 * l'objet, le titre de l'en-tête et le « contenu additionnel ». La phrase d'introduction
 * vient de WooCommerce (modèle de chaque e-mail), elle n'est pas modifiée ici.
 *
 * Les styles sont écrits directement sur chaque balise : c'est la seule façon
 * fiable de mettre en forme un e-mail (Gmail, Outlook ignorent souvent le CSS).
 * Les points d'accroche WooCommerce (do_action, apply_filters) sont conservés
 * pour que les extensions puissent toujours ajouter leurs informations.
 *
 * Après une mise à jour de WooCommerce, si WooCommerce > État signale ce fichier
 * comme obsolète : comparer avec le nouveau fichier d'origine et reporter les
 * points d'accroche ajoutés.
 *
 * @package theme-sapi-maison
 * @version 11.2.0
 */

defined( 'ABSPATH' ) || exit;

// Styles réutilisés (couleurs de la charte Sâpi).
$sapi_texte  = "font-family:'Montserrat',Arial,Helvetica,sans-serif;";
$sapi_titre  = "font-family:'Square Peg',Georgia,serif;";
$sapi_gris   = '#585858';
$sapi_bois   = '#937D68';
$sapi_orange = '#E35B24';

/**
 * Action hook to add custom content before order details in email.
 *
 * Le bouton « Suivre ma commande » (inc/sapi-suivi-commande.php) s'affiche ici.
 *
 * @since 2.5.0
 */
do_action( 'woocommerce_email_before_order_table', $order, $sent_to_admin, $plain_text, $email );

/**
 * Afficher ou non le numéro de commande (filtre WooCommerce).
 *
 * @since 10.8.0
 */
$display_order_number = (bool) apply_filters( 'woocommerce_email_display_order_number', true, $order, $email );

// Numéro de commande : cliquable vers l'admin dans les e-mails envoyés à la boutique.
// « n°2481 » : le titre dit déjà « Votre commande ».
$sapi_numero = sprintf(
	/* translators: %s: numéro de commande. */
	__( 'n°%s', 'theme-sapi-maison' ),
	$order->get_order_number()
);
if ( $sent_to_admin ) {
	$sapi_numero = '<a href="' . esc_url( $order->get_edit_order_url() ) . '" style="color:' . $sapi_gris . ';">' . esc_html( $sapi_numero ) . '</a>';
} else {
	$sapi_numero = esc_html( $sapi_numero );
}
?>

<!-- 1. Titre « Votre commande » -->
<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="margin:28px 0 4px;">
	<tr>
		<td style="<?php echo $sapi_titre; ?>font-size:30px;line-height:34px;color:<?php echo $sapi_bois; ?>;padding:0;">
			<?php echo $sent_to_admin ? esc_html__( 'Commande', 'theme-sapi-maison' ) : esc_html__( 'Votre commande', 'theme-sapi-maison' ); ?>
		</td>
		<?php if ( $display_order_number ) : ?>
		<td align="right" style="<?php echo $sapi_texte; ?>font-size:12.5px;color:#717171;padding:0;">
			<?php echo wp_kses_post( $sapi_numero ); ?> &middot;
			<time datetime="<?php echo esc_attr( $order->get_date_created()->format( 'c' ) ); ?>"><?php echo esc_html( wc_format_datetime( $order->get_date_created() ) ); ?></time>
		</td>
		<?php endif; ?>
	</tr>
</table>

<!-- 2. Articles (une ligne par article, voir email-order-items.php) -->
<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
	<?php
	echo wc_get_email_order_items( // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
		$order,
		array(
			'show_sku'      => $sent_to_admin,
			'show_image'    => true,
			'image_size'    => array( 72, 72 ),
			'plain_text'    => $plain_text,
			'sent_to_admin' => $sent_to_admin,
		)
	);
	?>
</table>

<!-- 3. Totaux -->
<?php
$item_totals = $order->get_order_item_totals();
// Le total est toujours affiché en dernier, même si WooCommerce ou une extension
// place d'autres lignes après lui (ex. « Moyen de paiement »).
if ( isset( $item_totals['order_total'] ) ) {
	$sapi_ligne_total = $item_totals['order_total'];
	unset( $item_totals['order_total'] );
	$item_totals['order_total'] = $sapi_ligne_total;
}
if ( $item_totals ) :
	?>
<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="margin:10px 0 0;background-color:#FBF6EA;border-radius:12px;">
	<tr>
		<td style="padding:16px 20px;">
			<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
				<?php
				foreach ( $item_totals as $key => $total ) :
					// Libellé sans les deux-points de WooCommerce (« Sous-total : » devient « Sous-total »).
					$sapi_libelle = preg_replace( '/\s*:\s*$/u', '', wp_strip_all_tags( $total['label'] ) );
					$sapi_total   = ( 'order_total' === $key );
					if ( $sapi_total ) :
						?>
				<tr>
					<td style="<?php echo $sapi_texte; ?>padding:10px 0 0;border-top:1px solid #E2D5C1;font-size:15px;font-weight:700;color:#323232;"><?php echo esc_html( $sapi_libelle ); ?></td>
					<td align="right" style="<?php echo $sapi_texte; ?>padding:10px 0 0;border-top:1px solid #E2D5C1;font-size:18px;font-weight:800;color:<?php echo $sapi_orange; ?>;"><?php echo wp_kses_post( $total['value'] ); ?></td>
				</tr>
					<?php else : ?>
				<tr>
					<td style="<?php echo $sapi_texte; ?>padding:3px 0;font-size:13.5px;color:<?php echo $sapi_gris; ?>;"><?php echo esc_html( $sapi_libelle ); ?></td>
					<td align="right" style="<?php echo $sapi_texte; ?>padding:3px 0;font-size:13.5px;color:<?php echo $sapi_gris; ?>;"><?php echo wp_kses_post( $total['value'] ); ?></td>
				</tr>
						<?php
					endif;
				endforeach;
				?>
			</table>
		</td>
	</tr>
</table>
<?php endif; ?>

<!-- 4. Note du client -->
<?php if ( $order->get_customer_note() ) : ?>
<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="margin:16px 0 0;border-left:3px solid <?php echo $sapi_bois; ?>;">
	<tr>
		<td style="padding:4px 0 4px 14px;">
			<p style="margin:0 0 3px;<?php echo $sapi_texte; ?>font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:<?php echo $sapi_bois; ?>;">
				<?php echo $sent_to_admin ? esc_html__( 'Note du client', 'theme-sapi-maison' ) : esc_html__( 'Votre note', 'theme-sapi-maison' ); ?>
			</p>
			<p style="margin:0;<?php echo $sapi_texte; ?>font-size:13.5px;line-height:21px;font-style:italic;color:<?php echo $sapi_gris; ?>;">
				<?php echo wp_kses( nl2br( wc_wptexturize_order_note( $order->get_customer_note() ) ), array( 'br' => array() ) ); ?>
			</p>
		</td>
	</tr>
</table>
<?php endif; ?>

<div style="height:8px;line-height:8px;font-size:0;">&nbsp;</div>

<?php
/**
 * Action hook to add custom content after order details in email.
 *
 * @since 2.5.0
 */
do_action( 'woocommerce_email_after_order_table', $order, $sent_to_admin, $plain_text, $email );
