import { BookOpen, ChevronDown, ExternalLink } from 'lucide-react';
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from './ui/collapsible.tsx';
import { useI18n } from '@/hooks/use-i18n.ts';

export function GitHubSetupGuide() {
  const { tr } = useI18n();
  return (
    <Collapsible className="rounded-xl border border-yj-line bg-yj-soft">
      <CollapsibleTrigger className="flex min-h-11 w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-sm font-medium text-yj-link">
        <span className="inline-flex items-center gap-2">
          <BookOpen className="h-4 w-4" />
          {tr('GitHub 令牌（PAT）配置教程')}
        </span>
        <ChevronDown className="h-4 w-4" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-3 border-t border-yj-line px-3.5 py-3 text-sm leading-6 text-yj-ink">
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              {tr(
                '准备一个 Private 私有数据仓库（用于保存你的研究记录，绝不要公开）：',
              )}
              <a
                href="https://github.com/new"
                target="_blank"
                rel="noreferrer"
                className="ml-1 inline-flex items-center gap-1 text-yj-link underline"
              >
                {tr('新建仓库')} <ExternalLink className="inline h-3 w-3" />
              </a>
              <p className="mt-1 text-yj-muted">
                {tr(
                  '已有私库可直接填写。新建时勾选 Private，建议添加 README，记下仓库全名和默认分支。研笺不会代建仓库。',
                )}
              </p>
            </li>
            <li>
              {tr('创建 Fine-grained token：')}
              <a
                href="https://github.com/settings/personal-access-tokens/new"
                target="_blank"
                rel="noreferrer"
                className="ml-1 inline-flex items-center gap-1 text-yj-link underline"
              >
                {tr('打开令牌页')} <ExternalLink className="inline h-3 w-3" />
              </a>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-yj-muted">
                <li>
                  {tr(
                    'Repository access 选 Only select repositories，只勾选你的数据仓库。',
                  )}
                </li>
                <li>{tr('权限只勾 Contents → Read and write；其余权限保持默认。')}</li>
                <li>{tr('有效期建议先选 30–90 天，到期后在此页换新令牌即可。')}</li>
              </ul>
            </li>
            <li>
              {tr(
                '填入私库、分支及令牌。验证后同步已有资料，缺少的研笺文件会自动初始化。空仓库需另行确认首次提交。',
              )}
            </li>
            <li>{tr('同步完成后即可使用收件箱。Agent 和外部推送可稍后配置。')}</li>
          </ol>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
