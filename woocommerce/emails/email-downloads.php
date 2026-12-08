<?php
/**
 * Téléchargements dans les e-mails - Atelier Sâpi
 *
 * Surcharge de woocommerce/templates/emails/email-downloads.php (base v10.4.0).
 * Ne s'affiche que si la commande contient un produit téléchargeable (fichier
 * vendu). Même présentation que les articles (email-order-items.php) :
 * une ligne par fichier, avec à gauche le nom du produit et la date limite,
 * à droite un bouton « Télécharger » au nom du fichier.
 *
 * Les colonnes ajoutées par une extension (filtre woocommerce_email_downloads_columns)
 * et le point d'accroche woocommerce_email_downloads_column_{colonne} sont
 * conservés : leur contenu s'affiche sous le nom du produit.
 *
 * @package theme-sapi-maison
 * @version 10.4.0
 */

defined( 'ABSPATH' ) || exit;

$sapi_texte = "font-family:'Montserrat',Arial,Helvetica,sans-serif;";
$sapi_titre = "font-family:'Square Peg',Georgia,serif;";
$sapi_gris  = '#717171';

/**
 * Contenu d'une colonne : celui d'une extension si elle s'est accrochée à cette
 * colonne, sinon celui prévu ici.
 *
 * @param string   $column_id  Identifiant de la colonne.
 * @param array    $download   Données du fichier.
 * @param bool     $plain_text E-mail en texte brut.
 * @param callable $defaut     Affichage par défaut.
 */
$sapi_colonne = function ( $column_id, $download, $plain_text, $defaut ) {
	if ( has_action( 'woocommerce_email_downloads_column_' . $column_id ) ) {
		do_action( 'woocommerce_email_downloads_column_' . $column_id, $download, $plain_text );
	} else {
		$defaut();
	}
};

$sapi_derniere = array_key_last( $downloads );
?>

<!-- Titre « Vos téléchargements » -->
<p style="margin:28px 0 4px;<?php echo $sapi_titre; ?>font-size:30px;line-height:34px;color:#937D68;">
	<?php esc_html_e( 'Vos téléchargements', 'theme-sapi-maison' ); ?>
</p>

<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation" style="margin:0 0 8px;">
	<?php foreach ( $downloads as $sapi_cle => $download ) : ?>
		<?php $sapi_filet = ( $sapi_cle === $sapi_derniere ) ? '' : 'border-bottom:1px solid #EFE6D8;'; ?>
	<tr>
		<td style="padding:14px 0;<?php echo $sapi_filet; ?>">
			<table width="100%" cellpadding="0" cellspacing="0" border="0" role="presentation">
				<tr>
					<td valign="middle" style="padding:0 12px 0 0;<?php echo $sapi_texte; ?>">
						<?php if ( isset( $columns['download-product'] ) ) : ?>
						<p style="margin:0;<?php echo $sapi_texte; ?>font-size:15px;line-height:20px;font-weight:700;color:#323232;">
							<?php
							$sapi_colonne(
								'download-product',
								$download,
								$plain_text,
								function () use ( $download ) {
									?>
									<a href="<?php echo esc_url( get_permalink( $download['product_id'] ) ); ?>" style="color:#323232;text-decoration:none;"><?php echo wp_kses_post( $download['product_name'] ); ?></a>
									<?php
								}
							);
							?>
						</p>
						<?php endif; ?>

						<?php if ( isset( $columns['download-expires'] ) ) : ?>
						<p style="margin:3px 0 0;<?php echo $sapi_texte; ?>font-size:12.5px;line-height:18px;color:<?php echo $sapi_gris; ?>;">
							<?php
							$sapi_colonne(
								'download-expires',
								$download,
								$plain_text,
								function () use ( $download ) {
									if ( ! empty( $download['access_expires'] ) ) {
										$sapi_date = strtotime( $download['access_expires'] );
										echo esc_html__( 'Disponible jusqu\'au', 'theme-sapi-maison' ) . ' ';
										?>
										<time datetime="<?php echo esc_attr( gmdate( 'Y-m-d', $sapi_date ) ); ?>"><?php echo esc_html( date_i18n( get_option( 'date_format' ), $sapi_date ) ); ?></time>
										<?php
									} else {
										esc_html_e( 'Disponible sans limite de temps', 'theme-sapi-maison' );
									}
								}
							);
							?>
						</p>
						<?php endif; ?>

						<?php
						// Colonnes ajoutées par une extension : une petite ligne chacune.
						foreach ( $columns as $column_id => $column_name ) :
							if ( in_array( $column_id, array( 'download-product', 'download-expires', 'download-file' ), true )
								|| ! has_action( 'woocommerce_email_downloads_column_' . $column_id ) ) {
								continue;
							}
							?>
						<p style="margin:3px 0 0;<?php echo $sapi_texte; ?>font-size:12.5px;line-height:18px;color:<?php echo $sapi_gris; ?>;">
							<?php echo esc_html( $column_name ); ?> :
							<?php do_action( 'woocommerce_email_downloads_column_' . $column_id, $download, $plain_text ); ?>
						</p>
						<?php endforeach; ?>
					</td>

					<?php if ( isset( $columns['download-file'] ) ) : ?>
					<td align="right" valign="middle" style="padding:0;">
						<?php
						$sapi_colonne(
							'download-file',
							$download,
							$plain_text,
							function () use ( $download, $sapi_texte ) {
								?>
								<a href="<?php echo esc_url( $download['download_url'] ); ?>" style="display:inline-block;background-color:#E35B24;color:#FFFFFF;<?php echo $sapi_texte; ?>font-size:13px;font-weight:700;text-decoration:none;padding:10px 20px;border-radius:999px;white-space:nowrap;"><?php esc_html_e( 'Télécharger', 'theme-sapi-maison' ); ?></a>
								<p style="margin:6px 0 0;<?php echo $sapi_texte; ?>font-size:11.5px;line-height:16px;color:#717171;text-align:right;"><?php echo esc_html( $download['download_name'] ); ?></p>
								<?php
							}
						);
						?>
					</td>
					<?php endif; ?>
				</tr>
			</table>
		</td>
	</tr>
	<?php endforeach; ?>
</table>
