function createSplashHtml(logo) {
  const logoDataUrl = `data:image/png;base64,${Buffer.from(logo).toString('base64')}`;
  return `<!doctype html>
<html lang="uz">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(circle at 50% 0%,rgba(138,18,0,.24),transparent 58%),#100b0a;color:#f5eeee;font:14px "Segoe UI",sans-serif}
.card{width:100%;padding:28px 32px}
header{display:flex;align-items:center;gap:12px;margin-bottom:26px}
header img{width:42px;height:42px;object-fit:contain}header strong{font-size:20px;font-weight:700;letter-spacing:.03em}
header span{display:block;margin-top:3px;color:#b9a6a2;font-size:11px;letter-spacing:.16em}
h1{font-size:21px;font-weight:650;margin:0 0 8px}
.description{margin:0 0 22px;color:#c4b1ac;line-height:1.5}
.status{display:flex;justify-content:space-between;align-items:center;min-height:22px;margin:0 0 10px;color:#d2c2bd}
.track{height:10px;border:1px solid #48201a;background:#261613;overflow:hidden;border-radius:20px}
#progress{height:100%;width:0;background:linear-gradient(90deg,#f0b44d,#9e1b06);transition:width .18s ease;border-radius:20px}
#progress.indeterminate{width:24%;animation:slide 1.15s ease-in-out infinite alternate}
.footer{margin-top:18px;color:#92746d;min-height:20px;font-size:12px}
@keyframes slide{from{transform:translateX(-110%)}to{transform:translateX(410%)}}
</style></head>
<body>
<main class="card">
  <header><img src="${logoDataUrl}" alt="Fuzz logo"><div><strong>Fuzz</strong><span>GAMING PLATFORM</span></div></header>
  <h1>Fuzz yangilanmoqda...</h1>
  <p class="description">Yangilanishlar tekshirilmoqda va o‘rnatishga tayyorlanmoqda.</p>
  <div class="status"><span id="status">Yangilanishlar tekshirilmoqda...</span><span id="percent"></span></div>
  <div class="track" role="progressbar" aria-label="Fuzz yangilanishi"><div id="progress" class="indeterminate"></div></div>
  <p class="footer">Iltimos, kuting. Fuzz tez orada ishga tushadi.</p>
</main>
<script>
window.setUpdateStatus = (message, percent) => {
  document.getElementById('status').textContent = message;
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
