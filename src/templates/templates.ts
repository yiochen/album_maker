import type { TemplateDefinition } from '../types';
import { designedTemplates } from './designedTemplates';
import { plainTemplates } from './plainTemplates';

export const templates: TemplateDefinition[] = [...designedTemplates, ...plainTemplates];
