/**
 * Carte des options de la fiche produit : CONSTRUCTION (maquette du 15/10/2026).
 *
 * Ce fichier n'est pas chargé en <script src> : inc/sapi-product-options.php
 * l'imprime en ligne juste après </form>. Le navigateur l'exécute donc dès que
 * le formulaire est lu, avant d'avoir dessiné la zone : la carte est en place
 * au premier affichage, l'ancienne présentation n'apparaît jamais.
 * Pour la même raison, rien ici ne dépend de jQuery ni d'un autre script
 * (sur la prod, Autoptimize les diffère tous).
 *
 * On ne recrée aucun champ : on DÉPLACE ceux des plugins dans la carte, sans
 * jamais les sortir de form.cart.
 *   - table.variations reste une table .variations entière (WooCommerce cherche
 *     `.variations select`, Variation Swatches ses `ul` dedans) ;
 *   - les add-ons (.wc-pao-addon) gardent leurs classes et leurs champs ;
 *   - la ligne ampoule vient de inc/sapi-ampoule-optin.php.
 * La classe .sapi-opts-ready sur le formulaire active le nouveau CSS. Si ce
 * script ne tourne pas, la fiche garde son ancienne présentation, entière.
 *
 * Le comportement (pastilles à chaque changement, prévenir Product Add-Ons du
 * câble présélectionné) est dans assets/sapi-product-options.js, en pied de page.
 */
(function () {
  'use strict';

  var form = document.querySelector('.product-form-v2 form.cart');
  if (!form) return;
  // Tant que le formulaire est en cours de lecture, style.css le masque (classe
  // sapi-js posée dans le <head>) : sans ça, une connexion lente le dessine à
  // moitié dans l'ancienne présentation. On le libère dans tous les cas, carte
  // ou pas, erreur ou pas.
  try { build(); } finally {
    if (!form.classList.contains('sapi-opts-ready')) form.classList.add('sapi-opts-none');
  }

function build() {
  if (form.querySelector('.sapi-opts')) return;
  var table = form.querySelector('table.variations');
  var addons = form.querySelectorAll('.wc-pao-addon');
  var ampoule = form.querySelector('.sapi-ampoule-addon');
  if (!table && !addons.length && !ampoule) return;

  // Libellés trop longs pour la colonne de gauche (le nom complet reste en title).
  var SHORT_LABELS = {
    'couleur du cable et du pavillon': 'Câble'
  };
  function norm(t) {
    return (t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[*\s]+/g, ' ').trim();
  }

  // 1. La carte
  var card = document.createElement('div');
  card.className = 'sapi-opts';
  var anchor = table || form.querySelector('.single_variation_wrap') || form.firstElementChild;
  anchor.parentNode.insertBefore(card, anchor);
  if (table) card.appendChild(table);

  Array.prototype.forEach.call(addons, function (addon) {
    var name = addon.querySelector('.wc-pao-addon-name');
    if (name) {
      // Le texte du libellé est un nœud texte à côté de l'astérisque.
      var full = name.textContent.replace(/\*|Obligatoire/g, '').trim();
      var short = SHORT_LABELS[norm(full)];
      if (short) {
        name.setAttribute('title', full);
        Array.prototype.forEach.call(name.childNodes, function (n) {
          if (n.nodeType === 3 && n.nodeValue.trim()) n.nodeValue = short;
        });
      }
    }
    card.appendChild(addon);
  });
  if (ampoule) card.appendChild(ampoule);

  // Nom de l'essence choisie, affiché à côté des pastilles de bois.
  if (table) {
    Array.prototype.forEach.call(table.querySelectorAll('ul.image-variable-items-wrapper'), function (ul) {
      var picked = document.createElement('span');
      picked.className = 'sapi-opt-picked';
      ul.parentNode.insertBefore(picked, ul.nextSibling);
    });
  }

  // 2. Câble noir par défaut. On choisit la valeur ici pour qu'elle soit là au
  //    premier affichage ; le script de pied de page prévient Product Add-Ons
  //    (data-sapi-preset) une fois jQuery chargé.
  Array.prototype.forEach.call(addons, function (addon) {
    var sel = addon.querySelector('select.wc-pao-addon-field');
    if (!sel || sel.value) return;
    for (var i = 0; i < sel.options.length; i++) {
      if (norm(sel.options[i].text) === 'noir') {
        sel.selectedIndex = i;
        sel.setAttribute('data-sapi-preset', '1');
        break;
      }
    }
  });

  // 3. Pastilles : orange tant que l'option n'a pas de valeur, verte dès
  //    qu'elle en a une (.is-done). L'ampoule reste orange tant qu'elle n'est
  //    pas cochée.
  function hasValue(row) {
    var cb = row.querySelector('input[type="checkbox"]');
    if (row.classList.contains('sapi-ampoule-addon')) return !!(cb && cb.checked);
    var fields = row.querySelectorAll('select, input[type="radio"]:checked, input[type="checkbox"]:checked, input[type="text"], input[type="number"], textarea');
    for (var i = 0; i < fields.length; i++) {
      var f = fields[i];
      if (f.type === 'radio' || f.type === 'checkbox') return true;
      if (f.value && f.value !== '') return true;
    }
    return false;
  }
  function refresh() {
    if (table) {
      Array.prototype.forEach.call(table.querySelectorAll('tr'), function (tr) {
        var sel = tr.querySelector('select');
        tr.classList.toggle('is-done', !!(sel && sel.value));
        var picked = tr.querySelector('.sapi-opt-picked');
        if (picked) picked.textContent = sel && sel.value ? sel.options[sel.selectedIndex].text : '';
      });
    }
    Array.prototype.forEach.call(card.querySelectorAll('.wc-pao-addon, .sapi-ampoule-addon'), function (row) {
      row.classList.toggle('is-done', hasValue(row));
    });
  }

  // Le script de pied de page reprend la main avec ces fonctions.
  window.sapiOpts = { form: form, card: card, refresh: refresh };

  form.classList.add('sapi-opts-ready');
  refresh();
}
})();
