import {
  ItemView,
  moment,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  WorkspaceLeaf,
  requestUrl,
} from 'obsidian';
import {
  createObsidianStore,
  type ObsidianStore,
  type RequestFn,
} from './github-store.ts';
import type { CandidateItem, RecordKind } from '../../lib/domain/types.ts';
import { REASON_TAGS } from '../../lib/domain/feedback.ts';
import { createI18n, type I18n, type MessageKey, type TrFn, type TrValues } from '../../lib/i18n/index.ts';
import { categoryLabel, kindLabel, reasonTagLabel } from '../../lib/i18n/labels.ts';
import { languagePreference, resolveLocale, type LanguagePreference, type Locale } from '../../lib/i18n/locale.ts';

const VIEW_TYPE = 'yanjian-inbox-view';

interface YanjianSettings {
  ownerRepo: string;
  branch: string;
  token: string;
  language: LanguagePreference;
}

const DEFAULT_SETTINGS: YanjianSettings = {
  ownerRepo: '',
  branch: 'main',
  token: '',
  language: 'auto',
};

const obsidianRequest: RequestFn = async ({ url, method, headers, body }) => {
  const r = await requestUrl({
    url,
    method,
    ...(headers ? { headers } : {}),
    ...(body !== undefined ? { body } : {}),
    throw: false,
  });
  return { status: r.status, text: r.text, headers: r.headers };
};

export default class YanjianPlugin extends Plugin {
  settings: YanjianSettings = { ...DEFAULT_SETTINGS };
  store!: ObsidianStore;
  private i18nInst: I18n | null = null;

  currentLocale(): Locale {
    let langs: readonly string[] = [];
    try {
      const l = moment.locale();
      if (l) langs = [l];
    } catch {
      langs = [];
    }
    return resolveLocale(this.settings.language, langs);
  }

  tr(key: MessageKey, values?: TrValues): string {
    const loc = this.currentLocale();
    if (!this.i18nInst || this.i18nInst.locale !== loc) {
      this.i18nInst = createI18n(loc);
    }
    return this.i18nInst.tr(key, values);
  }

  refreshLocaleViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      const v = leaf.view;
      if (v instanceof YanjianInboxView) v.refreshLocale();
    }
  }

  async onload(): Promise<void> {
    await this.loadSettings();
    this.store = createObsidianStore(this.settings, obsidianRequest);

    this.registerView(VIEW_TYPE, (leaf) => new YanjianInboxView(leaf, this));

    this.addRibbonIcon('inbox', this.tr('打开研笺收件箱'), () => {
      void this.activateInboxView();
    });

    this.addCommand({
      id: 'open-yanjian-inbox',
      name: this.tr('打开研笺收件箱'),
      callback: () => {
        void this.activateInboxView();
      },
    });

    this.addCommand({
      id: 'send-current-note-to-yanjian',
      name: this.tr('把当前笔记投递到研笺收件箱'),
      callback: () => {
        void this.submitActiveNote();
      },
    });

    this.addSettingTab(new YanjianSettingTab(this.app, this));
  }

  onunload(): void {}

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as Partial<YanjianSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...data };
    this.settings.language = languagePreference(this.settings.language);
  }

  async saveSettings(next: Partial<YanjianSettings>): Promise<void> {
    this.settings = { ...this.settings, ...next };
    this.settings.language = languagePreference(this.settings.language);
    const revision = this.store.revision;
    this.store.updateConfig(this.settings);
    if (revision !== this.store.revision) {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
        const v = leaf.view;
        if (v instanceof YanjianInboxView) v.clearWorkspace();
      }
    }
    await this.saveData(this.settings);
  }

  async activateInboxView(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    if (existing) {
      await this.app.workspace.revealLeaf(existing);
      return;
    }
    const right = this.app.workspace.getRightLeaf(false);
    if (!right) {
      new Notice(this.tr('无法打开右侧边栏'));
      return;
    }
    await right.setViewState({ type: VIEW_TYPE, active: true });
    await this.app.workspace.revealLeaf(right);
  }

  async findLocalNoteByRecordId(recordId: string) {
    const files = this.app.vault.getMarkdownFiles();
    for (const f of files) {
      const fm = this.app.metadataCache.getFileCache(f)?.frontmatter as
        | Record<string, unknown>
        | undefined;
      if (fm?.yanjian_id === recordId || fm?.id === recordId || f.basename === recordId) {
        return f;
      }
    }
    return null;
  }

  async openLocalOrUrl(recordId: string, url?: string): Promise<void> {
    const f = await this.findLocalNoteByRecordId(recordId);
    if (f) {
      await this.app.workspace.getLeaf(false).openFile(f);
      return;
    }
    if (url && url.startsWith('https://')) {
      window.open(url, '_blank');
      new Notice(this.tr('本地 vault 未找到对应笔记，已打开原文链接'));
      return;
    }
    new Notice(this.tr('本地 vault 未找到该笔记（若用 Obsidian Git，请先拉取 vault 或先从网页端推送）'));
  }

  async submitActiveNote(): Promise<void> {
    const file = this.app.workspace.getActiveFile();
    if (!file) {
      new Notice(this.tr('请先打开一篇 Markdown 笔记'));
      return;
    }
    try {
      const revision = this.store.revision;
      const text = await this.app.vault.cachedRead(file);
      if (revision !== this.store.revision)
        throw new Error(this.tr('工作区已切换，请刷新后重试'));
      const urlMatch = /https:\/\/[^\s)\]]+/.exec(text);
      const res = await this.store.submitNote({
        title: file.basename,
        body: text,
        url: urlMatch ? urlMatch[0] : '',
      });
      new Notice(
        res.status === 'created'
          ? this.tr('已投递到研笺收件箱：') + res.path
          : this.tr('相同投递已存在（幂等命中）'),
      );
    } catch (e) {
      new Notice(this.tr('投递失败：') + (e as Error).message);
    }
  }
}

class YanjianInboxView extends ItemView {
  plugin: YanjianPlugin;
  private items: CandidateItem[] = [];
  private filterStatus: 'pending' | 'all' | 'dismissed' = 'pending';
  private query = '';
  private listEl: HTMLElement | null = null;
  private statsEl: HTMLElement | null = null;
  private statusSelect: HTMLSelectElement | null = null;
  private busy = false;

  constructor(leaf: WorkspaceLeaf, plugin: YanjianPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE;
  }

  getDisplayText(): string {
    return this.plugin.tr('研笺收件箱');
  }

  getIcon(): string {
    return 'inbox';
  }

  clearWorkspace(): void {
    this.items = [];
    this.query = '';
    this.filterStatus = 'pending';
    this.busy = false;
    this.renderChrome();
    this.renderList();
  }

  refreshLocale(): void {
    this.renderChrome();
    this.renderList();
  }

  async onOpen(): Promise<void> {
    this.renderChrome();
    await this.refreshData();
  }

  async onClose(): Promise<void> {}

  private renderChrome(): void {
    const el = this.contentEl;
    el.empty();
    el.addClass('yanjian-inbox-root');
    const tr = this.plugin.tr.bind(this.plugin);

    const header = el.createDiv({ cls: 'yanjian-header' });
    header.style.padding = '8px 0';
    header.style.display = 'flex';
    header.style.gap = '8px';
    header.style.flexWrap = 'wrap';
    header.style.alignItems = 'center';

    const refreshBtn = header.createEl('button', { text: tr('刷新今日') });
    refreshBtn.onclick = () => void this.refreshData();

    this.statusSelect = header.createEl('select');
    this.statusSelect.createEl('option', { value: 'pending', text: tr('待确认') });
    this.statusSelect.createEl('option', { value: 'all', text: tr('全部') });
    this.statusSelect.createEl('option', { value: 'dismissed', text: tr('已忽略') });
    this.statusSelect.value = this.filterStatus;
    this.statusSelect.onchange = () => {
      this.filterStatus = this.statusSelect!.value as 'pending' | 'all' | 'dismissed';
      this.renderList();
    };

    const search = header.createEl('input', { type: 'search', placeholder: tr('搜索标题/主题…') });
    search.value = this.query;
    search.style.width = '100%';
    search.style.marginTop = '6px';
    search.oninput = () => {
      this.query = search.value.trim().toLowerCase();
      this.renderList();
    };

    this.statsEl = el.createDiv({ cls: 'yanjian-stats' });
    this.statsEl.style.fontSize = '12px';
    this.statsEl.style.color = 'var(--text-muted)';
    this.statsEl.style.margin = '6px 0 10px';
    this.statsEl.setText(tr('正在加载本机缓存…'));

    this.listEl = el.createDiv({ cls: 'yanjian-list' });
  }

  private async refreshData(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const revision = this.plugin.store.revision;
    const current = () => revision === this.plugin.store.revision;
    try {
      const feed = await this.plugin.store.refresh();
      if (!current()) return;
      this.items = feed.items;
      this.renderList();
    } catch (e) {
      if (!current()) return;
      if (this.statsEl)
        this.statsEl.setText(this.plugin.tr('读取失败：') + (e as Error).message);
      new Notice(this.plugin.tr('研笺刷新失败：') + (e as Error).message);
    } finally {
      if (current()) this.busy = false;
    }
  }

  private renderList(): void {
    if (!this.listEl) return;
    const list = this.listEl;
    list.empty();
    const tr: TrFn = (k, v) => this.plugin.tr(k, v);

    const visible = this.items.filter((it) => {
      const stOk =
        this.filterStatus === 'all' ||
        (this.filterStatus === 'pending' ? it.status === 'pending' : it.status === this.filterStatus);
      if (!stOk) return false;
      if (!this.query) return true;
      return [it.title, it.topic, it.body, it.source, it.url]
        .join(' ')
        .toLowerCase()
        .includes(this.query);
    });

    const pending = this.items.filter((x) => x.status === 'pending').length;
    if (this.statsEl) {
      this.statsEl.setText(
        tr('今日/缓存候选 {{total}} 条 · 待确认 {{pending}} · 显示 {{shown}} 条', {
          total: this.items.length,
          pending,
          shown: visible.length,
        }),
      );
    }

    if (!visible.length) {
      list.createEl('p', {
        text: tr('没有匹配的候选。可点「刷新今日」拉取最新投递。'),
        cls: 'yanjian-empty',
      });
      return;
    }

    for (const item of visible) {
      const card = list.createDiv({ cls: 'yanjian-card' });
      card.style.border = '1px solid var(--background-modifier-border)';
      card.style.borderRadius = '8px';
      card.style.padding = '10px';
      card.style.marginBottom = '10px';

      card.createEl('div', { text: `${categoryLabel(item.category, tr)} · ${item.topic}`, cls: 'yanjian-meta' }).style.fontSize =
        '11px';
      card.createEl('div', { text: item.title }).style.fontWeight = '600';
      card.createEl('p', {
        text: item.body.length > 220 ? item.body.slice(0, 220) + '…' : item.body,
      }).style.fontSize = '12px';
      if (item.folded?.length) {
        const details = card.createEl('details');
        details.createEl('summary', { text: tr('同篇推荐 {{count}} 条', { count: item.folded.length }) });
        for (const view of item.folded) {
          details.createEl('strong', { text: view.source + ' · ' + view.date + ' · ' + view.title });
          details.createEl('p', { text: view.body });
        }
      }
      const statusText =
        item.status === 'pending'
          ? tr('待确认')
          : item.status === 'accepted'
            ? tr('已收录')
            : tr('已忽略');
      card.createEl('div', {
        text: tr('状态：') + statusText + tr(' · 来源 ') + (item.source || item.task) + ' · ' + item.date,
      }).style.fontSize = '11px';

      const actions = card.createDiv({ cls: 'yanjian-actions' });
      actions.style.display = 'flex';
      actions.style.gap = '6px';
      actions.style.flexWrap = 'wrap';
      actions.style.marginTop = '8px';

      if (item.status !== 'accepted') {
        const kindSel = actions.createEl('select');
        const kinds: Array<[RecordKind, string]> = [
          ['paper', kindLabel('paper', tr)],
          ['question', kindLabel('question', tr)],
          ['note', kindLabel('note', tr)],
          ['idea', kindLabel('idea', tr)],
        ];
        for (const [k, label] of kinds) kindSel.createEl('option', { value: k, text: label });
        kindSel.value = item.category === '论文' ? 'paper' : 'note';

        const acceptBtn = actions.createEl('button', { text: tr('收录') });
        acceptBtn.className = 'mod-cta';
        acceptBtn.onclick = () =>
          void this.runAction(item, 'accept', '', kindSel.value as RecordKind);

        const reasonSel = actions.createEl('select');
        reasonSel.createEl('option', { value: '', text: tr('忽略理由（可选）') });
        for (const r of REASON_TAGS) {
          reasonSel.createEl('option', { value: r, text: reasonTagLabel(r, tr) });
        }

        const dismissBtn = actions.createEl('button', { text: tr('忽略') });
        dismissBtn.onclick = () =>
          void this.runAction(item, 'dismiss', reasonSel.value);
      }

      if (item.status === 'dismissed') {
        const restoreBtn = actions.createEl('button', { text: tr('恢复') });
        restoreBtn.onclick = () => void this.runAction(item, 'restore');
      }

      const openBtn = actions.createEl('button', {
        text: item.status === 'accepted' ? tr('打开笔记') : tr('原文'),
      });
      openBtn.onclick = () => {
        if (item.status === 'accepted') {
          void this.plugin.openLocalOrUrl(item.recordId || item.id, item.url);
        } else if (item.url.startsWith('https://')) {
          window.open(item.url, '_blank');
        }
      };
    }
  }

  private async runAction(
    item: CandidateItem,
    action: 'accept' | 'dismiss' | 'restore',
    reason = '',
    kind?: RecordKind,
  ): Promise<void> {
    const revision = this.plugin.store.revision;
    if (!this.items.includes(item)) return;
    const previous = { ...item };
    item.status =
      action === 'accept' ? 'accepted' : action === 'dismiss' ? 'dismissed' : 'pending';
    if (action === 'accept') item.recordId = item.id;
    if (action === 'dismiss') item.reason = reason;
    if (action === 'restore') item.reason = '';
    this.renderList();

    try {
      await this.plugin.store.triage(action, item, {
        reason,
        ...(kind ? { kind } : {}),
      });
      if (revision !== this.plugin.store.revision) return;
      new Notice(
        action === 'accept'
          ? this.plugin.tr('已收录并同步到私库')
          : action === 'dismiss'
            ? this.plugin.tr('已忽略并同步')
            : this.plugin.tr('已恢复候选'),
      );
    } catch (e) {
      if (revision !== this.plugin.store.revision) return;
      Object.assign(item, previous);
      this.renderList();
      new Notice(this.plugin.tr('操作失败已回退界面：') + (e as Error).message);
    }
  }
}

class YanjianSettingTab extends PluginSettingTab {
  plugin: YanjianPlugin;

  constructor(app: import('obsidian').App, plugin: YanjianPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    const tr = this.plugin.tr.bind(this.plugin);
    containerEl.empty();
    containerEl.createEl('h2', { text: tr('研笺收件箱设置') });

    new Setting(containerEl)
      .setName(tr('插件语言'))
      .setDesc(tr('插件语言设置仅保存在本 vault 的插件配置中，不写入研笺数据仓库；界面立即生效，命令面板名称重启插件后更新。'))
      .addDropdown((d) =>
        d
          .addOption('auto', tr('跟随系统'))
          .addOption('zh-CN', tr('中文'))
          .addOption('en', 'English')
          .setValue(this.plugin.settings.language)
          .onChange(async (v) => {
            await this.plugin.saveSettings({ language: languagePreference(v) });
            this.display();
            this.plugin.refreshLocaleViews();
          }),
      );

    new Setting(containerEl)
      .setName(tr('私有数据仓库（owner/repo）'))
      .setDesc(tr('保存研笺记录的 GitHub Private 私有仓库名'))
      .addText((t) =>
        t
          .setPlaceholder('your-name/research-desk')
          .setValue(this.plugin.settings.ownerRepo)
          .onChange((v) => this.plugin.saveSettings({ ownerRepo: v.trim() })),
      );

    new Setting(containerEl)
      .setName(tr('分支'))
      .setDesc(tr('默认 main'))
      .addText((t) =>
        t
          .setPlaceholder('main')
          .setValue(this.plugin.settings.branch)
          .onChange((v) => this.plugin.saveSettings({ branch: v.trim() || 'main' })),
      );

    new Setting(containerEl)
      .setName(tr('GitHub Token（Fine-grained PAT）'))
      .setDesc(tr('只授权该数据仓库 Contents: Read and write。Token 保存在本 vault 的插件 data.json 中，请勿将插件 data.json 提交到公开仓库。'))
      .addText((t) => {
        t.inputEl.type = 'password';
        t.setPlaceholder('github_pat_…')
          .setValue(this.plugin.settings.token)
          .onChange((v) => this.plugin.saveSettings({ token: v.trim() }));
      });

    new Setting(containerEl)
      .setName(tr('测试连接'))
      .setDesc(tr('验证仓库为私有、分支存在且 Token 可读写'))
      .addButton((b) =>
        b.setButtonText(tr('测试并保存')).setCta().onClick(async () => {
          try {
            const res = await this.plugin.store.verifyConnection();
            new Notice(tr('连接成功：') + res.fullName);
            void this.plugin.activateInboxView();
          } catch (e) {
            new Notice(tr('连接失败：') + (e as Error).message);
          }
        }),
      );

    containerEl.createEl('p', {
      cls: 'setting-item-description',
      text: tr('提示：如果 vault 本身通过 Obsidian Git 同步到公开 Git 仓库，请在 .gitignore 中加入 .obsidian/plugins/yanjian-inbox/data.json，避免令牌随 vault 外泄。'),
    });
  }
}
