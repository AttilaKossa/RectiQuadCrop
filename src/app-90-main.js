// ---------------------------------------------------------------------------
// Main: refresh loop, start-up, small scripting hook
// ---------------------------------------------------------------------------
let rafId = 0;
function requestDraw() {
  if (rafId) return;
  rafId = requestAnimationFrame(() => {
    rafId = 0;
    drawSrc();
    drawOut();
  });
}

/** Call after any change of points or settings. */
function changed() {
  recompute();
  syncUI();
  requestDraw();
}

function init() {
  loadPrefs();
  applyTheme();
  initSrcViewer();
  initPreview();
  initUI();
  applyLayout();

  const ro = new ResizeObserver(() => {
    srcView.resize();
    outView.resize();
    requestDraw();
  });
  ro.observe($('#srcView'));
  ro.observe($('#outView'));
  if (window.matchMedia) {
    // redraw crisply when the window moves to a screen with another pixel density
    const mq = () => window.matchMedia('(resolution: ' + (window.devicePixelRatio || 1) + 'dppx)');
    let m = mq();
    const onDpr = () => { m.removeEventListener('change', onDpr); m = mq(); m.addEventListener('change', onDpr); requestDraw(); };
    if (m.addEventListener) m.addEventListener('change', onDpr);
  }
  window.addEventListener('beforeunload', (e) => { if (S.busy) { e.preventDefault(); e.returnValue = ''; } });

  srcView.resize(); outView.resize();
  changed();
  if (S.welcome) showWelcome();

  // Small scripting hook (used for automated testing; not needed for normal use).
  window.RectiQuadCrop = {
    version: APP.version,
    state: S,
    async openUrl(url) {
      const r = await fetch(url);
      const b = await r.blob();
      await openFile(new File([b], url.split('/').pop().split('?')[0] || 'image', { type: b.type }));
    },
    openFile,
    setCorners(c) { pushUndo(); S.corners = c.map((p) => [round1(p[0]), round1(p[1])]); S.mids = null; S.midsOn = false; changed(); },
    setMids(on, m) { setMidsOn(on); if (on && m) S.mids = m.map((p) => [round1(p[0]), round1(p[1])]); changed(); },
    set(k, v) { S[k] = v; changed(); },
    produceFiles: () => produceFiles(() => {}),
    refresh: changed,
  };
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
