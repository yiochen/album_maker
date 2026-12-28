import React, { useMemo } from 'react';
import { useAlbumSettings } from '../states/albumStore';
import { createLayoutElements } from '../services/templateLayout';
import type { TemplateDefinition, Unit } from '../types';
import { PageDrawing } from './PageDrawing';

const MAX_WIDTH = 120;
const MAX_HEIGHT = 80;

interface TemplatePreviewProps {
  template: TemplateDefinition;
  pageWidth: number;
  pageHeight: number;
  pageUnit: Unit;
}

/** An empty layout, drawn from the same elements that end up on the page. */
export const TemplatePreview: React.FC<TemplatePreviewProps> = ({ template, pageWidth, pageHeight, pageUnit }) => {
  const colorTheme = useAlbumSettings()?.colorTheme;
  const elements = useMemo(
    () => createLayoutElements(template, { pageWidth, pageHeight, unit: pageUnit, colorTheme }, 'left'),
    [template, pageWidth, pageHeight, pageUnit, colorTheme],
  );
  const scale = Math.min(MAX_WIDTH / pageWidth, MAX_HEIGHT / pageHeight);
  return (
    <div className="template-preview" data-testid={`template-preview-${template.id}`}>
      <PageDrawing
        elements={elements}
        side="left"
        settings={{ pageWidth }}
        width={pageWidth * scale}
        height={pageHeight * scale}
        imageSize="thumb"
      />
    </div>
  );
};
