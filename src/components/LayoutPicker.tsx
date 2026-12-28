import React, { useMemo, useState } from 'react';
import { isDesignedTemplate, type TemplateDefinition, type Unit } from '../types';
import { TemplatePreview } from './TemplatePreview';
import { isTemplateAspectRatioValid, countTemplateImageElements } from '../services/templateLayout';

interface LayoutPickerProps {
  templates: TemplateDefinition[];
  pageAspectRatio: number;
  pageWidth: number;
  pageHeight: number;
  pageUnit: Unit;
  selectedPageElementCount: number;
  selectedPageLabel: string;
  selectedPageNumber: number;
  onApply: (template: TemplateDefinition) => void;
  /** Left out when the page has no photos or frames to lay out. */
  onShuffle?: () => void;
  onMirror?: () => void;
}

export const LayoutPicker: React.FC<LayoutPickerProps> = ({
  templates: allTemplates,
  pageAspectRatio,
  pageWidth,
  pageHeight,
  pageUnit,
  selectedPageElementCount,
  selectedPageLabel,
  selectedPageNumber,
  onApply,
  onShuffle,
  onMirror,
}) => {
  const [imageCountFilter, setImageCountFilter] = useState<number | 'covers' | null>(null);

  const templates = useMemo(
    () => allTemplates.filter((template) => isTemplateAspectRatioValid(template, pageAspectRatio)),
    [allTemplates, pageAspectRatio],
  );

  const templateImageCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of templates) {
      map.set(t.id, countTemplateImageElements(t));
    }
    return map;
  }, [templates]);

  const availableCounts = useMemo(() => {
    const counts = new Set(templateImageCounts.values());
    return Array.from(counts).sort((a, b) => a - b);
  }, [templateImageCounts]);

  const filteredTemplates = useMemo(() => {
    if (imageCountFilter === null) return templates;
    if (imageCountFilter === 'covers') return templates.filter((t) => isDesignedTemplate(t) && t.isCover);
    return templates.filter((t) => templateImageCounts.get(t.id) === imageCountFilter);
  }, [templates, imageCountFilter, templateImageCounts]);

  return (
    <div className="layout-picker" data-testid="layout-picker">
      <div className="layout-picker-header">
        <span className="layout-picker-title">
          {selectedPageLabel} — Page {selectedPageNumber}
        </span>
      </div>

      {onShuffle && (
        <button type="button" className="layout-filter-chip layout-shuffle-button" onClick={onShuffle} data-testid="layout-shuffle">
          ⤨ Shuffle: another layout for these photos
        </button>
      )}
      {onMirror && (
        <button type="button" className="layout-filter-chip layout-shuffle-button" onClick={onMirror} data-testid="layout-mirror">
          ⇋ Mirror: swap left and right
        </button>
      )}

      <div className="layout-picker-filter" data-testid="layout-picker-filter">
        <button
          type="button"
          className={`layout-filter-chip ${imageCountFilter === null ? 'active' : ''}`}
          onClick={() => setImageCountFilter(null)}
          data-testid="layout-filter-all"
        >
          All
        </button>
        <button
          type="button"
          className={`layout-filter-chip ${imageCountFilter === 'covers' ? 'active' : ''}`}
          onClick={() => setImageCountFilter('covers')}
          data-testid="layout-filter-covers"
        >
          Covers
        </button>
        {availableCounts.map((count) => (
          <button
            key={count}
            type="button"
            className={`layout-filter-chip ${imageCountFilter === count ? 'active' : ''}`}
            onClick={() => setImageCountFilter(count)}
            data-testid={`layout-filter-${count}`}
          >
            {count} {count === 1 ? 'image' : 'images'}
          </button>
        ))}
      </div>

      {selectedPageElementCount > 0 && (
        <p className="layout-warning-text" data-testid="layout-warning-text">
          This page already has {selectedPageElementCount} element{selectedPageElementCount > 1 ? 's' : ''}. A layout keeps its photos, in order, and its text.
        </p>
      )}

      <div className="template-grid" data-testid="layout-picker-grid">
        {filteredTemplates.map((template) => (
          <button
            key={template.id}
            type="button"
            className="template-option"
            data-testid={`layout-option-${template.id}`}
            onClick={() => onApply(template)}
          >
            <TemplatePreview template={template} pageWidth={pageWidth} pageHeight={pageHeight} pageUnit={pageUnit} />
            <span className="template-name">{template.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
};
