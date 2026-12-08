function createSplashHtml(logo) {
  const logoDataUrl = `data:image/png;base64,${Buffer.from(logo).toString('base64')}`;
  return `<!doctype html>
<html lang="uz">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#f7f7f7;color:#202124;font:14px "Segoe UI",sans-serif}
header{height:56px;display:flex;align-items:center;gap:10px;padding:0 22px;border-bottom:1px solid #e6e6e6;background:#fff}
header img{width:30px;height:30px;object-fit:contain}header strong{font-size:17px;font-weight:600}
main{padding:24px 28px 20px}h1{font-size:19px;font-weight:500;margin:0 0 16px}
.status{display:flex;justify-content:space-between;align-items:center;min-height:22px;margin:0 0 12px;color:#444}
.track{height:16px;border:1px solid #bcbcbc;background:#e8e8e8;overflow:hidden}
#progress{height:100%;width:0;background:#b42318;transition:width .18s ease}
#progress.indeterminate{width:24%;animation:slide 1.15s ease-in-out infinite alternate}
.footer{margin-top:16px;color:#555;min-height:20px}
@keyframes slide{from{transform:translateX(-110%)}to{transform:translateX(410%)}}
</style></head>
<body>
<header><img src="${logoDataUrl}" alt="Fuzz logo"><strong>Fuzz</strong></header>
<main>
  <h1>Fuzz yangilanmoqda...</h1>
  <div class="status"><span id="status">Yangilanishlar tekshirilmoqda...</span><span id="percent"></span></div>
  <div class="track" role="progressbar" aria-label="Fuzz yangilanishi"><div id="progress" class="indeterminate"></div></div>
  <p class="footer">Fuzz yangilanishni tekshiryapti. Iltimos, kuting.</p>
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
