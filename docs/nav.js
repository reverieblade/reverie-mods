// The "Other mods" menu on every article. A new article needs one line here.
(function () {
  var mods = [
    ["core", "Reverie Core"],
    ["holds", "Holds and Bays"],
    ["modifications", "Field Modifications"],
    ["ship-fuel", "Ship Fuel"],
    ["wingmen", "Wingmen"],
    ["mining", "Mining"],
    ["salvage", "Salvage and Reclamation"],
    ["field-assemblers", "Field Assemblers and Deployables"],
    ["field-ammo", "Field Ammunition"],
    ["missile-rework", "Missile Rework"],
    ["exploration", "Exploration"],
    ["data", "Data"]
  ];
  var bar = document.querySelector(".rn-in");
  if (!bar) return;
  var parts = location.pathname.split("/");
  var menu = document.createElement("details");
  menu.className = "rn-menu";
  menu.innerHTML = "<summary>Other mods</summary><ul>" + mods.map(function (m) {
    var here = parts.indexOf(m[0]) >= 0 ? ' aria-current="page"' : "";
    return '<li><a href="../' + m[0] + '/index.html"' + here + ">" + m[1] + "</a></li>";
  }).join("") + "</ul>";
  bar.appendChild(menu);
  document.addEventListener("click", function (e) { if (!menu.contains(e.target)) menu.open = false; });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && menu.open) { menu.open = false; menu.firstChild.focus(); }
  });
})();
