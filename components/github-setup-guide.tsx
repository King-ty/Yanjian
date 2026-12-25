import { BookOpen, ChevronDown, ExternalLink } from 'lucide-react';
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from './ui/collapsible.tsx';

export function GitHubSetupGuide() {
  return (
    <Collapsible className="rounded-xl border border-yj-line bg-[#fafcff]">
      <CollapsibleTrigger className="flex min-h-11 w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-sm font-medium text-yj-blue">
        <span className="inline-flex items-center gap-2">
          <BookOpen className="h-4 w-4" />
          GitHub 令牌（PAT）配置教程
        </span>
        <ChevronDown className="h-4 w-4" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-3 border-t border-yj-line px-3.5 py-3 text-sm leading-6 text-yj-ink">
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              准备一个 <strong>Private 私有</strong>
              数据仓库（用于保存你的研究记录，绝不要公开）：
              <a
                href="https://github.com/new"
                target="_blank"
                rel="noreferrer"
                className="ml-1 inline-flex items-center gap-1 text-yj-blue underline"
              >
                新建仓库 <ExternalLink className="inline h-3 w-3" />
              </a>
            </li>
            <li>
              创建 <strong>Fine-grained token</strong>：
              <a
                href="https://github.com/settings/personal-access-tokens/new"
                target="_blank"
                rel="noreferrer"
                className="ml-1 inline-flex items-center gap-1 text-yj-blue underline"
              >
                打开令牌页 <ExternalLink className="inline h-3 w-3" />
              </a>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-yj-muted">
                <li>
                  <code>Repository access</code> 选{' '}
                  <strong>Only select repositories</strong>，只勾选你的数据仓库。
                </li>
                <li>
                  权限只勾 <code>Contents</code> → <strong>Read and write</strong>
                  ；其余权限保持默认。
                </li>
                <li>有效期建议先选 30–90 天，到期后在此页换新令牌即可。</li>
              </ul>
            </li>
            <li>
              粘贴到上方令牌框保存。令牌只存在你自己的浏览器里，
              <strong>不会写入 Git 文件、日志或备份</strong>。
            </li>
          </ol>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
