/**
 * Carte des options de la fiche produit : COMPORTEMENT.
 *
 * La carte est construite plus tôt, en ligne juste après le formulaire
 * (assets/sapi-product-options-layout.js, imprimé par
 * inc/sapi-product-options.php), pour qu'elle soit là au premier affichage.
 * Ce script, en pied de page, garde les pastilles à jour et prévient Product
 * Add-Ons du câble présélectionné. Sans carte, il ne fait rien.
 */
(function ($) {
  'use strict';

  var opts = window.sapiOpts;
  if (!opts || !opts.form) return;
  var form = opts.form;

  // Câble noir choisi à la construction : Product Add-Ons doit le savoir pour
  // le sous-total.
  // On attend que Product Add-Ons soit initialisé (document ready).
  function announcePresets() {
    form.querySelectorAll('select[data-sapi-preset]').forEach(function (sel) {
      sel.removeAttribute('data-sapi-preset');
      if ($) $(sel).trigger('change'); else sel.dispatchEvent(new Event('change', { bubbles: true }));
    });
  }
  if ($) $(function () { setTimeout(announcePresets, 0); }); else announcePresets();

  var t = null;
  function schedule() { clearTimeout(t); t = setTimeout(opts.refresh, 0); }
  form.addEventListener('change', schedule);
  form.addEventListener('click', schedule);
  if ($) $(form).on('woocommerce_variation_has_changed reset_data show_variation hide_variation updated_addons', schedule);

  opts.refresh();
})(window.jQuery);
