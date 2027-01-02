import type { TemplateDefinition } from '../types';
import { designedTemplates } from './designedTemplates';
import { plainTemplates } from './plainTemplates';

/** Whole photos in their own shape are what people look for first, so they come before the designs. */
const isWholePhoto = ({ id }: TemplateDefinition) => /^one-image-(landscape|portrait)/.test(id);

export const templates: TemplateDefinition[] = [
  ...plainTemplates.filter(isWholePhoto),
  ...designedTemplates,
  ...plainTemplates.filter((template) => !isWholePhoto(template)),
];
