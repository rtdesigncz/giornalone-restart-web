function refresh() {
  chrome.runtime.sendMessage({ action: "STATUS" }, (res) => {
    if (!res || !res.data) return;
    const d = res.data;
    document.getElementById("statusMsg").textContent =
      d.status_message || "Pronta all'uso dal Giornalone.";
    document.getElementById("cntSent").textContent = String(d.sent || 0);
    document.getElementById("cntInvalid").textContent = String(d.invalid_number || 0);
    document.getElementById("cntErr").textContent = String(d.errors || 0);

    const badge = document.getElementById("statusBadge");
    const stopBtn = document.getElementById("stopBtn");
    if (d.is_running) {
      badge.textContent = `Invio ${d.current_index}/${d.total}`;
      badge.style.background = "#dbeafe";
      badge.style.color = "#1e40af";
      stopBtn.classList.remove("hidden");
    } else {
      badge.textContent = "Attiva e pronta";
      badge.style.background = "#dcfce7";
      badge.style.color = "#166534";
      stopBtn.classList.add("hidden");
    }
  });
}

document.getElementById("stopBtn").addEventListener("click", () => {
  chrome.runtime.sendMessage({ action: "STOP" }, () => refresh());
});

refresh();
setInterval(refresh, 1000);
