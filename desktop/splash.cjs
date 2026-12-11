function createSplashHtml(logo) {
  const logoDataUrl = `data:image/png;base64,${Buffer.from(logo).toString('base64')}`;
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}html,body{width:100%;height:100%;overflow:hidden}body{margin:0;display:grid;grid-template-rows:36px 1fr;background:#100b0a;color:#f5eeee;font:14px "Segoe UI",sans-serif}
.titlebar{display:flex;align-items:center;justify-content:space-between;padding-left:12px;background:#17110f;border-bottom:1px solid #38221d;-webkit-app-region:drag}
.titlebar-brand{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:600;letter-spacing:.02em}
.titlebar-brand img{width:20px;height:20px;object-fit:contain}
.titlebar-close{display:grid;width:44px;height:35px;place-items:center;border:0;color:#d7cecb;background:transparent;font:20px "Segoe UI",sans-serif;cursor:pointer;-webkit-app-region:no-drag}
.titlebar-close:hover{color:#fff;background:#b42318}
.card{width:100%;min-height:0;padding:18px 26px;overflow:hidden}
header{display:flex;align-items:center;gap:10px;margin-bottom:16px}
header img{width:38px;height:38px;object-fit:contain}header strong{font-size:19px;font-weight:700;letter-spacing:.03em}
header span{display:block;margin-top:2px;color:#b9a6a2;font-size:10px;letter-spacing:.16em}
h1{font-size:20px;font-weight:650;margin:0 0 6px}
.description{margin:0 0 16px;color:#c4b1ac;line-height:1.4}
.status{display:flex;justify-content:space-between;align-items:center;min-height:20px;margin:0 0 8px;color:#d2c2bd}
.track{height:10px;border:1px solid #48201a;background:#261613;overflow:hidden;border-radius:20px}
#progress{height:100%;width:0;background:linear-gradient(90deg,#f0b44d,#9e1b06);transition:width .18s ease;border-radius:20px}
#progress.indeterminate{width:24%;animation:slide 1.15s ease-in-out infinite alternate}
.footer{margin-top:14px;color:#92746d;min-height:18px;font-size:12px}
@keyframes slide{from{transform:translateX(-110%)}to{transform:translateX(410%)}}
</style></head>
<body>
<div class="titlebar">
  <div class="titlebar-brand"><img src="${logoDataUrl}" alt=""><span>Fuzz — Updating</span></div>
  <button class="titlebar-close" type="button" aria-label="Close Fuzz" title="Close" onclick="window.fuzzSplash.close()">×</button>
</div>
<main class="card">
  <header><img src="${logoDataUrl}" alt="Fuzz logo"><div><strong>Fuzz</strong><span>GAMING PLATFORM</span></div></header>
  <h1 id="update-title">Checking for updates</h1>
  <p class="description">Available updates are downloaded and installed before Fuzz starts.</p>
  <div class="status"><span id="status">Checking for updates...</span><span id="percent"></span></div>
  <div class="track" role="progressbar" aria-label="Fuzz update progress"><div id="progress" class="indeterminate"></div></div>
  <p class="footer">Fuzz will restart automatically after an update is installed.</p>
</main>
<script>
window.setUpdateStatus = (message, percent) => {
  document.getElementById('status').textContent = message;
  const normalizedMessage = message.toLowerCase();
  const title = normalizedMessage.includes('downloading')
    ? 'Downloading update'
    : normalizedMessage.includes('installing')
      ? 'Installing update'
      : normalizedMessage.includes('no updates')
        ? 'Fuzz is up to date'
        : normalizedMessage.includes('starting fuzz')
          ? 'Starting Fuzz'
          : 'Checking for updates';
  document.getElementById('update-title').textContent = title;
  const bar = document.getElementById('progress');
  const percentage = document.getElementById('percent');
  if (typeof percent === 'number' && Number.isFinite(percent)) {
    const value = Math.max(0, Math.min(100, percent));
    bar.classList.remove('indeterminate');
    bar.style.width = value + '%';
    percentage.textContent = value + '%';
  } else {
    bar.classList.add('indeterminate');
    bar.style.width = '';
    percentage.textContent = '';
  }
};
</script>
</body>
</html>`;
}

module.exports = { createSplashHtml };
