/* Extracted verbatim from an inline <script> in views/courseShop.ejs so the CSP can forbid inline scripts. */
(function () {
  var input = document.getElementById("course-search");
  if (!input) return;
  var cards = document.querySelectorAll("[data-course-card]");
  var empty = document.getElementById("course-search-empty");
  input.addEventListener("input", function () {
    var q = input.value.trim().toLowerCase();
    var shown = 0;
    cards.forEach(function (card) {
      var match = !q || card.getAttribute("data-title").toLowerCase().indexOf(q) !== -1;
      card.hidden = !match;
      if (match) shown++;
    });
    if (empty) empty.hidden = shown !== 0;
  });
})();
