function installTextHook() {
  const module = window.Module;
  if (!module || module.rgsstoolsTextHook) return;
  module.rgsstoolsTextHook = true;

  const output = module.print;
  const decoder = new TextDecoder();
  const overlay = createTextOverlay(module, decode);
  const transcript = createTranscript();

  function decode(hex) {
    const bytes = new Uint8Array(hex.length / 2);
    for (let index = 0; index < bytes.length; index++) {
      bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
    }
    return decoder.decode(bytes);
  }

  module.print = function (...args) {
    const line =
      args.length === 1 && typeof args[0] === "string" ? args[0] : "";
    const snapshot =
      /^__RGSSTOOLS_LAYOUT__ ([1-9]\d*) ([1-9]\d*)(?: (.*))?$/u.exec(line);
    if (snapshot) {
      overlay.update(
        Number(snapshot[1]),
        Number(snapshot[2]),
        snapshot[3] ?? "",
      );
      return;
    }
    const match =
      /^__RGSSTOOLS_TEXT__ (message|window|bitmap) ((?:[\da-f]{2})+)$/u.exec(
        line,
      );
    if (!match) return output?.apply(this, args);

    transcript.record(match[1], decode(match[2]));
  };

  function mount() {
    overlay.mount();
    transcript.mount();
  }

  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount, { once: true });
}
installTextHook();
