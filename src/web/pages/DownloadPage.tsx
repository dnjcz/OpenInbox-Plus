import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Download, Monitor, Sparkles } from 'lucide-react';
import { Link } from 'react-router';
import { get } from '../lib/api';
import { Button } from '../components/ui/button';
import { Badge, Card } from '../components/ui/misc';

interface DesktopVersionInfo {
  version: string;
  releaseDate: string;
  fileName: string;
  downloadUrl: string;
  changelog: string[];
}

export function DownloadPage() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['desktop-version'],
    queryFn: () => get<DesktopVersionInfo>('/desktop/version'),
  });

  return (
    <div className="min-h-screen bg-bg px-4 py-10 text-fg">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex items-center justify-between">
          <Link to="/login" className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-fg">
            <ArrowLeft className="h-4 w-4" />
            返回登录
          </Link>
        </div>

        <Card className="space-y-6 p-6 sm:p-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3.5">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary-text">
                <Monitor className="h-6 w-6" />
              </div>
              <div>
                <h1 className="text-xl font-semibold tracking-tight">OpenInbox-Plus 桌面端</h1>
                <p className="text-sm text-muted">Windows 桌面客户端（支持开机自启、系统通知、免打扰）</p>
              </div>
            </div>
            {data && (
              <div className="flex items-center gap-2 self-start sm:self-center">
                <Badge>v{data.version}</Badge>
                <span className="text-xs text-faint">{data.releaseDate}</span>
              </div>
            )}
          </div>

          {isLoading ? (
            <div className="py-8 text-center text-sm text-muted">正在获取最新版本信息…</div>
          ) : isError || !data ? (
            <div className="rounded-lg border border-border bg-surface-2 p-4 text-sm text-danger">
              暂时无法获取版本信息，请稍后刷新重试。
            </div>
          ) : (
            <>
              <div className="space-y-3 rounded-xl border border-border bg-surface-2 p-4 sm:p-5">
                <div className="flex items-center gap-2 text-sm font-medium text-fg">
                  <Sparkles className="h-4 w-4 text-primary-text" />
                  <span>v{data.version} 更新日志</span>
                </div>
                <ul className="space-y-2 text-sm text-muted">
                  {data.changelog.map((item, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary-text" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="text-xs text-faint">
                  安装包：<code className="rounded bg-surface-2 px-1.5 py-0.5 text-fg">{data.fileName}</code>
                </div>
                <a href={data.downloadUrl} download={data.fileName} className="inline-flex">
                  <Button className="w-full sm:w-auto">
                    <Download className="h-4 w-4" />
                    下载 Windows 安装包 (v{data.version})
                  </Button>
                </a>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
