function createSplashHtml(logo) {
  const logoDataUrl = `data:image/png;base64,${Buffer.from(logo).toString('base64')}`;
  return `<!doctype html>
<html lang="uz">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
*{box-sizing:border-box}body{margin:0;height:100vh;display:grid;place-items:center;background:#160c0a;color:#f5eeee;font:14px "Segoe UI",sans-serif}
main{text-align:center;width:100%;padding:28px}img{width:76px;height:76px;object-fit:contain;margin-bottom:12px}
h1{font-size:23px;margin:0 0 16px}p{color:#c9b8b2;margin:0 0 20px;min-height:20px}
.spinner{width:24px;height:24px;margin:auto;border:3px solid #542017;border-top-color:#e0331d;border-radius:50%;animation:spin .8s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
</style></head>
<body><main><img src="${logoDataUrl}" alt="Fuzz"><h1>Fuzz</h1><p id="status">Yangilanishlar tekshirilmoqda...</p><div class="spinner"></div></main></body>
</html>`;
}

module.exports = { createSplashHtml };
