import React from 'react';
import { differenceInCalendarDays, format } from 'date-fns';
import { CircleAlert, Loader2, Trash2 } from 'lucide-react';
import type { PiDownloadSessionVO } from '@/common/contracts/pi-download';

/** 下载记录按创建时间倒序传入，选择与删除分别由独立按钮触发。 */
interface DownloadHistoryProps {
    sessions: PiDownloadSessionVO[];
    selectedId?: string;
    onSelect: (sessionId: string) => void;
    onDelete: (sessionId: string) => void;
}

/** 视频标题尚未返回时，用去掉协议前缀的原始链接标识任务。 */
export const sessionTitle = (session: PiDownloadSessionVO) =>
    session.title || session.url.replace(/^https?:\/\/(www\.)?/i, '');

/** 按本地自然日计算分组，今天起往前数七天归入近期记录。 */
function historyGroup(days: number) {
    if (days <= 0) return '今天';
    if (days === 1) return '昨天';
    if (days < 7) return '过去 7 天';
    return '更早';
}

/** 保持原有顺序，分组仅在相邻记录跨组时插入标题。 */
export default function DownloadHistory({ sessions, selectedId, onSelect, onDelete }: DownloadHistoryProps) {
    const now = new Date();
    const ages = sessions.map((item) => differenceInCalendarDays(now, item.createdAt));

    return (
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-5 scrollbar-thin">
            {sessions.length === 0 && (
                <p className="pt-8 text-center text-sm text-muted-foreground">暂无下载记录</p>
            )}
            {sessions.map((item, index) => {
                const days = ages[index];
                const group = historyGroup(days);
                const showGroup = index === 0 || historyGroup(ages[index - 1]) !== group;
                const title = sessionTitle(item);
                const running = item.status === 'running' || item.status === 'starting';
                const percent = item.progress?.percent;
                const time = format(item.createdAt, days <= 1 ? 'HH:mm' : 'yyyy/MM/dd');
                return (
                    <React.Fragment key={item.sessionId}>
                        {showGroup && <h3 className="px-3 pb-1.5 pt-5 text-xs font-medium text-muted-foreground">{group}</h3>}
                        <div className="download-record" data-selected={selectedId === item.sessionId}>
                            <button
                                type="button"
                                className="flex min-w-0 flex-1 items-center gap-2 rounded-xl px-3 py-3 text-left"
                                onClick={() => onSelect(item.sessionId)}
                                aria-current={selectedId === item.sessionId ? 'true' : undefined}
                                title={title}
                            >
                                {running && <Loader2 aria-label="处理中" className="size-3.5 shrink-0 animate-spin" />}
                                {item.status === 'error' && <CircleAlert aria-label="处理异常" className="size-3.5 shrink-0 text-destructive" />}
                                <span className="min-w-0 flex-1 truncate">{title}</span>
                                <span className="download-time text-[11px] tabular-nums text-muted-foreground">
                                    {running && typeof percent === 'number' ? `${Math.round(percent)}%` : time}
                                </span>
                            </button>
                            <button
                                type="button"
                                className="download-delete"
                                title="删除记录"
                                aria-label={`删除记录：${title}`}
                                onClick={() => onDelete(item.sessionId)}
                            >
                                <Trash2 size={15} />
                            </button>
                        </div>
                    </React.Fragment>
                );
            })}
        </div>
    );
}
