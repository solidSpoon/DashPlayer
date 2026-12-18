'use client';

import * as React from 'react';
import { format, endOfDay } from 'date-fns';
import { Calendar as CalendarIcon } from 'lucide-react';
import type { DateRange } from 'react-day-picker';

import {
    Popover,
    PopoverContent,
    PopoverTrigger
} from '@/fronted/components/ui/popover';
import { Calendar } from '@/fronted/components/ui/calendar';
import { Button } from '@/fronted/components/ui/button';
import { cn } from '@/fronted/lib/utils';
import { getRendererLogger } from '@/fronted/log/simple-logger';
import { useTranslation } from 'react-i18next';

/** 在收藏筛选栏选择日期区间，未选择时显示日期入口。 */
const DatePickerWithRange = ({
                                 className,
                                 dateRange,
                                 onDateRangeChange
                             }: {
    className?: string;
    dateRange?: DateRange;
    onDateRangeChange?: (dateRange: DateRange) => void;
}) => {
    const { t } = useTranslation('common');
    const logger = getRendererLogger('DatePickerWithRange');
    const dateEmpty: boolean = !dateRange || (!dateRange.from && !dateRange.to);

    logger.debug('Date range updated', { dateRange });

    const formatDateRange = (range: DateRange | undefined) => {
        if (!range) return { from: undefined, to: undefined };
        return {
            from: range.from,
            to: range.to ? endOfDay(range.to) : undefined
        };
    };

    const handleDateRangeChange = (newDateRange: DateRange | undefined) => {
        if (onDateRangeChange) {
            onDateRangeChange(formatDateRange(newDateRange));
        }
    };

    const displayDateRange = formatDateRange(dateRange);

    return (
        <div className={cn('grid gap-2', className)}>
            <Popover>
                <PopoverTrigger asChild>
                    <Button
                        id="date"
                        variant="ghost"
                        size="sm"
                        className={cn(
                            'h-9 justify-start text-left font-normal rounded-lg text-sm px-3',
                            dateEmpty && 'text-muted-foreground',
                            className
                        )}
                    >
                        <CalendarIcon className="h-4 w-4 shrink-0 text-muted-foreground" />
                        {displayDateRange.from ? (
                            displayDateRange.to ? (
                                <>
                                    {format(displayDateRange.from, 'LLL dd, y')} -{' '}
                                    {format(displayDateRange.to, 'LLL dd, y')}
                                </>
                            ) : (
                                format(displayDateRange.from, 'LLL dd, y')
                            )
                        ) : (
                            <span>{t('pickDate')}</span>
                        )}
                    </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                        initialFocus
                        mode="range"
                        defaultMonth={dateRange?.from}
                        selected={dateRange}
                        onSelect={handleDateRangeChange}
                        numberOfMonths={2}
                    />
                </PopoverContent>
            </Popover>
        </div>
    );
};

export default DatePickerWithRange;
