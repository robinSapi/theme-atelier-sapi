<?php
/**
 * E-mail client « Commande terminée (envoi : partie ; retrait : prête) » - Atelier Sâpi
 *
 * Surcharge de woocommerce/templates/emails/customer-completed-order.php (base v10.4.0).
 * Maquette validée par Robin le 11/12/2026 : business/docs/emails/emails-commande-avant-apres.html
 *
 * ORDRE : Bonjour, le texte d'introduction réglé dans l'admin (envoi ou retrait) et, pour un retrait, l'adresse de l'atelier, puis le « contenu additionnel » (signé Robin),
 * puis le cadre des étapes avec le bouton « Suivre ma commande », puis le détail de la commande.
 * Différences avec le modèle d'origine : le contenu additionnel remonte avant le détail,
 * le cadre des étapes est ajouté, la phrase « Voici un rappel de votre commande » est retirée
 * (le détail porte déjà son titre « Votre commande »).
 * « Terminée » part à la création de l'étiquette Colissimo (envoi) ou quand Robin passe
 * une commande à retirer en « Terminée », luminaire prêt (retrait). Objet et titre du
 * retrait : filtres de inc/sapi-emails-commande.php.
 * Les textes se règlent dans WooCommerce > Réglages > E-mails (voir inc/sapi-emails-commande.php).
 * Points d'accroche WooCommerce conservés. Si WooCommerce > État signale ce fichier comme
 * obsolète après une mise à jour : comparer avec le nouveau fichier d'origine.
 *
 * @package theme-sapi-maison
 * @version 10.4.0
 */

use Automattic\WooCommerce\Utilities\FeaturesUtil;

defined( 'ABSPATH' ) || exit;

$email_improvements_enabled = FeaturesUtil::feature_is_enabled( 'email_improvements' );

/*
 * @hooked WC_Emails::email_header() Output the email header
 */
do_action( 'woocommerce_email_header', $email_heading, $email ); ?>

<?php echo $email_improvements_enabled ? '<div class="email-introduction">' : ''; ?>
<p>
<?php
if ( ! empty( $order->get_billing_first_name() ) ) {
	/* translators: %s: Customer first name */
	printf( esc_html__( 'Hi %s,', 'woocommerce' ), esc_html( $order->get_billing_first_name() ) );
} else {
	printf( esc_html__( 'Hi,', 'woocommerce' ) );
}
?>
</p>
<?php
$sapi_intro = function_exists( 'sapi_emails_intro_html' ) ? sapi_emails_intro_html( $order, $email ) : null;
if ( null !== $sapi_intro ) :
	echo $sapi_intro; // texte réglé dans l'admin, passé par wp_kses_post
else :
	// Champ vidé : phrase d'origine de WooCommerce.
	?>
	<p><?php esc_html_e( 'We have finished processing your order.', 'woocommerce' ); ?></p>
<?php endif; ?>
<?php
// Sâpi : retrait à l'atelier, adresse du point de retrait sous l'introduction.
if ( function_exists( 'sapi_emails_is_pickup' ) && sapi_emails_is_pickup( $order ) ) {
	echo sapi_emails_pickup_address_html( $order ); // lignes échappées dans la fonction
}
?>
<?php echo $email_improvements_enabled ? '</div>' : ''; ?>

<?php
/**
 * Show user-defined additional content - this is set in each email's settings.
 * Sâpi : affiché avant les étapes, juste sous le texte de Robin.
 */
if ( $additional_content ) {
	echo $email_improvements_enabled ? '<table border="0" cellpadding="0" cellspacing="0" width="100%" role="presentation"><tr><td class="email-additional-content">' : '';
	echo wp_kses_post( wpautop( wptexturize( $additional_content ) ) );
	echo $email_improvements_enabled ? '</td></tr></table>' : '';
}

// Sâpi : étapes du suivi et bouton « Suivre ma commande » (inc/sapi-suivi-commande.php).
if ( function_exists( 'sapi_suivi_email_card' ) ) {
	echo sapi_suivi_email_card( $order, 4 ); // HTML construit et échappé dans la fonction
}

/*
 * @hooked WC_Emails::order_details() Shows the order details table.
 * @hooked WC_Structured_Data::generate_order_data() Generates structured data.
 * @hooked WC_Structured_Data::output_structured_data() Outputs structured data.
 * @since 2.5.0
 */
do_action( 'woocommerce_email_order_details', $order, $sent_to_admin, $plain_text, $email );

/*
 * @hooked WC_Emails::order_meta() Shows order meta data.
 */
do_action( 'woocommerce_email_order_meta', $order, $sent_to_admin, $plain_text, $email );

/*
 * @hooked WC_Emails::customer_details() Shows customer details
 * @hooked WC_Emails::email_address() Shows email address
 */
do_action( 'woocommerce_email_customer_details', $order, $sent_to_admin, $plain_text, $email );

/*
 * @hooked WC_Emails::email_footer() Output the email footer
 */
do_action( 'woocommerce_email_footer', $email );
