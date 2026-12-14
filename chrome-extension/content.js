(() => {
  const ROOT_ID = "hygangz-mini-extension-root";
  const existing = document.getElementById(ROOT_ID);
  if (existing) {
    existing.remove();
    return;
  }

  const host = document.createElement("div");
  host.id = ROOT_ID;
  host.style.cssText = "all:initial;position:fixed;z-index:2147483647;inset:auto 18px 18px auto;";
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = `
    *{box-sizing:border-box}
    .panel{width:390px;height:590px;min-width:300px;min-height:240px;max-width:min(92vw,700px);max-height:88vh;resize:both;overflow:hidden;background:#0b0e14;color:#f8fafc;border:1px solid #5256a8;border-radius:14px;box-shadow:0 18px 60px #000b;display:flex;flex-direction:column;font:14px/1.4 system-ui,sans-serif}
    .bar{height:42px;flex:0 0 42px;background:linear-gradient(110deg,#171b31,#25204a);display:flex;align-items:center;justify-content:space-between;padding:0 10px;cursor:move;user-select:none}
    .brand{font-weight:900;letter-spacing:.8px;color:#c4b5fd}
    .actions{display:flex;gap:6px}
    button{border:1px solid #45496b;background:#252a40;color:#fff;border-radius:7px;padding:5px 9px;cursor:pointer;font-weight:700}
    button:hover{background:#454078}
    .frame-wrap{flex:1;min-height:0;background:#0b0e14}
    iframe{width:100%;height:100%;border:0;background:#0b0e14}
    .hint{padding:7px 10px;background:#171b29;color:#aab2ca;font-size:11px;border-top:1px solid #30354c}
    .minimized{height:42px!important;min-height:42px!important;resize:none}
    .minimized .frame-wrap,.minimized .hint{display:none}
    @media(max-width:520px){.panel{width:calc(100vw - 24px);height:72vh}}
  `;
  const panel = document.createElement("section");
  panel.className = "panel";
  panel.innerHTML = `
    <div class="bar">
      <div class="brand">✦ HYGANGZ MINI</div>
      <div class="actions">
        <button type="button" id="min" title="Thu nhỏ">—</button>
        <button type="button" id="close" title="Đóng">✕</button>
      </div>
    </div>
    <div class="frame-wrap"><iframe title="HYGANGZ TOOL" src="https://hygangz-tool.vercel.app/" allow="clipboard-read; clipboard-write"></iframe></div>
    <div class="hint">Kéo thanh tiêu đề để di chuyển • Kéo góc dưới để đổi kích thước</div>
  `;
  shadow.append(style,panel);

  const minButton = shadow.getElementById("min");
  minButton.addEventListener("click", () => {
    panel.classList.toggle("minimized");
    minButton.textContent = panel.classList.contains("minimized") ? "□" : "—";
    minButton.title = panel.classList.contains("minimized") ? "Mở rộng" : "Thu nhỏ";
  });
  shadow.getElementById("close").addEventListener("click", () => host.remove());

  const bar = shadow.querySelector(".bar");
  let dragging = false, startX = 0, startY = 0, startRight = 18, startBottom = 18;
  bar.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button")) return;
    dragging = true;
    bar.setPointerCapture(event.pointerId);
    const rect = host.getBoundingClientRect();
    startX = event.clientX; startY = event.clientY;
    startRight = window.innerWidth - rect.right;
    startBottom = window.innerHeight - rect.bottom;
  });
  bar.addEventListener("pointermove", (event) => {
    if (!dragging) return;
    const dx = event.clientX - startX, dy = event.clientY - startY;
    const right = Math.max(0, Math.min(window.innerWidth - 90, startRight - dx));
    const bottom = Math.max(0, Math.min(window.innerHeight - 42, startBottom - dy));
    host.style.right = right + "px";
    host.style.bottom = bottom + "px";
  });
  const stopDrag = () => { dragging = false; };
  bar.addEventListener("pointerup", stopDrag);
  bar.addEventListener("pointercancel", stopDrag);
})();