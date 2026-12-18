import React from 'react';

export interface ItemWapperProps {
    children: React.ReactNode;
}

/** 在可滚动的设置区域中排列各个表单项。 */
const ItemWrapper = ({ children }: ItemWapperProps) => {
    return (
        <div className="flex-1 flex flex-col flex-shrink-0 gap-8 h-0 overflow-y-auto scrollbar-thin">
            {children}
        </div>
    );
};

export default ItemWrapper;
