<?php
/**
 * Email Styles - Atelier Sapi (surcharge charte)
 *
 * Surcharge de woocommerce/templates/emails/email-styles.php (base v9.7.0).
 * WooCommerce capture la sortie de ce fichier comme feuille de style, puis
 * l'applique en inline (inliner CSS) sur le corps genere par WooCommerce
 * (texte, titres, liens, tableau des téléchargements, contenu additionnel).
 *
 * Couleurs charte ecrites en dur (rendu previsible, independant des reglages
 * WooCommerce > E-mails).
 * Depuis le 08/12/2026, le détail de commande (articles, totaux, note, adresses)
 * a ses propres styles dans email-order-details.php, email-order-items.php et
 * email-addresses.php : ce fichier ne les définit plus.
 *
 * @package theme-sapi-maison
 */

defined( 'ABSPATH' ) || exit;
?>
/* ===== Fond general ===== */
body {
	background-color: #F5EDE4;
	padding: 0;
	text-align: center;
	-webkit-text-size-adjust: none !important;
}

#outer_wrapper {
	background-color: #F5EDE4;
}

#wrapper {
	margin: 0 auto;
	padding: 24px 12px;
	width: 100%;
	max-width: 600px;
}

#inner_wrapper,
#template_container {
	background-color: #FEFDFB;
	border-radius: 4px;
}

#body_content {
	background-color: #FEFDFB;
}

/* ===== Typographie du corps (texte genere par WooCommerce) ===== */
#body_content_inner {
	color: #323232;
	font-family: 'Montserrat', Arial, Helvetica, sans-serif;
	font-size: 15px;
	line-height: 26px;
	text-align: <?php echo is_rtl() ? 'right' : 'left'; ?>;
}

#body_content_inner p {
	margin: 0 0 16px;
}

#body_content_inner a,
#body_content a,
.link,
a.link {
	color: #937D68;
	text-decoration: underline;
}

/* ===== Titres (Square Peg, repli Georgia) ===== */
#body_content h1,
#body_content h2,
#body_content h3,
h2.email-order-detail-heading {
	color: #937D68;
	font-family: 'Square Peg', Georgia, serif;
	font-weight: 400;
	text-align: <?php echo is_rtl() ? 'right' : 'left'; ?>;
	text-shadow: none;
}

#body_content h2,
h2.email-order-detail-heading {
	font-size: 26px;
	line-height: 30px;
	margin: 0 0 12px;
}

#body_content h3 {
	font-size: 22px;
	line-height: 26px;
	margin: 16px 0 8px;
}

h2.email-order-detail-heading span {
	color: #585858;
	font-family: 'Montserrat', Arial, Helvetica, sans-serif;
	font-size: 13px;
	font-weight: 400;
	display: block;
}

/* ===== Tableaux restants (téléchargements) ===== */
.td {
	color: #323232;
	border: 0;
	vertical-align: middle;
	font-family: 'Montserrat', Arial, Helvetica, sans-serif;
}

#body_content table.td {
	border: 0;
	border-collapse: collapse;
}

/* En-tete du tableau : fond bois, texte creme */
#body_content thead th,
#body_content thead th.td {
	background-color: #937D68;
	color: #FEFDFB;
	font-family: 'Montserrat', Arial, Helvetica, sans-serif;
	font-size: 12px;
	font-weight: 700;
	text-transform: uppercase;
	letter-spacing: 1px;
	padding: 10px 8px;
	border: 0;
}

/* Les articles, les totaux, la note et les adresses ont leurs styles écrits
   directement dans email-order-details.php, email-order-items.php et
   email-addresses.php (même dossier). Ne pas les redéfinir ici : ces règles
   s'appliqueraient aussi aux tableaux imbriqués de ces fichiers. */

/* ===== Contenu additionnel (ex. encart mode vacances) ===== */
#body_content .email-additional-content {
	padding-top: 16px;
}

/* ===== Images ===== */
#body_content img {
	max-width: 100%;
	height: auto;
	border: 0;
}

/* ===== Pied (repli si WooCommerce injecte un texte de credit) ===== */
#template_footer td {
	border: 0;
	padding: 0;
}

#template_footer #credit,
#template_footer #credit a {
	color: #585858;
}

/* ===== Mobile ===== */
@media screen and (max-width: 600px) {
	#body_content_inner {
		font-size: 14px !important;
	}
	#body_content thead th {
		padding: 8px 6px !important;
	}
}
<?php
