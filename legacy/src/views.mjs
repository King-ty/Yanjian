const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[ch]);

function githubLink(value) {
  const url = new URL(value);
  if (url.origin !== 'https://github.com' || url.username || url.password)
    throw new Error('Unexpected GitHub origin');
  return escape(url.href);
}

const brand = `<div class="brand">
<svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true">
  <path fill="#265ee5" d="M2 6 16.8 11.7V34L2 28Z"/>
  <path fill="#1641a6" d="M34 6 19.2 11.7V34L34 28Z"/>
  <path fill="#739fff" d="m3 3.7 15-3.2L33 3.7 18 9.4Z"/>
  <path d="M5 14.6 13.7 18 M5 19 11 21.5" stroke="white" opacity=".85" stroke-width="1.45"/>
</svg>研笺</div>`;

const banner = `<header>${brand}<div>个人科研工作台</div>
<svg class="wave" viewBox="0 0 350 120" preserveAspectRatio="none" aria-hidden="true">
<defs><linearGradient id="ink"><stop stop-color="#98bdf8" stop-opacity="0"/><stop offset="1" stop-color="#1658d9"/></linearGradient></defs>
<g stroke="url(#ink)" stroke-width=".8" fill="none">${Array.from({length:31}, (_,n) =>
  `<path d="M0 ${98+n/2} C110 ${141-n*3} 118 ${-55+n*5} 207 ${62+n*1.4} S320 ${101-5*n} 369 ${39+n*2}"/>`
).join('')}</g></svg></header>`;

const style = `
:root{font:16px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#18293e;background:#f4f7fc}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;padding:clamp(14px,4vw,48px)}
main{--g:clamp(22px,6vw,36px);width:min(100%,470px);min-width:0;background:white;border:1px solid #dfe7f5;border-radius:22px;box-shadow:0 12px 52px #233b6710;overflow:hidden;overflow-wrap:anywhere}
header{position:relative;isolation:isolate;background:linear-gradient(116deg,#edf4ff,#d9e8ff);padding:27px var(--g);font-size:13px;color:#476085;letter-spacing:.08em}
.brand{display:flex;align-items:center;gap:9px;margin-bottom:8px;color:#172941;font:700 28px/1.25 "Songti SC","Noto Serif CJK SC",serif}
.wave{width:70%;height:100%;position:absolute;right:0;top:0;z-index:-1}
section{padding:var(--g)}
h1,p,ol{margin:0}
h1{font-size:23px;line-height:1.45;margin-bottom:10px;letter-spacing:.02em}
p,ol{color:#51647c;font-size:15px}
ol{padding-left:1.3em}
li+li{margin-top:5px}
li::marker{font-weight:600;color:#285bd1}
strong{font-weight:600;color:#253953}
a{color:#2056c8;text-underline-offset:4px}
a:focus-visible,button:focus-visible{outline:3px solid #90baff;outline-offset:3px}
.cta{background:#215add;color:#fff;line-height:1.45;font-family:inherit;font-weight:600;font-size:16px;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:10px;text-align:center;text-decoration:none;min-height:48px;width:100%;padding:12px;border:0;border-radius:11px;margin-top:25px}
.cta:hover{background:#1548c5}
.cta::after{content:"→";font-weight:400;font-size:19px;line-height:1}
.back{display:block;text-align:center;font-size:15px;padding:12px 0 0}
small{display:block;font-size:13px;margin-top:18px;color:#697891}
@media(max-width:400px){.wave{width:62%}header{padding-block:21px}h1{font-size:21px}}
`;

const login = label => `<a class="cta" href="/auth/login">${label}</a>`;
function content(view, options) {
  switch(view) {
    case 'login':
      return ['登录研笺', `<p>用工作台所有者的 GitHub 账号登录，继续查看文献、研究问题和笔记。</p>${login('使用 GitHub 登录')}`];
    case 'setup':
      return ['连接 GitHub 私库', `
        <ol>
          <li>仅限工作台所有者操作。请用仓库所有者账号在 GitHub 创建专用的私有 GitHub App。</li>
          <li>核对默认权限为 <strong>Contents 读写</strong>，安装时只选择 <strong>${escape(options.repo)}</strong> 仓库。</li>
        </ol>
        <form method="post" target="_self" action="${githubLink(options.action)}">
          <input type="hidden" name="manifest" value="${escape(options.manifest)}">
          <button class="cta" type="submit">前往 GitHub 创建应用</button>
        </form>
        <small>只在 GitHub 官网上确认授权。请勿分享密码、令牌或应用密钥。</small>`];
    case 'install':
      return ['安装到指定仓库', `
        <p>在 GitHub 选择 <strong>Only select repositories</strong>，只勾选 <strong>${escape(options.repo)}</strong>，完成安装后回到这里登录。</p>
        <a class="cta" href="${githubLink(options.installUrl)}" target="_blank" rel="noopener noreferrer">在 GitHub 安装应用</a>
        <a class="back" href="/auth/login">已安装，继续登录</a>`];
    case 'pending':
      return ['工作台准备中', '<p>登录服务尚未启用，请稍后再试。</p>'];
    case 'logout':
      return ['已退出研笺', `<p>此浏览器中的研笺会话已结束。若使用共用设备，请同时退出 GitHub。</p>${login('重新使用 GitHub 登录')}`];
    default:
      return ['暂时无法登录', `<p>${escape(options.message || '请返回首页重试。')}</p><a class="cta" href="/">返回首页</a>`];
  }
}

export function page(view, options={}) {
  const [title, body] = content(view, options);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <title>${title} · 研笺</title>
  <style>${style}</style>
</head>
<body><main>${banner}<section><h1>${title}</h1>${body}</section></main></body>
</html>`;
}
