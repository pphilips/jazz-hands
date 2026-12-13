// The Players page (bandmate graph) became part of the Universe: send old links
// (?p=Name-Slug.id,Name.id,...) to the first player's constellation there.
(function () {
  var p = new URLSearchParams(location.search).get("p") || "";
  var id = (p.split(",")[0].match(/\.(\d+)$/) || [])[1];
  location.replace("universe.html" + (id ? "?p=" + p.split(",")[0] : ""));
})();
