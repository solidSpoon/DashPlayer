import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/** 只标明资源是否安装完整，模型选择和进程运行状态不参与判断。 */
export function InstallationBadge({ installed }: { installed: boolean }) {
    const { t } = useTranslation('settings');
    return installed ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 px-2 py-0.5 text-xs font-medium text-green-600 dark:text-green-400">
            <CheckCircle2 className="size-3.5" />
            {t('resources.installed')}
        </span>
    ) : (
        <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
            {t('resources.notInstalled')}
        </span>
    );
}
