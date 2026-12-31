// URGE looks for Default.ttf even when the game ships Japanese RTP fonts.
// Reuse the mapped font so it is fetched once and retains its original name.
(() => {
  const runtime = window.Module;
  if (!runtime || typeof asyncMappingData === "undefined") return;
  const font =
    asyncMappingData?.["fonts/default.ttf"] ??
    asyncMappingData?.["fonts/vl-pgothic-regular.ttf"] ??
    asyncMappingData?.["fonts/vl-gothic-regular.ttf"] ??
    asyncMappingData?.["fonts/umeplus-gothic.ttf"];
  if (!font?.path) return;

  // URGE reads the preload flags in preRun. Once downloads finish, install
  // the fallback in the virtual filesystem before the engine starts.
  font.preload = true;
  const target = "/Fonts/Default.ttf";
  const source = "/" + font.path;
  if (source === target) return;
  const initialized = runtime.onRuntimeInitialized;
  runtime.onRuntimeInitialized = function (...args) {
    if (!FS.analyzePath(target).exists && FS.analyzePath(source).exists) {
      FS.mkdirTree("/Fonts");
      FS.writeFile(target, FS.readFile(source));
    }
    return initialized?.apply(this, args);
  };
})();
