import type { ReactNode } from 'react';
import { BookOpen, ChevronDown, ExternalLink } from 'lucide-react';
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from './ui/collapsible.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';

function Step({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <li className="flex items-start gap-2.5">
      <span
        aria-hidden="true"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-yj-link text-xs font-semibold text-yj-bg"
      >
        {number}
      </span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <h3 className="font-semibold text-yj-ink">{title}</h3>
        {children}
      </div>
    </li>
  );
}

function GuideLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-yj-line bg-yj-surface px-3 font-medium text-yj-link underline underline-offset-4"
    >
      {children}
      <ExternalLink aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
    </a>
  );
}

export function GitHubSetupGuide() {
  const { tr } = useI18n();
  return (
    <Collapsible className="rounded-xl border border-yj-line bg-yj-soft">
      <CollapsibleTrigger className="flex min-h-11 w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-sm font-medium text-yj-link">
        <span className="inline-flex items-center gap-2">
          <BookOpen aria-hidden="true" className="h-4 w-4 shrink-0" />
          {tr('GitHub 令牌（PAT）配置教程')}
        </span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div
          data-testid="github-setup-guide"
          className="space-y-4 border-t border-yj-line px-3.5 py-3 text-sm leading-6 text-yj-body [overflow-wrap:anywhere]"
        >
          <p>
            {tr(
              '只在本机使用可以跳过。需要跨设备同步时，按以下步骤连接自己的 GitHub 私库。',
            )}
          </p>
          <ol className="space-y-5">
            <Step number={1} title={tr('准备私有仓库')}>
              <p>
                {tr(
                  '已有私库可直接使用。新建时选择 Private 并添加 README，记下仓库全名和默认分支。',
                )}
              </p>
              <GuideLink href="https://github.com/new">{tr('新建仓库')}</GuideLink>
            </Step>
            <Step number={2} title={tr('选择令牌能访问的仓库')}>
              <p>
                {tr(
                  '创建 Fine-grained token，名称可填 Yanjian。Resource owner 选仓库所属账号。',
                )}
              </p>
              <p>
                {tr('在 Repository access 中选择')}{' '}
                <strong>Only select repositories</strong> {tr('然后只勾选这个私库。')}
              </p>
              <GuideLink href="https://github.com/settings/personal-access-tokens/new">
                {tr('打开令牌页')}
              </GuideLink>
            </Step>
            <Step number={3} title={tr('设置文件读写权限')}>
              <p>
                {tr(
                  '在 Permissions 中添加 Contents，将权限设为 Read and write。其余权限保持默认。',
                )}
              </p>
              <p>
                {tr(
                  '设置有效期，生成并复制令牌。只粘贴到下方访问令牌框，别发到聊天或写进仓库。',
                )}
              </p>
            </Step>
            <Step number={4} title={tr('填入连接信息')}>
              <p>
                {tr('假设仓库网址是')}{' '}
                <code className="text-xs">
                  https://github.com/your-name/research-desk
                </code>
              </p>
              <dl className="space-y-1 rounded-lg border border-yj-line bg-yj-surface p-2.5">
                <div>
                  <dt className="text-xs text-yj-muted">{tr('私有数据仓库')}</dt>
                  <dd>
                    <code>your-name/research-desk</code>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-yj-muted">{tr('分支')}</dt>
                  <dd>
                    <code>main</code>
                  </dd>
                </div>
              </dl>
              <p>
                {tr(
                  '分支请以仓库实际名称为准。点击「验证并保存连接」。已有资料会同步，缺少的研笺文件会自动补齐。空仓库需确认首次提交。',
                )}
              </p>
              <p>{tr('同步完成后即可使用收件箱。Agent 和外部推送可稍后配置。')}</p>
            </Step>
          </ol>
          <details className="border-t border-yj-line pt-1">
            <summary className="cursor-pointer py-2 font-medium text-yj-link">
              {tr('连接不成功？')}
            </summary>
            <ul className="list-disc space-y-1.5 pl-4">
              <li>
                {tr('找不到仓库或分支时，核对仓库全名、分支名称和令牌选中的仓库。')}
              </li>
              <li>
                {tr(
                  '权限不足时，检查 Contents 是否允许读写。组织仓库可能还需要管理员审批。',
                )}
              </li>
              <li>
                {tr('令牌过期后，创建新令牌并回到这里替换。同步失败时可直接重试。')}
              </li>
            </ul>
          </details>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
