const $ = (id) => document.getElementById(id);

window.modai.state().then((s) => {
  if (!s) return;
  $("address").value = s.server;
  $("problem").textContent = s.problem;
  if (s.problem) $("go").textContent = "Try again";
});

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("go").disabled = true;
  $("go").textContent = "Connecting…";
  $("problem").textContent = "";
  const r = await window.modai.connect($("address").value);
  if (r.error) {
    $("problem").textContent = r.error;
    $("go").disabled = false;
    $("go").textContent = "Connect";
  }
});
