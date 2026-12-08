<?php
/**
 * Adresses dans les e-mails - Atelier Sâpi
 *
 * Surcharge de woocommerce/templates/emails/email-addresses.php (base v11.3.0).
 *
 * Deux petites cartes côte à côte, comme sur la page « Suivre ma commande » :
 * « Livraison » à gauche (seulement si la commande est livrée à une adresse),
 * « Facturation » à droite, avec le téléphone et l'e-mail du client.
 * Le point d'accroche woocommerce_email_customer_address_section est conservé
 * dans chaque carte, pour les extensions qui y ajoutent des informations.
 *
 * @package theme-sapi-maison
 * @version 11.3.0
 */

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

$address  = $order->get_formatted_billing_address();
$shipping = $order->get_formatted_shipping_address();

$sapi_texte    = "font-family:'Montserrat',Arial,Helvetica,sans-serif;";
$sapi_livraison = ! wc_ship_to_billing_address_only() && $order->needs_shipping_address() && $shipping;

// Style commun des deux cartes.
$sapi_carte  = 'background-color:#FFFFFF;border:1px solid #EFE6D8;border-radius:12px;';
$sapi_titre  = 'margin:0 0 6px;' . $sapi_texte . 'font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;color:#937D68;';
$sapi_lignes = 'margin:0;' . $sapi_texte . 'font-size:13px;line-height:20px;font-style:normal;color:#585858;';
?>
<table id="addresses" width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="margin:22px 0 8px;">
	<tr>
		<?php if ( $sapi_livraison ) : ?>
		<td width="50%" valign="top" style="padding:0 6px 0 0;">
			<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="<?php echo $sapi_carte; ?>">
				<tr>
					<td style="padding:14px 16px;">
						<p style="<?php echo $sapi_titre; ?>"><?php esc_html_e( 'Livraison', 'theme-sapi-maison' ); ?></p>
						<address style="<?php echo $sapi_lignes; ?>">
							<?php echo wp_kses_post( $shipping ); ?>
							<?php if ( $order->get_shipping_phone() ) : ?>
								<br><?php echo wc_make_phone_clickable( $order->get_shipping_phone() ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
							<?php endif; ?>
							<?php
							/**
							 * Fires after the core address fields in emails.
							 *
							 * @since 8.6.0
							 */
							do_action( 'woocommerce_email_customer_address_section', 'shipping', $order, $sent_to_admin, false );
							?>
						</address>
					</td>
				</tr>
			</table>
		</td>
		<?php endif; ?>
		<td width="50%" valign="top" style="padding:0 0 0 <?php echo $sapi_livraison ? '6px' : '0'; ?>;">
			<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="<?php echo $sapi_carte; ?>">
				<tr>
					<td style="padding:14px 16px;">
						<p style="<?php echo $sapi_titre; ?>"><?php esc_html_e( 'Facturation', 'theme-sapi-maison' ); ?></p>
						<address style="<?php echo $sapi_lignes; ?>">
							<?php echo wp_kses_post( $address ? $address : esc_html__( 'N/A', 'woocommerce' ) ); ?>
							<?php if ( $order->get_billing_phone() ) : ?>
								<br><?php echo wc_make_phone_clickable( $order->get_billing_phone() ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped ?>
							<?php endif; ?>
							<?php if ( $order->get_billing_email() ) : ?>
								<br><?php echo esc_html( $order->get_billing_email() ); ?>
							<?php endif; ?>
							<?php
							/**
							 * Fires after the core address fields in emails.
							 *
							 * @since 8.6.0
							 */
							do_action( 'woocommerce_email_customer_address_section', 'billing', $order, $sent_to_admin, false );
							?>
						</address>
					</td>
				</tr>
			</table>
		</td>
		<?php if ( ! $sapi_livraison ) : ?>
		<td width="50%" style="padding:0;">&nbsp;</td>
		<?php endif; ?>
	</tr>
</table>
