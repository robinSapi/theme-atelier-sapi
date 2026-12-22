<?php
/**
 * E-mail « Réponse à un client » (inc/sapi-compte-echanges.php, 22/12/2026)
 *
 * Envoyé quand Robin répond depuis le hub (Commandes › Demandes). Objet, titre et phrase
 * de fin se règlent dans WooCommerce > Réglages > E-mails.
 *
 * @package theme-sapi-maison
 */

if (!defined('ABSPATH')) exit;

class Sapi_Email_Reponse extends WC_Email {

  public $texte = 'Bonjour, voici un exemple de réponse.';   // pour l'aperçu dans l'admin

  public function __construct() {
    $this->id = 'sapi_reponse_client';
    $this->customer_email = true;
    $this->title = 'Réponse à un client';
    $this->description = 'Envoyé au client quand vous répondez à son message depuis le hub.';
    $this->placeholders = ['{order_number}' => ''];
    parent::__construct();
  }

  public function get_default_subject() { return 'Réponse à votre message, commande #{order_number}'; }
  public function get_default_heading() { return 'Robin vous a répondu'; }

  public function is_enabled() { return true; }

  public function init_form_fields() {
    $this->form_fields = [
      'subject' => ['title' => 'Objet', 'type' => 'text', 'default' => '', 'placeholder' => $this->get_default_subject(), 'description' => 'Variable : {order_number}.'],
      'heading' => ['title' => 'Titre', 'type' => 'text', 'default' => '', 'placeholder' => $this->get_default_heading()],
      'sapi_texte' => [
        'title' => 'Texte sous la réponse', 'type' => 'textarea', 'css' => 'width:400px;height:70px;',
        'default' => 'Pour me répondre, utilisez ce bouton : votre message arrive directement à l\'atelier.',
      ],
    ];
  }

  /** Envoie la réponse ; renvoie faux si l'envoi échoue. */
  public function trigger($order, $texte) {
    $this->setup_locale();
    $this->object = $order;
    $this->recipient = $order->get_billing_email();
    $this->texte = $texte;
    $this->placeholders['{order_number}'] = $order->get_order_number();
    $ok = is_email($this->recipient) && $this->send($this->recipient, $this->get_subject(), $this->get_content(), $this->get_headers(), []);
    $this->restore_locale();
    return $ok;
  }

  /** Une réponse faite quand même par e-mail arrive dans la boîte de Robin. */
  public function get_headers() {
    return 'Content-Type: ' . $this->get_content_type() . "\r\nReply-To: Robin, Atelier Sapi <robin@atelier-sapi.fr>\r\n";
  }

  public function get_email_type() { return 'html'; }

  private function lien() { return is_a($this->object, 'WC_Order') ? sapi_suivi_order_url($this->object) : ''; }

  public function get_content_html() {
    $t = "font-family:'Montserrat',Arial,Helvetica,sans-serif;";
    $url = $this->lien();
    ob_start();
    do_action('woocommerce_email_header', $this->get_heading(), $this);
    ?>
    <div style="margin:0 0 22px;padding:18px 20px;border-radius:12px;background-color:#FBF6EA;line-height:1.6;"><?php echo nl2br(esc_html($this->texte)); ?></div>
    <?php if ($url !== '') : ?>
      <div style="text-align:center;"><?php echo wp_kses_post(wpautop(wptexturize($this->format_string($this->get_option('sapi_texte'))))); ?></div>
      <p style="text-align:center;margin:18px 0 26px;"><a href="<?php echo esc_url($url); ?>" style="display:inline-block;background-color:#E35B24;color:#FFFFFF;<?php echo $t; ?>font-size:15px;font-weight:700;text-decoration:none;padding:14px 30px;border-radius:999px;">Voir et répondre</a></p>
    <?php endif;
    do_action('woocommerce_email_footer', $this);
    return ob_get_clean();
  }

  public function get_content_plain() {
    return $this->texte . "\n\n" . $this->lien();
  }
}
