function createTextOverlay(module, decode) {
  let overlay;
  let frame;
  let layout;
  const families = new Map();
  let probe;

  // RGSS names font files. The browser needs a registered CSS family for
  // the same bytes, including the default chosen at runtime by fonts.js.
  function overlayFamily(face) {
    if (families.has(face)) return families.get(face);
    if (
      !/^[^/\\]+\.(ttf|otf)$/iu.test(face) ||
      typeof FS === "undefined" ||
      typeof FontFace === "undefined" ||
      !document.fonts
    )
      return face;
    const family = "RgsstoolsFont" + families.size;
    families.set(face, face);
    try {
      const bytes = FS.readFile("/Fonts/" + face);
      const font = new FontFace(family, bytes);
      font
        .load()
        .then((loaded) => {
          document.fonts.add(loaded);
          families.set(face, family);
          schedule();
        })
        .catch(() => {});
    } catch {
      // Some games name a system font that is absent from the export.
    }
    return face;
  }

  // URGE centers a whole-pixel font surface before scaling the canvas.
  // CSS centers the scaled font instead. Match the two alphabetic baselines.
  function baselineOffset(run, family, scale) {
    if (!run.fontHeight || !family.startsWith("RgsstoolsFont")) return 0;
    probe ??= document.createElement("canvas").getContext("2d");
    if (!probe) return 0;
    probe.font = `${run.size}px ${family}`;
    const ascent = probe.measureText("Ag").fontBoundingBoxAscent;
    probe.font = `${run.size * scale}px ${family}`;
    const metrics = probe.measureText("Ag");
    const native = Math.floor((run.height - run.fontHeight) / 2) + ascent;
    const css = Math.floor(
      (run.height * scale +
        metrics.fontBoundingBoxAscent -
        metrics.fontBoundingBoxDescent) /
        2,
    );
    const offset = native * scale - css;
    return Number.isFinite(offset) ? offset : 0;
  }

  // Each window has its own coordinate space. Join adjacent glyph draws
  // within a line, keeping independent runs when a style changes.
  function readWindow(data) {
    const draws = [];
    for (const record of data.split(" ")) {
      const fields = record.split(",");
      if (fields.length !== 10 && fields.length !== 11) continue;
      const [x, y, width, height, size] = fields.slice(0, 5).map(Number);
      if (
        ![x, y, width, height, size].every(Number.isFinite) ||
        width <= 0 ||
        height <= 0 ||
        size <= 0
      )
        continue;
      draws.push({
        x,
        y,
        width,
        height,
        size,
        fontHeight: Number(fields[10]) || 0,
        fullWidth: width === size,
        style: fields.slice(4, 9).join(","),
        text: decode(fields[9]),
      });
    }
    const runs = [];
    for (const draw of draws.sort((a, b) => a.y - b.y || a.x - b.x)) {
      const last = runs.at(-1);
      const gap = draw.x - (last?.x + last?.width);
      const adjacent =
        last?.y === draw.y &&
        gap >= -draw.size * 0.35 &&
        gap <= draw.size * 0.45;
      // Keep the native origin when switching between full-width glyphs
      // and proportional text. Scaling both as one run shifts punctuation.
      if (
        adjacent &&
        gap === 0 &&
        last.fullWidth === draw.fullWidth &&
        last.style === draw.style &&
        last.height === draw.height
      ) {
        last.text += draw.text;
        last.width = draw.x + draw.width - last.x;
      } else {
        runs.push({ ...draw, adjacent });
      }
    }
    return runs.filter((run) => run.adjacent || run.text.trim());
  }

  function publish() {
    frame = 0;
    const canvas = module.canvas ?? document.getElementById("canvas");
    const box = canvas?.getBoundingClientRect();
    const entries = [];
    let text = "";
    if (layout && box?.width && box.height) {
      const sx = box.width / layout.width;
      const sy = box.height / layout.height;
      for (const run of layout.runs) {
        const [, bold, italic, color, face] = run.style.split(",");
        const family = overlayFamily(decode(face));
        const rect = {
          left: box.left + run.x * sx,
          top: box.top + run.y * sy + baselineOffset(run, family, sy),
          width: run.width * sx,
          height: run.height * sy,
        };
        const style = {
          fontFamily: [
            family && JSON.stringify(family),
            '"Apple Color Emoji"',
            '"Segoe UI Emoji"',
            '"Noto Color Emoji"',
            "sans-serif",
          ]
            .filter(Boolean)
            .join(", "),
          fontSize: `${run.size * sy}px`,
          fontWeight: bold === "1" ? "700" : "400",
          fontStyle: italic === "1" ? "italic" : "normal",
          lineHeight: `${rect.height}px`,
          color: "#" + color,
          whiteSpace: "pre",
          overflowWrap: "normal",
          textAlign: "left",
        };
        entries.push({ text: run.text, rect, style, nativeLine: true });
        if (text && !run.adjacent) text += "\n";
        text += run.text;
      }
    }
    const json = JSON.stringify(entries);
    if (overlay.dataset.rgsstoolsEntries === json) return;
    const rects = entries.map((entry) => entry.rect);
    if (rects.length) {
      const left = Math.min(...rects.map((r) => r.left));
      const top = Math.min(...rects.map((r) => r.top));
      const right = Math.max(...rects.map((r) => r.left + r.width));
      const bottom = Math.max(...rects.map((r) => r.top + r.height));
      Object.assign(overlay.style, entries[0].style, {
        left: left + "px",
        top: top + "px",
        width: right - left + "px",
        height: bottom - top + "px",
      });
    } else {
      overlay.style.width = overlay.style.height = "0px";
    }
    overlay.dataset.rgsstoolsEntries = json;
    if (overlay.textContent !== text) overlay.textContent = text;
  }

  function schedule() {
    if (overlay && !frame) frame = requestAnimationFrame(publish);
  }

  function update(width, height, data) {
    layout = { width, height, runs: data.split(";").flatMap(readWindow) };
    schedule();
  }

  function mount() {
    overlay = document.createElement("div");
    overlay.id = "rgsstools-text";
    overlay.setAttribute("aria-hidden", "true");
    overlay.style.cssText =
      "position:fixed;left:0;top:0;opacity:0;pointer-events:none;user-select:none;overflow:hidden";
    document.body.append(overlay);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, true);
    const canvas = module.canvas ?? document.getElementById("canvas");
    if (canvas && typeof ResizeObserver === "function")
      new ResizeObserver(schedule).observe(canvas);
    schedule();
  }
  return { mount, update };
}
