export function createIntegrationsUI(ctx) {
  const {doc, api, onStatus} = ctx;
  const $ = id => doc.getElementById(id);
  let status = {zotero: {configured: false}, obsidian: {configured: false}, links: {}};

  function fillForm() {
    const z = status.zotero || {configured: false};
    $('z-userid').value = z.userId || '';
    $('z-apikey').value = '';
    $('z-apikey').placeholder = z.configured ? '已保存 Key（留空沿用，输入新值则更换）' : '粘贴 Zotero API Key';
    $('z-autopush').checked = !!z.autoPush;
    const sel = $('z-collection');
    const cur = z.collectionKey || '';
    sel.replaceChildren(new (ctx.win.Option || Option)('库根目录（不指定收藏夹）', ''));
    if (cur) sel.append(new (ctx.win.Option || Option)('当前：' + cur, cur));
    sel.value = cur;
    $('z-status').textContent = z.configured ? ('已连接 Zotero 用户 ' + (z.userId || '')) : '尚未配置 Zotero';

    const o = status.obsidian || {configured: false};
    if (o.configured) {
      $('o-repo').value = o.repo || '';
      $('o-repoid').value = o.repoId || '';
      $('o-branch').value = o.branch || 'main';
      $('o-dir').value = o.dir || 'Yanjian';
      $('o-vault').value = o.vault || '';
      $('o-status').textContent = '已配置私有 vault 仓库 ' + (o.repo || '') + (o.tokenSaved ? '（已保存写入 Token）' : '（需补填写入 Token）');
      $('o-token').value = '';
      $('o-token').placeholder = o.tokenSaved ? '已保存 Token（留空沿用，输入新值则更换）' : '粘贴仅授权此 vault 仓库的 fine-grained PAT';
    } else {
      $('o-status').textContent = '尚未配置 Obsidian';
    }
  }

  async function refresh() {
    try {
      status = await api.getIntegrationStatus();
      onStatus(status);
      fillForm();
    } catch (e) {
      $('int-msg').textContent = '读取集成状态失败：' + ((e && e.message) || '');
    }
    return status;
  }

  function open() {
    $('int-msg').textContent = '';
    $('integrations-dialog').showModal();
    refresh();
  }

  function mount() {
    $('integrations-open').onclick = open;
    $('integrations-close').onclick = $('integrations-done').onclick = () => $('integrations-dialog').close();

    $('z-load-colls').onclick = async () => {
      $('int-msg').textContent = '正在读取收藏夹…';
      try {
        // Save userId (and apiKey if entered) first so collections call uses stored credentials.
        const payload = {userId: $('z-userid').value.trim()};
        if ($('z-apikey').value.trim()) payload.apiKey = $('z-apikey').value.trim();
        await api.saveZoteroConfig(payload);
        const {collections} = await api.getZoteroCollections();
        const sel = $('z-collection');
        sel.replaceChildren(new (ctx.win.Option || Option)('库根目录（不指定收藏夹）', ''),
          ...collections.map(c => new (ctx.win.Option || Option)(c.name + ' (' + c.key + ')', c.key)));
        $('int-msg').textContent = '已载入 ' + collections.length + ' 个收藏夹';
        await refresh();
      } catch (e) {
        $('int-msg').textContent = (e && e.message) || '载入收藏夹失败';
      }
    };

    $('z-save').onclick = async () => {
      $('int-msg').textContent = '正在验证并保存 Zotero 配置…';
      try {
        const payload = {
          userId: $('z-userid').value.trim(),
          collectionKey: $('z-collection').value,
          autoPush: $('z-autopush').checked,
        };
        if ($('z-apikey').value.trim()) payload.apiKey = $('z-apikey').value.trim();
        await api.saveZoteroConfig(payload);
        $('int-msg').textContent = 'Zotero 配置已验证并保存。';
        await refresh();
      } catch (e) {
        $('int-msg').textContent = (e && e.message) || 'Zotero 配置保存失败';
      }
    };

    $('z-clear').onclick = async () => {
      try { await api.clearZoteroConfig(); $('int-msg').textContent = '已断开 Zotero（API Key 已从服务器删除）。'; await refresh(); }
      catch (e) { $('int-msg').textContent = (e && e.message) || '操作失败'; }
    };

    $('o-save').onclick = async () => {
      $('int-msg').textContent = '正在核对私有仓库并保存 Obsidian 配置…';
      try {
        const payload = {
          repo: $('o-repo').value.trim(),
          repoId: $('o-repoid').value.trim(),
          branch: $('o-branch').value.trim() || 'main',
          dir: $('o-dir').value.trim() || 'Yanjian',
          vault: $('o-vault').value.trim(),
        };
        if ($('o-token').value.trim()) payload.token = $('o-token').value.trim();
        await api.saveObsidianConfig(payload);
        $('int-msg').textContent = 'Obsidian 配置已验证并保存。写入 vault 时只覆盖研笺自己生成的同名笔记。';
        await refresh();
      } catch (e) {
        $('int-msg').textContent = (e && e.message) || 'Obsidian 配置保存失败';
      }
    };

    $('o-clear').onclick = async () => {
      try { await api.clearObsidianConfig(); $('int-msg').textContent = '已清除 Obsidian 目标配置（不会删除 vault 里已有文件）。'; await refresh(); }
      catch (e) { $('int-msg').textContent = (e && e.message) || '操作失败'; }
    };
  }

  return {mount, refresh, open, getStatus: () => status};
}
