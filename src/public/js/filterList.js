/* A search box that hides the rows of a list as the admin types. */
(function () {
  "use strict";
  var input = document.querySelector("[data-filter]");
  if (!input) return;
  var rows = document.querySelectorAll("[data-filter-row]");
  var empty = document.querySelector("[data-filter-empty]");
  input.addEventListener("input", function () {
    var wanted = input.value.trim().toLowerCase();
    var shown = 0;
    Array.prototype.forEach.call(rows, function (row) {
      var match = !wanted || row.getAttribute("data-filter-row").toLowerCase().indexOf(wanted) !== -1;
      row.hidden = !match;
      if (match) shown++;
    });
    if (empty) empty.hidden = shown > 0;
  });
})();
