// Lagger till en flytande lank till den robot-hostade "Kor manuellt"-sidan
// (/manuell) pa ESPHome-startsidan. Laddas som <script type=module src=/0.js>,
// alltsa efter att DOM:en ar parsad, sa document.body finns redan.
(function () {
  function addLink() {
    if (document.getElementById("manuell-link")) return;
    var a = document.createElement("a");
    a.id = "manuell-link";
    a.href = "/manuell";
    a.textContent = "Kör manuellt \u2192";
    a.style.cssText = [
      "position:fixed",
      "right:16px",
      "bottom:16px",
      "z-index:9999",
      "background:#0a84ff",
      "color:#fff",
      "text-decoration:none",
      "font:600 15px/1 -apple-system,BlinkMacSystemFont,system-ui,sans-serif",
      "padding:12px 18px",
      "border-radius:999px",
      "box-shadow:0 4px 14px rgba(0,0,0,.25)",
    ].join(";");
    document.body.appendChild(a);
  }
  if (document.body) addLink();
  else document.addEventListener("DOMContentLoaded", addLink);
})();
