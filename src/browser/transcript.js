function createTranscript() {
  const recent = [];
  let panel;
  let history;
  let updateQueued = false;

  function updateHistory() {
    if (!panel?.open || updateQueued || document.activeElement === history)
      return;
    updateQueued = true;
    requestAnimationFrame(() => {
      updateQueued = false;
      if (document.activeElement === history) return;
      history.value = recent.map(({ text }) => text).join("\n\n");
      history.scrollTop = history.scrollHeight;
    });
  }

  function record(source, text) {
    const detail = Object.freeze({ text, source });
    window.dispatchEvent(new CustomEvent("rgsstools:text", { detail }));
    if (
      (source === "bitmap" && [...text.trim()].length < 2) ||
      text === recent.at(-1)?.text
    )
      return;
    recent.push(detail);
    if (recent.length > 2000) recent.shift();
    updateHistory();
  }

  window.rgsstoolsText = () => recent.slice();

  function mount() {
    if (
      window.rgsstoolsTextHost === true ||
      window.rgsstoolsTranscriptUi === false ||
      document.documentElement.dataset.rgsstoolsTranscriptUi === "off"
    )
      return;
    panel = document.createElement("details");
    panel.style.cssText =
      "position:fixed;z-index:10;top:12px;left:12px;padding:8px 10px;border-radius:6px;background:#161616;color:#fff;font:14px system-ui,sans-serif;max-width:calc(100vw - 44px)";
    const label = document.createElement("summary");
    label.textContent = "Transcript";
    label.style.cursor = "pointer";
    history = document.createElement("textarea");
    history.readOnly = true;
    history.setAttribute("aria-label", "Captured game text");
    history.style.cssText =
      "display:block;margin-top:8px;width:min(420px,calc(100vw - 56px));height:min(200px,35vh);box-sizing:border-box;background:#242424;color:#fff;padding:8px;font:inherit";
    panel.append(label, history);
    panel.addEventListener("toggle", updateHistory);
    history.addEventListener("blur", updateHistory);
    for (const event of ["keydown", "keyup", "keypress"]) {
      panel.addEventListener(event, (input) => input.stopPropagation());
    }
    document.body.append(panel);
  }

  return { mount, record };
}
