import React from 'react';
import { PageDrawing } from '../../components/PageDrawing';

/** A page as a card, for choosing layouts. */
export const PagePreview: React.FC<React.ComponentProps<typeof PageDrawing>> = (props) => (
    <div className="m-page-preview">
        <PageDrawing {...props} />
    </div>
);
