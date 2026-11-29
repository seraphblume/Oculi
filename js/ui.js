// Shared controls: segmented buttons, sign toggles, keypad-style Enter, the toast, the confirm
// sheet, file download and the offline service worker.
(function () {
  "use strict";
  const $ = id => document.getElementById(id);
  const MINUS = window.OculiRx.MINUS;
  let toastTimer = null;

  function setSegment(el, value) {
    el.dataset.value = value;
    el.querySelectorAll("button").forEach(b => b.setAttribute("aria-checked", String(b.dataset.value === value)));
    const row = el.closest(".row");
    if (row) row.classList.remove("invalid-row");
    el.dispatchEvent(new CustomEvent("segmentchange", { bubbles: true, detail: { value } }));
  }

  function setChoice(list, value) {
    list.dataset.value = value;
    list.querySelectorAll("button").forEach(b => b.setAttribute("aria-checked", String(b.dataset.value === value)));
    list.dispatchEvent(new CustomEvent("choicechange", { bubbles: true, detail: { value } }));
  }

  function toast(message, isError = false) {
    const el = $("toast");
    el.textContent = message;
    el.classList.toggle("error", isError);
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), isError ? 3200 : 2200);
  }

  function esc(text) {
    return String(text).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function ask({ title, message = "", actions }) {
    const dialog = $("dialog");
    $("dialogTitle").textContent = title;
    $("dialogMessage").textContent = message;
    $("dialogActions").innerHTML = actions.map(a => `<button value="${esc(a.id)}" class="${esc(a.style || "")}">${esc(a.label)}</button>`).join("");
    return new Promise(resolve => {
      const done = () => { dialog.removeEventListener("close", done); resolve(dialog.returnValue || "cancel"); };
      dialog.returnValue = "";
      dialog.addEventListener("close", done);
      dialog.showModal();
    });
  }

  function download(name, text, type = "text/csv;charset=utf-8") {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  document.addEventListener("click", e => {
    const sign = e.target.closest(".sign:not(.static)");
    if (sign) {
      const input = $(sign.dataset.target);
      const positive = Number(input.dataset.sign || -1) < 0;
      input.dataset.sign = positive ? "1" : "-1";
      sign.textContent = positive ? "+" : MINUS;
      // carry the sign to empty sphere fields of the same eye, so repeats need one tap
      const row = sign.closest(".rx-row");
      if (row && row.closest(".rx-table:not(.final)")) {
        row.parentElement.querySelectorAll(".rx-row .sign:not(.static)").forEach(other => {
          const target = $(other.dataset.target);
          if (other !== sign && target.value.trim() === "") { target.dataset.sign = input.dataset.sign; other.textContent = sign.textContent; }
        });
      }
      input.focus();
      return;
    }
    const seg = e.target.closest(".segmented button");
    if (seg && !seg.disabled) setSegment(seg.parentElement, seg.dataset.value);
    const choice = e.target.closest(".choice-list button");
    if (choice && !choice.disabled) setChoice(choice.parentElement, choice.dataset.value);
  });

  document.addEventListener("change", e => {
    const chip = e.target.closest(".chip");
    if (chip) chip.classList.toggle("on", e.target.checked);
    (e.target.closest(".power") || e.target).classList.remove("invalid");
  });

  document.addEventListener("input", e => {
    const box = e.target.closest(".invalid") || (e.target.classList.contains("invalid") ? e.target : null);
    if (box) box.classList.remove("invalid");
  });

  // Enter moves to the next field, like a numeric keypad workflow.
  document.addEventListener("keydown", e => {
    if (e.key !== "Enter" || !e.target.matches("input.field, input.row-input")) return;
    e.preventDefault();
    const fields = [...document.querySelectorAll("input.field, input.row-input, select")]
      .filter(el => !el.disabled && el.offsetParent !== null && !el.closest("[hidden]"));
    const next = fields[fields.indexOf(e.target) + 1];
    if (next) next.focus();
  });

  const navbar = $("navbar");
  const onScroll = () => navbar.classList.toggle("scrolled", window.scrollY > 36);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
  }

  window.OculiUI = Object.freeze({ setSegment, setChoice, toast, ask, download, esc });
})();
