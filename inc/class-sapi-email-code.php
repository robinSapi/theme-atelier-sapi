<?php
/**
 * E-mail « Code de connexion » de l'espace client (inc/sapi-compte.php, 22/12/2026)
 *
 * Objet, titre et texte se règlent dans WooCommerce > Réglages > E-mails.
 * Toujours envoyé : sans lui, un client ne peut pas se connecter (pas de case « Activer »).
 *
 * @package theme-sapi-maison
 */

if (!defined('ABSPATH')) exit;

class Sapi_Email_Code extends WC_Email {

  public $code = '123456';   // exemple, pour l'aperçu dans l'admin

  public function __construct() {
    $this->id = 'sapi_code_connexion';
    $this->customer_email = true;
    $this->title = 'Code de connexion';
    $this->description = 'Envoyé au client qui demande à retrouver ses commandes dans « Mon compte ».';
    $this->placeholders = ['{code}' => $this->code];
    parent::__construct();
  }

  public function get_default_subject() { return '{code} : votre code de connexion Atelier Sâpi'; }
  public function get_default_heading() { return 'Votre code de connexion'; }

  public function is_enabled() { return true; }

  public function init_form_fields() {
    $this->form_fields = [
      'subject' => ['title' => 'Objet', 'type' => 'text', 'default' => '', 'placeholder' => $this->get_default_subject(), 'description' => 'Variable : {code}.'],
      'heading' => ['title' => 'Titre', 'type' => 'text', 'default' => '', 'placeholder' => $this->get_default_heading()],
      'sapi_texte' => [
        'title' => 'Texte sous le code', 'type' => 'textarea', 'css' => 'width:400px;height:70px;',
        'default' => "Il est valable 10 minutes. Si vous n'avez rien demandé, ignorez cet e-mail.",
      ],
    ];
  }

  /** Envoie le code ; renvoie faux si l'envoi échoue. */
  public function trigger($email, $code) {
    $this->setup_locale();
    $this->recipient = $email;
    $this->code = $code;
    $this->placeholders['{code}'] = $code;
    $ok = $this->send($this->recipient, $this->get_subject(), $this->get_content(), $this->get_headers(), []);
    $this->restore_locale();
    return $ok;
  }

  public function get_email_type() { return 'html'; }

  public function get_content_html() {
    $t = "font-family:'Montserrat',Arial,Helvetica,sans-serif;";
    ob_start();
    do_action('woocommerce_email_header', $this->get_heading(), $this);
    ?>
    <p style="text-align:center;">Bonjour, voici votre code pour retrouver vos commandes :</p>
    <p style="<?php echo $t; ?>font-size:34px;line-height:44px;font-weight:700;letter-spacing:8px;color:#E35B24;text-align:center;margin:18px 0;"><?php echo esc_html($this->code); ?></p>
    <div style="text-align:center;"><?php echo wp_kses_post(wpautop(wptexturize($this->format_string($this->get_option('sapi_texte'))))); ?></div>
    <?php
    do_action('woocommerce_email_footer', $this);
    return ob_get_clean();
  }

  public function get_content_plain() {
    return 'Votre code : ' . $this->code . "\n\n" . wp_strip_all_tags($this->format_string($this->get_option('sapi_texte')));
  }
}
